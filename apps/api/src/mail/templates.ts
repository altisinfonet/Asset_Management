import { languageDirection } from '@assettracker/schemas';
import { z } from 'zod';
import { type Translator, resolveLocale, translator } from './i18n.js';

/**
 * Transactional mail templates (M1-PLAT-09): `auth.invitation`, `auth.password-reset`,
 * `auth.mfa-enabled`, `auth.new-login`. Each template declares
 *   - a zod schema of its data (validated when `MailSender.send` is called, so a bad caller fails
 *     in its own request, not later in the worker);
 *   - a layout: subject, preheader and a list of blocks, rendered to BOTH a plain-text and a simple
 *     HTML body from the same source, so the two cannot drift apart.
 * All text comes from the locale catalogue (`i18n.ts`). Every interpolated value is HTML-escaped in
 * the HTML part; links are only accepted as http(s) URLs.
 */
export const PRODUCT_NAME = 'Axemtra';

const httpUrl = z
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'must be an http(s) URL')
  .max(2048);
const shortText = (max = 200) => z.string().trim().min(1).max(max);

export const TEMPLATE_SCHEMAS = {
  'auth.invitation': z.object({
    tenantName: shortText(120),
    inviterName: shortText(120).optional(),
    inviteeName: shortText(120).optional(),
    acceptUrl: httpUrl,
    expiresAt: shortText(60).optional(),
    // 0.8.6 (lawyer brief F-6): the public website (`SITE_URL`), for the links to the Terms of Service and the Privacy
    // policy accepted with the invitation (in the mail's language, as the sign-up page links them)
    siteUrl: httpUrl.optional(),
  }),
  'auth.password-reset': z.object({
    userName: shortText(120).optional(),
    resetUrl: httpUrl,
    expiresInMinutes: z.number().int().positive().max(10_080).default(60),
  }),
  'auth.mfa-enabled': z.object({
    userName: shortText(120).optional(),
    method: z.enum(['totp', 'passkey']).default('totp'),
    occurredAt: shortText(60).optional(),
    securityUrl: httpUrl.optional(),
  }),
  // M2-NOT-01: one generic template for every notification (and the daily digest); the texts come from
  // src/notifications/templates.ts, so the mail module knows nothing of the notification types.
  'notification.message': z.object({
    title: shortText(300),
    body: z.string().trim().max(2000).optional(),
    items: z.array(shortText(300)).max(50).optional(),
    moreText: shortText(300).optional(),
    url: httpUrl.optional(),
    ctaLabel: shortText(60).optional(),
  }),
  // ED-93 (0.8.5): sent on a sign-in from a device not seen for the person in 90 days. The device is named by the
  // phone's own name, or the browser and system read from the user agent (`browser`, `os`), never the raw user agent;
  // the place only when already known (no lookup is made); `securityUrl` is Account > Security (change the password,
  // sign out everywhere).
  'auth.new-login': z.object({
    userName: shortText(120).optional(),
    occurredAt: shortText(60),
    ip: shortText(64).optional(),
    userAgent: shortText(300).optional(),
    deviceName: shortText(120).optional(),
    browser: shortText(40).optional(),
    os: shortText(40).optional(),
    location: shortText(120).optional(),
    securityUrl: httpUrl.optional(),
  }),
  // M6-MOBL-02 (ED-80): the account is disabled and will be erased on `eraseOn`; the cancel link only when the
  // person asked for it (an Administrator's deletion is cancelled by an Administrator)
  'auth.account-deletion-scheduled': z.object({
    userName: shortText(120).optional(),
    tenantName: shortText(120),
    eraseOn: shortText(60),
    byAdministrator: z.boolean().default(false),
    cancelUrl: httpUrl.optional(),
  }),
  // M6-MOBL-02 (ED-80): "all my logins": confirm the deletion of the login in another organisation
  'auth.account-deletion-confirm': z.object({
    userName: shortText(120).optional(),
    tenantName: shortText(120),
    confirmUrl: httpUrl,
    expiresAt: shortText(60),
  }),
  // M6-TOPS-06 (ED-83): a Contact support message, to the support team (`SUPPORT_EMAIL`). Facts about the sender and
  // their organisation only; never a session, token, key or IP address
  'support.request': z.object({
    reference: shortText(20),
    category: z.enum(['question', 'problem', 'billing', 'other']),
    message: z.string().trim().min(1).max(5000),
    organisationName: shortText(200),
    organisationSlug: shortText(120),
    organisationId: z.uuid(),
    userName: shortText(200),
    userEmail: z.email().max(254),
    userRoles: shortText(300),
    plan: shortText(120),
    appVersion: shortText(60),
    serverVersion: shortText(60),
    userAgent: shortText(300),
    sentAt: shortText(60),
  }),
  // V1.1-6 (ED-109): the receiver's confirmation of a hand-over. `asset` is `CB-014 (Chromebook 04)` or the tag
  // alone; the days are already in the organisation's time zone and regional format (`mailDay`). The link carries the
  // single-use token; opening it shows the page and answers nothing.
  'custody.receipt-request': z.object({
    tenantName: shortText(120),
    handedOverBy: shortText(200),
    asset: shortText(300),
    handedOverOn: shortText(60),
    confirmUrl: httpUrl,
    expiresOn: shortText(60),
  }),
  // M6-TOPS-06 (ED-83): the confirmation to the person who sent a Contact support message
  'support.request-received': z.object({
    userName: shortText(200).optional(),
    reference: shortText(20),
    message: z.string().trim().min(1).max(5000),
  }),
} as const;

