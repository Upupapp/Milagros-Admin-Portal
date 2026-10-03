# 6. What is built, and what is next

## Built in the portal (2026-10-03)

- The six-step builder for Dokyu services and Tulong programs.
- Reading Word and text files, and proposing steps, questions, choices and required documents.
- Checking and changing every question; adding steps and questions by hand.
- Fee: free, fixed or assessed; payment methods.
- A phone preview of the form in the app's wizard order.
- Publish or save as draft. A published service is in its catalogue, in search, and grantable in Permissions.
- Download of the definition as JSON.
- Tests: the detection rules, reading a Word file, and the whole flow from upload to publish.

Everything is kept in the browser: there is no server yet.

## Not built

| # | What | Why it waits |
|---|---|---|
| 1 | The service reaching the mobile app | Needs a backend and the app changes in file 4 |
| 2 | Reading PDFs | Needs a PDF text library; scans need text recognition on a server |
| 3 | Editing a published service | Needs versions, so requests in progress keep the form they started with |
| 4 | Conditional questions ("if yes, specify") | The app supports it; the builder has no control for it yet |
| 5 | Keeping the uploaded file itself | Needs file storage |
| 6 | Real payments | Needs the LGU's payment-provider account |
| 7 | Requests for the new service arriving in its queue | Needs the app to send requests to a server |

## Suggested order

1. Backend: store definitions and requests; real sign-in.
2. App: load definitions; send requests.
3. Portal: edit with versions; conditional questions; PDF reading.
4. Payments, once the LGU has a provider.
