# Roles: by office and position

Access control › Roles lists a ready-made role for each office and position of a Philippine municipality and its
barangays. Giving a person a role sets their title, their tabs, sub functions, items and actions, and whether
they see the whole LGU or one barangay. It can be adjusted afterwards on the person's page in Admin users (What they can do).

Code: `src/app/core/roles.ts` (the list), `pages/roles.ts` (the list page), `pages/role-page.ts` (one role and
"Give this role"), `AccessService.applyRole`. What each built-in role opens under Administration, and with which actions, is a table in
`core/administration-rights.spec.ts`; change it together with a role.

## One page per person (owner, 18 Dec 2026)

Everything about one staff member is changed from their page in Access control › Admin users: role, barangays,
what they can do, emergency contacts, offices and relief reviews, plus See the portal as and Put back.
For someone who can open Admin users, Permissions is not a menu item: What they can do, the contacts area and their
offices open from a person (Offices says "Comes with the role" or "Different from the role"). Admin users has no Office assignments tab
since 19 December 2026 (option A, below). Anyone who can open Permissions but not Admin users keeps the Permissions tabs.

## Offices are on the role (owner, 19 Dec 2026, option A)

- **Roles › Offices** (`RoleOfficesEditor` in `pages/live/role-parts.ts`): for each Sakuna section the role opens whose
  records belong to offices (Command & response, Advisories & alerts, Damage & needs, Reports & executive, Evacuee
  monitoring, Relief & logistics), whose records its people see: its own office (the default), every office, offices
  chosen by hand, or no office. The tab shows on every role (owner, 19 Dec 2026); on one with no Sakuna page it says so and
  opens What it can do. New role has the same step,
  between What it can do and Emergency contacts. The backend keeps it on the role (`offices`, Milagros-Backend,
  19 Dec 2026); changing it needs Grant on Permissions, as everything else a role gives does. Grant on Roles alone changes nothing.
- **Giving the role sets them, the same everywhere** (owner, 19 Dec 2026, "make sure all is centralized"). Admin users,
  Create staff account and moving people off a deleted role all call `setUpFromRole` (`core/office-fill.ts`): in the
  sections the role sets, the person's offices become the role's; a role that sets its emergency contacts replaces the
  person's contacts area. Back to the role only fills what is empty. Evacuee monitoring and Relief & logistics
  are set only when the Super Admin gives the role (the server's rule).
- **One preview of what a role gives** (`RoleGives`, `pages/live/role-gives.ts`) on Create staff account and a person's
  Change role: what they can do, offices and emergency contacts, as three cards.
- **One name per Sakuna section** on every Access control page (`DOMAINS[].label`): Incident reports, Advisories &
  alerts, Damage & needs, Reports, Evacuees, Relief & logistics. The access item keeps its own name in grants.
- **A role that sets no offices shows what the server gives** for it (Milagros-Backend `rulingOffices`): the MDRRMO
  roles show their own office, and every office for Damage & needs.
- **One person who differs** is changed on their page (Offices › Change), which opens the office page for that person.
  Warehouses, receiving centres and disasters stay set per person there.
- **Deleting a role** (owner, 19 Dec 2026): any role can be deleted, built-in ones too. If people hold it, the dialog
  asks which role they get instead and moves them first. A deleted built-in role stays deleted across restarts and can
  be put back from Deleted built-in roles, under the list.

## Roles carry the access (owner, 18 Dec 2026)

- **Everything a role gives is set on the role** (owner, 18 Dec 2026 evening, option B). Roles (`pages/live/roles-live.ts`):
  the list on the left; the chosen role on the right with tabs, Details, What it can do, Offices (option A, above), Emergency contacts
  (what they can do with contacts, and which contacts: all, or ticked offices and barangays) and People, and one Save.
  New role (`pages/live/role-new.ts`) is five steps: Details, What it can do, Offices, Emergency contacts, Review. The parts are
  shared (`pages/live/role-parts.ts`, `pages/live/grant-editor.ts`, whose sections open in place). The backend keeps
  which contacts on the role (`contacts`, Milagros-Backend, 18 Dec 2026). Saving changes the role for people given it
  from then on; the people who already hold it keep their access ("only new people get it").
- **Creating an account picks a role.** Create staff account asks for name, email, role and barangays; the account
  starts with the role's access and lands on the person's page.
- **A person can differ from their role.** Their page says "Comes with the role" or lists what was added or taken away
  there, with **Back to the role** to undo the differences.
- **The role fills the rest.** Giving a role (on creating, changing the role, or Back to the role) fills the
  person's Sakuna office assignments from the role's office, and their emergency contacts area from the role's
  contacts (or, when the role sets none, its office and their barangays), only where none is set (`core/office-fill.ts`). Office assignments has "Fill N from their roles" for
  people given a role before this.
- **What the contact actions mean** is on the role's Emergency contacts tab, beside each tick box (it was the Roles ›
  Emergency contacts table, removed because it repeated the editor).
