# Milagros Admin

The super admin portal for the **Milagros, Masbate** citizen app. It manages everything a resident sees in
the mobile app (`Upupapp/Milagros-Mobile`), and decides which staff member can open which part.

Angular 22, hosted on Netlify. There is **no backend yet**: every count, reference and "Sample Resident"
is sample data held in `src/app/core/`. Barangays, office heads, office hours, and the service, program
and ID names are real.

## Run it

```sh
sh scripts/install-hooks.sh   # once per clone: the pre-push gate
npm install
npm start                     # http://localhost:4200
npm run check                 # the build-skip test, the unit tests, then the build
```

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

**Try the access model:** sign in as any sample account, or sign in as the Super Admin and use "View the portal as" in the top bar. The
sidebar, the sub function pills, the table rows and the buttons all change to what that person was given.
Edit a person under Access control › Permissions and switch to them to see the result.

## Deploying

Live at https://milagros-admin.netlify.app. The site is **not** linked to GitHub, so a push does not deploy.
Deploy by hand with `npm run build` then `npx netlify-cli deploy --prod --no-build --dir dist/milagros-admin-portal/browser`,
which uploads the local build and uses no build minutes. If the repo is ever linked, Netlify would build on a push to `main`. Netlify bills build minutes, so `netlify.toml`:
runs only `npm run build`; cancels deploy previews and branch deploys; skips a build when only
documentation changed (`scripts/netlify-ignore.mjs`, which builds whenever it is unsure); and caches the
hashed files for good while keeping `index.html` fresh.

There is no CI. `scripts/hooks/pre-push` is the gate.

Open items: [PENDING.md](PENDING.md).
