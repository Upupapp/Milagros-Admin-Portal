# Record pages

A list row that stands for a record opens a page of its own at `/<tab>/<sub>/<id>`. One component
(`pages/record-page.ts`) draws them all from a spec in `core/records.ts`: a banner, a progress strip when the
record has stages, Details and Activity tabs, and a "Next step" card. Statuses are the ones the list already uses.

| List | Stages | Steps (action needed) |
|---|---|---|
| Sakuna › Incident reports | New → Acknowledged → Closed | Acknowledge, with who is responding (Respond); Add an update; Close, with what was done |
| Sakuna › Evacuation centres | Standby, Open, Full | Open, with why; Update how full it is (0 to 100); Mark as full; Reopen; Close (Respond) |
| Sakuna › Advisories & alerts | Draft → Sent | Send it now, typing SEND to confirm (Publish). A sent advisory cannot be taken back |
| Payments › Transactions | Pending → Paid, or Refunded | Mark as paid, with the official receipt number (Reconcile); Refund, with a reason (Refund) |
| Payments › Reconciliation | Matched, Unmatched | Record what the unmatched payment was (Reconcile) |
| Dokyu › Release & pickup | Mark to Release → Released | Release, naming who received it (Release on that service) |
| Tulong › Payouts | Approved → Mark to Release → Released | Mark to release (Process); Record the payout, naming who received it (Release on that program) |
| Notifications › Delivery log | none | Read only |
| Support › Problem reports | New → Replied → Closed | Reply, with the message (Reply); Close (Close) |
| Support › Privacy requests | Pending Review → Under Verification → Released | Confirm identity (Reply); Record what was done, or Decline with a reason (Close) |

Rules:

- The queue's side panel never moves a record. It shows what is next and opens the record's page, where the
  checks and the questions are.
- A step that changes something for a resident asks for the detail first: who responded, why, who received it.
- A new record always starts at its first stage. An advisory is written as a draft, with its message, and sent
  from its own page.
- The list shows the same status and values as the page. A release or payout shares its status with the
  request, so the request page agrees.
- A record outside the person's barangays or items does not open; a list they cannot open sends them to
  "no access". A step they lack the action for is disabled and named.
- Where the record is about a resident or a request the person can open, the page links to it. These record pages are
  sample data, so an API build does not open them (Not found, `sampleOnly` in `core/guards.ts`; owner, 23 Nov 2026: sample
  data is never passed off as live). Before that they opened under `<app-sample-notice>` and linked to neither, since the
  resident and request pages read the server, which has none of those records (FE-39, 20 Nov 2026).
- The dashboard's "Needs action" list and My work queue open the record itself: a request, a resident's
  verification, or an incident.

Residents and Digital ID have their own purpose-built pages (`docs/RESIDENTS_AND_ID.md`); so do requests and
services (`docs/service-builder/07-user-flows.md`).

## Still an edit form, on purpose

Settings and content rows open the edit form, which is their next step: services, fees, requirements, programs,
windows, hotlines, payment methods, categories, posters, welcome screens, app text, templates, office hours,
FAQ, data retention. Balita posts, events, banners, offices and officials are cards with an edit form. A role has a page
of its own (Access control › Roles). Barangays, status labels, branding and the audit log are read only.

## Not built

- Incident photos and the resident's location map.
- Nothing is charged, refunded or sent for real.
