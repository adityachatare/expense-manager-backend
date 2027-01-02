import request from 'supertest';
import { expect, it } from 'vitest';
import type { Session } from './api.js';
import {
  bank,
  card,
  category,
  createLedgerApi,
  expense,
  fuelOf,
  newId,
  vehicle,
} from './ledger.js';

const { app, pool, signup, put, remove, sync, call, as } = createLedgerApi();
const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');

const ITEMS = {
  expenses: expense,
  categories: category,
  banks: bank,
  cards: card,
  vehicles: vehicle,
};
const uploadPhoto = (session: Session, id: string, kind: string) =>
  request(app)
    .put(`/v1/photos/${id}?kind=${kind}`)
    .set('Authorization', `Bearer ${session.accessToken}`)
    .set('Content-Type', 'image/png')
    .send(PNG);

/** Every row of the household, so that any change is noticed. */
async function snapshot(session: Session) {
  const household = session.me.household.id;
  const tables = [...Object.keys(ITEMS), 'photos', 'memberships'];
  const rows = await Promise.all(
    tables.map(async (table) => {
      const result = await pool.query<{ rows: unknown }>(
        `SELECT json_agg(t ORDER BY t::text) AS rows FROM ${table} t WHERE household_id = $1`,
        [household],
      );
      return result.rows[0]?.rows;
    }),
  );
  const own = await pool.query(
    `SELECT h.*, u.*, d.* FROM households h JOIN memberships m ON m.household_id = h.id
     JOIN users u ON u.id = m.user_id LEFT JOIN payment_defaults d ON d.user_id = u.id
     WHERE h.id = $1`,
    [household],
  );
  return JSON.stringify([rows, own.rows]);
}

it('household B cannot read, change or delete anything of household A', async () => {
  const a = await signup({ name: 'Owner A' });
  const b = await signup({ name: 'Owner B' });
  // The same id for every kind of item.
  const id = newId();
  for (const [kind, body] of Object.entries(ITEMS)) await put(a, `${kind}/${id}`, body);
  await uploadPhoto(a, id, 'bill');
  const profile = newId();
  await uploadPhoto(a, profile, 'profile');
  await put(a, 'me/payment-defaults', { bankId: id, creditCardId: id, debitCardId: null });
  const before = await snapshot(a);

  // Reading and using
  expect((await call('get', `/v1/photos/${id}`, undefined, as(b))).status).toBe(404);
  const none = { bankId: null, creditCardId: null, debitCardId: null };
  const refused = [
    await put(b, 'me/payment-defaults', { ...none, bankId: id }),
    await put(b, 'me/payment-defaults', { ...none, creditCardId: id }),
    await call('patch', '/v1/me', { photoId: profile }, as(b)),
    await put(b, `expenses/${newId()}`, { ...expense, categoryId: id }),
    await put(b, `expenses/${newId()}`, { ...expense, paymentMethod: 'UPI', bankId: id }),
    await put(b, `expenses/${newId()}`, { ...expense, paymentMethod: 'Card', cardId: id }),
    await put(b, `expenses/${newId()}`, { ...expense, photoId: id }),
    await put(b, `expenses/${newId()}`, fuelOf(id)),
  ];
  expect(refused.map((res) => res.status)).toEqual(Array(refused.length).fill(404));
  expect(JSON.stringify(await sync(b))).not.toContain(id);

  // Deleting, then creating with the same ids
  for (const kind of Object.keys(ITEMS)) await remove(b, `${kind}/${id}`);
  for (const [kind, body] of Object.entries(ITEMS)) {
    expect((await put(b, `${kind}/${id}`, body)).status).toBe(201);
    await remove(b, `${kind}/${id}`);
  }
  expect((await uploadPhoto(b, id, 'bill')).status).toBe(201);

  // Everything that works on the whole household or user
  await put(b, 'household/budget', { monthlyBudget: 1 });
  await call('patch', '/v1/me', { name: 'Changed' }, as(b));
  await call('post', '/v1/household/reset', { confirm: 'RESET' }, as(b));
  const me = await call('get', '/v1/me', undefined, as(b));
  expect(JSON.stringify(me.body)).not.toContain('Owner A');
  await call('delete', '/v1/me', undefined, as(b));

  expect(await snapshot(a)).toBe(before);
});

it.each([
  ['get', '/v1/sync'],
  ['put', '/v1/household/budget'],
  ['post', '/v1/household/reset'],
  ['put', '/v1/me/payment-defaults'],
  ['get', '/v1/photos/x'],
  ['put', '/v1/photos/x'],
  ...Object.keys(ITEMS).flatMap(
    (kind) =>
      [
        ['put', `/v1/${kind}/x`],
        ['delete', `/v1/${kind}/x`],
      ] as const,
  ),
] as const)('%s %s needs a login', async (method, path) => {
  expect((await call(method, path)).code).toBe('UNAUTHENTICATED');
});
