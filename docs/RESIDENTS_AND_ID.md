# Residents and Digital ID: inner pages and flows

Tabs 2 and 3. Each list row opens a page of its own; nothing is edited in a side form any more.

**Sidebar (owner, 23 Nov 2026).** Residents has four entries: Resident registry; Verification, with the tabs To review
(Verification queue), Rejected & appeals and Duplicates (Duplicate accounts); Households, with All households and
Vulnerability (Household vulnerability); and Barangay updates. Every page keeps its address, so old links open on their
tab; a verification opens under the tab it belongs to (waiting: To review; the resident's latest attempt, rejected or with
information asked: Rejected & appeals; any other decided one: no tab, `RecordTab`, E2E 10 Dec 2026); a tab shows only for a
sub function the person can open, and with one tab there is no tab row
(`core/resident-groups.ts`, `layout/residents-nav.spec.ts`). The seven sub functions in `core/nav.ts` are unchanged:
they are what roles and grants name. The household list has no "Vulnerable" filter: the server's household rows carry no
vulnerability, so it would have to be invented; Households › Vulnerability lists the families with one.
Fields, option lists and wording follow the mobile app (`lib/models/resident_profile.dart`,
`lib/models/government_id_type.dart`, `lib/screens/auth/register_screen.dart`).

## Live pages (API mode, A2)

With the backend configured, these addresses show the server's records instead of the samples (`pages/live/`,
matched only in API mode by `apiMode` in `app.routes.ts`; local mode keeps the sample pages below). The page
header has no word about the data then (sample pages say "Sample data"). The server limits every list to the person's barangays; the Super Admin's barangay
filter in the top bar is sent as `barangay`.

