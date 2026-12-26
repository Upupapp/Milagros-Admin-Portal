import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { ApiClient } from '../../core/api-client';
import { listed } from '../../core/audit-fields';
import {
  AuditEntry,
  AuditLine,
  AuditNames,
  AuditRef,
  actorLabel,
  actorName,
  actorSmall,
  auditLinkOpens,
  auditRecord,
  auditSentence,
  entryRecord,
  foldRepeats,
  historyOf,
  isNamed,
  isView,
  recordInside,
  recordKind,
  recordLabel,
} from '../../core/audit-labels';
import { Clock } from '../../core/clock';
import { manilaDay, timeOfDay } from '../../core/dates';
import { BarangayIds } from '../../core/incident-register-api';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { AUDIT_ROWS, AuditAsk, AuditPlace, AuditReader, byDay, pageBefore } from './audit-read';
import { Change, NONE, entryLines } from './audit-values';
import { timeRange } from './contact-timeline';
import { AsOf, CursorPager, LIST_STYLES, ListState, readRoleKeys, readStaffNames } from './live-bits';

/** Lines on a page: a change can have several lines of its own under it. */
const PAGE = 10;
/** Under one entry before "Show all": this many details, and this many names in a detail. */
const FEW = 6;

/** A line of the history: a change, or who only looked between two changes of one day. */
export type HistoryItem = { kind: 'entry'; at: string; line: AuditLine } | { kind: 'views'; at: string; key: string; lines: AuditLine[] };

/** The same look by the same person in one stretch is one line, however long the pauses: "7 times, 7:07–7:13 PM" (W54). */
function sameLooks(lines: readonly AuditLine[]): AuditLine[] {
  const looks = new Map<string, AuditLine>();
  for (const l of lines) {
    const { action, entity, entity_id, actor_user_id, actor_name, viewing_as_person_id, after } = l.e;
    const key = JSON.stringify([action, entity, entity_id, actor_user_id, actor_name, viewing_as_person_id, after ?? null]),
      same = looks.get(key);
    looks.set(key, same ? { ...same, times: same.times + l.times, since: l.since } : l);
  }
  return [...looks.values()];
}
/** Every change by itself; the looks between two changes of one day fold into one line while views are hidden. */
export function historyItems(rows: readonly AuditEntry[], hideViews: boolean): HistoryItem[] {
  const out: HistoryItem[] = [];
  let views: AuditLine[] = [];
  const flush = () => {
    const lines = sameLooks(views);
    if (hideViews && lines.length) out.push({ kind: 'views', at: views[0].e.at, key: views[0].e.id, lines });
    else out.push(...lines.map((line) => ({ kind: 'entry' as const, at: line.e.at, line })));
    views = [];
  };
  for (const line of foldRepeats(rows)) {
    const look = isView(line.e.action);
    if (views.length && (!look || manilaDay(views[0].e.at) !== manilaDay(line.e.at))) flush();
    if (look) views.push(line);
    else out.push({ kind: 'entry', at: line.e.at, line });
  }
  flush();
  return out;
}

/** A detail of a change as the page shows it. */
interface Detail {
  label: string;
  sign: string;
  /** What it was, when that is known; `text` is what it is now. */
  was: string;
  text: string;
}
interface Row {
  kind: 'entry';
  key: string;
  at: string;
  time: string;
  look: boolean;
  says: string;
  times: string;
  /** Another record than the one of this page: a request of this resident. */
  record: { text: string; kind: string; link: string | null; query: Record<string, string> | null } | null;
  who: string;
  small: string;
  details: Detail[];
  /** How many details "Show all" adds; 0 when all of it is there. */
  more: number;
  open: boolean;
}
interface Fold {
  kind: 'views';
  key: string;
  at: string;
  time: string;
  text: string;
  range: string;
  who: string;
  open: boolean;
}
/** The record itself as an entry, so its name and its page come from the same words as in the rows. */
const asEntry = (r: AuditRef): AuditEntry => ({
  id: '',
  at: '',
  actor_user_id: null,
  actor_person_id: null,
  actor_name: null,
  viewing_as_person_id: null,
  viewing_as_name: null,
  actor_label: null,
  action: '',
  entity: r.entity,
  entity_id: r.id,
  request_id: null,
  entity_deleted: !r.exists,
  record: r,
});

