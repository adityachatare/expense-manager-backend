import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { hashSecret } from '../src/modules/auth/tokens.js';
import { createTestApi, PASSWORD, type Session } from './api.js';
import { validEnv } from './helpers.js';

const secret = validEnv().JWT_SECRET!;
const { pool, call, signup } = createTestApi({ jwtSecret: secret });
const refresh = (refreshToken: string) => call('post', '/v1/auth/refresh', { refreshToken });
const getMe = (token?: string) => call('get', '/v1/me', undefined, { token });
const usedSecondsAgo = (refreshToken: string, seconds: number) =>
  pool.query(
    'UPDATE refresh_tokens SET used_at = now() - make_interval(secs => $2) WHERE token_hash = $1',
    [hashSecret(refreshToken), seconds],
  );

describe('refresh', () => {
  it('replaces the token on every use', async () => {
    const session = await signup();
    const res = await refresh(session.refreshToken);
    const next = res.body as Session;
    expect(res.status).toBe(200);
    expect(next.refreshToken).not.toBe(session.refreshToken);
    expect((await getMe(next.accessToken)).status).toBe(200);
  });

  it('accepts a used token again within 60 seconds', async () => {
    const { refreshToken } = await signup();
    await refresh(refreshToken);
    await usedSecondsAgo(refreshToken, 50);
    const retry = await refresh(refreshToken);
    expect(retry.status).toBe(200);
    expect((await refresh((retry.body as Session).refreshToken)).status).toBe(200);
  });

  it('revokes the whole family when a token comes back later', async () => {
    const { refreshToken } = await signup();
    const next = (await refresh(refreshToken)).body as Session;
    await usedSecondsAgo(refreshToken, 61);
    expect((await refresh(refreshToken)).code).toBe('INVALID_REFRESH_TOKEN');
    expect((await refresh(next.refreshToken)).code).toBe('INVALID_REFRESH_TOKEN');
    expect((await getMe(next.accessToken)).status).toBe(401);
  });

  it('refuses expired and unknown tokens', async () => {
    const { refreshToken } = await signup();
    await pool.query('UPDATE refresh_tokens SET expires_at = now() WHERE token_hash = $1', [
      hashSecret(refreshToken),
    ]);
    expect((await refresh(refreshToken)).code).toBe('INVALID_REFRESH_TOKEN');
    expect((await refresh('x'.repeat(43))).code).toBe('INVALID_REFRESH_TOKEN');
  });
});

it('logout ends this session only, at once', async () => {
  const first = await signup();
  const { username } = first.me.user;
  const other = (await call('post', '/v1/auth/login', { username, password: PASSWORD }))
    .body as Session;
  const body = { refreshToken: first.refreshToken };
  expect((await call('post', '/v1/auth/logout', body)).status).toBe(204);
  expect((await call('post', '/v1/auth/logout', body)).status).toBe(204);
  expect((await getMe(first.accessToken)).status).toBe(401);
  expect((await refresh(first.refreshToken)).status).toBe(401);
  expect((await getMe(other.accessToken)).status).toBe(200);
});

describe('access token', () => {
  const sign = (
    userId: string,
    { key = secret, typ = 'at+jwt', audience = 'gharkhata-app', exp = '5m', sid = '' } = {},
  ) =>
    new SignJWT({ sid: sid || randomUUID() })
      .setProtectedHeader({ alg: 'HS256', typ })
      .setSubject(userId)
      .setIssuer('gharkhata-api')
      .setAudience(audience)
      .setExpirationTime(exp)
      .sign(new TextEncoder().encode(key));

  it('is refused when missing, forged, of another type or for another session', async () => {
    const { me } = await signup();
    const { rows } = await pool.query<{ sid: string }>(
      'SELECT family_id AS sid FROM refresh_tokens WHERE user_id = $1',
      [me.user.id],
    );
    const sid = rows[0]!.sid;
    const { id } = me.user;
    expect((await getMe(await sign(id, { sid }))).status).toBe(200);
    for (const token of [
      undefined,
      'garbage',
      await sign(id, { sid, key: 'x'.repeat(64) }),
      await sign(id, { sid, typ: 'JWT' }),
      await sign(id, { sid, audience: 'other' }),
      await sign(id),
      await sign((await signup()).me.user.id, { sid }),
    ]) {
      expect((await getMe(token)).code).toBe('UNAUTHENTICATED');
    }
    expect((await getMe(await sign(id, { sid, exp: '-1s' }))).code).toBe('TOKEN_EXPIRED');
  });
});
