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
import { manilaDateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
@Component({
  selector: 'app-live-relief',
  imports: [FormsModule, RouterLink],
  templateUrl: './relief-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}fieldset{min-width:0}pre{white-space:pre-wrap;overflow-wrap:anywhere}input,textarea,select{min-width:0;max-width:100%}.wrap{display:flex;flex-wrap:wrap;gap:var(--s-2)}`,
  ],
})
export class LiveReliefPage {
  readonly plain = plainKey;
  readonly when = manilaDateTime;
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
  readonly views = [
    ['overview', 'Relief overview'],
    ['inventory', 'Stock inventory'],
    ['stock-receive', 'Receive stock'],
    ['stock-ledger', 'Item movement ledger'],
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
  }
  async load() {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const context = await this.api.context(this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.context.set(context);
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
    this.notice.set('Latest draft adopted; your retained input was replaced deliberately.');
    await this.historyRead();
  }
  async save() {
    if (!this.permission('Request relief') || this.busy() || this.writing() || this.conflict() || this.requiresReload()) {
      this.error.set('Draft action unavailable; current authority/revision is required. Input retained.');
      return;
    }
    if (this.routeId() && !this.record()) {
      this.error.set('Existing draft unavailable; no replacement is created.');
      return;
    }
    const fields = structuredClone(this.fields());
    if (fields.target.kind !== 'family') {
      this.error.set('Centre-dependent drafts are unavailable; no family replacement is inferred.');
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
