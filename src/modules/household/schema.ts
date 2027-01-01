import { z } from 'zod';
import { money } from '../../validation.js';

export const budgetBody = z.strictObject({ monthlyBudget: money });
/** The fixed text makes sure that nobody resets by accident. */
export const resetBody = z.strictObject({ confirm: z.literal('RESET') });
