import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTestApi, PASSWORD, type Session } from './api.js';

const { pool, call, signup, couple } = createTestApi();
const as = (session: Session) => ({ token: session.accessToken });
const getMe = async (session: Session) =>
  (await call('get', '/v1/me', undefined, as(session))).body as Session['me'];
const patch = (session: Session, body: object) => call('patch', '/v1/me', body, as(session));
const revision = async (session: Session) =>
  (
    await pool.query<{ revision: number }>('SELECT revision FROM households WHERE id = $1', [
      session.me.household.id,
    ])
  ).rows[0]?.revision;
const addPhoto = async (session: Session, kind: string) => {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO photos (blob_path, id, household_id, uploaded_by, kind, content_type, bytes)
     VALUES ($1, $1, $2, $3, $4, 'image/png', 1)`,
    [id, session.me.household.id, session.me.user.id, kind],
  );
  return id;
};

it.each([
  ['get', '/v1/me'],
  ['patch', '/v1/me'],
  ['delete', '/v1/me'],
  ['put', '/v1/me/password'],
  ['put', '/v1/me/email'],
  ['post', '/v1/me/email/resend'],
  ['post', '/v1/household/invite'],
] as const)('%s %s needs a login', async (method, path) => {
  expect((await call(method, path, {})).code).toBe('UNAUTHENTICATED');
});

describe('PATCH /v1/me', () => {
  it('changes only the given fields, and tells the partner', async () => {
    const { admin, spouse } = await couple();
    const before = (await revision(admin))!;
    const address = {
      street: '1 MG Road',
      city: 'Pune',
      state: 'MH',
      pincode: '411001',
      country: 'India',
    };
    await patch(admin, { name: 'Asha K', address, gender: 'Female' });
    const res = await patch(admin, { gender: null });
    expect(res.body).toMatchObject({ user: { name: 'Asha K', address, gender: null } });
    expect(await revision(admin)).toBe(before + 2);
    expect((await getMe(spouse)).members[0]).toMatchObject({ name: 'Asha K' });
  });

  it.each([{}, { username: 'other' }, { email: 'a@b.test' }, { name: '' }, { role: 'admin' }])(
    'refuses %j',
    async (body) => {
      expect((await patch(await signup(), body)).status).toBe(400);
    },
  );

  it('accepts only an own profile photo', async () => {
    const { admin, spouse } = await couple();
    const own = await addPhoto(admin, 'profile');
    const others = [
      await addPhoto(admin, 'bill'),
      await addPhoto(spouse, 'profile'),
      await addPhoto(await signup(), 'profile'),
    ];
    for (const photoId of others) expect((await patch(admin, { photoId })).status).toBe(404);
    expect((await patch(admin, { photoId: own })).body).toMatchObject({ user: { photoId: own } });
  });
});

describe('DELETE /v1/me', () => {
  const remove = (session: Session) => call('delete', '/v1/me', undefined, as(session));

  it('removes the household when nobody remains, and frees the username', async () => {
    const session = await signup();
    await addPhoto(session, 'bill');
    expect((await remove(session)).status).toBe(204);
    expect(await revision(session)).toBeUndefined();
    expect((await call('get', '/v1/me', undefined, as(session))).status).toBe(401);
    const { username } = session.me.user;
    const login = { username, password: PASSWORD };
    expect((await call('post', '/v1/auth/login', login)).status).toBe(401);
    await signup({ username });
  });

  it('keeps shared entries for the partner, without personal accounts', async () => {
    const { admin, spouse } = await couple();
    const household = admin.me.household.id;
    await pool.query(
      `INSERT INTO banks (household_id, id, name, owner_id, rev)
       VALUES ($1, 'mine', 'Secret Bank', $2, 1), ($1, 'joint', 'Joint Bank', NULL, 1)`,
      [household, admin.me.user.id],
    );
    const entry = (id: string, bank: string, name: string, paidBy: string) =>
      pool.query(
        `INSERT INTO expenses (household_id, id, title, amount, type, category_id, category_name,
           category_icon, category_color, occurred_at, payment_method, bank_id, bank_name, paid_by, rev)
         VALUES ($1, $2, 'Milk', 10, 'expense', 'c', 'c', 'i', '#4CAF50', now(), 'UPI', $3, $4, $5, 1)`,
        [household, id, bank, name, paidBy],
      );
    await entry('e1', 'mine', 'Secret Bank', admin.me.user.id);
    await entry('e2', 'joint', 'Joint Bank', admin.me.user.id);
    await entry('e3', 'joint', 'Joint Bank', spouse.me.user.id);

    expect((await remove(admin)).status).toBe(204);
    const { rows } = await pool.query(
      'SELECT id, bank_name, paid_by, rev FROM expenses WHERE household_id = $1 ORDER BY id',
      [household],
    );
    const rev = await revision(admin);
    expect(rows).toEqual([
      { id: 'e1', bank_name: null, paid_by: null, rev },
      { id: 'e2', bank_name: 'Joint Bank', paid_by: null, rev },
      { id: 'e3', bank_name: 'Joint Bank', paid_by: spouse.me.user.id, rev: 1 },
    ]);
    const banks = await pool.query('SELECT id FROM banks WHERE household_id = $1', [household]);
    expect(banks.rows).toEqual([{ id: 'joint' }]);
    expect((await getMe(spouse)).members).toMatchObject([{ id: spouse.me.user.id, role: 'admin' }]);
  });

  it('works when both members leave at the same time', async () => {
    const { admin, spouse } = await couple();
    const both = await Promise.all([remove(admin), remove(spouse)]);
    expect(both.map((res) => res.status)).toEqual([204, 204]);
    expect(await revision(admin)).toBeUndefined();
  });
});
