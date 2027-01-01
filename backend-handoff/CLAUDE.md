# GharKhata API: backend build specification

Build the backend for GharKhata, a shared household expense ledger for Indian couples. It is a Node.js and Express API on PostgreSQL, hosted on Vercel. It replaces Firebase Auth, Firestore and Firebase Storage completely.

The client is a Flutter app for Android and iOS, built in a separate project from its own spec. There is no web client. You do not have the app's source, so treat this file as the source of truth.

## 1. Working rules

- Work in the phases of section 12. After each phase run format, lint, typecheck and tests, and fix all problems.
- If something is missing or contradictory, ask the user instead of guessing.
- Ask the user before each of these: creating a paid resource, deploying to production, running a migration or any write on a remote database, sending a real email, reading the old Firebase project.
- Never commit secrets. Commit only `.env.example` with empty values.
- Do not use Firebase anywhere, except in the optional import script of section 11.
- Do not build what the app does not have: expense editing, expense splitting, category budgets, push notifications, an admin panel. Totals, insights, the WhatsApp text and the CSV file are made in the app from synced data, so they need no endpoints.
- Check current Vercel and package docs before writing config. The platform facts in section 3 can change.

## 2. Stack

| Part | Choice |
|---|---|
| Runtime | Node.js 26.x, the current Vercel default (set `engines.node`), TypeScript strict, ES modules |
| HTTP | Express 5, `helmet` |
| Database | PostgreSQL through a Vercel Marketplace provider. Default: Neon |
| Database access | `pg` with parameterized SQL |
| Migrations | `node-pg-migrate`, plain SQL files in `migrations/` |
| Validation | `zod` on every body, query and path parameter |
| Tokens | `jose` |
| Passwords | Argon2id from `node:crypto` |
| Email | Gmail over SMTP with `nodemailer`, behind the `EmailSender` interface. Resend is ready for later |
| Photos | `@vercel/blob`, private store |
| Logs | `pino`, with redaction |
| Tests | `vitest`, `supertest`, a real local PostgreSQL |

```
src/
  index.ts        imports express, builds the app and default-exports it, nothing else
  create-app.ts   createApp(deps), so tests can inject fakes
  config.ts       reads and validates all environment variables with zod
  db/             pool.ts, tx.ts
  middleware/     auth, errors, requestId
  modules/        auth, me, household, expenses, categories, accounts, sync, photos, cron
                  (each: routes, schema, service, repository)
  providers/      emailSender, photoStore (interface + real + fake)
scripts/          dev.ts (calls app.listen), import-firestore.ts
migrations/
test/
```

Vercel looks for the entry file under the names `app`, `index` and `server`, in the root and in `src/`. Keep `src/index.ts` as the only file with such a name.

## 3. Vercel facts that shape the design

- Vercel finds the Express app by itself when `src/index.ts` imports `express` and default-exports the app.
- Instances start, stop and run in parallel. Never keep rate limits, sessions or locks in memory. Keep them in PostgreSQL.
- The file system is not storage. Photos go to Blob.
- Request and response bodies are limited to 4.5 MB by default. Photos are limited to 4 MB and sync is paged.
- No work may continue after the response, unless it is passed to `waitUntil` from `@vercel/functions`.
- Create one `pg` Pool outside the handlers and call `attachDatabasePool(pool)` from `@vercel/functions` right after it. Use a small pool (`max: 5`) and an idle timeout of 5 seconds. Always release clients in `finally`.
- Use the provider's pooled URL for the API and the direct URL for migrations. With a pooled URL do not use session state such as `LISTEN`, session `SET` or session advisory locks.
- Put the functions and the database in the same region, as close to India as the provider offers. Set it in `vercel.json` `regions` (for example `sin1` or `bom1`).
- Hobby plan crons run at most once a day. Vercel sends `Authorization: Bearer {CRON_SECRET}`.

## 4. Environment variables

