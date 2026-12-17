import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { problem } from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import { asBytes, TenancyService, type Tx } from '../tenancy/index.js';
import { EXPO_TOKEN } from './expo-client.js';

/** The AAD a push token is encrypted with: only this organisation's row `id` opens it. */
export const pushTokenContext = (tenantId: string, deviceId: string): string =>
  `${tenantId}:push:${deviceId}`;

export const tokenHash = (token: string): Buffer => createHash('sha256').update(token).digest();

/** `PushDeviceStatus` of the contract. */
export interface PushDeviceStatus {
  available: boolean;
  registered: boolean;
  platform: 'ios' | 'android' | null;
  registered_at: string | null;
}

export interface PushDeviceRegistration {
  token: string;
  platform: 'ios' | 'android';
}

/**
 * The phones that receive push notifications (M6-MOBL-03, ED-95): one `app.push_device` row per phone SIGN-IN (a mobile
 * `identity.session`), FORCE RLS like every tenant table, the Expo push token encrypted with the SecretBox.
 *
 * Registered and removed by the phone itself (`PUT` / `DELETE /v1/auth/push-device`, a phone access token only).
 * Removed by the server when the sign-in ends:
 *  - every path that revokes sessions goes through `SessionService` (`revokeOne`, `revokeAll`, a new sign-in of the
 *    same phone) or ends an unverified sign-in, and each one calls {@link forgetSessions} / {@link forgetUser} once its
 *    identity transaction has committed (`afterIdentityCommit`): sign-out, sign out everywhere, the Security page,
 *    an Administrator's sign-out or disabling of the user, a password change, a second factor enrolled or reset,
 *    an organisation switch, "Delete my account";
 *  - a sign-in that simply runs out (`session_expires_at`) is never used and is deleted by the next send;
 *  - Expo's `DeviceNotRegistered` (the app was removed, the permission withdrawn) deletes the row (src/push/push-sender.ts);
 *  - the erasure of the person and the purge of the organisation delete the rows (`erasePushRows`, the purge's catalogue).
 * A removal that fails is logged and never fails the sign-out: the row then ends with its sign-in's absolute end.
 */
@Injectable()
export class PushDevices {
  private readonly logger = new Logger('PushDevices');

  constructor(
    private readonly tenancy: TenancyService,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  get available(): boolean {
    return this.config.PUSH_ENABLED;
  }

  private assertPhone(auth: AuthContext): { sessionId: string; expiresAt: Date } {
    if (auth.method !== 'mobile' || !auth.sessionId || !auth.session) {
      throw problem.forbidden(
        'Only the phone app registers for push notifications (a phone sign-in).',
      );
    }
    return { sessionId: auth.sessionId, expiresAt: auth.session.absoluteExpiresAt };
  }

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  /** Whether push is available on this server and this phone sign-in is registered. */
  async status(auth: AuthContext): Promise<PushDeviceStatus> {
    const { sessionId } = this.assertPhone(auth);
    const row = await this.tx(auth, (trx) =>
      trx.push_device.findFirst({
        where: { session_id: sessionId },
        select: { platform: true, updated_at: true },
      }),
    );
    return {
      available: this.available,
      registered: this.available && row !== null,
      platform: row ? (row.platform as 'ios' | 'android') : null,
      registered_at: row ? row.updated_at.toISOString() : null,
    };
  }

  /**
   * Registers (or refreshes) the Expo push token of THIS phone sign-in. The same token held by another sign-in of the
   * organisation (the phone signed in again, or as another person) is moved here: one phone never gets a person's
   * notifications after someone else signed in on it.
   */
  async register(auth: AuthContext, input: PushDeviceRegistration): Promise<PushDeviceStatus> {
    const { sessionId, expiresAt } = this.assertPhone(auth);
    if (!this.available) {
      throw problem.conflict('Phone notifications are not available on this server.');
    }
    if (!EXPO_TOKEN.test(input.token)) {
      throw problem.validation([
        { pointer: '/token', message: 'not an Expo push token', code: 'invalid' },
      ]);
    }
    const hash = tokenHash(input.token);
    await this.tx(auth, async (trx) => {
      await trx.push_device.deleteMany({
        where: { token_hash: asBytes(hash), NOT: { session_id: sessionId } },
      });
      const existing = await trx.push_device.findFirst({
        where: { session_id: sessionId },
        select: { id: true },
      });
      const id = existing?.id ?? uuidv7();
      const envelope = asBytes(
        await this.secrets.encrypt(
          new TextEncoder().encode(input.token),
          pushTokenContext(auth.tenantId, id),
        ),
      );
      if (existing) {
        await trx.push_device.update({
          where: { id },
          data: {
            platform: input.platform,
            token_hash: asBytes(hash),
            token_enc: envelope,
            session_expires_at: expiresAt,
            updated_at: new Date(),
            updated_by: auth.userId,
            version: { increment: 1 },
          },
        });
      } else {
        await trx.push_device.create({
          data: {
            id,
            tenant_id: auth.tenantId,
            user_id: auth.userId,
            session_id: sessionId,
            platform: input.platform,
            token_hash: asBytes(hash),
            token_enc: envelope,
            session_expires_at: expiresAt,
            created_by: auth.userId,
          },
        });
      }
    });
    return this.status(auth);
  }

  /** The phone turned push off (or signs out): its token is deleted. Idempotent. */
  async unregister(auth: AuthContext): Promise<void> {
    const { sessionId } = this.assertPhone(auth);
    await this.tx(auth, (trx) => trx.push_device.deleteMany({ where: { session_id: sessionId } }));
  }

  /** Sign-ins that ended: their push tokens are deleted (called after the revocation committed). */
  async forgetSessions(tenantId: string, sessionIds: readonly string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    await this.safely(tenantId, (trx) =>
      trx.push_device.deleteMany({ where: { session_id: { in: [...sessionIds] } } }),
    );
  }

  /** Every sign-in of a person ended (optionally but one): their push tokens are deleted. */
  async forgetUser(tenantId: string, userId: string, exceptSessionId?: string): Promise<void> {
    await this.safely(tenantId, (trx) =>
      trx.push_device.deleteMany({
        where: {
          user_id: userId,
          ...(exceptSessionId ? { NOT: { session_id: exceptSessionId } } : {}),
        },
      }),
    );
  }

  private async safely(tenantId: string, fn: (trx: Tx) => Promise<unknown>): Promise<void> {
    try {
      await this.tenancy.withTenantTx({ tenantId }, fn);
    } catch (err) {
      // the sign-in is already ended; the row is never used past its sign-in's end and is removed by the next send
      this.logger.warn(
        `push tokens of an ended sign-in of tenant ${tenantId} could not be removed now: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