- **Access the portal no longer lists** is taken off by itself on the next save, and named in the review.
- **History.** Access control › Audit log has no tabs: choices for the days, for personal files and for views, and Who and
  Record filters. One press on a row opens that record's whole history (`/access/audit-log/history`; an emergency contact
  opens its own history page).

The law behind each position (below) is kept here and in the role's Legal basis field; it is not shown on the role
(owner, 18 Dec 2026), because staff do not need it to work.

## What comes from a source

| What | Source |
|---|---|
| Municipal positions the law requires: mayor, vice-mayor, sangguniang bayan members, secretary to the sanggunian, treasurer, assessor, accountant, budget officer, planning and development coordinator, engineer/building official, health officer, civil registrar | Local Government Code (RA 7160), Sec. 443(a). https://chanrobles.com/localgov3.htm |
| Municipal positions the mayor may appoint: administrator, legal officer, agriculturist, environment and natural resources officer, social welfare and development officer, architect, information officer | RA 7160, Sec. 443(b), same page |
| Barangay positions: punong barangay, seven sangguniang barangay members, sangguniang kabataan chairman, barangay secretary, barangay treasurer; and the lupong tagapamayapa | RA 7160, Sec. 387, same page |
| Positions created by later laws: Local Disaster Risk Reduction and Management Officer (RA 10121), PESO Manager (RA 10691), Disability Affairs Officer (RA 10070), Tourism Officer (RA 9593), Agricultural and Biosystems Engineer (RA 10915) | Civil Service Commission, "QS for Department Head and Assistant Department Head positions created under Special laws: Municipalities" (2023). https://www.csc.gov.ph/phocadownload/userupload/irmo/mc/2023/ANNEX-C-3-MUNICIPALITIES-QS-for-DH-and-ADH-found-in-special-laws-11.01.2023.pdf |
| The offices of the Municipality of Milagros (24, named without their heads) | https://milagrosmasbate.gov.ph/department-offices/ read on 3 October 2026 |

Office names are written as the LGU writes them. Where the LGU lists an office whose head has no title in the
law, the role is called "Head, <office>" rather than given an invented title.

## What does NOT come from a source

**Which tabs each position opens in this portal.** The law says what an office is for, not what it may do in an
app. The mapping in `roles.ts` is a proposal for the LGU to confirm. The reasoning, briefly:

- A frontline office opens the services that are its own: the Civil Registrar the civil registry documents, the
  MSWDO every Tulong program, the Senior Citizen ID and the two certified copies Dokyu offers (owner, 17 Nov 2026), the Treasurer payments and the tax documents, the
  MDRRMO all of Sakuna, the PESO the livelihood programs, the PDAO the PWD registration, the barangay its six
  barangay documents and its own residents. Since 26 Dec 2026 the punong barangay and the barangay secretary also start
  and send the damage report of their own barangay; the MDRRMO checks and approves it. Of a disaster's dead, injured and
  missing, the MDRRMO records and its head approves the list, the Municipal Health Officer checks the dead and the injured,
  the MSWDO head the missing. The MSWDO head also approves relief for the MSWDO's own relief operations, such as a list of
  families that is approved once.
- Owner, 7 Dec 2026: Dokyu › Requirements & forms became the Requirements tab of Services (the Services catalogue sub
  function, shown as Services), so the Civil Registrar roles hold Services catalogue in its place and nobody loses a page.
