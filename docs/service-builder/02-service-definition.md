# 2. The service definition

One record describes a service. It is the mobile app's existing `CatalogItem` and `ServiceFormSpec`
(`lib/models/catalog_item.dart`, `lib/models/service_form_spec.dart` in `Upupapp/Milagros-Mobile`) with the
few things an admin-made service adds. Because the shape matches, the app's request wizard can render it
without new screens.

| Field | Type | Meaning | In the app today |
|---|---|---|---|
| `key` | text | Unique id, `dokyu_…` or `tulong_…`, made from the name | `CatalogItem.key` |
| `kind` | `dokyu` or `tulong` | Which catalogue it belongs to | The list it sits in |
| `name` | text | What residents see | `CatalogItem.name` |
| `group` | text | Dokyu section or Tulong group | Catalogue section |
| `office` | text | The office that handles it | `CatalogItem.office` |
| `description` | text | Who it is for | Detail screen text |
| `fee` | text | `Free`, an amount such as `₱75`, or `Assessed by the office` | `CatalogItem.fee` |
| `payment.required` | yes/no | Whether a Payment step is shown | New |
| `payment.amount` | number or empty | Pesos; empty when assessed | New |
| `payment.methods` | list | `GCash`, `Maya`, `Onsite` | The app's payment choices |
| `days` | text | Processing time | `CatalogItem.days` |
| `requirements` | list of text | Documents to attach | `CatalogItem.requirements` |
| `process` | list of text | Steps shown on the request | `CatalogItem.process` |
| `handledBy` | `barangay` or `lgu` | Who works on requests | New; decides which staff see them |
| `formSpec.steps[]` | list | The form, step by step | `ServiceFormSpec.steps` |
| `source` | file name and kind | The document it was built from | New; for the record |
| `status` | `Draft` or `Published` | Only published services reach residents | New |
| `createdBy` | text | Who added it | New; for the audit log |

## A form step

`label` (the step's title), an optional `description`, and `fields`.

## A form field

| Field | Meaning |
|---|---|
| `key` | Unique within the service; the answer is stored under it |
| `label` | The question |
| `type` | One of the app's eight types, below |
| `required` | Whether the resident must answer |
| `hint` | Optional helper text |
| `options` | The choices, for `select` and `multiselect` |
| `derivedFromKey` | For `derivedAge`: the date field the age is worked out from |

| `type` | Shown in the portal as | The resident sees |
|---|---|---|
| `text` | Short text | One line |
| `textarea` | Long text | Several lines |
| `number` | Number | A number pad |
| `date` | Date | A date picker |
| `select` | Choose one | A list, one choice |
| `multiselect` | Choose several | A list, several choices |
| `checkbox` | Tick box | One box to tick |
| `derivedAge` | Age (from a date) | A read-only age worked out from a date of birth |

The app's rule holds here too: when a form asks for both a date of birth and an age, use one `date` and one
`derivedAge`, never two typed values.

## What is never in a definition

Name, address, birthday, sex, civil status and contact details. The app's first step, **Applicant Info**,
fills those from the resident's profile.