export type TemplateId = keyof typeof TEMPLATE_SCHEMAS;
export const TEMPLATE_IDS = Object.keys(TEMPLATE_SCHEMAS) as TemplateId[];
export type TemplateData<T extends TemplateId> = z.input<(typeof TEMPLATE_SCHEMAS)[T]>;

export class UnknownTemplateError extends Error {
  constructor(readonly template: string) {
    super(`unknown mail template "${template}" (known: ${TEMPLATE_IDS.join(', ')})`);
    this.name = 'UnknownTemplateError';
  }
}

export class TemplateDataError extends Error {
  constructor(
    readonly template: string,
    readonly issues: string[],
  ) {
    super(`invalid data for mail template ${template}: ${issues.join('; ')}`);
    this.name = 'TemplateDataError';
  }
}

export function isTemplateId(id: string): id is TemplateId {
  return Object.hasOwn(TEMPLATE_SCHEMAS, id);
}

/** Validates and normalises template data (defaults applied). Throws {@link TemplateDataError}. */
export function parseTemplateData(template: string, data: unknown): Record<string, unknown> {
  if (!isTemplateId(template)) throw new UnknownTemplateError(template);
  const result = TEMPLATE_SCHEMAS[template].safeParse(data);
  if (!result.success) {
    throw new TemplateDataError(
      template,
      result.error.issues.map((i) => `${i.path.join('.') || '(data)'}: ${i.message}`),
    );
  }
  return result.data as Record<string, unknown>;
}

// ---------------------------------------------------------------------------- layout

type Block =
  | { type: 'p'; text: string }
  | { type: 'note'; text: string }
  // the person's own text (a Contact support message): kept as written, line breaks included
  | { type: 'quote'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'button'; label: string; url: string }
  // a note with links in its text (the Terms of Service and the Privacy policy of an invitation, 0.8.6)
  | { type: 'noteLinks'; parts: Array<string | { label: string; url: string }> };

interface Layout {
  subject: string;
  preheader: string;
  blocks: Block[];
  /** A sentence put before the common footer (on whose behalf a mail to a non-user is sent). */
  footer?: string;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
  locale: string;
}