| Name | Meaning |
|---|---|
| `DATABASE_URL` | Pooled connection |
| `DATABASE_URL_UNPOOLED` | Direct connection, migrations only |
| `JWT_SECRET` | At least 32 random bytes, signs access tokens |
| `PUBLIC_URL` | Address of this API, used in email links. HTTPS when deployed |
| `EMAIL_PROVIDER` | `log`, `gmail` or `resend` |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Needed with `gmail` |
| `RESEND_API_KEY`, `EMAIL_FROM` | Needed with `resend` |
| `EMAIL_DAILY_LIMIT` | Most emails per day for the whole app, protects the bill. Default 200 |
| `BLOB_STORE_ID` | Set by Vercel when the Blob store is connected. `BLOB_READ_WRITE_TOKEN` works instead |
| `CRON_SECRET` | At least 16 random characters |

- The app must fail at start with a clear message if a value is missing or weak.
- `EMAIL_PROVIDER=log` writes the email with its link to the log and sends nothing. The app must refuse to start with it when `VERCEL_ENV` is `production` or `preview`.
- Use a separate database for Preview. Preview must never point to production data.

## 5. Data model

General rules:

- Times are `timestamptz`, and ISO 8601 UTC strings in JSON.
- Money is `numeric(12,2)` with a check `> 0`. `pg` returns it as a string, so convert it in one place. JSON uses a number with at most 2 decimals.
- Users, households and invites have server-made UUIDs. Synced items have ids made by the app, so that it can work offline: text, 1 to 64 characters, `[A-Za-z0-9_-]`.
- The primary key of synced items is `(household_id, id)`. One household's ids can never touch another's.

```
users             id, username unique, password_hash, phone null, name, email, email_verified bool,
                  gender null, address jsonb null, photo_id null, created_at, updated_at
households        id, name, currency, monthly_budget default 50000, revision bigint default 0, created_at
memberships       user_id primary key, household_id, role: admin | spouse, joined_at
household_invites id, household_id, name, email, token_hash unique, created_at, expires_at, accepted_at null, declined_at null

categories        household_id, id, name, icon, color, budget null, position, rev, deleted_at null
banks             household_id, id, name, owner_id null (null = joint), rev, deleted_at null
cards             household_id, id, name, card_type: Credit | Debit, owner_id null, rev, deleted_at null
expenses          household_id, id, title, amount, type: expense | income,
                  category_id, category_name, category_icon, category_color,
                  occurred_at, payment_method: UPI | Cash | Card | NetBanking,
                  upi_app null: GPay | PhonePe | Paytm | BHIM,
                  bank_id null, bank_name null, card_id null, card_name null,
                  note null, photo_id null, paid_by, created_at, updated_at, rev, deleted_at null
payment_defaults  user_id primary key, bank_id null, credit_card_id null, debit_card_id null

photos            id, household_id null, uploaded_by, kind: bill | profile, blob_path, content_type, bytes, created_at
email_tokens      id, purpose: verify | reset, user_id, email, token_hash unique, expires_at, used_at null, created_at
refresh_tokens    id, family_id, user_id, token_hash unique, expires_at, used_at null, revoked_at null, created_at
rate_limits       key, window_start, count, primary key (key, window_start)
```

- `memberships.user_id` as primary key means one household per user. A household has at most 2 members. Check this while holding the household row lock.
- Payment defaults belong to a user, not to the household, because they can point to a personal account.
- No foreign key from expenses to categories, banks or cards: an entry keeps its copied names after they are deleted.
- Add the other foreign keys, check constraints for every fixed list, indexes on `(household_id, rev, id)` for all four synced tables, and indexes on invite email, email token user and refresh token family.
- `users.email` is unique only among confirmed emails, so nobody can block another person's address by typing it.

### Default categories

Created with every household, in this order:

| id | name | icon | color |
|---|---|---|---|
| cat_groceries | Groceries | ShoppingCart | `#4CAF50` |
| cat_utilities | Utilities | Zap | `#FF9800` |
| cat_rent | Rent/Mortgage | Home | `#2196F3` |
| cat_dining | Dining Out | Utensils | `#E91E63` |
| cat_transport | Transport | Car | `#9C27B0` |
| cat_health | Health | HeartPulse | `#F44336` |
| cat_shopping | Shopping | ShoppingBag | `#00BCD4` |
| cat_entertainment | Entertainment | Film | `#673AB7` |
| cat_salary | Salary | Banknote | `#4CAF50` |

