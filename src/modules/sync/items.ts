import type { Pool, PoolClient } from 'pg';
import { isoTime } from '../../db/json.js';
import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { lockHousehold, nextRevision } from '../household/repository.js';

export type Entity = 'bank' | 'card' | 'category' | 'expense' | 'vehicle';

const TABLES: Record<Entity, string> = {
  bank: 'banks',
  card: 'cards',
  category: 'categories',
  expense: 'expenses',
  vehicle: 'vehicles',
};

const ownership = `CASE WHEN t.owner_id IS NULL THEN 'joint' ELSE 'personal' END`;
/** True if the account may be seen by the user in $2. */
const isVisible = (table: string) => `(${table}.owner_id IS NULL OR ${table}.owner_id = $2)`;

/**
 * The only place that decides what a user sees of an item. $1 is the household, $2 the user.
 * Personal accounts of the partner are left out, and their names are hidden in expenses.
 */
export const VIEWS: Record<Entity, string> = {
  bank: `
    SELECT t.id, t.rev, t.deleted_at,
      json_build_object('id', t.id, 'name', t.name, 'ownership', ${ownership}) AS data
    FROM banks t WHERE t.household_id = $1 AND ${isVisible('t')}`,
  card: `
    SELECT t.id, t.rev, t.deleted_at,
      json_build_object('id', t.id, 'name', t.name, 'cardType', t.card_type,
        'ownership', ${ownership}) AS data
    FROM cards t WHERE t.household_id = $1 AND ${isVisible('t')}`,
  category: `
    SELECT t.id, t.rev, t.deleted_at,
      json_build_object('id', t.id, 'name', t.name, 'icon', t.icon, 'color', t.color,
        'position', t.position) AS data
    FROM categories t WHERE t.household_id = $1 AND $2::uuid IS NOT NULL`,
  expense: `
    SELECT t.id, t.rev, t.deleted_at,
      json_build_object('id', t.id, 'title', t.title, 'amount', t.amount, 'type', t.type,
        'categoryId', t.category_id, 'categoryName', t.category_name,
        'categoryIcon', t.category_icon, 'categoryColor', t.category_color,
        'date', ${isoTime('t.occurred_at')},
        'paymentMethod', t.payment_method, 'upiApp', t.upi_app,
        'bankId', CASE WHEN ${isVisible('b')} THEN t.bank_id END,
        'bankName', CASE WHEN ${isVisible('b')} THEN t.bank_name END,
        'cardId', CASE WHEN ${isVisible('c')} THEN t.card_id END,
        'cardName', CASE WHEN ${isVisible('c')} THEN t.card_name END,
        'note', t.note, 'photoId', t.photo_id, 'bill', t.bill, 'fuel', t.fuel, 'paidBy', t.paid_by,
        'createdAt', ${isoTime('t.created_at')},
        'updatedAt', ${isoTime('t.updated_at')}) AS data
    FROM expenses t
    LEFT JOIN banks b ON b.household_id = t.household_id AND b.id = t.bank_id
    LEFT JOIN cards c ON c.household_id = t.household_id AND c.id = t.card_id
    WHERE t.household_id = $1`,
  vehicle: `
    SELECT t.id, t.rev, t.deleted_at,
      json_build_object('id', t.id, 'name', t.name, 'vehicleType', t.vehicle_type,
        'fuelType', t.fuel_type, 'numberPlate', t.number_plate) AS data
    FROM vehicles t WHERE t.household_id = $1 AND $2::uuid IS NOT NULL`,
};

async function readItem(db: Pool | PoolClient, auth: AuthContext, entity: Entity, id: string) {
  const { rows } = await db.query<{ deleted: boolean; data: object }>(
    `SELECT deleted_at IS NOT NULL AS deleted, data FROM (${VIEWS[entity]}) v WHERE id = $3`,
    [auth.householdId, auth.userId, id],
  );
  return rows[0];
}

/**
 * Creates an item, or returns the stored one if the id exists, so a retry is safe.
 * `insert` must do nothing on an id conflict, and return the number of new rows.
 */
export function putItem(
  { pool }: AppDeps,
  auth: AuthContext,
  entity: Entity,
  id: string,
  insert: (tx: PoolClient, rev: number) => Promise<number | null>,
): Promise<{ created: boolean; data: object }> {
  return withTransaction(pool, async (tx) => {
    await lockHousehold(tx, auth.householdId);
    const existing = await readItem(tx, auth, entity, id);
    if (existing?.deleted) throw new AppError('DELETED', 'This item was deleted');
    if (existing) return { created: false, data: existing.data };

    const inserted = await insert(tx, await nextRevision(tx, auth.householdId));
    const item = inserted ? await readItem(tx, auth, entity, id) : undefined;
    // The id belongs to an account that the caller may not see.
    if (!item) throw new AppError('NOT_FOUND', 'Not found');
    return { created: true, data: item.data };
  });
}

/** Soft-deletes an item. An unknown or deleted id is fine, nothing happens then. */
export function deleteItem(
  { pool }: AppDeps,
  auth: AuthContext,
  entity: Entity,
  id: string,
  alsoDo?: (tx: PoolClient) => Promise<unknown>,
): Promise<void> {
  return withTransaction(pool, async (tx) => {
    await lockHousehold(tx, auth.householdId);
    const existing = await readItem(tx, auth, entity, id);
    if (!existing || existing.deleted) return;
    await alsoDo?.(tx);
    await tx.query(
      `UPDATE ${TABLES[entity]} SET deleted_at = now(), rev = $3
       WHERE household_id = $1 AND id = $2`,
      [auth.householdId, id, await nextRevision(tx, auth.householdId)],
    );
  });
}
