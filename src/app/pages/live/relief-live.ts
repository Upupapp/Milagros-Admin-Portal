import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import {
  ReliefApi,
  ReliefBalance,
  ReliefContext,
  ReliefCycle,
  ReliefFields,
  ReliefHistory,
  ReliefItem,
  ReliefLot,
  ReliefReceipt,
  ReliefRequestRecord,
  ReliefWarehouse,
  emptyReliefFields,
  reliefFieldsOf,
} from '../../core/relief-api';
import { plainKey } from '../../core/plain-words';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES, ReliefTabs, officeShortName } from './relief-kit';
import type { ReliefBarangayOption } from '../../core/relief-api';

/** The three steps of a family draft (board 32 B, owner's pick, Dec 2026). */
export type DraftStep = 1 | 2 | 3;
const UNAVAILABLE: Record<string, string> = { distribution: 'Distribution', delivery: 'Delivery', receipt: 'Receipt' };

@Component({
  selector: 'app-live-relief',
  imports: [DidNote, PlainRecord, FormsModule, RouterLink, Icon, ReliefTabs],
  templateUrl: './relief-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    RELIEF_STYLES,
    `pre{white-space:pre-wrap;overflow-wrap:anywhere}.wrap{display:flex;flex-wrap:wrap;gap:var(--s-2)}
    .picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--s-3)}@media (max-width:900px){.picks{grid-template-columns:minmax(0,1fr)}}
    .pcol{display:flex;flex-direction:column;gap:var(--s-2);min-width:0}.plab{display:flex;align-items:center;gap:var(--s-1);font-size:var(--fs-sm);color:var(--text);margin:0}.plab app-icon{color:var(--brand-700)}
    .opt{display:flex;flex-direction:column;gap:var(--s-2);padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--white);cursor:pointer;min-width:0}
    .opt.on{background:var(--brand-50);border-color:var(--brand-200)}.opt .top{display:flex;align-items:flex-start;gap:var(--s-2)}.opt input{margin:var(--s-0) 0 0;accent-color:var(--brand);flex:none}
    .opt b{font-size:var(--fs-sm);font-weight:500;color:var(--ink);overflow-wrap:anywhere}.opt dl{margin:0}.opt dl>div{display:grid;grid-template-columns:4rem minmax(0,1fr);gap:var(--s-2);padding:var(--s-1) 0;border-top:1px solid var(--brand-100);font-size:var(--fs-xs)}
    .opt dt{color:var(--muted)}.opt dd{margin:0;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .steps-body{display:flex;flex-direction:column;gap:var(--s-3);flex:1 1 auto}.steps-body>.rfoot{margin-top:auto}.side{position:sticky;top:var(--s-4)}
    .lock{display:flex;align-items:flex-start;gap:var(--s-3)}.lock .ic{width:var(--ctl-sm);height:var(--ctl-sm);flex:none;border-radius:50%;background:var(--slate-50);color:var(--slate);display:grid;place-items:center}
    .grow{flex:1 1 16rem}.goldtx{color:var(--gold-800)}.lock b{display:block;font-size:var(--fs-md);font-weight:600;color:var(--ink)}.lock p{color:var(--text);font-size:var(--fs-sm)}`,
  ],
})
export class LiveReliefPage {
  readonly plain = plainKey;
  readonly when = dateTime;
  readonly api = inject(ReliefApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly currentId = signal('');
  readonly lookupId = signal('');
  readonly lotId = signal('');
  readonly context = signal<ReliefContext | null>(null);
  readonly record = signal<ReliefRequestRecord | null>(null);
  readonly fields = signal(emptyReliefFields());
  readonly privateNote = signal('');
  readonly warehouse = signal<ReliefWarehouse | null>(null);
  readonly item = signal<ReliefItem | null>(null);
  readonly cycle = signal<ReliefCycle | null>(null);
  readonly lot = signal<ReliefLot | null>(null);
  readonly balance = signal<ReliefBalance | null>(null);
  readonly history = signal<ReliefHistory[]>([]);
  readonly historyCursor = signal<string | null>(null);
  readonly latest = signal<ReliefRequestRecord | null>(null);
  readonly receipt = signal<ReliefReceipt | null>(null);
  readonly requiresReload = signal(false);
  readonly conflict = signal(false);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly error = signal('');
  readonly supportingError = signal('');
  readonly notice = signal('');
  /** The open step of the draft form, whether the supplies are typed as IDs, and the "Open a saved draft" box. */
  readonly step = signal<DraftStep>(1);
  readonly stepNames: { n: DraftStep; label: string }[] = [
    { n: 1, label: 'Supplies' },
    { n: 2, label: 'Family and need' },
    { n: 3, label: 'Notes and save' },
  ];
  readonly paste = signal(false);
  readonly openBox = signal(false);
  /** Relief cycles the person can use (the relief-cycle list) and barangay names for the warehouse cards. */
  readonly cycleList = signal<ReliefCycle[]>([]);
  readonly cycleCursor = signal<string | null>(null);
  readonly barangayList = signal<ReliefBarangayOption[]>([]);
  readonly listsRead = signal(false);
  readonly unavailable = UNAVAILABLE[this.view] ?? '';
  private epoch = 0;
  private controller: AbortController | null = null;
  private keys = new Map<string, { payload: string; uuid: string }>();
  readonly actor = computed(() => JSON.stringify(this.access.current()));
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly notesAllowed = computed(() => this.permission('View relief notes'));
  readonly json = (v: unknown) => JSON.stringify(v, null, 2);
  readonly warehouses = computed(() => this.context()?.inventory?.warehouses ?? []);
  /** Items of the chosen warehouse's office (a draft's item must share it); every item until a warehouse is chosen. */
  readonly items = computed(() => {
    const all = this.context()?.inventory?.items ?? [],
      w = this.warehouses().find((x) => x.id === this.fields().warehouse_id);
    return w ? all.filter((i) => i.office_id === w.office_id) : all;
  });
  readonly chosenItem = computed(() => (this.context()?.inventory?.items ?? []).find((i) => i.id === this.fields().item_id) ?? null);
  readonly supplies = computed(() => {
    const d = this.fields();
    return !!d.warehouse_id.trim() && !!d.item_id.trim() && !!d.cycle_id.trim();
  });
  readonly listCount = computed(() => {
    const n = (k: number, one: string) => k + ' ' + one + (k === 1 ? '' : 's');
    return (
      n(this.warehouses().length, 'warehouse') +
      ' · ' +
      n(this.items().length, 'item') +
      ' · ' +
      n(this.cycleList().length, 'cycle') +
      ' in your offices'
    );
  });
  readonly views = [
    ['overview', 'Relief overview'],
    ['inventory', 'Stock inventory'],
    ['stock-receive', 'Receive stock'],
    ['stock-ledger', 'Ledger'],
    ['request', 'Family draft'],
    ['approval', 'Staff draft reviews'],
    ['distribution', 'Distribution unavailable'],
    ['delivery', 'Delivery unavailable'],
    ['receipt', 'Receipt unavailable'],
  ];
  constructor() {
    effect(() => {
      this.actor();
      this.routeId();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Relief & logistics', action);
  }
  link(view: string, id?: string) {
    return ['/sakuna/relief-and-logistics', view, ...(id ? [id] : [])];
  }
  private clear() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.keys.clear();
    this.currentId.set('');
    this.lookupId.set('');
    this.lotId.set('');
    this.context.set(null);
    this.record.set(null);
    this.fields.set(emptyReliefFields());
    this.privateNote.set('');
    this.warehouse.set(null);
    this.item.set(null);
    this.cycle.set(null);
    this.lot.set(null);
    this.balance.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.latest.set(null);
    this.receipt.set(null);
    this.requiresReload.set(false);
    this.conflict.set(false);
    this.busy.set(false);
    this.writing.set(false);
    this.error.set('');
    this.supportingError.set('');
    this.notice.set('');
    this.step.set(1);
    this.paste.set(false);
    this.openBox.set(false);
    this.cycleList.set([]);
    this.cycleCursor.set(null);
    this.barangayList.set([]);
    this.listsRead.set(false);
  }
  private handle(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) this.clear();
    this.error.set(describeError(e));
  }
  private uuid(action: string, payload: unknown) {
    const text = JSON.stringify(payload),
      old = this.keys.get(action);
    if (old?.payload === text) return old.uuid;
    const uuid = crypto.randomUUID();
    this.keys.set(action, { payload: text, uuid });
    return uuid;
  }
  private apply(r: ReliefRequestRecord) {
    this.record.set(structuredClone(r));
    this.currentId.set(r.id);
    this.lookupId.set(r.id);
    this.fields.set(reliefFieldsOf(r));
    this.privateNote.set(this.notesAllowed() ? r.private_note : '');
    this.latest.set(null);
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.receipt.set(null);
    this.warehouse.set(null);
    this.item.set(null);
    this.cycle.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.matchLists();
  }
  async load() {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const context = await this.api.context(this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      if (this.view === 'request') await this.readLists(epoch);
      if (this.routeId()) {
        const r = await this.api.get(this.routeId()!, this.controller?.signal);
        if (epoch !== this.epoch) return;
        this.apply(r);
        await this.historyRead();
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** The cycle and barangay lists the supply cards are drawn from. A failure only means typing the IDs instead. */
  private async readLists(epoch: number, more = false) {
    try {
      const [page, barangays] = await Promise.all([
        this.api.cycles({ limit: 50, cursor: more ? (this.cycleCursor() ?? undefined) : undefined }, this.controller?.signal),
        more ? Promise.resolve(this.barangayList()) : this.api.barangays(this.controller?.signal).catch(() => [] as ReliefBarangayOption[]),
      ]);
      if (epoch !== this.epoch) return;
      this.cycleList.set(more ? [...this.cycleList(), ...page.items] : page.items);
      this.cycleCursor.set(page.next_cursor);
      this.barangayList.set(barangays);
      this.listsRead.set(true);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.listsRead.set(false);
      this.paste.set(true);
      this.supportingError.set('Relief cycles could not be listed, so the supplies are typed as IDs. ' + describeError(e));
    }
  }
  async moreCycles() {
    if (!this.cycleCursor() || this.busy()) return;
    await this.readLists(this.epoch, true);
  }
  /** A saved draft whose supplies are not in the lists opens with the IDs typed. */
  private matchLists() {
    const d = this.fields();
    if (!d.warehouse_id && !d.item_id && !d.cycle_id) return;
    const known =
      this.warehouses().some((w) => w.id === d.warehouse_id) &&
      (this.context()?.inventory?.items ?? []).some((i) => i.id === d.item_id) &&
      this.cycleList().some((c) => c.id === d.cycle_id);
    if (!known) this.paste.set(true);
  }
  officeName(id: string) {
    return this.context()?.offices?.find((o) => o.id === id)?.name ?? 'Office ' + id.slice(0, 8);
  }
  officeShort(id: string) {
    return officeShortName(this.officeName(id));
  }
  barangayName(id: string) {
    return this.barangayList().find((b) => b.id === id)?.name ?? '';
  }
  /** What the summary shows for a supply: the name from the lists or the checked record, else the typed ID. */
  supplyName(kind: 'warehouse' | 'item' | 'cycle') {
    const d = this.fields(),
      id = kind === 'warehouse' ? d.warehouse_id : kind === 'item' ? d.item_id : d.cycle_id;
    if (!id) return '';
    const named =
      kind === 'warehouse'
        ? (this.warehouses().find((w) => w.id === id)?.name ?? this.warehouse()?.name)
        : kind === 'item'
          ? (this.chosenItem()?.name ?? this.item()?.name)
          : (this.cycleList().find((c) => c.id === id)?.name ?? this.cycle()?.name);
    return named ?? 'ID ' + id;
  }
  /** Picking a warehouse in another office drops an item that no longer fits it. */
  pickWarehouse(id: string) {
    const w = this.warehouses().find((x) => x.id === id),
      item = this.chosenItem();
    this.setField('warehouse_id', id);
    if (w && item && item.office_id !== w.office_id) this.setField('item_id', '');
  }
  goTo(step: DraftStep) {
    if (step > 1 && !this.supplies()) return;
    this.step.set(step);
  }
  setField<K extends keyof ReliefFields>(key: K, value: ReliefFields[K]) {
    this.fields.update((d) => ({ ...d, [key]: value }));
    if (['warehouse_id', 'item_id', 'cycle_id'].includes(key)) {
      this.warehouse.set(null);
      this.item.set(null);
      this.cycle.set(null);
    }
  }
  setFamily(id: string) {
    this.setField('target', { kind: 'family', family_id: id });
  }
  familyId() {
    const t = this.fields().target;
    return t.kind === 'family' ? t.family_id : '';
  }
  async resolveReferences() {
    if (this.busy() || this.writing()) return;
    const epoch = this.epoch,
      d = structuredClone(this.fields());
    this.busy.set(true);
    this.warehouse.set(null);
    this.item.set(null);
    this.cycle.set(null);
    try {
      const [w, i, c] = await Promise.all([
        this.api.warehouse(d.warehouse_id, this.controller?.signal),
        this.api.item(d.item_id, this.controller?.signal),
        this.api.cycle(d.cycle_id, this.controller?.signal),
      ]);
      if (
        epoch !== this.epoch ||
        d.warehouse_id !== this.fields().warehouse_id ||
        d.item_id !== this.fields().item_id ||
        d.cycle_id !== this.fields().cycle_id
      )
        return;
      this.warehouse.set(w);
      this.item.set(i);
      this.cycle.set(c);
      this.error.set('');
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async inspectLot() {
    if (!this.lotId() || this.busy() || this.writing()) return;
    const epoch = this.epoch,
      id = this.lotId();
    this.lot.set(null);
    this.balance.set(null);
    this.busy.set(true);
    try {
      const [lot, balance] = await Promise.all([this.api.lot(id, this.controller?.signal), this.api.balance(id, this.controller?.signal)]);
      if (epoch !== this.epoch || id !== this.lotId()) return;
      this.lot.set(lot);
      this.balance.set(balance);
      this.error.set('');
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async reload(compare = false) {
    const id = this.lookupId() || this.currentId() || this.routeId(),
      epoch = this.epoch;
    if (!id || this.busy() || this.writing()) return;
    this.busy.set(true);
    try {
      const r = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      if (compare) this.latest.set(r);
      else {
        this.apply(r);
        this.keys.clear();
        this.error.set('');
        this.notice.set('Saved draft loaded.');
        await this.historyRead();
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async adopt() {
    const r = this.latest();
    if (!r || this.busy() || this.writing()) return;
    this.apply(r);
    this.keys.clear();
    this.error.set('');
    this.notice.set('Now showing their version. Your changes were discarded.');
    await this.historyRead();
  }
  async save() {
    if (!this.permission('Request relief') || this.busy() || this.writing() || this.conflict() || this.requiresReload()) {
      this.error.set(
        'Someone saved a newer version, or you don’t have access to this. Your changes are kept; reload or compare before saving again.',
      );
      return;
    }
    if (this.routeId() && !this.record()) {
      this.error.set('Existing draft unavailable; no replacement is created.');
      return;
    }
    const fields = structuredClone(this.fields());
    if (fields.target.kind !== 'family') {
      this.error.set('Center-dependent drafts are unavailable; no family replacement is inferred.');
      return;
    }
    if (!/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(fields.quantity) || /^0(?:\.0+)?$/.test(fields.quantity)) {
      this.error.set('Enter a quantity above zero, with up to 18 whole digits and 6 decimal places.');
      return;
    }
    const r = this.record(),
      epoch = this.epoch,
      payload = { ...(r ? { expected_version: r.version } : {}), fields, private_note: this.notesAllowed() ? this.privateNote() : '' };
    this.writing.set(true);
    this.error.set('');
    try {
      const client_uuid = this.uuid(r ? 'edit:' + r.id : 'create', payload);
      const result = r
        ? await this.api.edit(r.id, { client_uuid, expected_version: r.version, fields, private_note: payload.private_note })
        : await this.api.create({ client_uuid, fields, private_note: payload.private_note });
      if (epoch !== this.epoch) return;
      this.receipt.set(result);
      this.currentId.set(result.entity_id);
      this.lookupId.set(result.entity_id);
      this.requiresReload.set(true);
      this.toasts.success('Draft saved (version ' + result.version + ').');
      this.notice.set(
        'Draft saved (version ' +
          result.version +
          '). This may show an earlier copy; reload to see current data. Nothing was submitted, and no stock or assistance changed.',
      );
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e);
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async historyRead(more = false) {
    const id = this.record()?.id,
      version = this.record()?.version,
      epoch = this.epoch;
    if (!id) return;
    try {
      const r = await this.api.history(id, more ? (this.historyCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && this.record()?.id === id && this.record()?.version === version) {
        this.history.set(more ? [...this.history(), ...r.items] : r.items);
        this.historyCursor.set(r.next_cursor);
        this.supportingError.set('');
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) this.handle(e);
        else this.supportingError.set(describeError(e));
      }
    }
  }
}
