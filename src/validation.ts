import { z } from 'zod';

// PostgreSQL cannot store NUL characters or broken Unicode.
const wellFormed = (value: string) => value.isWellFormed() && !value.includes('\0');

/** Trimmed text on a single line. */
export const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^\P{Cc}*$/u, 'must be a single line')
    .refine(wellFormed, 'is not valid text');

/** Trimmed text that may have line breaks. */
export const multiline = (max: number) =>
  z.string().trim().max(max).refine(wellFormed, 'is not valid text');

/** Ids made by the app. */
export const itemId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'is not a valid id');
export const itemParams = z.strictObject({ id: itemId });

export const money = z
  .number()
  .min(0.01)
  .max(99_999_999)
  .refine((value) => Number(value.toFixed(2)) === value, 'must have at most 2 decimals');
