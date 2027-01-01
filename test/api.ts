import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll } from 'vitest';
import { loadConfig, type Config } from '../src/config.js';
import { createApp } from '../src/create-app.js';
import type { Email } from '../src/providers/emailSender.js';
import { MemoryPhotoStore } from '../src/providers/photoStore.js';
import { createTestPool } from './database.js';
import { memoryLogger, validEnv } from './helpers.js';

export interface Session {
  accessToken: string;
  refreshToken: string;
  me: {
    user: Record<string, unknown> & { id: string; username: string; email: string };
    household: Record<string, unknown> & { id: string };
    members: { id: string; name: string; role: string }[];
    pendingInvite: { id: string; name: string; email: string } | null;
    paymentDefaults: Record<string, unknown>;
  };
}

export const PASSWORD = 'mango-Tree-42';
export const unique = () => `u${randomUUID().replaceAll('-', '').slice(0, 16)}`;
export const newEmail = () => `${unique()}@example.test`;
/** A random address, so that tests never share a rate limit. */
export const newIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join('.')}`;

/** The real app on the test database, with emails kept in memory. Call once per test file. */
export function createTestApi(overrides: Partial<Config> = {}) {
  const pool = createTestPool();
  const { logger, output } = memoryLogger();
  const emails: Email[] = [];
  let work: Promise<unknown>[] = [];
  const sender = { fail: false };
  const photoStore = new MemoryPhotoStore();
  const config = {
    ...loadConfig(validEnv()),
    trustProxy: true,
    emailDailyLimit: 1_000_000,
    ...overrides,
  };
  const app = createApp({
    config,
    pool,
    logger,
    photoStore,
    waitUntil: (promise) => void work.push(promise),
    emailSender: {
      send(email) {
        if (sender.fail) return Promise.reject(new Error('provider is down'));
        emails.push(email);
        return Promise.resolve();
      },
    },
  });
  afterAll(() => pool.end());

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  async function call(
    method: Method,
    path: string,
    body?: object,
    { token, ip = newIp() }: { token?: string | undefined; ip?: string } = {},
  ) {
    const req = request(app)[method](path).set('X-Forwarded-For', ip);
    if (token) void req.set('Authorization', `Bearer ${token}`);
    const res = await (body ? req.send(body) : req);
    const json = res.body as { error?: { code: string; message: string } };
    return { status: res.status, body: res.body as unknown, code: json.error?.code, res };
  }

  /** Waits for background work, then returns the token of the newest such link to this address. */
  async function linkToken(kind: 'invite' | 'reset' | 'verify', to: string) {
    await flush();
    const email = emails.findLast((mail) => mail.to === to && mail.text.includes(`/open/${kind}#`));
    return email && /#([\w-]{43})/.exec(email.text)![1]!;
  }
  async function flush() {
    const pending = work;
    work = [];
    await Promise.all(pending);
  }

  async function signup(fields: object = {}): Promise<Session> {
    const res = await call('post', '/v1/auth/signup', {
      username: unique(),
      password: PASSWORD,
      name: 'Asha',
      email: newEmail(),
      currency: '₹',
      ...fields,
    });
    if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.body)}`);
    return res.body as Session;
  }

  /** A household with both members. */
  async function couple() {
    const email = newEmail();
    const admin = await signup({ partner: { name: 'Ravi', email } });
    const res = await call('post', '/v1/auth/join', {
      token: await linkToken('invite', email),
      username: unique(),
      password: PASSWORD,
    });
    if (res.status !== 201) throw new Error(`join failed: ${JSON.stringify(res.body)}`);
    return { admin, spouse: res.body as Session };
  }

  /** A user whose email is confirmed. */
  async function confirmedUser() {
    const session = await signup();
    const token = await linkToken('verify', session.me.user.email);
    await call('post', '/v1/auth/email/verify', { token });
    return session;
  }

  return {
    app,
    config,
    pool,
    photoStore,
    call,
    signup,
    couple,
    confirmedUser,
    linkToken,
    flush,
    emails,
    sender,
    output,
  };
}
