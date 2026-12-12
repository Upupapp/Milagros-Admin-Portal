import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { AUDIT_RECORDS, AuditEntry, actionLabel, actorLabel, isView, recordLabel } from '../../core/audit-labels';
import { dateTime } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';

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
  imports: [PageFrame, ListState, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="audit-log" title="Audit log" [live]="true"
      desc="Who did what in the portal and the app, newest first. Nothing here can be edited or deleted." />
    <div class="toolbar rise">
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="What to show">
        <button type="button" class="filter" [class.on]="!views()" [attr.aria-pressed]="!views()" (click)="views.set(false)">Changes</button>
        <button type="button" class="filter" [class.on]="views()" [attr.aria-pressed]="views()" (click)="views.set(true)">Changes and views</button>
      </div>
      <label class="pick">Record type
        <select [value]="entity()" (change)="entity.set($any($event.target).value)">
          <option value="">All records</option>
          @for (r of records; track r[0]) { <option [value]="r[0]">{{ r[1] }}</option> }
        </select>
      </label>
    </div>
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
            <tr [class.view]="viewOnly(x)">
              <td class="nowrap">{{ when(x.at) }}</td>
              <td>{{ who(x) }}</td>
              <td>{{ what(x) }}</td>
              <td>
                <details><summary>{{ record(x) }}</summary>
                  <dl class="ref">
                    @if (x.entity_id) { <dt>Record ID</dt><dd>{{ x.entity_id }}</dd> }
                    @if (x.viewing_as_name) { <dt>Access used</dt><dd>{{ x.viewing_as_name }}’s</dd> }
                    @if (x.request_id) { <dt>Reference for support</dt><dd>{{ x.request_id }}</dd> }
                  </dl>
                </details>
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
    .pick { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .pick select { height: var(--ctl-sm); }
    tr.view td { color: var(--muted); }
    details summary { cursor: pointer; }
    .ref { display: grid; grid-template-columns: auto 1fr; gap: var(--s-1) var(--s-2); margin: var(--s-1) 0 0; font-size: var(--fs-xs); color: var(--muted); }
    .ref dd { margin: 0; word-break: break-all; }`,
})
export class LiveAuditLog {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('access')!;
  readonly want = WANT;
  readonly records = Object.entries(AUDIT_RECORDS).sort((a, b) => a[1].localeCompare(b[1]));
  readonly views = signal(false);
  readonly entity = signal('');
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
  readonly what = (x: AuditEntry) => actionLabel(x.action, x.entity);
  readonly record = (x: AuditEntry) => recordLabel(x.entity);
  readonly viewOnly = (x: AuditEntry) => isView(x.action);

  constructor() {
    effect(() => {
      this.access.current();
      this.views();
      this.entity();
      untracked(() => {
        this.trail.set([]);
        this.cursor = null;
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
      entity = this.entity();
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
          query: { limit: views ? WANT : BATCH, cursor: cursor ?? undefined, entity: entity || undefined },
          signal: abort.signal,
        });
        if (!current()) return;
        found.push(...(views ? r.items : r.items.filter((x) => !isView(x.action))));
        cursor = r.next_cursor;
        reads++;
      } while (cursor && found.length < WANT && reads < MAX_READS);
      this.rows.set(found);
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
