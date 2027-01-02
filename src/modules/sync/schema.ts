import { z } from 'zod';
import { AppError } from '../../errors.js';

export const syncQuery = z.strictObject({ cursor: z.string().min(1).max(500).optional() });

/**
 * The position of the last row that the app has. It belongs to one user, because two members
 * of a household see different items.
 */
export interface Position {
  userId: string;
  rev: number;
  entity: string;
  id: string;
}

const position = z.tuple([
  z.uuid(),
  z.number().int().nonnegative(),
  z.enum(['', 'bank', 'card', 'category', 'expense', 'vehicle']),
  z.string().regex(/^[A-Za-z0-9_-]{0,64}$/),
]);

export const encodeCursor = ({ userId, rev, entity, id }: Position) =>
  Buffer.from(JSON.stringify([userId, rev, entity, id])).toString('base64url');

export const invalidCursor = () =>
  new AppError('VALIDATION_ERROR', 'cursor: is not valid, sync again from the start');

export function decodeCursor(cursor: string): Position {
  try {
    const json: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    const [userId, rev, entity, id] = position.parse(json);
    return { userId, rev, entity, id };
  } catch {
    throw invalidCursor();
  }
}
