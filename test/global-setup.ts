import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { testDatabaseUrl } from './database.js';

/** Rebuilds the test database from the migrations, once per test run. */
export default async function setup() {
  const databaseUrl = testDatabaseUrl();
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>('SELECT current_database() AS name');
    if (!rows[0]?.name.endsWith('_test')) throw new Error('Not connected to a _test database');
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } finally {
    await client.end();
  }
  await runner({
    databaseUrl,
    dir: 'migrations',
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => undefined,
  });
}
