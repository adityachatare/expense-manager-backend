# GharKhata API

Everything the GharKhata Flutter app needs to talk to the backend. GharKhata is a shared expense ledger for a household of one or two people.

Contents: [Basics](#1-basics), [Errors](#2-errors), [Sessions](#3-sessions), [Accounts](#4-accounts), [Email links](#5-email-links), [Profile](#6-profile), [Household](#7-household), [Ledger items](#8-ledger-items), [Photos](#9-photos), [Sync](#10-sync), [Offline rules](#11-offline-rules), [Limits](#12-limits), [App checklist](#13-app-checklist)

## 1. Basics

- All paths start with `/v1`. The base URL depends on the environment. Locally it is `http://localhost:3000`.
- Bodies are JSON in camelCase, sent with `Content-Type: application/json`. Only photos are sent as raw bytes. A JSON body can have at most 100 KB.
- **Unknown fields are refused** with `VALIDATION_ERROR`, in bodies and in query strings.
- Endpoints marked **Login** need the header `Authorization: Bearer {accessToken}`.
- The server finds the user and household from the token. Never send a user id or household id.
- `204` answers have no body.
- Every answer has an `X-Request-Id` header. Show or log it with errors, it finds the request in the server log.
- Tokens in the examples are shortened.

| Kind                                                 | Format                                                                                                            |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Time                                                 | ISO 8601. Answers are always UTC, like `2027-01-02T09:30:00.000Z`. Requests may use another offset, like `+05:30` |
| Money                                                | JSON number with at most 2 decimals, 0.01 to 99,999,999                                                           |
| User, household and invite ids                       | UUIDs made by the server                                                                                          |
| Ids of expenses, categories, banks, cards and photos | Made by the app: 1 to 64 characters of `A-Z a-z 0-9 _ -`. Use a random UUID                                       |
| Text                                                 | Spaces at both ends are removed. Single line, except `note`                                                       |

In requests, a field marked `?` can be left out. In answers, every field is always there, and is `null` if empty.

`GET /health` answers `{ "ok": true }` without a login and without using the database.

## 2. Errors

Every error from the API has this shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "title: Too small: expected string to have >=1 characters; amount: must have at most 2 decimals",
    "requestId": "aeb27cc7-b77f-4de3-bb51-eb6df01b2998"
  }
}
```

Decide by `code`, never by `message`. The message is English text for developers and can change. For `VALIDATION_ERROR` it names the fields.

| Status | Code                    | Meaning                                                               | What the app does                                |
| ------ | ----------------------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| 400    | `VALIDATION_ERROR`      | The request is wrong                                                  | Show the problem. Do not send it again unchanged |
| 400    | `INVALID_LINK`          | The reset or confirmation link is wrong, used or expired              | Offer to send a new link                         |
| 401    | `UNAUTHENTICATED`       | No token, a wrong token, or the session has ended                     | Refresh once. If that fails, go to login         |
| 401    | `TOKEN_EXPIRED`         | The access token is older than 15 minutes                             | Refresh, then repeat the request                 |
| 401    | `INVALID_REFRESH_TOKEN` | The session has ended                                                 | Go to login                                      |
| 401    | `INVALID_CREDENTIALS`   | Wrong username or password                                            | Show it at the form. Do not refresh              |
| 404    | `NOT_FOUND`             | It does not exist in this household, or the user may not see it       | See [Offline rules](#11-offline-rules)           |
| 409    | `USERNAME_TAKEN`        | The username exists                                                   | Ask for another one                              |
| 409    | `ACCOUNT_EXISTS`        | Another account has confirmed this email                              | Offer login or "Forgot password"                 |
| 409    | `HOUSEHOLD_FULL`        | The household has two members                                         | Show it                                          |
| 409    | `INVITE_UNAVAILABLE`    | The invite is wrong, used, declined, replaced or expired              | Ask the partner for a new invite                 |
| 409    | `LAST_CATEGORY`         | The last category cannot be deleted                                   | Show it, and bring the category back in the app  |
| 410    | `DELETED`               | An item with this id was deleted before                               | Remove the local copy                            |
| 413    | `PHOTO_TOO_LARGE`       | The photo has more than 4 MB                                          | Make it smaller                                  |
| 415    | `UNSUPPORTED_PHOTO`     | Not a JPEG, PNG or WebP, or the content does not match `Content-Type` | Convert it                                       |
| 429    | `RATE_LIMITED`          | Too many tries                                                        | Wait for the seconds in the `Retry-After` header |
| 500    | `INTERNAL_ERROR`        | A problem on the server                                               | Try again later                                  |
| 503    | `EMAIL_UNAVAILABLE`     | The email could not be sent                                           | Offer to try again                               |

An answer can also come from the hosting platform and not from the API, for example a 502 or 504 with an HTML body. If the body is not JSON in the shape above, treat it like `INTERNAL_ERROR`.

## 3. Sessions

Login gives two tokens:

- `accessToken` is sent with every request. It works for 15 minutes (`expiresInSeconds`).
- `refreshToken` is only used to get new tokens. It works for 60 days and **is replaced on every use**. Keep it in secure storage (Keychain, Keystore).

Rules for the app:

1. Run only one refresh at a time. Other requests wait for it.
2. Save the new refresh token before using the new access token.
3. If the answer to a refresh is lost, send the same token again within 60 seconds. That is safe. A used token that comes back later looks stolen, and ends the session.
4. If a refresh fails with `INVALID_REFRESH_TOKEN`, go to login. If it fails because there is no network, keep the tokens and try later.

A session ends at once, also for its access token, after: logout, a password reset, a password change on another device, or deleting the account.

### POST /v1/auth/refresh

Request:

```json
{
  "refreshToken": "MUC_BN..."
}
```

Answer `200`:

```json
{
  "accessToken": "eyJhbGciOi...",
  "refreshToken": "ViRLlC...",
  "expiresInSeconds": 900
}
```

### POST /v1/auth/logout

Body `{ "refreshToken": "..." }`. Answers `204`, also if the session has already ended. Send waiting offline changes first. Then delete the tokens, the local data and the sync cursor, because the next user must not see them.

## 4. Accounts

Login is by username and password. There is no phone or Google login.

| Field      | Rules                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `username` | 3 to 30 characters of `a-z 0-9 . _`, starts with a letter or digit. Upper case becomes lower case. Cannot be changed later          |
| `password` | 8 to 128 characters, not a common password, not the username                                                                        |
| `name`     | 1 to 60 characters                                                                                                                  |
| `email`    | Needed to reset the password. Saved in lower case                                                                                   |
| `currency` | `₹`, `$`, `€` or `£`. Cannot be changed later                                                                                       |
| `phone?`   | `+91` and 10 digits that start with 6 to 9. Spaces and dashes are allowed. Only a profile field                                     |
| `gender?`  | `Male`, `Female` or `Other`                                                                                                         |
| `address?` | `{ street, city, state, pincode, country }`, all needed. `pincode` has 6 digits. `street` up to 200 characters, the others up to 60 |
| `partner?` | `{ name?, email }`. An empty name becomes `Partner`                                                                                 |

Signup, join and login answer with a **session**: the tokens and `me`, the same object that [GET /v1/me](#get-v1me) returns.

### POST /v1/auth/signup

Creates the user, a household named `{name}'s Home` and the 9 default categories. Sends an email to confirm the address. With `partner` it also emails an invite.

