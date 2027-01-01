import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { withTransaction } from '../src/db/tx.js';
import { createTestPool, testDatabaseUrl } from './database.js';

const pool = createTestPool();
afterAll(() => pool.end());

async function insertId(sql: string, values: unknown[]): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(`${sql} RETURNING id`, values);
  return rows[0]!.id;
}
const createUser = () =>
  insertId(
    `INSERT INTO users (username, password_hash, name, email) VALUES ($1, 'x', 'Asha', 'a@b.test')`,
    [`u${randomUUID().slice(0, 18).replaceAll('-', '')}`],
  );
const createHousehold = () =>
  insertId('INSERT INTO households (name, currency) VALUES ($1, $2)', ["Asha's Home", '₹']);
const join = (userId: string, householdId: string, role: string) =>
  pool.query('INSERT INTO memberships (user_id, household_id, role) VALUES ($1, $2, $3)', [
    userId,
    householdId,
    role,
  ]);

describe('test database guard', () => {
  it('refuses a database whose name does not end in _test', () => {
    expect(() => testDatabaseUrl('postgres://localhost/gharkhata_dev')).toThrow('Refusing');
  });
});

describe('pool', () => {
  it('returns money and revisions as numbers', async () => {
    const { rows } = await pool.query(
      'SELECT monthly_budget, revision FROM households WHERE id = $1',
      [await createHousehold()],
    );
    expect(rows).toEqual([{ monthly_budget: 50000, revision: 0 }]);
  });

  it('refuses a number that JavaScript cannot hold exactly', async () => {
    await expect(pool.query('SELECT 9007199254740993::bigint')).rejects.toThrow('too large');
  });
});

describe('withTransaction', () => {
  const rename = (id: string, name: string) =>
    ['UPDATE households SET name=$2 WHERE id=$1', [id, name]] as const;
  const nameOf = async (id: string) =>
    (await pool.query<{ name: string }>('SELECT name FROM households WHERE id = $1', [id])).rows[0]
      ?.name;

  it('commits when the work succeeds', async () => {
    const id = await createHousehold();
    await withTransaction(pool, async (tx) => {
      const [sql, values] = rename(id, 'New');
      await tx.query(sql, [...values]);
    });
    expect(await nameOf(id)).toBe('New');
  });

  it('rolls back and releases the client when the work fails', async () => {
    const id = await createHousehold();
    // More rounds than the pool has clients, so a leak would block here.
    for (let round = 0; round < 6; round++) {
      await expect(
        withTransaction(pool, async (tx) => {
          const [sql, values] = rename(id, 'Lost');
          await tx.query(sql, [...values]);
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
    }
    expect(await nameOf(id)).toBe("Asha's Home");
  });

  it('uses the requested isolation level', async () => {
    const level = await withTransaction(
      pool,
      async (tx) => (await tx.query('SHOW transaction_isolation')).rows as unknown[],
      'REPEATABLE READ',
    );
    expect(level).toEqual([{ transaction_isolation: 'repeatable read' }]);
  });
});

describe('schema', () => {
  it('allows at most one admin and one spouse in a household', async () => {
    const household = await createHousehold();
    await join(await createUser(), household, 'admin');
    await join(await createUser(), household, 'spouse');
    await expect(join(await createUser(), household, 'spouse')).rejects.toThrow('unique');
    await expect(join(await createUser(), household, 'guest')).rejects.toThrow('check');
  });

  it('allows one household per user', async () => {
    const user = await createUser();
    await join(user, await createHousehold(), 'admin');
    await expect(join(user, await createHousehold(), 'admin')).rejects.toThrow('memberships_pkey');
  });

  it('lets two households use the same item id', async () => {
    const add = (household: string) =>
      pool.query(
        `INSERT INTO categories (household_id, id, name, icon, color, position, rev)
         VALUES ($1, 'cat_rent', 'Rent', 'Home', '#2196F3', 0, 1)`,
        [household],
      );
    const household = await createHousehold();
    await add(household);
    await add(await createHousehold());
    await expect(add(household)).rejects.toThrow('categories_pkey');
  });

  it('keeps an expense when the payer is deleted, and refuses wrong amounts', async () => {
    const household = await createHousehold();
    const user = await createUser();
    const add = (id: string, amount: number) =>
      pool.query(
        `INSERT INTO expenses (household_id, id, title, amount, type, category_id, category_name,
           category_icon, category_color, occurred_at, payment_method, paid_by, rev)
         VALUES ($1, $2, 'Milk', $3, 'expense', 'c', 'Groceries', 'i', '#4CAF50', now(), 'Cash', $4, 1)`,
        [household, id, amount, user],
      );
    await add('e1', 42.5);
    await expect(add('e2', 0)).rejects.toThrow('amount');
    await pool.query('DELETE FROM users WHERE id = $1', [user]);
    const { rows } = await pool.query(
      'SELECT amount, paid_by FROM expenses WHERE household_id = $1',
      [household],
    );
    expect(rows).toEqual([{ amount: 42.5, paid_by: null }]);
  });
});
