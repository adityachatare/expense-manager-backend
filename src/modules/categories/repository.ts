import type { PoolClient } from 'pg';
import type { CategoryInput } from './schema.js';

/** Adds the category at the end of the list. */
export async function insertCategory(
  tx: PoolClient,
  householdId: string,
  id: string,
  { name, icon, color }: CategoryInput,
  rev: number,
) {
  const { rowCount } = await tx.query(
    `INSERT INTO categories (household_id, id, name, icon, color, rev, position)
     SELECT $1, $2, $3, $4, $5, $6, coalesce(max(position), -1) + 1
     FROM categories WHERE household_id = $1
     ON CONFLICT DO NOTHING`,
    [householdId, id, name, icon, color, rev],
  );
  return rowCount;
}

export async function countCategories(tx: PoolClient, householdId: string): Promise<number> {
  const { rows } = await tx.query<{ count: number }>(
    'SELECT count(*) FROM categories WHERE household_id = $1 AND deleted_at IS NULL',
    [householdId],
  );
  return rows[0]!.count;
}
