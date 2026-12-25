import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, canOpenSub } from '../../core/access';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { RowOpen } from '../row-open';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import {
  AUDIT_RECORDS,
  AuditEntry,
  AuditNames,
  actorLabel,
  auditLinkOpens,
  auditRecord,
  auditSentence,
  foldRepeats,
  isView,
} from '../../core/audit-labels';
import { dateTime } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState, readRoleKeys, readStaffNames } from './live-bits';

/** Server rows read per request while looking for changes (the log is mostly page views). */
const BATCH = 100;
/** A page shows at least this many entries when there are that many, so it stays about one scroll. */
const WANT = 12;
/** Requests per page before showing what was found, so a quiet stretch never keeps the page loading. */
const MAX_READS = 8;

/**
 * Access control › Audit log in API builds: the server's append-only log (`GET /staff/audit-log`), newest first, in
 * plain words. Read only. "Changes" (the default) leaves out entries that only record someone viewing a list or a
 * record; "Everything" shows them too. A record type narrows the log on the server.
 */
@Component({
  selector: 'app-live-audit-log',
  imports: [PageFrame, ListState, CursorPager, RouterLink, RowOpen],
  template: `
    <app-page-frame [tab]="tab" active="audit-log" title="Audit log" [live]="true"
      desc="Who did what in the portal and the app, newest first. Double-click a row to see that record's whole history.">
      <div besideTabs class="vfields">
        <label class="vfield"><span>Show</span>
          <select aria-label="Show" (change)="views.set($any($event.target).value === 'all')">
            <option value="changes" [selected]="!views()">Changes</option>
            <option value="all" [selected]="views()">Changes and views</option>
          </select>
        </label>
        <label class="vfield"><span>Who</span>
          <select aria-label="Who" (change)="actor.set($any($event.target).value)">
            <option value="">Everyone</option>
            @for (p of people(); track p[0]) { <option [value]="p[0]" [selected]="p[0] === actor()">{{ p[1] }}</option> }
          </select>
        </label>
        <label class="vfield"><span>Record</span>
          <select aria-label="Record type" [value]="entity()" (change)="entity.set($any($event.target).value)">
            <option value="">All records</option>
            @for (r of records; track r[0]) { <option [value]="r[0]" [selected]="r[0] === entity()">{{ r[1] }}</option> }
          </select>
        </label>
      </div>
    </app-page-frame>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="al-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="al-h">{{ views() ? 'Changes and views' : 'Changes' }}</h2>
        <app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="null" [size]="want" [busy]="loading()" label="Pages of the audit log" (prev)="prev()" (next)="more()" />
      </div>
      @if (denied()) {
        <p class="note warn" role="status">{{ denied() }}</p>
      } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" what="entries"
          [empty]="next() ? 'No changes in this stretch of the log. Press Next to look further back.' : 'Nothing recorded yet.'" (retry)="load()" />
      }
      @if (rows().length) {
        <div class="scroll-x"><table class="audit"><caption class="sr-only">Audit log entries, newest first</caption>
          <thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Record</th></tr></thead>
          <tbody>@for (x of rows(); track x.id) {
            <tr [class.view]="viewOnly(x)" [appRowOpen]="history(x)?.link ?? null" [appRowOpenQuery]="history(x)?.query ?? null">
              <td class="nowrap">{{ when(x.at) }}</td>
              <td>{{ who(x) }}</td>
              <td>{{ what(x) }}</td>
              <td>
                @if (record(x); as r) {
                  @if (r.link && canOpen(r.link)) { <a class="lnk" [routerLink]="r.link" [queryParams]="r.query">{{ r.text }}</a> } @else { {{ r.text }} }
                }
              </td>
            </tr>
          }</tbody>
        </table></div>
      }
    </section>
  `,
  styles:
    LIST_STYLES +
    `.note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .nowrap { white-space: nowrap; }
    tr.view td { color: var(--muted); }
    .lnk { color: var(--brand-700); font-weight: 500; text-decoration: none; } .lnk:hover { text-decoration: underline; }`,
})
export class LiveAuditLog {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('access')!;
  readonly want = WANT;
  readonly records = Object.entries(AUDIT_RECORDS).sort((a, b) => a[1].localeCompare(b[1]));
  readonly views = signal(false);
  private readonly route = inject(ActivatedRoute);
  /** ?record=coordination_contact opens the log already narrowed to that kind of record. */
  readonly entity = signal(this.route.snapshot.queryParamMap?.get('record') ?? '');
  /** Common practice: narrow the log to one person's actions. */
  readonly actor = signal('');
  readonly people = computed(() => [...this.names().people].sort((a, b) => a[1].localeCompare(b[1])));
  /** Where a row's double-click goes: its record's history (an emergency contact's own history page keeps Put back). */
  history(x: AuditEntry): { link: string[]; query: Record<string, string> } | null {
    if (!x.entity_id) return null;
    // Only someone who may read the contact's own audit gets its page; anyone else gets this log's history of it.
    if (x.entity === 'coordination_contact' && this.canOpen('/access/audit-log/operational'))
      return { link: ['/access/audit-log/operational'], query: { contact: x.entity_id } };
    // Not whose record it is: a name never goes into an address. The history reads it itself.
    return { link: ['/access/audit-log/history'], query: { entity: x.entity, id: x.entity_id } };
  }
  readonly rows = signal<AuditEntry[]>([]);
  readonly next = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly denied = signal('');
  private readonly trail = signal<(string | null)[]>([]);
  readonly page = computed(() => this.trail().length);
  private cursor: string | null = null;
  private epoch = 0;
  private abort: AbortController | null = null;

