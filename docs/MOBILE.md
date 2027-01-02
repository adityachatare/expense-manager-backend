# GharKhata mobile app: backend handoff

For Claude Code in the Flutter project. The backend is built and live. This file says how to connect the app to it, and which parts of the Flutter build specification (`flutter-handoff/CLAUDE.md`) are out of date.

## 1. Which file to follow

| Topic                                                    | Source of truth                                 |
| -------------------------------------------------------- | ----------------------------------------------- |
| Requests, answers, errors, sessions, sync, offline rules | `docs/API.md`. Do not guess endpoints or fields |
| Login, signup, invites, setup, changes to the screens    | This file                                       |
| Colors, sizes, texts and all other screens               | `flutter-handoff/CLAUDE.md`                     |

If two files disagree, the order is `docs/API.md`, this file, then the build specification. If something is still unclear, ask the user.

**The build specification was written before the login changed.** Ignore everything in it about:

- Firebase, Firestore, Firebase Storage and `flutterfire`
- OTP, SMS codes and login by phone number
- Google sign-in, its dialog, its sample emails and `google_sign_in`
- the login results `signed_in`, `new_user`, `phone_verification_required` and `invited`
- accounts that are created for the partner during signup

If the project also has a `backend-handoff/` folder, ignore it. It was the order to build the backend, and that work is done.

## 2. What the backend does

- Login by username and password. Each user belongs to one household, and a household has one or two members with equal rights.
- The partner joins through a link in an email. Forgotten passwords and email confirmation also work through email links.
- Expenses, categories, banks, cards and photos, with sync and support for offline use.
- Personal banks and cards are visible only to their owner. The server enforces this.

It has no endpoints for editing an expense, splitting, category budgets, push notifications or totals. The app calculates totals, insights, the WhatsApp text and the CSV file from its local data.

Tested on the live server: signup, login, refresh, profile, banks, expenses, photos, sync, deleting an account and the confirmation email. Invites and password reset pass the automated tests, but nobody has used them from a real phone yet. **Test those email links carefully.**

## 3. Servers

| Server     | Base URL                                         | Use                                                              |
| ---------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| Local      | See below                                        | All development and testing                                      |
| Production | `https://expense-manager-backend-red.vercel.app` | Release builds. Ask the user before creating any test data there |
| Preview    | Not usable from the app                          | It is behind a Vercel login                                      |

Pass the address with `--dart-define=API_BASE_URL=...`, without `/v1` at the end. Stop with a clear error if it is missing. Accept `http://` only in debug builds.

To run the local server, the user starts it in the backend project: Docker, then `npm run db:up`, `npm run migrate` and `npm run dev`. Details are in its `README.md`. Check it with `GET /health`.

| App runs on          | Local base URL                                                 |
| -------------------- | -------------------------------------------------------------- |
| Android emulator     | `http://10.0.2.2:3000`                                         |
| Android phone on USB | `http://localhost:3000`, after `adb reverse tcp:3000 tcp:3000` |
| iOS simulator        | `http://localhost:3000`                                        |

The local server may send **real emails**. This depends on `EMAIL_PROVIDER` in the `.env` of the backend: `log` prints the email and its link in the server log, `gmail` sends it. Ask the user which one is set before testing signup or invites.

## 4. Project setup

- Packages on top of the build specification: `dio`, `flutter_secure_storage`, `uuid`, `drift` and `app_links`. Do not add `google_sign_in` or any Firebase package.
- **Android internet permission:** the Flutter template has `android.permission.INTERNET` only in the debug and profile manifests. Add it to `android/app/src/main/AndroidManifest.xml`, otherwise the release build has no network.
- **URL scheme:** register `gharkhata` in the Android manifest and in the iOS `Info.plist`.
- Keep tokens only in `flutter_secure_storage`. Never log tokens, passwords or email links.
- Use a longer timeout for photo uploads, for example 60 seconds. A 200 KB photo took about 4 seconds in tests. Show progress, and do not block the screen.

### Email links

The link in an email opens a small web page, and its button opens one of these:

```
gharkhata://invite?token=...
gharkhata://reset?token=...
gharkhata://verify?token=...
```

- `invite`, `reset` and `verify` are the **host** of the address, and the path is empty. A router that looks only at the path does not see them. Map them by hand.
- Let only one part handle links. If `app_links` does it, turn off the deep linking that is built into Flutter. Check the current package documentation for how.
- Handle a link when the app is closed and when it is open. Keep the token in memory only.
- A link from the local server points to `localhost` and does not open on a phone. Test with the token from the email instead:

```
adb shell am start -a android.intent.action.VIEW -d "gharkhata://invite?token=TOKEN"
xcrun simctl openurl booted "gharkhata://invite?token=TOKEN"
```

## 5. Changes to the data models

| Model in the build specification             | With this backend                                                                      |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `UserProfile.uid`                            | `user.id`, a UUID from the server                                                      |
| `UserProfile`                                | Also `username` and `emailVerified`. `email` is always there, `phone` can be `null`    |
| `UserProfile.photoPath`, `Expense.billPhoto` | `photoId`. The file itself is kept in a private cache on the device                    |
| `UserProfile.role`                           | Comes from the user's own entry in `members`                                           |
| `HouseholdProfile.admin...` and `spouse...`  | Do not exist. Use the `members` list, and `pendingInvite` for an open invite           |
| `BankAccount.ownerId`, `PaymentCard.ownerId` | `ownership`: `joint` or `personal`. Personal always means the signed-in user           |
| `PaymentDefaults.default...Id`               | `bankId`, `creditCardId`, `debitCardId`. They belong to one user, not to the household |
| `Category.budget`                            | Does not exist. `position` gives the order                                             |
| `Expense.paidBy`                             | Can be `null`, if that user deleted their account. The server sets it                  |

