# Market bills, vehicles and fuel: order for the backend

For Claude Code in the backend project (`gharkhata-api`). The mobile app gets two new features, and the server cannot store their data yet. This file says what to add.

**Read first:** `docs/API.md`, `src/modules/sync/items.ts`, `src/modules/expenses/`, `src/modules/categories/`. Then show the user a short plan and wait for the OK.

## 1. What the user gets

| Feature     | In the app                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Market bill | Shop, date, a list of items with prices, an optional discount, payment and an optional photo. The app adds up the total         |
| Vehicles    | A list of the household's vehicles: name, type, fuel and an optional number plate                                               |
| Fuel        | Amount, rate, odometer and "full tank" for one vehicle. The app shows the quantity, the mileage, the cost per km and past fills |

## 2. The main decision

**A bill and a fuel fill are expenses with extra details.** They are not new kinds of items.

| Data        | Stored as                                      |
| ----------- | ---------------------------------------------- |
| Market bill | An expense with a `bill` object                |
| Fuel fill   | An expense with a `fuel` object                |
| Vehicle     | A new kind of item, `vehicle`, like a category |

Why:

- The money is stored once. Totals, budget, history, insights and export keep working without changes.
- One `PUT` saves everything or nothing. Retry, delete, photo, payment and the hidden personal accounts work as they do today.
- An app version that does not know the new fields shows a normal expense.

Store `bill` and `fuel` as `jsonb` columns in `expenses`. The server checks them when they arrive, and never searches inside them. The same is done for `users.address`.

## 3. Database

One new migration, `migrations/0003_bills-and-fuel.sql`. Do not change the older files. It only adds things, so the running version keeps working after it.

```sql
-- Up Migration

-- Shared by the household. Fuel entries copy the name, so they stay complete after a deletion.
CREATE TABLE vehicles (
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  vehicle_type text NOT NULL CHECK (vehicle_type IN ('car', 'twoWheeler', 'other')),
  fuel_type text NOT NULL CHECK (fuel_type IN ('petrol', 'diesel', 'cng')),
  number_plate text CHECK (char_length(number_plate) BETWEEN 1 AND 15),
  rev bigint NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (household_id, id)
);
CREATE INDEX vehicles_sync_idx ON vehicles (household_id, rev, id);

ALTER TABLE expenses
  ADD COLUMN bill jsonb CHECK (jsonb_typeof(bill) = 'object'),
  ADD COLUMN fuel jsonb CHECK (jsonb_typeof(fuel) = 'object'),
  ADD CONSTRAINT expenses_details_check CHECK (
    (bill IS NULL OR fuel IS NULL)
    AND (type = 'expense' OR (bill IS NULL AND fuel IS NULL))
  );
```

## 4. PUT, DELETE /v1/vehicles/{id}

Needs a login. Same rules as every ledger item: `201` new, `200` stored item on a retry, `410 DELETED`, `204` for a delete.

Request:

```json
{
  "name": "Swift",
  "vehicleType": "car",
  "fuelType": "petrol",
  "numberPlate": "MH 00 AB 0000"
}
```

Answer `201`:

```json
{
  "id": "veh_swift",
  "name": "Swift",
  "vehicleType": "car",
  "fuelType": "petrol",
  "numberPlate": "MH 00 AB 0000"
}
```

| Field          | Rules                                                            |
| -------------- | ---------------------------------------------------------------- |
| `name`         | 1 to 60 characters, one line                                     |
| `vehicleType`  | `car`, `twoWheeler` or `other`                                   |
| `fuelType`     | `petrol`, `diesel` or `cng`                                      |
| `numberPlate?` | 1 to 15 characters, one line, or `null`. Do not check its format |

- Vehicles belong to the household. Both members see, use and delete all of them.
- Deleting a vehicle does not delete its fuel entries. That money was spent.

## 5. Market bill: `bill` in PUT /v1/expenses/{id}

A new optional field. Everything else in the expense stays as it is.

