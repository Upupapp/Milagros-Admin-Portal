import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { RegisterSource } from '../../core/incident-register-api';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import {
  AnalyticsHead,
  CentreAnalytics,
  IncidentAnalytics,
  NotAvailable,
  SakunaOverviewApi,
  SakunaSummary,
  duration,
  usable,
} from '../../core/sakuna-analytics-api';
import { Icon } from '../../core/ui';
import { KpiCard } from '../kpi-card';
import { InfoTip } from '../info-tip';
import { PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';

const BASE = '/sakuna/reports-and-executive';
interface Card {
  icon: string;
  tone: string;
  label: string;
  value: string;
  sub: string;
  link: string | null;
}
interface Line {
  icon: string;
  tone: string;
  title: string;
  sub: string;
}

/**
 * FE-01 Sakuna › Reports & executive board (API builds): the executive brief. Its figures are the Sakuna analytics
 * (`GET /staff/sakuna-analytics/incidents`, `/evacuation-centres` and `/summary`, the server's default range). Building,
 * freezing and exporting reports, and after-action plans, stay on the existing views, which the chips open.
 * The server has no "decisions needed" record, so that block of the design is not shown.
 */
@Component({
  selector: 'app-reports-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, KpiCard, InfoTip],
  template: `
    <app-page-frame [tab]="tab" active="reports-and-executive" title="Reports & executive" [board]="true" [live]="true" icon="dash" [chip]="eventChip()"
      desc="What the Mayor and the council need right now. Build situation reports from live figures, freeze them at a cutoff, and track what to fix after the event.">
      @if (canGenerate()) { <a inBanner class="btn light" [routerLink]="[base, 'situation']"><app-icon name="doc" [size]="16" />Build a situation report</a> }
    </app-page-frame>
    <app-board-tabs label="Report views" [tabs]="views()" selected="board" />
    @if (canView()) {
      @if (error()) { <p class="bempty" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p> }
      <!-- Option B (owner, 24 Nov 2026): the shared key-figure card, compressed; too short for a chart, so none (no daily series here). -->
      <section class="cards" aria-label="Key figures" [attr.aria-busy]="busy()">
        @for (c of cards(); track c.label) {
          <app-kpi-card class="fig rise d1" [label]="c.label" [icon]="c.icon" [tone]="c.tone" [value]="c.value" [note]="c.sub" [chart]="false" [link]="c.link" />
        }
      </section>
      <div class="two">
        <section class="bcard rise d2" aria-labelledby="sl-h">
          <h2 id="sl-h">Slowing us down</h2>
          @if (slow().length) {
            <ul class="lines">@for (l of slow(); track l.title) {
              <li><span [class]="'ic ' + l.tone"><app-icon [name]="l.icon" [size]="16" /></span><span><span class="t">{{ l.title }}</span><span class="s">{{ l.sub }}</span></span></li>
            }</ul>
          } @else if (!busy()) { <p class="bempty">Nothing is slowing the response in the figures you can see.</p> }
        </section>
        <section class="bcard rise d3" aria-labelledby="nk-h">
          <!-- Round 6 (owner, 9 Dec 2026): the server's caveats sit in one "i" beside the heading; the list keeps their names. -->
          <div class="named"><h2 id="nk-h">What we do not know yet</h2>
            @if (unknowns().length) {
              <app-info about="What we do not know yet"><ul>@for (l of unknowns(); track l.title) { <li><b>{{ l.title }}</b>: {{ l.sub }}</li> }</ul></app-info>
            }
          </div>
          @if (unknowns().length) {
            <ul class="lines">@for (l of unknowns(); track l.title) {
              <li><span [class]="'ic ' + l.tone"><app-icon [name]="l.icon" [size]="16" /></span><span class="t">{{ l.title }}</span></li>
            }</ul>
          } @else if (!busy()) { <p class="bempty">The server reported no missing figures.</p> }
        </section>
      </div>
      <p class="bnote">Figures cover the last 90 days.</p>
    } @else {
      <p class="bempty">This page needs Reports &amp; executive access. Ask an administrator for it.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .cards { --kpi-h: 117.3px; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--s-4); }
    .ic { flex: none; width: 28px; height: 28px; border-radius: var(--r-sm); display: grid; place-items: center; }
    .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4); align-items: start; }
    @media (max-width: 900px) { .two { grid-template-columns: minmax(0, 1fr); } }
    .lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .lines li { display: flex; gap: var(--s-3); align-items: center; padding: var(--s-3) 0; border-top: 1px solid var(--line); }
    .lines li:first-child { border-top: 0; }
    .lines .t { display: block; font-weight: 500; color: var(--ink); font-size: var(--fs-md); } .lines .s { display: block; font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class ReportsBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(SakunaOverviewApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'reports-and-executive') &&
      can(this.access.current(), 'sakuna', 'Reports & executive', 'View'),
  );
  protected readonly canGenerate = computed(
    () => this.canView() && can(this.access.current(), 'sakuna', 'Reports & executive', 'Generate reports'),
  );

  private readonly inc = signal<(IncidentAnalytics & AnalyticsHead) | null>(null);
  private readonly cen = signal<(CentreAnalytics & AnalyticsHead) | null>(null);
  private readonly sum = signal<SakunaSummary | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private epoch = 0;

  protected readonly views = computed<BoardTab[]>(() => [
    { label: 'Executive brief', link: BASE, value: 'board' },
    { label: 'Report library', link: BASE + '/library' },
    ...(this.canGenerate() ? [{ label: 'Build a report', link: BASE + '/situation' }] : []),
    { label: 'Relief distribution', link: BASE + '/relief' },
    { label: 'After-action', link: BASE + '/afteraction' },
  ]);

  protected readonly eventChip = computed(() => {
    const ev = usable(this.inc()?.command)?.active_events ?? [];
    return ev.length ? 'Event with active cases now: ' + ev[0].name + (ev.length > 1 ? ' and ' + (ev.length - 1) + ' more' : '') : '';
  });

  private open(sub: string, path: string) {
    return canOpenSub(this.access.current(), 'sakuna', sub) ? path : null;
  }

  protected readonly cards = computed<Card[]>(() => {
    const cmd = usable(this.inc()?.command),
      leg = usable(this.inc()?.legacy);
    const roster = usable(this.cen()?.roster),
      managed = usable(this.cen()?.managed);
    const dmg = usable(this.sum()?.damage),
      rel = usable(this.sum()?.relief),
      stk = usable(this.sum()?.stock);
    const na = 'Not available to you';
    const active = cmd || leg ? (cmd?.active_now ?? 0) + (leg?.open_now ?? 0) : null;
    const people = managed?.present_people ?? roster?.present_people ?? null;
    return [
      {
        icon: 'alert',
        tone: 'tone-rose',
        label: 'Active incidents',
        link: this.open('incident-reports', '/sakuna/incident-reports'),
        value: active === null ? '–' : String(active),
        sub:
          active === null
            ? na
            : (cmd ? (cmd.active_now ?? 0) + ' command' : 'Command not in your access') +
              ' · ' +
              (leg ? leg.open_now + ' older app' : 'older app not in your access'),
      },
      {
        icon: 'building',
        tone: 'tone-green',
        label: 'People in centers',
        link: this.open('evacuee-monitoring', '/sakuna/evacuee-monitoring'),
        value: people === null ? '–' : String(people),
        sub:
          people === null
            ? na
            : managed?.capacity_residual_people != null
              ? managed.capacity_residual_people + ' approved places left'
              : 'Checked in now',
      },
      {
        icon: 'home',
        tone: 'tone-gold',
        label: 'Barangays with damage reports',
        link: this.open('damage-and-needs', '/sakuna/damage-and-needs'),
        value: dmg ? String(dmg.barangays_assessed) : '–',
        sub: dmg ? 'of ' + dmg.barangays_in_scope + ' · ' + dmg.assessments_submitted + ' submitted' : na,
      },
      {
        icon: 'box',
        tone: 'tone-blue',
        label: 'Relief requests',
        link: this.open('relief-and-logistics', '/sakuna/relief-and-logistics'),
        value: rel?.pending_review != null ? String(rel.pending_review) : '–',
        sub: rel ? 'waiting for review' + (stk ? ' · ' + stk.low_stock_lots + ' batches low' : '') : na,
      },
    ];
  });

  /** The slowest timed step of the command cases (only with enough cases), and work waiting in the other blocks. */
  protected readonly slow = computed<Line[]>(() => {
    const cmd = usable(this.inc()?.command),
      rel = usable(this.sum()?.relief),
      out: Line[] = [];
    const min = cmd?.step_timings_min_n ?? 1;
    const timed = (cmd?.step_timings ?? [])
      .filter((s) => s.n >= min && s.median_minutes !== null)
      .sort((a, b) => (b.median_minutes ?? 0) - (a.median_minutes ?? 0));
    if (timed[0]) {
      const s = timed[0];
      out.push({
        icon: 'clock',
        tone: 'tone-gold',
        title: plainKey(s.from_phase) + ' to ' + plainKey(s.to_phase).toLowerCase() + ' takes ' + duration(s.median_minutes),
        sub: 'The slowest step. Median of ' + s.n + ' cases.',
      });
    }
    if (rel?.pending_review)
      out.push({
        icon: 'box',
        tone: 'tone-gold',
        title: rel.pending_review + ' relief request' + (rel.pending_review === 1 ? '' : 's') + ' waiting for review',
        sub: 'They stay waiting until staff review them.',
      });
    return out;
  });

  /** What the server says it cannot show: figures it does not record, and blocks this person cannot read. */
  protected readonly unknowns = computed<Line[]>(() => {
    const seen = new Set<string>(),
      out: Line[] = [];
    const add = (list: NotAvailable[] | undefined) => {
      for (const n of list ?? []) {
        if (seen.has(n.metric)) continue;
        seen.add(n.metric);
        out.push({ icon: 'help', tone: 'tone-slate', title: plainKey(n.metric), sub: n.reason ?? 'Not recorded by the server.' });
      }
    };
    const blocks: [string, RegisterSource<unknown> | undefined][] = [
      ['Command incidents', this.inc()?.command],
      ['Older-app incidents', this.inc()?.legacy],
      ['Center readiness', this.cen()?.managed],
      ['People in centers', this.cen()?.roster],
      ['Damage reports', this.sum()?.damage],
      ['Relief releases', this.sum()?.relief],
      ['Stock', this.sum()?.stock],
    ];
    for (const [name, b] of blocks) {
      if (b && (b.status === 'denied' || b.status === 'unavailable'))
        out.push({
          icon: 'lock',
          tone: 'tone-slate',
          title: name,
          sub:
            b.status === 'denied'
              ? 'Not available to you, so it is left out of these figures.'
              : 'Not available from the server right now.',
        });
    }
    add(this.inc()?.not_available);
    add(this.cen()?.not_available);
    add(this.sum()?.not_available);
    return out;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.inc.set(null);
    this.cen.set(null);
    this.sum.set(null);
    this.error.set('');
    if (!this.canView()) return;
    this.busy.set(true);
    const errors: string[] = [];
    await Promise.all([
      this.api.incidents({}).then(
        (r) => {
          if (epoch === this.epoch) this.inc.set(r);
        },
        (e) => errors.push(describeError(e)),
      ),
      this.api.centres({}).then(
        (r) => {
          if (epoch === this.epoch) this.cen.set(r);
        },
        (e) => errors.push(describeError(e)),
      ),
      this.api.summary({}).then(
        (r) => {
          if (epoch === this.epoch) this.sum.set(r);
        },
        (e) => errors.push(describeError(e)),
      ),
    ]);
    if (epoch !== this.epoch) return;
    if (errors.length) this.error.set(errors[0]);
    this.busy.set(false);
  }
}
