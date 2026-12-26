# 7. User flows: everything an admin can do with a service

Written from the admin's side. Each flow names the screen and what can go wrong. Statuses and steps follow the
mobile app (`lib/theme/app_status.dart`, `lib/models/service_request.dart`).

## A. Adding a service or program

Start: Dokyu > Services > **Add a service**, or Tulong > Programs > **Add a program**.

| Step | What the admin does | Cases covered |
|---|---|---|
| 1 Start | Picks how to begin | From the form document (Word, PDF with text, or plain text is read; a scan is kept as the source and the questions are typed); copy of a service already made; blank |
| 2 Basics | Name, section or group, office, description | A name already used in the tab is refused |
| 3 Form questions | Checks each question, type, choices, required | Add, remove, reorder steps and questions; "show only when" another answer is chosen; age worked out from a date; a service with no questions |
| 4 Requirements | Documents to attach, one per line | None at all is allowed if there are questions |
| 5 What they get | Dokyu: document, validity, pickup, time, fee. Tulong: cash, goods or a service, and the amount | Free, fixed, or assessed fee; payment methods. Tulong has no payment, ever |
| 6 Who and when | Barangay or LGU handling; age range; barangays; once a year or once only; always open or between dates; slot limit | Any mix; all are optional |
| 7 Staff and decisions | Steps the resident sees; who may Process, Approve, Release; rejection reasons | No staff ticked: Super Admin only |
| 8 Review and publish | Reads the summary and the phone preview | **Publish** only when every check passes, including ones from earlier steps |

**Save as draft** is on every step once the service has a name. A service that is already live has no draft:
it changes only by publishing a checked new version, and a paused or archived one stays paused or archived.
Changing a service needs the Approve action on it; choosing its staff (step 7) needs Grant under Access control.
A question can depend only on an earlier "choose one" question; a broken link stops the publish and says which.

On publish the service joins its catalogue, search, and the item list in Permissions, and the ticked staff are
given it together with the queue and catalogue sub functions.

## B. Looking after a service (its own page, `/services/<key>`)

Tabs: Overview, Form, Requests, Staff, History.

| Action | Result |
|---|---|
| Continue the draft / Change it | Opens the builder with everything filled. Publishing a change to a live service makes the next version; requests already filed keep theirs |
| Pause new requests / Resume | Stays listed, takes no new requests; filed requests carry on |
| Archive / Restore | Leaves the app; kept for its records |
| Make a copy | A draft copy opens in the builder |
| Delete | Only a draft, or an archived service with no requests |
| Download definition (JSON) | The file the app team needs (file 2) |
| New walk-in request | Flow C. Hidden while the service is closed |

A service is closed when it is a draft, paused or archived, outside its dates, or out of slots. The page says which.

## C. Filing a request for a resident at the counter

Start: the service page > **New walk-in request**. Needs the Process action.

1. Resident: a verified resident in the admin's barangays. Refused, with the reason, if the resident is outside
   the service's barangays or has already applied within its once-a-year or once-only rule.
2. One step per form step. Conditional questions appear only when their answer is chosen. Required answers are checked.
3. Requirements: tick what was handed over.
4. Payment (only if the service has a fee): paid now by a method, or not yet.
5. Review, then submit. The reference is the next number of its kind this year (`DOK-2026-1195`, `TUL-2026-0242`; standards batch 4), the source is "Barangay Encoder",
   and it joins the same queue as requests from the app.

## D. Working a request (`/requests/<tab>/<reference>`)

Reached from the queue (**Open the full record**), the service's Requests tab, or after a walk-in filing.
Tabs: Details, Requirements, Payment (if there is a fee), History.

```
Submitted ─▶ Under Verification ─▶ Approved ─▶ Mark to Release ─▶ Released
                  │      ▲
   flag a         ▼      │ resident resubmitted
   requirement  Under Review ─▶ Resubmitted
Any open step ─▶ Rejected (reason and what to do next are required), also after approval
```

| Step | Action needed | Held until |
|---|---|---|
| Start verification | Process | |
| Approve | Approve | every requirement is ticked as received |
| Flag a requirement | Process | the service has requirements; the admin says what is wrong |
| Resident resubmitted | Process | |
| Mark to release | Process | the payment is recorded, when there is a fee |
| Release | Release | the admin names who received it |
| Reject | Approve | a reason of at least a sentence; cannot be undone |

**Assessed fee.** When the service's fee is "Assessed by the office", the Payment tab shows **Set the fee**
(Process). It cannot be paid, at the counter or later, until the amount is set.

**Correcting the fee.** An assessed fee can be changed until it is paid. It is whole pesos, at least 1.

**Reversing a payment.** A recorded payment can be reversed with a reason (Approve) until the request is
released. The transaction stays in Payments, marked Refunded; the request waits for payment again, and one
already marked for release goes back to Approved. A new payment gets a new number. A refund made under
Payments does the same to the request it paid for. A rejected request that was paid can still be reversed.

Recording a payment adds a row to Payments > Transactions. A person without the needed action sees the step
disabled and is told which action is missing. A request outside the person's barangays or items does not open.

## Appeal against a rejection

Owner ruling, 3 October 2026. The resident has **30 days** from the rejection to appeal (owner ruling,
3 October 2026). The mobile app has the same appeal screen (sample only: it stays on the phone), and staff can
record one here for a resident who comes to the counter. After the 30 days the step is blocked and says when it ended.

```
Rejected ─▶ Record an appeal ─▶ Under Review ─▶ Grant ─▶ Under Verification (the normal flow again)
                                            └▶ Deny  ─▶ Rejected, final
```

- **Record an appeal** (Process): the resident's grounds, in their words. One appeal per request.
- While it waits, the request reads Under Review, the same as in the app. No new status is invented.
- **Grant** or **Deny** (Approve), each with a reason. The person who rejected the request cannot decide its appeal, unless they are a Super Admin.
- Denied: the rejection is final and the resident may file a new request.
- The Appeal tab shows the grounds, who rejected, who decided, and why.

## E. Not covered yet

- A resident cancelling, or the request arriving from the app (needs the backend).
- Partial release and re-release.
- A refund made on the Payments page does not yet change the request it paid for.
- A time limit for filing an appeal: the LGU has not set one.
- The appeal screen in the mobile app: its Help text still says there is no formal appeal.
