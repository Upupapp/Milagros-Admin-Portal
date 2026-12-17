import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { StaffCreateApi, CreateStaffBody } from '../../core/staff-create-api';
import type { PermissionCatalog, PermissionUserDetail } from '../../core/admin-permissions-api';
import { plainKey } from '../../core/plain-words';
import { Toasts } from '../../core/toast';
import { InfoTip } from '../info-tip';
type Pending = { schema: 1; actor: string; body: CreateStaffBody; person_id: string | null };
const blank = () => ({ name: '', email: '', role_title: '' });
export function validStaffCreatePending(value: unknown, actor: string): value is Pending {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Pending>,
    b = p.body;
  return (
    p.schema === 1 &&
    p.actor === actor &&
    (p.person_id === null || (typeof p.person_id === 'string' && !!p.person_id)) &&
    !!b &&
    typeof b.name === 'string' &&
    !!b.name &&
    b.name.length <= 120 &&
    typeof b.email === 'string' &&
    !!b.email &&
    b.email.length <= 320 &&
    typeof b.role_title === 'string' &&
    b.role_title.length <= 120 &&
    (b.scope === 'lgu' || (Array.isArray(b.scope) && b.scope.every((x) => typeof x === 'string'))) &&
    Object.keys(b).sort().join(',') === 'email,name,role_title,scope'
  );
}
@Component({
  selector: 'app-staff-create',
  imports: [DidNote, FormsModule, RouterLink, InfoTip],
  templateUrl: './staff-create.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    ':host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}input,select,textarea{max-width:100%;min-width:0}fieldset{min-width:0}p,dd,code{overflow-wrap:anywhere}.scope-list{max-height:18rem;overflow:auto}',
  ],
})
export class StaffCreatePage {
  readonly w = plainKey;
  readonly api = inject(StaffCreateApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private config = inject(API_CONFIG);
  readonly form = signal(blank());
  readonly scopeMode = signal('');
  readonly selected = signal<string[]>([]);
  readonly review = signal(false);
  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly pending = signal<Pending | null>(null);
  readonly account = signal<PermissionUserDetail | null>(null);
  readonly creationResponse = signal(false);
  readonly confirmedPersonId = signal('');
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly storageError = signal(false);
  readonly authorityLost = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id]));
  readonly canRead = computed(
    () =>
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'access', 'admin-users') &&
      can(this.access.current(), 'access', 'Admin users', 'View'),
  );
  readonly canGrant = computed(() => this.canRead() && can(this.access.current(), 'access', 'Permissions', 'Grant'));
  readonly canPermissions = computed(
    () => canOpenSub(this.access.current(), 'access', 'permissions') && can(this.access.current(), 'access', 'Permissions', 'View'),
  );
  readonly body = computed<CreateStaffBody>(() => ({
    ...this.form(),
    name: this.form().name.trim(),
    email: this.form().email.trim(),
    role_title: this.form().role_title.trim(),
    scope: this.scopeMode() === 'lgu' ? 'lgu' : this.scopeMode() === 'barangays' ? [...this.selected()] : [],
  }));
  readonly valid = computed(() => {
    const b = this.body();
    return (
      !!b.name &&
      b.name.length <= 120 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) &&
      b.email.length <= 320 &&
      b.role_title.length <= 120 &&
      ['none', 'lgu', 'barangays'].includes(this.scopeMode()) &&
      (this.scopeMode() !== 'barangays' || this.selected().length > 0) &&
      this.selected().every((id) => this.catalog()?.barangays.some((b) => b.id === id))
    );
  });
  readonly canSubmit = computed(
    () =>
      this.canGrant() &&
      !!this.catalog()?.capabilities.grant &&
      !this.authorityLost() &&
      !this.busy() &&
      !this.writing() &&
      !this.pending() &&
      !this.storageError() &&
      this.review() &&
      this.valid(),
  );
  private epoch = 0;
  private controller: AbortController | null = null;
  constructor() {
    effect(() => {
      this.actor();
      this.canRead();
      this.canGrant();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  private key() {
    return (
      'milagros.staff-create.pending.v1:' +
      encodeURIComponent(this.config.baseUrl ?? 'unconfigured') +
      ':' +
      encodeURIComponent(this.actor())
    );
  }
  private reset() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.form.set(blank());
    this.scopeMode.set('');
    this.selected.set([]);
    this.review.set(false);
    this.catalog.set(null);
    this.pending.set(null);
    this.account.set(null);
    this.creationResponse.set(false);
    this.confirmedPersonId.set('');
    this.error.set('');
    this.notice.set('');
    this.storageError.set(false);
    this.authorityLost.set(false);
    this.busy.set(false);
    this.writing.set(false);
    if (!this.canRead()) return;
    try {
      const raw = sessionStorage.getItem(this.key());
      if (raw) {
        const p: unknown = JSON.parse(raw);
        if (!validStaffCreatePending(p, this.actor())) throw Error('Invalid earlier status');
        this.pending.set(p);
        this.notice.set('The details you sent earlier are kept. The account will not be created twice.');
      }
    } catch {
      this.storageError.set(true);
      this.error.set('Earlier submission status cannot be read safely. Account creation is blocked.');
    }
    if (this.canGrant()) void this.loadCatalog();
  }
  async loadCatalog() {
    if (this.busy() || this.writing() || !this.canGrant()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.catalog(this.controller?.signal);
      if (epoch === this.epoch) this.catalog.set(c);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private handle(e: unknown) {
    this.error.set(
      e instanceof ApiError && e.status === 501
        ? 'The configured sign-in provider does not support staff-account creation. This screen has not sent an email invitation.'
        : describeError(e),
    );
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.authorityLost.set(true);
      this.account.set(null);
      this.form.set(blank());
      this.review.set(false);
      this.catalog.set(null);
    }
  }
  set(key: 'name' | 'email' | 'role_title', value: string) {
    if (this.pending() || this.writing()) return;
    this.form.update((f) => ({ ...f, [key]: value }));
    this.review.set(false);
    this.error.set('');
  }
  setScope(value: string) {
    if (this.pending() || this.writing()) return;
    this.scopeMode.set(value);
    this.selected.set([]);
    this.review.set(false);
  }
  toggle(id: string, checked: boolean) {
    if (this.pending() || this.writing()) return;
    this.selected.update((ids) => (checked ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
    this.review.set(false);
  }
  scopeText(scope: CreateStaffBody['scope']) {
    return scope === 'lgu'
      ? 'Whole LGU'
      : scope.length
        ? scope.map((id) => this.catalog()?.barangays.find((b) => b.id === id)?.name ?? id).join(', ')
        : 'No barangays assigned';
  }
  accessGroupCount(user: PermissionUserDetail) {
    return Object.keys(user.person.tabs).length;
  }
  prepareReview() {
    if (this.valid() && this.canGrant() && !this.pending()) this.review.set(true);
  }
  private retained(p: Pending) {
    try {
      const raw = sessionStorage.getItem(this.key());
      if (!raw || JSON.stringify(JSON.parse(raw)) !== JSON.stringify(p)) throw Error('Earlier status changed');
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('Submission status changed or cannot be read. No further create request will be sent.');
      return false;
    }
  }
  private store(p: Pending, prior?: Pending) {
    try {
      if (prior) {
        if (!this.retained(prior)) return false;
      } else if (sessionStorage.getItem(this.key()) !== null) throw Error('Earlier unresolved submission exists');
      sessionStorage.setItem(this.key(), JSON.stringify(p));
      this.pending.set(p);
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('This browser cannot keep track of the request, so the account was not created.');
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
      this.error.set('Cannot clear submitted status safely. Another create is blocked.');
      return false;
    }
  }
  async submit() {
    if (!this.canSubmit()) return;
    const p: Pending = { schema: 1, actor: this.actor(), body: structuredClone(this.body()), person_id: null };
    if (!this.store(p)) return;
    const epoch = this.epoch;
    this.confirmedPersonId.set('');
    this.creationResponse.set(false);
    this.account.set(null);
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const created = await this.api.create(p.body);
      if (epoch !== this.epoch || !this.retained(p)) return;
      if (
        !created.person_id ||
        !created.id ||
        created.super_admin ||
        !created.person ||
        Object.keys(created.person.tabs).length ||
        created.email?.trim().toLowerCase() !== p.body.email.toLowerCase() ||
        created.name.trim() !== p.body.name
      )
        throw new ApiError(0, 'STAFF_CREATE_UNVERIFIED', 'Creation response could not be verified');
      const confirmed = { ...p, person_id: created.person_id };
      this.creationResponse.set(true);
      this.confirmedPersonId.set(created.person_id);
      if (!this.store(confirmed, p)) {
        this.notice.set('The account was created, but this page could not note it. Do not create it again.');
        return;
      }
      this.notice.set('The account was created without permissions. Loading its current record.');
      this.toasts.success('Staff account created.');
      try {
        const current = await this.api.current(created.person_id, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if (current.id !== created.id || current.person_id !== created.person_id)
          throw new ApiError(409, 'TARGET_MISMATCH', 'Current staff identity differs');
        this.account.set(current);
      } catch (e) {
        if (epoch === this.epoch) this.handle(e);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        const known =
          e instanceof ApiError &&
          ([400, 401, 403, 501].includes(e.status) || (e.status === 409 && ['NAME_TAKEN', 'DUPLICATE'].includes(e.code)));
        if (known) this.clear(p);
        this.handle(e);
        if (!known)
          this.notice.set(
            'Creation outcome unresolved. Do not submit again. Current lookup can establish existence only, not which request created the account.',
          );
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async readCurrent() {
    const p = this.pending();
    if (!p || !this.canRead() || this.authorityLost() || this.busy() || this.writing() || !this.retained(p)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.account.set(null);
    try {
      const personId = this.confirmedPersonId() || p.person_id;
      if (personId) {
        const current = await this.api.current(personId, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if (
          current.person_id !== personId ||
          current.email?.trim().toLowerCase() !== p.body.email.toLowerCase() ||
          current.name.trim().toLowerCase() !== p.body.name.toLowerCase()
        )
          throw new ApiError(409, 'TARGET_MISMATCH', 'Current staff identity differs');
        this.account.set(current);
      } else {
        const result = await this.api.lookup(p.body, this.controller?.signal);
        if (epoch !== this.epoch) return;
        this.account.set(result.account);
        this.notice.set(
          result.account
            ? 'A matching current account exists. This does not prove that the earlier request created it.'
            : result.complete
              ? 'No matching staff profile appeared in the checked roster. The create outcome remains unresolved; it will not be repeated.'
              : 'Lookup reached its page limit. Outcome remains unresolved; no create request is repeated.',
        );
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  finish() {
    const p = this.pending();
    if (!p || !this.account() || this.busy() || this.writing() || !this.clear(p)) return;
    this.form.set(blank());
    this.scopeMode.set('');
    this.selected.set([]);
    this.review.set(false);
    this.creationResponse.set(false);
    this.confirmedPersonId.set('');
    this.notice.set('Current account review completed. No creation request was repeated.');
  }
}
