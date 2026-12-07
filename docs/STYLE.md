# Style standard

One scale for the whole portal. The values live in `:root` in `src/styles.css`.
`scripts/style-check.test.mjs` (part of `npm run check` and the pre-push gate) fails if a raw px value is
used for a font size, gap, padding, margin, control height or corner.

## Spacing: gaps, padding, margins

| Token | Size | Use |
|---|---|---|
| `--s-0` | 2px | Between a label and its caption |
| `--s-1` | 4px | Inside tight groups, pill padding |
| `--s-2` | 8px | Between related items; table cell padding; button gaps |
| `--s-3` | 12px | Between sections inside a card; between cards in a grid |
| `--s-4` | 16px | Card padding; page gutter on phones |
| `--s-5` | 20px | Page gutter on desktop; banner side padding |
| `--s-6` | 24px | Large panels (sign-in) |
| `--s-7` | 32px | Bottom of a page; room for an icon inside an input |
| `--s-8` | 40px | Room for a large icon inside an input |

## Type

| Token | Size | Use |
|---|---|---|
| `--fs-xs` | 12px | Captions, hints, table headers, pills |
| `--fs-sm` | 13px | Table cells, secondary text |
| `--fs-md` | 14px | Body text, buttons, inputs (the default) |
| `--fs-lg` | 16px | Card headings |
| `--fs-xl` | 20px | Figures on stat tiles, panel titles |
| `--fs-2xl` | 22px | Page title in the banner |
| `--fs-3xl` | 26px | Dashboard hero and large figures |

Weights: 400 body, 500 emphasis, 600 only for headings and large figures. Line height 1.45.

## Controls: heights of buttons, inputs, rows

| Token | Mouse | Touch | Use |
|---|---|---|---|
| `--ctl-sm` | 32px | 40px | Small buttons, filter pills, sub-menu links, avatars |
| `--ctl` | 36px | 44px | Buttons, inputs, selects, menu tabs, icon tiles |
| `--ctl-lg` | 44px | 48px | Search results, large avatars, banner icon |
| `--ctl-xl` | 52px | 56px | Sign-in accounts, large choices |

Touch sizes apply on devices with a coarse pointer, so targets stay finger-sized on phones.

## Corners

| Token | Size | Use |
|---|---|---|
| `--r-sm` | 8px | Small tiles, highlights |
| `--r-md` | 12px | Inputs, list rows |
| `--r-lg` | 16px | Cards, panels |
| `--r-xl` | 22px | Banners, the ID card, summary panels |
| `--r-pill` | 999px | Buttons, pills, tabs, the search box |

Buttons, pills and avatars are fully round, as in the mobile app.

## Layout rules

- Cards are 16px inside, 12px apart.
- A page is: banner, four figures, toolbar, content, each 12px apart. The sidebar lists the section's pages; the page does not repeat
  them as a row of pills.
- Colours are the tokens at the top of `src/styles.css`; do not add new ones. They are the mobile app's palette
  (`lib/theme/app_colors.dart`, `soft_widget.dart`): seal green for actions, links and the current tab; gold only
  as an accent; the app's processing blue only as the "blue" status tone, never as a brand colour.
- Charts (Sakuna donuts, `pages/live/sakuna-charts.ts`) may use `--processing` blue as the third slice colour, after
  brand green and `--gold-600`, with `--slate` for "Other": every slice is named with its count and share beside it, so
  the blue is never a status cue there.
- Each page opens on the green banner (`--banner`). Depth is the app's soft, green-tinted shadow (`--shadow-*`).

## Accessibility (WCAG 2.2 AA, owner, 23 Nov 2026)

