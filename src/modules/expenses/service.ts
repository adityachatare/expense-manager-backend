import type { PoolClient } from 'pg';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { findAccount } from '../accounts/repository.js';
import { photoExists } from '../photos/repository.js';
import { deleteItem, putItem } from '../sync/items.js';
import { findVehicleName } from '../vehicles/repository.js';
import { findCategory, insertExpense } from './repository.js';
import type { ExpenseInput } from './schema.js';

async function accountName(
  tx: PoolClient,
  auth: AuthContext,
  table: 'banks' | 'cards',
  id: string | null | undefined,
) {
  if (!id) return null;
  const account = await findAccount(tx, auth, table, id);
  if (!account) throw new AppError('NOT_FOUND', 'Account not found');
  return account.name;
}

async function vehicleNameOf(tx: PoolClient, auth: AuthContext, fuel: ExpenseInput['fuel']) {
  if (!fuel) return null;
  const name = await findVehicleName(tx, auth.householdId, fuel.vehicleId);
  if (name === undefined) throw new AppError('NOT_FOUND', 'Vehicle not found');
  return name;
}

export const putExpense = (deps: AppDeps, auth: AuthContext, id: string, input: ExpenseInput) =>
  putItem(deps, auth, 'expense', id, async (tx, rev) => {
    const category = await findCategory(tx, auth.householdId, input.categoryId);
    if (!category) throw new AppError('NOT_FOUND', 'Category not found');
    const bankName = await accountName(tx, auth, 'banks', input.bankId);
    const cardName = await accountName(tx, auth, 'cards', input.cardId);
    const vehicleName = await vehicleNameOf(tx, auth, input.fuel);
    if (input.photoId && !(await photoExists(tx, auth.householdId, input.photoId, 'bill'))) {
      throw new AppError('NOT_FOUND', 'Photo not found');
    }
    return insertExpense(tx, auth, id, input, { category, bankName, cardName, vehicleName }, rev);
  });

export const deleteExpense = (deps: AppDeps, auth: AuthContext, id: string) =>
  deleteItem(deps, auth, 'expense', id);
