import { describe, expect, it } from 'vitest';
import { createLedgerApi, expense, fuelOf, marketBill, newId, vehicle } from './ledger.js';

const { signup, couple, put, remove, add, find } = createLedgerApi();

const withBill = (amount: number, bill: object) => ({ ...expense, amount, bill });
const loose = (amount: number) => ({ name: 'Vegetables', amount });
const MILK = { name: 'Milk', quantity: 2, unit: 'litre', rate: 60, amount: 120 };

describe('vehicles', () => {
  it('belong to both members', async () => {
    const { admin, spouse } = await couple();
    const id = await add(admin, 'vehicles', vehicle);
    expect(await find(spouse, id)).toEqual({ id, ...vehicle });
    expect((await remove(spouse, `vehicles/${id}`)).status).toBe(204);
    expect(await find(admin, id)).toBeUndefined();
  });

  it('can have no number plate', async () => {
    const session = await signup();
    // JSON leaves out undefined fields.
    const without = { ...vehicle, numberPlate: undefined };
    for (const body of [without, { ...vehicle, numberPlate: null }]) {
      const res = await put(session, `vehicles/${newId()}`, body);
      expect(res).toMatchObject({ status: 201, body: { numberPlate: null } });
    }
  });

  it('refuse wrong values', async () => {
    const session = await signup();
    const wrong = [
      { name: '' },
      { name: 'x'.repeat(61) },
      { name: 'two\nlines' },
      { vehicleType: 'bus' },
      { fuelType: 'electric' },
      { numberPlate: '' },
      { numberPlate: 'x'.repeat(16) },
    ];
    for (const fields of wrong) {
      const res = await put(session, `vehicles/${newId()}`, { ...vehicle, ...fields });
      expect([fields, res.status]).toEqual([fields, 400]);
    }
  });
});

describe('market bill', () => {
  it('comes back with the same items in the same order, also through sync', async () => {
    const { admin, spouse } = await couple();
    const id = newId();
    const res = await put(admin, `expenses/${id}`, marketBill);
    const none = { quantity: null, unit: null, rate: null };
    const stored = {
      items: marketBill.bill.items.map((item) => ({ ...none, ...item })),
      discount: 50,
    };
    expect(res).toMatchObject({ status: 201, body: { amount: 2400, fuel: null } });
    expect(res.body).toHaveProperty('bill', stored);
    expect(await find(spouse, id)).toHaveProperty('bill', stored);
  });

  it('accepts decimals, no discount and 100 items', async () => {
    const session = await signup();
    const good = [
      withBill(0.3, { items: [loose(0.1), loose(0.2)] }),
      withBill(120, { items: [MILK], discount: null }),
      withBill(100, { items: Array(100).fill(loose(1)) }),
      // 0.333 x 99.99 is 33.29667, so one paisa up or down is fine.
      withBill(33.3, { items: [{ ...MILK, quantity: 0.333, rate: 99.99, amount: 33.3 }] }),
      withBill(120.01, { items: [{ ...MILK, amount: 120.01 }] }),
    ];
    for (const body of good) {
      const res = await put(session, `expenses/${newId()}`, body);
      expect([body, res.status]).toEqual([body, 201]);
    }
  });

  it('refuses what does not add up or is incomplete', async () => {
    const session = await signup();
    const wrong = [
      withBill(1, { items: [] }),
      withBill(1, {}),
      withBill(101, { items: Array(101).fill(loose(1)) }),
      withBill(0.31, { items: [loose(0.1), loose(0.2)] }),
      withBill(120, { items: [MILK], discount: 10 }),
      withBill(120.02, { items: [{ ...MILK, amount: 120.02 }] }),
      withBill(120, { items: [{ ...MILK, rate: undefined }] }),
      withBill(120, { items: [{ ...MILK, unit: null }] }),
      withBill(120, { items: [{ ...MILK, unit: 'dozen' }] }),
      withBill(120, { items: [{ ...MILK, quantity: 2.0001 }] }),
      withBill(120, { items: [{ ...MILK, brand: 'Amul' }] }),
      withBill(120, { items: [MILK], shop: 'BigBasket' }),
      withBill(120, { items: [{ ...MILK, name: 'x'.repeat(81) }] }),
      { ...withBill(120, { items: [MILK] }), type: 'income' },
    ];
    for (const body of wrong) {
      const res = await put(session, `expenses/${newId()}`, body);
      expect([body, res.status]).toEqual([body, 400]);
    }
  });
});

describe('fuel', () => {
  it('copies the vehicle name, which stays after the vehicle is deleted', async () => {
    const session = await signup();
    const vehicleId = await add(session, 'vehicles', vehicle);
    const body = fuelOf(vehicleId);
    const before = await add(session, 'expenses', body);
    await remove(session, `vehicles/${vehicleId}`);
    const after = await add(session, 'expenses', body);
    for (const id of [before, after]) {
      const stored = await find(session, id);
      expect(stored).toHaveProperty('fuel', { ...body.fuel, vehicleName: 'Swift' });
      expect(stored).toHaveProperty('bill', null);
    }
  });

  it('accepts rounding, CNG, and a lower or missing odometer', async () => {
    const session = await signup();
    const vehicleId = await add(session, 'vehicles', vehicle);
    const good = [
      fuelOf(vehicleId),
      fuelOf(vehicleId, { odometerKm: 10 }),
      fuelOf(vehicleId, { rate: 104.21, quantity: 14.394 }),
      fuelOf(vehicleId, { fuelType: 'cng', rate: 75, quantity: 20 }),
      fuelOf(vehicleId, { quantity: 15.15 }), // 1% off
      { ...fuelOf(vehicleId, { quantity: 0.5 }), amount: 51 }, // 1.00 off
    ];
    for (const body of good) {
      const res = await put(session, `expenses/${newId()}`, body);
      expect([body, res.status]).toEqual([body, 201]);
    }
    const res = await put(
      session,
      `expenses/${newId()}`,
      fuelOf(vehicleId, { odometerKm: undefined }),
    );
    expect(res).toMatchObject({ status: 201, body: { fuel: { odometerKm: null } } });
  });

  it('refuses wrong values and an unknown vehicle', async () => {
    const session = await signup();
    const vehicleId = await add(session, 'vehicles', vehicle);
    const wrong = [
      fuelOf(vehicleId, { quantity: 15.2 }),
      { ...fuelOf(vehicleId, { quantity: 0.5 }), amount: 51.01 },
      fuelOf(vehicleId, { quantity: 0 }),
      fuelOf(vehicleId, { fuelType: 'electric' }),
      fuelOf(vehicleId, { odometerKm: 1.5 }),
      fuelOf(vehicleId, { odometerKm: -1 }),
      fuelOf(vehicleId, { fullTank: null }),
      fuelOf(vehicleId, { vehicleName: 'Swift' }),
      { ...fuelOf(vehicleId), type: 'income' },
      { ...fuelOf(vehicleId), bill: { items: [loose(1500)] } },
    ];
    for (const body of wrong) {
      const res = await put(session, `expenses/${newId()}`, body);
      expect([body, res.status]).toEqual([body, 400]);
    }
    const unknown = await put(session, `expenses/${newId()}`, fuelOf('unknown'));
    expect(unknown).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

it('an expense without the new fields works as before', async () => {
  const session = await signup();
  for (const body of [expense, { ...expense, bill: null, fuel: null }]) {
    const res = await put(session, `expenses/${newId()}`, body);
    expect(res).toMatchObject({ status: 201, body: { bill: null, fuel: null } });
  }
});
