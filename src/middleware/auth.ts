import type { RequestHandler } from 'express';
import type { AppDeps } from '../deps.js';
import { AppError } from '../errors.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';

export interface AuthContext {
  userId: string;
  householdId: string;
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Locals {
    /** Set by requireAuth. Only read it in routes behind requireAuth. */
    auth: AuthContext;
  }
}

/** The user comes from the token, the household always from the database. */
export function requireAuth({ config, pool }: AppDeps): RequestHandler {
  return async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
    if (!token) throw new AppError('UNAUTHENTICATED', 'Please log in');
    const { userId, sessionId } = await verifyAccessToken(config.jwtSecret, token);
    const { rows } = await pool.query<{ household_id: string }>(
      `SELECT household_id FROM memberships m
       WHERE user_id = $1 AND EXISTS (
         SELECT 1 FROM refresh_tokens t
         WHERE t.family_id = $2 AND t.user_id = m.user_id AND t.revoked_at IS NULL
       )`,
      [userId, sessionId],
    );
    if (!rows[0]) throw new AppError('UNAUTHENTICATED', 'Please log in');
    res.locals.auth = { userId, sessionId, householdId: rows[0].household_id };
    next();
  };
}
