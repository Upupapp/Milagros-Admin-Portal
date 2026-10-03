# 4. The mobile app

## What the app already does

The app renders any service that has a form spec through one wizard (`ServiceRequestWizardScreen`):

1. **Applicant Info**, from the resident's profile
2. **Each step of the form spec**, in order
3. **Requirements & Attachments**, where a document already in the resident's Master File can be reused
4. **Review & Submit**

A definition from the portal has exactly this shape, so no new screen is needed to show its form.

## What the app does not do yet

Today every service is written into the app's code (`lib/services/mock_catalog.dart`), and the app has no
server. So a service published in the portal **cannot reach a phone yet**. The portal says this on the
service's page instead of claiming it is live.

## What has to be built for a published service to appear in the app

| # | Work | Where |
|---|---|---|
| 1 | A place to keep published definitions, and an address the app can read them from | Backend |
| 2 | The app loads definitions at start and on refresh, and merges them into its catalogue | App: `MockCatalog` becomes a loaded catalogue |
| 3 | The app turns a definition into `CatalogItem` + `ServiceFormSpec` | App: a small `fromJson` on both models |
| 4 | A Payment step in the wizard when `payment.required` is true | App: the wizard |
| 5 | Requests for the service are sent to the server, not kept on the phone | App and backend |
| 6 | The app keeps working offline with the last definitions it loaded | App |

## Mapping

| Definition | App |
|---|---|
| `key`, `name`, `office`, `fee`, `days`, `requirements`, `process` | `CatalogItem`, same names |
| `group` | The catalogue section the item is listed under |
| `formSpec.steps[].label`, `.description`, `.fields` | `ServiceFormStep` |
| `fields[].key`, `.label`, `.type`, `.required`, `.hint`, `.options`, `.derivedFromKey` | `ServiceFormField`, same names; `type` is the `ServiceFieldType` name |
| `payment` | New: the wizard's Payment step and the fee shown in the catalogue |
| `handledBy` | Not shown to the resident; decides which staff receive the request |
| `status` | Only `Published` definitions are sent to the app |

## Until the backend exists

The service page has **Download definition (JSON)**. That file can be given to the app team to add the
service by hand, which is how every service is added today.
