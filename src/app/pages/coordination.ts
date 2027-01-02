import { PlainRecord } from './plain-record';
import { Component, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, toggleAction } from '../core/access';
import {
  CONTACT_GROUPS,
  CoordinationContact,
  CoordinationData,
  DirectoryResult,
  DirectoryReviewStore,
  EXERCISE_OBJECTS,
  OPERATION_ACTIONS,
  OPERATION_DOMAINS,
  OperationObject,
  OperationRole,
  OperationRule,
  contactCurrent,
  contactPublished,
  directoryPermission,
  emptyCoordination,
  evaluateOperation,
  operationalPermission,
  reportedAvailability,
} from '../core/directory-review';
import { exactDateTime, ManilaPipe } from '../core/dates';
import { Toasts } from '../core/toast';
import { nameHas, textHas } from '../core/text-match';

const emptyRule = (): OperationRule => ({
  domain: 'incident',
  actions: [],
  boundary: { lgu: false, barangays: [], centres: [], offices: [], events: [] },
});
@Component({
  selector: 'app-coordination',
  imports: [PlainRecord, ManilaPipe, FormsModule, RouterLink],
  templateUrl: './coordination.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
  styles: ['pre { white-space: pre-wrap; overflow-wrap: anywhere; max-width:100%; }'],
})
export class CoordinationPage {
  readonly store = inject(DirectoryReviewStore);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as 'directory' | 'verify' | 'roles' | 'matrix' | 'audit';
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly queryRole = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('role'))));
  readonly actor = computed(() => JSON.stringify(this.access.current()));
  readonly contact = signal<CoordinationContact | null>(null);
  readonly draft = signal<CoordinationData>(emptyCoordination());
  readonly latest = signal<CoordinationContact | null>(null);
  readonly conflict = signal(false);
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly search = signal('');
  readonly group = signal('All');
  readonly page = signal(0);
  readonly offline = signal(false);
  readonly verifySource = signal('');
  readonly checkedOn = signal('');
  readonly expiresOn = signal('');
  readonly attested = signal(false);
  readonly roleId = signal('command');
  readonly loadedRole = signal<OperationRole | null>(null);
  readonly latestRole = signal<OperationRole | null>(null);
  readonly rule = signal<OperationRule>(emptyRule());
  readonly reason = signal('');
  readonly policyConflict = signal(false);
  readonly object = signal<OperationObject>({
    domain: 'incident',
    barangay: 'Matanglad',
    centre: 'CENTRE-EX-01',
    office: 'OFFICE-EX-OPS',
    event: 'EVENT-EX-01',
  });
  readonly testAction = signal('View');
  readonly models = viewChildren(NgModel);
  readonly groups = CONTACT_GROUPS;
  readonly domains = OPERATION_DOMAINS;
  readonly actions = OPERATION_ACTIONS;
  readonly objects = EXERCISE_OBJECTS;
  readonly boundaryKeys = ['barangays', 'centres', 'offices', 'events'] as const;
  readonly time = exactDateTime;
  readonly json = (v: unknown) => JSON.stringify(v, null, 2);
  readonly current = contactCurrent;
  readonly published = contactPublished;
  readonly availability = reportedAvailability;
  readonly canView = computed(() =>
    this.view === 'directory' || this.view === 'verify'
      ? directoryPermission(this.access.current())
      : operationalPermission(
          this.access.current(),
          this.view === 'roles' ? 'Roles' : this.view === 'matrix' ? 'Permissions' : 'Audit log',
        ),
  );
  readonly contacts = computed(() =>
    this.store
      .list(this.access.current())
      .filter(
        (c) =>
          (this.group() === 'All' || c.data.group === this.group()) &&
          (textHas(`${c.data.name} ${c.data.organization} ${c.data.barangay}`, this.search()) || nameHas(c.data.name, this.search())),
      ),
  );
  readonly visibleContacts = computed(() => this.contacts().slice(this.page() * 8, this.page() * 8 + 8));
  readonly roles = computed(() => this.store.readRoles(this.access.current()));
  readonly audit = computed(() =>
    this.store
      .readAudit(this.access.current())
      .filter((a) => textHas(`${a.action} ${a.entity} ${a.actor} ${a.reason}`, this.search()))
      .slice(this.page() * 12, this.page() * 12 + 12),
  );
  readonly publicRows = computed(() => (this.canView() ? this.store.publicProjection() : []));
  readonly evaluation = computed(() => {
    const role = this.loadedRole();
    return role
      ? evaluateOperation(role, this.object(), this.testAction())
      : { allowed: false, reason: 'Choose an authorized exercise role.' };
  });
  readonly title = computed(
    () =>
      ({
        directory: 'Emergency coordination directory',
        verify: 'Verify emergency contact',
        roles: 'Disaster roles & object boundaries',
        matrix: 'Operational permission matrix',
        audit: 'Operational access & action audit',
      })[this.view],
  );
  constructor() {
    effect(() => {
      this.actor();
      this.id();
      this.queryRole();
      untracked(() => {
        this.contact.set(null);
        this.draft.set(emptyCoordination());
        this.latest.set(null);
        this.loadedRole.set(null);
        this.latestRole.set(null);
        this.rule.set(emptyRule());
        this.conflict.set(false);
        this.policyConflict.set(false);
        this.errors.set([]);
        this.notice.set('');
        this.reason.set('');
        this.search.set('');
        this.page.set(0);
        this.clearVerification();
        if (!this.canView()) return;
        if (this.view === 'verify' && this.id() && this.id() !== 'new') this.open(this.id()!);
        if (this.view === 'roles' || this.view === 'matrix') this.selectRole(this.queryRole() || 'command');
      });
    });
  }
  directoryAction(action: string) {
    return directoryPermission(this.access.current(), action);
  }
  accessAction(item: 'Roles' | 'Permissions' | 'Audit log') {
    return operationalPermission(this.access.current(), item);
  }
  policyAction() {
    return (
      operationalPermission(this.access.current(), 'Permissions', 'Grant') &&
      operationalPermission(this.access.current(), 'Permissions', 'Revoke') &&
      (this.access.current().superAdmin || this.access.current().scope === 'lgu')
    );
  }
  private clearVerification() {
    for (const m of this.models()) if (String(m.name) === 'contact-attested') m.control.setValue(false);
    this.attested.set(false);
    this.verifySource.set('');
    this.checkedOn.set('');
    this.expiresOn.set('');
  }
  setVerification(key: 'source' | 'checked' | 'expiry', value: string) {
    if (key === 'source') this.verifySource.set(value);
    else if (key === 'checked') this.checkedOn.set(value);
    else this.expiresOn.set(value);
    for (const m of this.models()) if (String(m.name) === 'contact-attested') m.control.setValue(false);
    this.attested.set(false);
  }
  private result<T>(r: DirectoryResult<T>): r is { ok: true; value: T } {
    if (!r.ok) {
      this.errors.set(r.errors);
      if (r.code === 'conflict') this.conflict.set(true);
      return false;
    }
    this.errors.set([]);
    return true;
  }
  private available() {
    if (this.offline()) {
      this.errors.set([
        'Simulated unavailable adapter: no changes recorded. Useful input retained; turn off the simulation before retrying.',
      ]);
      return false;
    }
    return true;
  }
  open(id: string) {
    const r = this.store.get(this.access.current(), id);
    if (this.result(r)) {
      this.apply(r.value);
      this.notice.set('Saved exercise contact opened. Verification and public publication are separate actions.');
    }
  }
  private apply(c: CoordinationContact) {
    this.contact.set(c);
    this.draft.set(structuredClone(c.data));
    this.latest.set(null);
    this.conflict.set(false);
    this.clearVerification();
  }
  set<K extends keyof CoordinationData>(key: K, value: CoordinationData[K]) {
    this.draft.update((d) => ({ ...d, [key]: value }));
    this.clearVerification();
  }
  dirty() {
    return !!this.contact() && JSON.stringify(this.contact()!.data) !== JSON.stringify(this.draft());
  }
  save() {
    if (!this.available() || this.conflict()) return;
    const c = this.contact();
    if (this.id() !== 'new' && !c) {
      this.errors.set(['Contact unavailable. Return to the directory; no replacement contact was created.']);
      return;
    }
    const r = this.store.save(this.access.current(), c?.id ?? null, c?.version ?? 0, this.draft());
    if (this.result(r)) {
      this.apply(r.value);
      this.notice.set(
        'Exercise content saved. Major changes need verifying and publishing again. The real directory and the resident app were not changed.',
      );
    }
  }
  verify() {
    const c = this.contact();
    if (!c || !this.available() || this.conflict()) return;
    if (this.dirty()) {
      this.errors.set(['Save changed contact content first, then separately inspect and verify the exact saved revision.']);
      return;
    }
    const r = this.store.verify(this.access.current(), c.id, c.version, {
      source: this.verifySource(),
      checkedOn: this.checkedOn(),
      expiresOn: this.expiresOn(),
      attested: this.attested(),
    });
    if (this.result(r)) {
      this.apply(r.value);
      this.notice.set('Saved exercise revision verified with source, verifier and review dates. Public publication remains separate.');
      this.toasts.success('Exercise contact verified.');
    }
  }
  publish(value: boolean) {
    const c = this.contact();
    if (!c || !this.available() || this.conflict()) return;
    if (this.dirty()) {
      this.errors.set(['Save and verify changed contact content before publication.']);
      return;
    }
    const r = this.store.publish(this.access.current(), c.id, c.version, value);
    if (this.result(r)) {
      this.apply(r.value);
      this.notice.set(
        value ? 'Exercise public allowlist published; no mobile synchronization is implied.' : 'Exercise public projection withdrawn.',
      );
    }
  }
  compare() {
    const c = this.contact();
    if (!c) return;
    const r = this.store.get(this.access.current(), c.id);
    if (this.result(r)) this.latest.set(r.value);
  }
  adopt() {
    const c = this.latest();
    if (c) {
      this.apply(c);
      this.notice.set('Latest practice contact loaded; your draft was replaced and nothing was saved.');
    }
  }
  simulateContactChange() {
    const c = this.contact();
    if (!c || !this.available()) return;
    const fresh = this.store.get(this.access.current(), c.id);
    if (!fresh.ok) return;
    const r = this.store.save(this.access.current(), c.id, fresh.value.version, {
      ...fresh.value.data,
      source: fresh.value.data.source + ' · sample update by another reviewer ' + Date.now(),
    });
    if (r.ok)
      this.notice.set(
        'A labeled exercise second-client update advanced the store. Your current draft remains unchanged; Save/Verify now tests stale-version recovery.',
      );
    else this.errors.set(r.errors);
  }
  selectRole(id: string) {
    const role = this.roles().find((r) => r.id === id);
    this.roleId.set(id);
    this.loadedRole.set(role ? structuredClone(role) : null);
    this.latestRole.set(null);
    this.policyConflict.set(false);
    this.rule.set(structuredClone(role?.rules[0] ?? emptyRule()));
    this.reason.set('');
  }
  chooseDomain(domain: OperationRule['domain']) {
    this.rule.set(structuredClone(this.loadedRole()?.rules.find((r) => r.domain === domain) ?? { ...emptyRule(), domain }));
  }
  toggleAction(action: string) {
    this.rule.update((r) => ({ ...r, actions: toggleAction(r.actions, action) }));
  }
  toggleBoundary(key: (typeof this.boundaryKeys)[number], id: string, value: boolean) {
    this.rule.update((r) => ({
      ...r,
      boundary: { ...r.boundary, [key]: value ? [...new Set([...r.boundary[key], id])] : r.boundary[key].filter((old) => old !== id) },
    }));
  }
  setLgu(value: boolean) {
    this.rule.update((r) => ({ ...r, boundary: { ...r.boundary, lgu: value } }));
  }
  saveRule() {
    const role = this.loadedRole();
    if (!role || !this.available() || this.policyConflict()) return;
    const r = this.store.saveRule(this.access.current(), role.id, role.version, this.rule(), this.reason());
    if (!r.ok) {
      this.errors.set(r.errors);
      if (r.code === 'conflict') this.policyConflict.set(true);
      return;
    }
    this.loadedRole.set(r.value);
    this.rule.set(structuredClone(r.value.rules.find((x) => x.domain === this.rule().domain) ?? this.rule()));
    this.notice.set('Exercise policy saved. No real staff access was changed.');
    this.errors.set([]);
  }
  compareRole() {
    const role = this.roles().find((r) => r.id === this.roleId());
    if (role) this.latestRole.set(structuredClone(role));
  }
  adoptRole() {
    const role = this.latestRole();
    if (role) {
      this.loadedRole.set(role);
      this.rule.set(structuredClone(role.rules[0] ?? emptyRule()));
      this.policyConflict.set(false);
      this.latestRole.set(null);
      this.errors.set([]);
      this.notice.set('Latest practice role loaded; your unsaved policy was replaced and nothing was saved.');
    }
  }
  simulateRoleChange() {
    const role = this.loadedRole();
    if (!role || !this.available()) return;
    const fresh = this.roles().find((r) => r.id === role.id);
    if (!fresh) return;
    const old = fresh.rules[0] ?? emptyRule(),
      r = this.store.saveRule(
        this.access.current(),
        fresh.id,
        fresh.version,
        {
          ...old,
          actions: old.actions.includes('Export')
            ? old.actions.filter((a) => a !== 'Export')
            : [...new Set([...old.actions, 'View', 'Export'])],
        },
        'Sample change by another policy editor.',
      );
    this.notice.set(
      r.ok
        ? 'Exercise second-client policy update recorded; unsaved editor retained.'
        : 'Simulation unavailable under current policy permissions.',
    );
  }
  setObject<K extends keyof OperationObject>(key: K, value: OperationObject[K]) {
    this.object.update((o) => ({ ...o, [key]: value }));
  }
}