- **The head of an office decides; its staff do the work up to the decision.** A staff role is the head's role
  without Approve, Refund, Publish, Grant, Revoke, Suspend, Issue and Close, except where an owner ruling lets the
  staff keep one (`staffKeeps` in `roles.ts`; see "Owner rulings of 18 November 2026" below).
- Every role opens Dashboard › Overview with View (Kim, 26 Dec 2026: "everyone should have their dashboard"). The page counts
  only the areas, items and barangays the person's own access holds. The backend brings everyone who already has some access
  up to it once, also people with a role staff made or none (`role-rulings.ts`, `everyone_overview`).
- A barangay role sees only its own barangay. It keeps the barangays the person already had, and otherwise
  starts with none, to be chosen on the person's page in Admin users (Barangays).
- The Municipal Administrator sees every tab and manages access. The Mayor sees every tab, view only.
- Three roles are for positions the LGU does not list as offices: the Municipal Information Officer, the
  Tourism Officer and a Data Protection Officer (RA 10173). The page marks them as not on the LGU's list.
- Offices with nothing of their own in the app yet (for example the Agricultural and Biosystems Engineer) get
  the least: they can read Balita.

## Dokyu: the MSWDO processes the two certified copies (owner, 17 November 2026, FE-19)

Owner decisions of 17 November 2026:

1. Dokyu offers two services only: the Certificate of Live Birth (certified copy) and the Death Certificate (certified
   copy) (items "Live Birth copy" and "Death Certificate copy"). The other 19 stay in the catalogue, switched off, with
   their history; the Super Admin can switch one back on. Nothing is deleted.
2. MSWDO staff process these two requests. The issuing office stays the Municipal Civil Registrar's Office on the
   request, the catalogue, the chat and the resident's screens.

In `roles.ts` the MSWDO roles open Dokyu › Request queue and Release & pickup with these two items added beside the
Senior Citizen ID: the Municipal Social Welfare and Development Officer holds View, Process, Approve and Release; MSWDO
staff hold View, Process and Release (no Approve, as in Tulong, where the head approves). Since 18 November 2026
MSWDO staff approve too, for now (below). The Civil Registrar roles keep
every civil registry item, these two included. The backend's built-in roles give the same (BE-12). Because the chat
follows the request's item, MSWDO staff answer these requests' chats and can change the Civil Registrar's quick replies,
under the rule below.

In the sample-data build, MSWDO Staff 2 holds View, Process, Approve (since 18 Nov 2026) and Release on the two items (Tawad and Bacolod), and a
sample MSWDO Head (the whole LGU) holds the head's role, Approve included. Every sample Dokyu request, payment, pickup,
chat and work-queue row is for one of the two services.

## Owner rulings of 18 November 2026 (FE-26)

1. **Problem reports: the MIO closes them.** Support › Problem reports, filed from the app's Report a Problem. The
   Municipal Information Officer (`information`) and its staff (`information-staff`, "Content editor") hold View, Reply
   and Close on Problem reports; Help & FAQ stays View and Reply. Closing needs a short closing note, which the
   resident sees in the app (Help & Support › My reports) and gets as a notice; the server closes a report only after a
   reply. The Super Admin keeps it. There is no reopen: the backend has none, and the ruling did not ask for one.
2. **MSWDO approvals: anyone in the MSWDO, for now.** "Anyone can approve for now, but it should be head only later."
   MSWDO staff (`mswdo-staff`) keep Approve on every Tulong item and on the Dokyu items the MSWDO works (Senior Citizen
   ID and the two certified copies), so they can Approve and Reject as well as Flag a requirement, Mark to release and
   Release, which they already could. Becoming head only later is open item 16 in `PENDING.md`.

Both are in `roles.ts` (`staffKeeps`; `MSWDO_STAFF_KEEPS`), and the backend brings people who already hold these
roles up to them once (Milagros-Backend `role-rulings.ts`).

## MDRRMO: incident response and advisories (approved by the owner, 19 Nov 2026)