Banks, cards and expenses start empty.

## 6. API rules

- Base path `/v1`, JSON in camelCase. `GET /health` returns `{ "ok": true }` and does not use the database.
- Protected routes need `Authorization: Bearer {accessToken}`. Take the user from the token and the household from `memberships` on every request. Never accept a household id or user id from the client as proof of access.
- Something from another household returns 404, not 403.
- No CORS headers, because there is no browser client.
- JSON body limit 100 KB. Unknown fields are rejected.
- Error shape, with no stack traces or SQL: `{ "error": { "code": "INVALID_LINK", "message": "...", "requestId": "..." } }`

| Status | Codes |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_LINK` |
| 401 | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `INVALID_REFRESH_TOKEN`, `INVALID_CREDENTIALS` |
| 404 | `NOT_FOUND` |
| 409 | `USERNAME_TAKEN`, `ACCOUNT_EXISTS` (the email is confirmed by another account), `HOUSEHOLD_FULL`, `LAST_CATEGORY`, `INVITE_UNAVAILABLE` |
| 410 | `DELETED` (the item was deleted before, drop the local copy) |
| 413, 415 | `PHOTO_TOO_LARGE`, `UNSUPPORTED_PHOTO` |
| 429 | `RATE_LIMITED`, with a `Retry-After` header |
| 500 | `INTERNAL_ERROR` |
| 503 | `EMAIL_UNAVAILABLE` |

## 7. Login and accounts

Login is by username and password only. There is no OTP, no SMS and no Google sign-in.

### Endpoints

| Method and path | Body | Result |
|---|---|---|
| POST `/v1/auth/signup` | `{ username, password, name, email, currency, phone?, gender?, address?, partner? }` | 201, session |
| POST `/v1/auth/login` | `{ username, password }` | Session |
| POST `/v1/auth/refresh` | `{ refreshToken }` | New token pair |
| POST `/v1/auth/logout` | `{ refreshToken }` | 204, revokes the token family |
| POST `/v1/auth/invite/lookup` | `{ token }` | `{ householdName, invitedBy, name, email }` |
| POST `/v1/auth/invite/decline` | `{ token }` | 204 |
| POST `/v1/auth/join` | `{ token, username, password, name?, phone?, gender?, address? }` | 201, session |
| POST `/v1/auth/password/forgot` | `{ login }`, a username or an email | 202, always the same answer |
| POST `/v1/auth/password/reset` | `{ token, password }` | 204 |
| POST `/v1/auth/email/verify` | `{ token }` | 204 |
| PUT `/v1/me/password` | `{ currentPassword, newPassword }` | New token pair, other sessions end |
| PUT `/v1/me/email` | `{ email, password }` | 204, sends a new confirmation link |
| POST `/v1/me/email/resend` | none | 204 |

A session is `{ accessToken, refreshToken, expiresInSeconds, me }`. A token pair is the same without `me`.

### Username and password

- Username: 3 to 30 characters, `a-z`, `0-9`, `.` and `_`, starts with a letter or digit. Upper case is turned into lower case.
- Password: 8 to 128 characters, not a common password and not the username. Store only an Argon2id hash with a random salt.
- A wrong username and a wrong password give the same `INVALID_CREDENTIALS` answer and take the same time.
- Wrong tries in 15 minutes: 5 per username and IP, 30 per username, 50 per IP. Count before checking, so that parallel requests get no extra tries.
- Signup and join: 20 per hour for each IP.

### Email links

- A link is `{PUBLIC_URL}/open/{invite|reset|verify}#{token}`. The token is after the `#`, so it never reaches a server log.
- The API serves a small page there with an "Open app" button to `gharkhata://{invite|reset|verify}?token={token}`. Opening the page changes nothing, because mail scanners open links too. The app sends the token to the API.
- Tokens are 32 random bytes, stored only as a SHA-256 hash, single use. Invite 30 days, confirmation 24 hours, reset 30 minutes.
- Limits: 5 emails per hour for each address, 20 forgot requests per hour for each IP, 10 invites per day for each user, and `EMAIL_DAILY_LIMIT` in total.