/** The website's languages with their own pages (`/<lang>/terms/`), as in the web app's `legalUrl`; English has none. */
const SITE_PREFIXED = new Set(['hi', 'es', 'fr', 'de', 'ar', 'bn']);

/**
 * The Terms of Service or the Privacy policy on the public website in the mail's language when the website has it
 * (`https://site/terms/`, `https://site/de/terms/`): the same addresses as the web app's sign-up page (0.8.6, F-6).
 */
export function legalUrl(page: 'terms' | 'privacy', locale: string, siteUrl: string): string {
  const lang = locale.split('-')[0]!.toLowerCase();
  const prefix = SITE_PREFIXED.has(lang) ? `/${lang}` : '';
  return `${siteUrl.replace(/\/+$/, '')}${prefix}/${page}/`;
}

/** A translated text with links where it puts `{name}` (the links' places differ between languages). */
function withLinks(
  text: (markers: Record<string, string>) => string,
  links: Record<string, { label: string; url: string }>,
): Block {
  const names = Object.keys(links);
  // private-use characters stand for the links in the translated text, then it is cut around them
  const markers = Object.fromEntries(names.map((n, i) => [n, String.fromCharCode(0xe000 + i)]));
  const parts = text(markers)
    .split(/([\uE000-\uE0FF])/u)
    .filter((p) => p !== '')
    .map((p) => {
      const i = p.length === 1 ? p.charCodeAt(0) - 0xe000 : -1;
      return i >= 0 && i < names.length ? links[names[i]!]! : p;
    });
  return { type: 'noteLinks', parts };
}

const greeting = (t: Translator, name: string | undefined): Block => ({
  type: 'p',
  text: name ? t('common.greeting.named', { name }) : t('common.greeting'),
});

