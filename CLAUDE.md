# Milagros Admin: agent rules

Angular 22 portal for the Milagros, Masbate citizen app. Read `README.md` and `docs/ACCESS_MODEL.md` first.

- **Sample data only.** Never add a real person's data. Staff are named by role ("MSWDO Staff 2").
  Officials, office heads and barangays come from the LGU website and the PSA census; anything else about
  Milagros needs a source or must read as a sample.
- **Access is per tab**, then sub function, item and action, with an LGU or barangay scope. Never grant per
  cluster. In API mode the backend decides (`GET /staff/me`); `core/access.ts` only maps that to what is shown.
  Keep `access.spec.ts`, `access-api.spec.ts` and `shell.spec.ts` passing.
- **Talk to the backend only through `core/api-client.ts`.** Read `error.code`, never the message; show
  `describeError()`, and on a form pass its `FieldLabels` so a `VALIDATION_FAILED` names the field. The base URL
  is in `src/environments/`: the default `consolidated` build requires the API; local mode (sample data) is only
  the `production`/`development` configurations.
- **API builds never pass sample data off as live.** A page that still opens its sample version in an API build
  shows `<app-sample-notice>`; keep PENDING.md item 1 and `sample-notice.spec.ts` in step with the routes.
- **Weights:** 400 body, 500 emphasis, 600 only for headings and large figures. Colours are the tokens in
  `src/styles.css`; do not add new ones.
- **One scale** for spacing (`--s-*`), type (`--fs-*`), control heights (`--ctl-*`) and corners (`--r-*`), in
  `src/styles.css` and `docs/STYLE.md`. Never write raw px for these; `scripts/style-check.test.mjs` fails if you do.
- **Deploying costs credits.** Keep `netlify.toml`'s build command minimal and the build-skip defaulting to
  build. No CI workflows. Run `npm run check` before a push; the pre-push hook does it too.
- The deploy protocol in `/Users/user/CLAUDE.md` applies to every push. Pushing needs the owner's approval.
- **Owner's UI rules.** Every widget and button leads to its landing or next page: no dead controls. Keep a
  page to about one scroll; if it would pass two scrolls, make it a stepper or split it into clusters (tabs,
  pages, pagination). Prefer steppers for multi-part tasks. See `docs/STYLE.md`.
- **No dead space (owner, 11 Dec 2026), in every design.** Cards in a row share one height and fill it; a KPI
  card uses its width (a small breakdown beside the figure: `app-kpi-card [side]` with `kpiSide` content); a
  card's button sits at its bottom. Check every mockup and built page for empty areas before showing it.
- **Residents and Digital ID** share one record per resident in `core/resident-store.ts`; the flows are in
  `docs/RESIDENTS_AND_ID.md`. A `computed` must never call a store method that writes: the page renders blank.
- **Record pages:** a new list whose rows are records gets a spec in `core/records.ts`, not a new component.
  See `docs/RECORD_PAGES.md`. `records.spec.ts` opens every row of every spec'd list.
- **A link or button is shown only if the person can open where it leads.** `walk.spec.ts` follows every link as
  each sample person and fails on a dead end. A list row belongs to a barangay and an item even when it has no
  such column: add it to `PageData.scopeOf`. Open findings are in `docs/SWEEP-2026-10-03.md`.
- **Tests wait for a condition, never a fixed time** (`src/testing/until.ts`). The time limit is in
  `vitest-base.config.ts`; a gate that fails only on a busy machine is a timing wait. Keep a failed push's full output.
- **Everything saved goes through `core/persist.ts`**, so a status never outlives its record or the reverse.
- **Owner rulings (3 Oct 2026):** changes stay saved across a reload; dashboard and page figures stay large and
  illustrative (do not count them from the sample rows); a rejection can be appealed once, within 30 days, and reads Under Review while it waits (the app does the same); roles follow real LGU
  offices and positions (`docs/ROLES.md`, sources cited, never invent a position's title).
- **Reuse the shared pieces** listed in `docs/STYLE.md`: the `.detail` page styles, `app-not-here`, `app-pager`,
  `core/dates.ts`, `core/persist.ts`. Before changing shared styles, capture the screens and compare after.
- **Mobile app is the source for details.** Fields, options, statuses and copy come from `Upupapp/Milagros-Mobile`.
