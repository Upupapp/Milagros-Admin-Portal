# 5. After a resident submits

A request for an admin-made service is handled exactly like one for a built-in service.

## Statuses

The app's own list is used; the builder cannot invent a status.

| Status | Set by | The step staff take next, and the access it needs |
|---|---|---|
| Submitted, Pending review | The app | Start processing, or ask for requirements (Process) |
| Waiting requirements | Staff | Requirements received (Process) |
| Processing | Staff | Approve or reject (Approve) |
| Approved | Staff | Mark ready for release (Process) |
| Ready for release | Staff | Release (Release) |
| Released, Rejected | Staff | Nothing more |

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
| Assessed by the office | "Assessed by the office"; staff set the amount while processing, then the resident pays | The same, once assessed |

Real payment needs a payment-provider account that only the LGU can open. Until then the app records the
choice of method and nothing is charged.

## The process steps

The `process` list (for example Submit Request → Review → Approval → Release) is what the resident sees on
their request's timeline. It is wording for the resident; the statuses above are what staff actually set.

## Records kept

Every publish, removal and status change is written to the audit log with who did it.
