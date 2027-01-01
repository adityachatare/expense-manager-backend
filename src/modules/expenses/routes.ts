import type { AppDeps } from '../../deps.js';
import { itemRoutes } from '../sync/itemRoutes.js';
import { expenseBody } from './schema.js';
import { deleteExpense, putExpense } from './service.js';

export const expenseRoutes = (deps: AppDeps) =>
  itemRoutes({
    put: async (auth, id, body) => putExpense(deps, auth, id, expenseBody.parse(body)),
    delete: (auth, id) => deleteExpense(deps, auth, id),
  });
