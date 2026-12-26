import { PlainRecord } from '../plain-record';
import { Component, computed, input, output, signal } from '@angular/core';
import { CoordinationAudit, CoordinationHistory } from '../../core/coordination-api';
import { AuditVerb, ContactNames, FieldChange, auditActor, auditVerb, editChanges } from '../../core/coordination-words';
import { fmtDate, manilaDay, timeOfDay } from '../../core/dates';
import { Icon } from '../../core/ui';

interface Entry {
  a: CoordinationAudit;
  v: AuditVerb;
  name: string;
  role: string;
  time: string;
  changes: FieldChange[];
  /** The changes Put back can undo: a field's newest change only (an older one was changed again since). */
  back: FieldChange[];
}
type Item = { kind: 'entry'; e: Entry } | { kind: 'views'; key: string; entries: Entry[]; open: boolean };
interface Day {
  day: string;
  label: string;
  items: Item[];
}

const at = (a: CoordinationAudit) => Date.parse(a.at) || 0;

/** "12:00–12:01 PM", or "11:59 AM–12:01 PM" across noon; one time when both are the same minute. */
export function timeRange(first: string, last: string): string {
  const a = timeOfDay(first),
    b = timeOfDay(last);
  if (a === b) return a;
  const [ta, pa] = a.split(' '),
    [tb, pb] = b.split(' ');
  return pa === pb ? `${ta}–${tb} ${pb}` : `${a}–${b}`;
}

/**
 * A contact's history as a timeline (owner's board 31 A, 8 Dec 2026): days newest first, a plain verb, who acted and the
 * role they held then, the time, an edit's changed fields before → after, and each entry's raw audit record behind
 * "Everything recorded" (the entry in plain words). With Hide views on, a run of views folds into one line that Show opens.
 */
@Component({
  selector: 'app-contact-timeline',
  imports: [PlainRecord, Icon],
  template: `
    @if (!days().length) {
      @if (failed() && !busy()) {
        <div class="row"><span class="muted">The history could not be read.</span><button type="button" class="btn small" (click)="retry.emit()">Try again</button></div>
      } @else {
        <p class="muted">{{ busy() ? 'Reading the history…' : 'Nothing recorded yet.' }}</p>
      }
    }
    @for (d of days(); track d.day) {
      <h3 class="day">{{ d.label }}</h3>
      <ol class="tl">
        @for (it of d.items; track it.kind === 'entry' ? it.e.a.id : it.key) {
          @if (it.kind === 'views' && !it.open) {
            <li class="ev fold">
              <span class="dot tone-slate" aria-hidden="true"><app-icon name="eye" [size]="14" /></span>
              <div class="body row">
                <span class="muted fold-text">{{ foldText(it.entries) }}</span>
                <button type="button" class="lnk" (click)="toggle(it.key)" [attr.aria-label]="'Show ' + it.entries.length + (it.entries.length === 1 ? ' view' : ' views')">Show</button>
              </div>
            </li>
          } @else {
            @if (it.kind === 'views') {
              <li class="ev fold">
                <span class="dot tone-slate" aria-hidden="true"><app-icon name="eye" [size]="14" /></span>
                <div class="body row">
                  <span class="muted fold-text">{{ it.entries.length }} {{ it.entries.length === 1 ? 'view' : 'views' }} shown</span>
                  <button type="button" class="lnk" (click)="toggle(it.key)">Hide</button>
                </div>
              </li>
            }
            @for (e of listOf(it); track e.a.id) {
              <li class="ev">
                <span [class]="'dot tone-' + e.v.tone" aria-hidden="true"><app-icon [name]="e.v.icon" [size]="14" /></span>
                <div class="body">
                  <div class="row">
                    <b class="verb">{{ e.v.verb }}</b>
                    <span class="who">by <b>{{ e.name }}</b>@if (e.role && e.role !== e.name) { <span class="muted"> · {{ e.role }}</span> }</span>
                    <span class="sp"></span>
                    <span class="muted time">{{ e.time }}</span>
                    <details class="tech">
                      <summary><app-icon name="info" [size]="14" />All details</summary>
                      <app-plain-record [value]="e.a" />
                    </details>
                  </div>
                  @if (e.changes.length) {
                    <div class="change">
                    <dl class="diff">
                      @for (c of e.changes; track c.key) {
                        <div><dt>{{ c.label }}</dt><dd><s>{{ c.before }}</s><span class="arrow" aria-label="changed to"> → </span><span class="after">{{ c.after }}</span></dd></div>
                      }
                    </dl>
                    @if (canPutBack() && e.back.length) {
                      <button type="button" class="btn small" [disabled]="busy()" (click)="putBack.emit({ changes: e.back })">{{ e.back.length === 1 ? 'Put back the old value' : 'Put back the old values' }}</button>
                    }
                    </div>
                  }
                </div>
              </li>
            }
          }
        }
      </ol>
    }
    @if (more()) {
      <div class="foot"><button type="button" class="btn" [disabled]="busy()" (click)="loadMore.emit()">{{ busy() ? 'Loading…' : 'Load more history' }}</button></div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    .day { font-size: var(--fs-xs); font-weight: 500; color: var(--muted); margin: var(--s-1) 0 0; }
    .tl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .ev { position: relative; display: flex; gap: var(--s-3); padding-bottom: var(--s-3); min-width: 0; }
    .ev:not(:last-child)::before { content: ''; position: absolute; left: calc(var(--s-3) - var(--s-0) / 2); top: calc(var(--s-6) + var(--s-1)); bottom: var(--s-1); width: var(--s-0); background: var(--brand-100); }
    .dot { flex: none; width: var(--s-6); height: var(--s-6); border-radius: var(--r-pill); display: inline-flex; align-items: center; justify-content: center; }
    .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); padding-top: var(--s-0); }
    .row { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-1) var(--s-2); min-width: 0; }
    .sp { flex: 1; }
    .verb { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .who { font-size: var(--fs-sm); color: var(--text); } .who b { font-weight: 500; color: var(--ink); }
    .time { font-size: var(--fs-xs); white-space: nowrap; }
    .fold .body { flex-direction: row; align-items: center; }
    .fold-text { font-size: var(--fs-sm); }
    .lnk { margin-left: auto; padding: 0; border: 0; background: transparent; color: var(--brand-700); font: inherit; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .lnk:hover { text-decoration: underline; }
    .diff { margin: 0; display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); }
    .diff div { display: grid; grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr); gap: var(--s-2); font-size: var(--fs-sm); }
    .diff dt { color: var(--muted); } .diff dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .diff s { color: var(--muted); } .arrow { color: var(--muted); } .after { color: var(--ink); font-weight: 500; }
    .tech[open] { flex-basis: 100%; } .tech[open] summary { display: flex; justify-content: flex-end; }
    .tech summary { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); cursor: pointer; list-style: none; }
    .tech summary::-webkit-details-marker { display: none; }
    .tech pre { margin: var(--s-1) 0 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); font-size: var(--fs-xs); white-space: pre-wrap; overflow-wrap: anywhere; }
    .foot { display: flex; justify-content: flex-end; }
    .change { display: flex; align-items: center; gap: var(--s-2); min-width: 0; } .change .diff { flex: 1; min-width: 0; } .change .btn { flex: none; }
  `,
})
export class ContactTimeline {
  /** The contact's audit entries the page read (any order; shown newest first). */
  readonly entries = input<CoordinationAudit[]>([]);
  /** The saved versions the page read, for an edit's before → after. */
  readonly versions = input<CoordinationHistory[]>([]);
  readonly names = input<ContactNames>(new Map());
  readonly hideViews = input(true);
  readonly more = input(false);
  readonly busy = input(false);
  /** The history could not be read: said here with Try again, never as if nothing were recorded (26 Dec 2026). */
  readonly failed = input(false);
  readonly retry = output<void>();
  readonly loadMore = output<void>();
  /** Flow 4 (17 Dec 2026): an edit's changed fields can be put back to what they were, with one press. */
  readonly canPutBack = input(false);
  readonly putBack = output<{ changes: FieldChange[] }>();
  /** Folds of views the person opened, by the id of the fold's newest view. */
  private readonly opened = signal<ReadonlySet<string>>(new Set());

