import type { ReliefOperationsApi } from './relief-operations-api';
import type { RuleContext } from './relief-operations-types';
import { qtyUnit } from './relief-qty';
import { unfinishedAllowance, type UnfinishedAllowance } from './relief-unfinished';

/**
 * Owner (17 Dec 2026, "why is other tulong programs like aics are here if this is in relief?"; again 19 Dec 2026, "tulong
 * is in a separate tab, this relief and logistics is only for relief requests"): Relief & logistics shows only the
 * programs that give relief (a relief rule, published or not; on Operations since 22 Dec 2026). Hand out offers only those with a published rule.
 */
export interface ProgramRuleSummary {
  key: string;
  label: string;
  /** published: gives relief now; none: no published rule; unknown: its rule could not be read. */
  state: 'published' | 'none' | 'unknown';
  /** "1 pack of Family food pack per family, every 7 days", or '' without a published rule. */
  summary: string;
  /** The relief cycle the published rule uses. */
  cycleId: string | null;
  /** False when that cycle is closed: new requests can't be given the program until a rule on an open cycle is published. */
  cycleOpen?: boolean;
  /** The round's name, dates and office, for "Current round" and Start the next round. */
  cycle?: { label: string; opens_at: string; closes_at: string; office_id: string } | null;
  /** True when this person may save and publish the program's rule (Tulong Approve on the program). */
  canMove?: boolean;
  /** True when the program has a relief rule at all: published, saved but not published, or stopped. */
  hasRule?: boolean;
  /** Matrix S S7.11: an allowance saved after the published one and not published (a move left half done). */
  unfinished?: UnfinishedAllowance | null;
}

const roundOf = (context: RuleContext, id: string) => {
  const c = (context.options.cycles ?? []).find((x) => x.id === id);
  return c ? { label: c.label, opens_at: c.opens_at, closes_at: c.closes_at, office_id: c.office?.id ?? '' } : null;
};
/** What a published rule gives, in one plain line. */
export function ruleSummary(context: RuleContext): string {
  const active = context.head?.active,
    item = active?.material.items[0];
  if (!active || !item) return '';
  const label = context.options.items.find((i) => i.id === item.item_id)?.label ?? 'the item',
    amount = qtyUnit(item.quantity_rule.amount, item.unit.unit_code),
    who = active.material.coverage.unit === 'canonical_person' ? 'person' : 'family',
    allowance = active.material.coverage.allowance,
    // Relief plan 4.3: the allowance in the words the app shows; older rules keep their repeat rule.
    often = allowance
      ? allowance.period === 'rolling_days'
        ? `every ${allowance.days} ${allowance.days === 1 ? 'day' : 'days'}`
        : allowance.period === 'calendar_week'
          ? 'once a week'
          : allowance.period === 'calendar_month'
            ? 'once a month'
            : 'once in this operation'
      : active.material.coverage.repeat === 'once_per_cycle'
        ? 'once per operation'
        : 'more than once, up to that amount';
  return `${item.quantity_rule.kind === 'maximum' ? 'Up to ' : ''}${amount} of ${label} per ${who}, ${often}`;
}

/** Reads each program's rule, four at a time. A program whose rule can't be read is `unknown`, never hidden as `none`. */
export async function readProgramRules(
  api: Pick<ReliefOperationsApi, 'rules'>,
  programs: { key: string; label: string }[],
  signal?: AbortSignal,
): Promise<ProgramRuleSummary[]> {
  const out: ProgramRuleSummary[] = programs.map((p) => ({ ...p, state: 'unknown', summary: '', cycleId: null }));
  let next = 0;
  const worker = async () => {
    while (next < programs.length && !signal?.aborted) {
      const i = next++;
      try {
        const context = await api.rules(programs[i]!.key, signal),
          active = context.head?.active ?? null;
        out[i] = {
          ...out[i]!,
          state: active ? 'published' : 'none',
          summary: ruleSummary(context),
          cycleId: active?.material.cycle_id ?? null,
          cycleOpen: active ? (context.options.cycles ?? []).some((c) => c.id === active.material.cycle_id && c.active) : undefined,
          cycle: active ? roundOf(context, active.material.cycle_id) : null,
          canMove: !!context.capabilities?.save_draft?.allowed,
          hasRule: !!(context.head && (context.head.active || context.head.draft || context.head.last_revocation)),
          unfinished: unfinishedAllowance(context),
        };
      } catch {
        // Left as unknown: a failed read is not a sign the program gives no relief.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, programs.length) }, worker));
  return out;
}

/**
 * The keys of the programs the server lets this person open. A program whose office is not in the office directory is
 * listed but can't be opened, and asking for its rules only gets a refusal, so callers read rules for these keys only.
 */
export async function openablePrograms(api: Pick<ReliefOperationsApi, 'programs'>, signal?: AbortSignal, pages = 5): Promise<Set<string>> {
  const keys = new Set<string>();
  let cursor: string | undefined;
  for (let i = 0; i < pages; i++) {
    const page = await api.programs(cursor, signal);
    for (const row of page.items) if (row.can_open.allowed) keys.add(row.program.key);
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
  }
  return keys;
}

/**
 * The programs Hand out offers: those that give relief. If none could be confirmed, the ones whose rule couldn't be read;
 * a program known to have no relief rule is never offered (19 Dec 2026).
 */
export function handOutPrograms(list: ProgramRuleSummary[]): ProgramRuleSummary[] {
  const published = list.filter((p) => p.state === 'published');
  return published.length ? published : list.filter((p) => p.state === 'unknown');
}
