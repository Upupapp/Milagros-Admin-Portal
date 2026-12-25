import { Injectable, inject, signal } from '@angular/core';
import { AccessService } from './access';
import { API_CONFIG } from './api-config';
import { ReliefOperationsApi } from './relief-operations-api';
import { readProgramRules, type ProgramRuleSummary } from './relief-program-summary';
import { SuperAdminRelief } from './super-admin-relief';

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

/** How long an answer stands before a relief page that opens reads it again. */
const FRESH_MS = 5 * 60_000;

/**
 * Owner (17 Dec 2026, "polish that flow, for even a beginner"): every relief page says which round new requests go into.
 * A relief program's current round is the round its published rule names, so it is read from the rules, once for the
 * relief pages opened within five minutes, and again after Start the next round.
 *
 * D3 (25 Dec 2026): the municipality's computers are shared, and signing out or View as changes the person in the same
 * browser tab. The next person got the last one's answer ("None giving now"), and a tab open since morning still named an
 * operation closed on another computer. So the answer belongs to the person it was read for, and it is read again once
 * it is old.
 */
@Injectable({ providedIn: 'root' })
export class CurrentRound {
  private readonly operations = inject(ReliefOperationsApi);
  private readonly config = inject(API_CONFIG);
  private readonly access = inject(AccessService);
  private readonly superAdmin = inject(SuperAdminRelief);
  readonly rows = signal<CurrentRoundRow[] | null>(null);
  readonly summaries = signal<ProgramRuleSummary[]>([]);
  /** Every program and its rule were read: an empty list then really means no program gives relief yet. */
  readonly complete = signal(false);
  /**
   * P3-7 (26 Dec 2026): what was read stays on the screen when reading it again fails. `stale` says that this happened to
   * a full answer, and `shownAt` from when it is (epoch milliseconds; null while there is none).
   */
  readonly stale = signal(false);
  readonly shownAt = signal<number | null>(null);
  /** A read is on its way: "could not be read again" is not said meanwhile, its answer may be there in a moment. */
  readonly reading = signal(false);
  /** Something here was changed since the answer was read, so an older answer no longer stands for a failed read. */
  private outdated = false;
  private loading: Promise<void> | null = null;
  /** Whose answer `rows` is, when it came, and the newest read's number. */
  private owner = '';
  private readAt = 0;
  private latest = 0;
  /** The person signed in, the person whose view is open, and what the portal opened to the Super Admin since. */
  private who(): string {
    return [this.access.signedIn?.()?.id ?? '', this.access.current().id, this.superAdmin.opened()].join('|');
  }
  /** `force`: read it now, however new the answer is. `changed`: the person just changed where a program gives relief. */
  load(force = false, changed = false): Promise<void> {
    if (this.config.mode !== 'api' || !this.config.baseUrl) return Promise.resolve();
    const who = this.who(),
      same = who === this.owner;
    if (same && !force) {
      if (this.loading) return this.loading;
      // A read that failed is no answer: the next page that opens asks again, not only after five minutes.
      const answered = !this.stale() && (!!this.rows()?.length || this.complete());
      if (answered && Date.now() - this.readAt < FRESH_MS) return Promise.resolve();
    }
    if (changed || !same) this.outdated = changed;
    if (!same) {
      this.owner = who;
      this.stale.set(false);
      this.shownAt.set(null);
      if (this.rows()) {
        this.rows.set(null);
        this.summaries.set([]);
        this.complete.set(false);
      }
    }
    this.reading.set(true);
    const run = ++this.latest,
      done = this.read(run, same && !this.outdated && (this.complete() || !!this.rows()?.length)).then(async () => {
        if (run === this.latest) {
          this.loading = null;
          this.reading.set(false);
        }
        // A newer read overtook this one: whoever waits for this one waits for that answer.
        else await this.loading;
      });
    this.loading = done;
    return done;
  }
  /** `keep`: an answer is on screen, and reading it again never replaces it with a failed read, or a full one with a part. */
  private async read(run: number, keep: boolean) {
    try {
      const programs: { key: string; label: string }[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 5; i++) {
        const page = await this.operations.programs(cursor);
        for (const row of page.items) if (row.can_open.allowed) programs.push({ key: row.program.key, label: row.program.label });
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      const list = await readProgramRules(this.operations, programs),
        complete = !list.some((p) => p.state === 'unknown');
      // An older answer that comes last never replaces the newer one.
      if (run !== this.latest) return;
      this.readAt = Date.now();
      if (keep && !complete && this.complete()) return this.stale.set(true);
      if (complete) this.outdated = false;
      this.stale.set(false);
      this.shownAt.set(this.readAt);
      this.summaries.set(list);
      this.complete.set(complete);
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
      if (run !== this.latest) return;
      this.readAt = Date.now();
      if (keep) return this.stale.set(this.complete());
      this.stale.set(false);
      this.shownAt.set(null);
      this.complete.set(false);
      this.rows.set([]);
    }
  }
}

/** One program's allowance in an operation, as Operations shows it under What families get (22 Dec 2026). */
export interface OperationGets {
  key: string;
  program: string;
  /** "1 pack of Family food pack per family, every 7 days"; '' when its words could not be made. */
  summary: string;
  /** This person may change the allowance (save and publish the program's rule). */
  canMove: boolean;
}
/**
 * What families get in each operation (owner, 22 Dec 2026: "combine them but still the name is operations"): each program
 * whose published allowance names the operation, with that allowance in words, by operation id.
 */
export function getsByOperation(rows: CurrentRoundRow[] | null, summaries: ProgramRuleSummary[]): Map<string, OperationGets[]> {
  const words = new Map(summaries.map((p) => [p.key, p.summary])),
    out = new Map<string, OperationGets[]>();
  for (const r of rows ?? []) {
    const list = out.get(r.cycleId) ?? [];
    if (!list.some((g) => g.key === r.program.key))
      list.push({ key: r.program.key, program: r.program.label, summary: words.get(r.program.key) ?? '', canMove: r.canMove });
    out.set(r.cycleId, list);
  }
  return out;
}

/**
 * Relief plan B2 (18 Dec 2026): a new relief operation moves every relief program to it, so it is offered only to
 * someone who can add operations (Manage relief catalogue, on their own account) and may save and publish the rule of
 * every program it moves. With no relief program yet (a new system) there is nothing to move, so the catalogue right is
 * enough: the first operation is made before any program can be given an allowance (19 Dec 2026). Null: still reading.
 * `sees` (25 Dec 2026): someone who can open no relief program at all is not on a new system, only not assigned to one:
 * no program would join the operation they start, so it would get no requests.
 */
export function canStartRound(catalogue: boolean, rows: CurrentRoundRow[] | null, complete = true, sees = true): boolean {
  // An empty list counts as a new system only when every program was read: a failed read must not offer the first
  // operation to a system that has relief programs.
  return catalogue && Array.isArray(rows) && (rows.length ? rows.every((r) => r.canMove) : complete && sees);
}
