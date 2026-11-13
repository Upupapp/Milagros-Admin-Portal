---
name: Milagros Admin Portal
description: The staff side of the Milagros citizen app, wearing the app's own seal palette.
colors:
  brand: "#347800"
  brand-600: "#2c6600"
  brand-700: "#245500"
  brand-800: "#194000"
  brand-900: "#122e00"
  brand-300: "#a1c879"
  brand-200: "#c2dda8"
  brand-100: "#e1eed4"
  brand-50: "#eff5e9"
  brand-wash: "#f7faf4"
  glow: "#ddebce"
  gold: "#ff9f16"
  gold-300: "#ffb957"
  gold-600: "#b48414"
  gold-800: "#8a5a00"
  gold-50: "#fff6e0"
  processing: "#2f62f5"
  processing-700: "#1836a8"
  processing-50: "#eef4ff"
  green: "#1a7a45"
  green-50: "#e6f7ed"
  rose: "#b7393d"
  rose-50: "#ffe8e8"
  slate: "#475569"
  slate-50: "#f0f2f6"
  ink: "#1a2336"
  text: "#334155"
  muted: "#5f6a7d"
  line: "#e6ecf5"
  paper: "#f4f6fa"
  white: "#ffffff"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.8px"
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.4px"
  title-lg:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.5px"
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "-0.2px"
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'cv11', 'ss01'"
  body-sm:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.45
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "22px"
  pill: "999px"
spacing:
  s-0: "2px"
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "20px"
  s-6: "24px"
  s-7: "32px"
  s-8: "40px"
components:
  button:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.brand-wash}"
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.white}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.brand-600}"
  button-primary-disabled:
    backgroundColor: "{colors.slate-50}"
    textColor: "{colors.muted}"
  button-on-banner:
    backgroundColor: "{colors.white}"
    textColor: "{colors.brand-700}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "36px"
  button-on-banner-hover:
    backgroundColor: "{colors.brand-50}"
  button-danger-solid:
    backgroundColor: "{colors.rose}"
    textColor: "{colors.white}"
    rounded: "{rounded.pill}"
  status-pill-green:
    backgroundColor: "{colors.green-50}"
    textColor: "{colors.green}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "4px 8px"
  status-pill-gold:
    backgroundColor: "{colors.gold-50}"
    textColor: "{colors.gold-800}"
    rounded: "{rounded.pill}"
    padding: "4px 8px"
  status-pill-rose:
    backgroundColor: "{colors.rose-50}"
    textColor: "{colors.rose}"
    rounded: "{rounded.pill}"
    padding: "4px 8px"
  status-pill-slate:
    backgroundColor: "{colors.slate-50}"
    textColor: "{colors.slate}"
    rounded: "{rounded.pill}"
    padding: "4px 8px"
  status-pill-blue:
    backgroundColor: "{colors.processing-50}"
    textColor: "{colors.processing-700}"
    rounded: "{rounded.pill}"
    padding: "4px 8px"
  subtab:
    backgroundColor: "{colors.white}"
    textColor: "{colors.slate}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "32px"
  subtab-active:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.white}"
  filter-chip-on:
    backgroundColor: "{colors.brand-50}"
    textColor: "{colors.brand-700}"
    rounded: "{rounded.pill}"
    height: "32px"
  nav-tab:
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    height: "36px"
  nav-tab-active:
    backgroundColor: "{colors.brand-50}"
    textColor: "{colors.brand-700}"
  nav-tab-active-disc:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.white}"
    rounded: "{rounded.pill}"
    size: "32px"
  card:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.lg}"
    padding: "16px"
  page-banner:
    backgroundColor: "{colors.brand-700}"
    textColor: "{colors.white}"
    typography: "{typography.headline}"
    rounded: "{rounded.xl}"
    padding: "20px"
  stat-tile:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.lg}"
    padding: "12px"
  input:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
    height: "36px"
  search-box:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "36px"
---

# Design System: Milagros Admin Portal

## Overview

