import { Injectable, computed, inject, signal } from '@angular/core';
import { AccessService, can, canOpenSub, scopeChange, type Scope } from './access';
import type { PermissionUser, PermissionUserDetail } from './admin-permissions-api';
import { ApiError, describeError } from './api-client';
import { API_CONFIG } from './api-config';
import { CoordinationApi } from './coordination-api';
import { noAnswer } from './lost-answer';
import { DOMAINS, OfficeAccessApi, type DomainSpec, type Holding } from './office-access-api';
import { sectionsWithQueues, setUpFromRole } from './office-fill';
import { APPLY_ROLE_LABELS, StaffCreateApi, barangaysWithRole, sameEmail, sameName, type StaffRoleOption } from './staff-create-api';

export interface Place {
  id: string;
  name: string;
}
/** What was asked for: the four facts of a new staff account. */
export interface Wanted {
  name: string;
  email: string;
  /** Null when whoever makes the account can't give roles. */
  role: { key: string; title: string } | null;
  scope: 'lgu' | Place[];
}
/** One thing still to do for a new account, in words, and where it is done (for someone who may do it there). */
export interface StillToDo {
  what: 'role' | 'barangays' | 'offices' | 'contacts' | 'center' | 'warehouse';
  text: string;
  link?: { label: string; path: string; query: Record<string, string> };
  /** They have their role, but what comes with it was not finished. */
  half?: boolean;
}
/** An account made here, and what is still to do for it. */
export interface NewAccount extends Wanted {
  id: string;
  person_id: string;
  /** It has a role, so its person can work. */
  given: boolean;
  todo: StillToDo[];
}
/** How making an account ended. */
export type Outcome =
  | { kind: 'made'; account: NewAccount }
  /** A clear no: nothing was made. */
  | { kind: 'refused'; error: unknown }
  /** No answer came, and the account isn't there. */
  | { kind: 'missing'; everyone: PermissionUser[] }
  /** No answer came, and the email belongs to an account that was set up before. */
  | { kind: 'taken'; everyone: PermissionUser[] }
  /** No answer came, and it couldn't be looked up either. */
  | { kind: 'unknown' }
  /** Someone else is signed in by now, or nobody: nothing about this account goes on their screen. */
  | { kind: 'left' };

/** What was sent and is not finished. It stays in this tab, so a reload or a new sign-in goes on from there. */
interface Note extends Wanted {
  account: { id: string; person_id: string } | null;
}
const isPlace = (v: unknown): v is Place => typeof (v as Place | null)?.id === 'string' && typeof (v as Place).name === 'string';
function isNote(v: unknown): v is Note {
  const n = v as Partial<Note> | null;
  return (
    !!n &&
    typeof n.name === 'string' &&
    typeof n.email === 'string' &&
    (n.scope === 'lgu' || (Array.isArray(n.scope) && n.scope.every(isPlace))) &&
    (n.role === null || (typeof n.role?.key === 'string' && typeof n.role.title === 'string')) &&
    (n.account === null || (typeof n.account?.id === 'string' && typeof n.account.person_id === 'string'))
  );
}

/** Who began the work, and the name their note is kept under. */
interface At {
  who: string;
  key: string;
}
/** The four facts alone, whatever else came along with them. */
const facts = ({ name, email, role, scope }: Wanted): Wanted => ({ name, email, role, scope });
const ids = (scope: 'lgu' | Place[]): Scope => (scope === 'lgu' ? 'lgu' : scope.map((b) => b.id));
const names = (scope: 'lgu' | Place[]): Scope => (scope === 'lgu' ? 'lgu' : scope.map((b) => b.name));
const sameScope = (a: Scope, b: Scope) =>
  a === 'lgu' || b === 'lgu' ? a === b : a.length === b.length && a.every((x) => (b as string[]).includes(x));
