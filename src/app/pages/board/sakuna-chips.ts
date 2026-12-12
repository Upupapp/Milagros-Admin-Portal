import { Person } from '../../core/access';
import { Mode, SAKUNA_GROUPS, visibleTabs } from '../../core/sakuna-groups';
import { BoardTab } from './board-kit';

/**
 * FE-01: a Sakuna group's tabs as a board's chips (the shell hides its own row on a board, `data.board`). Only the tabs
 * the person can open are listed, exactly as the shell's row and the sidebar decide (`core/sakuna-groups.ts`). Every
 * chip is a link; the board's own tab is the one whose `value` matches the board's selected path. `mode` picks the tabs of
 * the sample-data build (FE-06: Command & response and Evacuee monitoring are boards in both builds).
 */
export function groupChips(
  group: string,
  me: Person,
  counts: Record<string, number | string | null | undefined> = {},
  mode: Mode = 'api',
): BoardTab[] {
  const g = SAKUNA_GROUPS.find((x) => x.key === group);
  return g ? visibleTabs(g, me, mode).map((t) => ({ label: t.label, link: t.path, value: t.path, count: counts[t.path] })) : [];
}

/** Shared bits of the Sakuna boards' own CSS (the shared kit is not changed). */
export const SAKUNA_BOARD_STYLES = `
  /* Picker B (owner, 11 Dec 2026): a switch is a segmented bar with square corners, the same look as styles.css .segbar
     (owner, 12 Dec 2026, option A: a white bar, the chosen option solid brand green). */
  .seg { display: inline-flex; flex-wrap: wrap; gap: var(--s-0); max-width: 100%; padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); box-shadow: var(--shadow-sm); }
  .seg button { min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--slate); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: var(--s-1); white-space: nowrap; }
  .seg button:hover { background: var(--paper); color: var(--ink); }
  .seg button.on { background: var(--brand); color: var(--white); box-shadow: var(--shadow-brand); }
  .seg .n { color: var(--muted); font-size: var(--fs-xs); }
  .seg button.on .n { color: var(--brand-100); }
  @media (max-width: 720px) { .seg { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; } .seg button { flex: none; } }
  .notice { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
  .notice.ok { background: var(--green-50); color: var(--green); } .notice.bad { background: var(--rose-50); color: var(--rose); } .notice.warn { background: var(--gold-50); color: var(--gold-800); }
  .cap { font-size: var(--fs-xs); color: var(--muted); text-align: center; }
`;