Request:

```json
{
  "username": "asha",
  "password": "mango-Tree-42",
  "name": "Asha",
  "email": "asha@example.com",
  "currency": "₹",
  "phone": "+919876543210",
  "gender": "Female",
  "address": {
    "street": "1 MG Road",
    "city": "Pune",
    "state": "Maharashtra",
    "pincode": "411001",
    "country": "India"
  },
  "partner": {
    "name": "Ravi",
    "email": "ravi@example.com"
  }
}
```

Answer `201`:

```json
{
  "accessToken": "eyJhbGciOi...",
  "refreshToken": "GbkikV...",
  "expiresInSeconds": 900,
  "me": {
    "user": {
      "id": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
      "username": "asha",
      "name": "Asha",
      "email": "asha@example.com",
      "emailVerified": false,
      "phone": "+919876543210",
      "gender": "Female",
      "address": {
        "city": "Pune",
        "state": "Maharashtra",
        "street": "1 MG Road",
        "country": "India",
        "pincode": "411001"
      },
      "photoId": null
    },
    "household": {
      "id": "db0052fc-91e8-4160-9f01-e1f850701a8f",
      "name": "Asha's Home",
      "currency": "₹",
      "monthlyBudget": 50000
    },
    "members": [
      {
        "id": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
        "name": "Asha",
        "role": "admin",
        "photoId": null
      }
    ],
    "pendingInvite": {
      "id": "9bbf158f-73e1-4a44-9a18-3b73eb8542eb",
      "name": "Ravi",
      "email": "ravi@example.com",
      "expiresAt": "2027-01-31T20:51:01.895Z"
    },
    "paymentDefaults": {
      "bankId": null,
      "creditCardId": null,
      "debitCardId": null
    }
  }
}
```

