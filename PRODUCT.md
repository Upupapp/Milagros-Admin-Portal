# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

LGU staff of the Municipality of Milagros, Masbate: Super Admin, MSWDO staff, barangay secretaries and treasurers,
the municipal treasurer, content editors and auditors. They work mostly on office desktops.

## Product Purpose

The staff side of the Milagros citizen app. Staff verify residents, issue Digital IDs, process Dokyu document requests
and Tulong assistance applications, run Sakuna disaster work (incidents, evacuation, relief, damage, reports), record
payments, and manage what residents see in the mobile app (Balita, Events, banners, notifications, directory).

## Operating Context

- Access is granted per tab, then sub-function, item and action, scoped to the whole LGU or to chosen barangays
  (`docs/ACCESS_MODEL.md`). In API mode the backend decides through `GET /staff/me`.
- Statuses, fields and copy come from the mobile app (`Upupapp/Milagros-Mobile`); the status labels are the app's
  `app_status.dart` list and are never invented.
- Roles follow real LGU offices and positions (`docs/ROLES.md`).

## Capabilities and Constraints

- Angular 22. API mode by default (`npm start`, proxy to the consolidated backend); a sample-data mode remains for
  local demos (`npm run start:local`).
- Sample data only until LGU approval; no real person's data.
- No dead controls; a page stays about one scroll, otherwise a stepper or clusters.
- One scale for spacing, type, control heights and corners; colours only from the tokens in `src/styles.css`.

## Brand Commitments

- The Milagros mobile app is the visual reference for the portal (owner decision, 6 Nov 2026): its seal-derived
  forest green, gold accent, light surfaces and soft rounded cards.
- The official municipal seal is used as the portal mark; its use still needs LGU confirmation.

## Evidence on Hand

- Municipal seal: `public/` assets. Barangays and PSA figures: `core/barangays.ts`.
- No real staff, resident or payment data. LGU photos need written approval before use.

## Product Principles

1. The portal and the app are one service: what staff see should feel like the same Milagros residents use.
2. The task comes first: queues, records and next steps must be scannable at a glance.
3. Show only what the person can open; never a dead end.
4. Facts about Milagros need a source; everything else reads as a sample.
