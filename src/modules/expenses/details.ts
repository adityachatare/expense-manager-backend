import { z } from 'zod';
import { itemId, line, money } from '../../validation.js';
import { fuelType } from '../vehicles/schema.js';

const orNull = <T extends z.ZodType>(schema: T) => schema.nullable().default(null);

const quantity = z
  .number()
  .min(0.001)
  .max(99_999)
  .refine((value) => Number(value.toFixed(3)) === value, 'must have at most 3 decimals');

// Decimals are compared as whole numbers, because 0.1 + 0.2 is not 0.3.
const paise = (value: number) => Math.round(value * 100);
const ONE_PAISA = 1000;
/** How far the amount is from quantity x rate, in thousandths of a paisa. */
const difference = (item: { amount: number; quantity: number; rate: number }) =>
  Math.abs(paise(item.amount) * ONE_PAISA - Math.round(item.quantity * 1000) * paise(item.rate));

const billItem = z
  .strictObject({
    name: line(1, 80),
    amount: money,
    quantity: orNull(quantity),
    unit: orNull(z.enum(['piece', 'kg', 'litre'])),
    rate: orNull(money),
  })
  .superRefine(({ amount, quantity, unit, rate }, ctx) => {
    if (quantity === null && unit === null && rate === null) return;
    if (quantity === null || unit === null || rate === null) {
      ctx.addIssue({ code: 'custom', message: 'needs all of quantity, unit and rate, or none' });
    } else if (difference({ amount, quantity, rate }) > ONE_PAISA) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'must be quantity x rate' });
    }
  });

export const bill = z.strictObject({
  items: z.array(billItem).min(1).max(100),
  discount: orNull(money),
});

export const fuel = z.strictObject({
  vehicleId: itemId,
  fuelType,
  quantity,
  rate: money,
  odometerKm: orNull(z.number().int().min(0).max(9_999_999)),
  fullTank: z.boolean(),
});

export const isBillTotal = (amount: number, { items, discount }: z.output<typeof bill>) =>
  paise(amount) === items.reduce((sum, item) => sum + paise(item.amount), 0) - paise(discount ?? 0);

/** Loose on purpose: pumps round, and the app works out the quantity from the amount. */
export function isFuelAmount(amount: number, { quantity, rate }: z.output<typeof fuel>): boolean {
  const off = difference({ amount, quantity, rate });
  return off <= 100 * ONE_PAISA || off <= (paise(amount) * ONE_PAISA) / 100;
}
