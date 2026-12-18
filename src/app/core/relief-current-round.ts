import { Injectable, inject, signal } from '@angular/core';
import { API_CONFIG } from './api-config';
import { ReliefOperationsApi } from './relief-operations-api';
import { readProgramRules, type ProgramRuleSummary } from './relief-program-summary';

/** One relief program's current round: the round its published rule names. */
export interface CurrentRoundRow {
  program: { key: string; label: string };
  cycleId: string;
  label: string;
  opens_at: string;
  closes_at: string;
  office_id: string;
  open: boolean;
  /** True when this person may move the program to a new round (save and publish its rule). */
  canMove: boolean;
}

/**
 * Owner (17 Dec 2026, "polish that flow, for even a beginner"): every relief page says which round new requests go into.
 * A relief program's current round is the round its published rule names, so it is read from the rules, once per page
 * session, and again after Start the next round.
 */
@Injectable({ providedIn: 'root' })
export class CurrentRound {
  private readonly operations = inject(ReliefOperationsApi);
  private readonly config = inject(API_CONFIG);
  readonly rows = signal<CurrentRoundRow[] | null>(null);
  readonly summaries = signal<ProgramRuleSummary[]>([]);
  /** Every program and its rule were read: an empty list then really means no program gives relief yet. */
  readonly complete = signal(false);
  private loading: Promise<void> | null = null;
  load(force = false): Promise<void> {
    if (this.config.mode !== 'api' || !this.config.baseUrl) return Promise.resolve();
    if (this.loading && !force) return this.loading;
    if (this.rows() && !force) return Promise.resolve();
    this.loading = this.read().finally(() => (this.loading = null));
    return this.loading;
  }
  private async read() {
    try {
      const programs: { key: string; label: string }[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 5; i++) {
        const page = await this.operations.programs(cursor);
        for (const row of page.items) if (row.can_open.allowed) programs.push({ key: row.program.key, label: row.program.label });
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      const list = await readProgramRules(this.operations, programs);
      this.summaries.set(list);
      this.complete.set(!list.some((p) => p.state === 'unknown'));
      this.rows.set(
        list
          .filter((p) => p.state === 'published' && p.cycleId && p.cycle)
          .map((p) => ({
            program: { key: p.key, label: p.label },
            cycleId: p.cycleId!,
            label: p.cycle!.label,
            opens_at: p.cycle!.opens_at,
            closes_at: p.cycle!.closes_at,
            office_id: p.cycle!.office_id,
            open: p.cycleOpen !== false,
            canMove: p.canMove === true,
          })),
      );
    } catch {
      this.complete.set(false);
      this.rows.set([]);
    }
  }
}

/**
 * Relief plan B2 (18 Dec 2026): a new relief operation moves every relief program to it, so it is offered only to
 * someone who can add operations (Manage relief catalogue, on their own account) and may save and publish the rule of
 * every program it moves. With no relief program yet (a new system) there is nothing to move, so the catalogue right is
 * enough: the first operation is made before any program can be given an allowance (19 Dec 2026). Null: still reading.
 */
export function canStartRound(catalogue: boolean, rows: CurrentRoundRow[] | null, complete = true): boolean {
  // An empty list counts as a new system only when every program was read: a failed read must not offer the first
  // operation to a system that has relief programs.
  return catalogue && Array.isArray(rows) && (rows.length ? rows.every((r) => r.canMove) : complete);
}
