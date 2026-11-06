# Milagros Admin

The super admin portal for the **Milagros, Masbate** citizen app. It manages everything a resident sees in
the mobile app (`Upupapp/Milagros-Mobile`), and decides which staff member can open which part.

Angular 22, hosted on Netlify. Sign-in and access come from the backend (`Upupapp/Milagros-Backend`) when one
is configured; the pages' records are still sample data held in `src/app/core/` until each page is connected
(phases A2 to A6). Barangays, office heads, office hours, and the service, program and ID names are real.

## Run it

```sh
sh scripts/install-hooks.sh   # once per clone: the pre-push gate
npm install
npm start                     # http://localhost:4200, API mode: needs the backend on 127.0.0.1:3000
npm run start:local           # the sample-data demo, no backend, no passwords
npm run check                 # the build-skip test, the unit tests, then the build
```

**API mode.** Start the backend (`npm run dev` in Milagros-Backend), then `npm start`. The dev server proxies
`/api` to `http://127.0.0.1:3000` (`proxy.conf.json`), so no CORS setup is needed. Sign in as a demo staff
member, `<id>@milagros-admin.test` with the password `demo` (ids `sa`, `mswdo2`, `tawad1`, `editor1`, `viewer`).

**Where the API is set.** `src/environments/environment.ts` (production build and unit tests: `apiBaseUrl: null`,
so local mode) and `environment.api.ts` (`ng serve` and `ng build --configuration api`: `/api/v1`). Set
`localMode: true` to force the sample-data demo even when an API address is set. The client is
`core/api-client.ts`: it adds the token, reads the error envelope's `code` (never the message), and sends a 401
back to sign-in. The session is kept in sessionStorage for the browser tab (`core/session.ts`).
Residents (registry, verification, households, duplicates) are live in API mode; see `docs/RESIDENTS_AND_ID.md`.

Node 24 (`.nvmrc`).

## How it is organised

14 tabs in 5 clusters, 54 sub functions. `src/app/core/nav.ts` is the one list.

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

**Try the access model:** sign in as any demo staff member (API mode) or sample account (local mode), or sign in as the Super Admin and use "View the portal as" in the top bar. The
sidebar, the sub function pills, the table rows and the buttons all change to what that person was given.
Edit a person under Access control › Permissions and switch to them to see the result.

## Deploying

Live at https://milagros-admin.netlify.app. The site is **not** linked to GitHub, so a push does not deploy.
Deploy by hand with `npm run build` then `npx netlify-cli deploy --prod --no-build --dir dist/milagros-admin-portal/browser`,
which uploads the local build and uses no build minutes. If the repo is ever linked, Netlify would build on a push to `main`. Netlify bills build minutes, so `netlify.toml`:
runs only `npm run build`; cancels deploy previews and branch deploys; skips a build when only
documentation changed (`scripts/netlify-ignore.mjs`, which builds whenever it is unsure); and caches the
hashed files for good while keeping `index.html` fresh.

The deployed portal calls `/api/v1` on its own site, and `netlify.toml` forwards `/api/*` to the staging backend
(`milagros-api.staging.lguids.com.ph`), so the browser never makes a cross-origin call. Staging signs staff in
with Firebase: only accounts created there work, not the local demo logins.

There is no CI. `scripts/hooks/pre-push` is the gate.

Open items: [PENDING.md](PENDING.md).
