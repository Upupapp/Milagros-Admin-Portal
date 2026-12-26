import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, Person, can, canOpenSub } from '../../core/access';
import { plural } from '../../core/overview';
import { duration } from '../../core/sakuna-analytics-api';
import { waitDays } from '../../core/service-analytics-api';
import { workDestination } from '../live/work-queue';
import { INCIDENT_TYPE_LABELS } from '../../core/incident-register-api';
import { NgTemplateOutlet } from '@angular/common';
import { Icon } from '../../core/ui';

/** API-DASHBOARDS §4: one item the dashboard points at. */
export interface DashboardItem {
  kind: 'incident' | 'command_incident' | 'dokyu' | 'tulong' | 'verification';
  id: string;
  ref: string;
  title: string;
  barangay: string;
  status: string;
  since: string;
  days_waiting: number;
  hours_waiting?: number;
  link: string;
  /** v0.7 */ incident_type?: string | null;
  target_working_days?: number | null;
  working_days_waiting?: number | null;
}
export type UrgentCategory = 'safety' | 'overdue' | 'pickup' | 'oldest_open';
export interface UrgentCandidate extends DashboardItem {
  rank: number;
  category: UrgentCategory;
  why: string;
}
export interface Urgent {
  rule: string;
  state: 'has_tasks' | 'all_clear' | 'partial' | 'no_sources';
  sources: Record<string, 'available' | 'denied' | 'unavailable'>;
  candidates: UrgentCandidate[];
}
export interface KindFigures {
  oldest_open?: DashboardItem | null;
  mark_to_release: number | null;
  oldest_mark_to_release: DashboardItem | null;
  overdue: { count: number | null; reason: string | null; oldest: DashboardItem | null } | null;
}
export interface DashboardExtras {
  incidents?: { unvalidated: number; oldest_unvalidated: DashboardItem | null; newest_unvalidated: DashboardItem | null } | null;
  requests?: Partial<Record<'dokyu' | 'tulong', KindFigures>>;
  verification?: { oldest_waiting: DashboardItem | null } | null;
  urgent?: Urgent | null;
}

const TAG: Record<UrgentCategory, string> = {
  safety: 'Safety',
  overdue: 'Overdue',
  pickup: 'Ready for pickup',
  oldest_open: 'Oldest open',
};
/**
 * The app's three Home banners, in its order, with its own words (Milagros-Mobile `home_feature_carousel.dart`, art from
 * `assets/images/milagros/banners/<id>-designer-v2.webp`). The app's button opens the matching portal page here.
 */
const APP_BANNERS = [
  {
    id: 'tulong',
    src: 'img/app-banners/tulong.webp',
    title: 'An serbisyo sa tawo, direcho.',
    body: 'Request municipal services and help.',
    action: 'Explore Tulong',
    tab: 'tulong',
    sub: 'programs',
    link: '/tulong/programs',
  },
  {
    id: 'christmas',
    src: 'img/app-banners/christmas.webp',
    title: 'Maligayang Pasko!',
    body: 'Warm wishes to every Milagros family.',
    action: 'Community events',
    tab: 'balita',
    sub: 'events',
    link: '/balita/events',
  },
  {
    id: 'disaster',
    src: 'img/app-banners/disaster.webp',
    title: 'Handa, ligtas, sama-sama.',
    body: 'Keep emergency contacts within reach.',
    action: 'View hotlines',
    tab: 'sakuna',
    sub: 'hotlines',
    link: '/sakuna/hotlines',
  },
] as const;
const NOT_MEASURED = "overdue work isn't measured until published processing times are entered";

export interface Link {
  label: string;
  commands: string[];
  query?: Record<string, string>;
}
export interface UrgentView {
  state: 'loading' | 'task' | 'all_clear' | 'partial' | 'error' | 'hidden';
  key?: string;
  tag?: string;
  category?: UrgentCategory;
  headline?: string;
  detail?: string;
  main?: Link | null;
  second?: Link | null;
  next?: { text: string; link: Link | null }[];
  note?: string;
  clear?: { body: string; balita: boolean };
}

