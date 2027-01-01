import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { deleteItem, putItem } from '../sync/items.js';
import { countCategories, insertCategory } from './repository.js';
import type { CategoryInput } from './schema.js';

export const putCategory = (deps: AppDeps, auth: AuthContext, id: string, input: CategoryInput) =>
  putItem(deps, auth, 'category', id, (tx, rev) =>
    insertCategory(tx, auth.householdId, id, input, rev),
  );

/** The count is safe because deleteItem holds the household lock. */
export const deleteCategory = (deps: AppDeps, auth: AuthContext, id: string) =>
  deleteItem(deps, auth, 'category', id, async (tx) => {
    if ((await countCategories(tx, auth.householdId)) <= 1) {
      throw new AppError('LAST_CATEGORY', 'The last category cannot be deleted');
    }
  });
