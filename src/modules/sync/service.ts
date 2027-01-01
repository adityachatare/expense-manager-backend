import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { findHousehold, findMembers } from '../household/repository.js';
import { findChanges } from './repository.js';
import { decodeCursor, encodeCursor, invalidCursor, type Position } from './schema.js';

const PAGE_SIZE = 1000;

export function sync({ pool }: AppDeps, auth: AuthContext, cursor: string | undefined) {
  const start: Position = cursor
    ? decodeCursor(cursor)
    : { userId: auth.userId, rev: 0, entity: '', id: '' };
  if (start.userId !== auth.userId) throw invalidCursor();

  // One snapshot for all queries, so that the page fits the household and members in it.
  return withTransaction(
    pool,
    async (tx) => {
      const found = await findHousehold(tx, auth.householdId);
      if (!found) throw new AppError('UNAUTHENTICATED', 'Please log in');
      // Only possible after the database was restored from a backup.
      if (start.rev > found.revision) throw invalidCursor();

      const rows = await findChanges(tx, auth, start, {
        limit: PAGE_SIZE + 1,
        withDeleted: cursor !== undefined,
      });
      const page = rows.slice(0, PAGE_SIZE);
      const last = page.at(-1);
      return {
        household: found.household,
        members: await findMembers(tx, auth.householdId),
        changes: page.map(({ entity, id, deleted, data }) =>
          deleted ? { entity, id, deleted } : { entity, id, deleted, data },
        ),
        cursor: last ? encodeCursor({ ...last, userId: auth.userId }) : encodeCursor(start),
        hasMore: rows.length > PAGE_SIZE,
      };
    },
    'REPEATABLE READ',
  );
}
