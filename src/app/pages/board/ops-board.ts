/**
 * FE-06: the board pieces shared by Sakuna › Command & response and Evacuee monitoring, in both builds. Those pages keep
 * their own logic and forms (and their specs); this adds the board look around them: a main column beside a sticky
 * detail panel, the phase strip of the Incident reports board, and the toolbar's small pill controls.
 */

/** A command case's phases in order, as the Incident reports board draws them (an older-app closure is Closed). */
export const CASE_PHASES = ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'] as const;

/** Where a phase sits in {@link CASE_PHASES}; an unknown phase is the first. */
export function phaseAt(phase: string | null | undefined): number {
  const i = (CASE_PHASES as readonly string[]).indexOf(phase === 'legacy_closed' ? 'closed' : (phase ?? ''));
  return i < 0 ? 0 : i;
}

/** The phase bar's segments: done, now and still to come; a closed case is all done. */
export function phaseBar(at: number, total: number = CASE_PHASES.length): string[] {
  const closed = at === total - 1;
  return Array.from({ length: total }, (_, i) => (closed ? 'end' : i < at ? 'done' : i === at ? 'now' : ''));
}

/** A severity or urgency word's tone, as on the Incident reports board. */
export function severityTone(s: string | null | undefined): string {
  const v = (s ?? '').toLowerCase();
  return v === 'critical' || v === 'high' ? 'rose' : v === 'moderate' || v === 'medium' ? 'gold' : 'slate';
}

/** Board CSS for these pages (added after the board kit's): kept short, they also load the forms' own CSS. */
export const OPS_BOARD_STYLES = `
  .card { border-radius: var(--r-xl); }
  .bmain { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
  details.fold > summary { cursor: pointer; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); }
  details.fold > summary::after { content: 'Show'; margin-left: auto; font-size: var(--fs-sm); color: var(--brand-700); font-weight: 500; }
  details.fold[open] > summary::after { content: 'Hide'; }
  details.fold > summary::-webkit-details-marker { display: none; }
  details.fold:not([open]) { gap: 0; }
  .toolbar .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .toolbar .pick { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
  .toolbar .pick select, .toolbar .bsearch input { width: 100%; min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
  .toolbar .bsearch input { min-height: var(--ctl); padding-left: var(--s-7); }
  .toolbar .pick select { width: auto; max-width: 100%; }
  .bcard h2 .bnote { font-weight: 400; margin-left: var(--s-1); }
  .blist { min-width: 560px; }
  .blist .r { text-align: right; white-space: nowrap; }
  .blist td .tag { margin-top: var(--s-1); }
  .blist tr.fresh td:first-child { box-shadow: inset 3px 0 0 var(--gold-600); }
  .bar { display: flex; gap: var(--s-0); margin-bottom: var(--s-1); }
  .bar i { width: var(--s-4); height: var(--s-1); border-radius: var(--r-pill); background: var(--line); }
  .bar i.done { background: var(--brand); } .bar i.now { background: var(--processing); } .bar i.end { background: var(--green); }
  .bpanel .ref { font-weight: 500; }
  .bpanel .wrap { gap: var(--s-2); align-items: center; }
  /* QA (1 Dec 2026): in a narrow panel the six labels wrap to more rows instead of running together ("DispatchedResponding"). */
  .stages { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 4.75rem), 1fr)); gap: var(--s-2) var(--s-2); }
  .stages li { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); min-width: 0; text-align: center; font-size: var(--fs-2xs); line-height: 1.25; color: var(--muted); overflow-wrap: anywhere; }
  .dotc { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--brand-200); background: var(--white); }
  .stages .done .dotc { border-color: var(--brand); background: var(--brand); }
  .stages .now .dotc { border-color: var(--gold-600); background: var(--gold); }
  .stages .now { color: var(--ink); font-weight: 500; }
  .loc { display: flex; gap: var(--s-2); align-items: flex-start; padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); color: var(--muted); font-size: var(--fs-sm); }
  .loc p { margin: 0; color: var(--text); overflow-wrap: anywhere; }
  .bfoot .btn.primary { flex: 1 1 auto; justify-content: center; }
  .bfoot .btn { min-height: var(--ctl); }
  .bmeta { border-top: 1px solid var(--line); padding-top: var(--s-3); }
  .bmeta summary { cursor: pointer; font-size: var(--fs-sm); color: var(--muted); }
`;
