import type { PoolClient } from 'pg';
import type { VehicleInput } from './schema.js';

export async function insertVehicle(
  tx: PoolClient,
  householdId: string,
  id: string,
  { name, vehicleType, fuelType, numberPlate }: VehicleInput,
  rev: number,
) {
  const { rowCount } = await tx.query(
    `INSERT INTO vehicles (household_id, id, name, vehicle_type, fuel_type, number_plate, rev)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
    [householdId, id, name, vehicleType, fuelType, numberPlate, rev],
  );
  return rowCount;
}

/** Also finds a deleted vehicle: the fuel entry may have been made offline before. */
export async function findVehicleName(tx: PoolClient, householdId: string, id: string) {
  const { rows } = await tx.query<{ name: string }>(
    'SELECT name FROM vehicles WHERE household_id = $1 AND id = $2',
    [householdId, id],
  );
  return rows[0]?.name;
}
