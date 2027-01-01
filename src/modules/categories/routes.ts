import type { AppDeps } from '../../deps.js';
import { itemRoutes } from '../sync/itemRoutes.js';
import { categoryBody } from './schema.js';
import { deleteCategory, putCategory } from './service.js';

export const categoryRoutes = (deps: AppDeps) =>
  itemRoutes({
    put: async (auth, id, body) => putCategory(deps, auth, id, categoryBody.parse(body)),
    delete: (auth, id) => deleteCategory(deps, auth, id),
  });