  protected readonly days = computed<Day[]>(() => {
    const versions = this.versions(),
      names = this.names(),
      hide = this.hideViews(),
      opened = this.opened();
    const sorted = [...this.entries()].sort((x, y) => at(y) - at(x) || (x.id < y.id ? 1 : -1));
    const days: Day[] = [];
    // Newest first, so the first change met for a field is its latest: only that one can be put back.
    const changedSince = new Set<string>();
    for (const a of sorted) {
      const v = auditVerb(a.action),
        who = auditActor(a);
      const changes = a.action.endsWith('.edit') || a.action.endsWith('.adopt') ? editChanges(a, versions, names) : [];
      const back = changes.filter((c) => !changedSince.has(c.key));
      for (const c of changes) changedSince.add(c.key);
      const e: Entry = { a, v, name: who.name, role: who.role, time: timeOfDay(a.at), changes, back };
      const day = manilaDay(a.at);
      let d = days.at(-1);
      if (!d || d.day !== day) days.push((d = { day, label: fmtDate(a.at), items: [] }));
      const last = d.items.at(-1);
      if (hide && v.view) {
        if (last?.kind === 'views') last.entries.push(e);
        else d.items.push({ kind: 'views', key: a.id, entries: [e], open: opened.has(a.id) });
      } else d.items.push({ kind: 'entry', e });
    }
    return days;
  });

  /** "4 views hidden · Auditor · 12:00–12:01 PM". */
  protected foldText(entries: Entry[]) {
    const who = [...new Set(entries.map((e) => e.name))].join(', ');
    const range = timeRange(entries.at(-1)!.a.at, entries[0].a.at);
    return `${entries.length} ${entries.length === 1 ? 'view' : 'views'} hidden · ${who} · ${range}`;
  }

  protected toggle(key: string) {
    this.opened.update((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }

  protected listOf(it: Item): Entry[] {
    return it.kind === 'entry' ? [it.e] : it.entries;
  }

  protected json(v: unknown) {
    return JSON.stringify(v, null, 2);
  }
}
