import { ActivatedRoute, RouterLink } from '@angular/router';
import { DidNote } from '../../core/did-note';
import { SavedCard } from '../saved-card';
import { batchName } from '../../core/relief-batch-name';
import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import {
  InventoryContext,
  LedgerEntry,
  ReliefStockApi,
  StockLot,
  exactDecimalEquivalent,
  exactDecimalValid,
  aboveStockEntryMax,
  STOCK_ENTRY_MAX,
} from '../../core/relief-stock-api';
import { CorrectStock, CorrectionOutcome, StockCorrectionApi, countAtoms, countText, previewCount } from '../../core/stock-correction-api';
import { LedgerTooLong, movedSince, readLedger, readLedgerFrom } from '../../core/relief-stock-tally';
import { reliefLocalTime, reliefNowToMinute, reliefTimeFromPHT } from '../../core/relief-time';
import { dateTime, dayTime, fmtDate, manilaDay, timeOfDay } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { withWarehousesInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { revealAlert, revealRefusals } from '../reveal-alert';
import { plainQty, qtyUnit, unitFor } from '../../core/relief-qty';
import { ServerClock } from '../../core/server-clock';
import { BackLink } from '../back-link';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { StockHistory } from './stock-history';
import { WhoCanNote } from './who-can';

type Input = { count: string; occurred: string; source: string; reason: string };
type Pending = {
  schema: 1;
  actor: string;
  lot: string;
  body: CorrectStock;
  binding: { item: string; warehouse: string; unit: string; precision: number; before: string; held: string; quarantined: string };
};
const blank = (): Input => ({ count: '', occurred: '', source: '', reason: '' });
/** What is asked before a count made earlier is reviewed: the batch moved after it, or that could not be checked. */
interface Since {
  text: string;
  /** The count and the time it is about, as typed. */
  count: string;
  at: string;
  /** What should be there now, as the count box takes it; '' when it can't be worked out. */
  now: string;
  /** Where `now` comes from, in words, for the review and the record. */
  worked: string;
  /** The same for the count kept as typed; '' when it can't be kept, as the batch has a newer count. */
  kept: string;
  /** Reading again may help. */
  again: boolean;
}
/**
 * Matrix G G-DATA-10 (DR-53): why a count differs, chosen from a list, with a note. The server keeps one line of text, so
 * the choice leads it ("Pests: torn open by rats"); "Other" needs the note.
 */
export const COUNT_REASONS = [
  'Counting error',
  'Expired',
  'Damaged',
  'Pests',
  'Lost or missing',
  'Found more than recorded',
  'Other',
] as const;
/** The reason line the server keeps, from the choice and the note. */
export function countReason(why: string, note: string): string {
  const n = note.trim() ? note : '';
  if (!why) return note;
  return n ? why + ': ' + n : why === 'Other' ? 'Other: ' : why;
}
/** The choice and the note a reason line was made from; a line typed before the list keeps its words as the note. */
export function readCountReason(reason: string): { why: string; note: string } {
  for (const why of COUNT_REASONS) {
    if (reason === why) return { why, note: '' };
    if (reason.startsWith(why + ': ')) return { why, note: reason.slice(why.length + 2) };
  }
  return { why: '', note: reason };
}
const string = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
/** "9:00 AM" today, "24 Dec, 9:00 AM" on another day. */
const clockOf = (iso: string) => (manilaDay(iso) === manilaDay() ? timeOfDay(iso) : dayTime(iso));
function validCorrectionPending(value: unknown, actor: string): value is Pending {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Pending>,
    b = p.body,
    u = p.binding,
    f = b?.fields;
  return (
    p.schema === 1 &&
    p.actor === actor &&
    string(p.lot, 200) &&
    !!b &&
    !!u &&
    !!f &&
    string(b.client_uuid, 100) &&
    Number.isSafeInteger(b.expected_version) &&
    b.expected_version >= 1 &&
    Number.isSafeInteger(b.expected_item_version) &&
    b.expected_item_version >= 1 &&
    string(u.item, 200) &&
    string(u.warehouse, 200) &&
    string(u.unit, 100) &&
    [u.before, u.held, u.quarantined, f.counted_on_hand].every((q) => exactDecimalValid(q, u.precision, true)) &&
    string(f.source, 2000) &&
    string(f.reason, 2000) &&
    string(f.occurred_at, 40) &&
    Number.isFinite(Date.parse(f.occurred_at)) &&
    Object.keys(f).sort().join(',') === 'counted_on_hand,occurred_at,reason,source' &&
    Object.keys(b).sort().join(',') === 'client_uuid,expected_item_version,expected_version,fields'
  );
}
@Component({
  selector: 'app-stock-correction',
  imports: [DidNote, FormsModule, RouterLink, Icon, ReliefTabs, StockHistory, SavedCard, BackLink, WhoCanNote],
  templateUrl: './stock-correction.html',
  styles: [
    RELIEF_STYLES,
    `p,code{overflow-wrap:anywhere}
    /* The batch across the top, its name beside its three figures; the step under it at full width (25 Dec 2026). As a
       narrow card beside the step its figures were stretched to the step's height. */
    .cogrid{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--s-3)}
    .who{display:flex;flex-direction:column;gap:var(--s-0)}.who b{font-size:var(--fs-md);font-weight:500;color:var(--ink)}
    .count{display:flex;flex-direction:column;gap:var(--s-3);flex:1 1 auto}
    .steps .rrows>div{grid-template-columns:10rem minmax(0,1fr)}
    .reasons{margin:0;padding-left:var(--s-5);font-size:var(--fs-sm);color:var(--gold-800)}
    .rkv.three>div:last-child{grid-column:1/-1}
    @media (min-width:641px){.batch{display:grid;grid-template-columns:minmax(12rem,1fr) minmax(0,2fr);align-content:start}.batch>*{grid-column:1/-1}.batch>.who{grid-column:1;align-self:center}.batch>.rkv{grid-column:2}.batch>.rkv>div{justify-content:center}
      .rkv.three{grid-template-columns:repeat(3,minmax(0,1fr))}.rkv.three>div:last-child{grid-column:auto}}
    .since{display:flex;flex-direction:column;gap:var(--s-2)}
    .move{padding:var(--s-3) 0;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:var(--s-1)}.move p{margin:0}`,
  ],
})
export class StockCorrectionPage {
  /** A batch's name as staff say it: `core/relief-batch-name.ts`. */
  protected readonly batchName = batchName;
  readonly when = dateTime;
  readonly stock = inject(ReliefStockApi);
  private readonly toasts = inject(Toasts);
  readonly api = inject(StockCorrectionApi);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute, { optional: true });
  readonly context = signal<InventoryContext | null>(null);
  readonly warehouse = signal('');
  readonly item = signal('');
  readonly lots = signal<StockLot[]>([]);
  /** 30 Dec 2026: why the warehouse's batches could not be read, which is not "no batches yet". */
  readonly lotsLost = signal('');
  /** Refused, reading them again changes nothing. */
  readonly lotsRefused = signal(false);
  readonly cursor = signal<string | null>(null);
  readonly selected = signal<StockLot | null>(null);
  readonly latest = signal<StockLot | null>(null);
  readonly input = signal(blank());
  /** The reason's choice and note, read from the reason line (so a reset or a restored entry shows them too). */
  readonly why = computed(() => readCountReason(this.input().reason));
  protected readonly reasons = COUNT_REASONS;
  /** Asked about before it is lost; a count sent is kept by its reference. */
  readonly typed = typedWork({
    read: () => this.input(),
    saved: () => !!this.pending() || !!this.outcome(),
    ask: 'This count isn’t saved yet. Leave this page and discard what you entered?',
  });
  readonly review = signal(false);
  /**
   * A count typed in later (25 Dec 2026): 200 packs counted at 9:00 and typed at 10:00 put back the 15 handed out in
   * between. Two answers: the number for now, or the count as typed (those 15 were given on paper before the count and only
   * typed in after it). It goes once it is answered, or the count or the time is changed.
   */
  readonly since = signal<Since | null>(null);
  /** The last one shown, kept while the count is typed over: the number it gave is for now, not for the time in the box. */
  private told: Since | null = null;
  /** Where the number comes from, once {@link since} is answered: "200 packs counted 9:00 AM; 15 packs went out after that". */
  readonly worked = signal('');
  /** The batch's history is being read for {@link since}. */
  readonly checking = signal(false);
  /** Nothing moved between this minute and the batch as it was read (what moves after that, the server refuses). */
  private soundFrom = '';
  readonly pending = signal<Pending | null>(null);
  readonly outcome = signal<CorrectionOutcome | null>(null);
  /** The batch's history after a save, newest first. */
  readonly entries = signal<LedgerEntry[]>([]);
  /** End-to-end run (22 Dec 2026): after a save only the newest entries show, so the page stays about one screen. */
  readonly historyShown = 5;
  readonly lastEntries = computed(() => this.entries().slice(0, this.historyShown));
  /** The history is longer than one reading takes, so its newest entries aren't known here; the batch's own page reads on. */
  readonly historyLong = signal(false);
  readonly readingHistory = signal(false);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly conflict = signal(false);
  readonly authorityLost = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly ledgerError = signal('');
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  readonly canView = computed(
    () =>
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly canAdjust = computed(
    () =>
      this.canView() &&
      !this.authorityLost() &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'Adjust stock') &&
      this.context()?.capabilities.adjust_stock === true,
  );
  /** Nobody gave this person a warehouse: there is nothing to choose from, so the steps would only be empty boxes. */
  readonly noWarehouse = computed(() => !!this.context()?.unassigned && !this.context()!.warehouses.length);
  readonly preview = computed(() => previewCount(this.selected(), this.input().count));
  /** End-to-end run (22 Dec 2026): a count above 100,000 is a typing slip, refused here (Receive stock does the same). */
  readonly tooMany = computed(() => !!this.preview() && aboveStockEntryMax(this.input().count.trim()));
  readonly entryMax = STOCK_ENTRY_MAX.toLocaleString('en-PH');
  /** Board 35 A: the stepper. "Change" or "Back" from the count reopens step 1 without dropping the chosen batch. */
  readonly choosing = signal(false);
  readonly stepNames = ['Choose batch', 'Count', 'Check and save'];
  readonly step = computed<1 | 2 | 3>(() => (!this.selected() || this.choosing() ? 1 : this.review() && this.preview() ? 3 : 2));
  readonly locked = computed(() => this.busy() || this.writing() || !!this.pending() || this.conflict());
  /** What is still missing before Review count opens, in words, beside the button. */
  readonly missing = computed(() => {
    const d = this.input();
    if (!d.count.trim()) return 'Enter what you counted';
    if (!this.preview()) return '';
    if (this.tooMany()) return 'Check the number';
    const s = this.since();
    if (s) return s.kept ? 'Choose an answer above' : 'Count again first';
    if (!d.occurred) return 'Enter when you counted';
    if (!Number.isFinite(Date.parse(d.occurred))) return 'Check when you counted';
    if (Date.parse(d.occurred) > this.serverClock.now()) return 'When you counted can’t be later than now';
    if (!d.source.trim()) return 'Enter who counted';
    if (!d.reason.trim()) return 'Choose why the count is different';
    if (this.why().why === 'Other' && !this.why().note.trim()) return 'Say what happened in the note';
    return '';
  });
  readonly valid = computed(() => {
    const d = this.input(),
      p = this.preview();
    return (
      !!p?.protected &&
      !this.tooMany() &&
      string(d.source, 2000) &&
      string(d.reason, 2000) &&
      !(this.why().why === 'Other' && !this.why().note.trim()) &&
      !!d.occurred &&
      Number.isFinite(Date.parse(d.occurred)) &&
      Date.parse(d.occurred) <= this.serverClock.now()
    );
  });
  readonly canSubmit = computed(
    () =>
      this.canAdjust() &&
      this.selected()?.adjust?.allowed === true &&
      this.context()?.dependencies.stock_recording === 'available' &&
      this.valid() &&
      this.review() &&
      !this.locked() &&
      !this.storageError(),
  );
  readonly time = (iso: string) => reliefLocalTime(iso).slice(0, 16); // whole minutes, as on New operation
  private epoch = 0;
  private controller: AbortController | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  constructor() {
    revealRefusals(() => this.error());
    effect(() => {
      this.actor();
      this.canView();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  quantity(v: string | null) {
    return v === null ? 'Unknown' : v;
  }
  /** An expiry date as the portal writes dates (Manila). */
  expiryDate(v: string | null | undefined) {
    return v ? fmtDate(v + 'T00:00:00+08:00') : 'not known';
  }
  /** End-to-end run (22 Dec 2026): the unit beside an amount as people say it, "199 packs", not "199 pack". */
  unit(v: string | number | null, code: string) {
    return unitFor(v, code);
  }
  /** An amount with its unit as people say it: "56 packs", "1 pack"; one not counted reads Unknown. */
  amount(v: string | null, unit: string) {
    return v === null ? 'Unknown' : qtyUnit(v, unit);
  }
  reason(code: string) {
    return (
      (
        {
          ACTION_REQUIRED: 'You need the Adjust stock permission. Ask the Super Admin.',
          ASSIGNMENT_REQUIRED: 'You need to be assigned to this office and warehouse, even as an administrator. Ask the Super Admin.',
          OPENING_UNKNOWN: 'Enter this batch’s starting count first',
          REFERENCE_INACTIVE: 'This item or warehouse is no longer in use.',
          UNIT_CHANGED: 'The item’s unit changed. Refresh the batch.',
        } as Record<string, string>
      )[code] ?? 'Not available for this batch right now. Refresh and try again.'
    );
  }
  private key() {
    return (
      'milagros.stock-correction.pending.v1:' +
      encodeURIComponent(this.config.baseUrl ?? 'unconfigured') +
      ':' +
      encodeURIComponent(this.actor())
    );
  }
  private reset() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.selected.set(null);
    this.latest.set(null);
    this.lots.set([]);
    this.cursor.set(null);
    this.warehouse.set('');
    this.item.set('');
    this.input.set(blank());
    this.review.set(false);
    this.forgetSince();
    this.checking.set(false);
    this.choosing.set(false);
    this.pending.set(null);
    this.outcome.set(null);
    this.entries.set([]);
    this.busy.set(false);
    this.writing.set(false);
    this.conflict.set(false);
    this.authorityLost.set(false);
    this.storageError.set(false);
    this.error.set('');
    this.lotsLost.set('');
    this.notice.set('');
    this.ledgerError.set('');
    if (!this.canView()) return;
    try {
      const raw = sessionStorage.getItem(this.key());
      if (raw) {
        const p: unknown = JSON.parse(raw);
        if (!validCorrectionPending(p, this.actor())) throw Error('Invalid retained command');
        this.pending.set(p);
      }
    } catch {
      this.storageError.set(true);
      this.error.set('Earlier correction status cannot be read safely. No correction will be sent.');
    }
    void this.load();
  }
  private handle(e: unknown) {
    this.error.set(describeError(e));
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.authorityLost.set(true);
      this.context.set(null);
      this.selected.set(null);
      this.latest.set(null);
      this.lots.set([]);
      this.lotsLost.set('');
      this.entries.set([]);
      this.outcome.set(null);
      this.input.set(blank());
      this.review.set(false);
      this.notice.set('');
    }
  }
  async load() {
    if (!this.canView() || this.busy() || this.writing() || this.authorityLost()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      // Remove warehouse (22 Dec 2026): a removed warehouse's counts cannot be corrected, so it is not offered.
      const c = withWarehousesInUse(await this.stock.context(this.controller?.signal));
      if (epoch !== this.epoch) return;
      this.context.set(c);
      // Opened from Inventory's table, the warehouse it was filtered to is chosen; else the first one.
      const want = this.route?.snapshot.queryParamMap.get('warehouse');
      if (c?.warehouses.length && !this.warehouse())
        this.warehouse.set(want && c.warehouses.some((w) => w.id === want) ? want : c.warehouses[0]!.id);
      if (this.warehouse() && c?.capabilities.view_inventory) await this.readLots(false);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    // "Correct a count" from a batch on Stock opens that batch straight at the count.
    const lot = this.route?.snapshot.queryParamMap.get('lot');
    if (lot && epoch === this.epoch && !this.selected() && this.context()) {
      const known = this.lots().find((l) => l.lot_id === lot);
      if (known || /^[0-9a-f-]{36}$/i.test(lot)) await this.pickBatch(lot);
      // The Warehouse and Batch boxes show the batch's own warehouse and its batches.
      const at = this.selected()?.warehouse.id;
      if (at && at !== this.warehouse() && epoch === this.epoch && this.context()?.warehouses.some((w) => w.id === at)) {
        this.warehouse.set(at);
        await this.inventory();
      }
    }
  }
  private async readLots(more: boolean) {
    const epoch = this.epoch,
      w = this.warehouse(),
      i = this.item();
    const current = () => epoch === this.epoch && w === this.warehouse() && i === this.item();
    if (!more) this.lotsLost.set('');
    let page: Awaited<ReturnType<ReliefStockApi['inventory']>>;
    try {
      page = await this.stock.inventory(w, i || undefined, more ? (this.cursor() ?? undefined) : undefined, this.controller?.signal);
    } catch (e) {
      // Without the right to see any stock the whole page says so; "Show more batches" that failed stays the red line.
      if (more || (e instanceof ApiError && [401, 403].includes(e.status))) throw e;
      if (!current()) return;
      this.lotsRefused.set(e instanceof ApiError && e.status === 404);
      this.lotsLost.set(describeError(e));
      return;
    }
    if (!current()) return;
    this.lots.set(more ? [...this.lots(), ...page.items] : page.items);
    this.cursor.set(page.next_cursor);
  }
  async filters(warehouse: string, item: string) {
    if (this.locked()) return;
    this.warehouse.set(warehouse);
    this.item.set(item);
    this.lotsLost.set('');
    this.selected.set(null);
    this.outcome.set(null);
    this.latest.set(null);
    this.entries.set([]);
    this.lots.set([]);
    this.cursor.set(null);
    this.input.set(blank());
    this.review.set(false);
    this.forgetSince();
    this.typed.settled();
    await this.inventory();
  }
  async inventory(more = false) {
    if (!this.warehouse() || this.busy() || this.writing() || this.authorityLost()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      await this.readLots(more);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async choose(id: string) {
    if (this.locked()) return;
    this.selected.set(null);
    this.latest.set(null);
    this.outcome.set(null);
    this.entries.set([]);
    this.input.set(blank());
    this.review.set(false);
    this.forgetSince();
    this.error.set('');
    this.notice.set('');
    this.typed.settled();
    if (!id) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const l = await this.stock.balance(id, this.controller?.signal);
      if (epoch === this.epoch) {
        if (l.lot_id !== id) throw new ApiError(409, 'TARGET_MISMATCH', 'Returned batch differs');
        this.selected.set(l);
        this.soundFrom = reliefNowToMinute(0, this.serverClock.now());
        // As on Receive stock: the count time starts at now, and can be changed.
        if (!this.input().occurred) this.input.update((d) => ({ ...d, occurred: this.soundFrom }));
        // Who counted starts as this person; they add how, or change it.
        if (!this.input().source)
          this.input.update((d) => ({ ...d, source: 'Counted by ' + (this.access.signedIn()?.name || this.access.current().name) }));
        this.typed.settled();
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Choosing a batch in step 1 moves on to the count once its current balances are read. */
  async pickBatch(id: string) {
    await this.choose(id);
    if (this.selected()) this.choosing.set(false);
  }
  /** The Batch box: the batch is read and shown beside the steps; Next: Count moves on, so a slip of the arrow keys doesn't. */
  async selectBatch(id: string) {
    if (this.locked()) return;
    this.choosing.set(true);
    await this.choose(id);
  }
  /** Next: Count, on the batch shown beside the steps. An old refusal is not about the count. */
  toCount() {
    this.error.set('');
    this.choosing.set(false);
  }
  set(key: keyof Input, value: string) {
    if (this.locked()) return;
    this.input.update((d) => ({ ...d, [key]: value }));
    this.review.set(false);
    if (key === 'count' || key === 'occurred') {
      this.since.set(null);
      this.worked.set('');
    }
    this.error.set('');
  }
  setTime(value: string) {
    this.set('occurred', reliefTimeFromPHT(value));
  }
  setWhy(why: string) {
    this.set('reason', countReason(why, this.why().note));
  }
  setNote(note: string) {
    this.set('reason', countReason(this.why().why, note));
  }
  async prepareReview() {
    const l = this.selected(),
      d = this.input(),
      told = this.told;
    if (!l || !this.valid() || !this.canAdjust() || !l.adjust?.allowed || this.locked()) return;
    if (this.worked() || Date.parse(d.occurred) >= Date.parse(this.soundFrom)) return this.review.set(true);
    // "185 should be there now", typed over the 200 with the time left as it was: taken as that number.
    if (told?.now && told.at === d.occurred && exactDecimalEquivalent(d.count, told.now, l.unit.precision)) return this.useSince(told);
    await this.checkSince(l, d);
  }
  /**
   * Reads what went out and came in after the time typed, then the batch again, so the number offered is for now and the
   * save has the shortest time in which another desk can change the batch. Nothing moved: on to the review.
   */
  private async checkSince(l: StockLot, d: Input) {
    const epoch = this.epoch,
      signal = this.controller?.signal,
      p = l.unit.precision,
      counted = countAtoms(d.count, p)!,
      typed = plainQty(d.count),
      amount = (n: bigint) => qtyUnit(countText(n, p), l.unit.unit_code),
      paper = amount(counted) + ' counted ' + dateTime(d.occurred),
      after = 'after ' + clockOf(d.occurred);
    const say = (text: string, more: Partial<Since> = {}) => {
      this.told = {
        text: text + ' Nothing is saved yet.',
        count: d.count,
        at: d.occurred,
        now: '',
        worked: '',
        kept: '',
        again: false,
        ...more,
      };
      this.since.set(this.told);
      revealAlert(this.host, this.injector);
    };
    const unread = (why: string, again = false) =>
      say('What went out or came in ' + after + ' ' + why, {
        again,
        kept: paper + '; anything handed out or received after that isn’t in this count',
      });
    const cannot = () => unread('can’t be checked for this batch. If anything did, count it again now.');
    if (!this.context()?.capabilities.view_ledger) return cannot();
    this.busy.set(true);
    this.checking.set(true);
    this.since.set(null);
    this.error.set('');
    try {
      const entries = await readLedger(this.stock, l.item.id, l.warehouse.id, signal, l.lot_id),
        now = await this.stock.balance(l.lot_id, signal);
      if (epoch !== this.epoch) return;
      if (now.lot_id !== l.lot_id) throw new ApiError(409, 'TARGET_MISMATCH', 'Returned batch differs');
      this.selected.set(now);
      this.soundFrom = reliefNowToMinute(0, this.serverClock.now());
      const m = movedSince(entries, now, d.occurred);
      if (!m) return cannot();
      if (m.counted) return say('This batch has a newer count, from ' + clockOf(m.counted) + '. Count it again now.');
      const total = counted + m.came - m.out,
        moved = [m.out ? amount(m.out) + ' went out' : '', m.came ? amount(m.came) + ' came in' : ''].filter(Boolean).join(' and '),
        before = m.came ? (m.out ? 'had already happened' : 'was already there') : 'had already left',
        keep = ' If that ' + before + ' when you counted, keep ' + typed + '.',
        kept = paper + ', after ' + moved;
      if (!moved) this.soundFrom = d.occurred;
      if (total === counted) this.review.set(this.valid());
      else if (total < 0n)
        say(moved + ' ' + after + '. That is more than the ' + typed + ' you counted.' + keep + ' If not, count again.', { kept });
      else {
        const there = plainQty(countText(total, p));
        say(moved + ' ' + after + ', so ' + there + ' should be there now, not ' + typed + '.' + keep, {
          now: there,
          worked: paper + '; ' + moved + ' after that',
          kept,
        });
      }
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
      else if (e instanceof LedgerTooLong) cannot();
      else unread('couldn’t be read. ' + describeError(e), true);
    } finally {
      if (epoch === this.epoch) {
        this.busy.set(false);
        this.checking.set(false);
      }
    }
  }
  /** Takes the number for now: what was counted, less what went out and plus what came in after it. */
  useSince(s = this.since()) {
    if (!s?.now || this.locked()) return;
    this.input.update((d) => ({ ...d, count: s.now, occurred: reliefNowToMinute(0, this.serverClock.now()) }));
    this.since.set(null);
    this.worked.set(s.worked);
    this.error.set('');
    if (this.valid()) this.review.set(true);
  }
  /** Keeps the count and its time as typed: what is on record after it had happened before it. */
  keepCount() {
    const s = this.since();
    if (!s?.kept || this.locked()) return;
    this.since.set(null);
    this.worked.set(s.kept);
    this.error.set('');
    if (this.valid()) this.review.set(true);
  }
  /** A new count, made now: the count box, empty, with the time of now. */
  countAgain() {
    if (this.locked()) return;
    this.set('count', '');
    this.set('occurred', reliefNowToMinute(0, this.serverClock.now()));
    this.host.nativeElement.querySelector<HTMLInputElement>('input[name="counted-total"]')?.focus();
  }
  private forgetSince() {
    this.since.set(null);
    this.told = null;
    this.worked.set('');
  }
  /** Who counted, as it is recorded: a count typed in later says where its number comes from. */
  private countedBy() {
    const by = this.input().source.trim(),
      whole = this.worked() ? by + ' · ' + this.worked() : by;
    return whole.length <= 2000 ? whole : by;
  }
  private retained(p: Pending) {
    try {
      if (!validCorrectionPending(p, this.actor()) || sessionStorage.getItem(this.key()) !== JSON.stringify(p))
        throw Error('Marker changed');
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('The saved correction changed or cannot be read. It cannot be sent again or replaced.');
      return false;
    }
  }
  private clear(p: Pending) {
    if (!this.retained(p)) return false;
    try {
      sessionStorage.removeItem(this.key());
      this.pending.set(null);
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('The count was saved, but this browser couldn’t clear it. Reload the page before the next count.');
      return false;
    }
  }
  async submit() {
    const l = this.selected(),
      d = this.input();
    if (!l || !this.canSubmit()) return;
    if (!Number.isFinite(Date.parse(d.occurred)) || Date.parse(d.occurred) > this.serverClock.now()) {
      this.review.set(false);
      this.error.set('Count time is in the future or invalid. Review the actual observed time before submitting.');
      return;
    }
    const p: Pending = {
      schema: 1,
      actor: this.actor(),
      lot: l.lot_id,
      body: {
        client_uuid: crypto.randomUUID(),
        expected_version: l.lot_version,
        expected_item_version: l.item.version,
        fields: { counted_on_hand: d.count, occurred_at: d.occurred, source: this.countedBy(), reason: d.reason.trim() },
      },
      binding: {
        item: l.item.id,
        warehouse: l.warehouse.id,
        unit: l.unit.unit_code,
        precision: l.unit.precision,
        before: l.balance.on_hand!,
        held: l.balance.reserved!,
        quarantined: l.balance.quarantined!,
      },
    };
    try {
      if (sessionStorage.getItem(this.key()) !== null) throw Error('Earlier command exists');
      sessionStorage.setItem(this.key(), JSON.stringify(p));
      this.pending.set(p);
    } catch {
      this.storageError.set(true);
      this.error.set('This browser cannot keep the correction safely, so nothing was sent.');
      return;
    }
    await this.sendOriginal();
  }
  private matches(result: CorrectionOutcome, p: Pending) {
    const r = result?.original,
      b = p.binding,
      precision = b.precision;
    if (
      !r ||
      r.kind !== 'stock_adjustment' ||
      r.command_uuid !== p.body.client_uuid ||
      r.lot_id !== p.lot ||
      r.item_id !== b.item ||
      r.warehouse_id !== b.warehouse ||
      r.acting_person_id !== this.access.current().id ||
      !string(r.actor_user_id, 200) ||
      r.unit?.unit_code !== b.unit ||
      r.unit.precision !== precision ||
      r.unit.item_version !== p.body.expected_item_version ||
      r.lot_before_version !== p.body.expected_version ||
      r.source !== p.body.fields.source ||
      r.reason !== p.body.fields.reason ||
      Date.parse(r.occurred_at) !== Date.parse(p.body.fields.occurred_at) ||
      !Number.isFinite(Date.parse(r.recorded_at))
    )
      return false;
    if (
      !r.before ||
      !r.after ||
      !exactDecimalEquivalent(r.before.on_hand, b.before, precision) ||
      !exactDecimalEquivalent(r.before.reserved, b.held, precision) ||
      !exactDecimalEquivalent(r.before.quarantined, b.quarantined, precision) ||
      !exactDecimalEquivalent(r.after.reserved, b.held, precision) ||
      !exactDecimalEquivalent(r.after.quarantined, b.quarantined, precision) ||
      !exactDecimalEquivalent(r.counted_on_hand, p.body.fields.counted_on_hand, precision) ||
      !exactDecimalEquivalent(r.after.on_hand, r.counted_on_hand, precision)
    )
      return false;
    const before = countAtoms(b.before, precision),
      after = countAtoms(r.after.on_hand, precision),
      held = countAtoms(b.held, precision),
      q = countAtoms(b.quarantined, precision);
    if (before === null || after === null || held === null || q === null || after < held + q) return false;
    const delta = after - before,
      changed = delta !== 0n;
    if (
      r.quantity !== countText(delta, precision) ||
      r.changed !== changed ||
      r.lot_after_version !== p.body.expected_version + (changed ? 1 : 0) ||
      (changed ? !string(r.movement_id, 200) : r.movement_id !== null)
    )
      return false;
    return (
      result.current?.lot_id === p.lot &&
      result.current.item.id === b.item &&
      result.current.warehouse.id === b.warehouse &&
      result.current.lot_version >= r.lot_after_version &&
      Number.isFinite(Date.parse(result.server_time))
    );
  }
  private accepted(result: CorrectionOutcome, p: Pending) {
    if (!this.retained(p)) return;
    if (!this.matches(result, p)) {
      this.error.set('The saved record does not match the correction you reviewed. Keep its reference; it cannot be replaced.');
      return;
    }
    this.outcome.set(result);
    this.selected.set(result.current);
    this.warehouse.set(result.current.warehouse.id);
    this.item.set(result.current.item.id);
    this.clear(p);
    this.input.set(blank());
    this.review.set(false);
    this.forgetSince();
    this.conflict.set(false);
    this.toasts.success(result.original.changed ? 'Stock correction recorded.' : 'Count recorded with no stock change.');
    // The saved card says what was saved; the toast confirms it. No second line above.
    this.notice.set('');
    if (this.context()?.capabilities.view_ledger) void this.readHistory();
  }
  async sendOriginal() {
    const p = this.pending();
    if (
      !p ||
      this.busy() ||
      this.writing() ||
      !this.canAdjust() ||
      !this.access.signedIn() ||
      this.access.signedIn()?.id !== this.access.current().id ||
      this.storageError() ||
      !this.retained(p)
    )
      return;
    const epoch = this.epoch,
      actor = this.actor();
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      p.actor === this.actor() &&
      this.pending() === p &&
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      this.canAdjust() &&
      !this.storageError() &&
      this.retained(p);
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const r = await this.api.correct(p.lot, p.body, dispatchGuard);
      if (epoch === this.epoch) this.accepted(r, p);
    } catch (e) {
      if (epoch === this.epoch) {
        const rejected =
          e instanceof ApiError &&
          ([400, 422].includes(e.status) ||
            (e.status === 409 &&
              [
                'VERSION_CONFLICT',
                'RELIEF_STOCK_UNIT_CHANGED',
                'RELIEF_OPENING_UNKNOWN',
                'RELIEF_QUANTITY',
                'RELIEF_UNIT_PRECISION',
              ].includes(e.code)));
        if (rejected) {
          this.clear(p);
          this.conflict.set(true);
          this.review.set(false);
        }
        this.handle(e);
        if (!rejected && !this.authorityLost())
          this.notice.set(
            'It is not clear whether the correction was saved. Keep the reference, then check it or send the same correction again. No new correction is allowed.',
          );
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async recover() {
    const p = this.pending();
    if (!p || this.busy() || this.writing() || !this.canAdjust() || !this.retained(p)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const r = await this.api.recover(p.body.client_uuid, this.controller?.signal);
      if (epoch === this.epoch) this.accepted(r, p);
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && e.status === 404)
          this.error.set('The result could not be found. This does not mean it was not saved; your correction is kept exactly as sent.');
        else this.handle(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    const id = this.selected()?.lot_id ?? this.pending()?.lot;
    if (!id || this.busy() || this.writing() || this.authorityLost()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.latest.set(null);
    try {
      const l = await this.stock.balance(id, this.controller?.signal);
      if (epoch === this.epoch) {
        if (l.lot_id !== id) throw new ApiError(409, 'TARGET_MISMATCH', 'Current batch differs');
        this.latest.set(l);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  adopt() {
    const l = this.latest();
    if (!l || this.pending() || this.busy() || this.writing()) return;
    this.selected.set(l);
    this.latest.set(null);
    this.outcome.set(null);
    this.entries.set([]);
    this.conflict.set(false);
    this.review.set(false);
    // A count typed in later goes back to the number and time as typed: Review count looks again at what moved since.
    const paper = this.worked() ? this.told : null;
    this.forgetSince();
    this.soundFrom = reliefNowToMinute(0, this.serverClock.now());
    this.input.update((d) => ({ ...d, count: paper?.count ?? '', occurred: paper?.at ?? '' }));
    this.notice.set(
      paper
        ? 'The current batch is loaded, and your own count and its time are back. Press Review count to work out the number for now.'
        : 'The current batch is loaded. Recount and enter a new count and time before you review a new correction.',
    );
  }
  /**
   * The newest entries under a saved count. The server lists a batch's history oldest first, so it is read to its end: from
   * the first five pages, "the latest" were old ones once about 125 packs had gone out (25 Dec 2026).
   */
  private async readHistory() {
    const l = this.selected(),
      saved = this.outcome(),
      epoch = this.epoch,
      gone = () => epoch !== this.epoch || saved !== this.outcome();
    if (!l) return;
    this.historyLong.set(false);
    this.ledgerError.set('');
    this.readingHistory.set(true);
    try {
      const r = await readLedgerFrom(this.stock, l.item.id, l.warehouse.id, l.lot_id, undefined, this.controller?.signal);
      if (gone()) return;
      this.entries.set(r.next ? [] : r.entries.reverse());
      this.historyLong.set(!!r.next);
      this.readingHistory.set(false);
    } catch (e) {
      if (gone()) return;
      this.readingHistory.set(false);
      if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
      else this.ledgerError.set('Saved, but the stock history couldn’t refresh. Don’t save the count again.');
    }
  }
}
