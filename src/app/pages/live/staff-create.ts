import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import type { PermissionUser } from '../../core/admin-permissions-api';
import { ApiError, describeError, fieldLabel, fieldProblems, plainProblem } from '../../core/api-client';
import { CoordinationApi } from '../../core/coordination-api';
import { DidNote } from '../../core/did-note';
import { tabByKey } from '../../core/nav';
import { NewAccount, NewStaff, Outcome, Place, Wanted } from '../../core/new-staff';
import { OfficeAccessApi } from '../../core/office-access-api';
import { StaffCreateApi, StaffRoleOption, emailProblem, plainName, sameEmail, sameName } from '../../core/staff-create-api';
import { StaffPassword } from '../../core/staff-password';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { revealAlert, revealPart } from '../reveal-alert';
import { copyText } from './admission-reference';
import { RoleGives } from './role-gives';

type Field = 'name' | 'email' | 'role' | 'scope';
/** The server's own words for a field, and the value it refused: they go away once that is changed. */
type Refusals = Partial<Record<Field, { value: string; text: string }>>;
/** A message under a field, with the person it is about. */
interface Says {
  text: string;
  person?: PermissionUser;
}
const FIELDS: Record<Field, string> = { name: 'Name', email: 'Email', role: 'Role', scope: 'Barangays' };
/** The fields as the server names them. */
const LABELS = { name: 'name', email: 'email', role_title: 'role', scope: 'scope', 'scope/*': 'scope' };
const OTHER = 'Other roles';
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));
const off = (u: PermissionUser) => (u.disabled_at ? ' (turned off)' : '');

@Component({
  selector: 'app-staff-create',
  imports: [DidNote, FormsModule, Icon, RouterLink, PageFrame, RoleGives],
  templateUrl: './staff-create.html',
  styleUrl: './staff-create.css',
})
export class StaffCreatePage {
  protected readonly accessTab = tabByKey('access')!;
  protected readonly access = inject(AccessService);
  protected readonly staff = inject(NewStaff);
  private readonly api = inject(StaffCreateApi);
  private readonly officeApi = inject(OfficeAccessApi);
  private readonly coord = inject(CoordinationApi);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  private readonly passwords = inject(StaffPassword);
  /** Where their first password comes from. A server that can give one says so (`password_reset`); before, or on an older one, someone else does. */
  protected readonly firstPassword = computed(() =>
    this.passwords.reset()
      ? 'The Super Admin gives them their first password on their page in Admin users.'
      : 'Ask the system administrator for their first password.',
  );
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** What was typed and chosen. */
  readonly form = signal({ name: '', email: '' });
  readonly roleKey = signal('');
  /** A whole-LGU role for someone who works in some barangays only. */
  readonly some = signal(false);
  readonly selected = signal<string[]>([]);
  /** For someone who can't give a role: the whole LGU, some barangays, or none yet. */
  readonly scopeMode = signal('');
  /** The fields the person has left: a message under them waits for that. */
  private readonly left = signal({ name: false, email: false });
  private readonly refusals = signal<Refusals>({});

  /** What the page read. */
  readonly loading = signal(false);
  readonly roles = signal<StaffRoleOption[]>([]);
  readonly rolesProblem = signal('');
  readonly barangays = signal<Place[]>([]);
  readonly barangaysProblem = signal('');
  /** Whether this server makes sign-ins for new staff; null when it didn't say. */
  readonly makes = signal<boolean | null>(null);
  /** Everyone with a staff account, to say at once whose name or email this is. */
  private readonly people = signal<PermissionUser[]>([]);
  /** Office and barangay names, for saying which offices and contacts a role gives. */
  protected readonly places = signal<ReadonlyMap<string, string>>(new Map());

