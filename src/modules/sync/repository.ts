import type { PoolClient } from 'pg';
import type { AuthContext } from '../../middleware/auth.js';
import { VIEWS, type Entity } from './items.js';
import type { Position } from './schema.js';

export interface ChangeRow {
  entity: Entity;
  id: string;
  rev: number;
  deleted: boolean;
  data: object;
}

/**
 * Items after `position` in the order (rev, entity, id). Each table gives at most `limit` rows
 * before they are merged. COLLATE "C" makes the order the same on every server.
 */
export async function findChanges(
  tx: PoolClient,
  auth: AuthContext,
  position: Position,
  { limit, withDeleted }: { limit: number; withDeleted: boolean },
): Promise<ChangeRow[]> {
  const perEntity = Object.entries(VIEWS).map(
    ([entity, view]) =>
      `(SELECT '${entity}' AS entity, id, rev, deleted_at IS NOT NULL AS deleted, data
        FROM (${view}) v
        WHERE rev >= $3
          AND (rev, '${entity}' COLLATE "C", id COLLATE "C") > ($3, $4 COLLATE "C", $5 COLLATE "C")
          AND ($6 OR deleted_at IS NULL)
        ORDER BY rev, id COLLATE "C" LIMIT $7)`,
  );
  const { rows } = await tx.query<ChangeRow>(
    `SELECT * FROM (${perEntity.join(' UNION ALL ')}) changes
     ORDER BY rev, entity COLLATE "C", id COLLATE "C" LIMIT $7`,
    [auth.householdId, auth.userId, position.rev, position.entity, position.id, withDeleted, limit],
  );
  return rows;
}
