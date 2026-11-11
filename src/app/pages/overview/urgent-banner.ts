import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, Person, can, canOpenSub } from '../../core/access';
import { plural } from '../../core/overview';
import { duration } from '../../core/sakuna-analytics-api';
import { waitDays } from '../../core/service-analytics-api';
import { workDestination } from '../live/work-queue';
import { INCIDENT_TYPE_LABELS } from '../../core/incident-register-api';

/** API-DASHBOARDS §4: one item the dashboard points at. */
export interface DashboardItem { kind: 'incident' | 'command_incident' | 'dokyu' | 'tulong' | 'verification'; id: string; ref: string; title: string; barangay: string; status: string; since: string; days_waiting: number; link: string;
  /** v0.7 */ incident_type?: string | null; target_working_days?: number | null; working_days_waiting?: number | null }
export type UrgentCategory = 'safety' | 'overdue' | 'pickup' | 'oldest_open';
export interface UrgentCandidate extends DashboardItem { rank: number; category: UrgentCategory; why: string }
export interface Urgent { rule: string; state: 'has_tasks' | 'all_clear' | 'partial' | 'no_sources'; sources: Record<string, 'available' | 'denied' | 'unavailable'>; candidates: UrgentCandidate[] }
export interface KindFigures { oldest_open?: DashboardItem | null; mark_to_release: number | null; oldest_mark_to_release: DashboardItem | null; overdue: { count: number | null; reason: string | null; oldest: DashboardItem | null } | null }
export interface DashboardExtras {
  incidents?: { unvalidated: number; oldest_unvalidated: DashboardItem | null; newest_unvalidated: DashboardItem | null } | null;
  requests?: Partial<Record<'dokyu' | 'tulong', KindFigures>>;
  verification?: { oldest_waiting: DashboardItem | null } | null;
  urgent?: Urgent | null;
}

const TAG: Record<UrgentCategory, string> = { safety: 'Safety', overdue: 'Overdue', pickup: 'Ready for pickup', oldest_open: 'Oldest open' };
const NOT_MEASURED = "overdue work isn't measured until published processing times are entered";

export interface Link { label: string; commands: string[]; query?: Record<string, string> }
export interface UrgentView {
  state: 'loading' | 'task' | 'all_clear' | 'partial' | 'error' | 'hidden';
  key?: string; tag?: string; headline?: string; detail?: string; why?: string; main?: Link | null; second?: Link | null;
  next?: { text: string; link: Link | null }[]; note?: string; clear?: { body: string; balita: boolean };
}

/** Whether overdue work can be measured anywhere in the person's access (a service has a published time). */
function overdueMeasured(x: DashboardExtras): boolean {
  const kinds = Object.values(x.requests ?? {}).filter((k): k is KindFigures => !!k);
  return kinds.some((k) => k.overdue && k.overdue.reason !== 'NO_PUBLISHED_TIME' && k.overdue.count !== null);
}
/** The record a dashboard item opens (the same route as the work queue's). */
function recordLink(c: DashboardItem): Link | null {
  const d = workDestination({ kind: c.kind, id: c.id, ref: c.ref, title: c.title, who: null, barangay: c.barangay, status: c.status, since: c.since, action: '', link: c.link });
  return d ? { label: c.ref, commands: d.commands, query: d.query } : null;
}
/** QA2-08: "No unvalidated safety reports, overdue work or pickups in your sections.", from the sources the person has. */
function allClearBody(sources: Urgent['sources'], measured: boolean): string {
  const has = (k: string) => sources?.[k] === 'available';
  const parts = [has('safety') ? 'unvalidated safety reports' : '', has('overdue') && measured ? 'overdue work' : '', has('pickup') ? 'pickups' : ''].filter(Boolean);
  const list = parts.length <= 1 ? parts.join('') : parts.slice(0, -1).join(', ') + ' or ' + parts[parts.length - 1];
  const head = list ? 'No ' + list + ' in your sections' : 'Nothing is waiting in your sections';
  return head + (has('overdue') && !measured ? '; ' + NOT_MEASURED : '') + '.';
}
const ago = (iso: string, now: number) => {
  const m = Math.max(0, (now - Date.parse(iso)) / 60_000);
  return Number.isFinite(m) ? (m < 1 ? 'just now' : duration(m) + ' ago') : '';
};

/**
 * The urgent-task banner's content (DB-41, OVERVIEW-SPEC §7.6, Q-47 decided). Candidates come only from the person's
 * own sources, already ranked by the server (safety, overdue, ready for pickup, oldest open; oldest first within a
 * category). The words are the spec's: no causes, no advice, no "handled" state.
 */