- Answers `201`. If the answer is lost, send the same signup again: with the same username and password it answers `200` and logs in.
- Errors: `USERNAME_TAKEN`, `ACCOUNT_EXISTS`, `VALIDATION_ERROR`, `RATE_LIMITED`.
- A failed email does not stop the signup. The user can send both emails again later.

### POST /v1/auth/login

Body `{ "username": "asha", "password": "..." }`. Answers `200` with a session. An email does not work as username. A wrong username and a wrong password give the same `INVALID_CREDENTIALS` error.

### POST /v1/auth/invite/lookup

Shows who sent an invite. Changes nothing. Needs no login.

Request:

```json
{
  "token": "AWOskI..."
}
```

Answer `200`:

```json
{
  "householdName": "Asha's Home",
  "invitedBy": "Asha",
  "name": "Ravi",
  "email": "ravi@example.com"
}
```

Error: `INVITE_UNAVAILABLE`.

### POST /v1/auth/join

Creates the partner's account in the existing household. The email comes from the invite and counts as confirmed.

Request:

```json
{
  "token": "AWOskI...",
  "username": "ravi",
  "password": "mango-Tree-42"
}
```

Answer `201`:

```json
{
  "accessToken": "eyJhbGciOi...",
  "refreshToken": "ILRW7c...",
  "expiresInSeconds": 900,
  "me": {
    "user": {
      "id": "c920d121-98bb-4580-9e04-8b81dfd84b8d",
      "username": "ravi",
      "name": "Ravi",
      "email": "ravi@example.com",
      "emailVerified": true,
      "phone": null,
      "gender": null,
      "address": null,
      "photoId": null
    },
    "household": {
      "id": "db0052fc-91e8-4160-9f01-e1f850701a8f",
      "name": "Asha's Home",
      "currency": "₹",
      "monthlyBudget": 50000
    },
    "members": [
      {
        "id": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
        "name": "Asha",
        "role": "admin",
        "photoId": null
      },
      {
        "id": "c920d121-98bb-4580-9e04-8b81dfd84b8d",
        "name": "Ravi",
        "role": "spouse",
        "photoId": null
      }
    ],
    "pendingInvite": null,
    "paymentDefaults": {
      "bankId": null,
      "creditCardId": null,
      "debitCardId": null
    }
  }
}
```

- Optional fields: `name` (default: the name in the invite), `phone`, `gender`, `address`.
- Answers `201`, or `200` if the same join is sent again after a lost answer.
- Errors: `INVITE_UNAVAILABLE`, `HOUSEHOLD_FULL`, `USERNAME_TAKEN`, `ACCOUNT_EXISTS`.
- Someone who already has an account cannot join with it. They must delete that account first.

### POST /v1/auth/invite/decline

Body `{ "token": "..." }`. Answers `204`. The link does not work any more after that.

### POST /v1/auth/password/forgot

Body `{ "login": "asha" }`, a username or an email. **Always** answers `202` with `{ "ok": true }`, also if the account does not exist. A link is sent only to a confirmed email. Good text for the app: "If this account has a confirmed email, we have sent a link."

### POST /v1/auth/password/reset

Body `{ "token": "...", "password": "the new password" }`. Answers `204`. All sessions of the user end, so go to login. Errors: `INVALID_LINK`, or `VALIDATION_ERROR` for a weak password. After a weak password the link still works.

### POST /v1/auth/email/verify

Body `{ "token": "..." }`. Answers `204`. Needs no login. Errors: `INVALID_LINK`, `ACCOUNT_EXISTS`.

## 5. Email links

| Email           | Opens the app with             | Works for        | The app then                                                             |
| --------------- | ------------------------------ | ---------------- | ------------------------------------------------------------------------ |
| Invite          | `gharkhata://invite?token=...` | 30 days, once    | Calls `invite/lookup`, shows the household, then offers join and decline |
| Forgot password | `gharkhata://reset?token=...`  | 30 minutes, once | Asks for a new password, calls `password/reset`                          |
| Confirm email   | `gharkhata://verify?token=...` | 24 hours         | Calls `email/verify`, then reloads `/v1/me`                              |

