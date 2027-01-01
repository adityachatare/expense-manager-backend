import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors.js';

export const notFound: RequestHandler = () => {
  throw new AppError('NOT_FOUND', 'Not found');
};

function describeIssues(error: ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length ? `${issue.path.join('.')}: ` : '') + issue.message)
    .join('; ');
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) return new AppError('VALIDATION_ERROR', describeIssues(err));
  // Express and its body parser mark bad requests (broken JSON, too large, bad URL) with a 4xx.
  const status = err instanceof Error && 'status' in err ? err.status : undefined;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const message = status === 413 ? 'Request body is too large' : 'Request could not be read';
    return new AppError('VALIDATION_ERROR', message);
  }
  return new AppError('INTERNAL_ERROR', 'Something went wrong');
}

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  const appError = toAppError(err);
  if (appError.code === 'INTERNAL_ERROR') res.locals.log.error({ err }, 'unhandled error');
  if (res.headersSent) {
    next(err);
    return;
  }
  if (appError.retryAfterSeconds !== undefined) {
    res.setHeader('Retry-After', String(Math.ceil(appError.retryAfterSeconds)));
  }
  const { code, message } = appError;
  res.status(appError.status).json({ error: { code, message, requestId: res.locals.requestId } });
};
