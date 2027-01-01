import { z } from 'zod';
import { line } from '../../validation.js';

export const categoryBody = z.strictObject({
  name: line(1, 60),
  icon: line(1, 40),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must be like #4CAF50'),
});
export type CategoryInput = z.output<typeof categoryBody>;
