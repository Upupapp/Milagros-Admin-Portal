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
          })),
      );
    } catch {
      this.rows.set([]);
    }
  }
}
