import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService, Person, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { ApiClient } from '../../core/api-client';
import { listed } from '../../core/audit-fields';
import {
  AUDIT_RECORDS,
  AuditEntry,
  AuditLine,
  AuditNames,
  actorName,
  actorSmall,
  auditLinkOpens,
  auditRecord,
  auditSentence,
  foldRepeats,
  historyOf,
  isNamed,
  isView,
  recordKind,
} from '../../core/audit-labels';
import { Clock } from '../../core/clock';
import { fmtDate, instant, manilaDay, realDate, timeOfDay } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { Icon, ROW_FILTER_CSS } from '../../core/ui';
import { PageFrame } from '../page-frame';
import {
  AUDIT_ROWS,
  AuditAsk,
  AuditPlace,
  AuditRead,
  AuditReader,
  AuditShow,
  RECORD_CHOICES,
  byDay,
  cameBack,
  recordChoice,
} from './audit-read';
import { timeRange } from './contact-timeline';
import { AsOf, CursorPager, LIST_STYLES, ListState, readRoleKeys, readStaffNames } from './live-bits';

/** Lines on a page, so it stays about one scroll. */
const PAGE = 15;
const DAY_MS = 86_400_000;
const FOUND: Readonly<Record<AuditShow, string>> = { changes: 'No changes', all: 'No entries', files: 'No personal files opened' };
/** Who did it, when it wasn't a staff member. */
const OTHERS: Readonly<Record<string, string>> = { resident: 'residents', system: 'the system' };

/** One line as the list shows it. */
interface Row {
  e: AuditEntry;
  time: string;
  says: string;
  /** "3 times, 3:10–3:12 PM", or "2 more steps". */
  times: string;
  look: boolean;
  record: { text: string; kind: string; link: string | null; query: Record<string, string> | null } | null;
  who: string;
  /** Beside the name: whose access they used, or the role they had. */
  small: string;
  about: string;
  history: { link: string[]; query: Record<string, string> } | null;
}

/**
 * Access control › Audit log in API builds: the server's append-only log (`GET /staff/audit-log`), newest first, in
 * plain words. Read only. "Changes" (the default) leaves out entries that only record someone looking at a list or a
 * record. Each line opens the history of its record; the record's own name opens the record.
 *
 * QA of the Administration area (26 Dec 2026), measured by three questions of the mayor's office: who changed this
 * family's address last week, what did this staff member do yesterday, who opened this resident's ID photo.
 */
