import type { components } from '@axemtra/api-client';
import { operatorHttp } from './api';

/** The operator console's Settings (ED-101): Email, Branding, General and Storage (ED-102). */
export type EmailSettings = components['schemas']['OperatorEmailSettings'];
export type EmailDraft = components['schemas']['OperatorEmailDraft'];
export type BrandingSettings = components['schemas']['OperatorBrandingSettings'];
export type ImageUpload = components['schemas']['OperatorImageUpload'];
export type GeneralSettings = components['schemas']['OperatorGeneralSettings'];
export type GeneralSettingsUpdate = components['schemas']['OperatorGeneralSettingsUpdate'];
export type StorageSettings = components['schemas']['OperatorStorageSettings'];
export type StorageAccount = components['schemas']['OperatorStorageAccount'];
export type StorageDraft = components['schemas']['OperatorStorageDraft'];
export type StorageBrowserTest = NonNullable<StorageSettings['browser_test']>;
/** A stored secret: only that there is one, and its last 4 characters (none for a short one). */
export type StoredSecret = NonNullable<GeneralSettings['google']>['client_secret'];
export type ImageKind = 'logo' | 'favicon';

/** A tab as read, with its version: every change sends the version it was made on (`If-Match`). */
export interface Tab<T> {
  settings: T;
  etag: string;
}

const tab = <T>({ data, response }: { data?: unknown; response: Response }): Tab<T> => ({
  settings: data as T,
  etag: response.headers.get('etag') ?? '',
});
const seen = (etag: string) => ({ header: { 'If-Match': etag } });

export const operatorSettingsApi = {
  email: async (signal?: AbortSignal) =>
    tab<EmailSettings>(await operatorHttp().GET('/v1/operator/settings/email', { signal })),
  saveEmailDraft: async (etag: string, body: EmailDraft) =>
    tab<EmailSettings>(
      await operatorHttp().PUT('/v1/operator/settings/email', { params: seen(etag), body }),
    ),
  testEmail: async (etag: string) =>
    tab<EmailSettings>(
      await operatorHttp().POST('/v1/operator/settings/email/test', { params: seen(etag) }),
    ),
  switchEmailOn: async (etag: string, code: string) =>
    tab<EmailSettings>(
      await operatorHttp().POST('/v1/operator/settings/email/switch-on', {
        params: seen(etag),
        body: { code },
      }),
    ),
  useServerEmail: async (etag: string, code: string) =>
    tab<EmailSettings>(
      await operatorHttp().POST('/v1/operator/settings/email/use-server', {
        params: seen(etag),
        body: { code },
      }),
    ),

  branding: async (signal?: AbortSignal) =>
    tab<BrandingSettings>(await operatorHttp().GET('/v1/operator/settings/branding', { signal })),
  setImage: async (etag: string, kind: ImageKind, body: ImageUpload) =>
    tab<BrandingSettings>(
      await operatorHttp().PUT('/v1/operator/settings/branding/{kind}', {
        params: { path: { kind }, ...seen(etag) },
        body,
      }),
    ),
  useDefaultImage: async (etag: string, kind: ImageKind, code: string) =>
    tab<BrandingSettings>(
      await operatorHttp().POST('/v1/operator/settings/branding/{kind}/use-default', {
        params: { path: { kind }, ...seen(etag) },
        body: { code },
      }),
    ),

  general: async (signal?: AbortSignal) =>
    tab<GeneralSettings>(await operatorHttp().GET('/v1/operator/settings/general', { signal })),
  saveGeneral: async (etag: string, body: GeneralSettingsUpdate) =>
    tab<GeneralSettings>(
      await operatorHttp().PUT('/v1/operator/settings/general', { params: seen(etag), body }),
    ),

  storage: async (signal?: AbortSignal) =>
    tab<StorageSettings>(await operatorHttp().GET('/v1/operator/settings/storage', { signal })),
  saveStorageDraft: async (etag: string, body: StorageDraft) =>
    tab<StorageSettings>(
      await operatorHttp().PUT('/v1/operator/settings/storage', { params: seen(etag), body }),
    ),
  testStorage: async (etag: string) =>
    tab<StorageSettings>(
      await operatorHttp().POST('/v1/operator/settings/storage/test', { params: seen(etag) }),
    ),
  reportStorageBrowserTest: async (
    etag: string,
    result: components['schemas']['OperatorStorageBrowserResult']['result'],
  ) =>
    tab<StorageSettings>(
      await operatorHttp().POST('/v1/operator/settings/storage/test/browser', {
        params: seen(etag),
        body: { result },
      }),
    ),
  switchStorageOn: async (etag: string, code: string) =>
    tab<StorageSettings>(
      await operatorHttp().POST('/v1/operator/settings/storage/switch-on', {
        params: seen(etag),
        body: { code },
      }),
    ),
  useServerStorage: async (etag: string, code: string) =>
    tab<StorageSettings>(
      await operatorHttp().POST('/v1/operator/settings/storage/use-server', {
        params: seen(etag),
        body: { code },
      }),
    ),
};