  /** What is going on. */
  readonly sending = signal(false);
  /** The account whose answer never came, until we know. */
  readonly unsure = signal<Wanted | null>(null);
  /** After an account with something left to do: its list is shown without the form. */
  readonly result = signal(false);
  protected readonly madeHere = signal(false);
  readonly problem = signal('');
  readonly notice = signal('');
  /** What came of "Give the role now", in the list. */
  protected readonly told = signal('');
  /** The request as it was copied, or as it is to be copied by hand when the browser refused. */
  private readonly sent = signal<{ text: string; copied: boolean } | null>(null);
  /** The server took the right to make accounts away. */
  private readonly lost = signal(false);

  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id]));
  readonly canRead = computed(
    () =>
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'access', 'admin-users') &&
      can(this.access.current(), 'access', 'Admin users', 'View'),
  );
  readonly canGrant = computed(() => this.canRead() && can(this.access.current(), 'access', 'Permissions', 'Grant'));
  readonly mayCreate = computed(() => this.canGrant() && !this.lost());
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

  /** Owner, 18 Dec 2026: a new account gets a role, and the role gives what it can do (common practice). */
  readonly role = computed(() => (this.mayApplyRole() ? (this.roles().find((r) => r.key === this.roleKey()) ?? null) : null));
  /** The roles by office, as Change role in Admin users lists them. */
  protected readonly roleGroups = computed(() => {
    const by = new Map<string, StaffRoleOption[]>();
    for (const r of this.roles()) {
      const office = r.office?.trim() || OTHER;
      by.set(office, [...(by.get(office) ?? []), r]);
    }
    return [...by]
      .sort((a, b) => Number(a[0] === OTHER) - Number(b[0] === OTHER) || a[0].localeCompare(b[0]))
      .map(([office, roles]) => ({ office, roles: roles.sort((a, b) => a.title.localeCompare(b.title)) }));
  });
  /** Whose role it is, and where. */
  protected readonly roleLine = computed(() => {
    const r = this.role();
    if (!r) return '';
    const where = r.scope === 'barangay' ? 'or the barangays you choose.' : 'or the whole LGU.',
      office = r.office?.trim();
    return office ? `${office}, f${where}` : `F${where}`;
  });

  /** The barangays are ticked one by one: for a barangay role, or when a whole-LGU role is for some barangays only. */
  readonly ticks = computed(() => {
    const r = this.role();
    if (this.mayApplyRole()) return !!r && (r.scope === 'barangay' || this.some());
    return this.scopeMode() === 'barangays';
  });
  private readonly ticked = computed(() => this.barangays().filter((b) => this.selected().includes(b.id)));
  /** Always short enough for one line: a second line would move the ticks below it while they are being pressed. */
  protected readonly chosen = computed(() => {
    const names = this.ticked().map((b) => b.name);
    return names.length > 1 ? `${names.length} barangays` : (names[0] ?? 'Choose below');
  });
  /** Null until the barangays are known. */
  private readonly scope = computed<'lgu' | Place[] | null>(() => {
    if (this.ticks()) return this.ticked().length ? this.ticked() : null;
    if (this.mayApplyRole()) return this.role() ? 'lgu' : null;
    return this.scopeMode() === 'lgu' ? 'lgu' : this.scopeMode() === 'none' ? [] : null;
  });

  readonly emailSays = computed<Says | null>(() => {
    const email = this.form().email.trim(),
      left = this.left().email,
      wrong = emailProblem(email),
      no = this.refusals().email;
    if (wrong) return left ? { text: wrong } : null;
    const person = left ? this.people().find((u) => sameEmail(u.email, email)) : undefined;
    if (person) return { text: `This email already has an account: ${person.name}${off(person)}.`, person };
    return no && sameEmail(no.value, email) ? { text: no.text } : null;
  });
  readonly nameSays = computed<Says | null>(() => {
    const name = plainName(this.form().name),
      no = this.refusals().name;
    if (!name) return null;
    const person = this.left().name ? this.people().find((u) => sameName(u.name, name)) : undefined;
    // The same person by name and by email is said once, at the email.
    if (person && person.id === this.emailSays()?.person?.id) return null;
    if (person)
      return {
        text: `${person.name} already has an account${off(person)}. If this is another person, add a middle initial or the office.`,
        person,
      };
    return no && sameName(no.value, name) ? { text: no.text } : null;
  });
  protected readonly roleSays = computed(() => (this.roleKey() ? '' : (this.refusals().role?.text ?? '')));
  protected readonly scopeSays = computed(() => {
    const no = this.refusals().scope;
    return no && no.value === JSON.stringify(this.selected()) ? no.text : '';
  });

  /** What is still missing, every part at once: it gets shorter while the form is filled. What is wrong with an email stands at the email. */
  readonly missing = computed(() => {
    if (this.loading()) return 'Reading the roles and barangays…';
    const email = this.form().email.trim();
    const need = [
      !plainName(this.form().name) && 'name',
      !email ? 'email' : emailProblem(email) && 'a valid email',
      this.mayApplyRole() && !this.role() && 'role',
      !this.mayApplyRole() && !this.scopeMode() && 'barangays',
      this.ticks() && !this.ticked().length && 'at least one barangay',
    ].filter((x): x is string => !!x);
    return need.length ? 'Still needed: ' + list(need) + '.' : '';
  });
  /** The four facts, once they are complete. */
  readonly wanted = computed<Wanted | null>(() => {
    const scope = this.scope(),
      r = this.role();
    if (this.missing() || !scope) return null;
    return { name: plainName(this.form().name), email: this.form().email.trim(), role: r && { key: r.key, title: r.title }, scope };
  });
  readonly ready = computed(() => !!this.wanted() && !this.sending() && !this.unsure() && !this.staff.doing());
  /** Beside the buttons: the step it is at, or what is still needed. */
  protected readonly step = computed(() => {
    const doing = this.staff.doing();
    if (this.sending()) return doing?.step || (this.role() ? 'Checking the role…' : 'Making the account…');
    return doing ? `${doing.name}: ${doing.step}` : '';
  });

  /** The message for the system administrator, on a server that makes no sign-ins. */
  readonly request = computed(() => {
    const w = this.wanted(),
      office = this.role()?.office?.trim();
    if (!w || this.makes() !== false) return '';
    return [
      'Please make a sign-in for Milagros Admin:',
      '',
      'Name: ' + w.name,
      'Email: ' + w.email,
      'Role: ' + (w.role ? w.role.title + (office ? ` (${office})` : '') : 'the Super Admin gives it'),
      'Barangays: ' + (w.scope === 'lgu' ? 'Whole LGU' : w.scope.map((b) => b.name).join(', ') || 'none yet'),
      '',
      'Please tell them their first password, and tell me when it is done.',
    ].join('\n');
  });
  /** What was copied, for as long as the form still says the same. */
  protected readonly copied = computed(() => {
    const s = this.sent();
    return s && s.text === this.request() ? s : null;
  });

  protected readonly unfinished = computed(() => this.staff.made().filter((n) => n.todo.length));
  protected readonly finished = computed(() => this.staff.made().filter((n) => !n.todo.length));

  readonly typed = typedWork({
    read: () => ({
      ...this.form(),
      role: this.roleKey(),
      some: this.some(),
      scope: this.scopeMode(),
      barangays: this.selected(),
    }),
    write: (v) => {
      this.form.set({ name: v.name, email: v.email });
      this.roleKey.set(v.role);
      this.some.set(v.some);
      this.scopeMode.set(v.scope);
      this.selected.set(v.barangays);
    },
    key: () => 'staff-create',
    ask: () =>
      this.sending()
        ? 'The account is still being made. Leave this page? A message tells you when it is done.'
        : this.unsure()
          ? "We don't know yet if the account was made. Leave this page? It is checked again when you come back."
          : this.makes() === false
            ? "This request isn't copied yet. Leave this page and discard what you entered?"
            : "This account isn't created yet. Leave this page and discard what you entered?",
  });

  /** Which of the two buttons was pressed. */
  private another = false;
  /** The page looks something up by itself, without a press: the cursor stays where it is. */
  private quiet = false;
  /** The page was left; what it began goes on in {@link NewStaff}. */
  private gone = false;
  /** Goes up each time the page starts anew, so an older answer changes nothing. */
  private turn = 0;

  constructor() {
    effect(() => {
      this.actor();
      this.canGrant();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      this.turn++;
    });
  }

  /** Someone else is signed in, or may do more or less than before: nothing of before stays on the screen. */
  private reset() {
    this.turn++;
    this.typed.keep();
    this.next();
    this.roleKey.set('');
    this.some.set(false);
    this.selected.set([]);
    this.scopeMode.set('');
    this.roles.set([]);
    this.people.set([]);
    this.unsure.set(null);
    this.sending.set(false);
    this.madeHere.set(false);
    this.notice.set('');
    this.told.set('');
    this.lost.set(false);
    this.typed.settled();
    if (this.mayCreate()) void this.open(this.turn);
  }
  /** The next person: the role and the barangays stay, everything about the last one goes. */
  protected next() {
    this.form.set({ name: '', email: '' });
    this.left.set({ name: false, email: false });
    this.refusals.set({});
    this.problem.set('');
    this.sent.set(null);
    this.result.set(false);
  }
  protected addAnother() {
    this.next();
    // Emptied by the page, not by the person: leaving the empty form asks nothing.
    this.typed.settled();
    this.point('name');
  }

  private async open(turn: number) {
    void this.readPlaces(turn);
    void this.readPeople(turn);
    // What was begun before this page was left ends first; what is still to do is looked up after it.
    await Promise.all([this.load(turn), this.staff.idle()]);
    if (turn !== this.turn) return;
    void this.staff.refresh();
    const w = this.staff.unanswered();
    if (w && this.typed.dirty()) {
      // Already typing the next one while the last was still being made: that stays.
      this.notice.set(`We don't know yet if ${w.name}'s account was made. It is looked up when you open this page again.`);
    } else if (w) {
      this.fill(w);
      this.unsure.set(w);
      await this.check(false);
    } else if (this.typed.bringBack()) this.notice.set('What you typed before is back. Check it before you go on.');
  }
  private fill(w: Wanted) {
    this.form.set({ name: w.name, email: w.email });
    this.roleKey.set(w.role?.key ?? '');
    const some = w.scope !== 'lgu' && w.scope.length > 0;
    this.selected.set(w.scope === 'lgu' ? [] : w.scope.map((b) => b.id));
    this.some.set(some && this.role()?.scope === 'lgu');
    this.scopeMode.set(w.scope === 'lgu' ? 'lgu' : some ? 'barangays' : 'none');
    this.typed.touch();
  }

  /** The roles, the barangays, and whether this server makes sign-ins. What failed says so in its own place. */
  protected async load(turn = this.turn) {
    this.loading.set(true);
    const give = this.mayApplyRole();
    const [roles, catalog, makes] = await Promise.allSettled([
      give ? this.api.roles() : Promise.resolve({ items: [] as StaffRoleOption[] }),
      this.api.catalog(),
      this.api.makesSignIns(),
    ]);
    if (turn !== this.turn) return;
    this.loading.set(false);
    if (makes.status === 'fulfilled' && makes.value !== null) this.makes.set(makes.value);
    if (roles.status === 'fulfilled') this.roles.set(roles.value.items);
    if (this.roles().length && !this.role()) this.roleKey.set('');
    this.rolesProblem.set(roles.status === 'rejected' ? describeError(roles.reason) : '');
    if (catalog.status === 'fulfilled') this.barangays.set(catalog.value.barangays);
    this.barangaysProblem.set(catalog.status === 'rejected' ? describeError(catalog.reason) : '');
    const refused = [roles, catalog].some((r) => r.status === 'rejected' && r.reason instanceof ApiError && r.reason.status === 403);
    if (refused || (catalog.status === 'fulfilled' && !catalog.value.capabilities.grant)) this.lost.set(true);
  }
  private async readPeople(turn: number) {
    const people = await this.api.everyone().catch(() => null);
    if (people && turn === this.turn) this.people.set(people);
  }
  /**
   * Office names from a list this person can read (no refused Coordination directory read in the background, live test
   * 19 Dec 2026) and barangay names; a list that can't be read leaves only its own places unnamed in the preview.
   */
  private async readPlaces(turn: number) {
    const [offices, barangays] = await Promise.all([
      this.officeApi.officeChoices(this.access.current()).catch(() => []),
      this.coord.barangays().then(
        (b) => b.items,
        () => [],
      ),
    ]);
    if (turn === this.turn) this.places.set(new Map([...offices, ...barangays].map((x) => [x.id, x.name] as const)));
  }

  protected type(field: 'name' | 'email', value: string) {
    this.form.update((f) => ({ ...f, [field]: value }));
    this.left.update((l) => ({ ...l, [field]: false }));
    this.problem.set('');
  }
  protected leave(field: 'name' | 'email') {
    if (this.form()[field].trim()) this.left.update((l) => ({ ...l, [field]: true }));
  }
  /** Ticks stay: the next role may be for the same barangays (Barangay Secretary, then Barangay Treasurer). */
  chooseRole(key: string) {
    this.roleKey.set(key);
    this.some.set(false);
    this.problem.set('');
  }
  protected onlySome(on: boolean) {
    this.some.set(on);
    this.problem.set('');
  }
  protected setScope(mode: string) {
    this.scopeMode.set(mode);
    this.problem.set('');
  }
  protected tick(id: string, on: boolean) {
    this.selected.update((ids) => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
    this.problem.set('');
  }
  protected untick() {
    this.selected.set([]);
  }

  /** Create account, and Create and add another: one press, no separate review step. */
  async create(another = false) {
    if (this.makes() === false || !this.ready()) return;
    this.another = another;
    this.left.set({ name: true, email: true });
    await this.send(async () => {
      if (this.role() && !(await this.roleStillThere())) return null;
      const w = this.wanted();
      if (w) return this.staff.make(w, this.role());
      this.say('The role was changed just now. Look at the form again, then press Create account. Nothing was sent.');
      return null;
    });
  }
  /** Whether the account of the lost answer is there. `go`: the person pressed for it, so it gets its role at once. */
  protected async check(go: boolean) {
    const w = this.unsure();
    if (!w || this.sending()) return;
    this.quiet = !go;
    this.left.set({ name: true, email: true });
    // Without the list of roles nothing is known about theirs: it is given later, from the list of accounts.
    const known = !w.role || this.roles().length > 0;
    const role = this.roles().find((r) => r.key === w.role?.key) ?? null;
    await this.send(() => this.staff.look(w, role, go && known)).finally(() => (this.quiet = false));
  }
  private async send(job: () => Promise<Outcome | null>) {
    const who = this.actor();
    this.sending.set(true);
    this.problem.set('');
    this.notice.set('');
    this.refusals.set({});
    try {
      const o = await job();
      if (o && o.kind !== 'left' && this.actor() === who) await this.ended(o);
    } finally {
      if (this.actor() === who) this.sending.set(false);
    }
  }
  /** The role as it is now: the page may stand open since the morning, and nothing is sent for a role deleted at noon. */
  private async roleStillThere(): Promise<boolean> {
    const was = this.role()!;
    try {
      this.roles.set((await this.api.roles()).items);
    } catch (e) {
      if (!this.shut(e)) this.say(describeError(e) + ' Nothing was sent.');
      return false;
    }
    if (this.role()) return true;
    this.roleKey.set('');
    this.refuse({ role: { value: was.key, text: `The role ${was.title} was deleted. Choose another.` } });
    return false;
  }

  private async ended(o: Outcome) {
    const w = this.unsure() ?? this.wanted();
    if (o.kind !== 'unknown') this.unsure.set(null);
    switch (o.kind) {
      case 'made':
        return this.made(o.account);
      case 'refused':
        return this.refused(o.error);
      case 'missing':
        this.people.set(o.everyone);
        return this.say(
          "The account wasn't made: no answer came back. Press Create account to send it again, or change the details first.",
        );
      case 'taken':
        this.people.set(o.everyone);
        return this.refuse({ email: { value: w?.email ?? '', text: 'This email already has an account.' } });
      case 'unknown':
        this.unsure.set(w);
        this.tell("We don't know yet if the account was made.", w);
        return this.show();
      case 'left':
        return;
    }
  }
  private async made(n: NewAccount) {
    const ready = `${n.name}'s account is ready${n.role ? ' with the role ' + n.role.title : ''}.`,
      open = () => this.router.navigate(['/access/admin-users'], { queryParams: { person: n.person_id } });
    this.next();
    this.typed.settled();
    // Found by itself when the page opened: it stands in the list, and the form is free for the next one.
    if (this.quiet) return;
    this.madeHere.set(true);
    if (this.gone) {
      // Never pulled away from the page they went to: the message has the way back.
      if (!n.todo.length) this.toasts.success(ready, { label: 'Open', run: () => void open() });
      else this.toasts.show('info', `${n.name}'s account is made. Something is still to do.`, this.back('See what'));
      return;
    }
    if (this.another) {
      if (!n.todo.length) this.toasts.success(ready);
      else this.toasts.show('info', `${n.name}'s account is made. What is still to do stands under the form.`);
      this.point('name');
      return;
    }
    if (!n.todo.length) {
      const first = ` They sign in with ${n.email}. ${this.firstPassword()}`;
      this.toasts.success(ready + first, { label: 'OK', run: () => {} });
      // Owner, 18 Dec 2026: with nothing left to do, their page opens. The account has its role by now, so a page that
      // doesn't open (weak line, new version) is not a failed save: it is in the list, with its link.
      if (await open().catch(() => false)) return;
    } else this.toasts.show('info', `${n.name}'s account is made. Something is still to do: it stands on this page.`);
    this.result.set(true);
    if (!this.gone) revealPart(this.host, this.injector, '#made-h');
  }
  private async refused(e: unknown) {
    if (this.shut(e)) return;
    // This server makes no sign-ins: the same form then makes a request for whoever does, and everything typed stays.
    if (e instanceof ApiError && e.status === 501) {
      this.makes.set(false);
      return this.tell("New sign-ins can't be made here yet.", this.wanted());
    }
    const w = this.wanted();
    if (w && e instanceof ApiError && (e.code === 'NAME_TAKEN' || e.code === 'DUPLICATE')) {
      const everyone = await this.api.everyone().catch(() => null);
      if (everyone) this.people.set(everyone);
      return this.refuse(
        e.code === 'NAME_TAKEN'
          ? { name: { value: w.name, text: 'Someone else has this name. Add a middle initial or the office.' } }
          : { email: { value: w.email, text: usedBy(e, !!everyone) } },
      );
    }
    const at: Refusals = {};
    const values: Record<Field, string> = { name: w?.name ?? '', email: w?.email ?? '', role: '', scope: JSON.stringify(this.selected()) };
    if (e instanceof ApiError && e.status === 400)
      for (const p of fieldProblems(e)) {
        const f = fieldLabel(p.path, LABELS) as Field | null;
        if (f && f !== 'role') at[f] ??= { value: values[f], text: `Check it: ${plainProblem(p.message)}.` };
      }
    if (Object.keys(at).length) this.refuse(at);
    else this.say(describeError(e, { ...FIELDS, role_title: FIELDS.role }));
  }
  /** Signed out (the sign-in page says so, and what was typed comes back after it), or no longer allowed. */
  private shut(e: unknown): boolean {
    if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) return false;
    if (e.status === 403) {
      this.typed.keep();
      this.lost.set(true);
      this.tell("You can't create staff accounts any more.", null);
    }
    return true;
  }

  /** A refusal at its field, with the cursor in it. */
  private refuse(at: Refusals) {
    this.refusals.set(at);
    const first = (['name', 'email', 'role', 'scope'] as const).find((f) => at[f])!;
    this.tell(at[first]!.text, this.wanted());
    this.point(first === 'name' && !this.nameSays() ? 'email' : first);
  }
  private say(text: string) {
    this.problem.set(text);
    this.tell(text, this.wanted());
    this.show();
  }
  /** Moves the reader to what the press ended with. */
  private show() {
    if (!this.gone && !this.quiet) revealAlert(this.host, this.injector);
  }
  /** The page was left: what went wrong is said where the person is now. */
  private tell(text: string, w: Wanted | null) {
    if (this.gone) this.toasts.show('error', w ? `${w.name}: ${text}` : text, this.back('Open the page'));
  }
  private back(label: string) {
    return { label, run: () => void this.router.navigate(['/access/admin-users/create']) };
  }
  private point(field: Field) {
    if (this.gone || this.quiet) return;
    const at = { name: '[name=staff-name]', email: '[name=staff-email]', role: '[name=staff-role]', scope: '.ticks input' }[field];
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(at)?.focus(), { injector: this.injector });
  }

  /** "Give the role now", for an account that is there without its role. */
  protected async giveRole(n: NewAccount) {
    this.told.set('');
    if (!this.roles().length) await this.load();
    if (!this.roles().length) return this.told.set("The list of roles couldn't be read. " + this.rolesProblem());
    const said = await this.staff.again(n, this.roles()),
      now = this.staff.made().find((x) => x.person_id === n.person_id);
    // The last one of the list was deleted meanwhile: the list is gone, so it is said above the form.
    if (said && !this.staff.made().length) return this.notice.set(said);
    this.told.set(said || (now?.given && now.role ? `${n.name} has the role ${now.role.title} now.` : ''));
  }

  /** On a server that makes no sign-ins: the four facts as a message for the system administrator. */
  protected async copyRequest() {
    const text = this.request();
    if (!text) return;
    const copied = await copyText(text);
    if (this.gone || text !== this.request()) return;
    this.sent.set({ text, copied });
    if (copied) return this.typed.settled();
    // The browser refused: the message is selected, so Ctrl+C copies it.
    const select = () => {
      const message = this.host.nativeElement.querySelector('.message');
      if (message) window.getSelection()?.selectAllChildren(message);
    };
    afterNextRender(select, { injector: this.injector });
  }

  /** Back from seeing the portal as someone else, on this page: accounts are made under one's own name. */
  protected async ownView() {
    const me = this.access.signedIn();
    if (!me) return;
    try {
      await this.access.viewAs(me.id);
      this.access.takeViewAsReturn();
    } catch (e) {
      this.problem.set("Couldn't switch the view. " + describeError(e));
    }
  }
}

/**
 * Whose email it is when nobody in the staff list has it. A newer server says so (`details.account`); today's only says that
 * it is used, and then it is a resident's, or of someone whose staff account was deleted. When the staff list couldn't be read
 * again (`read`), it may also be a colleague's new account, so no more is said than what is sure.
 */
function usedBy(e: ApiError, read: boolean): string {
  const who = (e.details as { account?: string } | undefined)?.account;
  if (who === 'resident') return "This email belongs to a resident's account in the app. Use another email.";
  if (who === 'deleted') return 'This email belonged to a staff account that was deleted. Use another email.';
  if (who === 'staff' || !read) return 'This email already has an account. Look for it in Admin users, or use another email.';
  return "This email already has an account: a resident's in the app, or a staff account that was deleted. Use another email.";
}
