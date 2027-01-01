import type { Pool, PoolClient } from 'pg';
import { hashSecret, newSecret } from './tokens.js';

type Db = Pool | PoolClient;

export interface NewUser {
  username: string;
  passwordHash: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phone?: string | undefined;
  gender?: string | undefined;
  address?: object | undefined;
}

export async function insertUser(tx: PoolClient, user: NewUser): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO users (username, password_hash, name, email, email_verified, phone, gender, address)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      user.username,
      user.passwordHash,
      user.name,
      user.email,
      user.emailVerified,
      user.phone ?? null,
      user.gender ?? null,
      user.address ?? null,
    ],
  );
  return rows[0]!.id;
}

export async function findLogin(db: Db, username: string) {
  const { rows } = await db.query<{ id: string; password_hash: string }>(
    'SELECT id, password_hash FROM users WHERE username = $1',
    [username],
  );
  return rows[0];
}

export async function isEmailConfirmed(db: Db, email: string): Promise<boolean> {
  const { rowCount } = await db.query('SELECT 1 FROM users WHERE email = $1 AND email_verified', [
    email,
  ]);
  return rowCount !== 0;
}

/** Finds who may get a reset link: only users with a confirmed email. */
export async function findForReset(db: Db, login: string) {
  const { rows } = await db.query<{ id: string; username: string; email: string }>(
    `SELECT id, username, email FROM users
     WHERE email_verified AND (username = $1 OR email = $1)`,
    [login],
  );
  return rows[0];
}

const LINK_MINUTES = { verify: 24 * 60, reset: 30 };
type Purpose = keyof typeof LINK_MINUTES;

export async function createEmailToken(db: Db, purpose: Purpose, userId: string, email: string) {
  const token = newSecret();
  await db.query(
    `INSERT INTO email_tokens (purpose, user_id, email, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
    [purpose, userId, email, hashSecret(token), LINK_MINUTES[purpose]],
  );
  return token;
}

/** Finds the owner of a link, before its user is locked. */
export async function findEmailToken(tx: PoolClient, purpose: Purpose, token: string) {
  const { rows } = await tx.query<{ user_id: string; email: string; used: boolean }>(
    `SELECT user_id, email, used_at IS NOT NULL AS used FROM email_tokens
     WHERE token_hash = $1 AND purpose = $2`,
    [hashSecret(token), purpose],
  );
  return rows[0];
}

/** One atomic statement, so a link can never be used twice. */
export async function consumeEmailToken(tx: PoolClient, purpose: Purpose, token: string) {
  const { rowCount } = await tx.query(
    `UPDATE email_tokens SET used_at = now()
     WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()`,
    [hashSecret(token), purpose],
  );
  return rowCount === 1;
}

export const deleteEmailTokens = (tx: PoolClient, userId: string, purpose?: Purpose) =>
  tx.query(
    `DELETE FROM email_tokens
     WHERE user_id = $1 AND used_at IS NULL AND ($2::text IS NULL OR purpose = $2)`,
    [userId, purpose ?? null],
  );
