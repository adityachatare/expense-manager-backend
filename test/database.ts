import { createPool } from '../src/db/pool.js';
import { createLogger } from '../src/logger.js';

const DEFAULT_URL = 'postgres://gharkhata:gharkhata@127.0.0.1:54329/gharkhata_test';

/** The test run wipes this database, so any name that does not end in _test is refused. */
export function testDatabaseUrl(url = process.env.TEST_DATABASE_URL ?? DEFAULT_URL): string {
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to run tests on "${name}": the name must end in _test`);
  }
  return url;
}

export const createTestPool = () => createPool(testDatabaseUrl(), createLogger());
