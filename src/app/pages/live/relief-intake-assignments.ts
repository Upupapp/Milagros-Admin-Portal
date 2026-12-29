import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import type { AuditEntry } from '../../core/audit-labels';
import { fmtDate, shownFrom } from '../../core/dates';
import { noAnswer } from '../../core/lost-answer';
import { tabByKey } from '../../core/nav';
import { listed } from '../../core/office-needs';
import { INTAKE_ASSIGNMENTS_CONTRACT, ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import type { AssignmentControl, AssignmentRecord, AssignmentScopeInput } from '../../core/relief-intake-assignment-types';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { openablePrograms, readProgramRules } from '../../core/relief-program-summary';
import { opensRelief, roleName, scopeShort } from '../../core/staff-accounts';
import { typedWork } from '../../core/typed-work';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { AsOf, ListState } from './live-bits';
import { PersonTabs, type PersonTab } from './person-tabs';
import { SaveBar, type WaitingPart } from './save-bar';
import { StaffBook } from './staff-book';

/** One thing whose relief requests somebody can review: every request, or the requests of one program. */
interface ReviewRow {
  key: string;
  label: string;
  /** A few words under the name, when something about it has to be known. */
  note: string;
  scope: AssignmentScopeInput;
  /** Theirs as the server keeps it, also after it was taken away (its version goes with the next save). */
  record: AssignmentRecord | null;
  /** They review it, as it is saved. */
  given: boolean;
  /** The tick as it stands now. */
  on: boolean;
  /** A program that "Every relief request" already covers. */
  covered: boolean;
  /** The signed-in person can't change this tick. */
  fixed: boolean;
}

const EVERY = 'every';
const keyOf = (a: AssignmentRecord): string => (a.scope.kind === 'program' ? 'program:' + a.scope.program.key : EVERY);

/** Said when the person can't read relief rules, so no single program can be offered. */
const NO_RULES =
  "Your account can't open Relief & logistics, so it can't see which programs give relief. Only every relief request can be chosen here.";
const LOST = "We don't know if it was saved: the connection dropped. Check again once you are back online.";

/**
 * Relief reviews of one staff member (owner's polish of Administration, 26 Dec 2026): a tick for every relief request and for
 * each program, for which barangays, since when and by whom, saved with the bar like the other tabs of that person. Which
 * requests somebody sees, and whether they may decide them, is the server's (Milagros-Backend relief-intake/service.ts):
 * "Every relief request" covers every program, and only requests from their own barangays show.
 */
@Component({
  selector: 'app-relief-intake-assignments',
  imports: [AsOf, Icon, ListState, PageFrame, PersonTabs, RouterLink, SaveBar],
  providers: [StaffBook],
  templateUrl: './relief-intake-assignments.html',
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    /* On a touch screen every small control here is as high as a button. */
    @media (pointer: coarse) { :host { --ctl-sm: var(--ctl); } }
    /* Admin users has no tabs of its own: their empty place would push the person's tabs to the right. */
    app-page-frame ::ng-deep app-access-tabs:empty { display: none; }
    /* On a phone their role and barangays stay in the green top, as on their other tabs, and the time shares the line of the way back. */
    .who { display: none; color: var(--white); font-size: var(--fs-sm); }
    @media (max-width: 600px) { .who { display: block; } app-person-tabs { order: 1; } app-as-of { margin-left: auto; } }
    .reviews { padding: 0; overflow: hidden; container: reviews / inline-size; }
    .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-5); padding: var(--s-3) var(--s-5); border-bottom: 1px solid var(--line); }
    h2, p, ul { margin: 0; }
    .needs { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-5); padding: 0; list-style: none; color: var(--ink); font-size: var(--fs-sm); }
    .needs li { display: flex; align-items: center; gap: var(--s-1); } .needs app-icon { flex: none; color: var(--brand-700); }
    .needs .miss { color: var(--gold-800); } .needs .miss app-icon { color: inherit; }
    .word { color: var(--brand-700); font-weight: 500; text-underline-offset: .15em; }
    .line { padding: var(--s-2) var(--s-5); border-bottom: 1px solid var(--line); color: var(--slate); font-size: var(--fs-sm); overflow-wrap: anywhere; } .line:empty { display: none; }
    .line.why { background: var(--gold-50); color: var(--gold-800); } .line.bad { background: var(--rose-50); color: var(--rose); } .line.ok { background: var(--brand-50); color: var(--brand-700); }
    .line.foot { border-bottom: 0; color: var(--muted); }
    table { width: 100%; border-collapse: collapse; }
    th { padding: var(--s-2) var(--s-3); border-bottom: 1px solid var(--line); background: var(--paper); color: var(--muted); font-size: var(--fs-2xs); font-weight: 500; letter-spacing: .04em; text-transform: uppercase; text-align: left; }
    td { height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-bottom: 1px solid var(--line); color: var(--slate); font-size: var(--fs-sm); line-height: 1.35; vertical-align: middle; }
    tr:last-child td { border-bottom: 0; }
    th:first-child, td:first-child { padding-left: var(--s-5); } th:nth-child(2) { width: 22%; } th:nth-child(3) { width: 30%; }
    label { display: flex; align-items: center; gap: var(--s-3); min-height: var(--ctl-sm); cursor: pointer; }
    label:has(:disabled) { cursor: default; }
    input { flex: none; width: var(--s-4); height: var(--s-4); margin: 0; accent-color: var(--brand-700); }
    b { display: block; color: var(--ink); font-size: var(--fs-md); font-weight: 500; overflow-wrap: anywhere; }
    .s { display: block; color: var(--muted); font-size: var(--fs-xs); }
    .pill { padding-block: 0; }
    .lone { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); color: var(--slate); }
    /* On a phone each row is two lines: the tick with its name, and under it the barangays and since when. */
    @container reviews (max-width: 40rem) {
      table, tbody { display: block; } thead { display: none; }
      tr { display: block; padding: var(--s-2) var(--s-4) var(--s-2) calc(2 * var(--s-4) + var(--s-3)); border-bottom: 1px solid var(--line); } tr:last-child { border-bottom: 0; }
      td, td:first-child { display: inline; height: auto; padding: 0; border: 0; }
      td:first-child { display: block; margin-left: calc(-1 * (var(--s-4) + var(--s-3))); }
      .where:not(:empty) + .since:not(:empty)::before { content: ' · '; }
      .top, .line { padding-inline: var(--s-4); }
    }
  `,
})
export class ReliefIntakeAssignmentsPage {
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly http = inject(ApiClient);
  private readonly api = inject(ReliefIntakeAssignmentApi);
  private readonly operations = inject(ReliefOperationsApi);
  private readonly book = inject(StaffBook);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly tab = tabByKey('access')!;
  readonly target = computed(() => this.params()?.get('personId') ?? '');
  /** The server answers for the signed-in person here, so there is nothing to show while the portal is seen as somebody else. */
  protected readonly asOther = computed(() => !!this.access.viewingAs());
  readonly canView = computed(() => {
    const me = this.access.current();
    return (
      !this.asOther() &&
      this.access.signedIn()?.id === me.id &&
      canOpenSub(me, 'access', 'admin-users') &&
      canOpenSub(me, 'access', 'permissions')
    );
  });

  protected readonly control = signal<AssignmentControl | null>(null);
  protected readonly reading = signal(false);
  protected readonly error = signal('');
  /** The account isn't there any more. */
  protected readonly gone = signal(false);
  protected readonly saving = signal(false);
  /** The last answer was lost and it couldn't be looked up yet: nothing is sent again before that. */
  protected readonly unsure = signal(false);
  protected readonly problem = signal('');
  protected readonly done = signal('');
  /** Ticks that differ from what is saved, by row. Kept apart, so a newer read shows a colleague's change beside them. */
  private readonly wish = signal<ReadonlyMap<string, boolean>>(new Map());
  /** Who gave it, by the assignment and its version. */
  private readonly givenBy = signal<ReadonlyMap<string, string>>(new Map());
  /** Programs with a relief rule, once read (null until then). Tulong's other programs are not relief (owner, 19 Dec 2026). */
  private readonly reliefKeys = signal<ReadonlySet<string> | null>(null);
  /** Why no single program, or not every one, is offered. */
  protected readonly programsWhy = signal('');
  private turn = 0;
  private programsRead = new AbortController();

  readonly typed = typedWork({
    read: () => ({ ticks: this.changes().map((r) => r.key + (r.on ? ' on' : ' off')) }),
    ask: 'This isn’t saved yet. Leave it and discard what you ticked?',
  });

  constructor() {
    effect(() => {
      const id = this.target(),
        may = this.canView();
      untracked(() => {
        this.clear();
        if (!id || !may) return;
        void this.read();
        void this.book.readRoles();
      });
    });
    inject(DestroyRef).onDestroy(() => this.clear());
  }
  private clear() {
    this.turn++;
    this.programsRead.abort();
    this.control.set(null);
    this.reliefKeys.set(null);
    this.wish.set(new Map());
    this.givenBy.set(new Map());
    for (const flag of [this.reading, this.gone, this.saving, this.unsure]) flag.set(false);
    for (const text of [this.error, this.problem, this.done, this.programsWhy]) text.set('');
  }

  // ---- The person

  private readonly account = computed(() => this.book.find(this.target()));
  protected readonly name = computed(() => this.control()?.target.label || this.account()?.name || 'Relief reviews');
  protected readonly under = computed(() => {
    const u = this.account(),
      place = this.place();
    return u ? roleName(u, this.book.roleOf(u)) + ' · ' + (place || 'No barangay yet') : 'Which relief requests they review.';
  });
  /** Where they work: "Whole LGU", one barangay or how many. '' when they have none yet; null before the account is read. */
  protected readonly place = computed(() => {
    const u = this.account();
    if (!u) return null;
    return u.super_admin ? 'Whole LGU' : u.scope.length ? scopeShort(u.scope) : '';
  });
  /** Whether they can open Relief & logistics; null before the account is read. */
  protected readonly opens = computed(() => {
    const u = this.account();
    return u && opensRelief(u);
  });
  protected readonly mayGive = computed(() => this.book.may('Grant'));

  // ---- What they review

  protected readonly rows = computed<ReviewRow[]>(() => {
    const c = this.control();
    if (!c) return [];
    const records = new Map(c.assignments.map((a) => [keyOf(a), a] as const)),
      wish = this.wish(),
      relief = this.reliefKeys();
    const row = (key: string, label: string, note: string, scope: AssignmentScopeInput): ReviewRow => {
      const record = records.get(key) ?? null,
        given = !!record?.active,
        fixed = !(given ? c.capabilities.revoke.allowed : c.capabilities.grant.allowed);
      return { key, label, note, scope, record, given, on: wish.get(key) ?? given, covered: false, fixed };
    };
    const every = row(EVERY, 'Every relief request', 'New ones too, whatever the program', { kind: 'tulong_overall' });
    // The programs that give relief, and any other one they still review, so that it can be taken away.
    const names = new Map(c.programs.filter((p) => relief?.has(p.key)).map((p) => [p.key, p.label] as const));
    for (const a of c.assignments)
      if (a.active && a.scope.kind === 'program' && !names.has(a.scope.program.key)) names.set(a.scope.program.key, a.scope.program.label);
    const programs = [...names]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([key, label]) => {
        const r = row('program:' + key, label, '', { kind: 'program', program_key: key }),
          covered = every.on && !r.given;
        const note = !c.programs.some((p) => p.key === key)
          ? 'Archived or not published any more'
          : every.on
            ? covered
              ? 'Part of every relief request'
              : 'Also given on its own'
            : '';
        return { ...r, covered, note };
      });
    return [every, ...programs];
  });
  protected readonly none = computed(() => this.rows().every((r) => !r.given));
  protected since(r: ReviewRow): string {
    if (!r.given || !r.record) return '';
    const by = this.givenBy().get(r.record.id + ' ' + r.record.version);
    return 'Since ' + fmtDate(r.record.recorded_at) + (by ? ', by ' + by : '');
  }

  /** Why the ticks, or some of them, can't be changed by this person. The server sends one general reason for all of these. */
  protected readonly why = computed(() => {
    const c = this.control();
    if (!c) return '';
    const give = c.capabilities.grant.allowed,
      take = c.capabilities.revoke.allowed;
    if (give && take) return '';
    if (!c.target.active)
      return take
        ? 'This account is turned off, so nothing can be given. What they review can still be taken away.'
        : 'This account is turned off, so nothing can be given.';
    if (c.target.person_id === this.access.current().id) return 'Nobody changes their own relief reviews. Ask the Super Admin.';
    if (this.account()?.super_admin) return 'Only they themselves can change this, because they are a Super Admin.';
    if (give) return 'You can give them more to review, but not take anything away. Ask the Super Admin for that.';
    if (take) return 'You can take away what they review, but not give them more. Ask the Super Admin for that.';
    return 'You can look only. Ask the Super Admin if you need to change this.';
  });

  // ---- Ticks and the bar

  protected tick(r: ReviewRow, event: Event) {
    const on = (event.target as HTMLInputElement).checked;
    this.done.set('');
    this.problem.set('');
    this.wish.update((all) => {
      const next = new Map(all);
      if (on === r.given) next.delete(r.key);
      else next.set(r.key, on);
      return next;
    });
  }
  /** What waits to be saved. Giving comes first, so nobody is without their requests in between. */
  protected readonly changes = computed(() =>
    this.rows()
      .filter((r) => !r.covered && r.on !== r.given)
      .sort((a, b) => Number(b.on) - Number(a.on)),
  );
  protected readonly parts = computed<WaitingPart[]>(() => {
    const lines = (on: boolean) =>
      this.changes()
        .filter((r) => r.on === on)
        .map((r) => r.label);
    return [
      { title: 'To give', lines: lines(true) },
      { title: 'To take away', lines: lines(false) },
    ].filter((p) => p.lines.length);
  });
  protected readonly waits = computed(() => {
    const give = this.changes().filter((r) => r.on).length,
      take = this.changes().length - give;
    return [give && give + ' to give', take && take + ' to take away'].filter(Boolean).join(', ');
  });
  protected readonly dots = computed<readonly PersonTab[]>(() => (this.waits() ? ['reviews'] : []));
  protected readonly off = computed(() =>
    this.unsure() ? 'Look first what was saved.' : this.changes().some((r) => r.fixed) ? this.why() : '',
  );
  protected discard() {
    this.wish.set(new Map());
    this.problem.set('');
    this.typed.settled();
  }

  // ---- Reading

  protected again() {
    void (this.unsure() ? this.checkNow() : this.read());
  }
  private async read(): Promise<void> {
    const id = this.target(),
      turn = ++this.turn;
    this.reading.set(true);
    // What they can open and where they work. Without it the rows still stand.
    void this.book.read(id).catch(() => null);
    try {
      const c = await this.api.control(id);
      if (turn !== this.turn) return;
      this.show(c);
      this.error.set('');
      void this.readPrograms(c);
    } catch (e) {
      if (turn === this.turn && !this.isGone(e)) this.error.set(describeError(e) + shownFrom(this.control()?.server_time));
    } finally {
      if (turn === this.turn) this.reading.set(false);
    }
  }
  private show(c: AssignmentControl) {
    this.control.set(c);
    void this.readWho(c);
  }
  private isGone(e: unknown): boolean {
    if (!(e instanceof ApiError && e.status === 404)) return false;
    this.clear();
    this.gone.set(true);
    return true;
  }
  /** By whom, from the Audit log, for someone who can open it. Without it a row says only since when. */
  private async readWho(c: AssignmentControl) {
    if (!this.book.mayReadLog()) return;
    const me = this.access.current().id;
    await Promise.all(
      c.assignments
        .filter((a) => a.active)
        .map(async (a) => {
          try {
            const query = { action: 'relief_intake.assign', entity_id: a.id, limit: 1 },
              e = (await this.http.get<{ items: AuditEntry[] }>('/staff/audit-log', { query })).items[0],
              by = e?.actor_person_id === me ? 'you' : e?.actor_name;
            if (by) this.givenBy.update((all) => new Map(all).set(a.id + ' ' + a.version, by));
          } catch {
            // The row stands without it.
          }
        }),
    );
  }
  /**
   * Which programs give relief, from their relief rules (`GET /staff/relief-program-rule-context`), which need Relief &
   * logistics (Milagros-Backend relief-rules/service.ts `staff`): the server's own list names every Tulong program without
   * saying which give relief. Asked only for the programs this person may open, the others are refused (live test, 19 Dec 2026).
   */
  private async readPrograms(c: AssignmentControl) {
    this.programsRead.abort();
    const stop = (this.programsRead = new AbortController()),
      me = this.access.current();
    if (!this.reliefKeys()) this.programsWhy.set('Reading which programs give relief…');
    const found = (keys: readonly string[], why: string) => {
      this.reliefKeys.set(new Set(keys));
      this.programsWhy.set(why);
    };
    if (!canOpenSub(me, 'sakuna', 'relief-and-logistics') || !can(me, 'sakuna', 'Relief & logistics', 'View')) return found([], NO_RULES);
    try {
      const open = await openablePrograms(this.operations, stop.signal),
        asked = c.programs.filter((p) => open.has(p.key)).map((p) => ({ key: p.key, label: p.label })),
        list = await readProgramRules(this.operations, asked, stop.signal);
      if (stop.signal.aborted) return;
      const keys = list.filter((p) => p.hasRule || p.state === 'published').map((p) => p.key);
      found(
        keys,
        list.some((p) => p.state === 'unknown')
          ? "Some relief programs couldn't be read, so they aren't in this list."
          : keys.length
            ? ''
            : 'None of the relief programs open to your account gives relief yet, so only every relief request can be chosen.',
      );
    } catch (e) {
      if (stop.signal.aborted) return;
      // Refused for want of Relief & logistics (by its code) is the rule above; anything else says what went wrong.
      const refused = e instanceof ApiError && (e.code === 'NO_ACCESS' || e.code === 'MISSING_ACTION');
      found([...(this.reliefKeys() ?? [])], refused ? NO_RULES : "The relief programs couldn't be read now. " + describeError(e));
    }
  }

  // ---- Saving

  /**
   * One tick after the other, each with the version it was read with: the server keeps them apart and refuses to write over a
   * colleague's change. What is saved leaves the bar at once; what isn't stays in it.
   */
  protected async save(): Promise<void> {
    const id = this.target(),
      wanted = this.changes();
    if (!wanted.length || this.saving() || this.off()) return;
    const turn = ++this.turn;
    this.reading.set(false);
    this.saving.set(true);
    this.problem.set('');
    this.done.set('');
    try {
      for (const w of wanted) {
        const now = this.rows().find((r) => r.key === w.key);
        if (!now || now.given === w.on) continue;
        try {
          const saved = await this.api.update(id, {
            contract: INTAKE_ASSIGNMENTS_CONTRACT,
            client_uuid: crypto.randomUUID(),
            attempt_id: crypto.randomUUID(),
            expected_version: now.record?.version ?? 0,
            scope: now.scope,
            active: w.on,
          });
          if (turn !== this.turn) return;
          this.control.set(saved.current);
        } catch (e) {
          if (turn !== this.turn || !(await this.wentThrough(w, e, turn))) return;
        }
      }
      this.saved();
    } finally {
      if (turn === this.turn) this.saving.set(false);
    }
  }
  /** A save was refused or its answer got lost: what is there now says what became of it. */
  private async wentThrough(w: ReviewRow, e: unknown, turn: number): Promise<boolean> {
    const lost = noAnswer(e);
    let now: AssignmentControl;
    try {
      now = await this.api.control(this.target());
    } catch (again) {
      if (turn !== this.turn || this.isGone(again)) return false;
      this.unsure.set(lost);
      this.problem.set(lost ? LOST : describeError(e));
      return false;
    }
    if (turn !== this.turn) return false;
    this.show(now);
    if (this.rows().find((r) => r.key === w.key)?.given === w.on) return true;
    const newer = e instanceof ApiError && e.code.endsWith('VERSION_CONFLICT');
    this.problem.set(
      this.off()
        ? ''
        : lost
          ? "It wasn't saved. Try again."
          : newer
            ? 'Someone else changed this just now. Look at the ticks once more, then save again.'
            : describeError(e),
    );
    return false;
  }
  /** After a lost answer: reads what is saved. Only then can it be sent again. */
  protected async checkNow(): Promise<void> {
    const turn = ++this.turn;
    this.saving.set(true);
    try {
      const now = await this.api.control(this.target());
      if (turn !== this.turn) return;
      this.show(now);
      this.unsure.set(false);
      if (this.changes().length) this.problem.set("It wasn't saved. Try again.");
      else this.saved();
    } catch (e) {
      if (turn === this.turn && !this.isGone(e)) this.problem.set(LOST);
    } finally {
      if (turn === this.turn) this.saving.set(false);
    }
  }
  private saved() {
    const c = this.control();
    if (c) void this.readWho(c);
    this.discard();
    this.unsure.set(false);
    const [every, ...programs] = this.rows(),
      names = programs.filter((r) => r.given).map((r) => r.label);
    this.done.set(
      every?.given
        ? 'Saved. They review every relief request.'
        : names.length
          ? 'Saved. They review the relief requests for ' + listed(names) + '.'
          : 'Saved. They review no relief requests now.',
    );
    this.toasts.success(this.done());
  }
}
