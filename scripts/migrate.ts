import { runner } from 'node-pg-migrate';

// Applies all pending migrations. A remote database needs the explicit --remote flag.
const url = process.env.DATABASE_URL_UNPOOLED;
if (!url) throw new Error('DATABASE_URL_UNPOOLED is missing');

const { hostname, pathname } = new URL(url);
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
if (!isLocal && !process.argv.includes('--remote')) {
  throw new Error(`${hostname} is a remote database. Add --remote if you really mean it.`);
}

process.stdout.write(`Migrating ${pathname.slice(1)} on ${hostname}\n`);
const applied = await runner({
  databaseUrl: url,
  dir: 'migrations',
  direction: 'up',
  migrationsTable: 'pgmigrations',
});
process.stdout.write(`Done, ${applied.length} migration(s) applied\n`);