/**
 * Access control › Audit log › a line (owner, 18 Dec 2026): the history of that one record, newest first, day by day, in
 * the same rows as the log: what happened, who did it, when, and under it only what is different now. Views fold into one
 * line ("3 views hidden") that Show opens. From the server of 26 Dec 2026 on it holds everything about the record: a
 * resident's address, who opened their ID photo, their requests. Read only.
 *
 * `?entity=…&id=…` opens it from a line or from the record's own page, `?number=…` from the number typed in the log.
 */
@Component({
  selector: 'app-record-history',
  imports: [PageFrame, ListState, AsOf, CursorPager, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="audit-log" [title]="title()" [live]="true" desc="Every change, who made it and when, newest first." [backTo]="back">
      <div besideTabs class="vfields">
        @if (asked()) {
          <label class="switch"><input type="checkbox" role="switch" [checked]="hideViews()" (change)="setHide($any($event.target).checked)" /><span class="track" aria-hidden="true"></span>Hide views</label>
          @if (open(); as o) { <a class="btn small" [routerLink]="o.link" [queryParams]="o.query">{{ o.label }}</a> }
          <app-as-of [at]="log.readAt()" [busy]="log.loading()" label="Refresh the history" (again)="refresh()" />
        }
      </div>
    </app-page-frame>
    <section class="card stack" style="gap: var(--s-2)" aria-label="What was done" [attr.aria-busy]="log.loading()">
      @if (!asked()) {
        <p class="note" role="status">Open a record from the Audit log to see its history.</p>
      } @else if (log.denied()) {
        <p class="note warn" role="status">{{ log.denied() }}</p>
      } @else {
        <app-list-state [loading]="log.loading()" [error]="log.failure()" [count]="items().length" what="the history" [empty]="nothing()" [hint]="nothingHint()" [icon]="number() ? 'search' : 'inbox'" (retry)="again()" />
      }
      @if (items().length) {
        <div class="rows">
          @for (d of days(); track d.day) {
            <h2 class="day">{{ d.label }}</h2>
            <ol class="log hist">
              @for (x of d.rows; track x.kind + x.key) {
                @if (x.kind === 'views') {
                  <li class="look">
                    <span class="at">{{ x.time }}</span>
                    <div class="what"><span class="said">{{ x.text }}</span><span class="small">{{ x.range }}</span><button type="button" class="lnk" [attr.aria-expanded]="x.open" (click)="toggle(x.key)">{{ x.open ? 'Hide' : 'Show' }}</button></div>
                    <div class="who">{{ x.who }}</div>
                  </li>
                } @else {
                  <li [class.look]="x.look" [class.told]="x.details.length > 0">
                    <span class="at">{{ x.time }}</span>
                    <div class="what">
                      <span class="said">{{ x.says }}</span>
                      @if (x.times) { <span class="small">{{ x.times }}</span> }
                      @if (x.record; as r) {
                        @if (r.link) { <a class="rec" [routerLink]="r.link" [queryParams]="r.query">{{ r.text }}</a> } @else { <span class="rec">{{ r.text }}</span> }
                        @if (r.kind) { <span class="small">{{ r.kind }}</span> }
                      }
                    </div>
                    <div class="who"><span>{{ x.who }}</span>@if (x.small) { <span class="small">{{ x.small }}</span> }</div>
                    @if (x.details.length) {
                      <div class="more">
                        <dl>
                          @for (c of x.details; track $index) {
                            <div [class.add]="c.sign === '+'" [class.gone]="c.sign === '-'"><dt>{{ c.label }}</dt><dd>@if (c.was) {<span class="was">{{ c.was }}</span><span class="to" aria-hidden="true">→</span><span class="sr-only">, now </span>}{{ c.text }}</dd></div>
                          }
                        </dl>
                        @if (x.more) { <button type="button" class="lnk" (click)="toggle(x.key)">Show all</button> } @else if (x.open) { <button type="button" class="lnk" (click)="toggle(x.key)">Show less</button> }
                      </div>
                    }
                  </li>
                }
              }
            </ol>
          }
        </div>
      }
      @if (log.page() || log.hasNext() || (log.paused() && !log.error())) {
        <div class="foot">
          @if (log.paused() && !log.loading()) { @if (items().length) {<span class="small">Looked back to {{ log.lookedTo() }}.</span>}<button type="button" class="btn small" (click)="log.further()">Look further back</button> }
          <app-cursor-pager [page]="log.page()" [hasNext]="log.hasNext()" [total]="null" [size]="log.size" [busy]="log.loading()" label="Pages of the history" (prev)="log.prev()" (next)="log.next()" />
        </div>
      }
      <span class="sr-only" role="status">{{ log.loading() && items().length ? 'Reading…' : '' }}</span>
    </section>
  `,
  styles:
    LIST_STYLES +
    AUDIT_ROWS +
    `.note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    app-list-state:empty { display: none; }
    .hist > li { grid-template: 'at what who' auto 'at more more' auto / 4rem minmax(0, 1fr) minmax(0, 12rem); }
    .hist > li.told { padding-block: var(--s-2); }
    .more { grid-area: more; min-width: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--slate-50); }
    .more dl { display: flex; flex-direction: column; gap: var(--s-1); margin: 0; }
    .more dl > div { display: grid; grid-template-columns: minmax(0, 11rem) minmax(0, 1fr); gap: var(--s-0) var(--s-3); }
    .more dt { color: var(--slate); } .more dd { margin: 0; color: var(--ink); font-weight: 500; overflow-wrap: anywhere; }
    .add dt::before, .gone dt::before { display: inline-block; width: var(--s-4); font-weight: 600; }
    .add dt::before { content: '+'; color: var(--brand-700); } .gone dt::before { content: '−'; color: var(--rose); }
    .was { color: var(--slate); font-weight: 400; } .to { margin: 0 var(--s-2); color: var(--muted); font-weight: 400; }
    .lnk { padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; cursor: pointer; } .lnk:hover { text-decoration: underline; }
    .more .lnk { margin-top: var(--s-1); }
    /* Room for a finger around "Show" that doesn't push the lines apart. */
    @media (pointer: coarse) { .lnk { position: relative; } .lnk::after { content: ''; position: absolute; inset: calc(-1 * var(--s-3)) calc(-1 * var(--s-2)); } }
    @container log (max-width: 52rem) { .hist > li { grid-template: 'at what' auto 'at who' auto 'at more' auto / 4rem minmax(0, 1fr); } }
    @container log (max-width: 34rem) {
      .hist > li { grid-template: 'what what' auto 'at who' auto 'more more' auto / max-content minmax(0, 1fr); }
      .more dl { gap: var(--s-2); } .more dl > div { grid-template-columns: minmax(0, 1fr); }
    }`,
})
export class RecordHistoryPage {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly place = inject(AuditPlace);
  private readonly barangays = inject(BarangayIds);
  private readonly today = inject(Clock).today;
  readonly tab = tabByKey('access')!;
  /** Back to the log as it was left, its choices with it, when this page was opened from it. */
  readonly back = {
    label: 'Audit log',
    link: '/access/audit-log',
    query: /^\/access\/audit-log(?:[?#]|$)/.test(pageBefore(inject(Router))) ? this.place.query : undefined,
  };

  // ---- Whose history ----
  private readonly entity = signal('');
  private readonly id = signal('');
  readonly number = signal('');
  /** An older link named the record in its address. */
  private readonly given = signal('');
  readonly asked = computed(() => !!this.number() || (!!this.entity() && !!this.id()));
  private readonly ask = computed<AuditAsk>(
    () => ({
      show: 'all',
      who: '',
      kinds: [],
      from: '',
      to: '',
      about: this.number() ? { number: this.number() } : { entity: this.entity(), id: this.id() },
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  // ---- What was read ----
  readonly hideViews = signal(true);
  protected readonly log = new AuditReader<HistoryItem>(this.api, this.place, PAGE, (rows) => historyItems(rows, this.hideViews()));
  /** Lines that were opened: all details of a change, or the views in between. */
  private readonly opened = signal<ReadonlySet<string>>(new Set());
  private readonly names = signal<AuditNames>({ people: new Map(), contacts: new Map() });

  /** The record as the server knows it now, else as the address asks for it. */
  private readonly of = computed(() => {
    const about = this.log.read()?.about;
    return about ? { entity: about.entity, id: about.id } : { entity: this.entity(), id: this.id() };
  });
  /** What can name and open the record: the server's word on it, then its entries, the newest first. */
  private readonly sources = computed(() => {
    const r = this.log.read(),
      of = this.of();
    const own = (r?.rows ?? []).filter((e) => {
      const h = historyOf(e);
      return h?.entity === of.entity && h.id === of.id;
    });
    return [...(r?.about ? [asEntry(r.about)] : []), ...own];
  });
  /** From the newest change that names it: a change to a person's sections doesn't carry their name. */
  readonly title = computed(() => {
    const { entity } = this.of();
    if (!entity) return 'History';
    const kind = recordLabel(entity),
      named = this.sources()
        .map((e) => auditRecord(e, this.names()).text)
        .find((text) => text !== kind);
    const name = named ?? this.given();
    if (!name) return `History of this ${recordInside(entity)}`;
    return 'History of ' + (name.startsWith(kind + ' of ') ? `the ${recordInside(entity)}${name.slice(kind.length)}` : name);
  });
  /** The record itself, where this person can open it and it is still there. */
  readonly open = computed(() => {
    const me = this.access.current(),
      sources = this.sources();
    if (!sources.length || (sources[0].entity_deleted ?? entryRecord(sources[0]).gone)) return null;
    const where = sources.map((e) => auditRecord(e, this.names())).find((r) => r.link && auditLinkOpens(me, r.link));
    const { entity } = this.of();
    const label = entity === 'staff_user' ? 'Open their page' : entity === 'role' ? 'Open the role' : 'Open the record';
    return where?.link ? { link: where.link, query: where.query, label } : null;
  });

  readonly items = computed<(Row | Fold)[]>(() => {
    const opened = this.opened();
    return this.log.shown().flatMap((x): (Row | Fold)[] => {
      if (x.kind === 'entry') return [this.row(x.line, opened)];
      const open = opened.has(x.key);
      return [this.fold(x.lines, x.key, open), ...(open ? x.lines.map((l) => this.row(l, opened)) : [])];
    });
  });
  readonly days = computed(() => byDay(this.items(), (x) => x.at, this.today()));
  /** Asked for by a number the server doesn't look for yet. */
  private readonly tooEarly = computed(() => !!this.number() && !!this.log.read() && !this.log.read()!.known?.has('number'));
  protected readonly nothing = computed(() => {
    if (this.tooEarly()) return 'Records can’t be found by their number yet.';
    if (this.number() && this.log.read()?.about === null) return `No record has the number ${this.number()}.`;
    return this.log.paused() ? `Nothing found yet, looking back to ${this.log.lookedTo()}.` : 'Nothing recorded yet.';
  });
  protected readonly nothingHint = computed(() =>
    this.tooEarly()
      ? 'Open the record from the Audit log.'
      : this.number() && this.log.read()?.about === null
        ? 'Check the number, or look for the record in the Audit log.'
        : '',
  );

  constructor() {
    const route = inject(ActivatedRoute);
    this.take(route.snapshot.queryParamMap);
    // An older link named the record in its address: a name doesn't stay there.
    keepInAddress(
      () => ({ name: null }),
      (q) => this.take(q),
    );
    const person = computed(() => this.access.current().id);
    effect(() => {
      this.ask();
      person();
      untracked(() => {
        this.opened.set(new Set());
        if (this.asked()) this.refresh();
        else this.log.stop();
      });
    });
    // A role's history offers "Open the role" only while the role is still there (live test, 19 Dec 2026).
    const role = computed(() => this.of().entity === 'role');
    effect(() => {
      person();
      const ofRole = role();
      untracked(() => void this.readNames(ofRole));
    });
    effect(() => {
      // Some entries hold a barangay's id only: the names are read once such an entry is on screen.
      if (
        this.log
          .shown()
          .some((x) => x.kind === 'entry' && /"barangay_ids?":\s*(?:"|\[\s*")/.test(JSON.stringify([x.line.e.before, x.line.e.after])))
      )
        untracked(() => void this.readBarangays());
    });
    inject(DestroyRef).onDestroy(() => this.log.stop());
  }
  private take(q: ParamMap) {
    this.number.set((q.get('number') ?? '').trim());
    this.entity.set(q.get('entity') ?? '');
    this.id.set(q.get('id') ?? '');
    this.given.set(q.get('name') ?? '');
  }
  protected setHide(hide: boolean) {
    this.hideViews.set(hide);
    this.log.relist();
  }
  refresh() {
    this.log.refresh(this.ask());
  }
  again() {
    this.log.again(this.ask());
  }
  protected toggle(key: string) {
    this.opened.update((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  private async readNames(role: boolean) {
    const me = this.access.current();
    const [people, roles] = await Promise.all([
      canOpenSub(me, 'access', 'admin-users') ? readStaffNames(this.api) : null,
      role ? readRoleKeys(this.api, me) : undefined,
    ]);
    if (me.id !== this.access.current().id) return;
    this.names.update((n) => ({
      ...n,
      people: people?.people ?? n.people,
      staffComplete: people?.complete ?? n.staffComplete,
      roles: roles ?? n.roles,
    }));
  }
  private async readBarangays() {
    if (this.names().barangays) return;
    const ids = await this.barangays.byName().catch(() => null);
    if (ids) this.names.update((n) => ({ ...n, barangays: new Map([...ids].map(([name, id]) => [id, name] as const)) }));
  }

  private fold(lines: AuditLine[], key: string, open: boolean): Fold {
    const count = (of: AuditLine[]) => of.reduce((n, l) => n + l.times, 0),
      n = count(lines),
      files = count(lines.filter((l) => l.e.action === 'file.url_issue')),
      first = lines.map((l) => l.since).sort()[0],
      people = [...new Set(lines.map((l) => actorLabel(l.e)))];
    return {
      kind: 'views',
      key,
      at: lines[0].e.at,
      time: timeOfDay(lines[0].e.at),
      // Who opened a personal file is asked for by the mayor's office: the folded line says that there are some.
      text: `${n} ${n === 1 ? 'view' : 'views'}${open ? '' : ' hidden'}${files ? `, ${files} of a personal file` : ''}`,
      range: n > 1 ? timeRange(first, lines[0].e.at) : '',
      who: listed(people, 2),
      open,
    };
  }
  private row({ e, times, since, steps }: AuditLine, opened: ReadonlySet<string>): Row {
    const names = this.names(),
      says = auditSentence(e, names),
      open = opened.has(e.id),
      all = entryLines(e, names, says),
      shown = open ? all : all.slice(0, FEW),
      cut = !open && (all.length > FEW || shown.some((c) => (c.names?.length ?? 0) > FEW));
    return {
      kind: 'entry',
      key: e.id,
      at: e.at,
      time: timeOfDay(e.at),
      look: isView(e.action),
      says,
      times:
        times > 1
          ? `${times} times, ${timeRange(since, e.at)}`
          : steps.length
            ? `${steps.length} more ${steps.length === 1 ? 'step' : 'steps'}`
            : '',
      record: this.other(e, names, says),
      who: actorName(e),
      small: actorSmall(e),
      details: shown.map((c) => this.detail(c, open)),
      more: cut ? all.length - shown.length || 1 : 0,
      open: open && (all.length > FEW || all.some((c) => (c.names?.length ?? 0) > FEW)),
    };
  }
  private detail(c: Change, open: boolean): Detail {
    const text = c.note ?? (c.names ? listed(c.names, open ? c.names.length : FEW) : c.after === NONE ? 'Removed' : c.after);
    return { label: c.label, sign: c.sign ?? '', was: c.note || c.names || c.before === NONE ? '' : c.before, text };
  }
  /** Which record a line is about, when it isn't the one of this page. */
  private other(e: AuditEntry, names: AuditNames, says: string): Row['record'] {
    const of = this.of(),
      h = historyOf(e);
    if (!h || (h.entity === of.entity && h.id === of.id)) return null;
    const r = auditRecord(e, names),
      link = r.link && auditLinkOpens(this.access.current(), r.link) ? r.link : null,
      kind = recordKind(e, r.text);
    return link || (isNamed(e, r.text) && !says.includes(r.text)) ? { text: r.text, kind, link, query: r.query } : null;
  }
}