function layoutFor(
  template: TemplateId,
  data: Record<string, unknown>,
  t: Translator,
  locale: string,
): Layout {
  const product = PRODUCT_NAME;
  const d = data as Record<string, string | number | undefined>;
  switch (template) {
    case 'auth.invitation': {
      const vars = { tenantName: d.tenantName, inviterName: d.inviterName, product };
      return {
        subject: t('auth.invitation.subject', vars),
        preheader: t('auth.invitation.preheader', vars),
        blocks: [
          greeting(t, d.inviteeName as string | undefined),
          {
            type: 'p',
            text: t(
              d.inviterName ? 'auth.invitation.intro' : 'auth.invitation.intro.anonymous',
              vars,
            ),
          },
          { type: 'button', label: t('auth.invitation.cta'), url: String(d.acceptUrl) },
          ...(d.expiresAt
            ? [
                {
                  type: 'note',
                  text: t('auth.invitation.expires', { expiresAt: d.expiresAt }),
                } as Block,
              ]
            : []),
          ...(d.siteUrl
            ? [
                withLinks((m) => t('auth.invitation.legal', m), {
                  terms: {
                    label: t('auth.invitation.legal.terms'),
                    url: legalUrl('terms', locale, String(d.siteUrl)),
                  },
                  privacy: {
                    label: t('auth.invitation.legal.privacy'),
                    url: legalUrl('privacy', locale, String(d.siteUrl)),
                  },
                }),
              ]
            : []),
          { type: 'note', text: t('common.ignore') },
        ],
      };
    }
    case 'auth.password-reset':
      return {
        subject: t('auth.password-reset.subject', { product }),
        preheader: t('auth.password-reset.preheader'),
        blocks: [
          greeting(t, d.userName as string | undefined),
          { type: 'p', text: t('auth.password-reset.intro', { product }) },
          { type: 'button', label: t('auth.password-reset.cta'), url: String(d.resetUrl) },
          {
            type: 'note',
            text: t('auth.password-reset.expires', { expiresInMinutes: d.expiresInMinutes }),
          },
          { type: 'note', text: t('auth.password-reset.ignore') },
        ],
      };
    case 'auth.mfa-enabled': {
      const method = t(`auth.mfa-enabled.method.${String(d.method ?? 'totp')}`);
      return {
        subject: t('auth.mfa-enabled.subject', { product }),
        preheader: t('auth.mfa-enabled.preheader'),
        blocks: [
          greeting(t, d.userName as string | undefined),
          {
            type: 'p',
            // the time (already in the recipient's time zone and regional format, `mailTime`) is a placeholder of a
            // whole sentence; without one, the sentence without a time
            text: d.occurredAt
              ? t('auth.mfa-enabled.intro.at', {
                  product,
                  method,
                  occurredAt: String(d.occurredAt),
                })
              : t('auth.mfa-enabled.intro', { product, method }),
          },
          { type: 'p', text: t('auth.mfa-enabled.warning') },
          ...(d.securityUrl
            ? [
                {
                  type: 'button',
                  label: t('auth.mfa-enabled.cta'),
                  url: String(d.securityUrl),
                } as Block,
              ]
            : []),
        ],
      };
    }
    case 'auth.account-deletion-scheduled': {
      const vars = { product, tenantName: d.tenantName, eraseOn: d.eraseOn };
      const byAdministrator = (data as { byAdministrator?: boolean }).byAdministrator === true;
      return {
        subject: t('auth.account-deletion.subject', vars),
        preheader: t('auth.account-deletion.preheader', vars),
        blocks: [
          greeting(t, d.userName as string | undefined),
          {
            type: 'p',
            text: t(
              byAdministrator
                ? 'auth.account-deletion.intro.administrator'
                : 'auth.account-deletion.intro',
              vars,
            ),
          },
          { type: 'p', text: t('auth.account-deletion.erased', vars) },
          { type: 'p', text: t('auth.account-deletion.kept', vars) },
          ...(d.cancelUrl
            ? [
                { type: 'p', text: t('auth.account-deletion.cancel', vars) } as Block,
                {
                  type: 'button',
                  label: t('auth.account-deletion.cta'),
                  url: String(d.cancelUrl),
                } as Block,
              ]
            : [
                { type: 'note', text: t('auth.account-deletion.ask-administrator', vars) } as Block,
              ]),
        ],
      };
    }
    case 'auth.account-deletion-confirm': {
      const vars = { product, tenantName: d.tenantName, expiresAt: d.expiresAt };
      return {
        subject: t('auth.account-deletion-confirm.subject', vars),
        preheader: t('auth.account-deletion-confirm.preheader', vars),
        blocks: [
          greeting(t, d.userName as string | undefined),
          { type: 'p', text: t('auth.account-deletion-confirm.intro', vars) },
          {
            type: 'button',
            label: t('auth.account-deletion-confirm.cta', vars),
            url: String(d.confirmUrl),
          },
          { type: 'note', text: t('auth.account-deletion-confirm.expires', vars) },
          { type: 'note', text: t('auth.account-deletion-confirm.ignore', vars) },
        ],
      };
    }
    case 'support.request': {
      const vars = {
        reference: d.reference,
        category: t(`support.category.${String(d.category)}`),
        organisationName: d.organisationName,
        product,
      };
      return {
        subject: t('support.request.subject', vars),
        preheader: t('support.request.preheader', vars),
        blocks: [
          { type: 'p', text: t('support.request.intro', vars) },
          {
            type: 'list',
            items: [
              t('support.request.detail.reference', { reference: d.reference }),
              t('support.request.detail.category', vars),
              t('support.request.detail.organisation', {
                name: d.organisationName,
                slug: d.organisationSlug,
                id: d.organisationId,
              }),
              t('support.request.detail.person', { name: d.userName, email: d.userEmail }),
              t('support.request.detail.roles', { roles: d.userRoles }),
              t('support.request.detail.plan', { plan: d.plan }),
              t('support.request.detail.app', { appVersion: d.appVersion }),
              t('support.request.detail.server', { serverVersion: d.serverVersion }),
              t('support.request.detail.userAgent', { userAgent: d.userAgent }),
              t('support.request.detail.sentAt', { sentAt: d.sentAt }),
            ],
          },
          { type: 'p', text: t('support.request.message') },
          { type: 'quote', text: String(d.message) },
          { type: 'note', text: t('support.request.reply', { email: d.userEmail }) },
        ],
      };
    }
    case 'support.request-received': {
      const vars = { reference: d.reference, product };
      return {
        subject: t('support.request-received.subject', vars),
        preheader: t('support.request-received.preheader', vars),
        blocks: [
          greeting(t, d.userName as string | undefined),
          { type: 'p', text: t('support.request-received.intro', vars) },
          { type: 'p', text: t('support.request-received.reply', vars) },
          { type: 'note', text: t('support.request-received.copy') },
          { type: 'quote', text: String(d.message) },
        ],
      };
    }
    case 'custody.receipt-request': {
      const vars = {
        tenantName: d.tenantName,
        handedOverBy: d.handedOverBy,
        asset: d.asset,
        handedOverOn: d.handedOverOn,
        expiresOn: d.expiresOn,
      };
      const intro = t('custody.receipt-request.intro', vars);
      return {
        subject: t('custody.receipt-request.subject', vars),
        preheader: intro,
        blocks: [
          { type: 'p', text: intro },
          { type: 'button', label: t('custody.receipt-request.cta'), url: String(d.confirmUrl) },
          { type: 'note', text: t('custody.receipt-request.note', vars) },
        ],
        footer: t('custody.receipt-request.footer', vars),
      };
    }
    case 'notification.message': {
      const items = (d.items as unknown as string[] | undefined) ?? [];
      return {
        subject: String(d.title),
        preheader: String(d.body ?? d.title).slice(0, 120),
        blocks: [
          { type: 'p', text: String(d.title) },
          ...(d.body ? [{ type: 'p', text: String(d.body) } as Block] : []),
          ...(items.length ? [{ type: 'list', items } as Block] : []),
          ...(d.moreText ? [{ type: 'note', text: String(d.moreText) } as Block] : []),
          ...(d.url
            ? [
                {
                  type: 'button',
                  label: String(d.ctaLabel ?? t('notification.message.cta', { product })),
                  url: String(d.url),
                } as Block,
              ]
            : []),
        ],
      };
    }
    case 'auth.new-login': {
      const device =
        (d.deviceName as string | undefined) ??
        (d.browser && d.os
          ? t('auth.new-login.device.browser-on-os', {
              browser: String(d.browser),
              os: String(d.os),
            })
          : ((d.browser ?? d.os ?? d.userAgent) as string | undefined));
      const details = [
        t('auth.new-login.detail.time', { occurredAt: d.occurredAt }),
        ...(d.ip ? [t('auth.new-login.detail.ip', { ip: d.ip })] : []),
        ...(device ? [t('auth.new-login.detail.device', { userAgent: device })] : []),
        ...(d.location ? [t('auth.new-login.detail.location', { location: d.location })] : []),
      ];
      return {
        subject: t('auth.new-login.subject', { product }),
        preheader: t('auth.new-login.preheader'),
        blocks: [
          greeting(t, d.userName as string | undefined),
          { type: 'p', text: t('auth.new-login.intro', { product }) },
          { type: 'list', items: details },
          { type: 'p', text: t('auth.new-login.warning') },
          ...(d.securityUrl
            ? [
                {
                  type: 'button',
                  label: t('auth.new-login.cta.not-me'),
                  url: String(d.securityUrl),
                } as Block,
              ]
            : []),
        ],
      };
    }
  }
}

