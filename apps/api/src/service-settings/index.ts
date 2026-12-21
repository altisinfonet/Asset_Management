// The operator console's Settings in force (ED-101, ED-102). Ask `ServiceSettings`, never the configuration, for a value the
// console can override: docs/engineering/operator-console.md lists them.
export {
  type BrandingSettings,
  type CompanyDetails,
  type EmailSettings,
  type GeneralSettings,
  IMAGE_KINDS,
  type ImageKind,
  imagePath,
  type ImageRef,
  openSettingSecrets,
  sealSettingSecrets,
  type SettingSecrets,
  type SettingSection,
  SMTP_SECURITY,
  type SmtpSecurity,
} from './model.js';
export {
  IMAGE_UPLOAD_MAX_BYTES,
  IMAGE_UPLOAD_TYPES,
  ImageRefused,
  type ImageUploadType,
  prepareImage,
  type PreparedImage,
} from './images.js';
export {
  type EmailAccount,
  ServiceSettings,
  SettingsUnreadableError,
  type StoredImage,
} from './service-settings.js';
export {
  placeOf,
  R2_ACCOUNT_ID,
  R2_JURISDICTIONS,
  type R2Jurisdiction,
  S3_REGION,
  sameBucket,
  serverFileOrigin,
  serverPlace,
  serverProvider,
  STORAGE_BUCKET,
  STORAGE_PROVIDERS,
  type StorageAccount,
  type StorageAddress,
  storageAddress,
  type StoragePlace,
  type StorageProvider,
  type StorageSettings,
} from './storage-account.js';
export { ServiceSettingsModule, settingsReader } from './service-settings.module.js';