- The link in the email goes to a small web page with an "Open app" button. The button opens the address in the table. The app must register the scheme `gharkhata` on Android and iOS.
- Handle the link when the app is closed and when it is already open.
- The link works only on a phone where the app is installed.
- If someone is logged in when an invite opens, explain that an invite needs a new account.
- Never write a token to a log.

## 6. Profile

### GET /v1/me

**Login.**

Answer `200`:

```json
{
  "user": {
    "id": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
    "username": "asha",
    "name": "Asha",
    "email": "asha@example.com",
    "emailVerified": true,
    "phone": "+919876543210",
    "gender": "Female",
    "address": {
      "city": "Pune",
      "state": "Maharashtra",
      "street": "1 MG Road",
      "country": "India",
      "pincode": "411001"
    },
    "photoId": null
  },
  "household": {
    "id": "db0052fc-91e8-4160-9f01-e1f850701a8f",
    "name": "Asha's Home",
    "currency": "₹",
    "monthlyBudget": 50000
  },
  "members": [
    {
      "id": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
      "name": "Asha",
      "role": "admin",
      "photoId": null
    },
    {
      "id": "c920d121-98bb-4580-9e04-8b81dfd84b8d",
      "name": "Ravi",
      "role": "spouse",
      "photoId": null
    }
  ],
  "pendingInvite": null,
  "paymentDefaults": {
    "bankId": null,
    "creditCardId": null,
    "debitCardId": null
  }
}
```

- `emailVerified: false`: show a reminder with a button that calls `/v1/me/email/resend`. Without a confirmed email, a forgotten password cannot be reset.
- `pendingInvite` is `null`, or `{ id, name, email, expiresAt }`. An expired invite is not shown.
- `members` has one or two entries, the `admin` first. Both roles have the same rights.

### PATCH /v1/me

**Login.** Send only the fields that change: `name`, `phone`, `gender`, `address`, `photoId`. `null` clears a field, except `name`. `photoId` must be an own photo of kind `profile`, otherwise `NOT_FOUND`. Answers `200` with the same object as `GET /v1/me`.

```json
{ "name": "Asha K", "gender": null }
```

### PUT /v1/me/password

**Login.** Ends all other sessions. Save the new tokens from the answer.

Request:

```json
{
  "currentPassword": "mango-Tree-42",
  "newPassword": "river-Stone-77"
}
```

Answer `200`:

```json
{
  "accessToken": "eyJhbGciOi...",
  "refreshToken": "oA_WX1...",
  "expiresInSeconds": 900
}
```

Error: `INVALID_CREDENTIALS` if `currentPassword` is wrong.

### PUT /v1/me/email

**Login.** Body `{ "email": "new@example.com", "password": "..." }`. Answers `204`. The new address is unconfirmed until its link is used, and older links stop working. Errors: `INVALID_CREDENTIALS`, `ACCOUNT_EXISTS`.

### POST /v1/me/email/resend

**Login.** No body. Sends a new confirmation link. Answers `204`, also if the email is already confirmed. Errors: `RATE_LIMITED`, `EMAIL_UNAVAILABLE`.

### PUT /v1/me/payment-defaults

**Login.** The accounts that the app selects first. They belong to this user only. Send all three fields, each can be `null`.

Request:

```json
{
  "bankId": "bank_hdfc",
  "creditCardId": "card_amex",
  "debitCardId": null
}
```

Answer `200`:

```json
{
  "bankId": "bank_hdfc",
  "creditCardId": "card_amex",
  "debitCardId": null
}
```

- `creditCardId` must be a `Credit` card and `debitCardId` a `Debit` card, otherwise `VALIDATION_ERROR`.
- A deleted or unknown account gives `NOT_FOUND`.
- When someone deletes an account, it disappears from the defaults of both members. Sync does not report this. When the app sees a deleted bank or card, it clears that id from its local defaults.

### DELETE /v1/me

**Login.** No body. Answers `204`. Cannot be undone, so ask the user first.

- With a partner: shared expenses stay, and the partner becomes `admin`. The personal accounts of the deleted user disappear, and `paidBy` of their expenses becomes `null`.
- Without a partner: the household and all its data are deleted.

