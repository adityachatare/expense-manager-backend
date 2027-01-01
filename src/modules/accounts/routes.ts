import type { AppDeps } from '../../deps.js';
import { itemRoutes } from '../sync/itemRoutes.js';
import { bankBody, cardBody } from './schema.js';
import { deleteBank, deleteCard, putBank, putCard } from './service.js';

export const bankRoutes = (deps: AppDeps) =>
  itemRoutes({
    put: async (auth, id, body) => putBank(deps, auth, id, bankBody.parse(body)),
    delete: (auth, id) => deleteBank(deps, auth, id),
  });

export const cardRoutes = (deps: AppDeps) =>
  itemRoutes({
    put: async (auth, id, body) => putCard(deps, auth, id, cardBody.parse(body)),
    delete: (auth, id) => deleteCard(deps, auth, id),
  });
