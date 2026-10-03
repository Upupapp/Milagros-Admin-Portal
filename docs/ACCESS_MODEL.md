# Access model

Owner's rulings, 2026-10-03. Implemented in `src/app/core/access.ts` and tested in `access.spec.ts` and
`layout/shell.spec.ts`.

A person's access has four layers:

1. **Scope**: the whole LGU, or chosen barangays (any of the 27).
2. **Tabs**: granted one by one. A cluster is a heading only; nothing is granted per cluster.
3. **Sub functions and items**: inside a tab, each sub function is granted on its own, and access can be
   narrowed to items (the 20 Dokyu services, the 10 Tulong programs, the 15 ID types).
4. **Actions**: per item. View, plus the tab's own actions (Dokyu and Tulong: Process, Approve, Release).

Rules:

- Any action also gives View. Removing View removes the rest.
- Balita & Events, App content, Directory, Access control and System settings hold no barangay data, so a
  barangay scope does not narrow them.
- The Super Admin always has everything and cannot be edited.
- Nobody reaches the portal without signing in. Only the Super Admin can view the portal as someone else.
- Search returns only pages and records the person can open.
- A person only sees their tabs in the sidebar and their sub functions as pills; a typed address they were
  not given goes to "No access".
- Table rows are limited to the person's barangays and, for Dokyu, Tulong and Digital ID, to items they can View.
- A person with only View sees no action buttons.
- On a queue, each step needs its action on that record's item: Process to start or mark ready, Approve to approve
  or reject, Release to release, Verify for residents, Respond for incident reports (`core/workflow.ts`).
  A step the person lacks is shown disabled, with the missing action named.

**This is not security yet.** The checks run in the browser against sample people. A real deployment must
enforce the same rules on a server, with sign-in, before any real resident data is shown.
