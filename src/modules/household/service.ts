import { takeLimits } from '../../db/rateLimit.js';
import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { sendInviteEmail } from '../auth/emails.js';
import { clearAllDefaults } from '../accounts/repository.js';
import type { InviteInput } from '../auth/schema.js';
import { restoreDefaultCategories } from '../categories/defaults.js';
import { getMe } from '../me/repository.js';
import {
  countMembers,
  findHousehold,
  nextRevision,
  replaceInvite,
  updateBudget,
} from './repository.js';

export async function invitePartner(deps: AppDeps, auth: AuthContext, invite: InviteInput) {
  await takeLimits(deps.pool, [
    { key: `invite:${auth.userId}`, max: 10, windowSeconds: 24 * 3600 },
  ]);
  const { token, invitedBy } = await withTransaction(deps.pool, async (tx) => {
    await nextRevision(tx, auth.householdId);
    if ((await countMembers(tx, auth.householdId)) >= 2) {
      throw new AppError('HOUSEHOLD_FULL', 'The household already has two members');
    }
    const { rows } = await tx.query<{ name: string; email: string }>(
      'SELECT name, email FROM users WHERE id = $1',
      [auth.userId],
    );
    const user = rows[0]!;
    if (user.email === invite.email) {
      throw new AppError('VALIDATION_ERROR', 'email: must not be your own email');
    }
    return {
      token: await replaceInvite(tx, auth.householdId, invite),
      invitedBy: user.name,
    };
  });
  await sendInviteEmail(deps, { to: invite.email, name: invite.name, token, invitedBy });
  return (await getMe(deps.pool, auth.userId)).pendingInvite;
}

export const setBudget = ({ pool }: AppDeps, auth: AuthContext, monthlyBudget: number) =>
  withTransaction(pool, async (tx) => {
    await nextRevision(tx, auth.householdId);
    await updateBudget(tx, auth.householdId, monthlyBudget);
    return (await findHousehold(tx, auth.householdId))?.household;
  });

const DEFAULT_BUDGET = 50_000;

/** Empties the ledger. Members and invites stay. */
export async function resetHousehold({ pool }: AppDeps, { householdId }: AuthContext) {
  await withTransaction(pool, async (tx) => {
    const rev = await nextRevision(tx, householdId);
    for (const table of ['expenses', 'banks', 'cards', 'categories', 'vehicles']) {
      await tx.query(
        `UPDATE ${table} SET deleted_at = now(), rev = $2
         WHERE household_id = $1 AND deleted_at IS NULL`,
        [householdId, rev],
      );
    }
    await restoreDefaultCategories(tx, householdId, rev);
    await clearAllDefaults(tx, householdId);
    await updateBudget(tx, householdId, DEFAULT_BUDGET);
  });
}
