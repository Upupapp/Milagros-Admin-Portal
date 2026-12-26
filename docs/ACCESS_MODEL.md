# Access model

Owner's rulings, 2026-10-03. Enforced by the backend's access engine (`GET /staff/me`); shown by
`src/app/core/access.ts`, tested in `access.spec.ts`, `access-api.spec.ts` and `layout/shell.spec.ts`.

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
- The staff Sakuna FAQ (`/sakuna/faq`, FE-17) is guidance, not a sub function: it opens for, and is listed in the sidebar
  and search for, anyone who can open any Sakuna page (`canOpenSakunaFaq`), and grants nothing.
- **Printing a Sakuna list (FE-27)** gives nothing new: the Print button sits on the page and prints only the rows that page
  read for the person (Evacuation centres, Hotlines, the Coordination directory, Advisories & alerts). A centre's evacuee
  roster (Evacuee family profiling) names people, so its Print roster button follows the roster download's own rule:
  "Export reports" and "View evacuee needs" on Evacuee monitoring, under the person's own account. A printed roster and the
  directory say "confidential" at the foot of every page. Printing is not recorded on the server. Owner, 18 Nov 2026
  (FE-29): the MDRRMO roles hold exactly these, with View, and no write action on evacuee records (`docs/ROLES.md`); the
  server also needs the person to have an evacuation office (the backend gives MDRRMO holders the MDRRMO office; a
  Super Admin can still remove it on the person's page in Access control › Admin users, under Offices, owner 19 Nov 2026).
- **Closing a problem report (FE-26, FE-29)**: whoever holds Close on Support › Problem reports closes a new or a replied
  report, with a closing note (5 to 500 characters) the resident reads on the report. With no reply yet the note is the
  only answer they get, so the dialog says so and the server refuses a close without one (`VALIDATION_FAILED` on `note`).
- The sidebar may group sub functions for display, never for access (Sakuna v2; Residents, owner 23 Nov 2026:
  Resident registry, Verification = Verification queue, Rejected & appeals and Duplicate accounts, Households = Households
  and Household vulnerability, Barangay updates; `core/resident-groups.ts`). A group's tab shows only for a sub the
  person can open, its entry only when one tab shows, and grants still name each sub function (Access control ›
  Permissions adds "in the sidebar: Verification › Duplicates").
- A person only sees their tabs and sub functions in the sidebar; a typed address they were
  not given goes to "No access", which names the page, opens it once it is given ("Check again"), and lists the pages they
  can open. A section's own address (`/access`) opens the first page of it they may open. An address the live portal has
  no page for says "Not found", for everyone.
- Table rows are limited to the person's barangays and, for Dokyu, Tulong and Digital ID, to items they can View.
- A person with only View sees no action buttons.
- A list that names a request (Payments › Transactions) links it only when the person can open that request: its
  queue, View on its item, its barangay in scope (`canOpenRequest`, the request page's own check). A cashier sees
  every payment in scope, but the reference of a request for another office's item is plain text (FE-18).
- On a queue, each step needs its action on that record's item: Process to start or mark ready, Approve to approve
  or reject, Release to release, Verify for residents, Respond for incident reports (`core/workflow.ts`).
  A step the person lacks is shown disabled, with the missing action named.

**Who decides (A1, 4 Oct 2026).** With the backend configured (API mode: `npm start` and `npm run build`, the
`consolidated` configuration), the server's access
engine is the authority. The portal signs in with `POST /auth/sign-in` (backend 1.1; mock password auth today) and signs out with
`POST /auth/sign-out`, which revokes that session on the server. It loads the person's
grants tree and sidebar from `GET /staff/me`, and the server refuses any call outside them (`403 NO_ACCESS`,
`MISSING_ACTION`, `OUT_OF_SCOPE`). `core/access.ts` only reads what the server sent to decide what to *show*:
the sidebar's tabs and sub functions (`personFromServer`, `tabsFromSidebar`), the barangay limit from each
sidebar entry's `visible_barangays`, and which buttons appear (`can`). View-as goes through
`POST /staff/view-as/:id` and the `X-View-As` header, so the server applies the viewed person's access and
audits the real actor. The view changes as a whole or not at all: the header follows only once that person's access has
arrived, and until then the page and its calls stay one's own. Going back is at once, also without a connection. A reload
goes on with the same view and isn't logged as a new one. When that person's account is gone, the view ends by itself and the
top line says so (26 Dec 2026).

**Staying signed in (A3).** Access tokens last 12 hours. The portal keeps the single-use refresh token from
sign-in and renews with `POST /auth/refresh` a minute before expiry, or when a call answers 401. Concurrent calls
share one refresh (`ApiClient.refreshOnce`), then retry once with the new token; a refresh token sent twice would
close the session (REFRESH_REUSED). A refresh the server refuses signs the person out; one without an answer (a dropped
connection, the server restarting) fails only the call that asked for it, and the next call asks again. That renews the
session only when the first request never reached the server: when just its answer was lost, the token is already spent,
the server closes the session (REFRESH_REUSED) and the person signs in again. Both tokens stay in sessionStorage for the
browser tab.

- **Tabs the portal opens use `noopener`.** A tab opened with an opener (for example `window.open('about:blank')`
  and `opener = null` afterwards) gets a copy of this tab's sessionStorage, and with it the tokens. The copy is made
  when the tab opens and outlives sign-out. Open new tabs with `openInNewTab()` (`src/app/core/new-tab.ts`), a
  `noopener noreferrer` link, so the new tab starts with an empty sessionStorage.
- **Originals open in the original viewer** (`public/original-viewer.html`, `core/original-viewer.ts`): command and
  damage evidence PDFs and request PDFs. The viewer is a noopener tab that gets the checked bytes over a same-origin
  BroadcastChannel, once, for its own nonce. It clears itself on sign-out (including an expired or revoked session),
  on any change of the person's access, and when no portal tab that opened it has been heard from for 60 seconds.
  Nothing about it is stored.
- **Images open in a pop-up on the page** (`<app-image-viewer>`, `pages/image-viewer.ts`; tester, 14 Dec 2026), never
  a new tab: command and damage evidence images (and a file whose type is not known until it is read). The bytes are
  checked first, as for the viewer; the pop-up holds their object URL only while it is open and revokes it on close,
  on sign-out and on any change of the person's access. Request requirement images show in `<app-file-preview>`, a
  pop-up of its own.
- **A failed file fetch shows its signed link in Chrome's console.** When the fetch of a signed file link fails
  (404, 503), Chrome itself logs "Failed to load resource" with the link. The portal cannot stop that. The link is
  short-lived (`FILES_URL_TTL_S`, 300 seconds by default), is asked for again on each open, and is not stored
  (`src/app/core/files-api.ts`).

**Access changes apply while signed in (A2).** In API mode the portal asks `GET /staff/me` again every 5 minutes
and when the browser tab gets focus (at most once in 30 seconds), with the view-as person when viewing as. It also asks as
soon as the bell brings a notice that the person's access was changed. A change the Super Admin made shows without a
reload: the sidebar and buttons follow, and a page the person may no longer open sends them to the no-access page, which
says that their access was changed. A 401 ends the session as on any call; any other failure keeps the access shown and is
tried again later (`AccessService.refresh`).

**A reload on a weak connection (25 Dec 2026).** A saved sign-in is checked with `GET /staff/me` before any page opens
(`AccessService.ready`). A refusal sends the person to sign-in. Without an answer in 30 seconds the sign-in is kept and nothing
of it shows: the root says "This page couldn't load. Check your connection." with Try again, and Sign out for a shared
computer (`app.ts`). Going back to the person being viewed has 30 seconds of its own. When the token has to be renewed first,
the 30 seconds end the wait, never the renewal, whose key works only once: Try again joins the one still under way
(`ApiClient.renewed`).

In local mode (the sample-data build: the `production` and `development` configurations, which keep
`environment.ts` with no API address; it is what the Netlify site serves) the same helpers read the sample
people in `access.ts`, with no passwords. That is a demonstration, not security. The default `consolidated`
build never falls back to local mode.

**Default roles.** In API builds the role list in use is the backend's (`GET /staff/roles`, from
`src/modules/access/portal/roles.ts` in Milagros-Backend, vendored from this portal's `roles.ts`). Of the built-in
roles only the two MDRRMO roles grant actions on Sakuna › Command & response (some roles get View only, see PENDING.md
item 13); anyone else needs them given on their page in Admin users. `roles.ts`
gives the MDRRMO roles it (proposed 17 Nov 2026, approved by the owner, 19 Nov 2026), with the Coordination
directory, Centre profiles, Centre readiness, the advisory actions and the Evacuee monitoring roster view and print
(`docs/ROLES.md`); the backend vendors `roles.ts` and applies it (BE-14, BE-22). Owner, 21 Nov 2026: the MDRRMO head also
opens Damage & needs (View, Validate assessment, Consolidate assessments, Export reports), and the backend gives every
MDRRMO role holder a whole-LGU Coordination directory scope with the role, never replacing one a Super Admin set. See PENDING.md item 13. Which office gets what is an owner and LGU decision.

## Request chat (FE-12, owner decisions of 12 November 2026)

Each Dokyu request and Tulong application has one chat with its resident. It adds **no grantable action**: the chat
follows the request, as the backend decides it (BE-10, `src/modules/request-chat/offices.ts` in Milagros-Backend).
The portal shows it with the helpers in `core/access.ts` (`canOpenChats`, `canReadChat`, `canReplyChat`,
`canManageChats`, `CHAT_REPLY_ACTIONS`).

- **Read:** whoever can open the request reads its chat: its queue (Request queue or Applications), View on its item,
  its barangay in scope. The Chat tab is on the request's own page; the inbox (`/chats`, the chat icon beside the work
  queue bell) lists only those requests.
- **Reply:** a working action on the item: Process, Approve or Release. View alone reads without a message box, as View
  alone shows no action buttons anywhere. Barangay staff read, but do not answer, the chat of a service the municipal
  office handles (the request's own "wrong level" rule). In API builds the server's `can_reply` decides what is shown,
  and it refuses a reply with `403 MISSING_ACTION` or `WRONG_LEVEL`.
- **The office's read marker** moves only for someone who can reply; the resident sees it as "Read".
- **Chat settings** (`/chats/settings`): an office's quick replies (at most 30) and its after-hours automatic reply are
  read with View on one of the office's items and changed with a working action on a service the office handles itself
  (every service of an office that handles none at the municipal level, such as the Barangay Hall). In API builds the
  list of offices comes from the server (`GET /staff/chat-quick-replies`, `offices[].can_edit`).
- Staff are shown to the resident by their role label, never their name. The office hours behind the automatic reply
  are a sample until someone saves the hours the LGU confirmed.

### Incident report chat (owner, 23 November 2026)

A Sakuna incident report a resident filed in the app has the same chat (backend `src/modules/request-chat/incident.ts`,
staff routes `/staff/command-incidents/{id}/chat`). Again no grantable action; the helpers are `canReadIncidentChat`,
`canReplyIncidentChat` and `canReadChat`/`canReplyChat` with `kind` `incident` in `core/access.ts`.

- **Read:** whoever opens the report in Command & response: the sub function and View there. The server adds the
  report's command office, its disaster (when the person has a disaster assignment) and its barangay, and lists or
  opens nothing outside them. The chat is the report's **Chat** screen (`/sakuna/command-and-response/chat/:id`, the
  last of the report's screens); the inbox lists the incident chats that have a message.
- **Reply:** Respond on Command & response. View alone reads without a message box; the server's `can_reply` decides
  what is shown and refuses a reply with `403 MISSING_ACTION`.
- **Chat settings:** the MDRRMO's quick replies and automatic reply, read with View and changed with Respond on Command &
  response. The chat inbox and Chat settings open for these people too (`canOpenChats`/`canManageChats` with
  `incidents`).
- A report staff filed for a hotline or walk-in caller has no resident account and so no chat: the screen says so.
  The chat says "For emergencies call 911": it is for following up the report, not an emergency line.
- **API builds only.** The sample-data build's Command & response is a practice exercise with no resident reports, so
  it has no Chat screen, and the MDRRMO's sample people get no chat inbox there.

### Each chat type follows its service (owner, 23 November 2026)

"Officer accounts that do not have access with sakuna will have no access to sakuna chats too, and do the same for the
dokyu and tulong." A person opens a chat type only with its service (`canOpenChatKind`): Dokyu or Tulong, the queue and
View on at least one item; incident reports, Command & response with View. Without it there are no rows of that type,
no type filter for it, no Chat tab, no office tools in Chat settings, and nothing of it in the top bar's count. In API
builds the inbox also leaves out a row whose item (named by the catalogue) or barangay the person does not open; the
report's chat address needs View on Command & response (`subGuard` with `data.action`). Someone who opens no chat type
gets no chat icon, and `/chats` and `/chats/settings` answer No access, in both builds and when viewing as them.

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

