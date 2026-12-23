import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { type OutboxDelivery, OutboxSubscribers } from '../outbox/index.js';
import { NOTIFIER, type Notifier } from '../ports/index.js';
import type { Tx } from '../tenancy/index.js';
import { isChannelAlertType } from './channels/catalogue.js';
import { ChannelRouter } from './channels/router.js';
import { keepInScope, usersWithRoles } from './recipients.js';
import { NOTIFICATION_SUBSCRIPTIONS, type Subscription } from './subscriptions.js';
import { typeDef } from './types.js';

/**
 * Registers every entry of `NOTIFICATION_SUBSCRIPTIONS` with the outbox relay (which runs in the worker
 * role) and turns a delivered event into a NOTIFIER call. The relay runs the handler inside its tenant
 * transaction, so reading the subject, resolving the recipients and creating the notifications are one
 * atomic step together with marking the event delivered; a failure rolls everything back and the relay
 * retries with backoff (then dead-letters).
 */
@Injectable()
export class NotificationSubscribers implements OnModuleInit {
  constructor(
    private readonly outbox: OutboxSubscribers,
    @Inject(NOTIFIER) private readonly notifier: Notifier,
    private readonly channels: ChannelRouter,
  ) {}

  onModuleInit(): void {
    this.register(NOTIFICATION_SUBSCRIPTIONS);
  }

  /** Subscribes `list` to the relay; returns the unsubscribe functions (tests use them). */
  register(list: readonly Subscription[]): Array<() => void> {
    return list.map((sub) =>
      this.outbox.subscribe(sub.event, (event, { tx }) => this.handle(sub, event, tx)),
    );
  }

  /** One event, one subscription. Exported for the unit and e2e tests. */
  async handle(sub: Subscription, event: OutboxDelivery, tx: Tx): Promise<void> {
    const def = typeDef(sub.type);
    if (!def) throw new Error(`subscription for ${sub.event}: unknown type ${sub.type}`);
    const rule = await tx.notification_rule.findFirst({ where: { type: sub.type } });
    if (rule && !rule.enabled) return;

    // An administrator may re-address a type that is meant for "users who hold a permission".
    const roles =
      def.roleConfigurable && rule && rule.recipient_roles.length > 0 ? rule.recipient_roles : null;
    const candidates = roles ? await usersWithRoles(tx, roles) : await sub.recipients(event, tx);
    // Addresses without a login (ED-24); an administrator who re-addressed the type to roles wants only those.
    const emails = !roles && sub.emailRecipients ? await sub.emailRecipients(event, tx) : [];
    // ED-108: a team alert goes to the channels whether or not a user is told
    const teamType = isChannelAlertType(sub.type) ? sub.type : null;
    if (candidates.length === 0 && emails.length === 0 && !teamType) return;

    const described = await sub.describe(event, tx);
    if (!described) return;
    if (teamType && described.channel) {
      await this.channels.route(tx, {
        type: teamType,
        vars: described.channel,
        ...(described.link ? { link: described.link } : {}),
        dedupeKey: (sub.channelDedupe ?? sub.dedupe)?.(event) ?? event.id,
      });
    }
    // M2-LOC-03 (ED-26): a location-scoped user is not told about things outside their scope,
    // except the holder the event is about (their own check-out or loan); about a subject that is not
    // location-bound, org-wide users and the users the entry addresses personally only (AUDIT B.109)
    const holderLogin = await loginOf(tx, event.payload.personId);
    const recipients = await keepInScope(
      tx,
      candidates,
      described.entity,
      new Set(holderLogin ? [holderLogin] : []),
      new Set(!roles && sub.recipients.personal ? candidates : []),
    );
    if (recipients.length > 0) {
      await this.notifier.notify(tx, {
        type: sub.type,
        recipients,
        vars: described.vars,
        ...(described.entity ? { entity: described.entity } : {}),
        ...(described.link ? { link: described.link } : {}),
        dedupeKey: sub.dedupe ? sub.dedupe(event) : event.id,
      });
    }
    if (emails.length > 0) {
      await this.notifier.notifyEmail(tx, {
        type: sub.type,
        recipients: emails,
        vars: described.vars,
      });
    }
  }
}

/** The login account of the person a payload names, if any. */
async function loginOf(tx: Tx, personId: unknown): Promise<string | null> {
  if (typeof personId !== 'string' || !/^[0-9a-f-]{36}$/i.test(personId)) return null;
  const person = await tx.person.findUnique({ where: { id: personId }, select: { user_id: true } });
  return person?.user_id ?? null;
}
