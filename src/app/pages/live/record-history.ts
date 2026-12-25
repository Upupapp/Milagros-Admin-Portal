import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { ApiClient, describeError } from '../../core/api-client';
import {
  AuditEntry,
  AuditNames,
  actorLabel,
  auditLinkOpens,
  auditRecord,
  auditSentence,
  isView,
  recordLabel,
} from '../../core/audit-labels';
import { fmtDate, manilaDay, timeOfDay } from '../../core/dates';
import { peso } from '../../core/money';
import { TABS, tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { APP_SCREENS } from './content-areas';
import { timeRange } from './contact-timeline';
import { readRoleKeys, readStaffNames } from './live-bits';

interface Change {
  label: string;
  /** Said instead of before → after when the two read the same. */
  note?: string;
  before: string;
  after: string;
}
type Item = { kind: 'entry'; e: AuditEntry; changes: Change[] } | { kind: 'views'; key: string; entries: AuditEntry[] };
interface Day {
  day: string;
  label: string;
  items: Item[];
}

/** Bookkeeping fields that change on every save and say nothing to a reader. */
const QUIET = new Set([
  'customized_at',
  'customizedAt',
  'id',
  'version',
  'created_at',
  'updated_at',
  'revision',
  'etag',
  'person_id',
  'profile_id',
  'key',
  'schema',
  // Codes behind a name the entry already says in words ("Gave … the role MDRRMO staff").
  'role_key',
  'roleKey',
  'actor_user_id',
  'request_id',
]);
/** Field names as the portal says them elsewhere (Admin users, Roles). */
const LABELS: Record<string, string> = {
  tabs: 'What they can do',
  grant: 'What this role can do',
  scope: 'Barangays',
  role: 'Role',
  office_access: 'Offices',
  officeAccess: 'Offices',
  disabled_at: 'Turned off',
  email: 'Email',
  name: 'Name',
  refunded_centavos: 'Refunded',
  refund_ref: 'Refund no.',
  or_number: 'Official Receipt no.',
  ref: 'Payment no.',
  alt: 'Description',
  line_a: 'First line',
  line_b: 'Second line',
  link: 'When tapped',
  tab: 'App tab',
  audience: 'Shown to',
  sort: 'Order',
  shown: 'Shown in the app',
  hours_note: 'Hours note',
  post_title: 'Post',
};
/** Pictures are kept by an ID that says nothing: the change says only that one was added, changed or taken off. */
const PICTURE = /(^|_)(photo|image)_file_id$/;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A saved value in words: lists joined, yes/no, dates as dates, a whole object as how many entries it has. */
export function valueWords(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return key.endsWith('_centavos') ? peso(v) : String(v);
  if (key === 'scope' && v === 'lgu') return 'Whole LGU';
  // Where a banner goes: the app screen's name, as the banner's own page says it.
  if (key === 'link' && typeof v === 'string' && APP_SCREENS[v]) return APP_SCREENS[v];
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}T/.test(v) ? fmtDate(v) + ', ' + timeOfDay(v) : v;
  if (Array.isArray(v)) {
    if (!v.length) return '—';
    if (key === 'office_access' || key === 'officeAccess')
      return v.length === 1 ? 'Set in 1 Sakuna section' : `Set in ${v.length} Sakuna sections`;
    if (v.some((x) => x && typeof x === 'object')) return v.length === 1 ? '1 item' : v.length + ' items';
    return v.map(String).join(', ');
  }
  // Access trees (sections → pages) read as their section names.
  if (key === 'tabs' || key === 'grant') {
    // In the sidebar's order, so the same sections never read as a change (owner, 19 Dec 2026).
    const order = (t: string) => TABS.findIndex((x) => x.key === t);
    const names = Object.keys(obj(v))
      .sort((x, y) => order(x) - order(y))
      .map((t) => tabByKey(t)?.label ?? t);
    return names.length ? names.join(', ') : 'Nothing';
  }
  const n = Object.keys(obj(v)).length;
  return n === 1 ? '1 detail' : n + ' details';
}

/** A value as JSON with every object's keys sorted, so the same value saved in another order is not a change. */
function canonical(v: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sort)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.keys(x as object)
              .sort()
              .map((k) => [k, sort((x as Record<string, unknown>)[k])]),
          )
        : x;
  return JSON.stringify(sort(v));
}

/**
 * App content keeps its words in `live` and `draft` copies: a change to one is told field by field (content-21). Where
 * the entry did not keep the copy before it, each field says only what it became.
 */
function copyChanges(k: 'live' | 'draft', before: unknown, after: unknown): Change[] {
  const a = obj(after);
  if (!Object.keys(a).length)
    return k === 'draft' && Object.keys(obj(before)).length
      ? [{ label: 'Unpublished changes', before: '', after: '', note: 'Discarded' }]
      : [];
  if (Object.keys(obj(before)).length) return changedFields({ before, after });
  return changedFields({ before: Object.fromEntries(Object.keys(a).map((x) => [x, null])), after }).map((c) => ({
    ...c,
    note: c.note ?? c.after,
  }));
}

