import { randomBytes } from 'node:crypto';
import { S3StorageAdapter } from '../../src/storage/index.js';
import { s3Env } from '../files/support.js';

/**
 * Two separate S3 servers (MinIO) for the operator console's Storage settings (ED-102): the first (`S3_ENDPOINT`) is
 * the server's own storage and takes any region, the second (`S3_SECOND_ENDPOINT`) stands in for Amazon S3 in Mumbai
 * and refuses every other region. CI starts both; without them the suites are skipped, which CI does not accept
 * (scripts/ci/assert-no-skips.mjs). Locally:
 *
 *   docker run -d --name minio-second -p 9100:9000 --user 0 -e MINIO_ROOT_USER=minioadmin \
 *     -e MINIO_ROOT_PASSWORD=minioadmin-dev -e MINIO_SITE_REGION=ap-south-1 chainguard/minio:latest server /data
 */
export const SECOND_REGION = 'ap-south-1';
export const storageServers =
  s3Env && process.env.S3_SECOND_ENDPOINT
    ? { first: s3Env.endpoint, second: process.env.S3_SECOND_ENDPOINT }
    : null;
export const storageKey = {
  id: s3Env?.accessKeyId ?? '',
  secret: s3Env?.secretAccessKey ?? '',
};
/** Accepted by no server; made up for each run. */
export const wrongSecret = (): string => randomBytes(20).toString('hex');

/** A client of a bucket on one of the two servers. */
export function storageClient(
  server: 'first' | 'second',
  bucket: string,
  more: Partial<ConstructorParameters<typeof S3StorageAdapter>[0]> = {},
): S3StorageAdapter {
  return new S3StorageAdapter({
    endpoint: storageServers![server],
    region: SECOND_REGION,
    bucket,
    accessKeyId: storageKey.id,
    secretAccessKey: storageKey.secret,
    forcePathStyle: true,
    createBucket: false,
    ...more,
  });
}

/** The same, created when it is missing, and without files of an earlier run. */
export async function emptyBucket(
  server: 'first' | 'second',
  bucket: string,
): Promise<S3StorageAdapter> {
  const client = storageClient(server, bucket, { createBucket: true });
  await client.ensureReady();
  for (;;) {
    const { files, more } = await client.list({ prefix: 'tenants/', limit: 1000 });
    await Promise.all(files.map(({ key }) => client.delete(key)));
    if (!more) return client;
  }
}
