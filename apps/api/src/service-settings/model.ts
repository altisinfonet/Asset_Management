import type { SecretBox } from '../ports/index.js';

/**
 * The operator's Settings (ED-101, migration 1000): one row of `identity.service_setting` per tab of the console. A
 * value that is not set there leaves the server's environment in force.
 */
export const SETTING_SECTIONS = ['general', 'branding', 'email', 'storage'] as const;
export type SettingSection = (typeof SETTING_SECTIONS)[number];

export const SMTP_SECURITY = ['tls', 'starttls'] as const;
export type SmtpSecurity = (typeof SMTP_SECURITY)[number];

/** The mail account (settings of the `email` row; the password is in its secrets as `password`). */
export interface EmailSettings {
  host: string;
  port: number;
  /** tls: encrypted from the first byte (usually port 465); starttls: upgraded before anything is said (587). */
  security: SmtpSecurity;
  username: string | null;
  from_name: string;
  from_email: string;
}

export interface CompanyDetails {
  legal_name: string;
  address: string;
  gstin: string | null;
  /** Our company's CIN; absent in settings saved before it was asked for. */
  cin?: string | null;
  state_code: string | null;
}

/** Settings of the `general` row; the client secrets are in its secrets as `google` and `microsoft`. */
export interface GeneralSettings {
  support_email?: string | null;
  /** null or absent: the server's `SIGNUP_ENABLED`. */
  signup?: 'on' | 'off' | null;
  company?: CompanyDetails | null;
  google?: { client_id: string } | null;
  microsoft?: { client_id: string; tenant: string } | null;
}

export const IMAGE_KINDS = ['logo', 'favicon'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export interface ImageRef {
  /** SHA-256 of the stored bytes (hex): the address of an image changes with the image. */
  id: string;
  width: number;
  height: number;
}
export interface BrandingSettings {
  logo?: ImageRef | null;
  favicon?: ImageRef | null;
  /** Made from the same upload as the favicon, for a phone's home screen (AUDIT B.144). Absent: uploaded before 0.8.9. */
  touch_icon?: ImageRef | null;
}

export type SettingSecrets = Record<string, string>;

/**
 * The EnvelopeSecretBox context of a tab's secrets: bound to the tab, and a draft (email, storage) to its own, so a ciphertext
 * copied from one place to another (say the untested draft over the account in force) does not decrypt.
 */
export const settingSecretContext = (section: SettingSection, draft = false): string =>
  `service-setting:${section}${draft ? ':draft' : ''}`;

export async function sealSettingSecrets(
  box: SecretBox,
  section: SettingSection,
  secrets: SettingSecrets,
  draft = false,
): Promise<Uint8Array<ArrayBuffer>> {
  const sealed = await box.encrypt(
    new Uint8Array(Buffer.from(JSON.stringify(secrets), 'utf8')),
    settingSecretContext(section, draft),
  );
  return new Uint8Array(sealed);
}

export async function openSettingSecrets(
  box: SecretBox,
  section: SettingSection,
  ciphertext: Uint8Array,
  draft = false,
): Promise<SettingSecrets> {
  const plain = await box.decrypt(ciphertext, settingSecretContext(section, draft));
  return JSON.parse(Buffer.from(plain).toString('utf8')) as SettingSecrets;
}

/** The public address of an image, on the API's own origin (the web app is served from the same one). */
export const imagePath = (id: string): string => `/v1/public/images/${id}.png`;
