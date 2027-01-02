import { Component, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { CentreReviewStore } from '../core/centre-review';
import {
  EVAC_IDENTITIES,
  EvacAssistance,
  EvacIdentity,
  EvacRegistration,
  EvacResult,
  RegistrationReviewStore,
  TransferWrite,
  registrationPermission,
  registrationState,
} from '../core/registration-review';
import { tabByKey } from '../core/nav';
import { Icon } from '../core/ui';
import { BannerFigure, PageFrame } from './page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board/board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from './board/sakuna-chips';
import { OPS_BOARD_STYLES } from './board/ops-board';
import { exactDateTime } from '../core/dates';
import { toneOf } from '../core/status';
import { nameHas, textHas } from '../core/text-match';
import { RowOpen } from './row-open';
const occurred = () => new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
@Component({
  selector: 'app-evacuees',
  imports: [RowOpen, FormsModule, RouterLink, PageFrame, BoardTabs, Icon],
  templateUrl: './evacuees.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
  styles: [
    BOARD_STYLES +
      SAKUNA_BOARD_STYLES +
      OPS_BOARD_STYLES +
      '.mlist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--s-1);font-size:var(--fs-sm)}.mlist li{display:flex;justify-content:space-between;gap:var(--s-2);padding:var(--s-1) 0;border-bottom:1px solid var(--line)}',
  ],
})
export class EvacueesPage {
  readonly access = inject(AccessService);
  readonly centres = inject(CentreReviewStore);
  readonly store = inject(RegistrationReviewStore);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly local = this.access.mode === 'local';
  readonly state = signal('ready');
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly query = signal('');
  readonly status = signal('All');
  readonly saved = signal<EvacRegistration | null>(null);
  readonly latest = signal<EvacRegistration | null>(null);
  readonly conflict = signal(false);
  readonly time = exactDateTime;
  readonly phase = registrationState;
  readonly canView = computed(() => registrationPermission(this.access.current()));
  /** The registrations the person may read, before the search and the Family state filter. */
  readonly readable = computed(() => this.store.all().filter((r) => this.store.canRead(this.access.current(), r)));
  readonly rows = computed(() =>
    this.readable().filter(
      (r) =>
        (textHas(`${this.family(r.family_id)?.name} ${this.centreName(r.centre_id)} ${this.phase(r)}`, this.query()) ||
          nameHas(this.family(r.family_id)?.name, this.query())) &&
        (this.status() === 'All' || this.phase(r) === this.status()),
    ),
  );
  readonly facilities = computed(() =>
    this.centres
      .all()
      .filter(
        (c) =>
          this.access.current().superAdmin ||
          this.access.current().scope === 'lgu' ||
          (this.access.current().scope as string[]).includes(c.barangay),
      ),
  );
  readonly totals = computed(() => ({
    present: this.facilities().reduce((n, c) => n + (c.occupancy.people ?? 0), 0),
    families: this.facilities().reduce((n, c) => n + (c.occupancy.families ?? 0), 0),
    reserved: this.facilities().reduce((n, c) => n + (c.occupancy.reservedPeople ?? 0), 0),
    transit: this.rows().reduce((n, r) => n + r.members.filter((m) => m.state === 'In transit').length, 0),
  }));
  readonly lookupCentre = signal('');
  readonly lookupMode = signal<'Exercise QR reference' | 'Staff fallback'>('Exercise QR reference');
  readonly lookupReference = signal('');
  readonly lookupSource = signal('');
  readonly intake = this.store.intakeDraft;
  readonly familyMatch = signal<EvacIdentity | null>(null);
  readonly aid = signal<Omit<EvacAssistance, 'id'>>({
    kind: 'Accessibility support',
    member_ids: [],
    provider: '',
    at: occurred(),
    follow_up: '',
    relief_ref: '',
    source: '',
  });
  private aidKey = crypto.randomUUID();
  readonly transfer = signal<TransferWrite>({
    key: crypto.randomUUID(),
    target_id: '',
    zone_id: '',
    expected_target_version: 0,
    transport: '',
    route: '',
    receiver: '',
    family_access: '',
    source: '',
    gaps_reviewed: false,
  });
  readonly moveAt = signal(occurred());
  readonly moveSource = signal('');
  readonly physicallyMoved = signal(false);
  private departKey = crypto.randomUUID();
  private receiveKey = crypto.randomUUID();
  private cancelKey = crypto.randomUUID();
  readonly checkoutMembers = signal<string[]>([]);
  readonly checkoutAt = signal(occurred());
  readonly destination = signal('');
  readonly followUp = signal('');
  readonly checkoutPhysical = signal(false);
  private checkoutKey = crypto.randomUUID();
  readonly titles: Record<string, string> = {
    registry: 'Evacuee registration and monitoring',
    checkin: 'Exercise identity lookup',
    confirm: 'Confirm family arrival and placement',
    family: 'Evacuated family profile',
    assistance: 'Record family assistance',
    transfer: 'Reserve, depart and receive family',
    checkout: 'Member checkout and reconciliation',
  };
  /** FE-06 board: the Sakuna tab, the Evacuation centres group's chips (sample-data build) and the banner figures. */
  readonly tab = tabByKey('sakuna')!;
  readonly chips = computed(() => groupChips('evacuation-centres', this.access.current(), {}, 'local'));
  readonly statusFilters = ['All', 'Present', 'Reserved transfer', 'In transit', 'Checked out'];
  /** How many readable registrations are in a family state ("All" counts every one). */
  stateCount(s: string) {
    return s === 'All' ? this.readable().length : this.readable().filter((r) => this.phase(r) === s).length;
  }
  readonly figures = computed<BannerFigure[]>(() => {
    const r = this.saved();
    if (r && !['registry', 'checkin', 'confirm'].includes(this.view))
      return [
        { label: 'Family state', value: this.phase(r) },
        { label: 'Members', value: String(r.members.length) },
        { label: 'Placement', value: this.centreName(r.centre_id) },
      ];
    if (this.view !== 'registry') return [];
    const t = this.totals();
    return [
      { label: 'Exercise present people', value: String(t.present) },
      { label: 'Exercise present families', value: String(t.families) },
      { label: 'Held receiving places · not added to present', value: String(t.reserved), tone: 'info' },
    ];
  });
  stateTone(state: string) {
    return state === 'Present' || state === 'Checked out' ? toneOf(state) : 'gold';
  }
  /** The family's action screens, as the page linked them (each only for the person who holds its action). */
  familyTabs(id: string): BoardTab[] {
    const t = (label: string, v: string): BoardTab => ({ label, link: '/sakuna/evacuee-monitoring/' + v + '/' + id, value: v });
    return [
      t('Family profile', 'family'),
      ...(this.permission('Assist') ? [t('Assistance', 'assistance')] : []),
      ...(this.permission('Transfer') || this.permission('Receive') ? [t('Transfer / receipt', 'transfer')] : []),
      ...(this.permission('Check out') ? [t('Member checkout', 'checkout')] : []),
    ];
  }
  /** The registry's selected row (the first until one is picked). */
  readonly pickedId = signal('');
  readonly picked = computed(() => this.rows().find((r) => r.id === this.pickedId()) ?? this.rows()[0] ?? null);
  private readonly models = viewChildren(NgModel);
  private clearCheck(name: string) {
    for (const m of this.models()) if (String(m.name) === name) m.control.setValue(false);
  }
  constructor() {
    effect(() => {
      this.id();
      this.access.current();
      untracked(() => this.load());
    });
  }
  permission(action: string) {
    return registrationPermission(this.access.current(), action);
  }
  link(view: string, id?: string) {
    return ['/sakuna/evacuee-monitoring', view, ...(id ? [id] : [])];
  }
  family(id: string) {
    return this.store.identity(id);
  }
  memberName(family_id: string, member_id: string) {
    return this.family(family_id)?.members.find((m) => m.id === member_id)?.name ?? 'Unresolved member';
  }
  centreName(id: string) {
    return this.centres.byId(id)?.name ?? 'Unresolved facility';
  }
  zoneName(centre_id: string, id: string) {
    return this.centres.byId(centre_id)?.zones.find((z) => z.id === id)?.name ?? 'Unresolved zone';
  }
  private actorKey() {
    return JSON.stringify([
      this.access.current().id,
      this.access.current().superAdmin,
      this.access.current().scope,
      this.access.current().tabs,
    ]);
  }
  private load() {
    this.errors.set([]);
    this.notice.set('');
    this.conflict.set(false);
    this.latest.set(null);
    const r = this.id() ? this.store.byId(this.id()!) : undefined;
    this.saved.set(r && this.store.canRead(this.access.current(), r) ? structuredClone(r) : null);
    if (this.store.intakeOwner() !== this.actorKey()) {
      this.intake.set(null);
      this.familyMatch.set(null);
      this.store.intakeOwner.set(this.actorKey());
    } else {
      const family = this.intake() ? this.family(this.intake()!.family_id) : undefined;
      this.familyMatch.set(
        family && this.store.identitiesFor(this.access.current()).some((f) => f.id === family.id) ? structuredClone(family) : null,
      );
    }
    this.resetForms();
  }
  private resetForms() {
    for (const m of this.models())
      if (
        ['physical-movement', 'checkout-physical', 'target-review'].includes(String(m.name)) ||
        (String(m.name).startsWith('aid-') && typeof m.value === 'boolean') ||
        String(m.name).startsWith('out-')
      )
        m.control.setValue(false);
    const r = this.saved();
    this.aid.set({
      kind: 'Accessibility support',
      member_ids: [],
      provider: '',
      at: occurred(),
      follow_up: '',
      relief_ref: '',
      source: '',
    });
    this.aidKey = crypto.randomUUID();
    const t = r?.transfer;
    this.transfer.set({
      key: crypto.randomUUID(),
      target_id: t?.target_id ?? '',
      zone_id: t?.zone_id ?? '',
      expected_target_version: t?.target_version ?? 0,
      transport: t?.transport ?? '',
      route: t?.route ?? '',
      receiver: t?.receiver ?? '',
      family_access: t?.family_access ?? '',
      source: t?.source ?? '',
      gaps_reviewed: false,
    });
    this.moveAt.set(occurred());
    this.moveSource.set('');
    this.physicallyMoved.set(false);
    this.departKey = crypto.randomUUID();
    this.receiveKey = crypto.randomUUID();
    this.cancelKey = crypto.randomUUID();
    this.checkoutMembers.set([]);
    this.checkoutAt.set(occurred());
    this.destination.set('');
    this.followUp.set('');
    this.checkoutPhysical.set(false);
    this.checkoutKey = crypto.randomUUID();
  }
  localTime(iso: string) {
    return Number.isFinite(Date.parse(iso)) ? new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 19) : '';
  }
  iso(local: string) {
    return local ? new Date((local.length === 16 ? local + ':00' : local) + '+08:00').toISOString() : '';
  }
  private allowed(action: string) {
    if (!this.local || !this.permission(action) || this.state() === 'denied') {
      this.errors.set(['Dedicated scoped ' + action + ' authority is required.']);
      return false;
    }
    if (['loading', 'unavailable'].includes(this.state())) {
      this.errors.set(['Exercise service unavailable; input and action reference retained. No registration change applied.']);
      return false;
    }
    return true;
  }
  lookup() {
    if (!this.allowed('Check in')) return;
    const centre = this.facilities().find((c) => c.id === this.lookupCentre());
    const f = EVAC_IDENTITIES.find((f) =>
      this.lookupMode() === 'Exercise QR reference'
        ? f.exercise_qr === this.lookupReference().trim() && !!f.exercise_qr
        : f.id === this.lookupReference().trim(),
    );
    if (!centre || !f || !this.store.identitiesFor(this.access.current()).some((row) => row.id === f.id)) {
      this.errors.set(['Choose an intake facility and match an exercise reference within your scope. No real QR validation occurs.']);
      return;
    }
    if (this.lookupMode() === 'Staff fallback' && (!this.permission('Verify') || !this.lookupSource().trim())) {
      this.errors.set(['Staff fallback needs dedicated Verify and identity evidence; it does not approve the resident account.']);
      return;
    }
    this.familyMatch.set(structuredClone(f));
    this.store.intakeOwner.set(this.actorKey());
    this.intake.set({
      key: crypto.randomUUID(),
      family_id: f.id,
      member_ids: [],
      centre_id: centre.id,
      zone_id: '',
      expected_centre_version: centre.version,
      method: this.lookupMode(),
      qr_reference: this.lookupMode() === 'Exercise QR reference' ? this.lookupReference().trim() : undefined,
      identity_source: this.lookupSource() || 'Sample reference matched on this device; not a signed QR',
      physical_arrival: false,
      at: occurred(),
      arrival_source: '',
      gaps_reviewed: false,
    });
    this.errors.set([]);
  }
  activeFamily() {
    const f = this.familyMatch();
    const r = f ? this.store.active(f.id) : undefined;
    return r && this.store.canRead(this.access.current(), r) ? r : null;
  }
  selectArrived(id: string, checked: boolean) {
    this.intake.update((b) =>
      b
        ? {
            ...b,
            physical_arrival: false,
            member_ids: checked ? [...new Set([...b.member_ids, id])] : b.member_ids.filter((m) => m !== id),
          }
        : b,
    );
    this.clearCheck('arrival-physical');
  }
  joinExisting(checked: boolean) {
    const r = this.activeFamily();
    if (!r) return;
    this.intake.update((b) =>
      b
        ? {
            ...b,
            existing_id: checked ? r.id : undefined,
            expected_version: checked ? r.version : undefined,
            centre_id: checked ? r.centre_id : b.centre_id,
            zone_id: checked ? r.zone_id : b.zone_id,
            expected_centre_version: this.centres.byId(checked ? r.centre_id : b.centre_id)?.version ?? 0,
            member_ids: [],
            physical_arrival: false,
            gaps_reviewed: false,
          }
        : b,
    );
    for (const m of this.familyMatch()?.members ?? []) this.clearCheck(m.id);
    this.clearCheck('arrival-physical');
    this.clearCheck('placement-review');
  }
  intakeCentre() {
    return this.intake() ? this.centres.byId(this.intake()!.centre_id) : null;
  }
  reloadPlacement() {
    const c = this.intakeCentre();
    if (c) {
      this.intake.update((b) => (b ? { ...b, expected_centre_version: c.version, gaps_reviewed: false } : b));
      this.clearCheck('placement-review');
      this.conflict.set(false);
      this.errors.set([]);
      this.notice.set('Current facility evidence reloaded. Review placement and service gaps again before confirming arrival.');
    }
  }
  chooseIntakeZone(id: string) {
    this.intake.update((b) => (b ? { ...b, zone_id: id, gaps_reviewed: false } : b));
    this.clearCheck('placement-review');
  }
  async continueIntake() {
    if (this.familyMatch() && this.intake())
      this.view === 'checkin' && (await this.router.navigate(this.link('confirm', this.familyMatch()!.id)));
  }
  private result(r: EvacResult) {
    if (!r.ok) {
      this.errors.set(r.errors);
      this.conflict.set(r.code === 'conflict');
      return false;
    }
    this.saved.set(structuredClone(r.registration));
    this.latest.set(null);
    this.conflict.set(false);
    this.errors.set([]);
    this.notice.set(
      r.replayed
        ? 'Already recorded under this exercise action reference; no duplicate counts added.'
        : 'Saved in the sample registration list only. No real admission, assistance or transfer took place.',
    );
    this.resetForms();
    return true;
  }
  async checkIn() {
    const b = this.intake();
    if (!b || !this.allowed('Check in')) return;
    const result = this.store.checkIn(this.access.current(), b);
    if (this.result(result)) {
      this.intake.set(null);
      this.familyMatch.set(null);
      await this.router.navigate(this.link('family', this.saved()!.id));
    }
  }
  setAid(key: 'kind' | 'provider' | 'source' | 'follow_up' | 'relief_ref' | 'at', value: string) {
    this.aid.update((a) => ({ ...a, [key]: value }));
  }
  chooseAidMember(id: string, checked: boolean) {
    this.aidKey = crypto.randomUUID();
    this.aid.update((a) => ({ ...a, member_ids: checked ? [...new Set([...a.member_ids, id])] : a.member_ids.filter((m) => m !== id) }));
  }
  saveAid() {
    const r = this.saved();
    if (r && this.allowed('Assist') && !this.conflict())
      this.result(this.store.assistance(this.access.current(), r.id, r.version, this.aidKey, this.aid()));
  }
  chooseTarget(id: string) {
    const c = this.centres.byId(id);
    this.transfer.update((t) => ({
      ...t,
      key: crypto.randomUUID(),
      target_id: id,
      zone_id: '',
      expected_target_version: c?.version ?? 0,
      gaps_reviewed: false,
    }));
    this.clearCheck('target-review');
  }
  chooseTargetZone(id: string) {
    this.transfer.update((t) => ({ ...t, key: crypto.randomUUID(), zone_id: id, gaps_reviewed: false }));
    this.clearCheck('target-review');
  }
  target() {
    return this.centres.byId(this.transfer().target_id);
  }
  reloadTarget() {
    const c = this.target();
    if (c) {
      this.transfer.update((t) => ({ ...t, key: crypto.randomUUID(), expected_target_version: c.version, gaps_reviewed: false }));
      this.clearCheck('target-review');
    }
  }
  saveTransfer() {
    const r = this.saved();
    if (r && this.allowed('Transfer') && !this.conflict())
      this.result(this.store.reserve(this.access.current(), r.id, r.version, this.transfer()));
  }
  move(kind: 'depart' | 'receive' | 'cancel') {
    const r = this.saved();
    if (!r || !this.allowed(kind === 'receive' ? 'Receive' : 'Transfer') || this.conflict()) return;
    this.result(
      kind === 'depart'
        ? this.store.depart(
            this.access.current(),
            r.id,
            r.version,
            this.departKey,
            this.moveAt(),
            this.moveSource(),
            this.physicallyMoved(),
          )
        : kind === 'receive'
          ? this.store.receive(
              this.access.current(),
              r.id,
              r.version,
              this.receiveKey,
              this.moveAt(),
              this.moveSource(),
              this.physicallyMoved(),
            )
          : this.store.cancelReservation(this.access.current(), r.id, r.version, this.cancelKey, this.moveSource()),
    );
  }
  chooseCheckout(id: string, checked: boolean) {
    this.clearCheck('checkout-physical');
    this.checkoutPhysical.set(false);
    this.checkoutKey = crypto.randomUUID();
    this.checkoutMembers.update((ids) => (checked ? [...new Set([...ids, id])] : ids.filter((m) => m !== id)));
  }
  checkout() {
    const r = this.saved();
    if (r && this.allowed('Check out') && !this.conflict())
      this.result(
        this.store.checkout(
          this.access.current(),
          r.id,
          r.version,
          this.checkoutKey,
          this.checkoutMembers(),
          this.checkoutAt(),
          this.destination(),
          this.followUp(),
          this.checkoutPhysical(),
        ),
      );
  }
  compare() {
    const r = this.saved() ? this.store.byId(this.saved()!.id) : undefined;
    if (r && this.store.canRead(this.access.current(), r)) this.latest.set(structuredClone(r));
    else {
      this.saved.set(null);
      this.errors.set(['Current family is unavailable in your scope.']);
    }
  }
  discard() {
    const r = this.latest();
    if (r) {
      this.saved.set(structuredClone(r));
      this.latest.set(null);
      this.conflict.set(false);
      this.errors.set([]);
      this.resetForms();
      this.notice.set('Latest family loaded; prior draft deliberately replaced. Re-review destination evidence before further movement.');
    }
  }
  compete() {
    const r = this.saved();
    if (r && this.allowed('Assist')) {
      const members = r.members.filter((m) => ['Present', 'In transit'].includes(m.state)).map((m) => m.member_id);
      if (members.length)
        this.store.assistance(this.access.current(), r.id, r.version, crypto.randomUUID(), {
          kind: 'Exercise concurrent support',
          member_ids: members,
          provider: 'Sample provider',
          at: new Date().toISOString(),
          follow_up: 'Sample follow-up',
          relief_ref: '',
          source: 'Sample action by another user',
        });
    }
  }
}
