import { createHash, randomBytes } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import { AppError } from '../../errors.js';

export const ACCESS_TOKEN_SECONDS = 15 * 60;
const ISSUER = 'gharkhata-api';
const AUDIENCE = 'gharkhata-app';
const TYPE = 'at+jwt';

/** A random secret for refresh tokens and email links. Only its hash is stored. */
export const newSecret = () => randomBytes(32).toString('base64url');
export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest();

const keyOf = (secret: string) => new TextEncoder().encode(secret);

export function signAccessToken(secret: string, userId: string, sessionId: string) {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: TYPE })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_SECONDS}s`)
    .sign(keyOf(secret));
}

export async function verifyAccessToken(secret: string, token: string) {
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), {
      algorithms: ['HS256'],
      typ: TYPE,
      issuer: ISSUER,
      audience: AUDIENCE,
      requiredClaims: ['sub', 'sid', 'exp'],
    });
    return { userId: payload.sub!, sessionId: String(payload.sid) };
  } catch (err) {
    if (err instanceof errors.JWTExpired) {
      throw new AppError('TOKEN_EXPIRED', 'The access token has expired');
    }
    if (err instanceof errors.JOSEError) {
      throw new AppError('UNAUTHENTICATED', 'Please log in');
    }
    throw err;
  }
}
