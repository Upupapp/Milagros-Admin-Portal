# Milagros Admin

The super admin portal for the **Milagros, Masbate** citizen app. It manages everything a resident sees in
the mobile app (`Upupapp/Milagros-Mobile`), and decides which staff member can open which part.

Angular 22. There are two kinds of build:

- **API builds** (`npm start`, `npm run build`: the `consolidated` configuration). Sign-in, access and most pages'
  records come from the backend (`Upupapp/Milagros-Backend`). An API build never passes sample data off as live
  (owner, 23 Nov 2026): the pages with no server version yet are not shown there at all (not in the sidebar, search
  or any link; their addresses go to Not found). [PENDING.md](PENDING.md) item 1 lists them.
- **The sample-data build** (`production` and `development` configurations, `npm run start:local`). No backend:
  everything is sample data held in `src/app/core/` and saved in the browser. The Netlify site served it until
  19 Nov 2026; it now serves the API build (PENDING.md item 2).

Barangays, office heads, office hours, and the service, program and ID names are real; the rest is sample data.

## Status

| | |
|---|---|
| Implemented and unit-tested | The API client, sign-in, refresh and sign-out, access from `GET /staff/me`, and the connected pages in `src/app/pages/live/`. The tests run against a fake backend (`src/testing/fake-api.ts`), not a real one. |
| Checked by hand only | API builds against a local backend (`npm start`). There is no automated end-to-end test against a real backend, and no CI. |
| External, not in this repo | The backend, its identity provider (mock password sign-in today; a real provider is backend item L2), the staging backend and its Firebase sign-in, and Netlify hosting. |
| Production approval | None. Nothing here is approved for production use or for real resident data. Pushing and deploying need the owner's approval. |

## Run it

```sh
sh scripts/install-hooks.sh   # once per clone: the pre-push gate
npm install
npm start                     # http://localhost:4200, API build: needs the backend on 127.0.0.1:3000
npm run start:local           # the sample-data build, no backend, no passwords
npm run check                 # formatting, the style and build-skip checks, the unit tests, then the API build
npm run format                # Prettier (.prettierrc) on src/**/*.{ts,css} and scripts/*.mjs
```

Prettier leaves Angular templates as they are (`embeddedLanguageFormatting: off`, and the `.html` templates are not in
its globs): its template printer puts line breaks inside inline `@if { }` blocks, which shows on the page as a stray
space ("incident reports ."), so formatting templates changed what residents and staff read.

**API mode.** Start the backend (`npm run dev` in Milagros-Backend), then `npm start`. The dev server proxies
`/api` to `http://127.0.0.1:3000` (`proxy.conf.json`), so no CORS setup is needed. Sign in as a demo staff
member, `<id>@milagros-admin.test` with the password `demo` (ids `sa`, `mswdo2`, `tawad1`, `editor1`, `viewer`).

**Where the API is set.** Each build configuration swaps `src/environments/environment.ts` for its own file
(`angular.json`):

| Configuration | Used by | File | API |
|---|---|---|---|
| `consolidated` (the default) | `npm start`, `npm run build`, `ng serve`, `ng build`, `npm run check` | `environment.consolidated.ts` | `/api/v1`, `requireApi: true`: refuses to start without an API address and never falls back to sample data |
| `production`, `development` | the Netlify site, `npm run start:local`, and the unit tests | `environment.ts` (not swapped) | none (`apiBaseUrl: null`, `localMode: true`): sample data |
| `api` | `ng build --configuration api` | `environment.api.ts` | `/api/v1` |
| `staging` | `ng build --configuration staging` | `environment.staging.ts` | the staging backend's full address, `requireApi: true` |

`localMode: true` forces sample data in a build without `requireApi`. The client is
`core/api-client.ts`: it adds the token, reads the error envelope's `code` (never the message), and sends a 401
back to sign-in. The session is kept in sessionStorage for the browser tab (`core/session.ts`).
Residents (registry, verification, households, duplicates) are live in API mode; see `docs/RESIDENTS_AND_ID.md`.
On a form, `describeError(e, labels)` names the field a `VALIDATION_FAILED` points at by its visible label
(`FieldLabels`, used on Sakuna › Command & response).

Node 24 (`.nvmrc`).

## How it is organised

14 tabs in 5 clusters, 61 sub functions. `src/app/core/nav.ts` is the one list.

| Cluster | Tabs |
|---|---|
| Overview | Dashboard |
| People | Residents, Digital ID |
| Services | Dokyu, Tulong, Sakuna, Payments |
| Communication | Balita & Events, App content, Notifications, Directory, Support |
| Administration | Access control, System settings |