**Creative North Star: "The Other Side of the Same App"**

The portal is the staff side of the Milagros citizen app, and it looks like it. It turns down the usual admin look (navy rail, royal-blue buttons) and uses the app's seal palette instead: seal green for whatever staff can act on, deep green for the banner that opens every page, gold as a small warm accent, and pale, green-glowing paper behind white cards. The palette is a port of the mobile app's `lib/theme/app_colors.dart` (the `brand*` and `gold*` ramps from the official municipal seal) and `lib/theme/soft_widget.dart` (`SoftColors`: page, line, ink, muted, header glow, the verified, pending and danger inks and washes). If a value here and one in those files disagree, the app files are the origin, and the portal's `:root` in `src/styles.css` is what ships.

This is an Operate surface: queues, records and next steps, read at a glance on office desktops. The page is dense but soft. Every control is a pill, every card has generous 16px corners, shadows are faint and tinted green, and the type is one family (Inter) in three weights. The atmosphere comes from three places only: the green banner, the raised green disc on the current tab, and the glow in the top right of the page. Everything else stays quiet so that status pills carry the information.

Spacing, type sizes, control heights, corners and page rules are defined in `docs/STYLE.md`, and `scripts/style-check.test.mjs` enforces them. This file adds the visual world on top of that scale and does not restate or override it.

**Key Characteristics:**
- Seal green (`brand`) for actions, links and the current tab, and for nothing decorative.
- A deep-to-seal green banner on every page, with the page's main action as a white pill.
- The current sidebar tab's icon sits in a raised green disc, as in the app's centre nav action.
- Soft, green-tinted shadows. No grey or hard-offset depth.
- Pill buttons, pill tabs, pill status tags; cards at 16px, banners at 22px.
- Inter, weights 400/500/600 only.

## Colors

The palette is a forest-green seal ramp with an orange-gold accent on cool pale paper, plus four status tones that come from the app's status system.

