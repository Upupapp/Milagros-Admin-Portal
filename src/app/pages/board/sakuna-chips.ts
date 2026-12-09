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
  .filter { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; display: inline-flex; align-items: center; gap: var(--s-1); }
  .filter:hover { background: var(--brand-wash); }
  .filter.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
  /* The corner is half of one row's height: a one-line switch is the same pill, and a switch that wraps keeps its options inside the track (designer, 9 Dec 2026). */
  .seg { display: inline-flex; flex-wrap: wrap; gap: var(--s-1); padding: var(--s-1); border-radius: calc(var(--ctl-sm) / 2 + var(--s-1)); background: var(--paper); }
  .seg button { min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 0; border-radius: var(--r-pill); background: transparent; color: var(--slate); font-size: var(--fs-sm); cursor: pointer; display: inline-flex; align-items: center; gap: var(--s-1); }
  .seg button.on { background: var(--white); color: var(--ink); font-weight: 500; box-shadow: var(--shadow-sm); }
  .seg .n { color: var(--muted); font-size: var(--fs-xs); }
  .notice { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
  .notice.ok { background: var(--green-50); color: var(--green); } .notice.bad { background: var(--rose-50); color: var(--rose); } .notice.warn { background: var(--gold-50); color: var(--gold-800); }
  .cap { font-size: var(--fs-xs); color: var(--muted); text-align: center; }
`;
