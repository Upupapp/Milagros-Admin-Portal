import { Component, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { reliefLocalTime, reliefTimeFromPHT } from '../core/relief-time';
import {
  RELIEF_ITEMS,
  RELIEF_RECIPIENTS,
  ReliefBatch,
  ReliefCommand,
  ReliefResult,
  ReliefReviewStore,
  inReliefScope,
  reliefPermission,
} from '../core/relief-review';
import { formatPHT } from '../core/dates';
const now = () => new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
const initial = () => ({
  item: 'WATER-EX',
  barangay: 'Matanglad',
  reference: '',
  expires: '',
  quantity: 1,
  mode: 'Receive',
  batch: '',
  recipient: 'FAMILY-EX-A',
  cycle: '',
  request: '',
  at: now(),
  source: '',
  transport: '',
  qr: '',
  received: 0,
  damaged: 0,
  variance: '',
});
@Component({
  selector: 'app-relief',
  imports: [FormsModule, RouterLink],
  templateUrl: './relief.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
})
export class ReliefPage {
  readonly access = inject(AccessService);
  readonly store = inject(ReliefReviewStore);
  readonly route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly snapshot = signal(this.store.scoped(this.access.current()));
  readonly baseline = signal(this.store.state().version);
  readonly draft = signal(initial());
  readonly reviewed = signal(false);
  readonly physical = signal(false);
  readonly matched = signal(false);
  readonly conflict = signal(false);
  readonly comparison = signal(false);
  readonly unavailable = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private key = crypto.randomUUID();
  readonly time = formatPHT;
  readonly views = [
    ['overview', 'Relief overview'],
    ['inventory', 'Stock inventory'],
    ['stock-receive', 'Receive / adjust stock'],
    ['stock-ledger', 'Stock ledger'],
    ['request', 'Request relief'],
    ['approval', 'Approve / reserve'],
    ['distribution', 'QR distribution'],
    ['delivery', 'Release / delivery'],
    ['receipt', 'Receiving / variance'],
  ];
  readonly titles = Object.fromEntries(this.views);
  readonly items = RELIEF_ITEMS;
  readonly recipients = computed(() => RELIEF_RECIPIENTS.filter((r) => inReliefScope(this.access.current(), r.barangay)));
  readonly barangays = computed(() => BARANGAYS.filter((b) => inReliefScope(this.access.current(), b.name)).map((b) => b.name));
  readonly live = computed(() => this.store.scoped(this.access.current()));
  readonly canView = computed(() => this.access.mode === 'local' && reliefPermission(this.access.current()));
  readonly chosen = computed(() => this.snapshot().requests.find((r) => r.id === this.draft().request));
  readonly actions: Record<string, string> = {
    overview: 'View',
    inventory: 'View',
    'stock-ledger': 'View',
    'stock-receive': 'Receive stock',
    request: 'Request relief',
    approval: 'Approve relief',
    distribution: 'Distribute relief',
    delivery: 'Release relief',
    receipt: 'Receive relief',
  };
  private readonly models = viewChildren(NgModel);
  private actor = JSON.stringify(this.access.current());
  constructor() {
    this.reload();
    effect(() => {
      const actor = JSON.stringify(this.access.current());
      if (actor !== this.actor) {
        this.actor = actor;
        untracked(() => this.reload());
      }
    });
  }
  reserved(batch: string) {
    return this.snapshot()
      .requests.filter((r) => r.batch === batch && r.status === 'Reserved')
      .reduce((n, r) => n + r.quantity, 0);
  }
  available(b: ReliefBatch) {
    return this.store.expired(b) ? 0 : Math.max(0, b.onHand - this.reserved(b.id));
  }
  allowed(view: string) {
    return reliefPermission(this.access.current(), this.actions[view] ?? 'View');
  }
  name(id: string) {
    return this.store.recipient(id)?.name ?? 'Unknown recipient';
  }
  item(id: string) {
    return this.items.find((i) => i.id === id)!;
  }
  readonly localTime = reliefLocalTime;
  setTime(value: string) {
    const at = reliefTimeFromPHT(value);
    this.set('at', at);
    this.error.set(at ? '' : 'Enter a complete valid occurred time in PHT before recording this action.');
  }
  set<K extends keyof ReturnType<typeof initial>>(key: K, value: ReturnType<typeof initial>[K]) {
    this.draft.update((d) => ({ ...d, [key]: value }));
    for (const m of this.models()) if (['reviewed', 'physical'].includes(String(m.name))) m.control.setValue(false);
    this.reviewed.set(false);
    this.physical.set(false);
    if (key === 'request' || key === 'qr') this.matched.set(false);
    this.key = crypto.randomUUID();
  }
  reload() {
    this.snapshot.set(structuredClone(this.store.scoped(this.access.current())));
    this.baseline.set(this.store.state().version);
    this.draft.set(initial());
    this.reviewed.set(false);
    this.physical.set(false);
    this.matched.set(false);
    this.conflict.set(false);
    this.comparison.set(false);
    this.error.set('');
    this.key = crypto.randomUUID();
  }
  match() {
    const r = this.chosen(),
      recipient = r && this.store.recipient(r.recipient);
    this.matched.set(!!recipient?.qr && this.draft().qr === recipient.qr);
    for (const m of this.models()) if (String(m.name) === 'physical') m.control.setValue(false);
    this.physical.set(false);
    this.notice.set(
      this.matched()
        ? 'Exercise identity reference matched. No stock or assistance was issued.'
        : 'No matching exercise QR identity; no issue performed.',
    );
  }
  submit() {
    if (!this.canView() || !this.allowed(this.view) || this.unavailable() || this.conflict()) {
      this.error.set('Required scoped action is unavailable. Input retained; no action applied.');
      return;
    }
    const d = this.draft();
    if (!Number.isFinite(Date.parse(d.at))) {
      this.error.set('Enter a complete valid occurred time in PHT before recording this action.');
      return;
    }
    const p = this.access.current(),
      command: ReliefCommand = { key: this.key, expected: this.baseline(), at: d.at, source: d.source };
    let result: ReliefResult;
    if (this.view === 'stock-receive')
      result = this.store.stock(p, command, {
        item: d.item,
        barangay: d.barangay,
        reference: d.reference,
        expires: d.expires,
        quantity: Number(d.quantity),
        mode: d.mode as 'Receive' | 'Adjust',
        batch: d.batch,
        physical: this.physical(),
      });
    else if (this.view === 'request')
      result = this.store.request(p, command, {
        recipient: d.recipient,
        cycle: d.cycle,
        item: d.item,
        quantity: Number(d.quantity),
        overlapReviewed: this.reviewed(),
      });
    else if (this.view === 'approval')
      result = this.store.approve(p, command, { request: d.request, batch: d.batch, reviewed: this.reviewed() });
    else if (this.view === 'delivery' || this.view === 'distribution') {
      if (this.view === 'distribution' && !this.matched()) {
        this.error.set('Match the exact exercise identity first; matching alone never issues relief.');
        return;
      }
      result = this.store.issue(p, command, {
        request: d.request,
        physical: this.physical(),
        transport: d.transport,
        direct: this.view === 'distribution',
        qr: d.qr,
      });
    } else if (this.view === 'receipt')
      result = this.store.receive(p, command, {
        request: d.request,
        received: Number(d.received),
        damaged: Number(d.damaged),
        variance: d.variance,
        physical: this.physical(),
      });
    else return;
    if (!result.ok) {
      this.error.set(result.errors.join(' '));
      this.conflict.set(result.code === 'conflict');
      return;
    }
    this.reload();
    this.notice.set(
      result.replayed
        ? 'Already recorded under this action reference; no duplicate movement.'
        : 'Saved in this sample exercise session only. No real stock, assistance or delivery changed.',
    );
  }
  compete() {
    const s = structuredClone(this.store.state());
    s.version++;
    this.store.state.set(s);
  }
}
