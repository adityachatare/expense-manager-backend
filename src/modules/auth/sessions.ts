import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import { ACCESS_TOKEN_SECONDS, hashSecret, newSecret, signAccessToken } from './tokens.js';

const REFRESH_DAYS = 60;
const REUSE_GRACE_SECONDS = 60;

/**
 * Every change to a user's sessions or password first takes this lock, so that
 * a login or refresh can never slip past a password reset. Returns the current hash.
 */
export async function lockUser(tx: PoolClient, userId: string): Promise<string | undefined> {
  const { rows } = await tx.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1 FOR NO KEY UPDATE',
    [userId],
  );
  return rows[0]?.password_hash;
}

/** Call with the user locked, or with a user created in the same transaction. */
export async function issueTokens(
  { config }: AppDeps,
  tx: PoolClient,
  userId: string,
  sessionId: string = randomUUID(),
) {
  const refreshToken = newSecret();
  await tx.query(
    `INSERT INTO refresh_tokens (family_id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
    [sessionId, userId, hashSecret(refreshToken), REFRESH_DAYS],
  );
  return {
    accessToken: await signAccessToken(config.jwtSecret, userId, sessionId),
    refreshToken,
    expiresInSeconds: ACCESS_TOKEN_SECONDS,
  };
}

export async function revokeAllSessions(tx: PoolClient, userId: string): Promise<void> {
  await tx.query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
    [userId],
  );
}

const revokeFamily = (tx: PoolClient, familyId: string) =>
  tx.query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL',
    [familyId],
  );

export async function refresh(deps: AppDeps, refreshToken: string) {
  const hash = hashSecret(refreshToken);
  // Returns undefined instead of throwing, because a throw would undo the revocation.
  const tokens = await withTransaction(deps.pool, async (tx) => {
    const owner = await tx.query<{ user_id: string }>(
      'SELECT user_id FROM refresh_tokens WHERE token_hash = $1',
      [hash],
    );
    const userId = owner.rows[0]?.user_id;
    if (!userId || !(await lockUser(tx, userId))) return undefined;

    // clock_timestamp, because now() is from before the wait for the lock.
    const { rows } = await tx.query<{ family_id: string; valid: boolean; stolen: boolean }>(
      `SELECT family_id,
         revoked_at IS NULL AND expires_at > clock_timestamp() AS valid,
         coalesce(used_at < clock_timestamp() - make_interval(secs => $2), false) AS stolen
       FROM refresh_tokens WHERE token_hash = $1`,
      [hash, REUSE_GRACE_SECONDS],
    );
    const token = rows[0];
    if (!token?.valid) return undefined;
    if (token.stolen) {
      await revokeFamily(tx, token.family_id);
      return undefined;
    }
    await tx.query(
      'UPDATE refresh_tokens SET used_at = coalesce(used_at, clock_timestamp()) WHERE token_hash = $1',
      [hash],
    );
    return issueTokens(deps, tx, userId, token.family_id);
  });
  if (!tokens) throw new AppError('INVALID_REFRESH_TOKEN', 'Please log in again');
  return tokens;
}

/** An unknown token is fine, the session is gone either way. */
export async function logout({ pool }: AppDeps, refreshToken: string): Promise<void> {
  await withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ user_id: string; family_id: string }>(
      'SELECT user_id, family_id FROM refresh_tokens WHERE token_hash = $1',
      [hashSecret(refreshToken)],
    );
    if (!rows[0]) return;
    await lockUser(tx, rows[0].user_id);
    await revokeFamily(tx, rows[0].family_id);
  });
}
