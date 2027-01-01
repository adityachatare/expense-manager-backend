import type { PoolClient } from 'pg';
import { violates } from '../../db/errors.js';
import { returnLimits, takeLimits, type Limit } from '../../db/rateLimit.js';
import { withTransaction } from '../../db/tx.js';
import { runInBackground, type AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { restoreDefaultCategories } from '../categories/defaults.js';
import {
  closeInvite,
  countMembers,
  findOpenInvite,
  insertHousehold,
  insertMember,
  nextRevision,
  replaceInvite,
} from '../household/repository.js';
import { getMe } from '../me/repository.js';
import { sendInviteEmail, sendResetEmail, sendVerifyEmail } from './emails.js';
import { assertGoodPassword, hashPassword, verifyPassword } from './passwords.js';
import {
  consumeEmailToken,
  createEmailToken,
  deleteEmailTokens,
  findEmailToken,
  findForReset,
  findLogin,
  insertUser,
  isEmailConfirmed,
} from './repository.js';
import type { JoinInput, SignupInput } from './schema.js';
import { issueTokens, lockUser, revokeAllSessions } from './sessions.js';

const QUARTER_HOUR = 15 * 60;
const HOUR = 3600;

const wrongCredentials = () =>
  new AppError('INVALID_CREDENTIALS', 'The username or password is wrong');
const emailTaken = () =>
  new AppError('ACCOUNT_EXISTS', 'This email already belongs to another account');
const inviteUnavailable = () =>
  new AppError('INVITE_UNAVAILABLE', 'This invite is not valid any more');
const invalidLink = () => new AppError('INVALID_LINK', 'This link is not valid any more');

/** Checks a password with all limits. The try is counted first and given back if it was right. */
async function checkPassword({ pool }: AppDeps, username: string, password: string, ip: string) {
  const limits: Limit[] = [
    { key: `login:both:${username}:${ip}`, max: 5, windowSeconds: QUARTER_HOUR },
    { key: `login:ip:${ip}`, max: 50, windowSeconds: QUARTER_HOUR },
    { key: `login:user:${username}`, max: 30, windowSeconds: QUARTER_HOUR },
  ];
  await takeLimits(pool, limits);
  const user = await findLogin(pool, username);
  if (!(await verifyPassword(password, user?.password_hash)) || !user) throw wrongCredentials();
  await returnLimits(pool, limits);
  return user;
}

export async function login(deps: AppDeps, username: string, password: string, ip: string) {
  const user = await checkPassword(deps, username, password, ip);
  const tokens = await withTransaction(deps.pool, async (tx) => {
    // The password may have been changed while it was being checked.
    if ((await lockUser(tx, user.id)) !== user.password_hash) throw wrongCredentials();
    return issueTokens(deps, tx, user.id);
  });
  return { ...tokens, me: await getMe(deps.pool, user.id) };
}

/**
 * Runs a signup or join. If the username exists, this may be a retry after a lost answer:
 * the right password then signs in.
 */
async function createAccount(
  deps: AppDeps,
  { username, password }: { username: string; password: string },
  ip: string,
  create: (tx: PoolClient, passwordHash: string) => Promise<string>,
) {
  assertGoodPassword(password, username);
  await takeLimits(deps.pool, [{ key: `signup:${ip}`, max: 20, windowSeconds: HOUR }]);
  const signInInstead = async () => {
    try {
      return { created: false, session: await login(deps, username, password, ip) };
    } catch (err) {
      if (err instanceof AppError && err.code === 'INVALID_CREDENTIALS') {
        throw new AppError('USERNAME_TAKEN', 'This username is already taken');
      }
      throw err;
    }
  };
  if (await findLogin(deps.pool, username)) return signInInstead();

  const passwordHash = await hashPassword(password);
  try {
    const { userId, tokens } = await withTransaction(deps.pool, async (tx) => {
      const userId = await create(tx, passwordHash);
      return { userId, tokens: await issueTokens(deps, tx, userId) };
    });
    return { created: true, session: { ...tokens, me: await getMe(deps.pool, userId) } };
  } catch (err) {
    if (violates(err, 'users_username_key')) return signInInstead();
    if (violates(err, 'users_verified_email_idx')) throw emailTaken();
    // The same join sent twice at once: the second one waited, and finds the invite used.
    if (
      err instanceof AppError &&
      err.code === 'INVITE_UNAVAILABLE' &&
      (await findLogin(deps.pool, username))
    ) {
      return signInInstead();
    }
    throw err;
  }
}

export async function signup(deps: AppDeps, input: SignupInput, ip: string) {
  const { partner, currency, ...person } = input;
  const mail: { verify?: string; invite?: string } = {};
  const result = await createAccount(deps, input, ip, async (tx, passwordHash) => {
    const userId = await insertUser(tx, { ...person, passwordHash, emailVerified: false });
    if (await isEmailConfirmed(tx, input.email)) throw emailTaken();
    const householdId = await insertHousehold(tx, `${input.name}'s Home`, currency);
    await insertMember(tx, userId, householdId, 'admin');
    await restoreDefaultCategories(tx, householdId, 1);
    mail.verify = await createEmailToken(tx, 'verify', userId, input.email);
    if (partner) mail.invite = await replaceInvite(tx, householdId, partner);
    return userId;
  });
  if (result.created) {
    const { verify, invite } = mail;
    if (verify) runInBackground(deps, () => sendVerifyEmail(deps, input.email, verify));
    if (partner && invite) {
      const { name, email: to } = partner;
      runInBackground(deps, () =>
        sendInviteEmail(deps, { to, name, token: invite, invitedBy: input.name }),
      );
    }
  }
  return result;
}

export function join(deps: AppDeps, input: JoinInput, ip: string) {
  const { token, name, ...person } = input;
  return createAccount(deps, input, ip, async (tx, passwordHash) => {
    const found = await findOpenInvite(tx, token);
    if (!found) throw inviteUnavailable();
    await nextRevision(tx, found.household_id);
    // Read again under the household lock: it may have been used or replaced meanwhile.
    const invite = await findOpenInvite(tx, token);
    if (!invite) throw inviteUnavailable();
    if ((await countMembers(tx, invite.household_id)) >= 2) {
      throw new AppError('HOUSEHOLD_FULL', 'The household already has two members');
    }
    const userId = await insertUser(tx, {
      ...person,
      passwordHash,
      name: name ?? invite.name,
      email: invite.email,
      emailVerified: true,
    });
    await insertMember(tx, userId, invite.household_id, 'spouse');
    await closeInvite(tx, invite.id, 'accepted');
    return userId;
  });
}

const limitLinkTries = (deps: AppDeps, ip: string) =>
  takeLimits(deps.pool, [{ key: `link:${ip}`, max: 100, windowSeconds: HOUR }]);

export async function lookupInvite(deps: AppDeps, token: string, ip: string) {
  await limitLinkTries(deps, ip);
  const invite = await findOpenInvite(deps.pool, token);
  if (!invite) throw inviteUnavailable();
  return {
    householdName: invite.household_name,
    invitedBy: invite.invited_by,
    name: invite.name,
    email: invite.email,
  };
}

export async function declineInvite(deps: AppDeps, token: string, ip: string): Promise<void> {
  await limitLinkTries(deps, ip);
  const invite = await findOpenInvite(deps.pool, token);
  if (!invite) throw inviteUnavailable();
  const { rowCount } = await closeInvite(deps.pool, invite.id, 'declined');
  if (!rowCount) throw inviteUnavailable();
}

/** The answer comes before the lookup, so neither content nor time shows if the account exists. */
export async function forgotPassword(deps: AppDeps, login: string, ip: string): Promise<void> {
  await takeLimits(deps.pool, [
    { key: `forgot:ip:${ip}`, max: 20, windowSeconds: HOUR },
    { key: `forgot:login:${login}`, max: 5, windowSeconds: HOUR },
  ]);
  runInBackground(deps, async () => {
    const user = await findForReset(deps.pool, login);
    if (!user) return;
    const token = await createEmailToken(deps.pool, 'reset', user.id, user.email);
    await sendResetEmail(deps, user.email, user.username, token);
  });
}

async function setPassword(tx: PoolClient, userId: string, passwordHash: string) {
  await tx.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [
    userId,
    passwordHash,
  ]);
  await deleteEmailTokens(tx, userId, 'reset');
  await revokeAllSessions(tx, userId);
}

