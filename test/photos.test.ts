import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Session } from './api.js';
import { createLedgerApi, expense, newId } from './ledger.js';

const { app, config, pool, photoStore, signup, couple, put, remove, call, as, output } =
  createLedgerApi();
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(100)]);
const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), randomBytes(100)]);
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), randomBytes(100)]);

const upload = (
  session: Session,
  bytes: Buffer | undefined,
  { id = newId(), type = 'image/png', kind = 'bill' } = {},
) => {
  const req = request(app)
    .put(`/v1/photos/${id}?kind=${kind}`)
    .set('Authorization', `Bearer ${session.accessToken}`)
    .set('Content-Type', type);
  return bytes ? req.send(bytes) : req;
};
const download = (session: Session, id: string) =>
  request(app).get(`/v1/photos/${id}`).set('Authorization', `Bearer ${session.accessToken}`);
const pathOf = async (id: string) =>
  (await pool.query<{ blob_path: string }>('SELECT blob_path FROM photos WHERE id = $1', [id]))
    .rows[0]?.blob_path;
const codeOf = (res: { body: unknown }) => (res.body as { error?: { code: string } }).error?.code;

describe('photos', () => {
  it.each([
    ['image/png', PNG],
    ['image/jpeg', JPEG],
    ['image/webp', WEBP],
  ])('stores %s and streams it to the partner', async (type, bytes) => {
    const { admin, spouse } = await couple();
    const id = newId();
    const res = await upload(admin, bytes, { id, type });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id, kind: 'bill', contentType: type, bytes: bytes.length });
    const file = await download(spouse, id);
    expect(file.status).toBe(200);
    expect(file.body).toEqual(bytes);
    expect(file.headers).toMatchObject({
      'content-type': type,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    });
  });

  it('keeps the first file on a retry, also for uploads at the same time', async () => {
    const session = await signup();
    const id = newId();
    const before = photoStore.files.size;
    const both = await Promise.all([upload(session, PNG, { id }), upload(session, PNG, { id })]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 201]);
    expect((await upload(session, JPEG, { id, type: 'image/jpeg' })).status).toBe(200);
    expect(photoStore.files.size).toBe(before + 1);
    expect((await download(session, id)).body).toEqual(PNG);
  });

  it('accepts exactly 4 MB and not more', async () => {
    const session = await signup();
    const max = Buffer.alloc(4 * 1024 * 1024);
    PNG.copy(max);
    expect((await upload(session, max)).status).toBe(201);
    const res = await upload(session, Buffer.concat([max, Buffer.from([0])]));
    expect([res.status, codeOf(res)]).toEqual([413, 'PHOTO_TOO_LARGE']);
  });

  it('refuses other types, false types and empty files', async () => {
    const session = await signup();
    for (const res of [
      await upload(session, PNG, { type: 'image/gif' }),
      await upload(session, PNG, { type: 'application/json' }),
      await upload(session, PNG, { type: 'image/jpeg' }),
      await upload(session, Buffer.from('<svg></svg>'), { type: 'image/png' }),
      await upload(session, undefined),
    ]) {
      expect([res.status, codeOf(res)]).toEqual([415, 'UNSUPPORTED_PHOTO']);
    }
    expect((await upload(session, PNG, { kind: 'other' })).status).toBe(400);
  });

  it('is not found from another household, or when the file is gone', async () => {
    const session = await signup();
    const id = newId();
    await upload(session, PNG, { id });
    expect((await download(await signup(), id)).status).toBe(404);
    photoStore.files.delete((await pathOf(id))!);
    expect((await download(session, id)).status).toBe(404);
  });

  it('can be used by an expense only if it is a bill', async () => {
    const session = await signup();
    const bill = newId();
    const profile = newId();
    await upload(session, PNG, { id: bill });
    await upload(session, PNG, { id: profile, kind: 'profile' });
    const use = (photoId: string) => put(session, `expenses/${newId()}`, { ...expense, photoId });
    expect(await use(bill)).toMatchObject({ status: 201, body: { photoId: bill } });
    expect((await use(profile)).status).toBe(404);
  });
});