### Primary
- **Seal Green** (`brand`): the one action colour. Primary buttons, active sub-function pills, the active stepper step, the current tab's disc, progress fills, focus outlines, caret and checkbox accents. Hover darkens it to **Pressed Green** (`brand-600`).
- **Deep Banner Green** (`brand-700`): the start of the banner gradient, link text, active-tab label text, and text on white pills that sit on green.
- **Forest Night** (`brand-800`, `brand-900`): selection text, and the low wave in the banner art at 28% opacity.
- **Green Tints** (`brand-300` to `brand-50`, `brand-wash`): `brand-50` is the soft disc and active-tab fill. `brand-wash` is the hover wash on rows, tabs and buttons, and the background of notes and side notes. `brand-100` and `brand-200` are hover borders, the line beside sub-menus, and banner body text.
- **Header Glow** (`glow`): the radial wash in the top right of the main column and the sign-in panel. It always fades to `rgba(221, 235, 206, 0)`, never to `transparent`, so the wash does not go grey (the same reasoning as the app's `headerGlowClear`).

### Secondary
- **Seal Gold** (`gold`): accent only. It appears as the gold arc on photo slots, the short underline under section headings, and the notification count badge. **Light Gold** (`gold-300`) is the "Hamos sa Milagros!" greeting on green. **Old Gold** (`gold-600`) marks the Tulong series in charts.

### Status tones
Status tones are for status and nothing else. Labels come from the app's `app_status.dart`, and `STATUS_TONE` in `src/app/core/ui.ts` maps each label to a tone.
- **Done Green** (`green` on `green-50`): approved, released, completed, verified, paid, live.
- **Waiting Gold** (`gold-800` on `gold-50`): pending review, waiting on requirements, unverified, paused.
- **Rejected Rose** (`rose` on `rose-50`): rejected, suspended, full, unmatched. A solid `rose` button is used only for destructive confirmation.
- **Neutral Slate** (`slate` on `slate-50`): draft, submitted, cancelled, closed, archived.
- **Processing Blue** (`processing-700` on `processing-50`): the "blue" tone (under verification, assigned, processing, scheduled). This is the app's `processing500/700/50` ramp.

### Neutral
- **Ink** (`ink`): headings, table values, button labels.
- **Body Slate** (`text`): body copy and inactive tab labels.
- **Muted** (`muted`): captions, table headers and hints (5.46:1 on white, as noted in `app_colors.dart`).
- **Hairline** (`line`): card borders, row dividers, top-bar and sidebar edges.
- **Paper** (`paper`): the page background and the search box fill.
- **White** (`white`): sidebar, top bar, cards, inputs and default buttons.

### Named Rules
**The Seal Green Rule.** `brand` marks what can be acted on or where you are: actions, links, the current tab. It is never a decorative fill.

**The Blue Is a Status Rule.** Processing blue appears only as the "blue" status tone. It is never a brand colour, a button, or an icon tile. A blue-toned avatar or stat icon is redrawn in the soft green disc (`brand-50` with `brand` or `brand-700`) because a person or a figure is not a status.

**The Open Tone Map Rule.** Live request lists use their own map (`requestTone` in `src/app/core/services-api.ts`). It differs from `STATUS_TONE`: for example, it shows "Mark to Release" and "Open" as blue and "Cancelled" and "Closed" as rose. The owner has not yet decided whether to align them. Do not resolve this in either direction without that decision, and do not add a third map.

## Typography

**Display Font:** Inter (with system-ui, sans-serif)
**Body Font:** Inter (with system-ui, sans-serif)

**Character:** One humanist sans that matches the app's typeface. The brief pins it. Hierarchy comes from size and a slight negative tracking on larger sizes, not from switching faces. `cv11` and `ss01` are on throughout, and figures in tables and stat tiles use tabular numerals.

### Hierarchy
- **Display** (600, 26px, 1.15, -0.8px): the dashboard greeting in Light Gold on green, and large KPI figures.
- **Headline** (600, 22px, 1.2, -0.4px): the page title in the banner, the sign-in heading, live-dashboard totals.
- **Title Large** (600, 20px, 1.1, -0.5px): figures on stat tiles and panel titles.
- **Title** (600, 16px, -0.2px): card headings. On the live dashboard, section headings use this size in Deep Banner Green with the gold underline (see Components).
- **Body** (400, 14px, 1.45): the default for body text, buttons and inputs. Banner descriptions are capped at 560px.
- **Body Small** (400, 13px): table cells, sub-menu links, sub-function pills, secondary text.
- **Label** (500, 12px): status pills, captions, table headers (400 in muted).

### Named Rules
**The Three Weights Rule.** Use 400 for reading, 500 for emphasis and active states, and 600 only for headings and large figures. No other weights.

## Layout

The layout is a two-column shell: a white sidebar on the left (248 to 280px) and a main column on the right. The main column has a white top bar (breadcrumbs, the scope pill, search, notifications, the account) and below it a content stack with 16px/20px padding and 12px gaps. Each page follows the same order: banner, a row of figures, a toolbar, then content (`docs/STYLE.md`, "A page is"). Cards are 16px inside and 12px apart. Stat tiles fill an auto-fit grid with a 165px minimum. Detail pages use auto-fit grids with a 220px minimum.

On narrow screens the sidebar collapses behind a Menu pill and opens full-width. The top bar reflows (the scope pill moves to the end of the row) and the content gutter drops to 12px. On coarse pointers, control heights grow by one step (36 to 44px for standard controls) so targets stay finger-sized.

Page-size rules (one scroll, steppers for multi-part tasks, ten table rows per page, no dead ends) are owner rules, recorded in `docs/STYLE.md`.

## Elevation & Depth

Depth comes from soft shadows with a green tint, taken from the app's soft widgets. Surfaces are white on pale paper and are separated by both a hairline and a faint shadow. Strong depth is kept for green surfaces: the banner and anything in seal green get a deeper green-cast shadow, so they read as lifted brand objects and not as grey cards.

### Shadow Vocabulary
- **Rest** (`box-shadow: 0 4px 14px rgba(30, 53, 24, .06)`): cards, stat tiles, the bell, the seal mark, button hover.
- **Raised** (`box-shadow: 0 8px 28px rgba(30, 53, 24, .08)`): lift on hover for linked tiles, the search suggestion panel.
- **Brand** (`box-shadow: 0 8px 20px rgba(52, 120, 0, .25)`): only on seal-green objects: the current tab's disc, active sub-function pill, active record tab, current stepper step, primary button hover.
- **Feature** (`box-shadow: 0 12px 28px rgba(36, 85, 0, .26)`): the green banner and dashboard hero, and the white pill hover on green.
- **Focus** (`box-shadow: 0 0 0 3px rgba(52, 120, 0, .15)`): inputs and selects on focus. Elsewhere `:focus-visible` is a 2px seal-green outline with a 2px offset.

### Named Rules
**The Green-Tinted Shadow Rule.** Every shadow is cast from the green family (`rgba(30, 53, 24, …)` or the brand greens). There are no neutral-black drop shadows and no hard offset shadows.

**The Brand Shadow Follows Brand Fill Rule.** The Brand shadow sits only under a surface filled with seal green. A white card never gets it.

## Shapes

The shapes are rounded and friendly, the same as the app. Anything you press or read as a token is a full pill (999px): buttons, status pills, sub-function pills, filter chips, record tabs, sidebar tabs, sub-menu links, the search box, the scope pill. Icon chips and avatars are full circles. Containers step up in radius with their size: small tiles at 8px, inputs and list rows at 12px, cards and panels at 16px, banners and summary panels at 22px. Borders are 1px hairlines. The banner clips its decorative art (two soft white halos in the top right at 6% opacity, and a low dark-green wave along the bottom).

## Components

### Buttons
Pill-shaped and calm, with seal green kept for the one action that matters.
- **Shape:** full pill (999px), 36px tall (44px on touch), 16px side padding, 8px icon gap.
- **Default:** white with a cool grey hairline and ink label. Hover adds the green wash, a `brand-200` border and the Rest shadow. Pressing scales to 0.98.
- **Primary:** seal green with a white 500 label. Hover goes to Pressed Green and adds the Brand shadow.
- **Disabled primary:** goes flat grey (`slate-50` fill, `line` border, muted label) and is not shown at half opacity. All other disabled buttons drop to 50% opacity.
- **On the banner:** the page's main action is a white pill with a Deep Banner Green label. Hover moves to `brand-50` with the Feature shadow. Secondary actions on the dashboard hero are translucent white pills (14% fill, 30% border).
- **Danger:** rose label for secondary destructive actions, and solid rose only to confirm.

### Status pills
- **Style:** a full pill with 4px/8px padding and a 12px/500 label, led by a 6px dot in the same colour as the text. Tone pairs are listed under Colors.
- **Plain variant:** no dot (for example "Live data" on the banner, white on 14% white).

### Sub-function pills and filter chips
- **Sakuna group tabs and board view chips** (under the banner; there is no row of sub-function pills, FE-17): white pills, 32px tall, slate 13px label. Hover adds the green wash. Active is solid seal green with a white label and the Brand shadow.
- **Filter chips** (above a list, one on at a time): the same pill. Active is a soft fill (`brand-50`, seal-green border, `brand-700` label), so a filter never looks like the page's main tab.
- **Record tabs** on detail pages follow the sub-function pattern at full 36px control height.

### Cards / Containers
- **Corner Style:** 16px (`lg`). Banners and the dashboard hero use 22px (`xl`).
- **Background:** white on paper.
- **Shadow Strategy:** Rest. Linked tiles lift 2px to Raised on hover, with a `brand-100` border.
- **Border:** 1px `line`.
- **Internal Padding:** 16px. Stat tiles use 12px.
- **Notes inside records:** 12px corners on the green wash, with ok, warn and bad variants on the green, gold and rose washes.

### Inputs / Fields
- **Style:** white, 1px cool grey hairline, 12px corners, 36px tall, 14px text. Labels sit above in 13px slate.
- **Focus:** the border turns seal green and the Focus ring appears. No outline.
- **Search box:** a pill on paper with the icon inset, in the top bar.

### Navigation
- **Sidebar:** white, with a hairline on the right edge. The seal mark sits in a white circle with the Rest shadow. Tabs are pills (36px, 14px, Body Slate) with a 32px circular icon slot. Hover adds the green wash and turns the icon seal green.
- **Current tab:** a `brand-50` pill with a `brand-700` 500 label.
- **Sub-menu:** inset under its tab behind a `brand-100` guide line, with 32px pill links. The active link uses the green wash and a `brand-700` label.
- **Group toggles:** collapsible cluster headers are 12px/500 muted, uppercase and letter-spaced at 1.1px. This treatment exists only for these sidebar toggles.
- **Top bar:** white, with a hairline on the bottom edge. The scope pill is `brand-50` with a `brand-100` border and a `brand-700` label. The notification count badge is gold with an ink 600 figure.

### The Raised Disc (signature)
The current tab's icon sits in a solid seal-green circle with a white glyph and the Brand shadow. It is a port of the app's raised centre nav disc. Only the current tab gets the disc, and it animates in over 0.2s with `cubic-bezier(.2, .7, .2, 1)`.

### The Green Banner (signature)
Every page opens on a 22px-cornered banner filled with `linear-gradient(145deg, brand-700 0%, brand 100%)` and the Feature shadow. In order, it holds:
- a 44px translucent icon chip,
- the page title (Headline, white) and a `brand-100` description,
- the data-mode pill ("Live data" or "Sample data"),
- the main action as a white pill.

Behind the content are two soft halos in the top right and the dark wave at the bottom. Banners have no gold arc.

### The Gold Arc (signature)
A 3px gold stroke with round caps, sweeping up across a green surface. It appears only where a photo sits or will sit: the sign-in brand panel and the photo slot on the sample-mode dashboard hero. The arc frames a photo and is not decoration for its own sake.

### Section heading (live dashboard)
An in-card section heading in the app's style: Title size (16px/600) in Deep Banner Green, followed by a short gold underline (28 by 3px, pill-rounded, 4px below the text). It marks sections within a card and does not replace card titles.

### Stat tiles
A white tile with a 36px icon chip in the soft green disc (`brand-50` with a `brand` icon), a Title Large figure in tabular numerals, and a muted caption. Every tile links to its landing page.

## Do's and Don'ts

### Do:
- **Do** take every colour from the `:root` tokens in `src/styles.css`, which trace to the app's `app_colors.dart` and `soft_widget.dart`.
- **Do** open every page with the green banner and put its main action there as a white pill.
- **Do** show the current tab with the Raised Disc, and use only one disc at a time.
- **Do** colour status pills only through `toneOf()` and `STATUS_TONE`, with labels from the app's status list.
- **Do** keep shadows in the green-tinted vocabulary (Rest, Raised, Brand, Feature, Focus).
- **Do** use spacing, type, control and corner values from `docs/STYLE.md` and never raw px.
- **Do** fade the header glow to `rgba(221, 235, 206, 0)`.

### Don't:
- **Don't** use processing blue (`processing`) as a brand, button, link or icon-tile colour. It is the "blue" status tone only.
- **Don't** bring back the navy rail or royal-blue actions that this world replaced.
- **Don't** draw the gold arc anywhere without a photo slot. Page banners don't carry it.
- **Don't** fill large areas with gold or use gold as an action colour. Gold is a small accent on green or white.
- **Don't** use neutral-black, grey or hard offset shadows.
- **Don't** use a weight other than 400, 500 or 600, or a typeface other than Inter.
- **Don't** align `requestTone` with `STATUS_TONE` (or the reverse) without the owner's decision.
- **Don't** put uppercase letter-spaced labels above headings. Uppercase tracking is only for the sidebar group toggles.