export function urgentView(x: DashboardExtras | null, me: Person, o: { loading?: boolean; error?: boolean; now?: number } = {}): UrgentView {
  if (o.loading && !x) return { state: 'loading' };
  if (o.error && !x) return { state: 'error' };
  const u = x?.urgent;
  if (!x || !u || u.state === 'no_sources') return { state: 'hidden' };
  const measured = overdueMeasured(x);
  const unavailable = Object.values(u.sources ?? {}).some((s) => s === 'unavailable');
  const partialNote = 'Some sections could not be read, so this may not be the most urgent task.';
  if (u.state === 'all_clear' && !unavailable) {
    return { state: 'all_clear', clear: {
      body: allClearBody(u.sources, measured),
      balita: canOpenSub(me, 'balita', 'balita-posts') && can(me, 'balita', 'Balita posts', 'Write'),
    } };
  }
  const top = u.candidates[0];
  if (!top) return { state: 'partial', note: partialNote };
  const now = o.now ?? Date.now();
  const kind = top.kind === 'tulong' ? 'tulong' : 'dokyu';
  const figs = x.requests?.[kind];
  let headline = '', detail = '', main: Link | null = null;
  switch (top.category) {
    case 'safety': {
      const n = x.incidents?.unvalidated ?? u.candidates.filter((c) => c.category === 'safety').length;
      headline = plural(n, 'incident report is', 'incident reports are') + ' waiting for validation';
      detail = 'Oldest: ' + [top.ref, top.incident_type ? INCIDENT_TYPE_LABELS[top.incident_type] ?? top.incident_type : top.title, top.barangay, ago(top.since, now)].filter(Boolean).join(' · ');
      main = canOpenSub(me, 'sakuna', 'command-and-response') && top.kind === 'command_incident' ? { label: 'Open command queue', commands: ['/sakuna/command-and-response/queue'] }
        : canOpenSub(me, 'sakuna', 'incident-reports') || canOpenSub(me, 'sakuna', 'command-and-response') ? { label: 'Open incident reports', commands: ['/sakuna/incident-reports'] } : null;
      break;
    }
    case 'overdue': {
      const n = figs?.overdue?.count ?? u.candidates.filter((c) => c.category === 'overdue' && c.kind === top.kind).length;
      headline = plural(n, kind === 'dokyu' ? 'request is' : 'application is', kind === 'dokyu' ? 'requests are' : 'applications are') + ' past ' + (n === 1 ? 'its' : 'their') + ' published processing time';
      detail = 'Oldest: ' + [top.ref, top.title, typeof top.working_days_waiting === 'number' && typeof top.target_working_days === 'number'
        ? plural(top.working_days_waiting, 'working day', 'working days') + ' (published: ' + plural(top.target_working_days, 'working day', 'working days') + ')' : 'waiting ' + waitDays(top.days_waiting)].join(' · ');
      main = kind === 'dokyu' ? (canOpenSub(me, 'dokyu', 'request-queue') ? { label: 'Open request queue', commands: ['/dokyu/request-queue'] } : null)
        : canOpenSub(me, 'tulong', 'applications') ? { label: 'Open applications', commands: ['/tulong/applications'] } : null;
      break;
    }
    case 'pickup': {
      const n = figs?.mark_to_release ?? u.candidates.filter((c) => c.category === 'pickup' && c.kind === top.kind).length;
      headline = plural(n, kind === 'dokyu' ? 'document is' : 'application is', kind === 'dokyu' ? 'documents are' : 'applications are') + ' marked to release';
      detail = 'Longest waiting ' + waitDays(top.days_waiting);
      main = kind === 'dokyu' ? (canOpenSub(me, 'dokyu', 'release-and-pickup') ? { label: 'Open Release & pickup', commands: ['/dokyu/release-and-pickup'] } : null)
        : canOpenSub(me, 'tulong', 'payouts') ? { label: 'Open Payouts', commands: ['/tulong/payouts'] } : null;
      break;
    }
    default:
      headline = top.kind === 'verification' ? 'The oldest waiting verification' : 'The oldest open ' + (top.kind === 'tulong' ? 'application' : 'request');
      detail = [top.title, top.ref, 'waiting ' + waitDays(top.days_waiting)].join(' · ');
  }
  const dest = recordLink(top);
  const second: Link | null = dest ? { ...dest, label: top.category === 'oldest_open' ? 'Open record' : 'Open ' + top.ref } : null;
  if (top.category === 'oldest_open') { main = second; }
  const why: Record<UrgentCategory, string> = {
    safety: 'Why first: safety reports come before all other work.',
    overdue: 'Why first: no safety report is waiting, and these are past their published processing time.',
    pickup: measured ? 'Why first: no safety report or overdue work is waiting.' : 'Why first: no safety report is waiting; ' + NOT_MEASURED + '.',
    oldest_open: measured ? 'Why first: no safety report, overdue work or pickup is waiting.' : 'Why first: no safety report or pickup is waiting; ' + NOT_MEASURED + '.',
  };
  return {
    state: 'task', key: top.kind + ':' + top.id, tag: TAG[top.category], headline, detail, why: why[top.category], main, second: top.category === 'oldest_open' ? null : second,
    next: u.candidates.slice(1, 3).map((c) => ({ text: TAG[c.category] + ': ' + [c.title, c.ref, c.barangay].filter(Boolean).join(' · '), link: recordLink(c) })),
    note: unavailable || u.state === 'partial' ? partialNote : undefined,
  };
}