- `core/access.ts` is the access model (see `docs/ACCESS_MODEL.md`).
- `core/pages.ts` and `core/generated-pages.ts` hold each sub function's content.
- `pages/config-page.ts` renders any sub function from its content, narrowed to what the person may see.
- `pages/config-page.ts` also gives every page search, status filters, add, edit, remove and CSV export, and the
  record detail on the four queues (`core/workflow.ts`). Edits are held in `core/page-store.ts` for the session.
- `pages/service-builder.ts` adds a Dokyu service or Tulong program from its form document (`docs/service-builder/`).
- Custom pages: `dashboard`, `admin-users`, `access-editor`, `duplicates`, `id-template`, `broadcasts`.
- `layout/shell.ts` is the sidebar and top bar.
- Sakuna FAQ (FE-17, `/sakuna/faq`, `pages/sakuna-faq.ts`): how staff read Sakuna figures and records. The text is
  `core/sakuna-faq.ts`. It opens for anyone with a Sakuna page and adds no sub function. It is not Support › Help & FAQ,
  which residents see in the app.
- Printed lists (FE-27, `core/print.ts`): Evacuation centres, Hotlines, the Coordination directory, Advisories & alerts and a
  centre's evacuee roster (Evacuee family profiling) each have a Print button, so staff can work on paper when the portal
  cannot be reached. The sheet holds the rows the page read; the FAQ's "Before a storm" says what to print.
- Request chat (FE-12): the Chat tab on each request (`pages/request-chat.ts`), the inbox (`pages/chat-inbox.ts`, `/chats`,
  the chat icon in the top bar) and Chat settings (`pages/chat-settings.ts`). `core/chat-api.ts` calls the server in
  API builds and `core/chat-sample.ts` answers in the sample-data build. Who reads and replies: `docs/ACCESS_MODEL.md`.
  Since 23 Nov 2026 a Sakuna incident report has the same chat on its Chat screen in Command & response
  (`/sakuna/command-and-response/chat/:id`, API builds only), and the inbox lists it.
- `pages/live/` holds the API-build pages. In `app.routes.ts` each comes before its sample page with
  `canMatch: [apiMode]`; an address with no live page falls through to the sample one, which an API build does not
  open: `sampleOnly` (`core/guards.ts`) sends it to Not found, and `API_HIDDEN_SUBS` / `API_HIDDEN_PAGES`
  (`core/access.ts`) keep it out of the sidebar, search and links.

**Try the access model:** sign in as any demo staff member (API mode) or sample account (local mode), or sign in as the Super Admin and use "View the portal as" in the top bar. The
sidebar, its sub functions, the table rows and the buttons all change to what that person was given.
Edit a person on their page in Access control › Admin users and use See the portal as to check the result.

## Deploying

Live at https://milagros-admin.netlify.app. The site is **not** linked to GitHub, so a push does not deploy.
Since 19 Nov 2026 it serves the **API build**, uploaded by hand (the deploys of 56c38d5, e426e25 and 22aad34, see
PENDING.md item 2); until then it served the sample-data build (last on 2026-11-08):

```sh
npm run build    # the API build; for the sample-data demo: npx ng build --configuration production
npx netlify-cli deploy --prod --no-build --dir dist/milagros-admin-portal/browser
```

This uploads the local build and uses no build minutes. If the repo is ever linked, Netlify would run
`npm run build` on a push to `main`, which makes the same API build. Netlify bills build minutes, so `netlify.toml`: runs only
`npm run build`; cancels deploy previews and branch deploys; skips a build when only documentation changed
(`scripts/netlify-ignore.mjs`, which builds whenever it is unsure); and caches the hashed files for good while
keeping `index.html` fresh.

`netlify.toml` also sets the security headers on every page (23 Nov 2026): a Content-Security-Policy (script, fonts
and API calls from the site only; the comment above it says what each part allows and why), Strict-Transport-Security,
a Permissions-Policy (the camera only, for QR scanning), Referrer-Policy and X-Content-Type-Options.
`scripts/security-headers.test.mjs` keeps them, and keeps the build inside them: Inter is served from
`public/fonts/inter`, and critical-CSS inlining (which adds an inline script) is off.

An API build served from the site would call `/api/v1` on its own site; `netlify.toml` forwards `/api/*` to the
staging backend (`milagros-api.staging.lguids.com.ph`), so the browser never makes a cross-origin call. Staging
signs staff in with Firebase: only accounts created there work, not the local demo logins. The forwarding
(783267e) is in use since the site serves the API build.

There is no CI. `scripts/hooks/pre-push` is the gate.

Open items: [PENDING.md](PENDING.md).
