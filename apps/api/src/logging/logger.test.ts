import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/env.js';
import { runWithRequestContext } from '../context/request-context.js';
import {
  REDACTED_LOG_FIELDS,
  createLogger,
  maskReferer,
  maskSecretPath,
  pinoHttpParams,
} from './logger.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString('utf8'));
      cb();
    },
  });
  const logger = createLogger(
    loadConfig({
      DATABASE_URL: 'postgres://u:p@h:5432/d',
      IDENTITY_DATABASE_URL: 'postgres://u:p@h:5432/d',
      LOG_LEVEL: 'trace',
    }),
    stream,
  );
  return { logger, output: () => lines.join('') };
}

describe('structured logging (M1-OPS-01)', () => {
  it('emits one JSON object per line with service, role and commit', () => {
    const { logger, output } = capture();
    logger.info({ a: 1 }, 'hello');
    const line = JSON.parse(output().trim());
    expect(line).toMatchObject({ msg: 'hello', a: 1, service: 'assettracker-api', role: 'api' });
    expect(line.time).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('adds request_id, tenant_id and actor_id from the ambient context', () => {
    const { logger, output } = capture();
    runWithRequestContext(
      { requestId: 'req-1', tenantId: '0190aaaa-0000-7000-8000-00000000000a', actorId: 'act-1' },
      () => logger.info('inside'),
    );
    logger.info('outside');
    const [inside, outside] = output()
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(inside).toMatchObject({
      request_id: 'req-1',
      tenant_id: '0190aaaa-0000-7000-8000-00000000000a',
      actor_id: 'act-1',
    });
    expect(outside.request_id).toBeUndefined();
    expect(outside.tenant_id).toBeUndefined();
  });

  it('REDACTION: passwords, tokens, keys and secrets never appear, at any nesting level', () => {
    const { logger, output } = capture();
    const secretValue = 'SUPER-SECRET-VALUE-123';
    for (const field of REDACTED_LOG_FIELDS) {
      logger.info({ [field]: secretValue }, `top ${field}`);
      logger.info({ body: { [field]: secretValue } }, `nested ${field}`);
      logger.info({ req: { body: { user: { [field]: secretValue } } } }, `deep ${field}`);
    }
    logger.info(
      {
        req: {
          headers: {
            authorization: `Bearer ${secretValue}`,
            cookie: `sid=${secretValue}`,
            'x-api-key': secretValue,
            'x-csrf-token': secretValue,
            'x-razorpay-signature': secretValue,
            'stripe-signature': secretValue,
            'paddle-signature': secretValue,
            'x-webhook-signature': secretValue,
            'x-webhook-timestamp': secretValue,
          },
        },
      },
      'headers',
    );
    const text = output();
    expect(text).not.toContain(secretValue);
    expect(text).toContain('[REDACTED]');
    expect(text.trim().split('\n')).toHaveLength(REDACTED_LOG_FIELDS.length * 3 + 1);
  });

  it('keeps non-sensitive fields', () => {
    const { logger, output } = capture();
    logger.info({ assetTag: 'LT-001', body: { name: 'Laptop' } }, 'ok');
    expect(output()).toContain('LT-001');
    expect(output()).toContain('Laptop');
  });

  it('never logs the secret of an invitation link or a signed file link in a request path (SR-07)', () => {
    const secret = 'Zx9-invitation-secret_abc';
    expect(maskSecretPath(`/v1/auth/invitations/${secret}`)).toBe(
      '/v1/auth/invitations/[REDACTED]',
    );
    expect(maskSecretPath(`/v1/files/${secret}?download=1`)).toBe(
      '/v1/files/[REDACTED]?download=1',
    );
    expect(maskSecretPath('/v1/auth/invitations/accept')).toBe('/v1/auth/invitations/accept');
    expect(maskSecretPath('/v1/assets/123')).toBe('/v1/assets/123');
    // the request serializer of the HTTP logger
    const params = pinoHttpParams(
      loadConfig({
        DATABASE_URL: 'postgres://u:p@h:5432/d',
        IDENTITY_DATABASE_URL: 'postgres://u:p@h:5432/d',
      }),
    );
    const http = params.pinoHttp as { serializers?: { req?: (r: unknown) => unknown } };
    expect(http.serializers?.req).toBeTypeOf('function');
    const logged = JSON.stringify(
      http.serializers!.req!({
        method: 'GET',
        url: `/v1/auth/invitations/${secret}`,
        params: { token: secret },
      }),
    );
    expect(logged).not.toContain(secret);
    expect(logged).toContain('/v1/auth/invitations/[REDACTED]');
  });

  it('never logs the query or fragment of a Referer (a mailed link page holds its secret there)', () => {
    const secret = 'Rf7-reset-secret_abcdefghijklmnop';
    expect(maskReferer(`https://app.example.com/reset-password/?token=${secret}`)).toBe(
      'https://app.example.com/reset-password/?[REDACTED]',
    );
    expect(maskReferer(`https://app.example.com/invitation/#token=${secret}`)).toBe(
      'https://app.example.com/invitation/?[REDACTED]',
    );
    expect(maskReferer('https://app.example.com/assets/')).toBe('https://app.example.com/assets/');
    const params = pinoHttpParams(
      loadConfig({
        DATABASE_URL: 'postgres://u:p@h:5432/d',
        IDENTITY_DATABASE_URL: 'postgres://u:p@h:5432/d',
      }),
    );
    const serialize = (params.pinoHttp as { serializers: { req: (r: unknown) => unknown } })
      .serializers.req;
    const request = {
      method: 'GET',
      url: '/v1/auth/me',
      headers: {
        referer: `https://app.example.com/reset-password/?token=${secret}`,
        host: 'app.example.com',
      },
    };
    const logged = JSON.stringify(serialize(request));
    expect(logged).not.toContain(secret);
    expect(logged).toContain('https://app.example.com/reset-password/?[REDACTED]');
    expect(logged).toContain('app.example.com');
    // the request itself is not changed (Fastify keeps using it)
    expect(request.headers.referer).toContain(secret);
    // a Referer with no query is logged as it is, and the same object comes back
    const plain = {
      method: 'GET',
      url: '/v1/assets',
      headers: { referer: 'https://app.example.com/assets/' },
    };
    expect(serialize(plain)).toBe(plain);
  });

  it("never logs the token of a receiver's confirmation link: not in the page's path, not in the answer's body (ED-109)", () => {
    const secret = 'Rc9-receipt-secret_abcdefghijklmnop';
    expect(maskSecretPath(`/v1/receipt-links/${secret}`)).toBe('/v1/receipt-links/[REDACTED]');
    expect(maskSecretPath(`/v1/receipt-links/${secret}?x=1`)).toBe(
      '/v1/receipt-links/[REDACTED]?x=1',
    );
    expect(maskSecretPath('/v1/receipt-links/answer')).toBe('/v1/receipt-links/answer');
    const { logger, output } = capture();
    logger.info({ req: { body: { token: secret, answer: 'confirmed' } } }, 'answer');
    expect(output()).not.toContain(secret);
    expect(output()).toContain('confirmed');
  });
});
