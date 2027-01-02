import { describe, expect, it } from 'vitest';
import { bank, card, category, createLedgerApi, expense, newId, vehicle } from './ledger.js';

const { pool, signup, couple, put, remove, add, find, sync, call, as } = createLedgerApi();

describe.each([
  ['expenses', expense, { title: 'Other' }],
  ['categories', category, { name: 'Other' }],
  ['banks', bank, { name: 'Other' }],
  ['cards', card, { name: 'Other' }],
  ['vehicles', vehicle, { name: 'Other' }],
])('%s', (kind, body, change) => {
  it('creates once, and returns the stored item on a retry', async () => {
    const session = await signup();
    const path = `${kind}/${newId()}`;
    const first = await put(session, path, body);
    const second = await put(session, path, { ...body, ...change });
    expect([first.status, second.status]).toEqual([201, 200]);
    expect(second.body).toEqual(first.body);
    expect(first.body).toMatchObject(body);
  });

  it('creates one item when the same PUT arrives twice at once', async () => {
    const session = await signup();
    const path = `${kind}/${newId()}`;
    const both = await Promise.all([put(session, path, body), put(session, path, body)]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 201]);
  });

  it('deletes softly, twice, and refuses the id afterwards', async () => {
    const session = await signup();
    const id = await add(session, kind, body);
    expect((await remove(session, `${kind}/${id}`)).status).toBe(204);
    expect((await remove(session, `${kind}/${id}`)).status).toBe(204);
    expect((await remove(session, `${kind}/${newId()}`)).status).toBe(204);
    expect(await put(session, `${kind}/${id}`, body)).toMatchObject({
      status: 410,
      code: 'DELETED',
    });
  });

  it('refuses unknown fields and bad ids', async () => {
    const session = await signup();
    expect((await put(session, `${kind}/${newId()}`, { ...body, householdId: 'x' })).status).toBe(
      400,
    );
    expect((await put(session, `${kind}/a.b`, body)).status).toBe(400);
    expect((await remove(session, `${kind}/${'a'.repeat(65)}`)).status).toBe(400);
  });
});

describe('expenses', () => {
  it('copies the category and account, and sets the payer from the token', async () => {
    const { spouse } = await couple();
    const bankId = await add(spouse, 'banks', bank);
    const res = await put(spouse, `expenses/${newId()}`, {
      ...expense,
      paymentMethod: 'UPI',
      upiApp: 'GPay',
      bankId,
      note: 'two\nlines',
      date: '2027-01-01T15:30:00+05:30',
    });
    expect(res.body).toMatchObject({
      amount: 42.5,
      categoryName: 'Groceries',
      categoryIcon: 'ShoppingCart',
      categoryColor: '#4CAF50',
      bankId,
      bankName: 'HDFC',
      cardId: null,
      note: 'two\nlines',
      date: '2027-01-01T10:00:00.000Z',
      paidBy: spouse.me.user.id,
    });
  });

  it('accepts a category and accounts that are deleted already, and keeps the names', async () => {
    const session = await signup();
    const categoryId = await add(session, 'categories', category);
    const cardId = await add(session, 'cards', card);
    await remove(session, `categories/${categoryId}`);
    await remove(session, `cards/${cardId}`);
    const body = { ...expense, categoryId, cardId, paymentMethod: 'Card' };
    const res = await put(session, `expenses/${newId()}`, body);
    expect(res).toMatchObject({ status: 201, body: { categoryName: 'Pets', cardName: 'Amex' } });
  });

  it.each([
    { categoryId: 'unknown' },
    { paymentMethod: 'UPI', bankId: 'unknown' },
    { paymentMethod: 'Card', cardId: 'unknown' },
    { photoId: 'unknown' },
  ])('answers 404 for %j', async (fields) => {
    const res = await put(await signup(), `expenses/${newId()}`, { ...expense, ...fields });
    expect(res.status).toBe(404);
  });

  it('refuses wrong values', async () => {
    const session = await signup();
    const wrong = [
      { amount: 0 },
      { amount: -5 },
      { amount: 1.005 },
      { amount: 100_000_000 },
      { amount: '5' },
      { title: '' },
      { title: 'x'.repeat(121) },
      { note: 'x'.repeat(501) },
      { note: 'nul \0' },
      { date: 'yesterday' },
      { date: '0000-01-01T00:00:00Z' },
      { type: 'gift' },
      { paidBy: session.me.user.id },
      { upiApp: 'GPay' },
      { bankId: 'b' },
      { paymentMethod: 'UPI', cardId: 'c' },
      { paymentMethod: 'NetBanking', upiApp: 'GPay' },
      { paymentMethod: 'Card', bankId: 'b' },
    ];
    for (const fields of wrong) {
      const res = await put(session, `expenses/${newId()}`, { ...expense, ...fields });
      expect([fields, res.status]).toEqual([fields, 400]);
    }
  });

  it.each([0.01, 0.29, 1.1, 4.35, 99_999_999])('stores the amount %d exactly', async (amount) => {
    const res = await put(await signup(), `expenses/${newId()}`, { ...expense, amount });
    expect(res.body).toHaveProperty('amount', amount);
  });
});

