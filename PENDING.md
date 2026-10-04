# Pending

| # | Item | Why it is open |
|---|---|---|
| 1 | **Sign-in is mock auth; pages still on sample data** | A1 (4 Oct 2026): in API mode the portal signs in against the backend (`POST /dev/auth/sign-in`, mock auth) and takes tabs, sub functions, items, actions and barangays from `GET /staff/me`. Still open: real identity provider (backend L2), a sign-out endpoint that revokes the token, and every page's records (A2 to A6). The production build stays in local mode until a backend is hosted. |
| 2 | **Netlify is not linked to GitHub** | The site https://milagros-admin.netlify.app is live from a manual upload of a local build, which uses no build minutes. A push does not deploy. To deploy: `npm run build`, then `npx netlify-cli deploy --prod --no-build --dir dist/milagros-admin-portal/browser`. Link the repo only if automatic deploys are worth the credits. |
| 8 | **The site is public** | Anyone with the address can open it; it is marked noindex. It holds sample data and public LGU information only. Add sign-in before any real data. |
| 3 | **Changes are kept in this browser only** | Everything changed in the portal (statuses, requests, residents, page edits, access) is saved together in the browser and survives a reload. "Reset sample data" on the sign-in screen clears it. Nothing is shared between browsers, and nothing is sent, paid or published for real: that needs the backend. |
| 4 | **Forms are still mostly generic** | Posts, events, advisories, FAQ answers, service descriptions, program requirements and window dates have their own fields. An uploaded photo stays in the browser tab only. There is no rich text, and no validation beyond a required first field. |
| 5 | **Phone width below 500px unchecked** | Checked in a browser at 1440 and 500 wide. Headless Chrome cannot go narrower, so a real phone check is still needed. |
| 6 | **LGU decisions** | Fees, evacuation centres, retention periods, a Data Protection Officer (RA 10173), and approval to use the LGU's photos and seal. |
| 7 | **Access changes are saved in the browser only** | Edits in Permissions are kept in this browser's storage and can be reset there. They are not shared between people or devices. |
| 9 | **Tabs 2 and 3 need their inner pages** | Owner, 2026-10-03: the pages behind each row are not complete. Tab 1 (Dashboard) is done. Residents and Digital ID still need a resident profile page, a verification review, household and ID detail pages, built from the mobile app's fields. |
| 10 | **Service builder: the app cannot show a new service yet** | The portal builds and publishes it; the mobile app has no server to read it from. See `docs/service-builder/06-build-status.md`. Scans and photos are not read (PDFs with text are). Requests only arrive as walk-ins filed by staff. |

## Done

- The intermittent test is found and fixed (was open item 11; 2026-10-03). It was not one test: the long flow specs take about 3 s each on a quiet machine and Vitest's default limit is 5 s, so a busy machine failed them. Reproduced with four suites at once: 16 of 16 runs failed, 268 of the errors being "Test timed out in 5000ms", the rest navigation waits that gave up after 2 s. Fix: `vitest-base.config.ts` sets a 60 s limit (wired in `angular.json`), `until()` waits up to 20 s, and the specs' navigation waits up to 20 s. Same load afterwards: 12 of 12 runs pass, 151 of 151 each.
- Service builder: add a Dokyu service or Tulong program from its form document, in eight steps (2026-10-03). Spec in `docs/service-builder/`.
- Sweep, optimise and refactor (2026-10-03): shared styles, pager, "not here" card, dates and storage each in one place; lists worked out once; no behaviour change, checked against 44 screenshots. See `docs/REFACTOR-2026-10-03.md`. A second pass split the queue panel and the builder's form logic out, and made three timing-dependent tests wait for the thing itself. Open: the generic list page is still about 600 lines.
- Every sweep finding is closed (2026-10-03): the work queue covers every list with open work, a verification can be revoked, a resident can be moved to another barangay, and the last small items are fixed. `docs/SWEEP-2026-10-03.md` has none open.
- Appeal limit of 30 days from the rejection; an open appeal reads Under Review, as in the app, which now has its own appeal screen; the Fiesta Bazaar photo is cropped; `config-page.ts` split into `list-editor.ts` and `card-grid.ts` (2026-10-03, owner). See `docs/service-builder/07-user-flows.md` and `docs/REFACTOR-2026-10-03.md`.
- Roles by office and position, an appeal against a rejected request, and preview pages for Balita posts and events (2026-10-03, owner rulings). See `docs/ROLES.md`. Open: the role-to-tab mapping is a proposal for the LGU to confirm; the mobile app has no appeal screen and its Help text still says there is no appeal; the LGU has not set a time limit for appeals.
- Full sweep for missing conditions and user flows (2026-10-03): 106 findings, 84 fixed, 13 fixed in part, 8 open. Every finding and its status is in `docs/SWEEP-2026-10-03.md`; `walk.spec.ts` follows every link as each sample person, and `sweep.spec.ts` holds the fixes.
- Duplicate decisions change the second account; assessed fees are set per request and payments can be reversed; PDFs with text are read in the service builder (2026-10-03). Adds the `pdfjs-dist` dependency (Apache-2.0), loaded only when a PDF is chosen.
- Record pages for the remaining tabs (2026-10-03): incidents, evacuation centres, advisories, payments, reconciliation, release and pickup, payouts, delivery log, problem reports, privacy requests. The dashboard and My work queue open the record itself. See `docs/RECORD_PAGES.md`. Open: settings and content rows still use the edit form; Balita posts and events have no preview page.
- Residents and Digital ID inner pages (2026-10-03): resident page, five-step verification review, household page, Resident ID page with suspend, reinstate and reissue, ID type page, QR check page. See `docs/RESIDENTS_AND_ID.md`. Open: ID and face photos are placeholders.
- Service flows end to end (2026-10-03): versions, pause and archive, eligibility and windows, staff grants, walk-in filing, and a request page that follows the app's milestones. Flows in `docs/service-builder/07-user-flows.md`.
- Dashboard: every figure, record and stage links to its page; summary and barangays are separate views; tables show ten rows a page.
- One standard scale for spacing, type, control heights and corners, applied to every page and enforced by a check; layout tightened (2026-10-03). See `docs/STYLE.md`.
- Search over everything a person can open, with typo tolerance, Filipino and English synonyms, ranking, highlights, kind filters, suggestions and recent searches (2026-10-03). See `docs/SEARCH.md`.
- Sign-in screen and sign-out, "view as" for the Super Admin only, global search, an alerts link, a read panel on every table, photo upload (2026-10-03).
- My work queue gathers open records across the queues; reports download real CSVs; Scopes reads the live access settings; extra form fields; a separate not-found page (2026-10-03).
- All 54 sub functions are working pages, each limited by the person's access; one test opens every page (2026-10-03).
- Duplicate comparison, live ID card preview and the broadcast composer, each limited by the person's actions (2026-10-03).
- Working request detail and workflow on the four queues; access edits kept in the browser (2026-10-03).
- Private repo `Upupapp/Milagros-Admin-Portal` created and pushed; first manual deploy of `39c1857` to Netlify (2026-10-03).
- Scaffold, shell, dashboard, all 54 sub functions, the access model and its editor (2026-10-03).
- Netlify cost controls and the local pre-push gate.