**Status: approved by the owner, 19 Nov 2026** (proposed 17 Nov 2026 in the commit "PROPOSED (owner approval pending):
MDRRMO roles cover incident response and advisories", with the Evacuee monitoring view and print of FE-29). Why: QA-04 found that the MDRRMO
could not see a single incident report the app files, could not compose an advisory, and could not edit the hotlines the
app shows, although every app screen names the MDRRMO as the office that responds.

The MDRRMO roles keep what they had (Incident reports, Hotlines, Evacuation centres and Advisories & alerts with View,
Respond and Publish; Notifications › Broadcasts and Delivery log with View and Send; Dashboard › My work queue; the whole
LGU) and add, using only the actions those sub functions already define:

| Sakuna sub function | Local Disaster Risk Reduction and Management Officer (`mdrrmo`) | MDRRMO staff (`mdrrmo-staff`) |
|---|---|---|
| Command & response (the incident reports the app files) | View, Edit, Verify, Dispatch, Respond, Close | View, Edit, Verify, Dispatch, Respond |
| Advisories & alerts (added to View, Respond, Publish) | Edit advisory, Review advisory, Approve advisory, Send advisory, Manage advisory targeting, Record outreach, Manage advisory followup | Edit advisory, Review advisory, Manage advisory targeting, Record outreach, Manage advisory followup (and no Publish) |
| Coordination directory (the hotlines the app shows) | View, Edit coordination contacts, Verify coordination contacts, Publish coordination contacts, Revoke coordination contacts, Report contact availability, View coordination private, View coordination audit | View, Edit coordination contacts, Verify coordination contacts, Report contact availability, View coordination private, View coordination audit |
| Centre profiles (the centres the app lists) | View, Edit centre profiles, Share centre profiles, View centre private, View centre history, Import centre profiles | View, Edit centre profiles, View centre private, View centre history, Import centre profiles |
| Centre readiness (the MDRRMO approves a centre's readiness) | View, View readiness private, Prepare centre readiness, Submit centre readiness, Approve centre readiness, View readiness history | View, View readiness private, Prepare centre readiness, Submit centre readiness, View readiness history |

As everywhere else, the head decides and the staff do the work up to the decision: the staff role leaves out Close,
Publish, Approve advisory, Send advisory, Publish and Revoke coordination contacts, Share centre profiles and Approve
centre readiness (`DECIDING` in `roles.ts`). Centre configuration, Relief & logistics, Damage & needs, Barangay
preparedness and Reports & executive are not added: nothing in the code names them as the MDRRMO's own work. (Since then
the head gained Reports & executive, 19 Nov 2026, and Damage & needs, 21 Nov 2026; see below.)

**Evacuee roster (owner, 18 Nov 2026, FE-29): "MDRRMO may print the evacuee roster."** Both MDRRMO roles also open
Sakuna › Evacuee monitoring with **View, View evacuee needs and Export reports** (`MDRRMO_EVACUEE_ROSTER` in
`roles.ts`). That is what the family registry, Evacuee family profiling's roster download and its Print roster button
need (`docs/ACCESS_MODEL.md`), and nothing more: no Register evacuees, Manage or Receive evacuation, or Record evacuee
assistance, so they write nothing on an evacuee record. Export reports is not a deciding action, so the staff hold it too.

**Disasters (owner, 19 Nov 2026, Sakuna restructure step 2):** the MDRRMO head starts, changes and closes disasters
(**Manage disasters**, an action the backend registers on Reports & executive), so the head alone also opens Sakuna ›
Reports & executive with **View and Manage disasters** (`headLines` in `roles.ts`). The staff role gets neither.
The scope is the person's own (the whole LGU for the sample MDRRMO people). "View evacuee needs" is an action the backend
registers; `roles.ts` lists it in `SERVER_EVACUEE_ACTIONS`. The backend brings people who already hold an MDRRMO role up
to it once (`role-rulings.ts`, ruling `mdrrmo_evacuee_roster`) and assigns them the MDRRMO office for Evacuee
monitoring, the office the evacuation registry records families under. The whole section, this included, is approved by
the owner, 19 Nov 2026.

**Historical imports (Kim, 20 Nov 2026):** bringing existing records in from an Excel or CSV file is an action of its own:
**Import residents** (Residents › Resident registry), **Import past records** (Tulong, per programme) and **Import records**
(Sakuna: past disasters, incident reports and evacuee lists). The MSWDO head holds Import past records on every Tulong
programme and the MDRRMO head holds Import records on Reports & executive (`headLines` in `roles.ts`); their staff do
not. No other role has them; the Super Admin has every action, and Access control can give them to others.

Command & response, the Coordination directory, Centre profiles and Centre readiness, and the advisory actions, are
registered by the backend (`src/modules/access/section-permissions.ts` in Milagros-Backend), not by `nav.ts`.
`roles.ts` lists them in `SERVER_SAKUNA_SUBS` and `SERVER_ADVISORY_ACTIONS` so a role can name them.

**Office assignments are separate.** The command queue, the advisory registry and the evacuee registry show only
records of the offices assigned to the person (the role's Offices, or Offices on their page in Admin users; the server's
`command-office-access`, `alert-office-access` and `evacuation-office-access` rows). The backend gives the MDRRMO office
with an MDRRMO role (BE-14 for advisories and Command & response, BE-22 for Evacuee monitoring); anywhere else an
administrator assigns it there. That office is given automatically, not locked: a Super Admin can still remove it from a
person on their page in Access control › Admin users (Offices; owner, 19 Nov 2026), and the person then sees no records
of that office there.

In the sample-data build the sample MDRRMO Head and MDRRMO Staff 1 (the whole LGU) hold these two roles.

## Owner rulings of 21 November 2026: the MDRRMO's damage figures and hotlines

1. **The MDRRMO head gets Sakuna › Damage & needs.** The Local Disaster Risk Reduction and Management Officer (`mdrrmo`)
   opens Damage & needs with **View, Validate assessment, Consolidate assessments and Export reports**
   (`MDRRMO_HEAD_DAMAGE` in `roles.ts`, a `headLines` line). No Edit assessment or Submit assessment: filling in an
   assessment is field work. MDRRMO staff get none of it. Before this, the head's SitReps said damage and affected people
   were "Not available" (in the PDF too), a disaster had no Affected people tab for the head and the disaster cards showed
   "–" for families affected. The server also reads damage assessments only for the offices assigned to the person
   (`damage-office-access`), and an assessment is filed under whichever office its author was assigned (the Super Admin
   picks any), so the backend gives holders of the head role every office there: the head consolidates the
   municipality's assessments. That is the one office assignment that is not the role's own office only; nobody else's
   changes. A Super Admin can still narrow it on the person's page in Access control › Admin users (Offices). Consolidate assessments also lets
   the head see the named farmers and fisherfolk on a disaster's Affected people page, as every municipal holder of it does.
2. **Every MDRRMO person can edit the hotlines.** "All of the mdrrmo should be able to edit the hotlines." The MDRRMO roles
   already held the Coordination directory actions (head and staff: Edit, Verify and Report contact availability; the
   head alone also Publish and Revoke), but the server lists and changes contacts only inside a directory scope, which
   only a Super Admin assigned, so nobody in the MDRRMO could edit them. The backend now gives every holder of the
   `mdrrmo` and `mdrrmo-staff` roles a whole-LGU directory scope with the role (once for those who already hold it, and
   whenever the role is given). A scope a Super Admin already set for the person is kept as it is, never replaced.
   Publishing and revoking a contact stay the head's. Anyone else given the Coordination directory actions still needs a
   Super Admin to assign a scope, and the Hotlines and Coordination directory pages say so.

In the sample-data build the sample MDRRMO Head holds Damage & needs too; MDRRMO Staff 1 does not. That build's Hotlines
page has no directory scope; both MDRRMO people already edit it there (any action beyond View on Hotlines).

## Owner ruling of 15 December 2026: the MDRRMO has all of Sakuna

"MDRRMO should have full access of sakuna features." The owner chose: the head everything, the staff everything but the
deciding actions. Both roles now open every Sakuna page: Incident reports, Hotlines, Evacuation centres, Advisories &
alerts, Barangay preparedness, Command & response, Evacuee monitoring, Relief & logistics, Damage & needs, Reports &
executive, the Coordination directory, Centre profiles, Centre readiness, Centre configuration, Evacuation planning and
Centre administrative review (`MDRRMO_SAKUNA` in `roles.ts`). This replaces the narrower grants above (18, 19 and 21 Nov).

- The **head** (`mdrrmo`) holds every action on those pages.
- The **staff** (`mdrrmo-staff`) hold every action except the deciding ones (`DECIDING`), as since 19 Nov: Publish,
  Close, approving and sending an advisory, publishing and revoking a contact, sharing a centre profile, approving a
  centre's readiness, and, added now, Approve relief, Validate and Consolidate assessments (consolidating also lets the
  backend start or close a disaster), Manage disasters (start, change or close a disaster), Close improvements, and Decide and Revoke administrative review.
