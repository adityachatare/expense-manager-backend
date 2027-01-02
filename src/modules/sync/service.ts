import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { findHousehold, findMembers } from '../household/repository.js';
import { findChanges, type ChangeRow } from './repository.js';
import { decodeCursor, encodeCursor, invalidCursor, type Position } from './schema.js';

const PAGE_SIZE = 1000;
/** Vercel refuses answers over 4.5 MB. Bills can be big, so a page also ends by its size. */
const PAGE_BYTES = 3_000_000;

const toChange = ({ entity, id, deleted, data }: ChangeRow) =>
  deleted ? { entity, id, deleted } : { entity, id, deleted, data };

/** The changes that fit in one page. There is always at least one, so the app moves forward. */
function takePage(rows: ChangeRow[]) {
  const changes: ReturnType<typeof toChange>[] = [];
  let bytes = 0;
  for (const row of rows.slice(0, PAGE_SIZE)) {
    const change = toChange(row);
    bytes += Buffer.byteLength(JSON.stringify(change));
    if (changes.length > 0 && bytes > PAGE_BYTES) break;
    changes.push(change);
  }
  return changes;
}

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
      const changes = takePage(rows);
      const last = rows[changes.length - 1];
      return {
        household: found.household,
        members: await findMembers(tx, auth.householdId),
        changes,
        cursor: last ? encodeCursor({ ...last, userId: auth.userId }) : encodeCursor(start),
        hasMore: rows.length > changes.length,
      };
    },
    'REPEATABLE READ',
  );
}