**Email provider.** A Gmail account with an app password. The sender name is `GharKhata (no reply)`, and every email says not to reply. Resend can replace it when there is an own domain. Keep both behind the `EmailSender` interface.

### Signup

- `gender?` (Male, Female, Other), `address?` (`street`, `city`, `state`, `pincode` with 6 digits, `country`), `phone?` (`+91` and 10 digits starting with 6 to 9). `currency`: `₹`, `$`, `€` or `£`.
- `partner`: `{ name?, email }`. An empty name becomes `Partner`. Creates an invite. Reject the user's own email. Never create an account or a password for the partner.
- In one transaction create the user, the household `{name}'s Home`, the admin membership, the default categories and the invite. Then send the confirmation and invite emails. A failed email does not undo the signup.
- If the same signup or join is sent again after a lost answer, with the same username and password, sign in instead of failing.

### Confirming the email

- Login works without a confirmed email, but a reset link goes only to a confirmed one. Otherwise a mistyped address could take over the account.
- Changing the email needs the password, makes it unconfirmed and cancels all earlier links.

### Joining

- The invite must be open and not expired. Otherwise `INVITE_UNAVAILABLE`.
- Lock the household row, check for 2 members, then create the user and the `spouse` membership. The name starts as the invite name, if none is sent.
- The email comes from the invite, not from the body, and counts as confirmed.
- A person who already has an account cannot join with it. They delete it first.

### Forgot password

- The answer never shows whether an account exists. The lookup and the email run after the response, through `waitUntil`.
- A reset ends all sessions of the user at once.

### Sessions

- Access token: JWT HS256, 15 minutes, with user id, session id, issuer and audience. Pin the algorithm when verifying. Every request checks that the session is not revoked.
- Refresh token: 32 random bytes, stored only as a SHA-256 hash, 60 days, replaced on every use.
- If a used refresh token comes back within 60 seconds, give a new pair in the same family, because mobile networks lose answers. After 60 seconds treat it as stolen and revoke the family.

## 8. Ledger endpoints

| Method and path | Purpose |
|---|---|
| GET `/v1/me` | `{ user, household, members, pendingInvite?, paymentDefaults }` |
| PATCH `/v1/me` | Name, phone, gender, address, `photoId` |
| DELETE `/v1/me` | Delete the account |
| PUT `/v1/me/payment-defaults` | `{ bankId, creditCardId, debitCardId }`, each can be null |
| PUT `/v1/household/budget` | `{ monthlyBudget }`, above 0 |
| POST `/v1/household/invite` | `{ name?, email }`, emails the partner, replaces an open invite |
| POST `/v1/household/reset` | `{ confirm: "RESET" }` |
| GET `/v1/sync?cursor=` | Changes, see section 9 |
| PUT, DELETE `/v1/expenses/{id}` | Create, delete |
| PUT, DELETE `/v1/categories/{id}` | Create, delete |
| PUT, DELETE `/v1/banks/{id}` | Create, delete |
| PUT, DELETE `/v1/cards/{id}` | Create, delete |
| PUT, GET `/v1/photos/{id}` | Upload, download |

Rules:

