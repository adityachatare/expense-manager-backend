import type { Pool } from 'pg';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import type { EmailSender } from './providers/emailSender.js';
import type { PhotoStore } from './providers/photoStore.js';

export interface AppDeps {
  config: Config;
  pool: Pool;
  logger: Logger;
  emailSender: EmailSender;
  photoStore: PhotoStore;
  /** Keeps the function alive until this work is done, after the response was sent. */
  waitUntil: (work: Promise<unknown>) => void;
}

/** Runs work after the response. A failure is only logged. */
export function runInBackground(deps: AppDeps, work: () => Promise<unknown>): void {
  deps.waitUntil(
    work().catch((err: unknown) => deps.logger.error({ err }, 'background work failed')),
  );
}
