import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/env.js';
import {
  placeOf,
  sameBucket,
  serverFileOrigin,
  serverPlace,
  serverProvider,
  storageAddress,
  type StorageSettings,
} from './storage-account.js';

/** The address of a storage account (ED-102): built from what the operator chose, never typed. */
const account = '0123456789abcdef'.repeat(2);
const r2 = (more: object = {}): StorageSettings => ({
  provider: 'r2',
  bucket: 'acme-files',
  access_key_id: 'key',
  account_id: account,
  jurisdiction: 'default',
  ...more,
});
const s3 = (more: object = {}): StorageSettings => ({
  provider: 's3',
  bucket: 'acme-files',
  access_key_id: 'key',
  region: 'ap-south-1',
  ...more,
});
const server = (more: Partial<AppConfig> = {}) =>
  ({
    S3_ENDPOINT: `https://${account}.r2.cloudflarestorage.com`,
    S3_BUCKET: 'acme-files',
    S3_REGION: 'auto',
    S3_FORCE_PATH_STYLE: true,
    ...more,
  }) as AppConfig;

describe('storageAddress', () => {
  it('builds the address of each provider', () => {
    const host = `https://${account}.r2.cloudflarestorage.com`;
    expect(storageAddress(r2(), {})).toEqual({
      endpoint: host,
      origin: host,
      region: 'auto',
      forcePathStyle: true,
    });
    expect(storageAddress(r2({ jurisdiction: 'eu' }), {}).endpoint).toBe(
      `https://${account}.eu.r2.cloudflarestorage.com`,
    );
    expect(storageAddress(s3(), {})).toEqual({
      origin: 'https://acme-files.s3.ap-south-1.amazonaws.com',
      region: 'ap-south-1',
      forcePathStyle: false,
    });
    for (const region of ['us-east-1', 'us-gov-west-1', 'ap-southeast-2', 'eu-central-1']) {
      expect(storageAddress(s3({ region }), {}).region).toBe(region);
    }
  });

  it('uses a stand-in only when the tests name one', () => {
    const base = { STORAGE_S3_ENDPOINT_BASE: 'http://localhost:9100' };
    expect(storageAddress(s3(), base)).toEqual({
      endpoint: 'http://localhost:9100',
      origin: 'http://localhost:9100',
      region: 'ap-south-1',
      forcePathStyle: true,
    });
    expect(storageAddress(r2(), base).origin).toContain('r2.cloudflarestorage.com');
  });

  it('refuses whatever could lead to another host', () => {
    const bad = ['a.b', 'evil.example/', 'Acme', 'a/b', 'a@b', 'a#b', 'a:b', 'a b', '', '-ab', 'x'];
    for (const value of bad) {
      expect(() => storageAddress(r2({ bucket: value }), {}), `r2 bucket ${value}`).toThrow();
      expect(() => storageAddress(s3({ bucket: value }), {}), `s3 bucket ${value}`).toThrow();
      expect(() => storageAddress(r2({ account_id: value }), {}), `account ${value}`).toThrow();
      expect(() => storageAddress(s3({ region: value }), {}), `region ${value}`).toThrow();
    }
    expect(() => storageAddress(r2({ account_id: account.toUpperCase() }), {})).toThrow();
    expect(() => storageAddress(s3({ region: 'cn-north-1' }), {})).toThrow();
    expect(() => storageAddress(s3({ region: 'ap-south-1\n' }), {})).toThrow();
  });
});

describe('sameBucket', () => {
  it("knows the server's own bucket, with and without a trailing slash", () => {
    const place = placeOf(r2(), {});
    expect(sameBucket(place, serverPlace(server())!)).toBe(true);
    for (const end of ['/', '//']) {
      const S3_ENDPOINT = `https://${account}.r2.cloudflarestorage.com${end}`;
      expect(sameBucket(place, serverPlace(server({ S3_ENDPOINT }))!)).toBe(true);
    }
    expect(sameBucket(place, serverPlace(server({ S3_BUCKET: 'other' }))!)).toBe(false);
    expect(sameBucket(place, placeOf(r2({ jurisdiction: 'eu' }), {}))).toBe(false);
    expect(sameBucket(place, placeOf(s3(), {}))).toBe(false);
  });

  it('knows a bucket at Amazon however its address is written', () => {
    for (const S3_ENDPOINT of [undefined, 'https://s3.ap-south-1.amazonaws.com']) {
      expect(
        sameBucket(placeOf(s3(), {}), serverPlace(server({ STORAGE_DRIVER: 's3', S3_ENDPOINT }))!),
      ).toBe(true);
    }
  });
});

describe("the server's own storage", () => {
  it('names its provider', () => {
    expect(serverProvider(server())).toBe('r2');
    expect(serverProvider(server({ S3_ENDPOINT: 'https://s3.eu-west-1.amazonaws.com' }))).toBe(
      's3',
    );
    expect(serverProvider(server({ S3_ENDPOINT: 'http://minio:9000' }))).toBe('other');
    expect(serverProvider(server({ S3_ENDPOINT: undefined }))).toBe('local');
  });

  it('names the address browsers use', () => {
    const minio = {
      S3_ENDPOINT: 'http://minio:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000/',
    };
    expect(serverFileOrigin(server(minio))).toBe('http://localhost:9000');
    expect(serverFileOrigin(server({ S3_ENDPOINT: undefined }))).toBeNull();
    const aws = { STORAGE_DRIVER: 's3', S3_ENDPOINT: undefined, S3_REGION: 'eu-west-1' } as const;
    expect(serverFileOrigin(server(aws))).toBe('https://s3.eu-west-1.amazonaws.com');
    expect(serverFileOrigin(server({ ...aws, S3_FORCE_PATH_STYLE: false }))).toBe(
      'https://acme-files.s3.eu-west-1.amazonaws.com',
    );
  });
});
