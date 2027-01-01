import type { Pool } from 'pg';

// Email tokens stay one more day, so that a repeated confirmation still gets a good answer.
// The longest rate limit window is one day.
const EXPIRED = {
  email_tokens: `expires_at < now() - interval '1 day'`,
  refresh_tokens: 'expires_at < now()',
  rate_limits: `window_start < now() - interval '2 days'`,
};
export type ExpiringTable = keyof typeof EXPIRED;

export async function deleteExpired(pool: Pool, table: ExpiringTable, limit: number) {
  const { rowCount } = await pool.query(
    `DELETE FROM ${table} WHERE ctid = ANY (ARRAY(
       SELECT ctid FROM ${table} WHERE ${EXPIRED[table]} LIMIT $1))`,
    [limit],
  );
  return rowCount ?? 0;
}
