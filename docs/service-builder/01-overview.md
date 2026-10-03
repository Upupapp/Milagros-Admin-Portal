# 1. What the admin does

Open **Dokyu › Services catalogue** and choose **Add a service**, or **Tulong › Programs** and choose
**Add a program**. An eight-step stepper opens. Each step fits one screen.

| Step | The admin | The portal |
|---|---|---|
| 1. Start | Chooses: from the form document, a copy of another service, or blank | Reads the document and proposes steps, questions and required documents, and lists what it left out and why |
| 2. Basics | Names it, picks its section or group and the office, writes a short description | Refuses a name that is already used |
| 3. Form questions | Checks each question: wording, answer type, choices, required or not, and "show only when"; adds, removes or reorders | Shows one form step at a time |
| 4. Requirements | Lists the documents to attach | |
| 5. What they get | Dokyu: the document, its validity, pickup, time and fee. Tulong: cash, goods or a service | Adds a Payment step when a Dokyu service has a fee; Tulong never has one |
| 6. Who and when | Sets who handles it, age range, barangays, how often, dates and slots | Closes the service outside its window |
| 7. Staff and decisions | Lists the steps the resident sees, ticks the staff and their actions, sets rejection reasons | Uses the app's own status list; nothing new is invented |
| 8. Review and publish | Reads the summary and tries the form in a phone preview | Publishes, or saves a draft |

Every flow, case by case, is in [07-user-flows.md](07-user-flows.md).

## What publishing does

1. The service joins its catalogue (Dokyu services or Tulong programs).
2. It becomes an **item access can be granted on**, like the built-in services. The staff ticked in step 7 are given it on
   publish; with nobody ticked, only the Super Admin can work on it.
3. It is searchable.
4. The change is written to the audit log.
5. Its definition can be downloaded as JSON, the record the mobile app reads (see file 4).

A draft does none of this; only its author's portal shows it.

## Who can add a service

Anyone with more than View on that tab. A view-only person can open the catalogue but not the builder.

## Changing or removing a service later

Open the service from its catalogue. It can be removed. Editing a published service in place is not built
yet (see file 6): changing a live form affects requests already in progress, so it needs versioning first.