```json
{
  "title": "BigBasket",
  "amount": 2400,
  "type": "expense",
  "categoryId": "cat_groceries",
  "date": "2027-01-11T06:00:00.000Z",
  "paymentMethod": "Card",
  "cardId": "card_amex",
  "photoId": "photo_1",
  "bill": {
    "items": [
      { "name": "Basmati rice", "quantity": 5, "unit": "kg", "rate": 124, "amount": 620 },
      { "name": "Sunflower oil", "quantity": 2, "unit": "litre", "rate": 155, "amount": 310 },
      { "name": "Vegetables", "amount": 1520 }
    ],
    "discount": 50
  }
}
```

| Field               | Rules                               |
| ------------------- | ----------------------------------- |
| `items`             | 1 to 100 items. Keep their order    |
| `items[].name`      | 1 to 80 characters, one line        |
| `items[].amount`    | Money                               |
| `items[].quantity?` | 0.001 to 99,999, at most 3 decimals |
| `items[].unit?`     | `piece`, `kg` or `litre`            |
| `items[].rate?`     | Money, the price of one unit        |
| `discount?`         | Money, or `null`                    |

Refuse these with `VALIDATION_ERROR`:

1. Only some of `quantity`, `unit` and `rate` are set. An item has all three or none.
2. `items[].amount` differs from `quantity` x `rate` by more than 0.01.
3. `amount` of the expense is not exactly the sum of the items minus the discount.

Count check 3 in whole paise, `Math.round(value * 100)`. Adding decimals directly goes wrong: `0.1 + 0.2` is not `0.3`.

The shop name is the `title`. There is no field for it in `bill`.

## 6. Fuel: `fuel` in PUT /v1/expenses/{id}

A new optional field.

```json
{
  "title": "Petrol, Swift",
  "amount": 1500,
  "type": "expense",
  "categoryId": "cat_transport",
  "date": "2027-01-14T04:30:00.000Z",
  "paymentMethod": "UPI",
  "bankId": "bank_hdfc",
  "fuel": {
    "vehicleId": "veh_swift",
    "fuelType": "petrol",
    "quantity": 15,
    "rate": 100,
    "odometerKm": 24510,
    "fullTank": true
  }
}
```

| Field         | Rules                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `vehicleId`   | A vehicle of the household. It may be deleted already, like a category: the entry may have been made offline |
| `fuelType`    | `petrol`, `diesel` or `cng`. It may differ from the vehicle, because many CNG cars also take petrol          |
| `quantity`    | 0.001 to 99,999, at most 3 decimals. **Litres for petrol and diesel, kilograms for CNG**                     |
| `rate`        | Money, per litre or per kilogram                                                                             |
| `odometerKm?` | Whole number, 0 to 9,999,999, or `null`                                                                      |
| `fullTank`    | `true` or `false`                                                                                            |

- The server adds `vehicleName` to the stored `fuel`, copied from the vehicle. It is in the answer, and refused in a request.
- An unknown vehicle gives `NOT_FOUND`.
- Refuse with `VALIDATION_ERROR` if `amount` differs from `quantity` x `rate` by more than 1.00 and also by more than 1% of `amount`. The check is loose on purpose: pumps round, and the app works out the quantity from the amount.
- **Do not compare `odometerKm` with older entries.** Offline entries arrive late and in any order, and a user can add an old fill. The app warns the user instead.
- Do not calculate mileage on the server. The app does it from its local copy, so that it works offline.

## 7. Rules for both

- `bill` and `fuel` together give `VALIDATION_ERROR`. So does either one with `type` `income`.
- Both may be missing or `null`, so today's requests stay valid.
- Every expense in an answer and in sync has both keys, `null` if not used. Inside them, optional fields that were not sent are `null` too.
- Unknown fields inside `bill`, its items and `fuel` are refused, as everywhere.
- No new error codes.
- The server does not choose the category. The app sends `cat_groceries` or `cat_transport`, or what the user picks.

## 8. Where the code changes

