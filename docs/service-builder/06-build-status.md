# 6. What is built, and what is next

## Built in the portal (2026-10-03)

- The eight-step builder for Dokyu services and Tulong programs: start from a document, a copy, or blank.
- Reading Word and text files, and proposing steps, questions, choices and required documents.
- Checking and changing every question; adding steps and questions by hand.
- Fee: free, fixed or assessed; payment methods. An assessed fee is set on each request; a payment can be reversed.
- Reading PDFs that contain text.
- A phone preview of the form in the app's wizard order.
- Conditional questions, eligibility (age, barangays, how often), an application window and a slot limit.
- What the resident gets: a document with validity and pickup, or cash, goods or a service.
- Staff chosen in the builder get the service in their access when it is published.
- Changing a published service makes a new version; pause, resume, archive, restore, copy, delete.
- Walk-in requests filed by staff, and a request page with the app's milestones, flagged requirements,
  payment, rejection with a reason, and release. See file 7.
- Publish or save as draft. A published service is in its catalogue, in search, and grantable in Permissions.
- Download of the definition as JSON.
- Tests: the detection rules, reading a Word file, and the whole flow from upload to publish.

Everything is kept in the browser: there is no server yet.

## Not built

| # | What | Why it waits |
|---|---|---|
| 1 | The service reaching the mobile app | Needs a backend and the app changes in file 4 |
| 2 | Reading scans and photos | Needs text recognition on a server |
| 5 | Keeping the uploaded file itself | Needs file storage |
| 6 | Real payments | Needs the LGU's payment-provider account |
| 7 | Requests for the new service arriving in its queue | Needs the app to send requests to a server |

## Suggested order

1. Backend: store definitions and requests; real sign-in.
2. App: load definitions; send requests.
3. Portal: partial release; a refund in Payments updating its request.
4. Payments, once the LGU has a provider.
