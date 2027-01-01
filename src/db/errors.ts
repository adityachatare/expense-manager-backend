import pg from 'pg';

/** True if `err` is a unique violation of this constraint or index. */
export const violates = (err: unknown, constraint: string): boolean =>
  err instanceof pg.DatabaseError && err.code === '23505' && err.constraint === constraint;
