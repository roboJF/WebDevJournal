# Muse (MERN)

Current features: account creation, login, and creating/viewing/editing/deleting journal entries.
Frontend and backend are fully separate apps
with their own `package.json`, dependencies, and `.env`. Only formatting configuration is shared at the project root.

```
muse/
├── backend/    Express 5 + Mongoose API   (port 5000)
└── frontend/   React + Vite SPA           (port 5173)
```

## Run locally

Requires Node 18+ and a MongoDB instance (local or Atlas).

```bash
# Terminal 1: API
cd backend
npm install
cp .env.example .env        # then set JWT_SECRET (and MONGODB_URI if not local)
npm run dev

# Terminal 2: UI
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:5173.

The title bar on every page includes a theme button that cycles System → Light → Dark → System.
The button shows the current preference. It defaults to System,
which follows the device's preference, including changes while the app is open. An explicit choice
is saved in this browser and applies across pages and visits. Cycling back to System restores automatic
theme selection. If browser storage is unavailable, the choice lasts until the page is reloaded.

## Code formatting

Prettier is a development dependency in each app and is installed by running `npm install`
inside `frontend` or `backend`. From either app directory, run `npm run format` to format
that app, or `npm run format:check` to check formatting without changing files.
Both apps use the root `.prettierrc.json` and `.prettierignore` configuration.
Generated files, dependencies, and environment files are excluded. There is no root npm package.

## Environment variables

### backend/.env

| Variable           | Required | Default                  | Notes                                                   |
| ------------------ | -------- | ------------------------ | ------------------------------------------------------- |
| `MONGODB_URI`      | yes      |                          | Local or Atlas connection string                        |
| `JWT_SECRET`       | yes      |                          | 32+ random chars; the server refuses to start otherwise |
| `CLIENT_ORIGIN`    | yes      |                          | Frontend origin(s), comma separated, no trailing slash  |
| `NODE_ENV`         | no       | `development`            | Set `production` when hosting                           |
| `PORT`             | no       | `5000`                   | Hosts usually inject this                               |
| `JWT_EXPIRES_DAYS` | no       | `7`                      | Login lifetime (token and cookie)                       |
| `BCRYPT_ROUNDS`    | no       | `12`                     |                                                         |
| `COOKIE_NAME`      | no       | `journal_token`          |                                                         |
| `COOKIE_SECURE`    | no       | dev `false`, prod `true` |                                                         |
| `COOKIE_SAMESITE`  | no       | dev `lax`, prod `none`   | `none` requires `COOKIE_SECURE=true`                    |
| `COOKIE_DOMAIN`    | no       | unset                    | e.g. `.example.com` for subdomain setups                |
| `TRUST_PROXY`      | no       | dev `0`, prod `1`        | Number of proxies in front of the API                   |

### frontend/.env.local

| Variable       | Notes                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `VITE_API_URL` | API base URL, no `/api` suffix. Baked in at **build time**. Empty in a production build = same origin. |

## Deploying

The app reads everything from env vars, so moving to a host is just setting them there.

1. **Database:** create a MongoDB Atlas cluster, allow your API host's IP, and use its URI as `MONGODB_URI`.
2. **Backend** (Render, Railway, Fly, etc.): root directory `backend`, build `npm install`, start `npm start`.
   Set `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, and `CLIENT_ORIGIN=https://<your-frontend>`.
3. **Vercel frontend:** root directory `frontend`, build `npm run build`, output `dist`.
   Set the Production `VITE_API_URL` variable to an empty value (no quotes or whitespace), then rebuild.
   `frontend/vercel.json` forwards `/api/*` to `https://muse-p0p6.onrender.com/api/*` before the SPA fallback.
   Update that destination if the Render service URL changes. API responses are not cached.
   For other frontend hosts without an API proxy, set `VITE_API_URL=https://<your-api>`.
   Netlify's SPA fallback is included in `public/_redirects` but does not proxy API requests.
