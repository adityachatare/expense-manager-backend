import { z } from 'zod';
import { line } from '../../validation.js';

const text = (max: number) => line(1, max);

export const personName = text(60);
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('must be an email address'));
const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9._]{2,29}$/,
    'must be 3 to 30 letters, digits, dots or underscores, and start with a letter or digit',
  );
const newPassword = z.string().min(8).max(128);
// An existing password is not checked against the rules, only kept to a sane size.
const password = z.string().min(1).max(128);
const token = z.string().regex(/^[\w-]{43}$/, 'is not valid');

export const phone = z
  .string()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\+91[6-9]\d{9}$/, 'must be +91 and 10 digits'));
export const gender = z.enum(['Male', 'Female', 'Other']);
export const address = z.strictObject({
  street: text(200),
  city: text(60),
  state: text(60),
  pincode: z.string().regex(/^\d{6}$/, 'must be 6 digits'),
  country: text(60),
});

/** An empty or missing name becomes "Partner". */
export const inviteBody = z.strictObject({
  name: line(0, 60)
    .default('')
    .transform((name) => name || 'Partner'),
  email,
});

const profile = { phone: phone.optional(), gender: gender.optional(), address: address.optional() };

export const signupBody = z
  .strictObject({
    username,
    password: newPassword,
    name: personName,
    email,
    currency: z.enum(['₹', '$', '€', '£']),
    ...profile,
    partner: inviteBody.optional(),
  })
  .refine((body) => body.partner?.email !== body.email, {
    path: ['partner', 'email'],
    message: 'must not be your own email',
  });
export const joinBody = z.strictObject({
  token,
  username,
  password: newPassword,
  name: personName.optional(),
  ...profile,
});
// Anything that cannot be a username is simply a wrong login.
export const loginBody = z.strictObject({
  username: text(254).toLowerCase(),
  password,
});
export const refreshBody = z.strictObject({ refreshToken: token });
export const linkBody = z.strictObject({ token });
export const forgotBody = z.strictObject({
  login: text(254).toLowerCase(),
});
export const resetBody = z.strictObject({ token, password: newPassword });
export const changePasswordBody = z.strictObject({ currentPassword: password, newPassword });
export const changeEmailBody = z.strictObject({ email, password });

export type SignupInput = z.output<typeof signupBody>;
export type JoinInput = z.output<typeof joinBody>;
export type InviteInput = z.output<typeof inviteBody>;