/**
 * "Most urgent now" (DB-41). The live region announces only when the top task changes, never on a re-read.
 * There is no "mark as handled": the banner moves on when the data does.
 */
@Component({
  selector: 'app-urgent-banner',
  imports: [RouterLink],
  template: `
    <p class="sr-only" aria-live="polite">{{ announced() }}</p>
    @switch (view().state) {
      @case ('loading') { <section class="urgent" aria-label="Most urgent now"><p role="status">Working out the most urgent task…</p></section> }
      @case ('error') { <section class="urgent" aria-label="Most urgent now"><p>Couldn't work out the most urgent task.</p></section> }
      @case ('partial') { <section class="urgent" aria-label="Most urgent now"><h2>Most urgent now</h2><p>{{ view().note }}</p></section> }
      @case ('all_clear') {
        <section class="urgent" aria-labelledby="urgent-h">
          <h2 id="urgent-h"><span lang="msb" class="hamos">Hamos sa Milagros!</span></h2>
          <p class="head">Nothing urgent is waiting</p>
          <p>{{ view().clear!.body }}</p>
          @if (view().clear!.balita) { <p class="wrap acts"><a class="btn light" routerLink="/balita/balita-posts">Post Balita</a><span>A good moment to share news with residents.</span></p> }
        </section>
      }
      @case ('task') {
        <section class="urgent" aria-labelledby="urgent-h">
          <div class="wrap top"><h2 id="urgent-h">Most urgent now</h2><span class="pill plain tag">{{ view().tag }}</span></div>
          <p class="head">{{ view().headline }}</p>
          <p>{{ view().detail }}</p>
          <p class="why">{{ view().why }}</p>
          @if (view().note) { <p class="why">{{ view().note }}</p> }
          <p class="wrap acts">
            @if (view().main; as m) { <a class="btn light" [routerLink]="m.commands" [queryParams]="m.query ?? null">{{ m.label }}</a> }
            @if (view().second; as s) { <a class="btn ghost" [routerLink]="s.commands" [queryParams]="s.query ?? null">{{ s.label }}</a> }
          </p>
          @if (view().next?.length) {
            <div class="next"><h3>Up next</h3><ul>@for (n of view().next!; track n.text) { <li>@if (n.link; as l) { <a [routerLink]="l.commands" [queryParams]="l.query ?? null">{{ n.text }}</a> } @else { {{ n.text }} }</li> }</ul></div>
          }
        </section>
      }
    }
  `,
  styles: `
    .urgent { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-5); border-radius: var(--r-xl); background: var(--brand-700); color: var(--white); box-shadow: var(--shadow-feature); }
    .urgent h2 { font-size: var(--fs-lg); font-weight: 600; } .urgent p { color: var(--brand-100); font-size: var(--fs-md); }
    .urgent .head { color: var(--white); font-size: var(--fs-xl); font-weight: 600; line-height: 1.25; }
    .top { gap: var(--s-2); align-items: center; } .tag { background: var(--on-brand-soft); color: var(--white); }
    .hamos { color: var(--gold-300); font-size: var(--fs-2xl); }
    .why { font-size: var(--fs-sm); }
    .acts { gap: var(--s-2); align-items: center; } .acts span { font-size: var(--fs-sm); }
    .btn.ghost { background: transparent; border-color: var(--on-brand-line); color: var(--white); } .btn.ghost:hover { background: var(--on-brand-soft); }
    .next h3 { font-size: var(--fs-sm); font-weight: 600; color: var(--white); } .next a { color: var(--white); display: inline-flex; min-height: var(--ctl-sm); align-items: center; } .next ul { margin: var(--s-1) 0 0; padding-left: var(--s-4); color: var(--brand-100); font-size: var(--fs-sm); }
    @media (max-width: 480px) { .urgent { padding: var(--s-4); } .acts .btn { flex: 1 1 100%; justify-content: center; } }
  `,
})
export class UrgentBanner {
  private readonly access = inject(AccessService);
  readonly data = input<DashboardExtras | null>(null);
  readonly loading = input(false);
  readonly error = input(false);
  readonly view = computed(() => urgentView(this.data(), this.access.current(), { loading: this.loading(), error: this.error() }));
  /** Said once per top task: a re-read with the same task says nothing new. */
  readonly announced = signal('');
  private lastKey = '';
  constructor() {
    effect(() => {
      const v = this.view();
      const key = v.state === 'task' ? v.key! : v.state;
      if (key === this.lastKey || v.state === 'loading' || v.state === 'hidden') return;
      // The first task on opening the page is not a change; only a new top task is announced.
      const first = this.lastKey === '';
      this.lastKey = key;
      if (first) return;
      untracked(() => this.announced.set(v.state === 'task' ? 'Most urgent now: ' + v.headline + '.' : v.state === 'all_clear' ? 'Nothing urgent is waiting.' : ''));
    });
  }
}
