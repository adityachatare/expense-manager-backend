import { pino, type DestinationStream, type Logger } from 'pino';

const SECRET_KEYS = [
  'authorization',
  'phone',
  'email',
  'username',
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
];

/** Removes personal data and tokens from free text such as error messages. */
export function scrub(text: string): string {
  return text
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]')
    .replace(/\bpostgres(?:ql)?:\/\/\S+/gi, '[database url]')
    .replace(/[^\s@"'()=]+@[^\s@"'()=]+\.[^\s@"'()=]+/g, '[email]')
    .replace(/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/g, '[phone]');
}

/**
 * Keeps only known safe fields. Database errors also carry `detail` and `where`,
 * which can contain row values, so those are dropped.
 */
function serializeError(err: unknown) {
  if (!(err instanceof Error)) return { message: scrub(String(err)) };
  const { code, constraint, table } = err as Error & Record<string, unknown>;
  return {
    type: err.name,
    message: scrub(err.message),
    stack: scrub(err.stack ?? ''),
    sqlState: code,
    constraint,
    table,
  };
}

export function createLogger(destination?: DestinationStream): Logger {
  const options = {
    base: null,
    serializers: { err: serializeError },
    redact: {
      paths: SECRET_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
      censor: '[redacted]',
    },
  };
  return destination ? pino(options, destination) : pino(options);
}
