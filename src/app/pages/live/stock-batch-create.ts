import { SavedCard } from '../saved-card';
import { DidNote } from '../../core/did-note';
import { nextBatchCode } from '../../core/relief-cycle-code';
import { batchName } from '../../core/relief-batch-name';
import { qtyUnit } from '../../core/relief-qty';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { ReliefApi, ReliefItem, ReliefLot, ReliefWarehouse } from '../../core/relief-api';
import { InventoryContext, ReliefStockApi, StockLot, readAllLots } from '../../core/relief-stock-api';
import { CreateBatch, StockBatchApi } from '../../core/stock-batch-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { BackLink } from '../back-link';
import { withWarehousesInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { revealRefusals } from '../reveal-alert';
import { fmtDate, realDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';

type UnitPreview = { unit_code: string; precision: number; item_version: number; warehouse_version: number };
type Pending = { schema: 1; actor: string; body: CreateBatch; preview: UnitPreview; received: boolean };
const blank = () => ({ warehouse: '', item: '', code: '', expiry: '', date: '' });
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
/**
 * What was typed after the suggested code, when it reads as a code of its own (letters and a dash, like
 * "FFP-BEN-A"): "FFP-2026-12-C2" is a code built on the suggestion, "FFP-2026-12-CFFP-BEN-A" is two run together.
 */
export function joinedTail(suggested: string, code: string): string {
  const s = suggested.trim(),
    c = code.trim();
  if (!s || c.length <= s.length || !c.startsWith(s)) return '';
  const tail = c.slice(s.length);
  return tail.length >= 3 && /[A-Za-z]/.test(tail) && /[A-Za-z0-9]-[A-Za-z0-9]/.test(tail) ? tail : '';
}
export function validBatchPending(value: unknown, actor: string): value is Pending {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Pending>,
    b = p.body,
    d = b?.data,
    u = p.preview;
  return (
    p.schema === 1 &&
    p.actor === actor &&
    typeof p.received === 'boolean' &&
    !!b &&
    !!d &&
    !!u &&
    typeof b.client_uuid === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.client_uuid) &&
    text(d.warehouse_id, 200) &&
    text(d.item_id, 200) &&
    text(d.lot_code, 2000) &&
    ['known', 'unknown', 'not_applicable'].includes(d.expiry_kind) &&
    (d.expiry_kind === 'known' ? realDate(d.expires_on) : d.expires_on === null) &&
    text(u.unit_code, 100) &&
    Number.isInteger(u.precision) &&
    u.precision >= 0 &&
    u.precision <= 6 &&
    Number.isSafeInteger(u.item_version) &&
    u.item_version > 0 &&
    Number.isSafeInteger(u.warehouse_version) &&
    u.warehouse_version > 0 &&
    Object.keys(b).sort().join(',') === 'client_uuid,data' &&
    Object.keys(d).sort().join(',') === 'expires_on,expiry_kind,item_id,lot_code,warehouse_id'
  );
}
@Component({
  selector: 'app-stock-batch-create',
  imports: [DidNote, FormsModule, RouterLink, ReliefTabs, SavedCard, BackLink, Icon],
  templateUrl: './stock-batch-create.html',
  styles: [
    RELIEF_STYLES,
    `p,code{overflow-wrap:anywhere}
    .batchone{display:flex;flex-direction:column;gap:var(--s-3)}
    .batchone form fieldset{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .perm{font-size:var(--fs-sm);color:var(--text);margin-top:auto}.perm app-icon{color:var(--green)}
    .rnote h3{margin:0 0 var(--s-1);font-size:var(--fs-sm);font-weight:600;color:inherit}.rnote{display:flex;flex-direction:column;gap:var(--s-1)}.rnote p{margin:0}`,
  ],
})
export class StockBatchCreatePage {
  /** A batch's name as staff say it: `core/relief-batch-name.ts`. */
  protected readonly batchName = batchName;
  protected readonly amount = qtyUnit;
  readonly api = inject(StockBatchApi);
  private readonly toasts = inject(Toasts);
  readonly stock = inject(ReliefStockApi);
  readonly refs = inject(ReliefApi);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute, { optional: true });
  readonly context = signal<InventoryContext | null>(null);
  readonly form = signal(blank());
  readonly warehouse = signal<ReliefWarehouse | null>(null);
  readonly item = signal<ReliefItem | null>(null);
  readonly review = signal(false);
  readonly pending = signal<Pending | null>(null);
  readonly current = signal<ReliefLot | null>(null);
  readonly balance = signal<StockLot | null>(null);
  readonly reviewedUnit = signal<UnitPreview | null>(null);
  readonly received = signal(false);
  readonly unitAcknowledged = signal(false);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly storageError = signal(false);
  readonly authorityLost = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  readonly canView = computed(
    () =>
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly canCreate = computed(
    () => this.canView() && !this.authorityLost() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Manage relief catalogue'),
  );
  readonly items = computed(() => {
    const w = this.context()?.warehouses.find((w) => w.id === this.form().warehouse);
    return w ? (this.context()?.items.filter((i) => i.office_id === w.office_id) ?? []) : [];
  });
  readonly unitDrift = computed(() => {
    const p = this.reviewedUnit(),
      c = this.current();
    return !!p && !!c && (c.unit_code !== p.unit_code || c.precision !== p.precision);
  });
  readonly valid = computed(() => {
    const f = this.form(),
      w = this.warehouse(),
      i = this.item();
    return (
      text(f.code.trim(), 2000) &&
      ['known', 'unknown', 'not_applicable'].includes(f.expiry) &&
      (f.expiry !== 'known' || realDate(f.date)) &&
      !!w &&
      !!i &&
      w.id === f.warehouse &&
      i.id === f.item &&
      w.office_id === i.office_id &&
      text(i.unit_code, 100) &&
      Number.isInteger(i.precision) &&
      i.precision >= 0 &&
      i.precision <= 6 &&
      Number.isSafeInteger(i.version) &&
      i.version > 0 &&
      Number.isSafeInteger(w.version) &&
      w.version > 0
    );
  });
  /**
   * Board 34 B: the review sits beside the form and fills in as the person types, so the create button is in the review
   * itself; there is no separate "Review batch" press before it.
   */
  readonly canSubmit = computed(
    () => this.canCreate() && this.valid() && !this.pending() && !this.current() && !this.busy() && !this.writing() && !this.storageError(),
  );
  /** The warehouse and item named in the lists while the current records are still being read. */
  readonly chosenWarehouse = computed(() => this.context()?.warehouses.find((w) => w.id === this.form().warehouse) ?? null);
  readonly chosenItem = computed(() => this.items().find((i) => i.id === this.form().item) ?? null);
  /** Asked about before it is lost; the suggested batch code is the page's own. A batch sent is kept by its reference. */
  readonly typed = typedWork({
    read: () => {
      const f = this.form();
      return { ...f, code: f.code === this.suggestedCode() ? '' : f.code };
    },
    saved: () => !!this.pending() || !!this.current(),
    ask: 'This batch isn’t made yet. Leave this page and discard what you entered?',
  });
  /** What is still needed before the batch can be created, in the order of the form. */
  readonly missing = computed(() => {
    const f = this.form();
    if (!f.warehouse) return 'Choose a warehouse';
    if (!f.item) return 'Choose an item';
    if (!f.code.trim()) return 'Enter a batch code';
    if (!f.expiry) return 'Choose the expiry';
    if (f.expiry === 'known' && !realDate(f.date)) return 'Choose the expiry date';
    return '';
  });
  /** A known expiry date that is already past (Manila day): allowed, but the batch can't move or be handed out. */
  readonly pastExpiry = computed(() => {
    const f = this.form();
    return f.expiry === 'known' && realDate(f.date) && f.date < this.serverClock.today();
  });
  /** Test matrix G4.2 (24 Dec 2026): the expiry reads "30 Jun 2027", as on every other page. */
  expiryText(kind: string, on: string | null) {
    return kind === 'known' ? (on ? fmtDate(on + 'T00:00:00+08:00') : '') : kind === 'unknown' ? 'Not known yet' : 'Doesn’t expire';
  }
  /**
   * Test matrix G4.6 (24 Dec 2026): a code typed after the suggested one ran together ("FFP-2026-12-CFFP-BEN-A").
   * The part typed after the suggestion, when it reads as a whole code of its own.
   */
  readonly joinedCode = computed(() => joinedTail(this.suggestedCode(), this.form().code));
  /** Clicking into the suggested code selects it, so typing replaces it instead of adding to it. */
  selectSuggested(e: Event) {
    const input = e.target as HTMLInputElement | null;
    if (input && this.suggestedCode() && input.value === this.suggestedCode()) input.select();
  }
  private epoch = 0;
  private controller: AbortController | null = null;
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
  private key() {
    return (
      'milagros.batch-create.pending.v1:' +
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
    this.form.set(blank());
    this.warehouse.set(null);
    this.item.set(null);
    this.review.set(false);
    this.pending.set(null);
    this.current.set(null);
    this.balance.set(null);
    this.reviewedUnit.set(null);
    this.received.set(false);
    this.unitAcknowledged.set(false);
    this.busy.set(false);
    this.writing.set(false);
    this.storageError.set(false);
    this.authorityLost.set(false);
    this.error.set('');
    this.notice.set('');
    if (!this.canView()) return;
    try {
      const raw = sessionStorage.getItem(this.key());
      if (raw) {
        const p: unknown = JSON.parse(raw);
        if (!validBatchPending(p, this.actor())) throw Error('Invalid status');
        this.pending.set(p);
        this.reviewedUnit.set(p.preview);
        this.received.set(p.received);
      }
    } catch {
      this.storageError.set(true);
      this.error.set(
        'This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.',
      );
    }
    void this.load();
  }
  private handle(e: unknown) {
    this.error.set(describeError(e));
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.authorityLost.set(true);
      this.context.set(null);
      this.form.set(blank());
      this.warehouse.set(null);
      this.item.set(null);
      this.current.set(null);
      this.balance.set(null);
      this.review.set(false);
      this.notice.set('');
    }
  }
  async load() {
    if (!this.canView() || this.authorityLost() || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      // Remove warehouse (22 Dec 2026): no batch is made in a removed warehouse, so it is not offered.
      const c = withWarehousesInUse(await this.stock.context(this.controller?.signal));
      if (epoch === this.epoch) this.context.set(c);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    // As on Receive stock: the first warehouse is chosen for you. Opened from Receive stock's "A new batch"
    // (`?warehouse=…&item=…`, master table, 22 Dec 2026), that warehouse and item are chosen already.
    const c = this.context(),
      q = this.route?.snapshot.queryParamMap,
      w = c?.warehouses.find((x) => x.id === q?.get('warehouse')) ?? c?.warehouses[0],
      i = c?.items.find((x) => x.id === q?.get('item') && x.office_id === w?.office_id && x.active);
    if (epoch === this.epoch && w && !this.form().warehouse && !this.pending() && !this.current()) await this.select(w.id, i?.id ?? '');
  }
  set(key: 'code' | 'expiry' | 'date', value: string) {
    if (this.pending() || this.writing()) return;
    this.form.update((f) => ({ ...f, [key]: value, ...(key === 'expiry' ? { date: '' } : {}) }));
    this.review.set(false);
    this.error.set('');
  }
  /** The batch code last filled in, so a code the person typed is never replaced. */
  readonly suggestedCode = signal('');
  async select(warehouse: string, item: string) {
    if (this.pending() || this.busy() || this.writing()) return;
    this.form.update((f) => ({ ...f, warehouse, item }));
    this.warehouse.set(null);
    this.item.set(null);
    this.review.set(false);
    this.error.set('');
    if (!warehouse || !item) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const [w, i] = await Promise.all([
        this.refs.warehouse(warehouse, this.controller?.signal),
        this.refs.item(item, this.controller?.signal),
      ]);
      if (epoch !== this.epoch) return;
      if (w.id !== warehouse || i.id !== item || w.office_id !== i.office_id)
        throw new ApiError(409, 'REFERENCE_MISMATCH', 'Current warehouse and item do not match');
      this.warehouse.set(w);
      this.item.set(i);
      // The batch code follows this item's newest batch in this warehouse (owner, 17 Dec 2026: fill in what can be).
      const prev = this.suggestedCode();
      if (!this.form().code.trim() || this.form().code === prev) {
        let codes: string[] = [];
        try {
          codes = (await readAllLots(this.stock, warehouse, item, this.controller?.signal)).map((l) => l.lot_code);
        } catch {
          // No list: the code starts from the item's initials.
        }
        if (epoch !== this.epoch) return;
        const next = nextBatchCode(codes, i.name);
        this.suggestedCode.set(next);
        if (!this.form().code.trim() || this.form().code === prev) this.form.update((f) => ({ ...f, code: next }));
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  prepareReview() {
    if (this.valid() && this.canCreate() && !this.pending()) this.review.set(true);
  }
  private retained(p: Pending) {
    try {
      if (!validBatchPending(p, this.actor()) || sessionStorage.getItem(this.key()) !== JSON.stringify(p)) throw Error('Changed status');
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set(
        'This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.',
      );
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
      this.error.set('The batch was made, but this browser could not clear its note of it. Reload the page before you add another batch.');
      return false;
    }
  }
  private matches(r: ReliefLot, p: Pending) {
    const d = p.body.data;
    return (
      r?.id === p.body.client_uuid &&
      r.warehouse_id === d.warehouse_id &&
      r.item_id === d.item_id &&
      r.lot_code === d.lot_code &&
      r.expiry_kind === d.expiry_kind &&
      r.expires_on === d.expires_on &&
      text(r.unit_code, 100) &&
      Number.isInteger(r.precision) &&
      r.precision >= 0 &&
      r.precision <= 6 &&
      Number.isSafeInteger(r.version) &&
      r.version > 0
    );
  }
  private async read(p: Pending, epoch: number) {
    this.balance.set(null);
    const r = await this.api.current(p.body.client_uuid, this.controller?.signal);
    if (epoch !== this.epoch) return;
    if (!this.matches(r, p))
      throw new ApiError(409, 'REFERENCE_MISMATCH', 'The current batch does not match the details you sent. It cannot be created.');
    this.current.set(r);
    this.reviewedUnit.set(p.preview);
    this.unitAcknowledged.set(r.unit_code === p.preview.unit_code && r.precision === p.preview.precision);
    if (this.received()) this.toasts.success('Stock batch created.');
    this.notice.set(
      this.received()
        ? 'The batch was created. Its current details are shown separately.'
        : 'A batch with these details exists. It is not clear which earlier request made it.',
    );
    const b = await this.stock.balance(r.id, this.controller?.signal);
    if (epoch !== this.epoch) return;
    if (
      b.lot_id !== r.id ||
      b.item.id !== r.item_id ||
      b.warehouse.id !== r.warehouse_id ||
      b.unit.unit_code !== r.unit_code ||
      b.unit.precision !== r.precision
    )
      throw new ApiError(409, 'REFERENCE_MISMATCH', 'Current stock projection does not match this batch and captured unit');
    this.balance.set(b);
    // Created, read back and in the unit that was chosen: nothing is left to check, so the saved card shows.
    if (this.received() && this.unitAcknowledged() && this.clear(p)) this.notice.set('');
  }
  async submit() {
    if (!this.canSubmit()) return;
    const f = this.form(),
      i = this.item()!,
      w = this.warehouse()!;
    const p: Pending = {
      schema: 1,
      actor: this.actor(),
      received: false,
      preview: { unit_code: i.unit_code, precision: i.precision, item_version: i.version, warehouse_version: w.version },
      body: {
        client_uuid: crypto.randomUUID(),
        data: {
          warehouse_id: w.id,
          item_id: i.id,
          lot_code: f.code.trim(),
          expiry_kind: f.expiry as CreateBatch['data']['expiry_kind'],
          expires_on: f.expiry === 'known' ? f.date : null,
        },
      },
    };
    try {
      if (sessionStorage.getItem(this.key()) !== null) throw Error('Earlier request exists');
      sessionStorage.setItem(this.key(), JSON.stringify(p));
      this.pending.set(p);
      this.reviewedUnit.set(p.preview);
    } catch {
      this.storageError.set(true);
      this.error.set('This browser cannot keep the reference safely, so nothing was sent.');
      return;
    }
    const epoch = this.epoch;
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    this.current.set(null);
    this.balance.set(null);
    try {
      const created = await this.api.create(p.body);
      if (epoch !== this.epoch || !this.retained(p)) return;
      if (!this.matches(created, p))
        throw new ApiError(0, 'CREATE_UNVERIFIED', 'Creation response cannot be bound to the submitted reference');
      this.received.set(true);
      const confirmed = { ...p, received: true };
      try {
        sessionStorage.setItem(this.key(), JSON.stringify(confirmed));
        this.pending.set(confirmed);
      } catch {
        this.storageError.set(true);
        this.notice.set(
          'The batch was made, but this browser could not keep a note of it. Do not add it again: reload the page and check Stock.',
        );
        return;
      }
      try {
        await this.read(confirmed, epoch);
      } catch (e) {
        if (epoch === this.epoch) this.handle(e);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        const rejected =
          e instanceof ApiError &&
          ([400, 401, 403, 422].includes(e.status) || (e.status === 409 && ['DUPLICATE', 'RELIEF_REFERENCE_OFFICE'].includes(e.code)));
        if (rejected) {
          this.clear(p);
          this.review.set(false);
        }
        this.handle(e);
        if (!rejected && !this.authorityLost())
          this.notice.set(
            'It is not clear whether the batch was created. Keep this reference and reload to check. It will not be sent again.',
          );
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async readCurrent() {
    const p = this.pending();
    if (!p || !this.canView() || this.authorityLost() || this.busy() || this.writing() || !this.retained(p)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.current.set(null);
    this.balance.set(null);
    try {
      await this.read(p, epoch);
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && e.status === 404)
          this.error.set('We couldn’t find the new batch yet. It may still have been created: check Stock before making it again.');
        else this.handle(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  useCurrent() {
    const p = this.pending();
    if (!p || !this.current() || !this.balance() || !this.unitAcknowledged() || this.busy() || this.writing()) return;
    if (this.clear(p)) {
      this.review.set(false);
      this.notice.set('The matching batch details are loaded. Nothing was sent again and no stock was recorded.');
    }
  }
  another() {
    if (this.pending() || this.busy() || this.writing()) return;
    this.current.set(null);
    this.balance.set(null);
    this.form.set(blank());
    this.warehouse.set(null);
    this.item.set(null);
    this.reviewedUnit.set(null);
    this.unitAcknowledged.set(false);
    this.received.set(false);
    this.review.set(false);
    this.notice.set('');
    this.error.set('');
    this.typed.settled();
    const first = this.context()?.warehouses[0];
    if (first) void this.select(first.id, '');
  }
}
