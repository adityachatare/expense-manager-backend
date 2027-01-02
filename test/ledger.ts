import { randomUUID } from 'node:crypto';
import { createTestApi, type Session } from './api.js';

export interface Change {
  entity: string;
  id: string;
  deleted: boolean;
  data?: Record<string, unknown>;
}
export interface SyncPage {
  household: { id: string; monthlyBudget: number };
  members: { id: string; name: string }[];
  changes: Change[];
  cursor: string;
  hasMore: boolean;
}

export const newId = (): string => randomUUID();
export const bank = { name: 'HDFC', ownership: 'joint' };
export const card = { name: 'Amex', cardType: 'Credit', ownership: 'joint' };
export const category = { name: 'Pets', icon: 'Dog', color: '#123ABC' };
export const expense = {
  title: 'Milk',
  amount: 42.5,
  type: 'expense',
  categoryId: 'cat_groceries',
  date: '2027-01-01T10:00:00.000Z',
  paymentMethod: 'Cash',
};
export const vehicle = {
  name: 'Swift',
  vehicleType: 'car',
  fuelType: 'petrol',
  numberPlate: 'MH 00 AB 0000',
};
export const marketBill = {
  ...expense,
  title: 'BigBasket',
  amount: 2400,
  bill: {
    items: [
      { name: 'Basmati rice', quantity: 5, unit: 'kg', rate: 124, amount: 620 },
      { name: 'Sunflower oil', quantity: 2, unit: 'litre', rate: 155, amount: 310 },
      { name: 'Vegetables', amount: 1520 },
    ],
    discount: 50,
  },
};
export const fuelOf = (vehicleId: string, fields: object = {}) => ({
  ...expense,
  title: 'Petrol, Swift',
  amount: 1500,
  categoryId: 'cat_transport',
  fuel: {
    vehicleId,
    fuelType: 'petrol',
    quantity: 15,
    rate: 100,
    odometerKm: 24510,
    fullTank: true,
    ...fields,
  },
});

export function createLedgerApi() {
  const api = createTestApi();
  const as = (session: Session) => ({ token: session.accessToken });
  const put = (session: Session, path: string, body: object) =>
    api.call('put', `/v1/${path}`, body, as(session));
  const remove = (session: Session, path: string) =>
    api.call('delete', `/v1/${path}`, undefined, as(session));
  const syncRaw = (session: Session, cursor?: string) =>
    api.call('get', `/v1/sync${cursor ? `?cursor=${cursor}` : ''}`, undefined, as(session));

  /** Creates an item and returns its id. */
  async function add(session: Session, kind: string, body: object): Promise<string> {
    const id = newId();
    const res = await put(session, `${kind}/${id}`, body);
    if (res.status !== 201) throw new Error(`PUT ${kind} failed: ${JSON.stringify(res.body)}`);
    return id;
  }

  /** Follows all pages. */
  async function sync(session: Session, cursor?: string) {
    const changes: Change[] = [];
    let pages = 0;
    for (;;) {
      const res = await syncRaw(session, cursor);
      if (res.status !== 200) throw new Error(`sync failed: ${JSON.stringify(res.body)}`);
      const page = res.body as SyncPage;
      changes.push(...page.changes);
      pages++;
      cursor = page.cursor;
      if (!page.hasMore) return { ...page, changes, pages };
    }
  }
  const find = async (session: Session, id: string) =>
    (await sync(session)).changes.find((change) => change.id === id)?.data;

  return { ...api, as, put, remove, syncRaw, sync, add, find };
}