export async function resetPassword(deps: AppDeps, token: string, password: string, ip: string) {
  await limitLinkTries(deps, ip);
  await withTransaction(deps.pool, async (tx) => {
    const link = await findEmailToken(tx, 'reset', token);
    if (!link) throw invalidLink();
    await lockUser(tx, link.user_id);
    if (!(await consumeEmailToken(tx, 'reset', token))) throw invalidLink();
    const { rows } = await tx.query<{ username: string }>(
      'SELECT username FROM users WHERE id = $1 AND email = $2 AND email_verified',
      [link.user_id, link.email],
    );
    if (!rows[0]) throw invalidLink();
    // A refused password rolls back, so the link can be used again.
    assertGoodPassword(password, rows[0].username);
    await setPassword(tx, link.user_id, await hashPassword(password));
  });
}

export async function verifyEmail(deps: AppDeps, token: string, ip: string): Promise<void> {
  await limitLinkTries(deps, ip);
  try {
    await withTransaction(deps.pool, async (tx) => {
      const link = await findEmailToken(tx, 'verify', token);
      if (!link) throw invalidLink();
      await lockUser(tx, link.user_id);
      const user = [link.user_id, link.email];
      if (!(await consumeEmailToken(tx, 'verify', token))) {
        // A retry after a lost answer: fine if this very email is confirmed already.
        const { rowCount } = await tx.query(
          `SELECT 1 FROM users u JOIN email_tokens t ON t.user_id = u.id
           WHERE u.id = $1 AND u.email = $2 AND u.email_verified
             AND t.purpose = 'verify' AND t.email = u.email AND t.used_at IS NOT NULL`,
          user,
        );
        if (!link.used || !rowCount) throw invalidLink();
        return;
      }
      const { rowCount } = await tx.query(
        `UPDATE users SET email_verified = true, updated_at = now() WHERE id = $1 AND email = $2`,
        user,
      );
      if (!rowCount) throw invalidLink();
    });
  } catch (err) {
    if (violates(err, 'users_verified_email_idx')) throw emailTaken();
    throw err;
  }
}

