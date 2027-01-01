import type { Pool, PoolClient } from 'pg';

type Isolation = 'READ COMMITTED' | 'REPEATABLE READ';

/** Runs `work` in one transaction: commits when it returns, rolls back when it throws. */
export async function withTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
  isolation: Isolation = 'READ COMMITTED',
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch((rollbackError: Error) => {
      broken = rollbackError;
    });
    throw err;
  } finally {
    // Passing an error closes the connection instead of reusing it.
    client.release(broken);
  }
}
