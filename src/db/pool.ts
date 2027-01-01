import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';
import type { Logger } from 'pino';

/**
 * The one place where numeric and bigint columns become JavaScript numbers.
 * Money is numeric(12,2) and revisions are small, so both fit exactly.
 */
function toNumber(value: string): number {
  const number = Number(value);
  if (Math.abs(number) > Number.MAX_SAFE_INTEGER) throw new RangeError('Number is too large');
  return number;
}

const types = new pg.TypeOverrides();
types.setTypeParser(pg.types.builtins.NUMERIC, toNumber);
types.setTypeParser(pg.types.builtins.INT8, toNumber);

export function createPool(connectionString: string, logger: Logger): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
    types,
  });
  attachDatabasePool(pool);
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => logger.error({ err }, 'idle database connection failed'));
  return pool;
}
