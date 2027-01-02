import { z } from 'zod';
import { line } from '../../validation.js';

export const fuelType = z.enum(['petrol', 'diesel', 'cng']);
export const vehicleBody = z.strictObject({
  name: line(1, 60),
  vehicleType: z.enum(['car', 'twoWheeler', 'other']),
  fuelType,
  numberPlate: line(1, 15).nullable().default(null),
});
export type VehicleInput = z.output<typeof vehicleBody>;
