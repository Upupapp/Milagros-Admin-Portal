import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { displayLabel } from '../../core/display-text';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ACCESS_CHANGE_SHOWS, AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { opensFromPerson } from '../../core/guards';
import { ApiError, describeError } from '../../core/api-client';
import {
  AdminPermissionsApi,
  PermissionCatalog,
  PermissionCatalogTab,
  PermissionUser,
  PermissionUserDetail,
  SavePermissionGrants,
} from '../../core/admin-permissions-api';
import {
  GrantDraft,
  permissionDiff,
  catalogueUnknowns,
  withoutUnknowns,
  changePermissionAction,
  changePermissionSub,
  changePermissionTab,
} from '../../core/permission-draft';
import { plainKey } from '../../core/plain-words';
import { sidebarPlace } from '../../core/resident-groups';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { GrantEditor, accessLines, withoutRepeats } from './grant-editor';

type Pending = { schema: 1; actor: string; target_id: string; person_id: string; body: SavePermissionGrants };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
function validPermissionPending(v: unknown, actor: string): v is Pending {
  if (
    !object(v) ||
    v['schema'] !== 1 ||
    v['actor'] !== actor ||
    typeof v['target_id'] !== 'string' ||
    !v['target_id'] ||
    typeof v['person_id'] !== 'string' ||
    !v['person_id'] ||
    !object(v['body'])
  )
    return false;
  const b = v['body'];
  if (
    !Number.isSafeInteger(b['expected_version']) ||
    Number(b['expected_version']) < 1 ||
    !(b['scope'] === 'lgu' || strings(b['scope'])) ||
    !object(b['tabs'])
  )
    return false;
  return Object.values(b['tabs']).every(
    (g) => object(g) && strings(g['subs']) && object(g['items']) && Object.values(g['items']).every(strings),
  );
}
const empty = (): GrantDraft => ({ scope: [], tabs: {} });