/** Renders `template` for `locale` (unknown locales fall back to English). Data must be parsed already. */
export function renderTemplate(
  template: string,
  locale: string | undefined,
  data: Record<string, unknown>,
): RenderedEmail {
  if (!isTemplateId(template)) throw new UnknownTemplateError(template);
  const resolved = resolveLocale(locale);
  const t = translator(resolved);
  const layout = layoutFor(template, data, t, resolved);
  const common = t('common.footer', { product: PRODUCT_NAME });
  const footer = layout.footer ? `${layout.footer} ${common}` : common;
  return {
    subject: layout.subject,
    text: toText(layout, t, footer),
    html: toHtml(layout, t, footer, resolved),
    locale: resolved,
  };
}

function toText(layout: Layout, t: Translator, footer: string): string {
  const parts: string[] = [];
  for (const block of layout.blocks) {
    switch (block.type) {
      case 'p':
      case 'note':
      case 'quote':
        parts.push(block.text);
        break;
      case 'list':
        parts.push(block.items.map((i) => `- ${i}`).join('\n'));
        break;
      case 'button':
        parts.push(`${block.label}:\n${block.url}`);
        break;
      case 'noteLinks':
        parts.push(
          block.parts.map((p) => (typeof p === 'string' ? p : `${p.label} (${p.url})`)).join(''),
        );
        break;
    }
  }
  void t;
  return `${parts.join('\n\n')}\n\n--\n${footer}\n`;
}