/** What a change did, field by field: the top-level fields whose value differs before and after. */
export function changedFields(e: Pick<AuditEntry, 'before' | 'after'>): Change[] {
  const b = obj(e.before),
    a = obj(e.after);
  if (!Object.keys(b).length || !Object.keys(a).length) return [];
  const out: Change[] = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (QUIET.has(k) || canonical(b[k] ?? null) === canonical(a[k] ?? null)) continue;
    if (k === 'live' || k === 'draft') {
      out.push(...copyChanges(k, b[k], a[k]));
      continue;
    }
    const label = LABELS[k] ?? plainKey(k.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase());
    if (PICTURE.test(k)) {
      out.push({ label: 'Picture', before: '', after: '', note: !a[k] ? 'Taken off' : b[k] ? 'Changed' : 'Added' });
      continue;
    }
    // The server counts a banner's place from 0; the portal's Order starts at 1.
    const place = k === 'sort' && ('live' in a || 'alt' in a) ? 1 : 0;
    const said = (v: unknown) => valueWords(k, place && typeof v === 'number' ? v + place : v);
    const before = said(b[k]),
      after = said(a[k]);
    // The same sections before and after: say which sections had pages or actions changed, not the same list twice.
    const note =
      before === after && (k === 'tabs' || k === 'grant')
        ? 'Pages or actions changed in ' +
          Object.keys({ ...obj(b[k]), ...obj(a[k]) })
            .filter((t) => canonical(obj(b[k])[t] ?? null) !== canonical(obj(a[k])[t] ?? null))
            .map((t) => tabByKey(t)?.label ?? t)
            .join(', ')
        : undefined;
    out.push({ label: label.charAt(0).toUpperCase() + label.slice(1), before, after, note });
  }
  return out;
}

/**
 * Access control › Audit log › double-click a row (owner, 18 Dec 2026): the history of that one record, newest first,
 * day by day, like an emergency contact's history: what happened, who did it, when, and each changed field old → new.
 * Views fold into one line ("3 views hidden") that Show opens. Read only.
 */
@Component({
  selector: 'app-record-history',
  imports: [PageFrame, RouterLink, Icon],
  template: `
    <app-page-frame [tab]="tab" active="audit-log" title="History" [live]="true" [backTo]="{ label: 'Audit log', link: '/access/audit-log' }"
      [desc]="name() + ': every change, who made it, when, and what changed.'" />
    <section class="card stack" [attr.aria-busy]="loading()">
      <div class="bhead">
        <h2>{{ name() }}</h2>
        <span class="sp"></span>
        <label class="switch"><input type="checkbox" role="switch" [checked]="hideViews()" (change)="hideViews.set($any($event.target).checked)" /><span class="track" aria-hidden="true"></span>Hide views</label>
        @if (open(); as o) { <a class="btn" [routerLink]="o.link" [queryParams]="o.query">{{ entity === 'staff_user' ? 'Open their page' : entity === 'role' ? 'Open the role' : 'Open the record' }}</a> }
      </div>
      @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
      @if (!days().length) { <p class="muted">{{ loading() ? 'Reading the history…' : 'Nothing recorded yet.' }}</p> }
      @for (d of days(); track d.day) {
        <h3 class="day">{{ d.label }}</h3>
        <ol class="tl">
          @for (it of d.items; track it.kind === 'entry' ? it.e.id : it.key) {
            @if (it.kind === 'views') {
              <li class="ev fold">
                <span class="dot" aria-hidden="true"><app-icon name="eye" [size]="14" /></span>
                <div class="body row"><span class="muted">{{ foldText(it.entries) }}</span><button type="button" class="lnk" (click)="show(it.key)">Show</button></div>
              </li>
            } @else {
              <li class="ev">
                <span class="dot" [class.view]="view(it.e)" aria-hidden="true"><app-icon [name]="view(it.e) ? 'eye' : 'edit'" [size]="14" /></span>
                <div class="body">
                  <div class="row"><b>{{ sentence(it.e) }}</b><span class="muted when">{{ time(it.e.at) }}</span></div>
                  <p class="muted by">by {{ who(it.e) }}</p>
                  @if (it.changes.length) {
                    <dl class="changes">@for (c of it.changes; track c.label) { <div><dt>{{ c.label }}</dt><dd>@if (c.note) { {{ c.note }} } @else { <s>{{ c.before }}</s> → {{ c.after }} }</dd></div> }</dl>
                  }
                </div>
              </li>
            }
          }
        </ol>
      }
      @if (next()) { <div class="wrap"><button type="button" class="btn" [disabled]="loading()" (click)="load(true)">{{ loading() ? 'Reading…' : 'Show older' }}</button></div> }
    </section>
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .bhead{display:flex;align-items:center;gap:var(--s-3);flex-wrap:wrap}.bhead h2{margin:0}.sp{flex:1}
    .day{margin:var(--s-2) 0 0;font-size:var(--fs-sm);font-weight:500;color:var(--muted)}
    ol.tl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--s-2)}
    .ev{display:flex;gap:var(--s-3);align-items:flex-start}
    .dot{flex:none;width:28px;height:28px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:var(--brand-wash);color:var(--brand-700)}
    .dot.view,.fold .dot{background:var(--slate-50);color:var(--muted)}
    .body{flex:1;min-width:0;display:flex;flex-direction:column;gap:var(--s-1)}
    .row{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s-3)}
    .by{margin:0;font-size:var(--fs-sm)}.when{white-space:nowrap;font-size:var(--fs-sm)}
    dl.changes{margin:var(--s-1) 0 0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--slate-50);display:flex;flex-direction:column;gap:var(--s-1)}
    dl.changes div{display:grid;grid-template-columns:minmax(120px,180px) 1fr;gap:var(--s-3)}
    dl.changes dt{color:var(--muted)}dl.changes dd{margin:0;overflow-wrap:anywhere}dl.changes s{color:var(--muted)}
    .lnk{border:0;background:none;padding:0;color:var(--brand-700);font-weight:500;cursor:pointer}
    .wrap{display:flex;justify-content:center}`,
  ],
})
export class RecordHistoryPage {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('access')!;
  readonly entity = this.route.snapshot.queryParamMap.get('entity') ?? '';
  readonly id = this.route.snapshot.queryParamMap.get('id') ?? '';
  private readonly given = this.route.snapshot.queryParamMap.get('name') ?? '';
  readonly entries = signal<AuditEntry[]>([]);
  readonly next = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly hideViews = signal(true);
  readonly shown = signal(new Set<string>());
  private readonly names = signal<AuditNames>({ people: new Map(), contacts: new Map() });
  private readonly abort = new AbortController();