@Component({
  selector: 'app-live-permissions',
  imports: [DidNote, FormsModule, RouterLink, PageFrame, GrantEditor],
  templateUrl: './permissions.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.wrap{display:flex;flex-wrap:wrap;gap:var(--s-2)}.choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:var(--s-2)}fieldset{min-width:0}input,select{max-width:100%;min-width:0}.scroll-x{overflow-x:auto}th,td{white-space:nowrap;vertical-align:top}table{min-width:720px;width:100%}.row-name{min-width:150px}.row-name,thead th:first-child{position:sticky;left:0;background:#fff;z-index:1}#permission-functions{scroll-margin-top:calc(var(--ctl-xl) + var(--s-8))}code,li{overflow-wrap:anywhere}small{display:block}.change-list{max-height:20rem;overflow:auto}.change-list h3{margin:var(--s-2) 0 var(--s-1);font-size:var(--fs-sm);font-weight:500;color:var(--muted)}.change-list ul{margin:0;padding-left:var(--s-5)}.hint{margin:0;font-size:var(--fs-sm);color:var(--muted)}.hint a{color:var(--brand-700);font-weight:500}`,
  ],
})
export class LivePermissionsPage {
  /** Access control, for the shared banner and its tab row (owner, 17 Dec 2026). */
  protected readonly accessTab = tabByKey('access')!;
  readonly w = plainKey;
  /** A tab, sub function, item or action as shown; grants keep the catalog's key. */
  readonly label = displayLabel;
  readonly when = dateTime;
  /** When the person sees a saved change (B26). */
  protected readonly changeShows = ACCESS_CHANGE_SHOWS;
  readonly api = inject(AdminPermissionsApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly users = signal<PermissionUser[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly target = signal<PermissionUserDetail | null>(null);
  /** One person page (owner, 18 Dec 2026): opened from a person in Admin users, that person is never chosen again here. */
  readonly fromPerson = opensFromPerson(this.access, this.route.snapshot.queryParamMap?.get('person'));
  /** The way back to the person in Admin users, above the page. */
  private readonly router = inject(Router);
  readonly personBack = computed(() => {
    const t = this.target();
    return this.fromPerson && t ? { label: t.name, link: '/access/admin-users', query: { person: t.person_id } } : null;
  });
  readonly draft = signal<GrantDraft>(empty());
  readonly latest = signal<PermissionUserDetail | null>(null);
  readonly selectedTab = signal('');
  readonly pending = signal<Pending | null>(null);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly conflict = signal(false);
  readonly requiresReadback = signal(false);
  readonly storageError = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly savedVersion = signal<number | null>(null);
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  readonly canView = computed(
    () => canOpenSub(this.access.current(), 'access', 'permissions') && can(this.access.current(), 'access', 'Permissions', 'View'),
  );
  readonly canDiscover = computed(
    () => canOpenSub(this.access.current(), 'access', 'admin-users') && can(this.access.current(), 'access', 'Admin users', 'View'),
  );
  readonly editable = computed(() =>
    this.users().filter((u) => !u.super_admin && u.person_id !== this.access.signedIn()?.id && u.person_id !== this.access.current().id),
  );
  readonly tab = computed(() => this.catalog()?.tabs.find((t) => t.key === this.selectedTab()) ?? null);
  readonly changes = computed(() => {
    const t = this.target();
    return t ? permissionDiff({ scope: t.scope, tabs: t.person.tabs }, this.draft()) : { added: [], removed: [] };
  });
  readonly dirty = computed(() => !!(this.changes().added.length || this.changes().removed.length));
  /** The review's lines in words, each once (a removed program's actions read as one line). */
  readonly addedLines = computed(() => accessLines(this.changes().added, this.catalog(), (a) => this.knownAtom(a)));
  readonly removedLines = computed(() => accessLines(this.changes().removed, this.catalog(), (a) => this.knownAtom(a)));
  protected lines(atoms: readonly string[]) {
    return accessLines(atoms, this.catalog(), (a) => this.knownAtom(a));
  }
  readonly comparison = computed(() => {
    const current = this.latest();
    return current ? permissionDiff({ scope: current.scope, tabs: current.person.tabs }, this.draft()) : { added: [], removed: [] };
  });
  readonly unknowns = computed(() => (this.catalog() ? catalogueUnknowns(this.draft(), this.catalog()!) : []));
  /**
   * Owner, 18 Dec 2026: access to something the portal no longer lists (a program removed or renamed) is taken off by
   * itself, not left for staff to decide; it is named once and listed under "to take away", and goes when they save.
   */
  readonly gone = signal<string[]>([]);
  /** For the shared editor: whether a box may be ticked (false) or unticked (true) now. */
  readonly toggleCheck = (on: boolean) => this.canToggle(on);
  readonly locked = computed(
    () => this.busy() || this.writing() || !!this.pending() || this.conflict() || this.requiresReadback() || this.access.viewingAs(),
  );
  readonly saveAllowed = computed(() => {
    const c = this.catalog(),
      d = this.changes();
    return (
      !!this.target() &&
      !!c &&
      this.canView() &&
      this.canDiscover() &&
      !this.locked() &&
      !this.storageError() &&
      !this.unknowns().length &&
      this.dirty() &&
      (!d.added.length || (c.capabilities.grant && can(this.access.current(), 'access', 'Permissions', 'Grant'))) &&
      (!d.removed.length || (c.capabilities.revoke && can(this.access.current(), 'access', 'Permissions', 'Revoke')))
    );
  });
  private epoch = 0;
  private controller: AbortController | null = null;
  constructor() {
    effect(() => {
      this.actor();
      this.canView();
      this.canDiscover();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  private key() {
    return (
      'milagros.permissions.pending.v1:' +
      encodeURIComponent(this.config.baseUrl ?? 'unconfigured') +
      ':' +
      encodeURIComponent(this.actor())
    );
  }
  private reset() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.catalog.set(null);
    this.users.set([]);
    this.cursor.set(null);
    this.target.set(null);
    this.draft.set(empty());
    this.latest.set(null);
    this.pending.set(null);
    this.error.set('');
    this.notice.set('');
    this.conflict.set(false);
    this.requiresReadback.set(false);
    this.storageError.set(false);
    this.busy.set(false);
    this.writing.set(false);
    this.savedVersion.set(null);
    if (!this.canView()) return;
    try {
      const raw = sessionStorage.getItem(this.key());
      if (raw) {
        const p: unknown = JSON.parse(raw);
        if (!validPermissionPending(p, this.actor())) throw Error('Invalid recovery data');
        this.pending.set(p);
        this.notice.set('An earlier save was not confirmed. Reload the current access to check it. The save will not be repeated.');
      }
    } catch {
      this.storageError.set(true);
      this.error.set('The last save could not be checked. Saving is turned off until you reload and check the current access.');
    }
    void this.load();
  }
  private handle(e: unknown) {
    this.error.set(describeError(e));
    this.notice.set('');
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.catalog.set(null);
      this.users.set([]);
      this.target.set(null);
      this.latest.set(null);
      this.draft.set(empty());
    }
  }
  private apply(user: PermissionUserDetail) {
    if (user.super_admin || user.person_id === this.access.signedIn()?.id || user.person_id === this.access.current().id)
      throw new ApiError(403, 'SELF_EDIT', 'Your own account and the Super Admin are protected');
    this.target.set(structuredClone(user));
    this.draft.set({ scope: structuredClone(user.scope), tabs: structuredClone(user.person.tabs) });
    const c = this.catalog(),
      stale = c ? catalogueUnknowns(this.draft(), c) : [];
    this.gone.set(withoutRepeats(stale.map((a) => this.unknownText(a))));
    if (c && stale.length) this.draft.set(withoutUnknowns(this.draft(), c));
    this.latest.set(null);
    this.conflict.set(false);
    this.requiresReadback.set(false);
    if (!this.catalog()?.tabs.some((t) => t.key === this.selectedTab()))
      this.selectedTab.set(this.catalog()?.tabs.find((t) => !!user.person.tabs[t.key])?.key ?? this.catalog()?.tabs[0]?.key ?? '');
  }
  async load() {
    if (this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.catalog(this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.catalog.set(c);
      if (!this.canDiscover()) return;
      const page = await this.api.users(undefined, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.users.set(page.items);
      this.cursor.set(page.next_cursor);
      const p = this.pending(),
        id = p?.target_id ?? this.route.snapshot.queryParamMap?.get('person');
      if (id) {
        const user = await this.api.user(id, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if ((p && (user.id !== p.target_id || user.person_id !== p.person_id)) || (!p && user.id !== id && user.person_id !== id))
          throw new ApiError(409, 'TARGET_MISMATCH', 'Returned account does not match the selected staff member');
        this.apply(user);
        if (p) {
          if (user.id !== p.target_id || user.person_id !== p.person_id)
            throw new ApiError(409, 'RECOVERY_MISMATCH', 'The unsaved draft belongs to a different staff account');
          this.draft.set({ scope: structuredClone(p.body.scope), tabs: structuredClone(p.body.tabs) });
          this.latest.set(user);
        }
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async refreshCatalogue() {
    if (!this.target()) return this.load();
    if (this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.catalog.set(null);
    try {
      const catalog = await this.api.catalog(this.controller?.signal);
      if (epoch === this.epoch) {
        this.catalog.set(catalog);
        this.error.set('');
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async moreUsers() {
    if (this.busy() || this.writing() || !this.cursor()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const page = await this.api.users(this.cursor()!, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.users.set([...new Map([...this.users(), ...page.items].map((u) => [u.id, u])).values()]);
      this.cursor.set(page.next_cursor);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async select(id: string) {
    if (this.locked() || this.dirty()) return;
    this.notice.set('');
    this.error.set('');
    this.savedVersion.set(null);
    this.target.set(null);
    this.draft.set(empty());
    if (!id) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const user = await this.api.user(id, this.controller?.signal);
      if (epoch === this.epoch) {
        if (user.id !== id && user.person_id !== id)
          throw new ApiError(409, 'TARGET_MISMATCH', 'Returned account does not match the selected staff member');
        this.apply(user);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private edit(update: (d: GrantDraft) => GrantDraft) {
    if (this.locked() || !this.target()) return;
    this.notice.set('');
    this.savedVersion.set(null);
    this.draft.update(update);
  }
  canToggle(on: boolean) {
    return (
      !this.locked() &&
      !!this.catalog()?.capabilities[on ? 'revoke' : 'grant'] &&
      can(this.access.current(), 'access', 'Permissions', on ? 'Revoke' : 'Grant')
    );
  }
  tabCount(user: PermissionUserDetail) {
    return Object.keys(user.person.tabs).length;
  }
  reviewTab(key: string) {
    if (!this.catalog()?.tabs.some((t) => t.key === key)) return;
    this.selectedTab.set(key);
    afterNextRender(
      () => {
        const section = this.host.nativeElement.querySelector<HTMLElement>('#permission-functions');
        section?.focus({ preventScroll: true });
        section?.scrollIntoView({ behavior: 'auto', block: 'start' });
      },
      { injector: this.injector },
    );
  }
  toggleTab(tab: PermissionCatalogTab) {
    if (this.canToggle(!!this.draft().tabs[tab.key])) this.edit((d) => changePermissionTab(d, tab));
    this.selectedTab.set(tab.key);
  }
  toggleSub(tab: PermissionCatalogTab, slug: string) {
    if (this.canToggle(this.draft().tabs[tab.key]?.subs.includes(slug) ?? false)) this.edit((d) => changePermissionSub(d, tab, slug));
  }
  toggleAction(tab: PermissionCatalogTab, item: string, action: string) {
    if (this.canToggle(this.hasAction(tab.key, item, action))) this.edit((d) => changePermissionAction(d, tab, item, action));
  }
  hasAction(tab: string, item: string, action: string) {
    return this.draft().tabs[tab]?.items[item]?.includes(action) ?? false;
  }
  /** Where a sub function sits in the sidebar when that differs from its name (Residents, owner 23 Nov 2026); grants still name the sub function. */
  place(tab: string, slug: string) {
    return sidebarPlace(tab, slug);
  }
  groups(tab: PermissionCatalogTab) {
    return tab.item_groups.length ? tab.item_groups : [{ group: 'Functions', items: tab.subs.map((s) => s.label) }];
  }
  scopeLGU(whole: boolean) {
    if (this.canToggle(this.draft().scope === 'lgu')) this.edit((d) => ({ ...structuredClone(d), scope: whole ? 'lgu' : [] }));
  }
  scopeHas(id: string, name: string) {
    const scope = this.draft().scope;
    return scope !== 'lgu' && (scope.includes(id) || scope.includes(name));
  }
  toggleBarangay(id: string, name: string) {
    if (this.canToggle(this.scopeHas(id, name)))
      this.edit((d) => {
        const next = structuredClone(d);
        if (next.scope === 'lgu') return next;
        next.scope = this.scopeHas(id, name) ? next.scope.filter((s) => s !== id && s !== name) : [...next.scope, name];
        return next;
      });
  }
  describe(atom: string) {
    const known = this.knownAtom(atom);
    if (!known) return this.goneText(atom) + ' (no longer in the portal)';
    const parts = atom.split(':'),
      kind = parts.shift(),
      key = parts.shift() ?? '',
      tab = this.catalog()?.tabs.find((t) => t.key === key);
    if (kind === 'scope') return key === 'lgu' ? 'Scope: whole LGU' : 'Scope: ' + key;
    const tabLabel = displayLabel(tab?.label ?? key);
    if (kind === 'tab') return tabLabel;
    if (kind === 'sub') return tabLabel + ' · ' + displayLabel(tab?.subs.find((s) => s.slug === parts.join(':'))?.label ?? parts.join(':'));
    const action = parts.pop();
    return tabLabel + ' · ' + displayLabel(parts.join(':')) + ' · ' + displayLabel(action ?? '');
  }
  /** Whether an access line names a section, page and action the portal still lists. */
  protected knownAtom(atom: string) {
    const [kind, key = '', ...rest] = atom.split(':'),
      tab = this.catalog()?.tabs.find((t) => t.key === key);
    if (kind === 'scope') return true;
    if (!tab) return false;
    if (kind === 'tab') return true;
    if (kind === 'sub') return tab.subs.some((s) => s.slug === rest.join(':'));
    const items = tab.item_groups.length ? tab.item_groups.flatMap((g) => g.items) : tab.subs.map((s) => s.label);
    rest.pop();
    return items.includes(rest.join(':'));
  }
  private goneText(atom: string) {
    const [kind, key = '', ...rest] = atom.split(':'),
      tabLabel = displayLabel(this.catalog()?.tabs.find((t) => t.key === key)?.label ?? key);
    if (kind === 'tab') return tabLabel;
    if (kind === 'act') rest.pop();
    return tabLabel + ' › ' + displayLabel(rest.join(':'));
  }
  /** Saved access the list no longer has, in words: "Tulong › SYNTHETIC Relief Rehearsal 20261103 R2", never its key. */
  unknownText(atom: string) {
    const [kind, key = '', ...rest] = atom.split(':'),
      tab = this.catalog()?.tabs.find((t) => t.key === key),
      tabLabel = displayLabel(tab?.label ?? key);
    if (kind === 'scope') return 'Barangay ' + [key, ...rest].join(':');
    if (kind === 'tab') return tabLabel + ' (a whole tab)';
    if (kind === 'sub' || kind === 'item') return tabLabel + ' › ' + displayLabel(rest.join(':'));
    if (kind === 'action') {
      const action = rest.pop() ?? '';
      return tabLabel + ' › ' + displayLabel(rest.join(':')) + ' › ' + displayLabel(action);
    }
    return atom;
  }
  /** Staff chose to remove what the list no longer has; it shows under "Take access away" and is saved only with Save. */
  dropUnknowns() {
    const c = this.catalog();
    if (!c || !this.unknowns().length) return;
    this.edit((d) => withoutUnknowns(d, c));
    this.notice.set('Removed from the draft. Review step 4, then save.');
  }
  discard() {
    const user = this.target();
    if (!user || this.locked()) return;
    this.apply(user);
    this.error.set('');
    this.notice.set('Unsaved changes discarded. The saved access is shown.');
  }
  private retained(p: Pending) {
    try {
      if (!validPermissionPending(p, this.actor()) || sessionStorage.getItem(this.key()) !== JSON.stringify(p))
        throw Error('Changed save status');
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('The last save could not be checked. Do not save again; reload and check the current access.');
      return false;
    }
  }
  private clearPending(p: Pending) {
    if (!this.retained(p)) return false;
    try {
      sessionStorage.removeItem(this.key());
      this.pending.set(null);
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('Cannot clear the previous save status safely. Another save is disabled.');
      return false;
    }
  }
  async save() {
    const t = this.target();
    if (!t || !this.saveAllowed()) return;
    this.error.set('');
    this.notice.set('');
    const p: Pending = {
      schema: 1,
      actor: this.actor(),
      target_id: t.id,
      person_id: t.person_id,
      body: { scope: structuredClone(this.draft().scope), tabs: structuredClone(this.draft().tabs), expected_version: t.version },
    };
    try {
      if (sessionStorage.getItem(this.key()) !== null) throw Error('Earlier status exists');
      sessionStorage.setItem(this.key(), JSON.stringify(p));
    } catch {
      this.storageError.set(true);
      this.error.set('Cannot retain this save status safely. No save was sent.');
      return;
    }
    this.pending.set(p);
    const epoch = this.epoch;
    this.writing.set(true);
    try {
      const saved = await this.api.save(t.id, p.body);
      if (epoch !== this.epoch) return;
      if (!this.retained(p)) return;
      if (saved.id !== p.target_id || saved.person_id !== p.person_id || saved.version < p.body.expected_version)
        throw new ApiError(0, 'UNRESOLVED_SAVE', 'Returned access does not match the selected account/revision');
      if (!this.clearPending(p)) return;
      this.apply(saved);
      this.savedVersion.set(saved.version);
      this.requiresReadback.set(true);
      this.notice.set('Saved. Checking their access…');
      if (!this.personBack()) this.toasts.success('Access saved.');
      try {
        const current = await this.api.user(t.id, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if (current.id !== t.id || current.person_id !== t.person_id)
          throw new ApiError(409, 'TARGET_MISMATCH', 'Current access belongs to another account');
        this.apply(current);
        // The portal reads a person's access again every 5 minutes and when its tab comes back into view (ACCESS_MODEL A2).
        this.notice.set(
          saved.version === p.body.expected_version
            ? 'Nothing changed: they already had this access.'
            : `Access saved and checked. They see the change ${ACCESS_CHANGE_SHOWS}.`,
        );
        // Opened from their page in Admin users: back there, as an edit form does after Save (owner, 18 Dec 2026),
        // where "Different from the role" shows what changed.
        const back = this.personBack();
        if (back && saved.version !== p.body.expected_version) {
          this.toasts.success(`Saved. ${current.name} sees the change ${ACCESS_CHANGE_SHOWS}.`);
          void this.router.navigate([back.link], { queryParams: back.query });
        }
      } catch (e) {
        if (epoch === this.epoch) {
          this.error.set('Saved, but their access could not be read back. Choose them again before making another change.');
          this.requiresReadback.set(true);
          if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
        }
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [400, 409, 422].includes(e.status)) {
          this.clearPending(p);
          this.conflict.set(e.status === 409);
          this.error.set(describeError(e) + ' This save was not applied. Your edits are kept.');
        } else {
          this.handle(e);
          this.notice.set(
            'It is not clear whether the save went through. Reload the current access to check; the save will not be repeated.',
          );
        }
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async compare() {
    const p = this.pending(),
      id = p?.target_id ?? this.target()?.id;
    if (!id || this.busy() || this.writing() || (p && !this.retained(p))) return;
    this.notice.set('');
    this.error.set('');
    this.latest.set(null);
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const current = await this.api.user(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      if (
        (p && (current.id !== p.target_id || current.person_id !== p.person_id)) ||
        (!p && (current.id !== id || current.person_id !== this.target()?.person_id))
      )
        throw new ApiError(409, 'RECOVERY_MISMATCH', 'This account does not match the unsaved draft');
      this.latest.set(current);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  adopt() {
    const current = this.latest(),
      p = this.pending();
    if (!current || this.busy() || this.writing() || (p && !this.clearPending(p))) return;
    this.apply(current);
    this.error.set('');
    this.notice.set('Current access loaded. Your draft was discarded and nothing was saved again.');
  }
}
