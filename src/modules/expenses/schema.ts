import { z } from 'zod';
import { itemId, line, money, multiline } from '../../validation.js';
import { bill, fuel, isBillTotal, isFuelAmount } from './details.js';

const optional = <T extends z.ZodType>(schema: T) => schema.nullable().optional();

export const expenseBody = z
  .strictObject({
    title: line(1, 120),
    amount: money,
    type: z.enum(['expense', 'income']),
    categoryId: itemId,
    date: z.iso
      .datetime({ offset: true })
      .refine((date) => /^(?:19|20)\d\d-/.test(date), 'must be between 1900 and 2099'),
    paymentMethod: z.enum(['UPI', 'Cash', 'Card', 'NetBanking']),
    upiApp: optional(z.enum(['GPay', 'PhonePe', 'Paytm', 'BHIM'])),
    bankId: optional(itemId),
    cardId: optional(itemId),
    note: optional(multiline(500)),
    photoId: optional(itemId),
    bill: optional(bill),
    fuel: optional(fuel),
  })
  .superRefine(({ amount, type, paymentMethod, upiApp, bankId, cardId, bill, fuel }, ctx) => {
    const refuse = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message });
    if (upiApp && paymentMethod !== 'UPI') refuse('upiApp', 'is only for UPI');
    if (bankId && paymentMethod !== 'UPI' && paymentMethod !== 'NetBanking') {
      refuse('bankId', 'is only for UPI and NetBanking');
    }
    if (cardId && paymentMethod !== 'Card') refuse('cardId', 'is only for Card');
    if (bill && fuel) refuse('fuel', 'cannot be used together with bill');
    if (bill && type !== 'expense') refuse('bill', 'is only for an expense');
    if (fuel && type !== 'expense') refuse('fuel', 'is only for an expense');
    if (bill && !isBillTotal(amount, bill)) {
      refuse('amount', 'must be the sum of the items minus the discount');
    }
    if (fuel && !isFuelAmount(amount, fuel)) refuse('amount', 'does not fit quantity x rate');
  });
export type ExpenseInput = z.output<typeof expenseBody>;