describe('GET /v1/cron/cleanup', () => {
  const clean = (secret = config.cronSecret) =>
    call('get', '/v1/cron/cleanup', undefined, { token: secret });
  const makeOld = (...ids: string[]) =>
    pool.query(`UPDATE photos SET created_at = now() - interval '25 hours' WHERE id = ANY ($1)`, [
      ids,
    ]);

  it('needs the secret', async () => {
    expect((await clean('wrong')).status).toBe(401);
    expect((await call('get', '/v1/cron/cleanup')).status).toBe(401);
  });

  it('removes only unused old photos, and can run twice at once', async () => {
    const session = await signup();
    const leaving = await signup();
    const [used, unused, fresh, ofDeleted, profile, oldProfile, orphan] = Array.from(
      { length: 7 },
      newId,
    ) as [string, string, string, string, string, string, string];
    for (const id of [used, unused, fresh, ofDeleted]) await upload(session, PNG, { id });
    for (const id of [profile, oldProfile]) await upload(session, PNG, { id, kind: 'profile' });
    await upload(leaving, PNG, { id: orphan });
    await put(session, `expenses/${newId()}`, { ...expense, photoId: used });
    const deletedExpense = newId();
    await put(session, `expenses/${deletedExpense}`, { ...expense, photoId: ofDeleted });
    await remove(session, `expenses/${deletedExpense}`);
    await call('patch', '/v1/me', { photoId: profile }, as(session));
    await call('delete', '/v1/me', undefined, as(leaving));
    await makeOld(used, unused, ofDeleted, profile, oldProfile, orphan);
    const goneIds = [unused, ofDeleted, oldProfile, orphan];
    const paths = await Promise.all(goneIds.map(pathOf));

    const runs = await Promise.all([clean(), clean()]);
    expect(runs.map((res) => res.status)).toEqual([200, 200]);
    for (const id of [used, fresh, profile]) {
      expect((await download(session, id)).status).toBe(200);
    }
    for (const id of goneIds) expect(await pathOf(id)).toBeUndefined();
    for (const path of paths) expect(photoStore.files.has(path!)).toBe(false);
    expect((await clean()).body).toMatchObject({ photos: 0 });
  });

  it('keeps the row when the file could not be deleted, and tries again next time', async () => {
    const session = await signup();
    const id = newId();
    await upload(session, PNG, { id });
    await makeOld(id);
    const path = await pathOf(id);
    const original = photoStore.delete.bind(photoStore);
    photoStore.delete = (file) =>
      file === path ? Promise.reject(new Error('blob store is down')) : original(file);
    expect((await clean()).status).toBe(200);
    photoStore.delete = original;
    expect(await pathOf(id)).toBe(path);
    expect(output()).toContain('blob store is down');
    await clean();
    expect(await pathOf(id)).toBeUndefined();
  });

  it('removes expired tokens and old limits, and keeps the rest', async () => {
    const session = await signup();
    const key = newId();
    await pool.query(
      `INSERT INTO rate_limits (key, window_start, count)
       VALUES ($1, now() - interval '3 days', 1), ($1, now() - interval '1 day', 1)`,
      [key],
    );
    const token = (purpose: string, age: string) =>
      pool.query(
        `INSERT INTO email_tokens (purpose, user_id, email, token_hash, expires_at)
         VALUES ($1, $2, 'a@b.test', $3, now() - $4::interval)`,
        [purpose, session.me.user.id, randomBytes(32), age],
      );
    await token('reset', '2 days');
    await token('reset', '1 hour');
    await pool.query(
      `INSERT INTO refresh_tokens (family_id, user_id, token_hash, expires_at)
       VALUES (gen_random_uuid(), $1, $2, now() - interval '1 minute')`,
      [session.me.user.id, randomBytes(32)],
    );
    expect((await clean()).status).toBe(200);
    const count = async (sql: string, value: string) => (await pool.query(sql, [value])).rowCount;
    expect(await count('SELECT 1 FROM rate_limits WHERE key = $1', key)).toBe(1);
    const user = session.me.user.id;
    expect(
      await count(`SELECT 1 FROM email_tokens WHERE user_id = $1 AND purpose = 'reset'`, user),
    ).toBe(1);
    expect(await count('SELECT 1 FROM refresh_tokens WHERE user_id = $1', user)).toBe(1);
  });
});
