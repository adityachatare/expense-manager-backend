import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { createLogger } from '../src/logger.js';

export function validEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
    JWT_SECRET: randomBytes(32).toString('hex'),
    PUBLIC_URL: 'https://api.test',
    EMAIL_PROVIDER: 'log',
    CRON_SECRET: randomBytes(16).toString('hex'),
    ...overrides,
  };
}

/** A real logger that writes to memory. */
export function memoryLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { logger: createLogger(stream), output: () => lines.join('') };
}
