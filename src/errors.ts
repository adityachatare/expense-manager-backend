export const STATUS_BY_CODE = {
  VALIDATION_ERROR: 400,
  INVALID_LINK: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  INVALID_REFRESH_TOKEN: 401,
  INVALID_CREDENTIALS: 401,
  NOT_FOUND: 404,
  USERNAME_TAKEN: 409,
  ACCOUNT_EXISTS: 409,
  HOUSEHOLD_FULL: 409,
  LAST_CATEGORY: 409,
  INVITE_UNAVAILABLE: 409,
  DELETED: 410,
  PHOTO_TOO_LARGE: 413,
  UNSUPPORTED_PHOTO: 415,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  EMAIL_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof STATUS_BY_CODE;

/** An error whose code and message are safe to send to the client. */
export class AppError extends Error {
  override name = 'AppError';
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.status = STATUS_BY_CODE[code];
  }
}