4. **Cookies:** login uses an httpOnly cookie, so the cookie settings must match your domain layout:
   - _Vercel API proxy_ (recommended for this deployment): set Render's `COOKIE_SAMESITE=lax`,
     `COOKIE_SECURE=true`, and `CLIENT_ORIGIN=https://muse-rho-sepia.vercel.app`. Leave `COOKIE_DOMAIN`
     unset. The browser receives its cookie from the frontend domain, avoiding third-party cookies.
   - _Direct API requests across different sites_ (e.g. `app.vercel.app` + `api.onrender.com`): require
     `SameSite=None; Secure`, but Safari and some privacy browsers still block these third-party cookies.
   - _Same parent domain_ (e.g. `example.com` + `api.example.com`): **recommended.** Set
     `COOKIE_SAMESITE=lax` and optionally `COOKIE_DOMAIN=.example.com`.

## API

| Method | Path                    | Body                       | Result                                                 |
| ------ | ----------------------- | -------------------------- | ------------------------------------------------------ |
| POST   | `/api/auth/register`    | `{ username, password }`   | `201 { user }` + auth cookie                           |
| POST   | `/api/auth/login`       | `{ username, password }`   | `200 { user }` + auth cookie                           |
| POST   | `/api/auth/logout`      |                            | `200`, cookie cleared                                  |
| GET    | `/api/auth/me`          |                            | `200 { user }` or `401`                                |
| GET    | `/api/health`           |                            | `200 { status: "ok" }`                                 |
| GET    | `/api/entries`          |                            | `200 { entries }`, current user's entries              |
| GET    | `/api/entries/:entryId` |                            | `200 { entry }`, current user's entry or `404`         |
| GET    | `/api/entries/:entryId/images/:imageIndex` | | `200` encrypted image bytes, current user's encrypted image |
| POST   | `/api/entries`          | Multipart: `encryptedPayload`, optional `images` | `201 { entry }` |
| PUT    | `/api/entries/:entryId` | Multipart: `encryptedPayload`, optional `images`; `migrateLegacy=true` for legacy migration | `200 { entry }`, current user's updated entry or `404` |
| DELETE | `/api/entries/:entryId` |                            | `204`, permanently deleted, or `404`                   |

Errors look like `{ message, errors?: { field: message } }`.

Entries require login. For standard entries, the browser encrypts the title, date, and text together
using AES-GCM before sending it to the API. The API stores only a versioned encrypted payload for
these fields; it does not receive or validate their plaintext values. The encryption key is unlocked
with the account password and remains in memory. After a refresh, the user must enter the password
again to unlock it. Password loss can make encrypted entries unrecoverable.
New images are encrypted in the browser before upload and stored as raw
ciphertext without image transformations. The browser retrieves those bytes through the authenticated
API and decrypts them for display. Existing images uploaded before this change remain unencrypted.
Entry IDs, ownership, image URLs, and creation/update timestamps also remain visible to the server;
anyone with a raw image URL can download its ciphertext, but not decrypt it without the key.
Existing plaintext entries remain readable and are encrypted on the client when they are next loaded
after unlock; plaintext is removed only when the encrypted update succeeds. Automatic migration
preserves the entry's existing Last modified timestamp; a later user edit updates it normally.
Titles are limited to 200 characters and text content to 100,000 characters.
The home page shows clickable previews with each entry's title, date, and a short excerpt.
Select **Password protect this entry** when creating or editing an entry to make it private. The
browser protects its text and attachments with a separate key unlocked by a non-empty entry
password. The title and date remain visible after unlocking the account. Private entries have
no text preview and are excluded from calendar word and character totals. Opening a private entry
requires its password before reading, editing, or exporting it.
Full entries open at `/entries/:entryId`, which also supports direct links and refreshing.
Full entry pages show Last modified with the saved modification date and time in the viewer's local
timezone. The API returns `createdAt` and `updatedAt`; normal edits update `updatedAt`.
New entry opens the creation form at `/entries/new`. Saving opens the saved entry;
Cancel returns to the list without saving.
The three-dot menu on each preview and the Edit button on the full entry open `/entries/:entryId/edit`.
The edit form starts with the saved title, date, and content. Saving opens the updated entry;
Cancel returns to the entry without saving changes. Only the owner can update an entry.
Leaving a new or edited entry with unsaved title, date, or content changes opens a confirmation
dialog with Stay and Leave without saving. This covers Cancel, back links, browser navigation
within the app, and logging out. Refreshing, closing the tab, or leaving the site uses the browser's
standard unsaved-changes warning when supported. Unchanged forms and successful saves do not warn.
<!--
AI source: OpenAI Codex, prompted by Mario Scotto.
Generated contribution: Documentation of the 30-day recovery period and cleanup.
Request context: Recently Deleted with automatic permanent deletion after 30 days.
Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
-->

