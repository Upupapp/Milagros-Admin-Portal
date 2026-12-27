/**
 * Residents redesign (owner, 24 Nov 2026): a slim toolbar over a split page. The list is a column of compact cards on
 * the left; the selected card's panel sits on the right, sticky, with its main actions at the top. Below 1000px the two
 * stack, the panel first.
 */
export const SPLIT_STYLES = `
  .slim { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .slim h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
  .slim .count { color: var(--muted); font-size: var(--fs-xs); }
  .lhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); }
  .lhead .count { margin-left: auto; color: var(--muted); font-size: var(--fs-xs); white-space: nowrap; }
  .lhead .search { flex: 1 1 200px; margin-left: 0; }
  :is(.slim, .lhead) .search { position: relative; display: flex; align-items: center; color: var(--muted); }
  .slim .search { flex: 0 1 300px; margin-left: var(--s-2); }
  :is(.slim, .lhead) .search app-icon { position: absolute; left: var(--s-2); }
  :is(.slim, .lhead) .search input { width: 100%; box-sizing: border-box; min-height: var(--ctl-sm); height: var(--ctl-sm); padding: 0 var(--s-2) 0 var(--s-7); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-xs); }
  .slim .end { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); margin-left: auto; }
  .seg { display: inline-flex; align-items: stretch; gap: var(--s-0); box-sizing: border-box; height: var(--ctl-sm); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
  .seg button { padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--slate); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--brand); color: var(--white); }
  .seg button:disabled { cursor: default; opacity: 0.6; }
  .split { display: grid; grid-template-columns: min(400px, 40%) minmax(0, 1fr); gap: var(--s-4); align-items: start; }
  .split > * { min-width: 0; }
  .side-list { display: flex; flex-direction: column; gap: var(--s-2); }
  .cards { display: flex; flex-direction: column; gap: var(--s-2); margin: 0; padding: 0; list-style: none; }
  .pick { display: flex; flex-direction: column; gap: var(--s-1); width: 100%; box-sizing: border-box; padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; text-align: left; cursor: pointer; box-shadow: var(--shadow-sm); }
  .pick:hover { border-color: var(--brand-200); }
  .pick[aria-current='true'] { border-color: var(--brand); box-shadow: inset 3px 0 0 var(--brand), var(--shadow-sm); }
  .pick:disabled { cursor: default; }
  .pick .top { display: flex; align-items: center; gap: var(--s-2); }
  .pick .name { flex: 1; min-width: 0; font-size: var(--fs-sm); font-weight: 500; overflow-wrap: anywhere; }
  .pick small, .pick .meta { color: var(--muted); font-size: var(--fs-xs); }
  /* UI review FE-14: a reference keeps its normal hyphens. */
  .pick .ref { font-variant-numeric: normal; }
  .panel { position: sticky; top: var(--s-3); max-height: calc(100vh - var(--s-6)); overflow-y: auto; border: 1px solid var(--brand-200); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow); }
  .panel-head { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); background: var(--brand-wash); }
  .panel-head .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .panel-head h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; overflow-wrap: anywhere; }
  .panel-head .meta { margin-left: auto; color: var(--muted); font-size: var(--fs-xs); }
  .panel-body { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-3) var(--s-4); }
  .panel-empty { margin: 0; padding: var(--s-4); color: var(--muted); font-size: var(--fs-sm); }
  .scorebar { flex: 1; min-width: var(--s-8); height: 6px; border-radius: var(--r-pill); background: var(--paper); overflow: hidden; }
  .scorebar i { display: block; height: 100%; border-radius: inherit; background: var(--rose); }
  @media (max-width: 1000px) {
    .split { grid-template-columns: minmax(0, 1fr); }
    .panel { position: static; max-height: none; order: -1; }
    .slim .search { flex: 1 1 100%; margin-left: 0; }
  }
`;