  readonly when = (at: string) => dateTime(at);
  readonly who = actorLabel;
  /** Flow 4 (17 Dec 2026): staff and contact names, read once when this person may see them, so entries name who and what. */
  private readonly names = signal<AuditNames>({ people: new Map(), contacts: new Map() });
  private namesRead = false;
  readonly what = (x: AuditEntry) => auditSentence(x, this.names());
  readonly record = (x: AuditEntry) => auditRecord(x, this.names());
  /** A record links only where this person can open it. */
  canOpen(link: string) {
    return auditLinkOpens(this.access.current(), link);
  }
  private async readNames() {
    if (this.namesRead) return;
    this.namesRead = true;
    const me = this.access.current();
    const [people, contacts, roles] = await Promise.all([
      // Every staff member, not just the first page, so the Who filter lists them all.
      canOpenSub(me, 'access', 'admin-users') ? readStaffNames(this.api) : null,
      canOpenSub(me, 'sakuna', 'coordination-directory')
        ? this.api
            .get<{ items: { id: string; state: { data: { name: string } } }[] }>('/staff/coordination-contacts', { query: { limit: 50 } })
            .catch(() => null)
        : null,
      readRoleKeys(this.api, me),
    ]);
    this.names.set({
      people: people?.people ?? new Map(),
      staffComplete: people?.complete ?? false,
      contacts: new Map((contacts?.items ?? []).map((c) => [c.id, c.state.data.name] as const)),
      roles,
    });
  }
  readonly viewOnly = (x: AuditEntry) => isView(x.action);

  constructor() {
    effect(() => {
      this.access.current();
      this.views();
      this.entity();
      this.actor();
      untracked(() => {
        this.trail.set([]);
        this.cursor = null;
        void this.readNames();
        void this.load();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.abort?.abort();
    });
  }

  more() {
    const n = this.next();
    if (!n) return;
    this.trail.update((t) => [...t, this.cursor]);
    this.cursor = n;
    void this.load();
  }
  prev() {
    const t = this.trail();
    if (!t.length) return;
    this.cursor = t[t.length - 1];
    this.trail.set(t.slice(0, -1));
    void this.load();
  }

  /** Reads whole server pages until a page's worth is found (or {@link MAX_READS} reads), so Next continues exactly. */
  async load() {
    this.epoch++;
    this.abort?.abort();
    const epoch = this.epoch,
      owner = this.access.current(),
      views = this.views(),
      entity = this.entity(),
      actor = this.actor();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && owner === this.access.current();
    this.loading.set(true);
    this.error.set('');
    this.denied.set('');
    try {
      const found: AuditEntry[] = [];
      let cursor = this.cursor,
        reads = 0;
      do {
        const r = await this.api.get<{ items: AuditEntry[]; next_cursor: string | null }>('/staff/audit-log', {
          query: {
            limit: views ? WANT : BATCH,
            cursor: cursor ?? undefined,
            entity: entity || undefined,
            actor_person_id: actor || undefined,
          },
          signal: abort.signal,
        });
        if (!current()) return;
        found.push(...(views ? r.items : r.items.filter((x) => !isView(x.action))));
        cursor = r.next_cursor;
        reads++;
      } while (cursor && found.length < WANT && reads < MAX_READS);
      this.rows.set(foldRepeats(found).map((line) => line.e));
      this.next.set(cursor);
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      this.rows.set([]);
      this.next.set(null);
      if (e instanceof ApiError && e.status === 403) this.denied.set('Your access does not include the Audit log. No entries are shown.');
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
}