- Left out: the two sample tools (Sample arrival, Sample checkout), which are for testing, not Sakuna work.
- Some pages also need an assignment that a role does not carry: a centre's manager or MDRRMO designation (readiness
  and configuration), and a relief warehouse. A Super Admin assigns those. The backend gives holders the MDRRMO office
  for relief and reports, and every office for damage assessments, as for the head on 21 Nov (`role-rulings.ts`, ruling
  `mdrrmo_full_sakuna`).

In the sample-data build the sample MDRRMO Head and MDRRMO Staff 1 hold these two roles.

## No planning officers (Kim, 27 December 2026)

"Do we need planning officers? Remove them" and "give move approvals to the civil registrar". The two roles of the Municipal
Planning & Development Coordinator's Office are gone. The office stays in `OFFICES` (`officeOnly`), because it is one of the
offices the LGU lists and residents deal with it; nobody signs in to the portal for it. The Municipal Civil Registrar and the
Civil Registrar staff approve moves in and out of a barangay, as they do births and deaths. Backend ruling
`moves_to_civil_registrar` brings people who already hold those roles up to it.

## Request chat (FE-12)

Request chat adds no action to any role. A role that works a Dokyu or Tulong item (Process, Approve or Release) answers
the residents' chats on that item's requests; a role with View only reads them; a barangay role reads, but does not
answer, the chat of a service the municipal office handles. A role changes an office's quick replies and automatic reply
when it works a service that office handles itself. See `docs/ACCESS_MODEL.md`.

