import type { AppDeps } from '../../deps.js';
import type { AuthContext } from '../../middleware/auth.js';
import { deleteItem, putItem } from '../sync/items.js';
import { insertVehicle } from './repository.js';
import type { VehicleInput } from './schema.js';

export const putVehicle = (deps: AppDeps, auth: AuthContext, id: string, input: VehicleInput) =>
  putItem(deps, auth, 'vehicle', id, (tx, rev) =>
    insertVehicle(tx, auth.householdId, id, input, rev),
  );

/** Fuel entries stay: that money was spent. */
export const deleteVehicle = (deps: AppDeps, auth: AuthContext, id: string) =>
  deleteItem(deps, auth, 'vehicle', id);
