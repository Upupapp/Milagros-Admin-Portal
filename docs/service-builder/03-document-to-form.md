# 3. From a document to a form

The portal reads the uploaded file in the browser and proposes a form. It uses plain rules, not AI, so the
result is predictable, and the admin always checks it in step 3 before publishing.

## Which files

| File | What happens |
|---|---|
| Word, `.docx` | Read automatically |
| Text, `.txt` or `.md` | Read automatically |
| PDF with text | Read in the browser with pdf.js (`core/pdf-text.ts`), up to 20 pages. A blank drawn as a rule is read as a blank |
| Scanned PDF | It is a picture, so it has no text. Kept as the reference copy; the admin is told to add the questions by hand |
| Locked or damaged PDF | Kept as the reference copy, with a message saying it could not be opened |
| Photo or scan | Kept as the reference copy. **Not read**: needs a text-recognition service |
| Old Word, `.doc` | Not read: save it as `.docx` |

## The rules

| In the document | Becomes |
|---|---|
| A short line in capitals, such as `II. SCHOOL INFORMATION` | A new form step |
| `Label: ______`, `Label:` or `Label ______` | A question |
| Two blanks on one line, `Course: ____ Year Level: ____` | Two questions |
| `( ) Public ( ) Private`, `[ ] A [ ] B`, `☐ A ☐ B` | A "choose one" question with those choices |
| The same, with "check all that apply" | A "choose several" question |
| `Yes / No` or `Oo / Hindi` | A "choose one" question with Yes and No |
| A list under `Requirements`, `Attachments` or `Please attach` | Documents to attach |
| The first plain line that is not the letterhead | The suggested name |

The answer type is guessed from the wording: "date" gives a date; "amount", "income", "average", "year
level", "number of" give a number; "reason", "purpose", "describe", "remarks" give long text; anything else
is short text.

## What is left out, and shown to the admin

| Left out | Why |
|---|---|
| Name, address, birthday, age, sex, civil status, contact | The app already fills these from the resident's profile |
| Signature, Approved by, Noted by, Received by, OR number, Control number, Date received, "For office use" | Staff fill these, not the resident |

## Limits to know

- A form laid out as a table with labels and blanks in different cells may be read in an odd order.
- A question whose label and blank are on different lines is missed.
- Choices written as a sentence ("please state whether public or private") are not recognised.
- Conditional questions ("if yes, specify") become ordinary questions. The app supports showing a field only
  for certain answers (`visibleWhenKey`); set it in the builder's "Show only when" column.
- Nothing is uploaded anywhere. The file is read in the browser and only its name is kept.

Reading a scan or a photo needs a text-recognition service on a server. PDFs with text are read in the browser:
the library loads only when a PDF is chosen, and its worker file (`pdf.worker.min.mjs`) is copied into the build
by `angular.json`. A PDF form whose tick boxes are drawn shapes rather than characters comes through as plain
questions; the admin changes the answer type in the Form questions step.