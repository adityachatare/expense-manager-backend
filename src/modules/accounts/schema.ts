import { z } from 'zod';
import { itemId, line } from '../../validation.js';

const ownership = z.enum(['joint', 'personal']);
export const bankBody = z.strictObject({ name: line(1, 60), ownership });
export const cardBody = bankBody.extend({ cardType: z.enum(['Credit', 'Debit']) });
export const defaultsBody = z.strictObject({
  bankId: itemId.nullable(),
  creditCardId: itemId.nullable(),
  debitCardId: itemId.nullable(),
});

export type BankInput = z.output<typeof bankBody>;
export type CardInput = z.output<typeof cardBody>;
export type DefaultsInput = z.output<typeof defaultsBody>;
