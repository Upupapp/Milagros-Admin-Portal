# 1. What the admin does

Open **Dokyu › Services catalogue** and choose **Add a service**, or **Tulong › Programs** and choose
**Add a program**. A six-step stepper opens. Each step fits one screen.

| Step | The admin | The portal |
|---|---|---|
| 1. Basics | Names the service, picks its section or group and the office, writes a short description, and says whether the barangay or the municipal office handles requests | Refuses a name that is already used |
| 2. Form document | Uploads the form residents fill in today | Reads it, proposes steps, questions and required documents, and lists what it left out and why |
| 3. Form fields | Checks each question: wording, answer type, choices, required or not; adds, removes or reorders | Shows one form step at a time |
| 4. Requirements & payment | Lists documents to attach, the processing time, and whether there is a fee | Adds a Payment step to the form when there is a fee |
| 5. Approval steps | Lists the steps the resident sees on their request | Uses the app's own status list; nothing new is invented |
| 6. Review & publish | Reads the summary and tries the form in a phone preview | Publishes, or saves a draft |

## What publishing does

1. The service joins its catalogue (Dokyu services or Tulong programs).
2. It becomes an **item access can be granted on**, like the built-in services. Until someone is given it
   under Access control › Permissions, only the Super Admin can work on it.
3. It is searchable.
4. The change is written to the audit log.
5. Its definition can be downloaded as JSON, the record the mobile app reads (see file 4).

A draft does none of this; only its author's portal shows it.

## Who can add a service

Anyone with more than View on that tab. A view-only person can open the catalogue but not the builder.

## Changing or removing a service later

Open the service from its catalogue. It can be removed. Editing a published service in place is not built
yet (see file 6): changing a live form affects requests already in progress, so it needs versioning first.
