# 5. After a resident submits

A request for an admin-made service is handled exactly like one for a built-in service.

## Statuses

The app's own list is used; the builder cannot invent a status.

| Status | Set by | The step staff take next, and the access it needs |
|---|---|---|
| Submitted, Pending Review, Resubmitted | The app, or staff for a walk-in | Start verification (Process) |
| Under Verification | Staff | Approve (Approve), or flag a requirement (Process) |
| Under Review | Staff, by flagging a requirement | Resident resubmitted (Process) |
| Approved | Staff | Mark to release (Process); waits for the payment when there is a fee |
| Mark to Release | Staff | Release (Release) |
| Released, Rejected, Cancelled | Staff, or the resident for Cancelled | Nothing more |

Rejecting always needs a reason, which the resident reads in the app.

## Who sees a request

- The service is an **item** under its tab. A staff member must be given it, with the actions they may take.
- `handledBy: barangay`: barangay staff see requests from their own barangay only.
- `handledBy: lgu`: the office sees requests from every barangay, unless a person's own scope is narrower.
- The Super Admin sees everything.

## Payment

| The admin chose | The resident sees | The portal records |
|---|---|---|
| Free | No Payment step | Nothing |
| A fixed amount | A Payment step with the amount, and GCash, Maya or Onsite as allowed | A transaction under Payments, tied to the request |
| Assessed by the office | "Assessed by the office"; staff set the amount on the request's Payment tab, then the resident pays | The same, once assessed |

Real payment needs a payment-provider account that only the LGU can open. Until then the app records the
choice of method and nothing is charged.

## The process steps

The `process` list (for example Submit Request → Review → Approval → Release) is what the resident sees on
their request's timeline. It is wording for the resident; the statuses above are what staff actually set.

## Records kept

Every publish, removal and status change is written to the audit log with who did it.
