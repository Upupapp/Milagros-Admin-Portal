import { Person } from '../../core/access';
import { SAKUNA_GROUPS, visibleTabs } from '../../core/sakuna-groups';
import { BoardTab } from './board-kit';

/**
 * FE-01: a Sakuna group's tabs as a board's chips (the shell hides its own row on a board, `data.board`). Only the tabs
 * the person can open are listed, exactly as the shell's row and the sidebar decide (`core/sakuna-groups.ts`). Every
 * chip is a link; the board's own tab is the one whose `value` matches the board's selected path.
 */
export function groupChips(group: string, me: Person, counts: Record<string, number | string | null | undefined> = {}): BoardTab[] {
  const g = SAKUNA_GROUPS.find((x) => x.key === group);
  return g ? visibleTabs(g, me, 'api').map((t) => ({ label: t.label, link: t.path, value: t.path, count: counts[t.path] })) : [];
}

/** Shared bits of the Sakuna boards' own CSS (the shared kit is not changed). */
export const SAKUNA_BOARD_STYLES = `
  .filter { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; display: inline-flex; align-items: center; gap: var(--s-1); }
  .filter:hover { background: var(--brand-wash); }
  .filter.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
  .seg { display: inline-flex; flex-wrap: wrap; gap: var(--s-1); padding: var(--s-1); border-radius: var(--r-pill); background: var(--paper); }
  .seg button { min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 0; border-radius: var(--r-pill); background: transparent; color: var(--slate); font-size: var(--fs-sm); cursor: pointer; display: inline-flex; align-items: center; gap: var(--s-1); }
  .seg button.on { background: var(--white); color: var(--ink); font-weight: 500; box-shadow: var(--shadow-sm); }
  .seg .n { color: var(--muted); font-size: var(--fs-xs); }
  .notice { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
  .notice.ok { background: var(--green-50); color: var(--green); } .notice.bad { background: var(--rose-50); color: var(--rose); } .notice.warn { background: var(--gold-50); color: var(--gold-800); }
  .phone { width: min(100%, 300px); aspect-ratio: 300 / 600; margin: 0 auto; border: 8px solid var(--ink); border-radius: var(--r-phone); background: var(--ink); box-shadow: var(--shadow-sm); }
  .screen { height: 100%; border-radius: var(--r-phone-in); background: var(--paper); overflow: hidden; display: flex; flex-direction: column; font-size: var(--fs-xs); color: var(--text); }
  .cap { font-size: var(--fs-xs); color: var(--muted); text-align: center; }
`;
