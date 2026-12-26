import { Component, DestroyRef, ElementRef, Injector, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { ApiError, describeError } from '../../core/api-client';
import { noAnswer } from '../../core/lost-answer';
import { ReliefApi, type ReliefCycle, type ReliefCycleData, type ReliefPlanRead, type ReliefReferenceEdit } from '../../core/relief-api';
import { checkedUntilItCloses } from '../../core/relief-check-again';
import {
  PlanStock,
  fromSites,
  planError,
  planProblem,
  siteKey,
  toSites,
  toUnits,
  type PlanRow,
  type PlanSoFar,
} from '../../core/relief-plan';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { typedPart } from '../../core/typed-work';
import { revealAlert } from '../reveal-alert';
import { RELIEF_STYLES } from './relief-kit';
import { ReliefPlanEditor } from './relief-plan-editor';

const MAY_BE_SAVED =
  'No clear answer came back, so the plan may already be saved. Press Save the plan again when the signal is back: it is never saved twice.';

interface PlanSave {
  /** The rows as they were sent. */
  rows: string;
  body: ReliefReferenceEdit<ReliefCycleData>;
}

/**
 * R6 (25 Dec 2026): the plan by barangay of an operation that is already running. It could be made only before the
 * operation started, so needs that came in later led to a second operation, which takes the programs out of the first.
 * The server takes the whole operation with a change, so it goes back as it is, with only its plan changed.
 */
@Component({
  selector: 'app-relief-plan-change',
  imports: [ReliefPlanEditor],
  template: `
    <app-relief-plan-editor [stock]="stock" [office]="op().office_id" [(rows)]="rows" [soFar]="soFar()" [running]="true" [disabled]="busy()" />
    @if (error()) {
      <div class="rnote bad" role="alert" data-reveal>
        <p>{{ error() }}</p>
        @if (newer()) {
          <div class="racts"><button type="button" class="btn small" (click)="again.emit()">Show the plan as it is now</button></div>
        }
      </div>
    } @else if (note()) {
      <p class="rnote warn" role="status" data-reveal>{{ note() }}</p>
    }
    <div class="racts rfoot">
      <button type="button" class="btn primary" [disabled]="busy()" (click)="save()">{{ busy() ? 'Saving…' : 'Save the plan' }}</button>
      <button type="button" class="btn" [disabled]="busy()" (click)="cancel()">Cancel</button>
    </div>
  `,
  styles: [RELIEF_STYLES],
})
export class ReliefPlanChange implements OnInit {
  private readonly api = inject(ReliefApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly op = input.required<ReliefCycle>();
  /** The plan as last read, for what already left the warehouse; null for an operation without a plan. */
  readonly plan = input<ReliefPlanRead | null>(null);
  /** The operation as saved, with its new plan. */
  readonly saved = output<ReliefCycle>();
  readonly cancelled = output<void>();
  /** Someone else changed the operation: read it again and open its plan as it is now. */
  readonly again = output<void>();

  readonly stock = new PlanStock(inject(ReliefStockApi), this.api);
  readonly rows = signal<PlanRow[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  protected readonly newer = signal(false);
  /** Save was pressed: what is missing is said even before a row is changed. */
  private readonly tried = signal(false);
  private readonly start = signal('[]');
  private readonly changed = computed(() => JSON.stringify(this.rows()) !== this.start());

  /**
   * What already left the warehouse and what is on hold there for families. A pack on hold is off the free stock and still in
   * the plan: counted twice, no change could be saved on a hand-out day while families waited for their packs.
   */
  protected readonly soFar = computed<PlanSoFar>(() => {
    const items = this.stock.items(),
      out = new Map<string, bigint>(),
      held = new Map<string, bigint>(),
      holds = new Map<string, bigint>();
    for (const s of (this.newest() ?? this.plan())?.sites ?? []) {
      const precision = items.find((i) => i.id === s.item_id)?.precision ?? 0,
        units = (v: string | undefined) => toUnits(v, precision) ?? 0n,
        gone = units(s.handed_out_quantity) + units(s.released_waiting_quantity),
        kept = units(s.held_quantity);
      if (gone > 0n || s.handed_out > 0) out.set(s.id, gone);
      if (kept > 0n) {
        held.set(siteKey(s), kept);
        // Packs of an item taken out of use can't be handed out any more: locked in, that row would stop every change.
        if (!items.length || items.some((i) => i.id === s.item_id)) holds.set(s.id, kept);
      }
    }
    return { out, held, holds };
  });
  /** The plan as read when Save was pressed, for a row that was taken out (`kept`). */
  private readonly newest = signal<ReliefPlanRead | null>(null);
  /** The save whose answer was lost: it goes again just as it was, and the server makes the change once. */
  private readonly sent = signal<PlanSave | null>(null);
  /** What stops the save, in plain words; '' when it can go. */
  private readonly missing = computed(() =>
    !this.changed() && !this.sent()
      ? 'Nothing in the plan is changed yet.'
      : this.rows().length && this.stock.error()
        ? 'The stock free to give has to be read first. Press Try again above.'
        : planProblem(this.rows(), this.stock.giveable(), this.stock.look(), this.soFar()),
  );
  protected readonly note = computed(() => (this.tried() || this.changed() ? this.missing() : ''));
  /**
   * The operation these rows were taken from (25 Dec 2026). The page's Refresh may bring a newer one with a colleague's rows:
   * saved over that one, theirs were gone without a word. Over this one, the server refuses and the person looks first. The
   * person's own save that arrived late is the newer one: the next save goes over it, not against "someone else".
   */
  private from!: ReliefCycle;
  /** The page was left while the save was on its way. */
  private gone = false;

  constructor() {
    typedPart(() => (this.changed() ? this.rows() : null));
    inject(DestroyRef).onDestroy(() => (this.gone = true));
  }
  ngOnInit() {
    this.from = this.op();
    this.rows.set(fromSites(this.from.sites));
    this.start.set(JSON.stringify(this.rows()));
    void this.stock.load(this.op().office_id);
  }

  async save() {
    if (this.busy()) return;
    this.tried.set(true);
    this.error.set('');
    this.newer.set(false);
    if (this.missing()) return revealAlert(this.host, this.injector);
    this.busy.set(true);
    try {
      const back = await this.putBack();
      if (this.gone) return;
      if (back) {
        this.error.set(back);
        return revealAlert(this.host, this.injector);
      }
      const rows = JSON.stringify(this.rows()),
        lost = this.sent();
      let at = this.from,
        done: ReliefCycle | null = null;
      if (lost) {
        const late = await this.send(lost);
        if (lost.rows === rows) done = late;
        // The answer is the operation as it is now. More than one step on, a colleague saved after that save arrived: over
        // theirs, their rows were gone without a word.
        else if (late.version > lost.body.expected_version + 1)
          throw new ApiError(409, 'VERSION_CONFLICT', 'Changed by someone else after the save that arrived late.');
        else at = this.from = late;
      }
      this.saved.emit(done ?? (await this.send({ rows, body: this.body(at) })));
    } catch (e) {
      if (this.gone) return;
      this.error.set(this.refused(e));
      revealAlert(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }
  cancel() {
    if (!this.changed() || confirm('Keep the plan as it was and discard your changes?')) this.cancelled.emit();
  }

  /**
   * A row taken out, or given to another barangay or item, while packs were leaving for it or put on hold: its hand-outs
   * would leave the plan and the closing report, and the server doesn't stop it. It comes back as it was, and what was typed
   * in its place stays as a row of its own. '' when there is none.
   */
  private async putBack(): Promise<string> {
    const now = new Map(this.rows().map((r) => [r.id, siteKey(r)])),
      moved = fromSites(this.from.sites).filter((r) => now.get(r.id) !== siteKey(r));
    if (!moved.length) return '';
    try {
      this.newest.set(await this.api.cyclePlan(this.op().id));
    } catch {
      return this.sent()
        ? MAY_BE_SAVED
        : 'What was handed out by now couldn’t be read, so the plan isn’t saved yet. Press Save the plan again.';
    }
    const { out, holds } = this.soFar(),
      served = moved.filter((r) => out.has(r.id) || holds.has(r.id));
    if (!served.length) return '';
    this.rows.update((rows) => [
      ...served,
      ...rows.map((r) => (served.some((s) => s.id === r.id) ? { ...r, id: crypto.randomUUID() } : r)),
    ]);
    const list = this.stock.look().barangays,
      names = [...new Set(served.map((r) => list.find((b) => b.id === r.barangay_id)?.name ?? 'A barangay'))],
      one = names.length === 1,
      left = served.filter((r) => out.has(r.id)).length,
      why =
        left === served.length
          ? 'got packs while you worked'
          : `${left ? 'got packs or ' : ''}${one ? 'has' : 'have'} packs on hold for families by now`;
    return `${names.join(' and ')} ${why}, so ${one ? 'its row is' : 'their rows are'} back in the plan. ${this.changed() ? 'Check the plan, then save it again.' : 'Nothing else was changed, so there is nothing left to save.'}`;
  }

  private async send(one: PlanSave): Promise<ReliefCycle> {
    this.sent.set(one);
    try {
      const c = await this.api.editCycle(this.op().id, one.body);
      this.sent.set(null);
      return c;
    } catch (e) {
      if (!noAnswer(e)) this.sent.set(null);
      throw e;
    }
  }
  /** The operation as it is, with its plan as it stands on the screen (a row's note, which this page doesn't show, is kept). */
  private body(c: ReliefCycle): ReliefReferenceEdit<ReliefCycleData> {
    const notes = new Map((c.sites ?? []).map((s) => [s.id, s.note]));
    return {
      client_uuid: crypto.randomUUID(),
      expected_version: c.version,
      data: {
        office_id: c.office_id,
        code: c.code,
        name: c.name,
        opens_at: c.opens_at,
        closes_at: c.closes_at,
        event_id: c.event_id,
        active: c.active,
        provenance: checkedUntilItCloses(c.provenance, c.closes_at),
        ...(c.kind ? { kind: c.kind } : {}),
        sites: toSites(this.rows()).map((s) => (notes.get(s.id) ? { ...s, note: notes.get(s.id) } : s)),
      },
    };
  }
  /**
   * Whether the server that refused still counts what was handed out already. The one of 25 Dec 2026 adds up the whole plan;
   * the next one takes off what has gone, so its `planned` is less than the rows ask of that warehouse.
   */
  private countsGone(details: unknown): boolean {
    const d = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>,
      asked = this.rows().filter((r) => r.warehouse_id === d['warehouse_id'] && r.item_id === d['item_id']);
    return (
      asked.some((r) => (this.soFar().out.get(r.id) ?? 0n) > 0n) &&
      Number(d['planned']) >= asked.reduce((n, r) => n + Number(r.planned_quantity), 0)
    );
  }
  private refused(e: unknown): string {
    if (noAnswer(e)) return MAY_BE_SAVED;
    const code = (e as ApiError).code;
    if (code === 'VERSION_CONFLICT') {
      this.newer.set(true);
      return 'Someone else changed this operation while you worked, so your plan wasn’t saved. Look at the plan as it is now, then make your change again.';
    }
    const why = planError(e, this.stock.look()) ?? describeError(e);
    return code === 'RELIEF_SITE_SHORT' && this.countsGone((e as ApiError).details)
      ? `The plan wasn’t saved. ${why} Packs already handed out count in it too: receive more there first, or lower a barangay that is done.`
      : `The plan wasn’t saved. ${why}`;
  }
}