  /** From the newest change that names it: a change to a person's sections doesn't carry their name. */
  readonly name = computed(() => {
    const kind = recordLabel(this.entity);
    return (
      this.given ||
      (this.entries()
        .map((e) => auditRecord(e, this.names()).text)
        .find((text) => text !== kind) ??
        kind)
    );
  });
  /** The record itself, where this person can open it. */
  readonly open = computed(() => {
    const first = this.entries()[0];
    const r = first ? auditRecord(first, this.names()) : null;
    if (!r?.link) return null;
    if (!auditLinkOpens(this.access.current(), r.link)) return null;
    return { link: r.link, query: r.query };
  });
  readonly days = computed<Day[]>(() => {
    const out: Day[] = [];
    let views: AuditEntry[] = [];
    let day: Day | null = null;
    const flush = () => {
      if (!views.length || !day) return;
      const key = views[0].id;
      if (this.shown().has(key)) for (const e of views) day.items.push({ kind: 'entry', e, changes: [] });
      else day.items.push({ kind: 'views', key, entries: views });
      views = [];
    };
    for (const e of this.entries()) {
      const d = manilaDay(e.at);
      if (!day || day.day !== d) {
        flush();
        day = { day: d, label: fmtDate(e.at), items: [] };
        out.push(day);
      }
      if (this.hideViews() && isView(e.action)) {
        views.push(e);
        continue;
      }
      flush();
      day.items.push({ kind: 'entry', e, changes: changedFields(e) });
    }
    flush();
    return out;
  });
  readonly view = (e: AuditEntry) => isView(e.action);
  readonly who = actorLabel;
  readonly time = (at: string) => timeOfDay(at);
  readonly sentence = (e: AuditEntry) => auditSentence(e, this.names());
  show(key: string) {
    this.shown.update((s) => new Set([...s, key]));
  }
  foldText(entries: AuditEntry[]) {
    const n = entries.length,
      people = [...new Set(entries.map((e) => actorLabel(e)))].join(', ');
    return `${n} ${n === 1 ? 'view' : 'views'} hidden · ${people} · ${timeRange(entries.at(-1)!.at, entries[0].at)}`;
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    // An older link named the record in its address: a name doesn't stay there.
    keepInAddress(() => ({ name: null }));
    void this.readNames();
    void this.load();
  }
  private async readNames() {
    const me = this.access.current();
    // A role's history offers "Open the role" only while the role is still there (live test, 19 Dec 2026).
    const [people, roles] = await Promise.all([
      canOpenSub(me, 'access', 'admin-users') ? readStaffNames(this.api, this.abort.signal) : null,
      this.entity === 'role' ? readRoleKeys(this.api, me, this.abort.signal) : undefined,
    ]);
    if (!people && !roles) return;
    this.names.set({ people: people?.people ?? new Map(), staffComplete: people?.complete ?? false, contacts: new Map(), roles });
  }
  async load(more = false) {
    if (!this.entity || !this.id) {
      this.error.set('Open a record from the Audit log to see its history.');
      return;
    }
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.get<{ items: AuditEntry[]; next_cursor: string | null }>('/staff/audit-log', {
        query: { entity: this.entity, entity_id: this.id, limit: 50, cursor: more ? (this.next() ?? undefined) : undefined },
        signal: this.abort.signal,
      });
      this.entries.set(more ? [...this.entries(), ...r.items] : r.items);
      this.next.set(r.next_cursor);
    } catch (e) {
      if (!this.abort.signal.aborted) this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }
}
