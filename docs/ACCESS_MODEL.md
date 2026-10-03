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

## Rules added by the sweep of 3 October 2026

- **Changing access needs Grant or Revoke** on Permissions: giving needs Grant, taking away needs Revoke.
  Nobody edits their own access. Only the Super Admin can reset the sample access.
- **A removed person is signed out.** An id that matches nobody has no access; it never falls back to the Super Admin.
- **Editing a row needs an action on that row's item** where access is per item (a service, a program, an ID
  type), or on that sub function elsewhere. Any non-View action on the tab is no longer enough.
- **Export needs the Export action** on tabs that have one (Dashboard, Residents). A report is downloaded only
  from a page the person can open.
- **Every list is limited to the person's barangays and items**, including lists with no barangay or item column
  (Release & pickup, Payouts, QR scan log, Privacy requests, the wallet, Resident IDs). A row about a resident
  belongs to that resident's barangay.
- **A tab opens with at least one sub function.** For tabs granted per sub function, opening a sub function and
  View on it are the same tick.
- **Staff of a service** are chosen in the builder only by someone with Grant; on publish their access is made to
  match exactly, so unticking takes it away. Pausing and resuming never change anyone's access.
- **What a person does while "viewing as" someone** is logged under their own name, with who they were viewing as.