Ids of expenses, categories, banks, cards and photos are random UUIDs made by the app. The default categories have fixed ids and come from the server with the first sync, so the app does not upload them.

## 6. Changes to the screens

The old specification has no design for these parts. What follows is a **proposal** that uses only its existing styles. Show it to the user and get an OK before building it.

### Login (9.3)

- One step instead of two. Keep the header and the primary button style.
- Fields `Username` and `Password` in the style of the phone field, without the `+91` prefix. The password is hidden and has a button to show it.
- Button `Log In`. Link `Forgot Password?` in the style of `Change Phone Number`.
- Remove the OTP step, the `OR` line, `Continue with Google` and the Google dialog.
- `INVALID_CREDENTIALS`: alert `Login Failed` / `Wrong username or password`. `RATE_LIMITED`: say how long to wait, from `Retry-After`.

### Signup (9.4)

- Card 1: add `Username *` and `Password *` after the full name. Show the username rules below the field.
- `Mobile Number (Admin Login) *` becomes `Mobile Number` and is optional.
- `Email Address (Google Login Link)` becomes `Email Address *`. It is needed to reset the password.
- The address is optional, but the server wants all of `street`, `city`, `state`, `pincode` and `country`, or no address at all. The form has no country field, so send `India`. If the address is only partly filled, ask the user of the app to complete or clear it.
- Card 3: `Spouse Email Address` is needed when the invite is switched on. Remove the spouse mobile number. New notice: `💡 Your partner will get an email with a link to join your household.`
- Upload the profile photo after the signup, then send its id with `PATCH /v1/me`.
- `USERNAME_TAKEN` and `ACCOUNT_EXISTS` are shown at their fields. Keep everything else that was typed.

### New screens

| Screen          | Opened by                | Content                                                                                                                                 |
| --------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Forgot password | Link on the login screen | One field for username or email. Always show the same text: `If this account has a confirmed email, we have sent a link.`               |
| Reset password  | `gharkhata://reset`      | New password, then back to login. `INVALID_LINK`: offer a new link                                                                      |
| Join household  | `gharkhata://invite`     | Call `invite/lookup`, show `{invitedBy} invited you to {householdName}`, then name, username and password. Buttons `Join` and `Decline` |
| Confirm email   | `gharkhata://verify`     | No form. Call `email/verify`, show the result, and load `/v1/me` again if signed in                                                     |

If someone is signed in when an invite opens, explain that an invite needs a new account. Do not log them out without asking.

### Settings (9.8)

- While `emailVerified` is `false`, show a reminder with a button to send the email again.
- `Manage Partner` shows the partner. Without a partner it shows the open invite, and a form with name and email to send a new one.
- Logout: send the queue first, then delete the tokens, the local data, the cached photos and the sync cursor. If something could not be sent, warn before deleting it.

### Questions for the user

Ask these before building the settings screen. The API supports all three, but the old specification has no place for them:

1. Should the app have `Delete Account`? The app stores generally expect it from apps where people create accounts. Check their current rules.
2. Should the user be able to change the password in the app?
3. Should the user be able to change the email address?

## 7. Structure

- Keep the abstract `AuthRepository` and `LedgerRepository` from the build specification, with methods that fit this login. Screens never call the API directly.
- Screens read only the local database. A write is saved locally and added to the queue in one transaction.
- One API client adds the token, runs **one** refresh at a time and repeats the request once. Turn every error into a typed error by its `code`, never by its `message`.
- Keep the local database, queue and cursor separate for each user. Nothing may leak to the next login.
- Budget, payment defaults, reset, invites and account changes need a network. Save them locally only after the server has answered.
- Before `POST /v1/household/reset`, send the queue. Otherwise old entries come back after the reset.
- Photos must be JPEG, PNG or WebP. iPhones can deliver HEIC, which the server refuses, so convert it first.

## 8. Work order

Work in small steps. After each one run `dart format .`, `flutter analyze` and `flutter test`, and show the user the result.

1. Setup, design tokens, icons, models and calculations, from the build specification.
2. API client, secure token storage and error handling. Test with a fake server.
3. Local database, queue and sync.
4. Login, signup and the new screens of section 6, with email links.
5. The other screens, in the order of the build specification.
6. Test against the local server with two accounts in one household, on two devices or emulators.
7. Release build against production, only after the user agrees.

The old phases 1 and 2 use a development login with the code `123456`. Skip it, because the real login is ready.

## 9. Tests

On top of the tests in the build specification, without its OTP and Google tests:

- Several `401` answers at the same time cause one refresh. A refused refresh token leads to login, a missing network does not.
- Entries made offline are sent once and in order. A retry makes no duplicate.
- A photo is sent before its expense.
- `410 DELETED` removes the local copy. `404`, `409` and `429` follow the table in `docs/API.md`.
- Sync with several pages, with an invalid cursor, and with an item that still waits in the queue.
- A deletion by the partner disappears locally, and a personal account of the partner never appears.
- All three email links, with the app closed and open, signed in and signed out.
- After logout, a second user sees nothing of the first one.
- The release build of Android can reach the network.

## 10. Rules

- Do not change the backend from the Flutter project. If the API seems wrong or something is missing, write down the request, the answer and the `X-Request-Id`, and tell the user.
- Never put secrets of the backend into the app. It needs only the base URL.
- The app checklist at the end of `docs/API.md` must be complete before a release.
- The final report lists everything that was skipped, not tested or built differently.
