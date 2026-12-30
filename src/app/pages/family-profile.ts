import { Component, computed, input } from '@angular/core';
import { Icon } from '../core/ui';
import { ActionRail, RailAction } from './action-rail';
import { CountTile, FamilyHead } from './family-head';
import { MemberCard, NEED_LABEL, NeedDomain, NeedMark } from './member-card';
import { Legend, LegendItem, RingGauge, Segment, SegmentBar } from './overview/charts';

/** One member card on the profile. */
export interface ProfileMember {
  id: string;
  name: string;
  meta: string;
  flags: string[];
  needs: NeedMark[] | null;
  accountId: string | null;
  head: boolean;
  link: unknown[] | null;
}
/** The family vulnerability profile as the page shows it, built by the API page and the sample page alike. */
export interface FamilyProfileView {
  title: string;
  state: { label: string; tone: string };
  sub: string;
  sub2: string;
  tiles: CountTile[];
  members: ProfileMember[];
  /** The needs the record keeps per member, in order. */
  domains: NeedDomain[];
  /** The right-hand card under the members: the resident's preferences (unconfirmed), or the sample's staff plan. */
  prefs: { title: string; tag: string; rows: { icon: string; label: string; value: string }[] };
  /** Evacuation readiness: the five checks. */
  checks: { label: string; done: boolean }[];
}

const TONE = { required: 'var(--gold)', none: 'var(--brand)', unknown: 'var(--line)' };
const SHORT: Record<NeedDomain, string> = { medical: 'Medical', mobility: 'Mobility', assisted: 'Assisted' };

/**
 * The family vulnerability profile, Proposal B (owner-approved board, 10 Dec 2026): the head card with its count tiles,
 * one card per member, needs by type and the preferences under them; on the right the next best action, the other
 * things to do and the evacuation readiness ring. Anything the page adds (the history) goes in the default slot, under
 * the main column.
 */
