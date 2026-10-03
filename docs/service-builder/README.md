# Service builder

Admins add new Dokyu documents and Tulong programs themselves. They upload the form residents fill in
today, the portal builds the form from it, and the service appears in the portal and the mobile app with its
documents, form, payment and approval steps.

Owner requirement, 2026-10-03. Example used throughout: a **Municipal Scholarship Program** added under Tulong.

| File | What it covers |
|---|---|
| [01-overview.md](01-overview.md) | What an admin does, step by step, and what happens on publish |
| [02-service-definition.md](02-service-definition.md) | The one record that describes a service, field by field |
| [service-definition.schema.json](service-definition.schema.json) | The same, as a JSON Schema for validation |
| [example-scholarship.json](example-scholarship.json) | A complete example |
| [03-document-to-form.md](03-document-to-form.md) | How an uploaded document becomes form fields, and its limits |
| [04-mobile-app.md](04-mobile-app.md) | How the mobile app shows a service, and what the app still needs |
| [05-requests-payments-approval.md](05-requests-payments-approval.md) | What happens after a resident submits: statuses, payment, who can act |
| [06-build-status.md](06-build-status.md) | What is built today, what is not, and the order to build the rest |
| [07-user-flows.md](07-user-flows.md) | Every flow from the admin's side: add, change, pause, file a walk-in, work a request |

Code: `src/app/core/service-def.ts` (definition, document reader, field detection), `core/service-store.ts`
(publishing), `pages/service-builder.ts` (the stepper), `pages/service-detail.ts`, `pages/form-preview.ts`, `core/request-store.ts`, `pages/walk-in.ts`,
`pages/request-page.ts`.
