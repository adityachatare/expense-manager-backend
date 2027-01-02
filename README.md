# GharKhata API

Backend for GharKhata, a shared household expense ledger. Node.js, Express and PostgreSQL, hosted on Vercel.

The endpoints, errors, sync and offline rules are in [docs/API.md](docs/API.md). Copy that file to the Flutter project.

## Local setup

You need Node.js 26 and Docker.

1. Install packages: `npm ci`
2. Start PostgreSQL: `npm run db:up`. It listens on `127.0.0.1:54329` and creates `gharkhata_dev` and `gharkhata_test`.
3. Copy `.env.example` to `.env` and fill it in, see below.
4. Create the tables: `npm run migrate`
5. Start the API: `npm run dev`, then open `http://localhost:3000/health`

## Environment variables

The app refuses to start if a value is missing or weak.

| Name                               | Local value                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                     | `postgres://gharkhata:gharkhata@127.0.0.1:54329/gharkhata_dev`                                             |
| `DATABASE_URL_UNPOOLED`            | The same. Used by migrations only                                                                          |
| `JWT_SECRET`                       | Random, 32 bytes as hex or base64                                                                          |
| `PUBLIC_URL`                       | `http://localhost:3000`. Used in email links                                                               |
| `EMAIL_PROVIDER`                   | `log`: emails and their links appear in the log, nothing is sent. Refused on Vercel production and preview |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Empty. Needed with `EMAIL_PROVIDER=gmail`                                                                  |
| `RESEND_API_KEY`, `EMAIL_FROM`     | Empty. Needed with `EMAIL_PROVIDER=resend`                                                                 |
| `EMAIL_DAILY_LIMIT`                | Optional, default 200                                                                                      |
| `BLOB_STORE_ID`                    | Empty: photos stay in memory and are gone after a restart. Set by Vercel when a Blob store is connected    |
| `BLOB_READ_WRITE_TOKEN`            | Empty. Older way to connect a Blob store, works instead of `BLOB_STORE_ID`                                 |
| `CRON_SECRET`                      | Random, at least 16 characters                                                                             |

Make a random value:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Commands

| Command                                               | What it does                                      |
| ----------------------------------------------------- | ------------------------------------------------- |
| `npm run dev`                                         | Starts the API and restarts it on changes         |
| `npm run build`                                       | Compiles to `dist/`                               |
| `npm run lint`, `npm run typecheck`, `npm run format` | Code checks                                       |
| `npm test`                                            | Runs all tests. **Wipes the test database first** |
| `npm run migrate`                                     | Applies pending migrations                        |

Tests use `TEST_DATABASE_URL`, or the local `gharkhata_test` database. They refuse any database whose name does not end in `_test`.

## Daily cleanup

Vercel calls `GET /v1/cron/cleanup` once a day with `Authorization: Bearer {CRON_SECRET}`, see `vercel.json`. It removes expired tokens, old rate limits and photos that nobody uses. Running it twice is harmless.

## Migrations

Migrations are plain SQL files in `migrations/`, applied in name order. Never change a file that was already applied, add a new one.

`npm run migrate` works on a local database only. For a remote one, add the flag: `npm run migrate -- --remote`. Migrations never run during the build.

## Deployment

The API runs on Vercel in Singapore (`sin1`), next to the database.

Create these once:

1. **Vercel project** for this folder. The build settings are found automatically.
2. **Two PostgreSQL databases** in Neon, region `aws-ap-southeast-1` (Singapore): one for production and one for preview. Do not use Neon's automatic preview branches: they are copies of the main branch, so previews would get real user data.
3. **Two private Blob stores**, one for production and one for preview. Choose access **Private** when you create them. Connecting a store sets `BLOB_STORE_ID`.
4. **Gmail account** that sends the emails. Turn on 2-Step Verification, then create an app password at https://myaccount.google.com/apppasswords. It stops working when the password of the Google account changes. The account shows its own address as sender, and replies still arrive in its inbox.

Set these variables in Vercel, with different values for Production and Preview:

| Name                        | Value                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `DATABASE_URL`              | Pooled connection of that database                                                   |
| `JWT_SECRET`, `CRON_SECRET` | New random values, see above                                                         |
| `PUBLIC_URL`                | The HTTPS address of that deployment                                                 |
| `EMAIL_PROVIDER`            | `gmail`                                                                              |
| `GMAIL_USER`                | The Gmail address                                                                    |
| `GMAIL_APP_PASSWORD`        | The app password, 16 letters. Never the normal password                              |
| `EMAIL_DAILY_LIMIT`         | 200. Gmail allows 500 emails per day, together with the emails that you send by hand |

**Changing to Resend later:** Gmail is made for people, not for apps. Google can block logins from a server, and the emails land in spam more often. With an own domain, verify it at Resend, create an API key with sending access only, keep click tracking off (it replaces the secret links), and set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `EMAIL_FROM`. The free plan allows 100 emails per day.

Vercel protects preview deployments with its own login. For tests from the app or a script, turn on "Protection Bypass for Automation" and send its secret in the `x-vercel-protection-bypass` header.

## Branches and CI/CD

| Branch | Use         | Vercel                              | Database   |
| ------ | ----------- | ----------------------------------- | ---------- |
| `dev`  | Development | Preview deployment on every push    | preview    |
| `main` | Production  | Production deployment on every push | production |

- Work on `dev`, or on a feature branch that is merged into `dev`. Release with a pull request from `dev` to `main`. Never push to `main` directly.
- `.github/workflows/ci.yml` runs format, lint, typecheck, build and all tests for every push and pull request.
- Vercel deploys through its GitHub connection. GitHub Actions only checks the code and does not deploy.

**Migrations** never run by themselves. `.github/workflows/migrate.yml` runs them by hand. It needs two GitHub environments, `database-preview` and `database-production`, each with the secret `DATABASE_URL_UNPOOLED` (the direct URL of that database).

When a change has a new migration:

1. Write it so that the running version still works with it. For example, add a column first and remove the old one in a later release.
2. Migrate the preview database **before** the new code is pushed to `dev`, because the push deploys it at once. Push the migration file alone first, then in GitHub open Actions > Migrate database > Run workflow, choose branch `dev` and `database-preview`.
3. Push the code to `dev` and test the preview.
4. Run the workflow again with branch `dev` and `database-production`, then merge the pull request into `main`.

The same applies to your local database: `npm run dev` restarts on every change, so run `npm run migrate` before you write code that needs the new tables.
