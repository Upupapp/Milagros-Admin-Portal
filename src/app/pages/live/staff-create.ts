import { Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub, scopeChange } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { APPLY_ROLE_LABELS, StaffCreateApi, CreateStaffBody, StaffRoleOption, barangaysWithRole } from '../../core/staff-create-api';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { OfficeAccessApi } from '../../core/office-access-api';
import { CoordinationApi } from '../../core/coordination-api';
import { setUpFromRole } from '../../core/office-fill';
import { RoleGives } from './role-gives';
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
  imports: [DidNote, FormsModule, RouterLink, InfoTip, PageFrame, RoleGives],
  templateUrl: './staff-create.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    ':host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}input,select,textarea{max-width:100%;min-width:0}fieldset{min-width:0;border:0;padding:0;margin:0}p,dd,code{overflow-wrap:anywhere}.scope-list{display:flex;flex-wrap:wrap;gap:var(--s-2) var(--s-5);max-height:18rem;overflow:auto}.scope-list legend{margin-bottom:var(--s-2)}.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:var(--s-3)}.wrap{display:flex;flex-wrap:wrap;gap:var(--s-2)}.hint{margin:0;font-size:var(--fs-sm);color:var(--muted)}.wrap .why{align-self:center}',
  ],
})
export class StaffCreatePage {
  readonly w = plainKey;
  protected readonly accessTab = tabByKey('access')!;
  readonly api = inject(StaffCreateApi);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  /** Owner, 18 Dec 2026: a new account gets a role, and the role gives what it can do (common practice). */
  readonly roles = signal<StaffRoleOption[]>([]);
  readonly roleKey = signal('');
  readonly role = computed(() => this.roles().find((r) => r.key === this.roleKey()) ?? null);
  readonly roleProblem = signal('');
  readonly touched = signal(false);
  readonly roleGroups = computed(() => {
    const by = new Map<string, StaffRoleOption[]>();
    for (const r of this.roles()) {
      const o = (r.office ?? '').trim() || 'Other roles';
      by.set(o, [...(by.get(o) ?? []), r]);
    }
    return [...by]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([office, roles]) => ({ office, roles: roles.sort((a, b) => a.title.localeCompare(b.title)) }));
  });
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
  /**
   * Giving the new account its role (`POST /staff/users/:id/apply-role`) needs the Roles page and both Grant and Revoke on
   * Permissions (Milagros-Backend access/admin-routes.ts, access/admin.ts `applyRole`); without them it starts with no access.
   */
  readonly mayApplyRole = computed(
    () =>
      this.canGrant() &&
      canOpenSub(this.access.current(), 'access', 'roles') &&
      can(this.access.current(), 'access', 'Permissions', 'Revoke'),
  );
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
      (!this.roles().length || !!this.role()) &&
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
  /** The form is complete and the account can be sent (Create account). */
  readonly createReady = computed(
    () =>
      this.valid() &&
      this.canGrant() &&
      !!this.catalog()?.capabilities.grant &&
      !this.authorityLost() &&
      !this.busy() &&
      !this.writing() &&
      !this.pending() &&
      !this.storageError(),
  );
  /** What is still missing, in words: every part at once, and a mistyped email first (live test, 19 Dec 2026). */
  readonly missing = computed(() => {
    const b = this.body();
    const badEmail = !!b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email);
    const need = [
      !b.name && 'their name',
      !b.email && 'their email',
      this.roles().length && !this.role() && 'their role',
      !this.scopeMode() && 'their barangays',
      this.scopeMode() === 'barangays' && !this.selected().length && 'at least one barangay',
    ].filter((x): x is string => !!x);
    const list = need.length < 2 ? need.join('') : need.slice(0, -1).join(', ') + ' and ' + need.at(-1);
    return [
      badEmail && 'Check their email: it needs a name, @ and a domain, like name@milagros.gov.ph.',
      need.length && 'Still needed: ' + list + '.',
    ]
      .filter(Boolean)
      .join(' ');
  });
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
    void this.readPlaces();
  }
  /**
   * Office names from a list this person can read (no refused Coordination directory read in the background, live test
   * 19 Dec 2026) and barangay names; a list that can't be read leaves only its own places unnamed in the preview.
   */
  private async readPlaces() {
    const [offices, barangays] = await Promise.all([
      Promise.resolve()
        .then(() => this.injector.get(OfficeAccessApi).officeChoices(this.access.current()))
        .catch(() => []),
      Promise.resolve()
        .then(() => this.injector.get(CoordinationApi).barangays())
        .then((b) => b.items)
        .catch(() => []),
    ]);
    this.places.set(new Map([...offices, ...barangays].map((x) => [x.id, x.name] as const)));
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
      const [c, roles] = await Promise.all([
        this.api.catalog(this.controller?.signal),
        this.mayApplyRole()
          ? Promise.resolve()
              .then(() => this.api.roles(this.controller?.signal))
              .then((r) => r.items)
              .catch(() => [] as StaffRoleOption[])
          : ([] as StaffRoleOption[]),
      ]);
      if (epoch === this.epoch) {
        this.catalog.set(c);
        this.roles.set(roles);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private handle(e: unknown) {
    this.error.set(
      e instanceof ApiError && e.status === 501
        ? "This server can't make sign-in accounts, so no account was created and no email was sent."
        : describeError(e, { name: 'Name', email: 'Email', scope: 'Barangays', role_title: 'Role' }),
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
  /** Choosing a role fills the title and the barangays it expects (whole LGU, or choose barangays). */
  chooseRole(key: string) {
    if (this.pending() || this.writing()) return;
    this.roleKey.set(key);
    const r = this.role();
    this.form.update((f) => ({ ...f, role_title: r?.title ?? '' }));
    if (r) {
      this.scopeMode.set(r.scope === 'lgu' ? 'lgu' : 'barangays');
      this.selected.set([]);
    }
    this.review.set(false);
  }
  /** Office and barangay names, for saying which contacts a role gives. */
  private readonly places = signal<Map<string, string>>(new Map());
  /** Create account: one press, no separate review step. */
  async create() {
    this.touched.set(true);
    if (!this.createReady()) return;
    this.review.set(true);
    await this.submit();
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
      this.notice.set(
        this.role() ? 'Account created. Giving it its role…' : 'Account created. It has no access yet; give it a role on their page.',
      );
      if (!this.role()) this.toasts.success('Staff account created.');
      try {
        const current = await this.api.current(created.person_id, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if (current.id !== created.id || current.person_id !== created.person_id)
          throw new ApiError(409, 'TARGET_MISMATCH', 'Current staff identity differs');
        this.account.set(current);
        await this.giveRole(current, confirmed, epoch);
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
  /**
   * The new account gets its role (replacing its empty access), then its Sakuna offices and emergency contacts start
   * at the role's office. Then their page in Admin users opens, like other systems do after "Create user".
   */
  private async giveRole(created: PermissionUserDetail, p: Pending, epoch: number) {
    const r = this.role();
    if (!r) return;
    try {
      // A barangay role takes the barangays chosen here in the same write (backend 1f26626, 19 Dec 2026).
      const ids = barangaysWithRole(this.access.current(), r.scope, p.body.scope);
      let withRole = await this.api.applyRole(created.id, r.key, created.version, ids);
      if (epoch !== this.epoch) return;
      // Otherwise the role sets their barangays (the whole LGU for a whole-LGU role, those they had or none for a barangay
      // role; an older server drops the barangays sent), so the ones chosen here are sent on their own when they differ.
      const scopeWords = await this.keepChosenScope(withRole, p.body.scope).catch(
        (e: unknown) => `Their barangays couldn't be set as chosen (${describeError(e)}); set them on their page.`,
      );
      if (epoch !== this.epoch) return;
      if (typeof scopeWords !== 'string') withRole = scopeWords;
      const me = this.access.signedIn();
      const words = await setUpFromRole(
        { offices: this.injector.get(OfficeAccessApi), coord: this.injector.get(CoordinationApi) },
        { personId: created.person_id, tabs: withRole.person?.tabs ?? {}, scope: withRole.scope },
        r,
        !!me?.superAdmin && !this.access.viewingAs(),
      );
      if (typeof scopeWords === 'string' && scopeWords) this.toasts.info(scopeWords);
      if (!this.clear(p)) return;
      const done = `${created.name}'s account is ready with the role ${r.title}.`;
      this.toasts.success(done);
      // Its own step: the account has its role by now, so a page that doesn't open (weak line, new version) is not a failed save.
      const opened = await this.router.navigate(['/access/admin-users'], { queryParams: { person: created.person_id } }).catch(() => false);
      if (words) this.toasts.success(words);
      if (opened || epoch !== this.epoch) return;
      this.account.set(withRole);
      this.notice.set(
        `Account created with the role ${r.title}. The next page didn’t open: press Open ${created.name} in Admin users to go on.`,
      );
      // The form starts empty again, so the same account isn't sent a second time.
      this.form.set(blank());
      this.roleKey.set('');
      this.scopeMode.set('');
      this.selected.set([]);
      this.touched.set(false);
      this.review.set(false);
    } catch (e) {
      if (epoch === this.epoch)
        this.roleProblem.set(
          `The account was created, but the role ${r.title} couldn't be given (${describeError(e, APPLY_ROLE_LABELS)}). Give it on their page.`,
        );
    }
  }
  /**
   * After the role: the barangays chosen on the form, when the role set others (`PUT /staff/users/:id/grants`). The server
   * takes that only with Permissions, and Grant to add or Revoke to take away (access/admin.ts `setGrants`). Returns the
   * account as saved, or what to tell the person when nothing was sent ('' when the barangays already match).
   */
  private async keepChosenScope(withRole: PermissionUserDetail, chosen: CreateStaffBody['scope']): Promise<PermissionUserDetail | string> {
    const names = (ids: string[]) => ids.map((id) => this.catalog()?.barangays.find((b) => b.id === id)?.name ?? id);
    const want = chosen === 'lgu' ? 'lgu' : names(chosen);
    const have = withRole.scope;
    const sameScope = want === 'lgu' || have === 'lgu' ? want === have : want.length === have.length && want.every((x) => have.includes(x));
    if (sameScope) return '';
    const me = this.access.current();
    const change = scopeChange(have, want);
    const allowed =
      canOpenSub(me, 'access', 'permissions') &&
      (!change.adds || can(me, 'access', 'Permissions', 'Grant')) &&
      (!change.removes || can(me, 'access', 'Permissions', 'Revoke'));
    if (!allowed)
      return `The role set their barangays to ${have === 'lgu' ? 'the whole LGU' : have.length ? have.join(', ') : 'none'}, not the ones you chose.`;
    return this.api.setScope(withRole.id, want, withRole.person?.tabs ?? {}, withRole.version);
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
