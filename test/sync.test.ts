import { describe, expect, it } from 'vitest';
import { bank, category, createLedgerApi, expense, type SyncPage } from './ledger.js';

const { pool, signup, couple, put, remove, add, sync, syncRaw, call, as } = createLedgerApi();

const addMany = (householdId: string, count: number, rev: number, prefix: string) =>
  pool.query(
    `INSERT INTO expenses (household_id, id, title, amount, type, category_id, category_name,
       category_icon, category_color, occurred_at, payment_method, rev)
     SELECT $1, $4 || n, 'Milk', 10, 'expense', 'c', 'c', 'i', '#4CAF50', now(), 'Cash', $3
     FROM generate_series(1, $2::int) n`,
    [householdId, count, rev, prefix],
  );

/** Bills with items of 900 bytes each. The names are Hindi: 3 bytes for one character. */
const addBills = (householdId: string, count: number, items: number) =>
  pool.query(
    `INSERT INTO expenses (household_id, id, title, amount, type, category_id, category_name,
       category_icon, category_color, occurred_at, payment_method, rev, bill)
     SELECT $1, 'b' || n, 'Shop', 10, 'expense', 'c', 'c', 'i', '#4CAF50', now(), 'Cash', 1,
       jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('name', repeat('क', 300)))
         FROM generate_series(1, $3::int)))
     FROM generate_series(1, $2::int) n`,
    [householdId, count, items],
  );

describe('GET /v1/sync', () => {
  it('first returns everything that is not deleted', async () => {
    const { admin, spouse } = await couple();
    const id = await add(admin, 'expenses', expense);
    await remove(admin, `expenses/${await add(admin, 'expenses', expense)}`);
    const all = await sync(spouse);
    expect(all.household).toEqual(admin.me.household);
    expect(all.members.map((member) => member.name)).toEqual(['Asha', 'Ravi']);
    expect(all.changes).toHaveLength(10);
    expect(all.changes.filter((change) => change.entity === 'expense')).toMatchObject([
      { id, deleted: false, data: { ...expense, paidBy: admin.me.user.id } },
    ]);
  });

  it('then returns only changes, with deletions', async () => {
    const { admin, spouse } = await couple();
    const old = await add(admin, 'expenses', expense);
    const { cursor } = await sync(spouse);
    const added = await add(admin, 'banks', bank);
    await remove(admin, `expenses/${old}`);
    const news = await sync(spouse, cursor);
    expect(news.changes).toEqual([
      { entity: 'bank', id: added, deleted: false, data: { id: added, ...bank } },
      { entity: 'expense', id: old, deleted: true },
    ]);
  });

  it('returns the same cursor when nothing changed', async () => {
    const session = await signup();
    const { cursor } = await sync(session);
    expect(await sync(session, cursor)).toMatchObject({ changes: [], cursor, hasMore: false });
  });

  it('tells about the budget, a new member and a new name', async () => {
    const { admin, spouse } = await couple();
    const { cursor } = await sync(spouse);
    await put(admin, 'household/budget', { monthlyBudget: 123 });
    await call('patch', '/v1/me', { name: 'Asha K' }, as(admin));
    const news = await sync(spouse, cursor);
    expect(news.household.monthlyBudget).toBe(123);
    expect(news.members[0]!.name).toBe('Asha K');
  });

  it('pages through more than 1000 rows with the same rev', async () => {
    const session = await signup();
    await addMany(session.me.household.id, 2500, 1, 'e');
    const all = await sync(session);
    expect(all.pages).toBe(3);
    expect(all.changes).toHaveLength(2509);
    expect(new Set(all.changes.map((change) => change.id)).size).toBe(2509);
  });

  it('goes on after a page that ends on a vehicle', async () => {
    const session = await signup();
    await pool.query(
      `INSERT INTO vehicles (household_id, id, name, vehicle_type, fuel_type, rev)
       SELECT $1, 'v' || n, 'Swift', 'car', 'petrol', 1 FROM generate_series(1, 1500) n`,
      [session.me.household.id],
    );
    const first = (await syncRaw(session)).body as SyncPage;
    expect(first.changes.at(-1)?.entity).toBe('vehicle');
    const all = await sync(session);
    expect(all.pages).toBe(2);
    expect(new Set(all.changes.map((change) => change.id)).size).toBe(1509);
    expect(all.changes).toHaveLength(1509);
  });

  it('sends big bills in several pages that are small enough for Vercel', async () => {
    const session = await signup();
    await addBills(session.me.household.id, 250, 35); // about 8 MB
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (let more = true; more; pages++) {
      const page = (await syncRaw(session, cursor)).body as SyncPage;
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(3_100_000);
      seen.push(...page.changes.map((change) => change.id));
      ({ cursor, hasMore: more } = page);
    }
    expect(pages).toBe(3);
    expect(seen).toHaveLength(259);
    expect(new Set(seen).size).toBe(259);
  });

  it('moves forward even if one change is over the size limit', async () => {
    const session = await signup();
    await addBills(session.me.household.id, 2, 3500);
    const all = await sync(session);
    expect(all.changes).toHaveLength(11);
    expect(all.pages).toBe(3);
  });

  it('pages through the deletions of one big reset', async () => {
    const session = await signup();
    await addMany(session.me.household.id, 1500, 1, 'e');
    const { cursor } = await sync(session);
    await call('post', '/v1/household/reset', { confirm: 'RESET' }, as(session));
    const news = await sync(session, cursor);
    expect(news.pages).toBe(2);
    expect(news.changes.filter((change) => change.deleted)).toHaveLength(1500);
    expect(news.changes.filter((change) => !change.deleted)).toHaveLength(9);
  });

  it('does not lose writes that happen between two pages', async () => {
    const session = await signup();
    await addMany(session.me.household.id, 1100, 1, 'e');
    const first = (await syncRaw(session)).body as SyncPage;
    expect(first.hasMore).toBe(true);
    const added = await add(session, 'categories', category);
    const seen = first.changes.find((change) => change.entity === 'expense')!.id;
    await remove(session, `expenses/${seen}`);
    const rest = await sync(session, first.cursor);
    expect(rest.changes).toContainEqual(expect.objectContaining({ id: added, deleted: false }));
    expect(rest.changes).toContainEqual({ entity: 'expense', id: seen, deleted: true });
  });

  it('misses nothing when both members write while one syncs', async () => {
    const { admin, spouse } = await couple();
    let { cursor } = await sync(spouse);
    const seen: string[] = [];
    const writes = Promise.all(
      Array.from({ length: 30 }, (_, n) => add(n % 2 ? admin : spouse, 'expenses', expense)),
    );
    for (let round = 0; round < 10; round++) {
      const news = await sync(spouse, cursor);
      cursor = news.cursor;
      seen.push(...news.changes.map((change) => change.id));
    }
    const written = await writes;
    seen.push(...(await sync(spouse, cursor)).changes.map((change) => change.id));
    expect(seen.sort()).toEqual(written.sort());
  });

  it('refuses a broken cursor, and the cursor of someone else', async () => {
    const { admin, spouse } = await couple();
    const { cursor } = await sync(admin);
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const broken = [
      'garbage',
      encode({}),
      encode([admin.me.user.id, -1, 'bank', 'x']),
      encode([admin.me.user.id, 1, 'user', 'x']),
      encode([admin.me.user.id, 1_000_000, 'bank', 'x']), // ahead of the database
    ];
    for (const bad of broken) {
      expect(await syncRaw(admin, bad)).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    }
    expect((await syncRaw(spouse, cursor)).status).toBe(400);
  });
});