## 7. Household

### PUT /v1/household/budget

**Login.** Both members can change it.

Request:

```json
{
  "monthlyBudget": 60000
}
```

Answer `200`:

```json
{
  "id": "db0052fc-91e8-4160-9f01-e1f850701a8f",
  "name": "Asha's Home",
  "currency": "₹",
  "monthlyBudget": 60000
}
```

### POST /v1/household/invite

**Login.** Emails an invite to the partner. Replaces the open invite, so the older link stops working. Answers with the new `pendingInvite`.

Request:

```json
{
  "name": "Ravi",
  "email": "ravi@example.com"
}
```

Answer `201`:

```json
{
  "id": "f5fb17e7-6355-403b-b0c8-21fedbc8bee7",
  "name": "Ravi",
  "email": "ravi@example.com",
  "expiresAt": "2027-01-31T20:51:03.391Z"
}
```

Errors: `HOUSEHOLD_FULL`, `RATE_LIMITED`, `VALIDATION_ERROR` for the own email. With `EMAIL_UNAVAILABLE` the invite is saved but not sent: call it again.

### POST /v1/household/reset

**Login.** Body `{ "confirm": "RESET" }`. Answers `204`. For both members it deletes all expenses, banks, cards, vehicles and own categories, clears the payment defaults, brings back the default categories and sets the budget to 50000. Ask the user first. Run a sync afterwards.

## 8. Ledger items

Expenses, categories, banks, cards and vehicles all work the same way. All need a **login**.

| Call                                | Answer                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `PUT /v1/{kind}/{id}` with a new id | `201` with the created item                                                 |
| `PUT` with an id that exists        | `200` with the **stored** item. The new body is ignored, so a retry is safe |
| `PUT` with an id that was deleted   | `410 DELETED`                                                               |
| `DELETE /v1/{kind}/{id}`            | `204`, also if the item is already deleted or unknown                       |

Items cannot be edited. To correct one, delete it and create a new one with a new id.

