import { z } from 'zod';
import { itemId } from '../../validation.js';
import { address, gender, personName, phone } from '../auth/schema.js';

/** Fields that are left out stay as they are. Null clears a field. */
export const patchMeBody = z
  .strictObject({
    name: personName.optional(),
    phone: phone.nullable().optional(),
    gender: gender.nullable().optional(),
    address: address.nullable().optional(),
    photoId: itemId.nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'nothing to change');

export type PatchMeInput = z.output<typeof patchMeBody>;