@Component({
  selector: 'app-live-audit-log',
  imports: [PageFrame, ListState, AsOf, CursorPager, Icon, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="audit-log" title="Audit log" [live]="true" desc="Who did what, newest first.">
      <div besideTabs class="quick" role="group" aria-label="Quick choices">
        @for (q of quick(); track q.key) { <button type="button" class="filter" [attr.aria-pressed]="q.on" (click)="pickDays(q)">{{ q.label }}</button> }
        <button type="button" class="filter" [class.on]="customDays()" [attr.aria-expanded]="datesShown()" (click)="toggleDates()">Dates…</button>
        @if (datesShown()) {
          <label class="vfield"><span>From</span><input type="date" aria-label="From" [value]="from()" [max]="clock.today()" (change)="from.set(day($any($event.target).value))" /></label>
          <label class="vfield"><span>To</span><input type="date" aria-label="To" [value]="to()" [min]="from()" [max]="clock.today()" (change)="to.set(day($any($event.target).value))" /></label>
        }
        <button type="button" class="filter" [attr.aria-pressed]="show() === 'files'" (click)="toggleShow('files')">Personal files opened</button>
        <button type="button" class="filter" [attr.aria-pressed]="show() === 'all'" title="Also who only looked at something" (click)="toggleShow('all')">Views too</button>
      </div>
      <app-as-of besideTabs [at]="log.readAt()" [busy]="log.loading()" label="Refresh the log" (again)="refresh()" />
      <div besideTabs class="vfields">
        <label class="vfield"><span>Who</span>
          <select aria-label="Who" (change)="who.set($any($event.target).value)">
            <option value="" [selected]="!who()">Everyone</option>
            <option value="resident" [selected]="who() === 'resident'">Residents</option>
            <option value="system" [selected]="who() === 'system'">The system</option>
            @if (people().length) {
              <optgroup label="Staff">@for (p of people(); track p[0]) { <option [value]="p[0]" [selected]="p[0] === who()">{{ p[1] }}</option> }</optgroup>
            }
          </select>
        </label>
        @if (show() !== 'files') {
          <label class="vfield"><span>Record</span>
            <select aria-label="Record type" (change)="setRecord($any($event.target).value)">
              <option value="" [selected]="!record()">All</option>
              @for (g of groups; track g.label) {
                <optgroup [label]="g.label">@for (c of g.choices; track c.value) { <option [value]="c.value" [selected]="c.value === record()">{{ c.label }}</option> }</optgroup>
              }
            </select>
          </label>
        }
        @if (filtered()) { <button type="button" class="btn small" (click)="clear()">Clear</button> }
      </div>
    </app-page-frame>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-label="What was done" [attr.aria-busy]="log.loading()">
      @if (findable()) {
        <form class="srch" role="search" (submit)="find($event, box.value)">
          <app-icon name="search" [size]="16" /><input #box type="search" aria-label="Find a record by its number" placeholder="Number of a resident, request or payment" autocomplete="off" />
        </form>
      }
      @if (unknownRecord()) { <p class="note" role="status">The link asked for a kind of record that the log does not have. You see all records.</p> }
      @if (log.denied()) {
        <p class="note warn" role="status">{{ log.denied() }}</p>
      } @else {
        <app-list-state [loading]="log.loading()" [error]="log.failure()" [count]="rows().length" what="entries" [empty]="nothing()" [hint]="nothingHint()" [icon]="filtered() ? 'search' : 'inbox'" (retry)="again()" />
      }
      @if (rows().length) {
        <div class="rows" [class.wait]="stale()">
          @for (d of days(); track d.day) {
            <h2 class="day">{{ d.label }}</h2>
            <ol class="log">
              @for (x of d.rows; track x.e.id) {
                <li [class.look]="x.look" [class.opens]="!!x.history">
                  <span class="at">{{ x.time }}</span>
                  <div class="what">
                    <span class="said">{{ x.says }}</span>
                    @if (x.times) { <span class="small">{{ x.times }}</span> }
                    @if (x.record; as r) {
                      @if (r.link) { <a class="rec" [routerLink]="r.link" [queryParams]="r.query">{{ r.text }}</a> } @else { <span class="rec">{{ r.text }}</span> }
                      @if (r.kind) { <span class="small">{{ r.kind }}</span> }
                    }
                  </div>
                  <div class="who">
                    <span>{{ x.who }}</span>
                    @if (x.small) { <span class="small">{{ x.small }}</span> }
                  </div>
                  @if (x.history; as h) { <a class="go" [routerLink]="h.link" [queryParams]="h.query" title="History" [attr.aria-label]="'History: ' + x.about"><app-icon name="chevron" [size]="16" /></a> }
                </li>
              }
            </ol>
          }
        </div>
        @if (log.page() || log.hasNext() || log.paused()) {
          <div class="foot">
            @if (log.paused() && !log.loading()) { <span class="small">Looked back to {{ log.lookedTo() }}.</span><button type="button" class="btn small" (click)="log.further()">Look further back</button> }
            <app-cursor-pager [page]="log.page()" [hasNext]="log.hasNext()" [total]="null" [size]="log.size" [busy]="log.loading()" label="Pages of the audit log" (prev)="prev()" (next)="next()" />
          </div>
        }
      } @else if (settled() && (log.paused() || looksToo())) {
        <div class="after">
          @if (log.paused()) { <button type="button" class="btn small" (click)="log.further()">Look further back</button> }
          @if (looksToo()) { <button type="button" class="btn small" (click)="setShow('all')">Show views too</button> }
        </div>
      }
      <span class="sr-only" role="status">{{ log.loading() && rows().length ? 'Reading…' : '' }}</span>
    </section>
  `,
  styles:
    LIST_STYLES +
    ROW_FILTER_CSS +
    AUDIT_ROWS +
    `.note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .quick { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-right: auto; min-width: 0; }
    .vfield input { min-height: calc(var(--ctl-sm) - var(--s-1)); padding: 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-weight: 500; } .vfield input:focus { outline: none; }
    app-list-state:empty { display: none; }
    .after { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--s-2); }`,
})
export class LiveAuditLog {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly place = inject(AuditPlace);
  protected readonly clock = inject(Clock);
  readonly tab = tabByKey('access')!;
  readonly groups = RECORD_CHOICES;

  // ---- What is chosen; all of it stays in the address (L15) ----
  readonly show = signal<AuditShow>('changes');
  /** '' for everyone, 'resident', 'system', or a staff member's person id. */
  readonly who = signal('');
  /** One choice of the Record box, '' for all. `?record=coordination_contact` opens the log already narrowed. */
  readonly record = signal('');
  readonly from = signal('');
  readonly to = signal('');
  /** An old or mistyped link asked for a kind of record the log doesn't have (L33). */
  readonly unknownRecord = signal(false);
  protected readonly datesOpen = signal(false);

  private readonly ask = computed<AuditAsk>(
    () => {
      const show = this.show(),
        a = this.from(),
        b = this.to();
      // The days typed the wrong way round: the earlier one is the first.
      const [from, to] = a && b && a > b ? [b, a] : [a, b];
      return { show, who: this.who(), kinds: show === 'files' ? [] : (recordChoice(this.record())?.kinds ?? []), from, to };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly key = computed(() => JSON.stringify([this.access.current().id, this.ask()]));
  private readonly address = computed<Record<string, string | null>>(() => ({
    show: this.show() === 'changes' ? null : this.show(),
    who: this.who() || null,
    record: (this.show() !== 'files' && this.record()) || null,
    from: this.from() || null,
    to: this.to() || null,
    page: this.log.page() ? String(this.log.page() + 1) : null,
  }));
  readonly filtered = computed(() => {
    const a = this.ask();
    return a.show !== 'changes' || !!a.who || !!a.kinds.length || !!a.from || !!a.to;
  });
  protected readonly quick = computed(() => {
    const today = this.clock.today(),
      before = (days: number) => manilaDay((instant(today) ?? 0) - days * DAY_MS);
    return [
      { key: 'today', label: 'Today', from: today, to: today },
      { key: 'yesterday', label: 'Yesterday', from: before(1), to: before(1) },
      { key: 'week', label: 'Last 7 days', from: before(6), to: today },
    ].map((q) => ({ ...q, on: q.from === this.from() && q.to === this.to() }));
  });
  protected readonly customDays = computed(() => !!(this.from() || this.to()) && !this.quick().some((q) => q.on));
  protected readonly datesShown = computed(() => this.datesOpen() || this.customDays());

  // ---- What was read ----
  protected readonly log = new AuditReader<AuditLine>(this.api, this.place, PAGE, foldRepeats);
  readonly rows = computed<Row[]>(() => {
    const names = this.names(),
      me = this.access.current();
    return this.log.shown().map((line) => this.row(line, names, me));
  });
  readonly days = computed(() => byDay(this.rows(), (x) => x.e.at, this.clock.today()));
  protected readonly settled = computed(() => !this.log.loading() && !this.log.error() && !this.log.denied());
  protected readonly looksToo = computed(() => this.show() === 'changes' && !!this.log.read()?.looks);
  /** The rows on screen belong to the choice before this one, which is being read. */
  protected readonly stale = computed(() => this.log.loading() && !!this.log.read() && this.log.read()?.ask !== this.ask());
  /** The server finds a record by its number (26 Dec 2026). */
  protected readonly findable = computed(() => !!this.log.read()?.known?.has('number'));
  /** L10: an empty list says for whom, for what and for which days nothing was found, never that the log is empty. */
  protected readonly nothing = computed(() => {
    if (this.log.paused()) return `Nothing found yet, looking back to ${this.log.lookedTo()}.`;
    if (!this.filtered() && !this.looksToo()) return 'Nothing recorded yet.';
    const { show, who, kinds, from, to } = this.ask();
    const names = [OTHERS[who] ?? this.nameOf(who), kinds.length ? (recordChoice(kinds[0])?.label ?? '') : ''].filter(Boolean);
    const days =
      from && to
        ? from === to
          ? ` on ${fmtDate(from)}`
          : ` from ${fmtDate(from)} to ${fmtDate(to)}`
        : from
          ? ` since ${fmtDate(from)}`
          : to
            ? ` up to ${fmtDate(to)}`
            : '';
    return FOUND[show] + (names.length ? ` for ${listed(names)}` : '') + days + '.';
  });
  protected readonly nothingHint = computed(() =>
    this.looksToo()
      ? 'There are entries of people who only looked at something.'
      : this.filtered() && !this.log.paused()
        ? 'Choose other days, another person or another record, or press Clear.'
        : '',
  );

  /** Flow 4 (17 Dec 2026): staff and contact names, read once when this person may see them, so entries name who and what. */
  private readonly names = signal<AuditNames>({ people: new Map(), contacts: new Map() });
  /** Names met in the log: people without an account now, or everyone when the reader can't open Admin users (L16). */
  private readonly met = signal<ReadonlyMap<string, string>>(new Map());
  readonly people = computed(() => {
    const { people, staffComplete } = this.names(),
      all = new Map(people);
    for (const [id, name] of this.met()) if (!all.has(id)) all.set(id, staffComplete ? `${name} (account deleted)` : name);
    const who = this.who();
    if (who && !OTHERS[who] && !all.has(who)) all.set(who, 'One staff member');
    return [...all].sort((a, b) => a[1].localeCompare(b[1]));
  });
  private nameOf(id: string): string {
    return id ? (this.people().find((p) => p[0] === id)?.[1] ?? '') : '';
  }

  private started = false;
  private contactsRead = false;

  constructor() {
    const back = cameBack(this.router);
    this.take(inject(ActivatedRoute).snapshot.queryParamMap);
    keepInAddress(
      () => this.address(),
      (q) => this.take(q),
    );
    effect(() => {
      this.key();
      untracked(() => this.start(back));
    });
    const person = computed(() => this.access.current().id);
    effect(() => {
      person();
      untracked(() => void this.readNames());
    });
    effect(() => {
      // L32: reading the contacts is a line in this log itself, so only when an entry needs a contact's name.
      if (this.log.shown().some((l) => l.e.entity === 'coordination_contact' && !l.e.record?.label))
        untracked(() => void this.readContacts());
    });
    effect(() => {
      const r = this.log.read();
      if (r) untracked(() => this.meet(r));
    });
    inject(DestroyRef).onDestroy(() => {
      this.log.stop();
      const r = this.log.read(),
        address = Object.entries(this.address()).filter((x): x is [string, string] => x[1] !== null);
      this.place.leave(this.key(), r?.ask === this.ask() ? r : null, this.log.readAt(), this.log.page(), Object.fromEntries(address));
    });
  }

  /** What an address asks for. */
  private take(q: ParamMap) {
    const record = q.get('record') ?? '',
      choice = recordChoice(record),
      page = Number(q.get('page'));
    this.setShow(q.get('show') ?? '');
    this.who.set(q.get('who') ?? '');
    this.record.set(choice?.value ?? '');
    this.unknownRecord.set(!!record && !choice);
    this.from.set(this.day(q.get('from')));
    this.to.set(this.day(q.get('to')));
    this.log.page.set(Number.isInteger(page) && page > 1 ? page - 1 : 0);
  }
  protected day(v: string | null): string {
    return realDate(v) ? v : '';
  }
  protected setShow(v: string) {
    this.show.set(v === 'all' || v === 'files' ? v : 'changes');
  }
  /** A quick choice pressed again is off again. */
  protected toggleShow(v: AuditShow) {
    this.setShow(this.show() === v ? 'changes' : v);
  }
  protected setRecord(v: string) {
    this.unknownRecord.set(false);
    this.record.set(v);
  }
  protected pickDays(q: { from: string; to: string; on: boolean }) {
    this.from.set(q.on ? '' : q.from);
    this.to.set(q.on ? '' : q.to);
    this.datesOpen.set(false);
  }
  protected toggleDates() {
    const shown = this.datesShown();
    if (shown && this.customDays()) {
      this.from.set('');
      this.to.set('');
    }
    this.datesOpen.set(!shown);
  }
  clear() {
    this.show.set('changes');
    this.who.set('');
    this.setRecord('');
    this.from.set('');
    this.to.set('');
    this.datesOpen.set(false);
  }
  /** A number typed in the box opens the history of that record. */
  protected find(event: Event, typed: string) {
    event.preventDefault();
    const number = typed.trim();
    if (number) void this.router.navigate(['/access/audit-log/history'], { queryParams: { number } });
  }

  /** Another choice, another person, or the page opens: from the newest entry, or as it was left for a record (L15). */
  private start(back: boolean) {
    const first = !this.started;
    this.started = true;
    const kept = first && back ? this.place.back(this.key()) : null;
    if (kept) return this.log.restore({ ...kept.read, ask: this.ask() }, kept.at, kept.page);
    if (first) this.log.start(this.ask());
    else this.refresh();
  }
  refresh() {
    this.log.refresh(this.ask());
  }
  again() {
    this.log.again(this.ask());
  }
  next() {
    this.log.next();
  }
  prev() {
    this.log.prev();
  }
  private meet(r: AuditRead) {
    const met = new Map(this.met());
    for (const e of r.rows) if (e.actor_person_id) met.set(e.actor_person_id, actorName(e));
    this.met.set(met);
  }

  private async readNames() {
    const me = this.access.current();
    const [people, roles] = await Promise.all([
      // Every staff member, not just the first page, so the Who filter lists them all.
      canOpenSub(me, 'access', 'admin-users') ? readStaffNames(this.api) : null,
      readRoleKeys(this.api, me),
    ]);
    if (me.id !== this.access.current().id) return;
    this.names.update((n) => ({ ...n, people: people?.people ?? new Map(), staffComplete: people?.complete ?? false, roles }));
  }
  private async readContacts() {
    if (this.contactsRead || !canOpenSub(this.access.current(), 'sakuna', 'coordination-directory')) return;
    this.contactsRead = true;
    const contacts = await this.api
      .get<{ items: { id: string; state: { data: { name: string } } }[] }>('/staff/coordination-contacts', { query: { limit: 50 } })
      .catch(() => null);
    if (contacts) this.names.update((n) => ({ ...n, contacts: new Map(contacts.items.map((c) => [c.id, c.state.data.name] as const)) }));
  }

  /** Where a line leads: its record's history (an emergency contact's own history page keeps Put back). */
  history(e: AuditEntry, me = this.access.current()): { link: string[]; query: Record<string, string> } | null {
    const of = historyOf(e);
    if (!of) return null;
    // Only someone who may read the contact's own audit gets its page; anyone else gets this log's history of it.
    if (of.entity === 'coordination_contact' && auditLinkOpens(me, '/access/audit-log/operational'))
      return { link: ['/access/audit-log/operational'], query: { contact: of.id } };
    // Not whose record it is: a name never goes into an address. The history reads it itself.
    return { link: ['/access/audit-log/history'], query: { entity: of.entity, id: of.id } };
  }
  private row({ e, times, since, steps }: AuditLine, names: AuditNames, me: Person): Row {
    const says = auditSentence(e, names),
      r = auditRecord(e, names),
      link = r.link && auditLinkOpens(me, r.link) ? r.link : null,
      // A person's offices, contacts and reviews open the person's page.
      kind = recordKind(e, r.text) && (link === '/access/admin-users' ? AUDIT_RECORDS['staff_user'] : recordKind(e, r.text)),
      // The sentence names the record already: the link says what kind it is instead of the name again.
      said = says.includes(r.text);
    return {
      e,
      time: timeOfDay(e.at),
      says,
      times:
        times > 1
          ? `${times} times, ${timeRange(since, e.at)}`
          : steps.length
            ? `${steps.length} more ${steps.length === 1 ? 'step' : 'steps'}`
            : '',
      look: isView(e.action),
      // Without a link, a record that is only its kind, or is named already, says nothing more.
      record:
        link || (isNamed(e, r.text) && !said) ? { text: said && kind ? kind : r.text, kind: said ? '' : kind, link, query: r.query } : null,
      who: actorName(e),
      small: actorSmall(e),
      about: r.text,
      history: this.history(e, me),
    };
  }
}
