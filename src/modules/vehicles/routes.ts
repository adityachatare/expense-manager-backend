import type { AppDeps } from '../../deps.js';
import { itemRoutes } from '../sync/itemRoutes.js';
import { vehicleBody } from './schema.js';
import { deleteVehicle, putVehicle } from './service.js';

export const vehicleRoutes = (deps: AppDeps) =>
  itemRoutes({
    put: async (auth, id, body) => putVehicle(deps, auth, id, vehicleBody.parse(body)),
    delete: (auth, id) => deleteVehicle(deps, auth, id),
  });