| Page                                             | Server calls                                                                                | Actions (and the access that shows them)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resident registry                                | `GET /staff/residents` (search, status, 20 a page with the server's cursors)                | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Resident page `residents/resident/:id`           | `GET /staff/residents/:id`; its verification from `latest_verification_id`                  | Correct details (Edit on Resident registry): `PATCH` with only the changed fields and `expected_version`; the reply carries the history, so there is no second load; a conflict reloads the latest. Move to another barangay (Edit, whole-LGU scope): `POST …/transfer`. Revoke verification (Verify on Verification queue): `POST …/verification/revoke`                                                                                                                                           |
| Verification queue                               | `GET /staff/verification-queue` (Open, Approved, Rejected, Revoked, All)                    | Review. A rejection that carries `info_request` reads "Info requested"                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Verification review `residents/verification/:id` | `GET /staff/verification/:id`, `GET /files/:id/url`                                         | Approve (every check ticked), Reject with a reason from the server's list and what to fix, or Ask for more info with a reason and a message (Verify on Verification queue): `POST …/decision` (`approve`, `reject`, `request_info`). The resident's reply note is shown                                                                                                                                                                                                                             |
| Households, household page                       | `GET /staff/households` (20 a page with `next_cursor`), `GET /staff/households/:id`         | With Edit on Households: edit the household (`PATCH`, household `expected_version`), add a member (`POST …/members`, household version), edit or link/unlink a member (`PATCH …/members/:m`, member version), remove a member (`DELETE …/members/:m?expected_version=`). A version conflict reloads with "Someone else changed …". Combine with another household (`GET` and `POST …/combine`, below). Print this household, for everybody who can open the page. Creating a household is not wired |
| Duplicate accounts                               | `GET /staff/duplicates` (open, settled; search `q`, barangay, 10 a page with `next_cursor`) | Same person / Different people (`POST …/resolve`, with `expected_version`) and Reopen with a reason (`POST …/reopen`), with Verify on Duplicate accounts                                                                                                                                                                                                                                                                                                                                            |

Each list shows loading, an error with Try again, and an empty state. Rejected & appeals is still sample data.

### Combining two households (2 Jan 2027)

For two households that now live together, or one family that was recorded twice. Household page, **Combine with another
household** (`pages/live/household-combine.ts`, Edit on Households; the list's panel links to it with `?combine=1`).

1. Find the other household by family name, head or resident number. Only this barangay is searched.
2. Say who the head is. The household of the head stays and keeps its address; the other one closes.
3. Give each person who joins a relationship to the head. Somebody listed in both is counted once; when the server isn't
   sure, staff say if it is one person or two. A family listed by name only that looks like one of the two is asked about
   the same way: "Yes, count once" takes that line away with the save, "No, another family" keeps it.
4. Combine. It asks once more and can't be undone with one button.

- `GET …/combine?with=&head=` changes nothing. It answers with the names, and with everything that stops it (`blocks`): each
  says what has to happen first, for example hand out a relief pack. Then there is no Combine button, only Check again.
- The save sends back `seen`. When somebody changed one of the two meanwhile (`VERSION_CONFLICT`), the names are read again
  and what was chosen stays.
- After a lost answer the very same request goes again; a second time changes nothing.
- The household that closes leaves the list. Its old link opens the household that stays, where a line says since when.
- A save on a household that was combined meanwhile (`HOUSEHOLD_COMBINED`) says so, with a link to the household that stays.
- Somebody who died or moved out stays listed. Nobody asks them to agree, and no notice is promised.

### Sex, 4Ps and the printed sheet (2 Jan 2027)

- Sex has a third choice, stored as the app's `Prefer not` and shown as "Prefer not to say" (`optionLabel`). It is never counted
  as female. "Not recorded" is shown for an empty one and is not a choice: sex and civil status read "Choose" while nothing is
  recorded, and the home details (housing, water, power, Internet) have "Not known".
- "4Ps member since" (`four_ps_since`, "2019" or "2019-03") shows while 4Ps beneficiary is ticked; the month is optional
  (`shared/four-ps-since.ts`). Taking the 4Ps mark away clears it.
- **Print this household** prints one sheet: the home, then everybody listed with relationship, sex, age, work and sectors.
- The Households files list the names of the people in each household.

## One record per resident

`core/resident-store.ts` builds one record per resident from the sample rows of the registry, the
verification queue, rejections, households and Resident IDs, so every list describes the same person.
Decisions made on a resident's page flow back into those lists (`PageData.withResidents`).
All values are samples; mobile numbers are masked and cannot be dialled.

## Pages

| Address                                | Reached from                                                 | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/residents/resident/<id>`             | Registry, verification queue, rejections, household, ID page | Tabs: Profile, Verification, Household, Requests, Digital ID, History                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/residents/resident/<id>/review`      | "Start the review" on the queue or the Verification tab      | Five-step review: details, valid ID, face check, residency, decision                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/residents/household/<id>`            | Households list, a resident's Household tab                  | Tabs: Members, Residence and utilities, Families                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/digital-id/card/<id>`                | Resident IDs list, a resident's Digital ID tab, a QR check   | Tabs: Card (front and back), Wallet, QR checks, History; suspend, reinstate, reissue                                                                                                                                                                                                                                                                                                                                                                                     |
| `/digital-id/issue`                    | "Issue an ID" on Resident IDs, "Reissue" on an ID            | Three-step stepper: resident, check the details, validity                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/digital-id/wallet/<type>`            | Government ID wallet list, a wallet row on an ID             | What the app asks for that ID type, and the residents who added one                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/digital-id/scan/<n>`                 | QR scan log, an ID's QR checks                               | Result and why, where and when, what the scanner read                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/digital-id/qr-scan-log` (API builds) | The sidebar, Digital ID › QR scan log                        | "Check a Resident ID": the place, then the camera or a photo or screenshot of the QR, read on the device; the code goes only to `POST /staff/id-scans/verify` and is never shown. The result (Valid, Expired, Suspended, Replaced, Invalid), the holder and the reason, then "Check another". Under it the server's log (`GET /staff/id-scans`), newest first, with a result filter and a resident-number search; read again after each check (`pages/live/id-scans.ts`) |

## Verification

```
Pending Review ─▶ review ─▶ Verified   (Resident ID issued; Dokyu, Tulong and the Digital ID unlock)
                     └────▶ Rejected ─▶ resident resubmits ─▶ Resubmitted ─▶ review again
```

- There is no one-click approval. The queue's side panel leads to the review.
- Approve opens only when all six checks are ticked.
- Reject needs a reason the resident reads and what to fix. The first standard reason is the app's own.
- The app has no separate appeal: a rejected resident resubmits, and it is reviewed again.
- Needs the **Verify** action on _Verification queue_.

## Possible duplicates

The second sign-up of a flagged pair is an account of its own, named "<name> (second sign-up)". While the pair is
open it sits in the verification queue as **Under Review** and cannot be reviewed.

| Decision         | What happens, as the app describes it                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same person      | The second sign-up is rejected with "Duplicate of a verified account." and can never be verified or resubmitted: one verified account per resident. It is not deleted. The verified account is untouched |
| Different people | The second sign-up becomes **Pending Review** and goes through the normal review. Nothing is suspended                                                                                                   |

Both accounts' histories record the decision. Needs the **Verify** action on _Duplicate accounts_.
A decision takes a second click to confirm. A settled pair can be **reopened** with a reason, unless the second
sign-up has since been verified. The page reads both sides from the two accounts' own records.

## Revoking a verification

Verification tab of a verified resident, **Revoke verification**, with a reason (the resident moved away, or was
verified by mistake). They become unverified, the Resident ID is withdrawn, the reason shows in the app, and they
may submit again. Requests already filed are not changed. Needs the **Verify** action.

## Moving a resident to another barangay

Profile tab, **Correct details**, Barangay. Only someone who sees the whole LGU can do it, because the resident
leaves the old barangay's view. Every list follows: registry, households, IDs, the scan log.

## Correcting a resident's details

Profile tab, **Correct details**. The name is locked, as in the app. The app's own messages are used when a
required detail is missing. Needs the **Edit** action on _Resident registry_. Each correction is in History.

## Resident ID

- Issued automatically on verification; the number is the resident's account number, as in the app.
- **Suspend** needs a reason; the resident keeps their account and a QR check reads "Suspended". **Reinstate**
  undoes it. Both need the **Suspend** action on _Milagros Resident ID_.
- **Reissue** gives a new validity (1, 3 or 5 years) and needs the **Issue** action. A suspended ID must be
  reinstated first: issuing again never lifts a suspension.
- ID card templates is saved, and every ID's page shows exactly the details ticked there.
- An ID past its "valid until" month reads **Expired** by itself; nobody has to mark it.
- Wallet IDs are typed in by the resident and are never verified; numbers are masked.

## Who sees what

A resident, household or ID outside the person's barangays does not open. An ID type page needs View on
that type. The scan page needs the QR scan log.

## Not built

- ID and face photos: the demo keeps none, so the review shows placeholders.
- Editing a household on the sample pages: the resident owns it in the app. The live household page can (see above).
- One button that takes combined households apart. Staff remove the former head from the household; their own household then
  opens again with nobody else in it, and the others are added there one by one.
- A change of name.