Delete is available in each preview's three-dot menu and beside Edit on the full entry page.
A confirmation dialog names the entry and offers Cancel or Delete entry. Deleted entries disappear
from the list and calendar. The owner can restore an entry and its images from Recently Deleted
within 30 days, keeping its original journal date and timestamps. The API blocks recovery at
expiration. On startup and approximately once a minute while running, the backend purges expired
entries and their Cloudinary attachments, retrying failed attachment cleanup on a later pass.
After a successful deletion, an Entry deleted popup appears in the same dialog. Select OK to dismiss
it and update the list, or return to the list if the entry was deleted from its full page.

## Tests

Run backend route tests with `cd backend` then `npm test`. Tests mock database operations
and do not connect to your MongoDB instance.

Frontend tests use Playwright to run the actual React UI in Chromium, with isolated mocked API
responses. They build the frontend, then start and stop a Vite preview server on port 4173. Render, MongoDB, real accounts,
and environment files are not needed; external network requests from test pages are blocked.

```bash
cd frontend
npm install
npm run test:install  # Once per machine, and again after Playwright browser updates
npm test
```

The suite covers login, registration, protected routes, journal previews and full entries,
creation/editing/deletion, validation and retries, keyboard controls, deletion popups, theme
preferences, and unsaved-change protection (including browser Back, refresh, and logout).
Mobile tests emulate an iPhone-sized Chromium browser; they do not replace testing on real Safari.

Use `npm run test:ui` for the interactive runner or `npm run test:report` to view the latest HTML
report. Failed tests retain a screenshot and trace in `test-results`; generated results and reports
are gitignored. To run a single file, use `npm test -- tests/unsaved-changes.spec.js`. CI can run
`npm ci`, `npx playwright install --with-deps chromium`, then `npm test` inside `frontend`.
For an already installed Chrome or Edge, optionally set `PLAYWRIGHT_CHANNEL=chrome` or `msedge`
in your shell before running tests. The default uses Playwright's downloaded Chromium.

### GitHub Actions

The `.github/workflows/tests.yml` workflow runs independent backend and frontend jobs on every
push and pull request. It also supports manual runs from the repository's Actions tab after the
workflow is on the default branch. Both jobs use Node 24 and install their own locked dependencies
with `npm ci`; there is no root npm package.

The frontend job installs Chromium and its Linux dependencies before running the suite, which
builds and serves the app automatically. Reports, screenshots, and traces are uploaded as the
`frontend-test-results` artifact and retained for 14 days, including when tests fail.
No database, deployed services, environment files, or repository secrets are needed. View each
job's result and logs under Actions → Tests, and download the frontend report from the run's
Artifacts section.

## Security notes

- Passwords hashed with bcrypt (72-byte limit enforced); hash is never returned by queries.
- Login returns the same error for unknown user and wrong password, and compares against a dummy hash
  so timing doesn't leak which usernames exist.
- JWT lives in an httpOnly cookie (not readable by JS / not in localStorage).
- CORS is locked to `CLIENT_ORIGIN`; only JSON bodies are accepted; `helmet` headers; rate limiting on
  login/register.
- When you add state-changing routes later, consider CSRF tokens if you keep `SameSite=None`.
