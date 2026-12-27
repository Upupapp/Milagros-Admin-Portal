/**
 * The Residents split pages (owner-approved boards, 24 Nov 2026): a 400px list of slim cards on the left and a sticky
 * panel for the chosen one on the right, its actions at the top. Below 1000px wide the panel stacks above the list.
 * The page's own gradient background shows around them; only the cards and the panel are white.
 */
export const SPLIT_CSS = `
  .split { display: grid; grid-template-columns: min(400px, 40%) minmax(0, 1fr); gap: var(--s-4); align-items: start; }
  .split-list { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
  .split-list ul { display: flex; flex-direction: column; gap: var(--s-2); margin: 0; padding: 0; list-style: none; }
  .split-card { position: relative; display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); box-shadow: var(--shadow-sm); }
  .split-card:hover { border-color: var(--brand-200); }
  .split-card.on { border-color: var(--brand); box-shadow: inset 3px 0 0 var(--brand); }
  .split-panel { position: sticky; top: var(--s-3); display: flex; flex-direction: column; min-width: 0; max-height: calc(100vh - 2 * var(--s-3)); overflow: auto; border: 1px solid var(--brand-200); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow); }
  .split-head { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4); background: var(--brand-wash); border-bottom: 1px solid var(--line); }
  .split-body { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-3) var(--s-4) var(--s-4); }
  .slim-search { position: relative; display: flex; align-items: center; flex: 0 1 300px; color: var(--muted); }
  .slim-search input { width: 100%; min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-sm); }
  .seg { display: inline-flex; gap: var(--s-0); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
  .seg button { min-height: calc(var(--ctl-sm) - 2 * var(--s-0) - 2px); padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--slate); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; white-space: nowrap; }
  .seg button:hover { color: var(--ink); background: var(--brand-wash); }
  .seg button.on { background: var(--brand); color: var(--white); }
  @media (max-width: 1000px) {
    .split { grid-template-columns: minmax(0, 1fr); }
    .split-panel { order: -1; position: static; max-height: none; }
  }
`;

/**
 * On a narrow screen the panel sits above (or below) the list, so bring it into view when a card is chosen. `below` is
 * the width the page stacks at: 1000px here, 1100px on the boards (board-kit's .bsplit).
 */
export function showPanel(panel: HTMLElement | null | undefined, below = 1000) {
  if (panel && typeof matchMedia === 'function' && matchMedia(`(max-width: ${below}px)`).matches)
    panel.scrollIntoView?.({ block: 'start' });
}
