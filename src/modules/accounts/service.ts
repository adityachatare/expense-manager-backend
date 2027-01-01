import type { PoolClient } from 'pg';
import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { lockHousehold } from '../household/repository.js';
import { deleteItem, putItem } from '../sync/items.js';
import {
  clearDefaultBank,
  clearDefaultCard,
  findAccount,
  insertBank,
  insertCard,
  saveDefaults,
} from './repository.js';
import type { BankInput, CardInput, DefaultsInput } from './schema.js';

export const putBank = (deps: AppDeps, auth: AuthContext, id: string, input: BankInput) =>
  putItem(deps, auth, 'bank', id, (tx, rev) => insertBank(tx, auth, id, input, rev));

export const putCard = (deps: AppDeps, auth: AuthContext, id: string, input: CardInput) =>
  putItem(deps, auth, 'card', id, (tx, rev) => insertCard(tx, auth, id, input, rev));

export const deleteBank = (deps: AppDeps, auth: AuthContext, id: string) =>
  deleteItem(deps, auth, 'bank', id, (tx) => clearDefaultBank(tx, auth.householdId, id));

export const deleteCard = (deps: AppDeps, auth: AuthContext, id: string) =>
  deleteItem(deps, auth, 'card', id, (tx) => clearDefaultCard(tx, auth.householdId, id));

async function assertUsable(
  tx: PoolClient,
  auth: AuthContext,
  table: 'banks' | 'cards',
  id: string | null,
  cardType?: 'Credit' | 'Debit',
) {
  if (id === null) return;
  const account = await findAccount(tx, auth, table, id);
  if (!account || account.deleted) throw new AppError('NOT_FOUND', 'Account not found');
  if (account.card_type !== cardType) {
    throw new AppError('VALIDATION_ERROR', `This is not a ${cardType} card`);
  }
}

export async function setDefaults(
  { pool }: AppDeps,
  auth: AuthContext,
  input: DefaultsInput,
): Promise<DefaultsInput> {
  await withTransaction(pool, async (tx) => {
    // The lock keeps the accounts from being deleted between the check and the save.
    await lockHousehold(tx, auth.householdId);
    await assertUsable(tx, auth, 'banks', input.bankId);
    await assertUsable(tx, auth, 'cards', input.creditCardId, 'Credit');
    await assertUsable(tx, auth, 'cards', input.debitCardId, 'Debit');
    await saveDefaults(tx, auth.userId, input);
  });
  return input;
}
