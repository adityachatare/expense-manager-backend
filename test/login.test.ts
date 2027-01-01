import { describe, expect, it } from 'vitest';
import { createTestApi, newEmail, newIp, PASSWORD, unique, type Session } from './api.js';

const { pool, call, signup, confirmedUser, output, flush } = createTestApi();
const login = (username: string, password: string, ip?: string) =>
  call('post', '/v1/auth/login', { username, password }, ip ? { ip } : {});
const newSignup = (fields: object = {}) => ({
  username: unique(),
  password: PASSWORD,
  name: 'Asha',
  email: newEmail(),
  currency: '₹',
  ...fields,
});

describe('signup', () => {
  it('creates the user, household and default categories', async () => {
    const { me } = await signup({ name: 'Asha', phone: '+91 98765 43210' });
    expect(me.user).toMatchObject({ name: 'Asha', emailVerified: false, phone: '+919876543210' });
    expect(me.household).toMatchObject({
      name: "Asha's Home",
      currency: '₹',
      monthlyBudget: 50000,
    });
    expect(me.members).toEqual([{ id: me.user.id, name: 'Asha', role: 'admin', photoId: null }]);
    expect(me.pendingInvite).toBeNull();
    const { rows } = await pool.query(
      'SELECT id, position FROM categories WHERE household_id = $1 ORDER BY position',
      [me.household.id],
    );
    expect(rows).toHaveLength(9);
    expect(rows[0]).toEqual({ id: 'cat_groceries', position: 0 });
  });

  it('signs in when the same signup is sent again', async () => {
    const body = newSignup();
    const first = await call('post', '/v1/auth/signup', body);
    const second = await call('post', '/v1/auth/signup', body);
    expect([first.status, second.status]).toEqual([201, 200]);
    expect((second.body as Session).me.user.id).toBe((first.body as Session).me.user.id);
  });

  it('creates one account when the same signup arrives twice at once', async () => {
    const body = newSignup();
    const results = await Promise.all([1, 2].map(() => call('post', '/v1/auth/signup', body)));
    expect(results.map((res) => res.status).sort()).toEqual([200, 201]);
  });

  it('refuses a username that exists, also in upper case', async () => {
    const { me } = await signup();
    const body = newSignup({
      username: me.user.username.toUpperCase(),
      password: 'another-Pass-1',
    });
    expect(await call('post', '/v1/auth/signup', body)).toMatchObject({
      status: 409,
      code: 'USERNAME_TAKEN',
    });
  });

  it('refuses an email only if another account confirmed it', async () => {
    const confirmed = await confirmedUser();
    const unconfirmed = await signup();
    const trySignup = (email: string) => call('post', '/v1/auth/signup', newSignup({ email }));
    expect((await trySignup(confirmed.me.user.email)).code).toBe('ACCOUNT_EXISTS');
    expect((await trySignup(unconfirmed.me.user.email)).status).toBe(201);
  });

  it.each([
    { password: 'short' },
    { password: 'Password123' },
    { password: 'aaaaaaaaaa' },
    { username: 'ab' },
    { username: 'has space' },
    { username: 'same.as.password', password: 'same.as.password' },
    { email: 'nope' },
    { name: 'a\nb' },
    { name: '\ud800' },
    { currency: 'USD' },
    { phone: '+911234567890' },
    { householdId: 'x' },
    { email: 'me@example.test', partner: { email: 'ME@example.test' } },
  ])('refuses %j', async (fields) => {
    const res = await call('post', '/v1/auth/signup', newSignup(fields));
    expect(res).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });
});

describe('login', () => {
  it('signs in, ignoring the case of the username', async () => {
    const { me } = await signup();
    const res = await login(me.user.username.toUpperCase(), PASSWORD);
    expect(res.status).toBe(200);
    expect((res.body as Session).me).toEqual(me);
  });

  it('gives the same answer for a wrong password and an unknown user', async () => {
    const { me } = await signup();
    const message = (res: { body: unknown }) =>
      (res.body as { error: { message: string } }).error.message;
    const wrong = await login(me.user.username, 'wrong-password');
    const unknown = await login(unique(), 'wrong-password');
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.code).toBe('INVALID_CREDENTIALS');
    expect(message(wrong)).toBe(message(unknown));
  });

  it('does not accept an email, or characters the database cannot store', async () => {
    const { me } = await signup();
    expect((await login(me.user.email, PASSWORD)).status).toBe(401);
    expect((await login('a\u0000b', PASSWORD)).status).toBe(400);
  });

  it('blocks after 5 wrong tries from one address, also for parallel tries', async () => {
    const { me } = await signup();
    const ip = newIp();
    const tries = await Promise.all(
      Array.from({ length: 9 }, () => login(me.user.username, 'wrong-password', ip)),
    );
    expect(tries.filter((res) => res.status === 401)).toHaveLength(5);
    const blocked = await login(me.user.username, PASSWORD, ip);
    expect(blocked.code).toBe('RATE_LIMITED');
    expect(Number(blocked.res.headers['retry-after'])).toBeGreaterThan(0);
    // The real user on another network can still log in.
    expect((await login(me.user.username, PASSWORD)).status).toBe(200);
  });

  it('does not count right passwords as tries', async () => {
    const { me } = await signup();
    const ip = newIp();
    for (let i = 0; i < 7; i++) {
      expect((await login(me.user.username, PASSWORD, ip)).status).toBe(200);
    }
  });

  it('blocks one username after 30 wrong tries from many addresses', async () => {
    const username = unique();
    const tries = await Promise.all(
      Array.from({ length: 31 }, () => login(username, 'wrong-password')),
    );
    expect(tries.filter((res) => res.status === 429)).toHaveLength(1);
  });

  it('blocks one address after 50 wrong tries on many usernames', async () => {
    const ip = newIp();
    const tries = await Promise.all(
      Array.from({ length: 51 }, () => login(unique(), 'wrong-password', ip)),
    );
    expect(tries.filter((res) => res.status === 429)).toHaveLength(1);
  });
});

it('limits signups for each address', async () => {
  const ip = newIp();
  const statuses = [];
  for (let i = 0; i < 21; i++) {
    statuses.push((await call('post', '/v1/auth/signup', newSignup(), { ip })).status);
  }
  expect(statuses.filter((status) => status === 201)).toHaveLength(20);
  expect(statuses.at(-1)).toBe(429);
});

it('stores no plain password and logs no personal data', async () => {
  const session = await signup({ phone: '+919876501234' });
  await flush();
  const { username, email } = session.me.user;
  const { rows } = await pool.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE username = $1',
    [username],
  );
  expect(rows[0]!.password_hash).toMatch(/^argon2id\$19456\$2\$1\$/);
  expect(output()).toContain('/v1/auth/signup');
  for (const secret of [PASSWORD, username, email, '9876501234', session.accessToken]) {
    expect(output()).not.toContain(secret);
  }
});