const noAccess = (p: Pick<PermissionUser, 'role_key' | 'tab_count'>) => !p.role_key && !p.tab_count;
/** Sentences, a reason between brackets left whole. */
const sentences = (words: string) => (words.match(/(?:\([^()]*\)|[^.()])+\.?/g) ?? []).map((s) => s.trim()).filter(Boolean);
/** What `core/office-fill.ts` says when an office or the contacts were set. Anything else it says is still to do. */
const SET = /^(?:Their offices (?:in|on|for) .* are now the role's\.|They (?:now )?see .*)$/;

/** How everything about an account without its role begins; a reason may follow. */
const NONE = 'They have no role yet';
const NO_ROLE: StillToDo = { what: 'role', text: NONE + '.' };
const HALF: StillToDo = {
  what: 'role',
  text: 'They have their role. Their offices and emergency contacts may still be missing.',
  half: true,
};

const PERSON = '/access/admin-users';
const OFFICES = '/access/permissions/office-access';
const CONTACTS = '/access/permissions/operational';

/**
 * New staff accounts while they are made (26 Dec 2026). One account takes several steps: the account itself, its role, its
 * barangays, its offices and its emergency contacts. They run here and not on the page, so leaving the page leaves nothing
 * half made. An answer that never came is looked up; it is never sent again by itself and never called a failure. What is
 * still to do is kept for as long as the person is signed in in this tab, and looked up again when the page opens.
 */
@Injectable({ providedIn: 'root' })
export class NewStaff {
  private readonly api = inject(StaffCreateApi);
  private readonly access = inject(AccessService);
  private readonly offices = inject(OfficeAccessApi);
  private readonly coord = inject(CoordinationApi);
  private readonly config = inject(API_CONFIG);

  private readonly job = signal<{ owner: string; name: string; step: string } | null>(null);
  /** The account being made right now, and the step it is at: only for whoever began it. */
  readonly doing = computed(() => (this.job()?.owner === this.who() ? this.job() : null));
  private readonly all = signal<{ owner: string; list: NewAccount[] }>({ owner: '', list: [] });
  /** The accounts this person made, the newest first. */
  readonly made = computed(() => (this.all().owner === this.who() ? this.all().list : []));
  private running: Promise<void> | null = null;
  /** The last account that was not there after an answer that never came: it may still have arrived later. */
  private late: Wanted | null = null;

  /** Makes the account and everything that comes with its role. */
  make(w: Wanted, role: StaffRoleOption | null): Promise<Outcome> {
    return this.run(w.name, async () => {
      // The name of the note is taken now: when the session ends on the way, nobody is signed in to name it by.
      const at = { who: this.who(), key: this.key() };
      this.note(at.key, { ...facts(w), account: null });
      this.step('Making the account…');
      try {
        const made = await this.api.create({
          name: w.name,
          email: w.email,
          role_title: w.role?.title ?? '',
          scope: ids(w.scope),
        });
        if (made?.id && made.person_id) return await this.finish(at, w, role, made);
      } catch (e) {
        // 501 is a clear no as well: this server makes no sign-ins.
        if (!noAnswer(e) || (e instanceof ApiError && e.status === 501)) {
          const late = this.late;
          // The one that wasn't there a moment ago arrived after all: go on with it.
          if (e instanceof ApiError && e.status === 409 && late && sameEmail(late.email, w.email) && sameName(late.name, w.name))
            return this.find(at, w, role, true);
          this.drop(at.key, w.email);
          return { kind: 'refused', error: e };
        }
      }
      return this.find(at, w, role, true);
    });
  }

  /**
   * Whether the account of an answer that never came is there. `go`: the person asked for it just now, so it gets its role
   * at once; after a reload it only says that the role is still to be given.
   */
  look(w: Wanted, role: StaffRoleOption | null, go: boolean): Promise<Outcome> {
    return this.run(w.name, () => this.find({ who: this.who(), key: this.key() }, w, role, go));
  }

  /** "Give the role now". They are read first, so a role they got meanwhile is never replaced. Returns what to tell. */
  again(n: NewAccount, roles: readonly StaffRoleOption[]): Promise<string> {
    return this.run(n.name, async () => {
      const at = { who: this.who(), key: this.key() };
      this.step('Reading their account…');
      let p: PermissionUserDetail;
      try {
        p = await this.api.current(n.person_id);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) return describeError(e);
        this.done(n);
        return `${n.name}'s account was deleted.`;
      }
      if (this.who() !== at.who) return '';
      if (p.role_key !== n.role?.key && !noAccess(p)) {
        this.drop(at.key, n.email);
        this.put({ ...n, role: { key: p.role_key ?? '', title: p.role }, given: true, todo: [] });
        return `${n.name} has the role ${p.role} already, so nothing was changed.`;
      }
      const role = roles.find((r) => r.key === n.role?.key) ?? null;
      if (role && p.role_key === role.key) await this.setUp(at, { ...n, role: { key: role.key, title: p.role } }, role, p);
      else await this.finish(at, n, role, p);
      return '';
    });
  }

  /** Takes an account off the list: nothing more to do for it. */
  done(n: NewAccount) {
    this.drop(this.key(), n.email);
    this.all.update((a) => ({ ...a, list: a.list.filter((x) => x.person_id !== n.person_id) }));
  }

  /** The account whose answer never came, sent before a reload or a new sign-in. */
  unanswered(): Wanted | null {
    return this.notes(this.key()).find((n) => !n.account) ?? null;
  }

  /** Until what was begun on a page that was left has ended. */
  async idle() {
    while (this.running) await this.running;
  }

  /**
   * What is still to do, looked up again when the page opens: a center chosen meanwhile is no longer to do, and an account
   * with nothing left leaves the list. What can't be read stays as it was.
   */
  async refresh() {
    const owner = this.who();
    const before = this.made();
    for (const n of this.notes(this.key()))
      if (n.account && !before.some((x) => x.person_id === n.account!.person_id))
        this.put({ ...facts(n), ...n.account, given: false, todo: [NO_ROLE] });
    const read = new Map<string, Promise<Map<string, Holding> | null>>();
    const held = (d: DomainSpec) => {
      if (!read.has(d.key))
        read.set(
          d.key,
          this.offices.holdings(d).then(
            (r) => r.holdings,
            () => null,
          ),
        );
      return read.get(d.key)!;
    };
    await Promise.all(
      this.made().map(async (n) => {
        const todo = (await Promise.all(n.todo.map((t) => this.still(n, t, held)))).filter((t) => t !== null);
        // Changed meanwhile (the role was given from this list): what was read before that is old.
        if (this.who() !== owner || !this.made().includes(n)) return;
        if (!todo.length) this.done(n);
        else if (todo.length < n.todo.length || todo.some((t, i) => t !== n.todo[i])) this.put({ ...n, todo });
      }),
    );
  }
  /** The same thing when it is still to do, or in newer words; null once it is done. */
  private async still(
    n: NewAccount,
    t: StillToDo,
    held: (d: DomainSpec) => Promise<Map<string, Holding> | null>,
  ): Promise<StillToDo | null> {
    const has = async (key: string) => (await held(DOMAINS.find((d) => d.key === key)!))?.get(n.person_id);
    try {
      switch (t.what) {
        case 'center':
          return (await has('evacuation'))?.extra?.length ? null : t;
        case 'warehouse':
          return (await has('relief'))?.extra?.length ? null : t;
        case 'contacts':
          return (await this.coord.assignment(n.person_id)).scope ? null : t;
        case 'role': {
          const p = await this.api.current(n.person_id);
          if (n.role && p.role_key === n.role.key) return HALF;
          return !noAccess(p) ? null : t.text.startsWith(NONE) ? t : NO_ROLE;
        }
        case 'barangays':
          return sameScope((await this.api.current(n.person_id)).scope, names(n.scope)) ? null : t;
        case 'offices': {
          const open = sectionsWithQueues((await this.api.current(n.person_id)).person.tabs);
          return (await Promise.all(open.map((d) => has(d.key)))).some((h) => !h?.office_ids.length) ? t : null;
        }
      }
    } catch (e) {
      // Their account was deleted: nothing is left to do for it.
      return e instanceof ApiError && e.status === 404 ? null : t;
    }
  }

  private async find(at: At, w: Wanted, role: StaffRoleOption | null, go: boolean): Promise<Outcome> {
    if (this.who() !== at.who) return { kind: 'left' };
    this.step('Looking if the account was made…');
    const everyone = await this.api.everyone().catch(() => null);
    if (this.who() !== at.who) return { kind: 'left' };
    if (!everyone) return { kind: 'unknown' };
    const there = everyone.find((u) => sameEmail(u.email, w.email));
    // An account that has a role, or another name, was set up by someone: a role would replace what it has.
    if (there && sameName(there.name, w.name) && noAccess(there)) {
      if (go || !w.role) return this.finish(at, w, role, there);
      this.note(at.key, { ...facts(w), account: { id: there.id, person_id: there.person_id } });
      return this.put({ ...facts(w), id: there.id, person_id: there.person_id, given: false, todo: [NO_ROLE] });
    }
    this.late = there ? null : w;
    this.drop(at.key, w.email);
    return { kind: there ? 'taken' : 'missing', everyone };
  }

  /** The account is there: its role, and what comes with it. */
  private async finish(
    at: At,
    w: Wanted,
    role: StaffRoleOption | null,
    made: Pick<PermissionUser, 'id' | 'person_id' | 'version'>,
  ): Promise<Outcome> {
    this.late = null;
    if (w.role) this.note(at.key, { ...facts(w), account: { id: made.id, person_id: made.person_id } });
    else this.drop(at.key, w.email);
    if (this.who() !== at.who) return { kind: 'left' };
    const n: NewAccount = { ...facts(w), id: made.id, person_id: made.person_id, given: false, todo: [] };
    const noRole = (text: string, link?: StillToDo['link']) => this.put({ ...n, todo: [{ what: 'role', text, ...(link && { link }) }] });
    if (!w.role) return noRole('They have no role yet. Ask the Super Admin to give it.');
    if (!role) return noRole(`They have no role yet: the role ${w.role.title} was deleted.`, this.page(n, 'Choose another role'));
    this.step('Giving the role…');
    const given = await this.give(n, role, made.version);
    if (this.who() !== at.who) return { kind: 'left' };
    if (typeof given === 'string') return noRole(given);
    return this.setUp(at, { ...n, role: { key: role.key, title: given.role || role.title } }, role, given);
  }

  /** The role in one press. After an answer that never came they are read again, and the role is sent once more if it isn't there. */
  private async give(n: NewAccount, role: StaffRoleOption, version: number, more = true): Promise<PermissionUserDetail | string> {
    try {
      return await this.api.applyRole(n.id, role.key, version, barangaysWithRole(this.access.current(), role.scope, ids(n.scope)));
    } catch (e) {
      if (!noAnswer(e)) return `They have no role yet. It couldn't be given: ${describeError(e, APPLY_ROLE_LABELS)}`;
    }
    const now = await this.api.current(n.person_id).catch(() => null);
    if (!now) return "We don't know yet if they got the role: no answer came back.";
    if (now.role_key === role.key) return now;
    if (more && noAccess(now)) return this.give(n, role, now.version, false);
    return 'They have no role yet: no answer came back.';
  }

  /** What a role brings with it: the barangays chosen, their offices, their emergency contacts, and what only a person can choose. */
  private async setUp(at: At, account: NewAccount, role: StaffRoleOption, given: PermissionUserDetail): Promise<Outcome> {
    const todo: StillToDo[] = [];
    this.step('Setting their barangays…');
    const p = await this.barangays(account, given, todo);
    if (this.who() !== at.who) return { kind: 'left' };
    this.step('Setting their offices…');
    const superAdmin = !!this.access.signedIn()?.superAdmin && !this.access.viewingAs();
    const who = { personId: account.person_id, tabs: p.person?.tabs ?? {}, scope: p.scope };
    const words = await setUpFromRole({ offices: this.offices, coord: this.coord }, who, role, superAdmin);
    if (this.who() !== at.who) return { kind: 'left' };
    for (const text of sentences(words)) {
      if (SET.test(text)) continue;
      const [what, label, path] = /contact/i.test(text)
        ? (['contacts', 'Choose their emergency contacts', CONTACTS] as const)
        : (['offices', 'Choose their offices', OFFICES] as const);
      // What only the Super Admin can set gets no button for anyone else.
      const link = /Super Admin/.test(text) ? undefined : { label, path, query: { person: account.person_id } };
      const same = todo.find((t) => t.what === what && !t.link === !link);
      if (same) same.text += ' ' + text;
      else todo.push({ what, text, ...(link && { link }) });
    }
    for (const d of sectionsWithQueues(who.tabs)) todo.push(...workplace(d, who, superAdmin));
    // Only now: a reload on the way finds them in the list, to finish what may be missing.
    this.drop(at.key, account.email);
    return this.put({ ...account, given: true, todo });
  }

  /**
   * The barangays chosen on the form, when the role set others: a whole-LGU role opens the whole town, also for someone who
   * works in two barangays. The server takes them only from someone with Permissions, and Grant to add or Revoke to take away.
   */
  private async barangays(n: NewAccount, p: PermissionUserDetail, todo: StillToDo[]): Promise<PermissionUserDetail> {
    const want = names(n.scope);
    if (sameScope(p.scope, want)) return p;
    const me = this.access.current(),
      change = scopeChange(p.scope, want);
    const allowed =
      canOpenSub(me, 'access', 'permissions') &&
      (!change.adds || can(me, 'access', 'Permissions', 'Grant')) &&
      (!change.removes || can(me, 'access', 'Permissions', 'Revoke'));
    if (allowed) {
      try {
        return await this.api.setScope(p.id, want, p.person?.tabs ?? {}, p.version);
      } catch (e) {
        const now = noAnswer(e) ? await this.api.current(p.person_id).catch(() => null) : null;
        if (now && sameScope(now.scope, want)) return now;
      }
    }
    const have = p.scope === 'lgu' ? 'the whole LGU' : p.scope.join(', ') || 'no barangay';
    todo.push({
      what: 'barangays',
      text: `They see ${have} now, not the barangays you chose.`,
      link: this.page(n, 'Choose their barangays'),
    });
    return p;
  }

  private page(n: Pick<NewAccount, 'person_id'>, label: string) {
    return { label, path: PERSON, query: { person: n.person_id } };
  }
  private put(account: NewAccount): Outcome {
    const owner = this.who();
    this.all.update((a) => {
      const list = a.owner === owner ? a.list : [];
      const known = list.some((x) => x.person_id === account.person_id);
      return { owner, list: known ? list.map((x) => (x.person_id === account.person_id ? account : x)) : [account, ...list] };
    });
    return { kind: 'made', account };
  }
  private async run<T>(name: string, job: () => Promise<T>): Promise<T> {
    // The loop itself and not idle(): two that wait never start together.
    while (this.running) await this.running;
    let end!: () => void;
    this.running = new Promise<void>((r) => (end = r));
    this.job.set({ owner: this.who(), name, step: '' });
    try {
      return await job();
    } finally {
      this.job.set(null);
      this.running = null;
      end();
    }
  }
  private step(step: string) {
    this.job.update((d) => d && { ...d, step });
  }
  /** Who is signed in, and whose access they look with: anyone else is another person. */
  private who() {
    return JSON.stringify([this.access.signedIn()?.id ?? null, this.access.current().id]);
  }

  private key() {
    return 'milagros.new-staff.v1:' + (this.config.baseUrl ?? '') + ':' + (this.access.signedIn()?.id ?? '');
  }
  private notes(key: string): Note[] {
    try {
      const v: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
      return Array.isArray(v) ? v.filter(isNote) : [];
    } catch {
      return [];
    }
  }
  private note(key: string, n: Note) {
    this.save(key, [...this.notes(key).filter((x) => !sameEmail(x.email, n.email)), n]);
  }
  private drop(key: string, email: string) {
    this.save(
      key,
      this.notes(key).filter((x) => !sameEmail(x.email, email)),
    );
  }
  /** A browser that keeps nothing doesn't stop the work: the server never makes two accounts with one name or email. */
  private save(key: string, list: Note[]) {
    try {
      if (list.length) sessionStorage.setItem(key, JSON.stringify(list));
      else sessionStorage.removeItem(key);
    } catch {
      /* nothing is kept for a reload; what is on the page stays */
    }
  }
}
/**
 * What a role never gives, because it differs from person to person: the evacuation center someone works at and the
 * warehouse they hand out from. Only the Super Admin sets them.
 */
function workplace(
  d: DomainSpec,
  who: { personId: string; tabs: PermissionUserDetail['person']['tabs'] },
  superAdmin: boolean,
): StillToDo[] {
  const link = (label: string) => ({ link: { label, path: OFFICES, query: { person: who.personId, domain: d.key } } });
  // Someone who may only look at the evacuees works at no center; without a warehouse even looking at stock shows nothing.
  if (d.extra === 'centres' && who.tabs['sakuna']?.items[d.item]?.some((a) => a !== 'View'))
    return superAdmin
      ? [{ what: 'center', text: 'If they work at an evacuation center:', ...link('Choose the center') }]
      : [{ what: 'center', text: 'If they work at an evacuation center, ask the Super Admin to choose it.' }];
  if (d.extra === 'warehouses')
    return superAdmin
      ? [{ what: 'warehouse', text: 'If they give out or count stock:', ...link('Choose the warehouse') }]
      : [{ what: 'warehouse', text: 'If they give out or count stock, ask the Super Admin to choose their warehouse.' }];
  return [];
}
