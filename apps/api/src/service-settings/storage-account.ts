import type { AppConfig } from '../config/env.js';
import { resolveStorageDriver } from '../storage/index.js';

/**
 * The storage account of the operator console (ED-102): Cloudflare R2 or Amazon S3, one bucket. Its address is BUILT
 * here from the provider, the account or region and the bucket, never typed: nobody at the console can point the app,
 * or the browser's security policy, at a host of their own.
 */
export const STORAGE_PROVIDERS = ['r2', 's3'] as const;
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number];
export const R2_JURISDICTIONS = ['default', 'eu'] as const;
export type R2Jurisdiction = (typeof R2_JURISDICTIONS)[number];

export type StorageSettings =
  | {
      provider: 'r2';
      bucket: string;
      access_key_id: string;
      account_id: string;
      jurisdiction: R2Jurisdiction;
    }
  | { provider: 's3'; bucket: string; access_key_id: string; region: string };

/** A storage account set in the console, with its secret: for the storage adapter only, never logged. */
export interface StorageAccount {
  settings: StorageSettings;
  secretAccessKey: string;
  /** Changes with any of its values: a new client is made. */
  fingerprint: string;
}

/** No dot: `https://<bucket>.s3...` is covered by Amazon's certificate only for a name without one. */
export const STORAGE_BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
/** Cloudflare's account id: 32 hexadecimal digits. */
export const R2_ACCOUNT_ID = /^[0-9a-f]{32}$/;
/** Amazon's China regions are another cloud with other addresses. */
export const S3_REGION = /^(?!cn-)[a-z]{2}(-[a-z]{2,12}){1,3}-[1-9]\d?$/;

export interface StorageAddress {
  /** Absent: Amazon's own address of the region. */
  endpoint?: string;
  /** Where browsers go: the origin the web server's security policy must allow. */
  origin: string;
  region: string;
  forcePathStyle: boolean;
}

type EndpointConfig = Pick<AppConfig, 'STORAGE_R2_ENDPOINT_BASE' | 'STORAGE_S3_ENDPOINT_BASE'>;

/** The address of an account; throws on a value that could change the host (checked when it is saved, and again here). */
export function storageAddress(s: StorageSettings, config: EndpointConfig): StorageAddress {
  if (!STORAGE_BUCKET.test(s.bucket)) throw new Error('not a bucket name');
  const standIn = (base: string, region: string): StorageAddress => ({
    endpoint: base,
    origin: new URL(base).origin,
    region,
    forcePathStyle: true,
  });
  if (s.provider === 'r2') {
    if (!R2_ACCOUNT_ID.test(s.account_id)) throw new Error('not a Cloudflare account id');
    if (config.STORAGE_R2_ENDPOINT_BASE) return standIn(config.STORAGE_R2_ENDPOINT_BASE, 'auto');
    const endpoint = `https://${s.account_id}${s.jurisdiction === 'eu' ? '.eu' : ''}.r2.cloudflarestorage.com`;
    return { endpoint, origin: endpoint, region: 'auto', forcePathStyle: true };
  }
  if (!S3_REGION.test(s.region)) throw new Error('not an Amazon region');
  if (config.STORAGE_S3_ENDPOINT_BASE) return standIn(config.STORAGE_S3_ENDPOINT_BASE, s.region);
  return {
    origin: `https://${s.bucket}.s3.${s.region}.amazonaws.com`,
    region: s.region,
    forcePathStyle: false,
  };
}

/** A bucket at an address: what makes two accounts the same storage. */
export interface StoragePlace {
  endpoint?: string;
  bucket: string;
}

export const placeOf = (s: StorageSettings, config: EndpointConfig): StoragePlace => {
  const { endpoint } = storageAddress(s, config);
  return { ...(endpoint ? { endpoint } : {}), bucket: s.bucket };
};

type ServerConfig = Pick<
  AppConfig,
  | 'STORAGE_DRIVER'
  | 'S3_ENDPOINT'
  | 'S3_PUBLIC_ENDPOINT'
  | 'S3_BUCKET'
  | 'S3_REGION'
  | 'S3_FORCE_PATH_STYLE'
  | 'FILES_BASE_URL'
>;

/** The bucket in the server's own settings; null: the server keeps the files on its own disk. */
export const serverPlace = (config: ServerConfig): StoragePlace | null =>
  resolveStorageDriver(config) === 's3'
    ? {
        ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
        bucket: config.S3_BUCKET,
      }
    : null;

/** One name for one bucket: a bucket name at Amazon is unique in all regions, however its address is written. */
function placeKey({ endpoint, bucket }: StoragePlace): string {
  const url = endpoint ? new URL(endpoint) : null;
  if (!url || /(^|\.)amazonaws\.com$/.test(url.hostname)) return `aws/${bucket}`;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/${bucket}`;
}

/** The same bucket (another key of it, or the same address written differently): there are no files to move. */
export const sameBucket = (a: StoragePlace, b: StoragePlace): boolean =>
  placeKey(a) === placeKey(b);

/** The provider of the server's own storage, as far as its address says. */
export function serverProvider(config: ServerConfig): StorageProvider | 'other' | 'local' {
  const place = serverPlace(config);
  if (!place) return 'local';
  const host = place.endpoint ? new URL(place.endpoint).hostname : 's3.amazonaws.com';
  if (/(^|\.)amazonaws\.com$/.test(host)) return 's3';
  return host.endsWith('.r2.cloudflarestorage.com') ? 'r2' : 'other';
}

/** Where browsers load files from with the server's own settings; null: from the app's own address. */
export function serverFileOrigin(config: ServerConfig): string | null {
  if (!serverPlace(config)) {
    return config.FILES_BASE_URL ? new URL(config.FILES_BASE_URL).origin : null;
  }
  const url = new URL(
    config.S3_PUBLIC_ENDPOINT ??
      config.S3_ENDPOINT ??
      `https://s3.${config.S3_REGION}.amazonaws.com`,
  );
  return config.S3_FORCE_PATH_STYLE
    ? url.origin
    : `${url.protocol}//${config.S3_BUCKET}.${url.host}`;
}
