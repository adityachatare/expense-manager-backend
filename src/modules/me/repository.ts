import type { Pool, PoolClient } from 'pg';
import { isoTime } from '../../db/json.js';
import { AppError } from '../../errors.js';

interface MeRow {
  user: object;
  household: object;
  members: object[];
  pending_invite: object | null;
  payment_defaults: object;
}

/** Everything the app needs about the caller, in one statement and so from one moment. */
export async function getMe(db: Pool | PoolClient, userId: string) {
  const { rows } = await db.query<MeRow>(
    `SELECT
       json_build_object('id', u.id, 'username', u.username, 'name', u.name, 'email', u.email,
         'emailVerified', u.email_verified, 'phone', u.phone, 'gender', u.gender,
         'address', u.address, 'photoId', u.photo_id) AS user,
       json_build_object('id', h.id, 'name', h.name, 'currency', h.currency,
         'monthlyBudget', h.monthly_budget) AS household,
       (SELECT json_agg(json_build_object('id', mu.id, 'name', mu.name, 'role', mm.role,
            'photoId', mu.photo_id) ORDER BY mm.role)
          FROM memberships mm JOIN users mu ON mu.id = mm.user_id
          WHERE mm.household_id = h.id) AS members,
       (SELECT json_build_object('id', i.id, 'name', i.name, 'email', i.email,
            'expiresAt', ${isoTime('i.expires_at')})
          FROM household_invites i
          WHERE i.household_id = h.id AND i.accepted_at IS NULL AND i.declined_at IS NULL
            AND i.expires_at > now()) AS pending_invite,
       json_build_object('bankId', d.bank_id, 'creditCardId', d.credit_card_id,
         'debitCardId', d.debit_card_id) AS payment_defaults
     FROM users u
     JOIN memberships m ON m.user_id = u.id
     JOIN households h ON h.id = m.household_id
     LEFT JOIN payment_defaults d ON d.user_id = u.id
     WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new AppError('UNAUTHENTICATED', 'Please log in');
  return {
    user: row.user,
    household: row.household,
    members: row.members,
    pendingInvite: row.pending_invite,
    paymentDefaults: row.payment_defaults,
  };
}
