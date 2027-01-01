import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

declare module 'express-serve-static-core' {
  interface Locals {
    requestId: string;
    log: Logger;
  }
}

/** Gives each request an id and a logger, and logs one line when it ends. */
export function requestId(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const id = randomUUID();
    const startedAt = performance.now();
    // The query string is left out on purpose.
    const { method, path } = req;
    res.locals.requestId = id;
    res.locals.log = logger.child({ requestId: id });
    res.setHeader('X-Request-Id', id);
    res.on('finish', () => {
      const ms = Math.round(performance.now() - startedAt);
      res.locals.log.info({ method, path, status: res.statusCode, ms }, 'request');
    });
    next();
  };
}