async function usernameOf({ pool }: AppDeps, userId: string): Promise<string> {
  const { rows } = await pool.query<{ username: string }>(
    'SELECT username FROM users WHERE id = $1',
    [userId],
  );
  if (!rows[0]) throw new AppError('UNAUTHENTICATED', 'Please log in');
  return rows[0].username;
}

export async function changePassword(
  deps: AppDeps,
  { userId }: AuthContext,
  input: { currentPassword: string; newPassword: string },
  ip: string,
) {
  const username = await usernameOf(deps, userId);
  const user = await checkPassword(deps, username, input.currentPassword, ip);
  assertGoodPassword(input.newPassword, username);
  const passwordHash = await hashPassword(input.newPassword);
  return withTransaction(deps.pool, async (tx) => {
    if ((await lockUser(tx, userId)) !== user.password_hash) throw wrongCredentials();
    await setPassword(tx, userId, passwordHash);
    return issueTokens(deps, tx, userId);
  });
}

export async function changeEmail(
  deps: AppDeps,
  { userId }: AuthContext,
  input: { email: string; password: string },
  ip: string,
): Promise<void> {
  const { email } = input;
  const user = await checkPassword(deps, await usernameOf(deps, userId), input.password, ip);
  const token = await withTransaction(deps.pool, async (tx) => {
    if ((await lockUser(tx, userId)) !== user.password_hash) throw wrongCredentials();
    const { rowCount } = await tx.query(
      `UPDATE users SET email = $2, email_verified = false, updated_at = now()
       WHERE id = $1 AND email <> $2`,
      [userId, email],
    );
    if (!rowCount) return undefined; // The same email again changes nothing.
    if (await isEmailConfirmed(tx, email)) throw emailTaken();
    await deleteEmailTokens(tx, userId);
    return createEmailToken(tx, 'verify', userId, email);
  });
  if (token) runInBackground(deps, () => sendVerifyEmail(deps, email, token));
}

export async function resendVerifyEmail(deps: AppDeps, { userId }: AuthContext): Promise<void> {
  const { rows } = await deps.pool.query<{ email: string }>(
    'SELECT email FROM users WHERE id = $1 AND NOT email_verified',
    [userId],
  );
  const email = rows[0]?.email;
  if (!email) return; // Already confirmed.
  await sendVerifyEmail(deps, email, await createEmailToken(deps.pool, 'verify', userId, email));
}