@Component({
  selector: 'app-family-profile',
  imports: [Icon, ActionRail, FamilyHead, MemberCard, SegmentBar, Legend, RingGauge],
  template: `
    @let v = view();
    <div class="fp">
      <div class="main">
        <app-family-head [title]="v.title" [pill]="v.state" [sub]="v.sub" [sub2]="v.sub2" [tiles]="v.tiles" />
        <section aria-labelledby="fp-m">
          <h2 id="fp-m" class="sr-only">Members</h2>
          <ul class="grid">
            @for (m of v.members; track m.id) {
              <li><app-member-card [name]="m.name" [meta]="m.meta" [flags]="m.flags" [needs]="m.needs" [accountId]="m.accountId" [head]="m.head" [link]="m.link" /></li>
            } @empty { <li class="empty">No members recorded.</li> }
          </ul>
        </section>
        <div class="two">
          <section class="card box" aria-labelledby="fp-n">
            <h2 id="fp-n">Needs by type</h2>
            <ul class="bars">
              @for (b of bars(); track b.domain) {
                <li><span class="bl">{{ b.short }}</span><app-segment-bar [name]="b.name" [segments]="b.parts" [height]="12" /></li>
              }
            </ul>
            <app-legend [items]="legend" />
          </section>
          <section class="card box" aria-labelledby="fp-p">
            <div class="ph"><h2 id="fp-p">{{ v.prefs.title }}</h2><span class="pill plain tone-gold">{{ v.prefs.tag }}</span></div>
            <dl class="prefs">
              @for (r of v.prefs.rows; track r.label) {
                <div><dt><span class="pi" aria-hidden="true"><app-icon [name]="r.icon" [size]="14" /></span>{{ r.label }}</dt><dd [class.blank]="!r.value">{{ r.value || 'Not recorded' }}</dd></div>
              }
            </dl>
          </section>
        </div>
        <ng-content />
      </div>
      <app-action-rail [actions]="actions()" [calm]="calm()">
        <section class="card box ready" aria-labelledby="fp-r">
          <h2 id="fp-r">Evacuation readiness</h2>
          <div class="ring"><app-ring-gauge [share]="done() / v.checks.length" [size]="128" [showText]="false" [label]="done() + ' of ' + v.checks.length + ' readiness checks confirmed'" /><span class="rt" aria-hidden="true">{{ done() }}/{{ v.checks.length }}</span></div>
          <ul class="checks">
            @for (c of v.checks; track c.label) {
              <li [class.on]="c.done"><span class="dot" aria-hidden="true"></span>{{ c.label }}<span class="sr-only">: {{ c.done ? 'confirmed' : 'not confirmed' }}</span></li>
            }
          </ul>
        </section>
      </app-action-rail>
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .fp { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 320px); gap: var(--s-3); align-items: start; }
    .main { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--s-3); }
    .grid li { min-width: 0; }
    .empty { padding: var(--s-4); color: var(--muted); font-size: var(--fs-sm); }
    .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
    .box { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .box h2 { margin: 0; font-size: var(--fs-lg); }
    .bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .bars li { display: grid; grid-template-columns: calc(var(--ctl-xl) * 1.5) minmax(0, 1fr); align-items: center; gap: var(--s-2); }
    .bl { font-size: var(--fs-sm); color: var(--slate); }
    .ph { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .prefs { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .prefs div { display: grid; grid-template-columns: calc(var(--ctl-xl) * 2.2) minmax(0, 1fr); align-items: center; gap: var(--s-2); }
    .prefs dt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--slate); }
    .prefs dd { margin: 0; font-size: var(--fs-sm); color: var(--ink); overflow-wrap: anywhere; }
    .prefs dd.blank { color: var(--muted); }
    .pi { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); background: var(--brand-50); color: var(--brand-700); }
    .ready { align-items: stretch; }
    .ring { position: relative; display: flex; justify-content: center; }
    .rt { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .checks li { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .checks li.on { color: var(--ink); }
    .dot { flex: none; width: var(--s-4); height: var(--s-4); border-radius: 50%; border: 2px solid var(--line); box-sizing: border-box; }
    .checks li.on .dot { border-color: var(--brand); background: var(--brand); }
    /* 30 Dec 2026: under the page on a tablet the ring stands beside the checks, not above them with both sides empty. */
    @container rail (min-width: 35rem) {
      .ready { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: var(--s-5); }
      .ready h2 { grid-column: 1 / -1; }
      .checks { flex-flow: row wrap; gap: var(--s-2); }
      .checks li { flex: 1 1 11rem; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    }
    @media (max-width: 1100px) {
      .fp { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 720px) {
      .two { grid-template-columns: minmax(0, 1fr); }
    }
  `,
})
export class FamilyProfile {
  readonly view = input.required<FamilyProfileView>();
  readonly actions = input<RailAction[]>([]);
  readonly calm = input('Support needs are validated and the proposal is up to date.');
  protected readonly done = computed(() => this.view().checks.filter((c) => c.done).length);
  protected readonly legend: LegendItem[] = [
    { label: 'Help needed', tone: TONE.required },
    { label: 'None needed', tone: TONE.none },
    { label: 'Not recorded', tone: TONE.unknown },
  ];
  /** Each need, as the share of members who need help, need none, or have nothing recorded. */
  protected readonly bars = computed(() =>
    this.view().domains.map((domain) => {
      const of = (s: 'required' | 'none' | 'unknown') =>
        this.view().members.filter((m) => m.needs?.some((n) => n.domain === domain && n.status === s)).length;
      const parts: Segment[] = [
        { label: 'Help needed', value: of('required'), tone: TONE.required },
        { label: 'None needed', value: of('none'), tone: TONE.none },
        { label: 'Not recorded', value: of('unknown'), tone: TONE.unknown },
      ];
      return { domain, short: SHORT[domain], name: NEED_LABEL[domain], parts };
    }),
  );
}