/** Where the transport puts the logo in force when it sends the mail (ED-101); nothing without one. */
export const LOGO_SLOT = '<!--logo-->';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toHtml(layout: Layout, t: Translator, footer: string, locale: string): string {
  const e = escapeHtml;
  // ED-87: a right-to-left language (Arabic) is laid out right to left
  const rtl = languageDirection(locale) === 'rtl' ? ' dir="rtl"' : '';
  const body = layout.blocks
    .map((block) => {
      switch (block.type) {
        case 'p':
          return `<p style="margin:0 0 16px;line-height:1.5">${e(block.text)}</p>`;
        case 'note':
          return `<p style="margin:0 0 12px;line-height:1.5;color:#555;font-size:13px">${e(block.text)}</p>`;
        case 'quote':
          return `<blockquote style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #c7cbd1;line-height:1.5;white-space:pre-wrap">${e(block.text)}</blockquote>`;
        case 'list':
          return `<ul style="margin:0 0 16px;padding-left:20px;line-height:1.6">${block.items
            .map((i) => `<li>${e(i)}</li>`)
            .join('')}</ul>`;
        case 'noteLinks':
          return `<p style="margin:0 0 12px;line-height:1.5;color:#555;font-size:13px">${block.parts
            .map((p) =>
              typeof p === 'string'
                ? e(p)
                : `<a href="${e(p.url)}" style="color:#1f4fd8">${e(p.label)}</a>`,
            )
            .join('')}</p>`;
        case 'button':
          return (
            `<p style="margin:24px 0"><a href="${e(block.url)}" style="background:#1f4fd8;color:#ffffff;` +
            `text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block;font-weight:600">` +
            `${e(block.label)}</a></p>` +
            `<p style="margin:0 0 16px;font-size:12px;color:#555;word-break:break-all">` +
            `${e(t('common.button.fallback'))}<br>${e(block.url)}</p>`
          );
      }
    })
    .join('\n');
  return (
    `<!doctype html>\n<html lang="${e(locale)}"${rtl}><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${e(layout.subject)}</title></head>` +
    `<body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a">` +
    `<span style="display:none;max-height:0;overflow:hidden">${e(layout.preheader)}</span>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">` +
    `<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;padding:32px">` +
    `<tr><td>\n${LOGO_SLOT}${body}\n<hr style="border:none;border-top:1px solid #e3e5e8;margin:24px 0 12px">` +
    `<p style="margin:0;font-size:12px;color:#777">${e(footer)}</p></td></tr></table></td></tr></table>` +
    `</body></html>\n`
  );
}
