import type { PoolClient } from 'pg';
import type { AuthContext } from '../../middleware/auth.js';
import type { BankInput, CardInput, DefaultsInput } from './schema.js';

const ownerOf = (auth: AuthContext, { ownership }: BankInput) =>
  ownership === 'personal' ? auth.userId : null;

export async function insertBank(
  tx: PoolClient,
  auth: AuthContext,
  id: string,
  input: BankInput,
  rev: number,
) {
  const { rowCount } = await tx.query(
    `INSERT INTO banks (household_id, id, name, owner_id, rev) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`,
    [auth.householdId, id, input.name, ownerOf(auth, input), rev],
  );
  return rowCount;
}

export async function insertCard(
  tx: PoolClient,
  auth: AuthContext,
  id: string,
  input: CardInput,
  rev: number,
) {
  const { rowCount } = await tx.query(
    `INSERT INTO cards (household_id, id, name, card_type, owner_id, rev)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING`,
    [auth.householdId, id, input.name, input.cardType, ownerOf(auth, input), rev],
  );
  return rowCount;
}

interface Account {
  name: string;
  deleted: boolean;
  card_type?: 'Credit' | 'Debit';
}

/** Finds an account that the caller may use, also if it is deleted. */
export async function findAccount(
  tx: PoolClient,
  auth: AuthContext,
  table: 'banks' | 'cards',
  id: string,
) {
  const { rows } = await tx.query<Account>(
    `SELECT *, deleted_at IS NOT NULL AS deleted FROM ${table}
     WHERE household_id = $1 AND id = $3 AND (owner_id IS NULL OR owner_id = $2)`,
    [auth.householdId, auth.userId, id],
  );
  return rows[0];
}

/** Removes a bank from the payment defaults of every member. */
export const clearDefaultBank = (tx: PoolClient, householdId: string, bankId: string) =>
  tx.query(
    `UPDATE payment_defaults SET bank_id = NULL
     WHERE bank_id = $2
       AND user_id IN (SELECT user_id FROM memberships WHERE household_id = $1)`,
    [householdId, bankId],
  );

/** Removes a card from the payment defaults of every member. */
export const clearDefaultCard = (tx: PoolClient, householdId: string, cardId: string) =>
  tx.query(
    `UPDATE payment_defaults SET credit_card_id = nullif(credit_card_id, $2),
       debit_card_id = nullif(debit_card_id, $2)
     WHERE $2 IN (credit_card_id, debit_card_id)
       AND user_id IN (SELECT user_id FROM memberships WHERE household_id = $1)`,
    [householdId, cardId],
  );

export const clearAllDefaults = (tx: PoolClient, householdId: string) =>
  tx.query(
    `DELETE FROM payment_defaults
     WHERE user_id IN (SELECT user_id FROM memberships WHERE household_id = $1)`,
    [householdId],
  );

export const saveDefaults = (tx: PoolClient, userId: string, input: DefaultsInput) =>
  tx.query(
    `INSERT INTO payment_defaults (user_id, bank_id, credit_card_id, debit_card_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET bank_id = excluded.bank_id,
       credit_card_id = excluded.credit_card_id, debit_card_id = excluded.debit_card_id`,
    [userId, input.bankId, input.creditCardId, input.debitCardId],
  );