- **PUT creates only.** A new id returns 201. An existing id returns 200 and the stored item unchanged, so a retry is safe. A deleted id returns 410.
- **DELETE** is a soft delete and returns 204, also when the item is already deleted or unknown.
- **Expense body:** `title`, `amount`, `type`, `categoryId`, `date`, `paymentMethod`, `upiApp?`, `bankId?`, `cardId?`, `note?`, `photoId?`. The server sets `paidBy` from the token and copies the names, icon and color from the category, bank and card. It accepts categories, banks and cards that are already deleted, because the entry may have been made offline.
- `upiApp` only for UPI, `bankId` only for UPI and NetBanking, `cardId` only for Card. Otherwise 400.
- **Lengths:** title 120, note 500, names 60, icon 40. Color is `#RRGGBB`. Amount at most 99,999,999.
- **Last category:** it cannot be deleted. Return `LAST_CATEGORY`. Check it while holding the household lock.
- **Personal accounts:** the body has `ownership: joint | personal`. Personal means the caller is the owner. Only the owner can see, use or delete it. In expenses sent to the partner, `bankId`, `bankName`, `cardId` and `cardName` of a personal account are null.
- **Deleting a bank or card** also clears it from every user's payment defaults.
- **Reset:** in one transaction, soft-delete all expenses, banks and cards, clear payment defaults, remove custom categories, restore the default ones and set the budget to 50000. Both members may do this, because both see the button in the app.
- **Delete account:** remove the user, their tokens, profile photo and personal accounts. Keep shared expenses for the remaining partner, who becomes admin. If nobody remains, delete the household with all its data and photos. `expenses.paid_by` must allow a deleted user.

### Photos

- PUT sends the raw image bytes with `Content-Type` and `?kind=bill` or `?kind=profile`. At most 4 MB. Accept JPEG, PNG and WebP, and check the first bytes of the file, not only the header.
- The app uploads the photo first, then sends the expense with `photoId`. A profile photo can be uploaded after signup.
- Store under a random path with `access: 'private'`. Never return the Blob URL.
- GET checks that the caller is in the same household, then streams the file with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.

## 9. Sync

This replaces Firestore's live listeners. The app keeps a local copy, works offline, queues its writes, and asks for changes.

**Writing.** Every transaction that changes a synced item, the budget, members, or the household first runs `UPDATE households SET revision = revision + 1 WHERE id = $1 RETURNING revision`. It saves that number as `rev` on each row it changes. The row lock keeps the changes of one household in order, so a reader can never miss one.

**Reading.** `GET /v1/sync` without a cursor returns everything that is not deleted. With a cursor it returns everything that changed after it, including deletions:

```json
{
  "household": { "id": "...", "name": "...", "currency": "₹", "monthlyBudget": 50000 },
  "members": [{ "id": "...", "name": "...", "role": "admin", "photoId": null }],
  "changes": [
    { "entity": "expense", "id": "...", "deleted": false, "data": {} },
    { "entity": "category", "id": "...", "deleted": true }
  ],
  "cursor": "opaque text",
  "hasMore": false
}
```

- Order by `(rev, entity, id)`, at most 1000 changes for one page. The cursor holds the position of the last row, because one reset can give many rows the same `rev`.
- Run all queries of one request in a single `REPEATABLE READ` transaction.
- The partner's personal banks and cards never appear, not even as a deletion.
- If nothing changed, return the same cursor and an empty list.
- A broken cursor returns 400. The app then syncs again from the start.

**App behavior** (describe it in `docs/API.md`): sync on start, on return to the foreground, after its own writes, on pull, and every 15 seconds while open. So the partner sees a change within about 15 seconds. Do not add WebSockets in this version.

## 10. Daily cleanup

One cron, `GET /v1/cron/cleanup`, once a day. Compare the bearer token with `CRON_SECRET` in constant time. Running it twice must be harmless. In small batches it removes:

- expired email tokens, refresh tokens and old rate limit rows
- photos that are older than 24 hours and not used by an expense that still exists, or by a profile. Delete the Blob file first, then the row.

Keep soft-deleted rows. Phones that were offline for a long time still need them.

## 11. Optional: import old Firebase data

Ask the user if the old Firebase project has real data worth keeping. If not, skip this section.

**Open point:** old users have no username or password, and their emails were never confirmed. This section was written for phone login and needs a new plan before it is used.

