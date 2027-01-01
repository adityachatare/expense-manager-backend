import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { nextRevision } from '../household/repository.js';
import { photoExists } from '../photos/repository.js';
import { getMe } from './repository.js';
import type { PatchMeInput } from './schema.js';

const COLUMNS = {
  name: 'name',
  phone: 'phone',
  gender: 'gender',
  address: 'address',
  photoId: 'photo_id',
} as const;

export async function patchMe({ pool }: AppDeps, auth: AuthContext, input: PatchMeInput) {
  const fields = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter(
    (field) => input[field] !== undefined,
  );
  await withTransaction(pool, async (tx) => {
    await nextRevision(tx, auth.householdId);
    const { photoId } = input;
    if (photoId && !(await photoExists(tx, auth.householdId, photoId, 'profile', auth.userId))) {
      throw new AppError('NOT_FOUND', 'Photo not found');
    }
    const assignments = fields.map((field, index) => `${COLUMNS[field]} = $${index + 2}`);
    await tx.query(`UPDATE users SET ${assignments.join(', ')}, updated_at = now() WHERE id = $1`, [
      auth.userId,
      ...fields.map((field) => input[field]),
    ]);
  });
  return getMe(pool, auth.userId);
}

/**
 * Deletes the user. Tokens, payment defaults and personal accounts go with the row.
 * The daily cleanup removes photo files that nobody uses any more.
 */
export async function deleteMe({ pool }: AppDeps, auth: AuthContext): Promise<void> {
  await withTransaction(pool, async (tx) => {
    const rev = await nextRevision(tx, auth.householdId);
    const partner = await tx.query<{ user_id: string }>(
      'SELECT user_id FROM memberships WHERE household_id = $1 AND user_id <> $2',
      [auth.householdId, auth.userId],
    );
    if (!partner.rows[0]) {
      await tx.query('DELETE FROM households WHERE id = $1', [auth.householdId]);
      await tx.query('DELETE FROM users WHERE id = $1', [auth.userId]);
      return;
    }
    // Shared entries stay, but without the names of accounts that only this user could see.
    await tx.query(
      `UPDATE expenses e SET
         rev = $3,
         updated_at = now(),
         paid_by = nullif(e.paid_by, $2),
         bank_id = CASE WHEN b.mine THEN NULL ELSE e.bank_id END,
         bank_name = CASE WHEN b.mine THEN NULL ELSE e.bank_name END,
         card_id = CASE WHEN c.mine THEN NULL ELSE e.card_id END,
         card_name = CASE WHEN c.mine THEN NULL ELSE e.card_name END
       FROM expenses x
       CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM banks
         WHERE household_id = $1 AND id = x.bank_id AND owner_id = $2) AS mine) b
       CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM cards
         WHERE household_id = $1 AND id = x.card_id AND owner_id = $2) AS mine) c
       WHERE x.household_id = $1 AND e.household_id = x.household_id AND e.id = x.id
         AND (x.paid_by = $2 OR b.mine OR c.mine)`,
      [auth.householdId, auth.userId, rev],
    );
    await tx.query('DELETE FROM users WHERE id = $1', [auth.userId]);
    await tx.query(`UPDATE memberships SET role = 'admin' WHERE user_id = $1`, [
      partner.rows[0].user_id,
    ]);
  });
}