| File                               | Change                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/modules/vehicles/`            | New, built like `categories/`, without the "last one" rule                                               |
| `src/create-app.ts`                | `/v1/vehicles` behind `protect`                                                                          |
| `src/modules/sync/items.ts`        | `vehicle` in `Entity`, `TABLES` and `VIEWS`. `bill` and `fuel` in the expense view                       |
| `src/modules/sync/schema.ts`       | `vehicle` in the list of the cursor. Without it, a page that ends on a vehicle gives a cursor that fails |
| `src/modules/sync/service.ts`      | The size limit of a page, see section 9                                                                  |
| `src/modules/expenses/`            | Schema, checks, lookup of the vehicle, two new columns in the insert                                     |
| `src/modules/household/service.ts` | `vehicles` in the list of tables that `resetHousehold` empties                                           |
| `docs/API.md`                      | See section 11                                                                                           |

The photo cleanup needs no change: a bill uses the `photoId` of its expense.

## 9. Keep sync pages small

A sync page has up to 1000 items. Vercel refuses answers over 4.5 MB. An expense was small until now, but a bill with 100 items can be 30 KB, so 1000 bills do not fit. The app would then fail on the same page forever.

End a page before its changes pass 3 MB of JSON, counted in bytes (`Buffer.byteLength`), but always send at least one change. Set `cursor` to the last change that was sent, and `hasMore` to `true` if anything is left. The limit of 1000 stays.

The app already follows `hasMore`, so it needs no change for this.

## 10. Tests

Add to the existing files where they fit.

- **Vehicles:** create, retry, delete, `410`, wrong values. The partner can see and delete them.
- **Bill:** saved and returned with the same items in the same order, also through sync. Refused: no items, 101 items, a wrong total, a wrong item amount, `quantity` without `rate`, an unknown field inside an item.
- **Bill with decimals:** items of 0.1 and 0.2 with a total of 0.3 are accepted.
- **Fuel:** saved with `vehicleName`, also for a deleted vehicle. CNG works. Amount 1500 at rate 104.21 with quantity 14.394 is accepted. Refused: an unknown vehicle (`404`), a quantity that does not fit the amount, `vehicleName` in the request.
- **Odometer:** a lower reading than an earlier entry is accepted.
- **Both:** `bill` with `fuel`, and either one with `income`, are refused.
- **Old requests:** an expense without the new fields works, and its answer has `"bill": null` and `"fuel": null`.
- **Reset:** vehicles are deleted, and the partner hears about it through sync.
- **Sync:** paging works when a page ends on a vehicle. Many big bills come in several pages under the size limit, with nothing missing or doubled.
- **Isolation** (`test/isolation.test.ts`): add `vehicles` to `ITEMS` and to the tables of `snapshot`. Household B cannot use a vehicle of household A for fuel.

Done means: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run build` and `npm test` all pass.

## 11. Update docs/API.md

The mobile app is built from this file, so it must match the code.

- Section 7: the reset also deletes vehicles.
- Section 8: the new fields of an expense, and a part for vehicles. Add `bill` and `fuel` to the example answer.
- Section 10: the entity `vehicle`, the new fields in the example, and that a page can have fewer than 1000 changes while `hasMore` is `true`.
- Section 11: a vehicle must arrive before the fuel entry that uses it. In the `404` row, the missing thing can also be a vehicle.

## 12. Release

1. Work on `dev` or a feature branch, never directly on `main`.
2. Ask the user before you migrate any database, push, or deploy. This includes the local `gharkhata_dev`, which has data that the user needs. `npm test` uses only the separate test database.
3. Migrate each database **before** the new code runs on it. The new code reads the new columns in every sync, so without them sync fails for everyone. The steps are in `README.md`, under "Branches and CI/CD".
4. At the end, tell the user to copy `docs/API.md` to `docs/API.md` of the Flutter project.

## 13. Not in this version

Do not build these:

- Editing. A correction is a delete and a new item, as today. A vehicle therefore cannot be renamed.
- Reading items from the photo of a bill.
- Electric vehicles.
- Endpoints for lists, mileage or reports. The app reads everything through sync.
