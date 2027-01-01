import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../errors.js';

export interface Limit {
  /** What is limited, for example `login:ip:1.2.3.4`. Stored as a hash only. */
  key: string;
  max: number;
  windowSeconds: number;
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('base64url');

/** Counts one use of each limit, and throws RATE_LIMITED if one is used up. */
export async function takeLimits(pool: Pool, limits: Limit[]): Promise<void> {
  for (const { key, max, windowSeconds } of limits) {
    const { rows } = await pool.query<{ count: number; retry_after: number }>(
      `WITH w AS (
         SELECT to_timestamp(floor(extract(epoch FROM now()) / $2::int) * $2::int) AS start
       )
       INSERT INTO rate_limits AS r (key, window_start, count)
       SELECT $1, w.start, 1 FROM w
       ON CONFLICT (key, window_start) DO UPDATE SET count = r.count + 1
       RETURNING count,
         extract(epoch FROM window_start + make_interval(secs => $2::int) - now())::float8
           AS retry_after`,
      [hashKey(key), windowSeconds],
    );
    const row = rows[0]!;
    if (row.count > max) {
      throw new AppError(
        'RATE_LIMITED',
        'Too many tries, please wait',
        Math.max(1, row.retry_after),
      );
    }
  }
}

/** Gives back one use of each limit, for tries that turned out to be fine. */
export async function returnLimits(pool: Pool, limits: Limit[]): Promise<void> {
  for (const { key, windowSeconds } of limits) {
    await pool.query(
      `UPDATE rate_limits SET count = greatest(count - 1, 0)
       WHERE key = $1 AND window_start > now() - make_interval(secs => $2::int)`,
      [hashKey(key), windowSeconds],
    );
  }
}