To read items, use [sync](#10-sync). There are no list endpoints.

### PUT, DELETE /v1/expenses/{id}

Request:

```json
{
  "title": "Vegetables",
  "amount": 420.5,
  "type": "expense",
  "categoryId": "cat_groceries",
  "date": "2027-01-02T09:30:00.000Z",
  "paymentMethod": "UPI",
  "upiApp": "GPay",
  "bankId": "bank_hdfc",
  "note": "Weekly market",
  "photoId": "photo_1"
}
```

Answer `201`:

```json
{
  "id": "exp_1",
  "title": "Vegetables",
  "amount": 420.5,
  "type": "expense",
  "categoryId": "cat_groceries",
  "categoryName": "Groceries",
  "categoryIcon": "ShoppingCart",
  "categoryColor": "#4CAF50",
  "date": "2027-01-02T09:30:00.000Z",
  "paymentMethod": "UPI",
  "upiApp": "GPay",
  "bankId": "bank_hdfc",
  "bankName": "HDFC",
  "cardId": null,
  "cardName": null,
  "note": "Weekly market",
  "photoId": "photo_1",
  "bill": null,
  "fuel": null,
  "paidBy": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
  "createdAt": "2027-01-01T20:51:03.139Z",
  "updatedAt": "2027-01-01T20:51:03.139Z"
}
```

| Field           | Rules                                                       |
| --------------- | ----------------------------------------------------------- |
| `title`         | 1 to 120 characters                                         |
| `amount`        | Money, always positive                                      |
| `type`          | `expense` or `income`                                       |
| `categoryId`    | A category of the household. It may be deleted already      |
| `date`          | Year 1900 to 2099                                           |
| `paymentMethod` | `UPI`, `Cash`, `Card` or `NetBanking`                       |
| `upiApp?`       | `GPay`, `PhonePe`, `Paytm` or `BHIM`. Only for `UPI`        |
| `bankId?`       | Only for `UPI` and `NetBanking`                             |
| `cardId?`       | Only for `Card`                                             |
| `note?`         | Up to 500 characters, can have several lines                |
| `photoId?`      | A photo of kind `bill` that is uploaded already             |
| `bill?`         | The items of a market bill, see [Market bill](#market-bill) |
| `fuel?`         | The details of a fuel fill, see [Fuel](#fuel)               |

- The server sets `paidBy` to the caller and copies the names, icon and color. The copies stay when the category or account is deleted.
- Both members can delete any expense.
- An unknown category, bank, card, photo or vehicle gives `NOT_FOUND`.
- `bill` and `fuel` are only for `type` `expense`, and never together. Otherwise `VALIDATION_ERROR`.
- Every answer has both keys, `null` if not used. Inside them, optional fields that were not sent are `null` too.
- If the partner paid from a personal account, `bankId`, `bankName`, `cardId` and `cardName` are `null`.
- `paidBy` is `null` if that user deleted their account.

#### Market bill

An expense with a `bill`. The shop name is the `title`. The app picks the category, for example `cat_groceries`.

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

In the answer, the last item is `{ "name": "Vegetables", "amount": 1520, "quantity": null, "unit": null, "rate": null }`. The order of the items stays, the order of the keys can change.

| Field               | Rules                                                     |
| ------------------- | --------------------------------------------------------- |
| `items`             | 1 to 100 items                                            |
| `items[].name`      | 1 to 80 characters, one line                              |
| `items[].amount`    | Money                                                     |
| `items[].quantity?` | 0.001 to 99,999, at most 3 decimals                       |
| `items[].unit?`     | `piece`, `kg` or `litre`                                  |
| `items[].rate?`     | Money, the price of one unit                              |
| `discount?`         | Money. Leave it out or send `null` for no discount, not 0 |

These give `VALIDATION_ERROR`:

- An item has only some of `quantity`, `unit` and `rate`. Send all three or none.
- `items[].amount` differs from `quantity` x `rate` by more than 0.01.
- `amount` is not exactly the sum of the items minus the discount. Add in whole paise, because with decimals `0.1 + 0.2` is not `0.3`.

#### Fuel

An expense with a `fuel`. The app picks the category, for example `cat_transport`.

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

In the answer, `fuel` also has `vehicleName`, here `"Swift"`. The server copies it from the vehicle, and it stays when the vehicle is deleted. Do not send it, it is refused.

| Field         | Rules                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `vehicleId`   | A vehicle of the household. It may be deleted already                                            |
| `fuelType`    | `petrol`, `diesel` or `cng`. May differ from the vehicle, because many CNG cars also take petrol |
| `quantity`    | 0.001 to 99,999, at most 3 decimals. **Litres for petrol and diesel, kilograms for CNG**         |
| `rate`        | Money, per litre or per kilogram                                                                 |
| `odometerKm?` | Whole number, 0 to 9,999,999                                                                     |
| `fullTank`    | `true` or `false`                                                                                |

- `amount` must be close to `quantity` x `rate`. It is refused only if it is off by more than 1.00 **and** by more than 1% of `amount`.
- The server does not compare `odometerKm` with other entries, because offline entries arrive late. The app warns the user if a reading looks wrong.
- The server does not calculate mileage. The app does it from its local data.

### PUT, DELETE /v1/categories/{id}

Request:

```json
{
  "name": "Pets",
  "icon": "Dog",
  "color": "#795548"
}
```

Answer `201`:

```json
{
  "id": "cat_pets",
  "name": "Pets",
  "icon": "Dog",
  "color": "#795548",
  "position": 9
}
```

- `name` 1 to 60 characters, `icon` 1 to 40 characters (the name of an icon in the app), `color` like `#795548`.
- The server sets `position`. New categories go to the end.
- Deleting the last category gives `LAST_CATEGORY`.

Default categories:

| id                  | name          | icon         | color     |
| ------------------- | ------------- | ------------ | --------- |
| `cat_groceries`     | Groceries     | ShoppingCart | `#4CAF50` |
| `cat_utilities`     | Utilities     | Zap          | `#FF9800` |
| `cat_rent`          | Rent/Mortgage | Home         | `#2196F3` |
| `cat_dining`        | Dining Out    | Utensils     | `#E91E63` |
| `cat_transport`     | Transport     | Car          | `#9C27B0` |
| `cat_health`        | Health        | HeartPulse   | `#F44336` |
| `cat_shopping`      | Shopping      | ShoppingBag  | `#00BCD4` |
| `cat_entertainment` | Entertainment | Film         | `#673AB7` |
| `cat_salary`        | Salary        | Banknote     | `#4CAF50` |

### PUT, DELETE /v1/banks/{id}

Request:

```json
{
  "name": "HDFC",
  "ownership": "joint"
}
```

Answer `201`:

```json
{
  "id": "bank_hdfc",
  "name": "HDFC",
  "ownership": "joint"
}
```

`name` 1 to 60 characters, `ownership` is `joint` or `personal`.

### PUT, DELETE /v1/cards/{id}

Request:

```json
{
  "name": "Amex",
  "cardType": "Credit",
  "ownership": "personal"
}
```

Answer `201`:

```json
{
  "id": "card_amex",
  "name": "Amex",
  "cardType": "Credit",
  "ownership": "personal"
}
```

Like a bank, with `cardType` `Credit` or `Debit`.

### PUT, DELETE /v1/vehicles/{id}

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

| Field          | Rules                                                   |
| -------------- | ------------------------------------------------------- |
| `name`         | 1 to 60 characters, one line                            |
| `vehicleType`  | `car`, `twoWheeler` or `other`                          |
| `fuelType`     | `petrol`, `diesel` or `cng`                             |
| `numberPlate?` | 1 to 15 characters, one line. The format is not checked |

Both members see, use and delete all vehicles. Deleting a vehicle keeps its fuel entries.

**Personal accounts** are visible only to the user who created them. The partner never receives them and cannot use or delete them.

## 9. Photos

### PUT /v1/photos/{id}?kind=bill

**Login.** `kind` is `bill` or `profile`. The body is the raw image, not JSON and not multipart. `Content-Type` is `image/jpeg`, `image/png` or `image/webp` and must match the file. At most 4 MB (4,194,304 bytes), so make photos smaller before the upload.

```json
{ "id": "photo_1", "kind": "bill", "contentType": "image/jpeg", "bytes": 183204 }
```

Answers `201`, or `200` if the id exists. Then the first file stays, so use a new id for a new photo.

**Order:** upload the photo first. Then send the expense, or `PATCH /v1/me`, with its `photoId`. A photo that nothing uses is deleted after 24 hours.

### GET /v1/photos/{id}

**Login.** Answers with the image bytes. Both members can load all photos of the household. Send the `Authorization` header with the image request. The photo of an id never changes, so the app can keep it in its private storage. Delete these files at logout.

## 10. Sync

### GET /v1/sync?cursor={cursor}

**Login.** The app keeps a local copy of all items and asks for changes. Without a cursor the answer has every item that is not deleted. With a cursor it has everything that changed since then, including deletions.

An answer with one new expense and one deleted category:

```json
{
  "household": {
    "id": "db0052fc-91e8-4160-9f01-e1f850701a8f",
    "name": "Asha's Home",
    "currency": "₹",
    "monthlyBudget": 60000
  },
  "members": [
    {
      "id": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
      "name": "Asha K",
      "role": "admin",
      "photoId": null
    },
    {
      "id": "c920d121-98bb-4580-9e04-8b81dfd84b8d",
      "name": "Ravi",
      "role": "spouse",
      "photoId": null
    }
  ],
  "changes": [
    {
      "entity": "expense",
      "id": "exp_1",
      "deleted": false,
      "data": {
        "id": "exp_1",
        "title": "Vegetables",
        "amount": 420.5,
        "type": "expense",
        "categoryId": "cat_groceries",
        "categoryName": "Groceries",
        "categoryIcon": "ShoppingCart",
        "categoryColor": "#4CAF50",
        "date": "2027-01-02T09:30:00.000Z",
        "paymentMethod": "UPI",
        "upiApp": "GPay",
        "bankId": "bank_hdfc",
        "bankName": "HDFC",
        "cardId": null,
        "cardName": null,
        "note": "Weekly market",
        "photoId": "photo_1",
        "bill": null,
        "fuel": null,
        "paidBy": "e20929dc-45d3-4202-8f0c-d298d7a20fcf",
        "createdAt": "2027-01-01T20:51:03.139Z",
        "updatedAt": "2027-01-01T20:51:03.139Z"
      }
    },
    {
      "entity": "category",
      "id": "cat_pets",
      "deleted": true
    }
  ],
  "cursor": "WyJlMjA5Mjlk...",
  "hasMore": false
}
```

- `entity` is `expense`, `category`, `bank`, `card` or `vehicle`. Skip a kind that the app does not know. `data` is the same object that `PUT` returns. Deleted items have no `data`.
- `household` and `members` are always complete. Replace the local ones.
- There are at most 1000 changes in one answer, and fewer if they are big, like bills with many items. So decide only by `hasMore`, never by the number of changes. If `hasMore` is `true`, ask again at once with the new cursor.
- If nothing changed, `changes` is empty and the cursor stays the same.
- The cursor is opaque text. Do not read or change it. It belongs to one user, so delete it at logout.

### How the app uses it

1. Save the changes and the new cursor in **one** local database transaction.
2. For each change: if `deleted`, remove the item. Otherwise insert or replace it. Removing an item that the app does not have is fine.
3. If the answer is `400 VALIDATION_ERROR`, the cursor is not valid. Sync again without a cursor, and replace all local items when the last page has arrived. Keep the queue of unsent changes.
4. Run only one sync at a time.
5. **After an app update that knows more kinds or fields than before, sync once without a cursor** and replace the local items, as in rule 3. The older version skipped them, and the old cursor does not bring them again. This is needed for the version that adds vehicles, `bill` and `fuel`.

**When to sync:** at app start, on return to the foreground, after own writes, on pull to refresh, and every 15 seconds while the app is open. So a change reaches the partner in about 15 seconds. There are no push messages or WebSockets.

Sync does not include payment defaults, `pendingInvite` or `emailVerified`. Load `/v1/me` at app start, and when `members` changes.

## 11. Offline rules

The app saves every change locally first, and puts it in a queue.

1. Make the id when the user saves, and keep it for every retry.
2. Send the queue in order, one request at a time. So a category, account, vehicle or photo arrives before the expense that uses it.
3. If an item was created and deleted offline before its `PUT` was ever tried, drop both. If the `PUT` was tried, send both, because it may have arrived.
4. Send the queue first, then sync.
5. While a change is still in the queue, show the local version, also if a sync brings something else for that id.

What to do with each answer:

| Answer                                          | Action                                                                                                                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`, `201`                                    | Save the returned item, remove the entry from the queue                                                                                                                       |
| `204`                                           | Remove the entry from the queue                                                                                                                                               |
| No network, timeout, `500`, `502`, `503`, `504` | Keep it. Try again later, and wait longer each time                                                                                                                           |
| `429`                                           | Keep it. Wait for `Retry-After`                                                                                                                                               |
| `401`                                           | Refresh, then try again. If the session has ended, keep the queue for the same user until the next login                                                                      |
| `410`                                           | Remove the local item and the entry                                                                                                                                           |
| `409 LAST_CATEGORY`                             | Remove the entry, and bring the category back in the app                                                                                                                      |
| `404` for an expense                            | Something it uses is missing. If it has a photo, upload the photo again with the same id, then retry. Otherwise ask the user to choose the category, account or vehicle again |
| `400`, `413`, `415`                             | Do not retry. Show the problem to the user, who can correct or discard it                                                                                                     |

Login, signup, join, budget, reset, invites and account changes need a network. Do not queue them.

## 12. Limits

| What                                                   | Limit                       |
| ------------------------------------------------------ | --------------------------- |
| Wrong passwords, one username from one network         | 5 in 15 minutes             |
| Wrong passwords, one username                          | 30 in 15 minutes            |
| Wrong passwords, one network                           | 50 in 15 minutes            |
| Signup and join, one network                           | 20 per hour                 |
| Forgot password, one login name                        | 5 per hour                  |
| Forgot password, one network                           | 20 per hour                 |
| Opening invites, confirming and resetting, one network | 100 per hour                |
| Invites by one user                                    | 10 per day                  |
| Emails to one address                                  | 5 per hour                  |
| All emails of the app                                  | A daily limit on the server |

All of them answer `429 RATE_LIMITED` with `Retry-After`. Only the emails after signup, after "Forgot password" and after an email change are different: they are sent in the background, so the app does not hear about a limit or a failure.

## 13. App checklist

- [ ] Tokens are in secure storage, and only one refresh runs at a time.
- [ ] Errors are handled by `code`, and answers without JSON are handled too.
- [ ] The scheme `gharkhata` opens the invite, reset and verify screens.
- [ ] Unconfirmed emails show a reminder.
- [ ] Ids are random UUIDs made by the app, and stay the same for retries.
- [ ] Sync changes and cursor are saved in one transaction.
- [ ] Photos are made smaller than 4 MB and uploaded before the expense.
- [ ] `paidBy`, `bankId` and `cardId` can be `null` in every expense.
- [ ] Logout sends the queue, then deletes tokens, local data, photos and the cursor.