## Rules

- Giving a role **replaces** the person's access, so it needs both Grant and Revoke, and a second click.
- Nobody gives a role to the Super Admin or to themselves.
- A test checks that every role names only tabs, sub functions, items and actions that exist
  (`sweep.spec.ts`).

## Where the code differs from this page (checked 8 November 2026; MDRRMO lines updated 18 November 2026)

Which office gets what is for the owner and the LGU to decide (PENDING.md item 13).

- **The MDRRMO opens all of Sakuna (owner, 15 Dec 2026).** See the section above. The two sample tools (Sample arrival,
  Sample checkout) are left out on purpose.
- **Command & response in API builds.** The backend's list decides there. Until it re-vendors `roles.ts` with the
  proposal, only the Super Admin has Command & response, unless someone is given it on their page in Access control › Admin users.
- In the portal's `roles.ts` (the sample-data build and the role pages), the Mayor, the Municipal Administrator and
  the unlisted View-only auditor get View on every Sakuna sub function, Command & response included. No role gets
  an action there.
- In API builds, Access control › Roles works on the backend's roles (`GET /staff/roles`): the list, one role with its tabs
  (`/access/roles?id=<key>&tab=…`, `pages/live/roles-live.ts`) and New role (`/access/roles/new`). Only the sample-data build
  still shows the portal's own list and `pages/role-page.ts`.
- A role is a preset (owner, 18 Dec 2026): changing it changes nobody who already holds it. After a save its page offers to give
  it to them again, never by itself.

## Not covered

- The lupong tagapamayapa has no role: nothing in the app belongs to it.
- Editing roles in the sample-data build: there they come from `roles.ts`. The live portal edits the backend's roles, so a new
  built-in position goes into `roles.ts` and into the backend's copy of it.
- The Municipal Legal Officer and Municipal Architect (Sec. 443(b)) have no role: neither is on the LGU's list
  and nothing in the app belongs to them.