/** Whether overdue work can be measured anywhere in the person's access (a service has a published time). */
function overdueMeasured(x: DashboardExtras): boolean {
  const kinds = Object.values(x.requests ?? {}).filter((k): k is KindFigures => !!k);
  return kinds.some((k) => k.overdue && k.overdue.reason !== 'NO_PUBLISHED_TIME' && k.overdue.count !== null);
}
/** The record a dashboard item opens (the same route as the work queue's). */
function recordLink(c: DashboardItem): Link | null {
  const d = workDestination({
    kind: c.kind,
    id: c.id,
    ref: c.ref,
    title: c.title,
    who: null,
    barangay: c.barangay,
    status: c.status,
    since: c.since,
    action: '',
    link: c.link,
  });
  return d ? { label: c.ref, commands: d.commands, query: d.query } : null;
}
/** QA2-08: "No unvalidated safety reports, overdue work or pickups in your sections.", from the sources the person has. */
function allClearBody(sources: Urgent['sources'], measured: boolean): string {
  const has = (k: string) => sources?.[k] === 'available';
  const parts = [
    has('safety') ? 'unvalidated safety reports' : '',
    has('overdue') && measured ? 'overdue work' : '',
    has('pickup') ? 'pickups' : '',
  ].filter(Boolean);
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
export function urgentView(
  x: DashboardExtras | null,
  me: Person,
  o: { loading?: boolean; error?: boolean; now?: number } = {},
): UrgentView {
  if (o.loading && !x) return { state: 'loading' };
  if (o.error && !x) return { state: 'error' };
  const u = x?.urgent;
  if (!x || !u || u.state === 'no_sources') return { state: 'hidden' };
  const measured = overdueMeasured(x);
  const unavailable = Object.values(u.sources ?? {}).some((s) => s === 'unavailable');
  const partialNote = 'Some sections could not be read, so this may not be the most urgent task.';
  if (u.state === 'all_clear' && !unavailable) {
    return {
      state: 'all_clear',
      clear: {
        body: allClearBody(u.sources, measured),
        balita: canOpenSub(me, 'balita', 'balita-posts') && can(me, 'balita', 'Balita posts', 'Write'),
      },
    };
  }
  const top = u.candidates[0];
  if (!top) return { state: 'partial', note: partialNote };
  const now = o.now ?? Date.now();
  const kind = top.kind === 'tulong' ? 'tulong' : 'dokyu';
  const figs = x.requests?.[kind];
  let headline = '',
    detail = '',
    main: Link | null = null;
  switch (top.category) {
    case 'safety': {
      const n = x.incidents?.unvalidated ?? u.candidates.filter((c) => c.category === 'safety').length;
      headline = plural(n, 'incident report is', 'incident reports are') + ' waiting for validation';
      detail =
        'Oldest: ' +
        [
          top.ref,
          top.incident_type ? (INCIDENT_TYPE_LABELS[top.incident_type] ?? top.incident_type) : top.title,
          top.barangay,
          ago(top.since, now),
        ]
          .filter(Boolean)
          .join(' · ');
      main =
        canOpenSub(me, 'sakuna', 'command-and-response') && top.kind === 'command_incident'
          ? { label: 'Open the incident queue', commands: ['/sakuna/command-and-response/queue'], query: { phase: 'received' } }
          : canOpenSub(me, 'sakuna', 'incident-reports') || canOpenSub(me, 'sakuna', 'command-and-response')
            ? { label: 'Open incident reports', commands: ['/sakuna/incident-reports'] }
            : null;
      break;
    }
    case 'overdue': {
      const n = figs?.overdue?.count ?? u.candidates.filter((c) => c.category === 'overdue' && c.kind === top.kind).length;
      headline =
        plural(n, kind === 'dokyu' ? 'request is' : 'application is', kind === 'dokyu' ? 'requests are' : 'applications are') +
        ' past ' +
        (n === 1 ? 'its' : 'their') +
        ' published processing time';
      detail =
        'Oldest: ' +
        [
          top.ref,
          top.title,
          typeof top.working_days_waiting === 'number' && typeof top.target_working_days === 'number'
            ? plural(top.working_days_waiting, 'working day', 'working days') +
              ' (published: ' +
              plural(top.target_working_days, 'working day', 'working days') +
              ')'
            : 'waiting ' + waitDays(top.days_waiting, top.hours_waiting),
        ].join(' · ');
      main =
        kind === 'dokyu'
          ? canOpenSub(me, 'dokyu', 'request-queue')
            ? { label: 'Open request queue', commands: ['/dokyu/request-queue'] }
            : null
          : canOpenSub(me, 'tulong', 'applications')
            ? { label: 'Open applications', commands: ['/tulong/applications'] }
            : null;
      break;
    }
    case 'pickup': {
      const n = figs?.mark_to_release ?? u.candidates.filter((c) => c.category === 'pickup' && c.kind === top.kind).length;
      headline =
        plural(n, kind === 'dokyu' ? 'document is' : 'application is', kind === 'dokyu' ? 'documents are' : 'applications are') +
        ' ready for pickup';
      detail = 'Longest waiting ' + waitDays(top.days_waiting, top.hours_waiting);
      main =
        kind === 'dokyu'
          ? canOpenSub(me, 'dokyu', 'release-and-pickup')
            ? { label: 'Open Release & pickup', commands: ['/dokyu/release-and-pickup'] }
            : null
          : canOpenSub(me, 'tulong', 'payouts')
            ? { label: 'Open Payouts', commands: ['/tulong/payouts'] }
            : // An API build has no Payouts page (API_HIDDEN_SUBS): the applications marked to release open on Applications.
              canOpenSub(me, 'tulong', 'applications')
              ? { label: 'Open applications', commands: ['/tulong/applications'], query: { status: 'Mark to Release' } }
              : null;
      break;
    }
    default:
      headline =
        top.kind === 'verification'
          ? 'The oldest waiting verification'
          : 'The oldest open ' + (top.kind === 'tulong' ? 'application' : 'request');
      detail = [top.title, top.ref, 'waiting ' + waitDays(top.days_waiting, top.hours_waiting)].join(' · ');
  }
  const dest = recordLink(top);
  const second: Link | null = dest ? { ...dest, label: top.category === 'oldest_open' ? 'Open record' : 'Open ' + top.ref } : null;
  if (top.category === 'oldest_open') {
    main = second;
  }
  return {
    state: 'task',
    key: top.kind + ':' + top.id,
    tag: TAG[top.category],
    category: top.category,
    headline,
    detail,
    main,
    second: top.category === 'oldest_open' ? null : second,
    next: u.candidates
      .slice(1, 3)
      .map((c) => ({ text: TAG[c.category] + ': ' + [c.title, c.ref, c.barangay].filter(Boolean).join(' · '), link: recordLink(c) })),
    note: unavailable || u.state === 'partial' ? partialNote : undefined,
  };
}

/**
 * "Most urgent now" (DB-41). The live region announces only when the top task changes, never on a re-read.
 * There is no "mark as handled": the banner moves on when the data does.
 */
@Component({
  selector: 'app-urgent-banner',
  imports: [RouterLink, Icon, NgTemplateOutlet],
  host: { '[class.docked]': 'docked()' },
  template: `
    <p class="sr-only" aria-live="polite">{{ announced() }}</p>
    <ng-template #deco><img class="bg" src="img/signin-hills-1000.webp" srcset="img/signin-hills-1000.webp 1000w, img/signin-hills.webp 1800w" sizes="100vw" alt="" decoding="async" /><div class="bg-tint"></div><svg class="deco" aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="xMaxYMid slice"><circle class="ring" cx="940" cy="0" r="300" /><circle class="ring" cx="940" cy="0" r="190" /><path class="wave" d="M0 270 C 170 236, 320 300, 500 262 S 780 250, 1000 278 L 1000 300 L 0 300 Z" /></svg></ng-template>
    @switch (view().state) {
      @case ('loading') { <section class="urgent" aria-label="Most urgent now"><p role="status">Working out the most urgent task…</p></section> }
      @case ('error') { <section class="urgent" aria-label="Most urgent now"><p>Couldn't work out the most urgent task.</p></section> }
      @case ('partial') { <section class="urgent" aria-label="Most urgent now"><h2>Most urgent now</h2><p>{{ view().note }}</p></section> }
      @case ('all_clear') {
        <section class="urgent" aria-labelledby="urgent-h">
          <ng-container *ngTemplateOutlet="deco" />
          <h2 id="urgent-h"><span lang="msb" class="hamos">Hamos sa Milagros!</span></h2>
          <p class="head">Nothing urgent is waiting</p>
          <p>{{ view().clear!.body }}</p>
          @if (view().clear!.balita) { <p class="wrap acts"><a class="btn light" routerLink="/balita/balita-posts">Post Balita</a><span>A good moment to share news with residents.</span></p> }
        </section>
      }
      @case ('task') {
        <section class="urgent task" aria-labelledby="urgent-h">
          <ng-container *ngTemplateOutlet="deco" />
          <div class="grid">
            <div class="lead">
              <h2 id="urgent-h" class="now"><span [class]="'dot ' + tone()" aria-hidden="true"></span>Most urgent now<span class="sep" aria-hidden="true">·</span><span class="kind-tag">{{ view().tag }}</span></h2>
              <p class="head">{{ view().headline }}</p>
              <p class="detail">{{ view().detail }}</p>
              @if (view().note) { <p class="why">{{ view().note }}</p> }
              <!-- One action only (owner, 19 Nov 2026: fewer words on the banner). The record and "Up next" are in the work queue below. -->
              @if (view().main ?? view().second; as m) { <p class="acts"><a class="btn cta" [routerLink]="m.commands" [queryParams]="m.query ?? null">{{ m.label }}<app-icon name="arrow" [size]="18" /></a></p> }
            </div>
            <div class="poster-spot" (mouseenter)="paused.set(true)" (mouseleave)="paused.set(false)" (focusin)="paused.set(true)" (focusout)="paused.set(false)">
              <div class="poster" role="group" aria-roledescription="slideshow" [attr.aria-label]="'Home banners in the app, ' + (current() + 1) + ' of ' + slides.length">
                @for (sl of slides; track sl.id; let i = $index) {
                  <div class="slide" [class.on]="i === current()" [attr.aria-hidden]="i !== current()" [attr.inert]="i === current() ? null : ''">
                    <img [src]="sl.src" alt="" decoding="async" />
                    <div class="copy">
                      <p class="t">{{ sl.title }}</p>
                      <p class="b">{{ sl.body }}</p>
                      @if (canOpenSub(me(), sl.tab, sl.sub)) { <a class="act" [routerLink]="sl.link">{{ sl.action }}<app-icon name="arrow" [size]="16" /></a> }
                    </div>
                  </div>
                }
              </div>
              <div class="dots">@for (sl of slides; track sl.id; let i = $index) { <button type="button" [class.on]="i === current()" [attr.aria-label]="'Show ' + sl.title + ' banner, ' + (i + 1) + ' of ' + slides.length" [attr.aria-pressed]="i === current()" (click)="current.set(i)"></button> }</div>
            </div>
          </div>
        </section>
      }
    }
  `,
  styles: `
    :host { display: block; }
    /* Quick actions C (owner, 11 Dec 2026): the dashboard's quick actions are the banner's foot, so its lower corners are square. */
    :host(.docked) .urgent { border-radius: var(--r-xl) var(--r-xl) 0 0; box-shadow: none; }
    .urgent { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-6) var(--s-7); border-radius: var(--r-xl); background: var(--banner); color: var(--white); box-shadow: var(--shadow-feature); }
    .urgent > :not(.deco):not(.bg):not(.bg-tint) { position: relative; }
    .bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 40%; pointer-events: none; } .bg-tint { position: absolute; inset: 0; background: var(--banner); opacity: .8; pointer-events: none; }
    .deco { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; } .deco .ring { fill: var(--white); opacity: .06; } .deco .wave { fill: var(--brand-900); opacity: .28; }
    .task { min-height: 20.5rem; justify-content: center; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); align-items: center; gap: var(--s-6) var(--s-7); }
    .lead { display: flex; flex-direction: column; gap: var(--s-3); max-width: 35rem; min-width: 0; }
    .urgent .now { align-self: flex-start; display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-1) calc(var(--s-2) + var(--s-0)) var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font-size: var(--fs-sm); font-weight: 600; }
    .dot { width: 8px; height: 8px; border-radius: 50%; } .dot.tone-rose { background: var(--rose); } .dot.tone-gold { background: var(--gold); } .dot.tone-green { background: var(--green); } .dot.tone-brand-soft { background: var(--brand); }
    .now .sep { color: var(--muted); } .now .kind-tag { font-weight: 500; color: var(--muted); }
    .urgent .head { color: var(--white); font-size: var(--fs-4xl); font-weight: 600; letter-spacing: -1.2px; line-height: 1.04; overflow-wrap: anywhere; }
    .urgent .detail { font-size: var(--fs-md); color: var(--brand-100); max-width: 31rem; }
    .btn.cta { min-height: var(--ctl-lg); padding: 0 var(--s-5); border-color: var(--white); background: var(--white); color: var(--brand-700); font-weight: 600; }
    .btn.cta:hover { background: var(--brand-wash); }
    .poster-spot { justify-self: stretch; display: flex; flex-direction: column; align-items: center; gap: var(--s-3); padding: var(--s-2); }
    .poster { position: relative; display: block; width: 100%; max-width: 30rem; aspect-ratio: 2 / 1; padding: var(--s-2); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-card-on-brand); transform: rotate(-2deg); transition: transform .2s ease; }
    .poster:hover, .poster:focus-within { transform: rotate(0deg); }
    .slide { position: absolute; inset: var(--s-2); border-radius: var(--r-md); overflow: hidden; opacity: 0; transition: opacity .6s ease; background: var(--brand-700); }
    .slide.on { opacity: 1; }
    .slide img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
    .copy { position: relative; width: 52%; height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: var(--s-1); padding: var(--s-4); }
    .urgent .copy .t { color: var(--white); font-size: var(--fs-lg); font-weight: 600; line-height: 1.2; }
    .urgent .copy .b { color: var(--brand-100); font-size: var(--fs-sm); line-height: 1.35; }
    .act { display: inline-flex; align-items: center; gap: var(--s-1); margin-top: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-md); background: var(--white); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; text-decoration: none; }
    .act:hover { background: var(--brand-wash); }
    .dots { display: flex; gap: var(--s-2); }
    .dots button { width: var(--s-2); height: var(--s-2); padding: 0; border: 0; border-radius: var(--r-pill); background: var(--on-brand-line); cursor: pointer; transition: width .2s ease; }
    .dots button.on { width: var(--s-5); background: var(--white); }
    .dots button:focus-visible { outline: 2px solid var(--white); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .slide, .poster, .dots button { transition: none; } }
    .urgent h2 { font-size: var(--fs-lg); font-weight: 600; } .urgent p { color: var(--brand-100); font-size: var(--fs-md); }
    .hamos { color: var(--gold-300); font-size: var(--fs-2xl); }
    .why { font-size: var(--fs-sm); }
    .acts { gap: var(--s-2); align-items: center; } .acts span { font-size: var(--fs-sm); }
    @media (max-width: 480px) { .urgent { padding: var(--s-4); } .task { min-height: 0; } .urgent .head { font-size: var(--fs-3xl); letter-spacing: -.7px; } .acts .btn { flex: 1 1 100%; justify-content: center; } .poster { transform: none; } .copy { width: 60%; padding: var(--s-3); } .urgent .copy .b { display: none; } }
  `,
})
export class UrgentBanner {
  private readonly access = inject(AccessService);
  /** The board's tone per task kind: rose for safety, gold for overdue, green for pickup, brand for the open queue. */
  protected readonly tone = computed(
    () =>
      (({ safety: 'tone-rose', overdue: 'tone-gold', pickup: 'tone-green', oldest_open: 'tone-brand-soft' }) as const)[
        this.view().category ?? 'oldest_open'
      ],
  );
  readonly data = input<DashboardExtras | null>(null);
  readonly loading = input(false);
  readonly error = input(false);
  /** The page puts a strip (the dashboard's quick actions) right under the banner. */
  readonly docked = input(false);
  readonly view = computed(() => urgentView(this.data(), this.access.current(), { loading: this.loading(), error: this.error() }));
  /** The app's Home banners, as residents see them (Milagros-Mobile `home_feature_carousel.dart`), as a slideshow. */
  protected readonly slides = APP_BANNERS;
  readonly current = signal(0);
  readonly paused = signal(false);
  protected readonly me = computed(() => this.access.current());
  protected readonly canOpenSub = canOpenSub;
  /** Said once per top task: a re-read with the same task says nothing new. */
  readonly announced = signal('');
  private lastKey = '';
  constructor() {
    // The slideshow moves on every 5 s, except while the pointer or focus is on it or the person prefers less motion.
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!still && typeof setInterval === 'function') {
      const timer = setInterval(() => {
        if (!this.paused()) this.current.update((i) => (i + 1) % APP_BANNERS.length);
      }, 5000);
      inject(DestroyRef).onDestroy(() => clearInterval(timer));
    }
    effect(() => {
      const v = this.view();
      const key = v.state === 'task' ? v.key! : v.state;
      if (key === this.lastKey || v.state === 'loading' || v.state === 'hidden') return;
      // The first task on opening the page is not a change; only a new top task is announced.
      const first = this.lastKey === '';
      this.lastKey = key;
      if (first) return;
      untracked(() =>
        this.announced.set(
          v.state === 'task' ? 'Most urgent now: ' + v.headline + '.' : v.state === 'all_clear' ? 'Nothing urgent is waiting.' : '',
        ),
      );
    });
  }
}