Write `scripts/import-firestore.ts` with `firebase-admin` as a dev dependency. It only reads from Firebase. The default is a dry run that prints counts. It writes to PostgreSQL only with `--write`, after the user approves the dry run. It must be safe to run twice.

Old data, in the Firestore database named `default` (not `(default)`):

| Path | Content |
|---|---|
| `users/{phone}` and `users/{email}` | The same user saved twice: uid (the phone), name, phone, email, gender, address, role, householdId |
| `households/{h_91XXXXXXXXXX}` | name, currency (symbol), adminPhone, adminEmail, spouseName, spousePhone, spouseEmail, createdAt (milliseconds), monthlyBudget |
| `.../expenses/{id}` | Same fields as in the app, `date` is an ISO string |
| `.../categories/{id}` | Only custom categories. The default ones were never saved. |
| `.../banks/{id}`, `.../cards/{id}` | id, name, cardType. No owner, so import them as joint. |
| `.../settings/defaults` | defaultBankId, defaultCreditCardId, defaultDebitCardId |

- The old app did not prove who owns a phone or email. Import the admin with the phone as login, but emails as not verified. Import the partner as an invite, never as an account.
- Phones that start with `+9100000` are invented placeholders. Do not import them as phones.
- Keep old item ids. Add the default categories. Keep the copied names in expenses, even when the category, bank or card does not exist.
- Old entries have no payer. Set `paid_by` to the admin and report this to the user.
- Old bill photos are paths on a phone. They cannot be imported. Report the count.
- Skip invalid rows, and list each one with its reason. Do not change them silently.
- Ignore `households/default_household`, which holds data of signed-out use, unless the user says otherwise.

## 12. Phases

1. **Foundation.** Project setup, config, pool, migrations, errors, logs, health route, local PostgreSQL (Docker Compose), CI-ready scripts: `dev`, `build`, `lint`, `typecheck`, `test`, `migrate`.
2. **Accounts.** Password login, signup, invites, email links, sessions, `/me`, rate limits. Use fake providers in tests.
3. **Ledger.** All of sections 8 to 10.
4. **API document.** `docs/API.md` with every endpoint, example requests and answers, all error codes, and the sync and offline rules. The user copies this file into the Flutter project, so it must be complete without this spec.
5. **Deploy. Ask the user first.** List what the user must create: Vercel project, database, private Blob store, environment variables, email provider account and its domain. Deploy to Preview, run migrations on the preview database, test there, then ask again before production. Migrations are a separate command. Never run them in the build.
6. **Import.** Only if the user wants section 11.

## 13. Required tests

Run against a real PostgreSQL, not mocks. Use a database whose name ends in `_test`, and refuse to run on any other.

- Login: wrong password, unknown user, every limit, parallel wrong tries.
- `EMAIL_PROVIDER=log` is refused in preview and production.
- Signup: retry after a lost answer, a username that exists, an email that another account confirmed.
- Email links: wrong, expired, used twice, one kind used as another. No reset link to an unconfirmed email.
- A password reset ends all sessions.
- Invites: wrong token, expired, declined, replaced, two people joining at the same time.
- Refresh: rotation, retry within 60 seconds, reuse after 60 seconds revokes the family.
- **Isolation:** for every protected route, a user of household B cannot read, change or delete anything of household A, also with the same item id.
- A personal bank or card is never visible to the partner: lists, sync, expenses, defaults.
- PUT retry, PUT after delete, DELETE twice.
- Two parallel deletes cannot remove the last category.
- Sync: first load, changes, deletions, more than 1000 rows with the same `rev`, writes that happen between pages are not lost.
- Reset, account deletion with and without a partner, cleanup twice.
- Photos: too large, wrong type, false content type, another household.
- Logs contain no password, token, email, phone or `Authorization` header. The only exception is the local `log` provider.

## 14. Done means

- Every endpoint and rule in this file exists and is tested.
- Lint, typecheck and tests pass, and the app runs on a Vercel preview.
- `README.md` explains local setup, environment variables, migrations and deployment.
- `docs/API.md` matches the code.
- The final report lists anything skipped, unverified or different from this spec.