- **Form controls** (text fields, selects, text areas, and the pills that hold one, such as the overview filters and the
  top bar's search) are outlined in `--muted` (5.5:1 on white, 5:1 on the page tint; 1.4.11 asks 3:1). The pale lines
  (`--line`, `--brand-100`, `#e2e8f0`, 1.2:1) are for cards and dividers only. The top bar's barangay filter, a green
  pill, is outlined in `--brand` (4.9:1 on its tint). Buttons, chips and tabs keep their light outline: their text names
  them. `scripts/style-check.test.mjs` fails on a pale control outline.
- **Focus**: one ring for every control, `:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px }` in
  `src/styles.css` (5.5:1 on white), white on the green banner. A control's focus rule may turn its border green but
  never removes the ring; a control inside a pill (`.fp`, `.psel`, `.srch`, `.datepill`) has the ring on the pill
  (`:focus-within`). The style check fails on an `outline: none` that breaks this.
- **Tables** have a `<caption>`; where a heading above already names the table, the caption is `class="sr-only"`.

## Page rules (owner, 2026-10-03)

1. **Nothing is a dead end.** Every figure, tile, row and button leads to its landing page or the next step.
2. **One scroll.** A page should fit in about one scroll at desktop size. If it would run past two scrolls,
   make it a stepper, or split it into clusters: tabs inside the page, a separate page, or pagination.
   Tables show 10 rows a page.
3. **Steppers for tasks with several parts**, one part per step, with Back and Next and a summary at the end.
4. **Do not clutter.** One purpose per page; secondary detail goes in a side panel or its own page.
5. **No breadcrumbs, no dev notes** (owner, 13 Nov 2026, FE-16). The top bar has no breadcrumb trail and a page has no
   trail above its H1; a back link that navigates ("‹ Applications") is a control and stays. Do not add text that explains
   how the system works inside, the access model, refresh timing, time zones or where data comes from for testers. Keep
   sample-data notices, errors, empty states, status lines, field hints and rules staff must follow before acting.
   Sakuna reading notes ("Unknown is not zero", "A reservation is not an arrival", "Empty is not an all-clear" …) are not
   put on the screens either (owner, 13 Nov 2026, FE-17): they are answers in the staff Sakuna FAQ (`/sakuna/faq`, content
   in `core/sakuna-faq.ts`). Add a new one there, not as a note on the page.
6. **Name once.** A page shows its name once, in its H1. A list card under it does not repeat it visibly (keep the H2 as
   `sr-only` for screen readers). No page has a row of sub-function pills (FE-17: the sidebar lists them). Rows that are
   not the sidebar's entries stay: Sakuna's and Residents' group tabs (pages the sidebar shows as one group entry), a board's view chips,
   a record's own tabs and filters.

## Shared pieces

Use these instead of writing a new one.

| For | Use |
|---|---|
| A record's own page: tabs, fact list, notes, fields, tick rows, a read-only stepper | `host: { class: 'detail' }` on the component; the rules are in `src/styles.css` under `.detail` |
| A key figure on a dashboard or overview: icon and label, the figure and its change chip, a two-line explanation, the chart along the bottom (Option B, owner, 24 Nov 2026) | `<app-kpi-card>` (`pages/kpi-card.ts`), with the row's `--kpi-h` set to the height the cards had, so they never grow; `[chart]="false"` for a card too short for a chart |
| A record the person cannot open | `<app-not-here what="resident" />` (`pages/not-here.ts`) |
| A page that only has sample data | Not shown in an API build (owner, 23 Nov 2026): `sampleOnly` on its route (`core/guards.ts`), or its sub function in `API_HIDDEN_SUBS` (`core/access.ts`), and no link to it there. `<app-sample-notice />` (`pages/sample-notice.ts`, API builds only) is left on those pages as a safety net |
| A page (or a long form) that would run past two scrolls | `<app-page-parts label="…" [open]="…">` around its cards or fieldsets (`pages/page-parts.ts`): each one with a heading becomes a step with Back and Next; hidden steps keep their fields, and an alert brings its step forward |
| More rows than one scroll | `<app-pager [total]="rows().length" [(page)]="page" />` and `pageOf(rows, page)` (`pages/pager.ts`) |
| Filter chips above a list | `FILTER_CSS` from `core/ui.ts`, class `filter` |
| One filter row above a list (search pill, labelled dropdowns, checkboxes; wraps on a narrow screen, no option cut off) | `ROW_FILTER_CSS` from `core/ui.ts`: `.filters`, `.srch`, `.fl`, `.chk` (My notifications, the bell) |
| Incidents on a map (pins by phase, a legend, the same incidents as a text list, the street map only when asked) | `<app-incident-map>` (`pages/live/incident-map.ts`), on the centre map's projection and tiles (`core/centre-map.ts`) |
| Dates and times people see: "24 Nov 2026", "24 Nov 2026, 3:42 PM", always Manila and 12-hour; "24 November 2026" on printed documents; "just now", "5 min ago", "3 h ago", "Yesterday", then the date; "2026-11-24" and "2026-11-24 15:42" in files and spreadsheet cells; no month-first dates, 24-hour clock or "PHT" label on screen (standards batch 1, owner, 6 Dec 2026) | `core/dates.ts`: `fmtDate`, `dateShort`, `dateLong`, `dateTime`, `dayTime`, `timeOfDay`, `exactDateTime` (seconds, audit records), `ago`, `dayLabel`, `manilaDay`, `fileDateTime`; in a template `{{ at \| manila }}` (`'exact'`, `'time'`), never Angular's `date` pipe |
| A status's colour: every badge, chip, filter, legend, chart bar, timeline and map pin; the same family the app shows it in (`app_status.dart`), from the `.tone-*` classes only (standards batch 4, owner, 6 Dec 2026) | `core/status.ts`: `toneOf` (any status word, the server's lower-case word, or a text that starts with one), `phaseTone` and `PHASE_LABELS` (incident phases, one colour each), `TONE_FILL` (a tone as a solid colour for charts and pins), and the tables for the few lists whose words mean something else there (requirements, damage, disasters, imports). Never keep a tone map on a page |
| Reference numbers: `PREFIX-YYYY-####` (DOK, TUL, IR, PAY, PR, DP, IMP, DUP, MM-RES), samples and tests included, never shortened; shown as plain body text that does not wrap (standards batch 4) | `core/reference.ts`: `nextReference` for a number the sample-data build files itself |
| Export file names: `milagros-<what>[-<barangay>]-<YYYY-MM-DD>.<ext>`, the barangay only when the file covers one; templates `milagros-<what>-template.<ext>`; a file the server sends keeps the server's name (standards batch 4) | `core/file-names.ts`: `exportFileName`, `templateFileName`, `fileSlug`, `oneBarangay`; `fileNameOf` for a server file |
| Money and counts: "₱1,234.00" wherever an amount appears, "12,345" for counts; "₱12.3k" and "₱1.2M" only on chart axes and tiny chart labels | `core/money.ts`: `peso` (centavos), `pesoAmount` (pesos), `pesoText` (a decimal string), `pesoCompact` (charts only), `num` |
| People's names built from parts: "Juan P. Dela Cruz Jr." in lists, cards and sentences; "Juan Pedro Dela Cruz Jr." on the person's own record and a detail view's Name field; "Dela Cruz, Juan Pedro Jr." in surname-sorted lists and one-column exports; case as stored; a one-string name ("Sample Resident 04", "MSWDO Staff 2") as it is. Name fields in the order First, Middle, Last, Suffix (optional) (standards batch 2, owner, 6 Dec 2026) | `core/names.ts`: `personName`, `personNameFull`, `personNameSorted`, `middleInitial` |
| Barangays: "Barangay Tawad" in sentences, headings, titles, detail fields, notices and toasts; "Brgy. Tawad" only in table cells, chips, dropdown options, " · " subtitles, chart labels and map pins; "Barangay Tawad Hall" everywhere; "All barangays" and "Whole LGU" stay; staff role names such as "Brgy. Tawad Staff 1" are identities and stay | `core/barangays.ts`: `barangayName`, `barangayShort`, `barangayHall`, `barangaysText` (one or several in a sentence) |
| Offices: spelled as `core/roles.ts` names them (the LGU website's spellings); the full name in headings, sentences, detail fields and a page's first mention, the acronym the portal already uses (MSWDO, MDRRMO, PESO, PDAO) in tight places and after that | `core/roles.ts` (read only here: the backend vendors it) |
| Anything saved in the browser | `load` and `save` from `core/persist.ts` |
| Confirming a request decision (Approve, Reject, Flag a requirement, an appeal decision) with remarks the resident reads | `<app-action-dialog>` (`pages/action-dialog.ts`); its wording, limits and suggested remarks are in `core/action-remarks.ts` |
| The top of a request's page: the way back to its list, the green band, the progress and the last action's result | `<app-request-head>` (`pages/request-head.ts`); `stepDone()` words the result |
| A request's requirements: state, checkbox only when it can be ticked, file, Preview and Flag | `<app-request-requirements>` (`pages/request-requirements.ts`); Preview opens `<app-file-preview>` (`pages/file-preview.ts`), a modal with zoom, rotate and the previous and next requirement |
| A Sakuna list staff print before a storm (A4 portrait, no sidebar or top bar, "Printed … by <role>" at the foot of every page) | `printSheet()` from `core/print.ts`, with the rows the page already read; the print styles are in `src/styles.css` under "Printed lists" (mm only for the page margin) |
| An action's error far from its button | `data-reveal` on the message, and `revealAlert(host, injector)` from `pages/reveal-alert.ts` in the action handler: it scrolls to the message and focuses it |

A change to styles is checked against screenshots taken before it (`docs/REFACTOR-2026-10-03.md` says how).