describe('categories', () => {
  it('adds new ones at the end', async () => {
    const session = await signup();
    expect(await find(session, await add(session, 'categories', category))).toMatchObject({
      position: 9,
    });
  });

  it('never deletes the last one, also with parallel deletes', async () => {
    const session = await signup();
    const { changes } = await sync(session);
    const results = await Promise.all(changes.map(({ id }) => remove(session, `categories/${id}`)));
    const refused = results.filter((res) => res.status !== 204);
    expect(refused.map((res) => res.code)).toEqual(['LAST_CATEGORY']);
    expect((await sync(session)).changes).toHaveLength(1);
  });
});

describe('personal accounts', () => {
  const personal = { ownership: 'personal' };

  it('are never visible to the partner', async () => {
    const { admin, spouse } = await couple();
    const before = await sync(spouse);
    const bankId = await add(admin, 'banks', { ...bank, ...personal, name: 'Secret Bank' });
    const cardId = await add(admin, 'cards', { ...card, ...personal, name: 'Secret Card' });
    const byBank = await add(admin, 'expenses', {
      ...expense,
      paymentMethod: 'NetBanking',
      bankId,
    });
    const byCard = await add(admin, 'expenses', { ...expense, paymentMethod: 'Card', cardId });

    expect(await find(admin, bankId)).toMatchObject({ ownership: 'personal' });
    expect(await find(admin, byBank)).toMatchObject({ bankId, bankName: 'Secret Bank' });
    expect(await find(spouse, byBank)).toMatchObject({ bankId: null, bankName: null });
    expect(await find(spouse, byCard)).toMatchObject({ cardId: null, cardName: null });
    // A retry by the partner does not show the names either.
    const retry = await put(spouse, `expenses/${byBank}`, expense);
    expect(retry).toMatchObject({ status: 200, body: { bankId: null, bankName: null } });

    // Not even the deletions.
    await remove(admin, `banks/${bankId}`);
    await remove(admin, `cards/${cardId}`);
    const seen = JSON.stringify([await sync(spouse), await sync(spouse, before.cursor)]);
    for (const secret of [bankId, cardId, 'Secret']) expect(seen).not.toContain(secret);
  });

  it('cannot be used, replaced or deleted by the partner', async () => {
    const { admin, spouse } = await couple();
    const bankId = await add(admin, 'banks', { ...bank, ...personal });
    const cardId = await add(admin, 'cards', { ...card, ...personal });
    const use = (fields: object) => put(spouse, `expenses/${newId()}`, { ...expense, ...fields });
    expect((await use({ paymentMethod: 'UPI', bankId })).status).toBe(404);
    expect((await use({ paymentMethod: 'Card', cardId })).status).toBe(404);
    expect((await put(spouse, `banks/${bankId}`, bank)).status).toBe(404);
    const none = { bankId: null, creditCardId: null, debitCardId: null };
    for (const fields of [{ bankId }, { creditCardId: cardId }]) {
      const res = await put(spouse, 'me/payment-defaults', { ...none, ...fields });
      expect(res.status).toBe(404);
    }
    await remove(spouse, `banks/${bankId}`);
    await remove(spouse, `cards/${cardId}`);
    expect(await find(admin, bankId)).toBeDefined();
    expect(await find(admin, cardId)).toBeDefined();
  });
});

