import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../errors.js';
import { hashSecret, newSecret } from '../auth/tokens.js';

type Db = Pool | PoolClient;

const householdGone = () => new AppError('UNAUTHENTICATED', 'Please log in');

export async function findHousehold(db: Db, householdId: string) {
  const { rows } = await db.query<{ household: object; revision: number }>(
    `SELECT revision, json_build_object('id', id, 'name', name, 'currency', currency,
       'monthlyBudget', monthly_budget) AS household
     FROM households WHERE id = $1`,
    [householdId],
  );
  return rows[0];
}

/** The admin comes first. */
export async function findMembers(db: Db, householdId: string) {
  const { rows } = await db.query<{ member: object }>(
    `SELECT json_build_object('id', u.id, 'name', u.name, 'role', m.role,
       'photoId', u.photo_id) AS member
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.household_id = $1 ORDER BY m.role`,
    [householdId],
  );
  return rows.map(({ member }) => member);
}

export const updateBudget = (tx: PoolClient, householdId: string, monthlyBudget: number) =>
  tx.query('UPDATE households SET monthly_budget = $2 WHERE id = $1', [householdId, monthlyBudget]);

/**
 * Waits for other changes of this household and keeps new ones out until the transaction ends.
 * Take it before any other lock.
 */
export async function lockHousehold(tx: PoolClient, householdId: string): Promise<void> {
  const { rowCount } = await tx.query('SELECT 1 FROM households WHERE id = $1 FOR NO KEY UPDATE', [
    householdId,
  ]);
  if (!rowCount) throw householdGone();
}

/**
 * Starts a change that the partner's phone must hear about. It locks the household until the
 * end of the transaction, so take it before any other lock. Save the result as `rev` on every
 * synced row that changes.
 */
export async function nextRevision(tx: PoolClient, householdId: string): Promise<number> {
  const { rows } = await tx.query<{ revision: number }>(
    'UPDATE households SET revision = revision + 1 WHERE id = $1 RETURNING revision',
    [householdId],
  );
  if (!rows[0]) throw householdGone();
  return rows[0].revision;
}

export async function insertHousehold(tx: PoolClient, name: string, currency: string) {
  const { rows } = await tx.query<{ id: string }>(
    'INSERT INTO households (name, currency, revision) VALUES ($1, $2, 1) RETURNING id',
    [name, currency],
  );
  return rows[0]!.id;
}

export const insertMember = (
  tx: PoolClient,
  userId: string,
  householdId: string,
  role: 'admin' | 'spouse',
) =>
  tx.query('INSERT INTO memberships (user_id, household_id, role) VALUES ($1, $2, $3)', [
    userId,
    householdId,
    role,
  ]);

export async function countMembers(tx: PoolClient, householdId: string): Promise<number> {
  const { rows } = await tx.query<{ count: number }>(
    'SELECT count(*) FROM memberships WHERE household_id = $1',
    [householdId],
  );
  return rows[0]!.count;
}

/** Replaces the open invite of the household. Returns the secret for the link. */
export async function replaceInvite(
  tx: PoolClient,
  householdId: string,
  invite: { name: string; email: string },
): Promise<string> {
  const token = newSecret();
  await tx.query(
    `DELETE FROM household_invites
     WHERE household_id = $1 AND accepted_at IS NULL AND declined_at IS NULL`,
    [householdId],
  );
  await tx.query(
    `INSERT INTO household_invites (household_id, name, email, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '30 days')`,
    [householdId, invite.name, invite.email, hashSecret(token)],
  );
  return token;
}

/** An invite that is open and not expired. */
export async function findOpenInvite(db: Db, token: string) {
  const { rows } = await db.query<{
    id: string;
    household_id: string;
    name: string;
    email: string;
    household_name: string;
    invited_by: string;
  }>(
    `SELECT i.id, i.household_id, i.name, i.email, h.name AS household_name, u.name AS invited_by
     FROM household_invites i
     JOIN households h ON h.id = i.household_id
     JOIN memberships m ON m.household_id = h.id AND m.role = 'admin'
     JOIN users u ON u.id = m.user_id
     WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.declined_at IS NULL
       AND i.expires_at > now()`,
    [hashSecret(token)],
  );
  return rows[0];
}

export const closeInvite = (db: Db, inviteId: string, how: 'accepted' | 'declined') =>
  db.query(
    `UPDATE household_invites SET ${how}_at = now()
     WHERE id = $1 AND accepted_at IS NULL AND declined_at IS NULL`,
    [inviteId],
  );
