import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  base32Encode,
  generateTotpSecret,
  otpauthUri,
  type PasswordService,
} from '../auth/index.js';
import type { Queryable } from '../db/maintenance.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { SecretBox } from '../ports/index.js';
import { operatorTotpContext } from './operator-auth.service.js';

/**
 * Operator accounts are created, reset and disabled ONLY here, by the CLI, over the OWNER connection
 * (MIGRATOR_DATABASE_URL): the console's own role `app_operator` has no INSERT on identity.operator_account and
 * may update only the login bookkeeping columns (migration 0232; the role audit enforces it). There is no API
 * to create an operator, by design (M4-TOPS-01, ED-58).
 *
 * The password is generated (24 random bytes, base64url: 32 characters), so it is never typed on a command
 * line or kept in a shell history, and always passes the password policy; the TOTP secret is generated and
 * stored envelope-encrypted with the master key the api uses. Both are printed once.
 */
export interface OperatorAccountDeps {
  passwords: Pick<PasswordService, 'hash' | 'validate'>;
  secretBox: SecretBox;
  totpIssuer: string;
}

export interface IssuedOperatorCredentials {
  id: string;
  email: string;
  password: string;
  totpSecret: string;
  otpauthUri: string;
}

const emailSchema = z.string().trim().toLowerCase().max(320).pipe(z.email());

export function generateOperatorPassword(): string {
  return randomBytes(24).toString('base64url');
}

async function issueCredentials(
  deps: OperatorAccountDeps,
  id: string,
): Promise<{ password: string; hash: string; secret: Uint8Array; ciphertext: Uint8Array }> {
  const password = generateOperatorPassword();
  const violation = await deps.passwords.validate(password);
  if (violation) throw new Error(`generated password rejected by the policy (${violation})`);
  const secret = generateTotpSecret();
  return {
    password,
    hash: await deps.passwords.hash(password),
    secret,
    ciphertext: await deps.secretBox.encrypt(secret, operatorTotpContext(id)),
  };
}

function issued(
  deps: OperatorAccountDeps,
  id: string,
  email: string,
  c: { password: string; secret: Uint8Array },
) {
  return {
    id,
    email,
    password: c.password,
    totpSecret: base32Encode(c.secret),
    otpauthUri: otpauthUri({
      secret: c.secret,
      account: email,
      issuer: `${deps.totpIssuer} operator`,
    }),
  };
}

/** `operator:create`: a new active operator with a generated password and TOTP secret. */
export async function createOperatorAccount(
  client: Queryable,
  deps: OperatorAccountDeps,
  input: { email: string; displayName: string },
): Promise<IssuedOperatorCredentials> {
  const email = emailSchema.parse(input.email);
  const displayName = z.string().trim().min(1).max(200).parse(input.displayName);
  const exists = await client.query('select 1 from identity.operator_account where email = $1', [
    email,
  ]);
  if (exists.rows.length > 0) throw new Error(`an operator with the email ${email} already exists`);
  const id = uuidv7();
  const c = await issueCredentials(deps, id);
  await client.query(
    `insert into identity.operator_account (id, email, display_name, password_hash, totp_secret_encrypted)
     values ($1, $2, $3, $4, $5)`,
    [id, email, displayName, c.hash, Buffer.from(c.ciphertext)],
  );
  return issued(deps, id, email, c);
}

/**
 * `operator:reset`: a new password AND a new TOTP secret (a lost phone or a leaked password), the account active
 * again, and every session of the operator ended.
 */
export async function resetOperatorAccount(
  client: Queryable,
  deps: OperatorAccountDeps,
  input: { email: string },
): Promise<IssuedOperatorCredentials> {
  const email = emailSchema.parse(input.email);
  const found = await client.query(
    'select id::text as id from identity.operator_account where email = $1',
    [email],
  );
  const id = found.rows[0]?.id as string | undefined;
  if (!id) throw new Error(`no operator with the email ${email}`);
  const c = await issueCredentials(deps, id);
  await client.query('begin');
  try {
    await client.query(
      `update identity.operator_account
          set password_hash = $2, totp_secret_encrypted = $3, totp_last_used_step = null,
              status = 'active', updated_at = now()
        where id = $1`,
      [id, c.hash, Buffer.from(c.ciphertext)],
    );
    await client.query(
      'update identity.operator_session set revoked_at = now() where operator_id = $1 and revoked_at is null',
      [id],
    );
    // the support sessions started with the old credentials end at once too, as on `operator:disable` (security
    // review 2026-12-16, AUDIT B.109): a reset answers a leaked password or a lost phone
    await client.query(
      `update identity.support_session_lookup set ended_at = now(), end_reason = 'operator_signed_out'
        where operator_id = $1 and ended_at is null`,
      [id],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
  return issued(deps, id, email, c);
}

/** `operator:disable`: the operator can no longer sign in; every session ends. Returns false when unknown. */
export async function disableOperatorAccount(
  client: Queryable,
  input: { email: string },
): Promise<boolean> {
  const email = emailSchema.parse(input.email);
  const updated = await client.query(
    `update identity.operator_account set status = 'disabled', updated_at = now()
      where email = $1 returning id::text as id`,
    [email],
  );
  const id = updated.rows[0]?.id as string | undefined;
  if (!id) return false;
  await client.query(
    'update identity.operator_session set revoked_at = now() where operator_id = $1 and revoked_at is null',
    [id],
  );
  // ED-82: the operator's support sessions end at once too (the organisation's half records them as expired at
  // their end; access stops now)
  await client.query(
    `update identity.support_session_lookup set ended_at = now(), end_reason = 'operator_signed_out'
      where operator_id = $1 and ended_at is null`,
    [id],
  );
  return true;
}

/** `operator:list`: who can sign in to the console. */
export async function listOperatorAccounts(client: Queryable) {
  const { rows } = await client.query(
    `select email, display_name, status, created_at, last_login_at
       from identity.operator_account order by created_at`,
  );
  return rows as Array<{
    email: string;
    display_name: string;
    status: string;
    created_at: Date;
    last_login_at: Date | null;
  }>;
}
