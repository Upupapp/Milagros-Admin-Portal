---
version: 1
slug: "src-styles-css"
primary_target: "src/styles.css"
related_targets: ["src/app/layout/shell.ts","src/app/pages/page-frame.ts","src/app/pages/sign-in.ts"]
---

## Scope

The whole staff portal shell and its shared pieces (sidebar, top bar, page banner, pills, tabs, buttons, cards,
record pages, sign-in). Mode: Operate. Owner request, 6 Nov 2026: match the Milagros mobile app's colour palette and
design elements. Owner choices: a light, app-style sidebar; a green banner on every page.

## Direction contract

THESIS: The portal is the staff side of the same app residents hold. It refuses the category default (navy
admin rail, royal-blue buttons) and wears the app's own seal palette.

OWN-WORLD: Seal green #347800 for actions, links and the current tab, deep green #245500 to green banners, gold
#FF9F16 only as an accent, the app's processing blue only as the "blue" status tone, never as a brand colour (the live request lists keep their own tone map until the owner decides). Pale page #F4F6FA with the
app's green glow, white rail and cards, soft green-tinted shadows, 12/16/22 corners, pill buttons and tabs, Inter.

STORY: Staff recognise the app they support, find their queue at once, and read state from the status pills.

FIRST VIEWPORT: White sidebar left, the current tab in a soft green pill with its icon in a raised green disc;
white top bar with scope pill, search and avatar; the green banner with title, description, Live data pill and the
main action as a white pill; green sub-function pills; content cards below.

FORM: Brief-pinned (the mobile app); the roll ran and the pinned brief overrides its assignment. seed:a071eb8e7a76e649. Signature move: the app's raised green
disc on the current tab; the gold arc only where a photo sits (sign-in panel, dashboard photo slot).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Notes

- Inter is pinned by the brief (it is the app's typeface); the detector's overused-font warning is accepted.
- The dashboard greeting "Hamos sa Milagros!" above the title is existing brand copy, kept.