describe('payment defaults', () => {
  const none = { bankId: null, creditCardId: null, debitCardId: null };
  const defaultsOf = async (session: Parameters<typeof as>[0]) =>
    ((await call('get', '/v1/me', undefined, as(session))).body as { paymentDefaults: object })
      .paymentDefaults;

  it('belong to one user, and are cleared for everyone when the account is deleted', async () => {
    const { admin, spouse } = await couple();
    const bankId = await add(admin, 'banks', bank);
    const creditCardId = await add(admin, 'cards', card);
    const debitCardId = await add(admin, 'cards', { ...card, cardType: 'Debit' });
    const all = { bankId, creditCardId, debitCardId };
    expect((await put(admin, 'me/payment-defaults', all)).body).toEqual(all);
    expect(await defaultsOf(spouse)).toEqual(none);
    await put(spouse, 'me/payment-defaults', all);
    await remove(spouse, `banks/${bankId}`);
    await remove(spouse, `cards/${debitCardId}`);
    for (const session of [admin, spouse]) {
      expect(await defaultsOf(session)).toEqual({ ...none, creditCardId });
    }
    expect((await put(admin, 'me/payment-defaults', all)).status).toBe(404);
    expect((await put(admin, 'me/payment-defaults', none)).status).toBe(200);
  });

  it('refuse a card of the wrong type', async () => {
    const session = await signup();
    const debitCardId = await add(session, 'cards', card);
    const res = await put(session, 'me/payment-defaults', { ...none, debitCardId });
    expect(res.status).toBe(400);
  });
});

describe('household', () => {
  it('changes the budget', async () => {
    const { admin, spouse } = await couple();
    const res = await put(spouse, 'household/budget', { monthlyBudget: 75000.5 });
    expect(res.body).toMatchObject({ id: admin.me.household.id, monthlyBudget: 75000.5 });
    expect((await sync(admin)).household.monthlyBudget).toBe(75000.5);
    for (const monthlyBudget of [0, -1, 1.234, null]) {
      expect((await put(admin, 'household/budget', { monthlyBudget })).status).toBe(400);
    }
  });

  it('resets the ledger, and tells the partner through sync', async () => {
    const { admin, spouse } = await couple();
    const mine = { ...bank, ownership: 'personal' };
    const gone = [
      await add(admin, 'expenses', expense),
      await add(admin, 'categories', category),
      await add(spouse, 'banks', mine),
      await add(admin, 'cards', card),
      await add(admin, 'vehicles', vehicle),
    ];
    const hidden = await add(admin, 'banks', mine);
    await put(spouse, 'me/payment-defaults', {
      bankId: gone[2],
      creditCardId: null,
      debitCardId: null,
    });
    await put(admin, 'household/budget', { monthlyBudget: 1 });
    await remove(admin, 'categories/cat_rent');
    const { cursor } = await sync(spouse);

    const reset = (body: object) => call('post', '/v1/household/reset', body, as(spouse));
    expect((await reset({ confirm: 'yes' })).status).toBe(400);
    expect((await reset({ confirm: 'RESET' })).status).toBe(204);

    const news = await sync(spouse, cursor);
    expect(news.household.monthlyBudget).toBe(50000);
    const deleted = news.changes.filter((change) => change.deleted).map((change) => change.id);
    expect(deleted.sort()).toEqual([...gone].sort());
    expect(JSON.stringify(news)).not.toContain(hidden);
    const all = await sync(spouse);
    expect(all.changes.map((change) => change.entity)).toEqual(Array(9).fill('category'));
    expect(all.changes.map((change) => change.id)).toContain('cat_rent');
    expect(news.members).toHaveLength(2);
    const { rowCount } = await pool.query('SELECT 1 FROM payment_defaults WHERE user_id = $1', [
      spouse.me.user.id,
    ]);
    expect(rowCount).toBe(0);
  });
});
