import { describe, expect, it } from 'vitest';
import { hashSecret } from '../src/modules/auth/tokens.js';
import { createTestApi, newEmail, newIp, PASSWORD, type Session } from './api.js';

const { pool, call, signup, confirmedUser, linkToken, flush, emails } = createTestApi();
const NEW_PASSWORD = 'river-Stone-77';
const forgot = (login: string, ip = newIp()) =>
  call('post', '/v1/auth/password/forgot', { login }, { ip });
const reset = (token: string | undefined, password = NEW_PASSWORD) =>
  call('post', '/v1/auth/password/reset', { token, password });
const verify = (token: string | undefined) => call('post', '/v1/auth/email/verify', { token });
const login = (session: Session, password: string) =>
  call('post', '/v1/auth/login', { username: session.me.user.username, password });
const getMe = (session: Session) =>
  call('get', '/v1/me', undefined, { token: session.accessToken });
const expire = (token: string) =>
  pool.query('UPDATE email_tokens SET expires_at = now() WHERE token_hash = $1', [
    hashSecret(token),
  ]);

async function resetLink() {
  const session = await confirmedUser();
  await forgot(session.me.user.username);
  return { session, token: (await linkToken('reset', session.me.user.email))! };
}

describe('forgot password', () => {
  it('sets a new password and ends all sessions', async () => {
    const { session, token } = await resetLink();
    expect((await reset(token)).status).toBe(204);
    expect((await getMe(session)).status).toBe(401);
    const { refreshToken } = session;
    expect((await call('post', '/v1/auth/refresh', { refreshToken })).status).toBe(401);
    expect((await login(session, PASSWORD)).status).toBe(401);
    expect((await login(session, NEW_PASSWORD)).status).toBe(200);
  });

  it('also finds the account by email', async () => {
    const { me } = await confirmedUser();
    await forgot(me.user.email.toUpperCase());
    expect(await linkToken('reset', me.user.email)).toBeDefined();
  });

  it('answers the same for unknown users, and mails only confirmed addresses', async () => {
    const confirmed = await confirmedUser();
    const unconfirmed = await signup();
    await flush();
    const before = emails.length;
    const answers = [];
    for (const user of [unconfirmed.me.user.username, unconfirmed.me.user.email, newEmail()]) {
      answers.push(await forgot(user));
    }
    await flush();
    expect(emails).toHaveLength(before);
    answers.push(await forgot(confirmed.me.user.username));
    for (const { status, body } of answers) expect([status, body]).toEqual([202, { ok: true }]);
  });

  it('accepts a link once, also for parallel tries', async () => {
    const { token } = await resetLink();
    const both = await Promise.all([reset(token), reset(token)]);
    expect(both.map((res) => res.status).sort()).toEqual([204, 400]);
    expect((await reset(token)).code).toBe('INVALID_LINK');
  });

  it('refuses expired and wrong links, and links of another kind', async () => {
    const { token } = await resetLink();
    await expire(token);
    const other = await signup();
    const verifyToken = await linkToken('verify', other.me.user.email);
    for (const bad of [token, verifyToken, 'x'.repeat(43)]) {
      expect((await reset(bad)).code).toBe('INVALID_LINK');
    }
    const { token: resetToken } = await resetLink();
    expect((await verify(resetToken)).code).toBe('INVALID_LINK');
  });

  it('cancels other reset links after one was used', async () => {
    const { session, token: first } = await resetLink();
    await forgot(session.me.user.username);
    const second = await linkToken('reset', session.me.user.email);
    expect(second).not.toBe(first);
    expect((await reset(second)).status).toBe(204);
    expect((await reset(first)).code).toBe('INVALID_LINK');
  });

  it('keeps the link usable after a weak password', async () => {
    const { token } = await resetLink();
    expect((await reset(token, 'password123')).status).toBe(400);
    expect((await reset(token)).status).toBe(204);
  });

  it('limits requests for each login and each address', async () => {
    const name = newEmail();
    for (let i = 0; i < 5; i++) expect((await forgot(name)).status).toBe(202);
    expect((await forgot(name)).code).toBe('RATE_LIMITED');
    const ip = newIp();
    for (let i = 0; i < 20; i++) expect((await forgot(newEmail(), ip)).status).toBe(202);
    expect((await forgot(newEmail(), ip)).code).toBe('RATE_LIMITED');
  });
});

describe('confirming the email', () => {
  it('confirms, and accepts a retry', async () => {
    const session = await signup();
    const token = await linkToken('verify', session.me.user.email);
    expect((await verify(token)).status).toBe(204);
    expect((await verify(token)).status).toBe(204);
    expect((await getMe(session)).body).toHaveProperty('user.emailVerified', true);
  });

  it('refuses an expired link, and sends a new one on request', async () => {
    const session = await signup();
    const { email } = session.me.user;
    const old = (await linkToken('verify', email))!;
    await expire(old);
    expect((await verify(old)).code).toBe('INVALID_LINK');
    const resend = () =>
      call('post', '/v1/me/email/resend', undefined, { token: session.accessToken });
    expect((await resend()).status).toBe(204);
    expect((await verify(await linkToken('verify', email))).status).toBe(204);
    const sent = emails.length;
    expect((await resend()).status).toBe(204);
    expect(emails).toHaveLength(sent);
  });

  it('gives an address to the first account that confirms it', async () => {
    const email = newEmail();
    await signup({ email });
    const first = await linkToken('verify', email);
    await signup({ email });
    const second = await linkToken('verify', email);
    expect((await verify(second)).status).toBe(204);
    expect((await verify(first)).code).toBe('ACCOUNT_EXISTS');
  });
});

describe('changing email and password', () => {
  const changeEmail = (session: Session, email: string, password = PASSWORD) =>
    call('put', '/v1/me/email', { email, password }, { token: session.accessToken });

  it('needs the password, and cancels old links', async () => {
    const { session, token } = await resetLink();
    const email = newEmail();
    expect((await changeEmail(session, email, 'wrong-password')).code).toBe('INVALID_CREDENTIALS');
    expect((await changeEmail(session, email)).status).toBe(204);
    expect((await getMe(session)).body).toMatchObject({ user: { email, emailVerified: false } });
    expect((await reset(token)).code).toBe('INVALID_LINK');
    expect((await verify(await linkToken('verify', email))).status).toBe(204);
  });

  it('refuses an email that another account confirmed', async () => {
    const other = await confirmedUser();
    const res = await changeEmail(await signup(), other.me.user.email);
    expect(res.code).toBe('ACCOUNT_EXISTS');
  });

  it('changes the password and keeps only the new session', async () => {
    const session = await signup();
    const change = (currentPassword: string) =>
      call(
        'put',
        '/v1/me/password',
        { currentPassword, newPassword: NEW_PASSWORD },
        { token: session.accessToken },
      );
    expect((await change('wrong-password')).code).toBe('INVALID_CREDENTIALS');
    const res = await change(PASSWORD);
    expect(res.status).toBe(200);
    expect((await getMe(session)).status).toBe(401);
    expect((await getMe({ ...session, ...(res.body as Session) })).status).toBe(200);
    expect((await login(session, NEW_PASSWORD)).status).toBe(200);
  });
});
