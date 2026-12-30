import { Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { AccessService } from '../../core/access';
import { tabByKey } from '../../core/nav';
import {
  Kpi,
  medianDays,
  moreDenied,
  plainlyDenied,
  OVERVIEW_TITLE,
  OverviewSection,
  PRESETS,
  RangePreset,
  canExportOverview,
  clockTime,
  rangeProblem,
  rangeText,
  MAX_RANGE_DAYS_OF,
} from '../../core/overview';
import { PageFrame } from '../page-frame';
import { ChipRow, Icon } from '../../core/ui';
import { KpiCard, KpiDelta } from '../kpi-card';
import { duration } from '../../core/sakuna-analytics-api';
import { SectionCard, SectionCards } from './section-cards';
import { OverviewController, rangeWords } from './overview-controller';
import { OverviewExport } from './overview-export';
import { peso, num } from '../../core/money';
import { dateShort } from '../../core/dates';

export interface SectionFilter {
  label: string;
  all: string;
  options: { value: string; label: string }[];
  /** An icon before the choice, as the barangay pill has its pin (the Residents sector). */
  icon?: string;
}

/**
 * Kim's boards: each key figure's tinted icon tile, in the boards' tone map (brand, gold, blue, rose, green, slate). The
 * tile is decorative; the label says what the figure is, so no meaning rests on the colour.
 */
const LOOK: Record<string, { icon: string; tone: string }> = {
  'sakuna:active': { icon: 'alert', tone: 'tone-rose' },
  'sakuna:sos': { icon: 'bell', tone: 'tone-rose' },
  'sakuna:people': { icon: 'users', tone: 'tone-brand-soft' },
  'sakuna:capacity': { icon: 'home', tone: 'tone-gold' },
  'sakuna:adv': { icon: 'megaphone', tone: 'tone-gold' },
  'sakuna:dispatch': { icon: 'clock', tone: 'tone-brand-soft' },
  'sakuna:awaiting': { icon: 'clock', tone: 'tone-gold' },
  'sakuna:responding': { icon: 'send', tone: 'tone-blue' },
  'sakuna:open': { icon: 'home', tone: 'tone-brand-soft' },
  'sakuna:families': { icon: 'users', tone: 'tone-brand-soft' },
  'sakuna:releases': { icon: 'box', tone: 'tone-green' },
  'tulong:filed': { icon: 'heart', tone: 'tone-brand-soft' },
  'tulong:people': { icon: 'users', tone: 'tone-green' },
  'tulong:cash': { icon: 'box', tone: 'tone-green' },
  'tulong:waiting': { icon: 'box', tone: 'tone-gold' },
  'dokyu:open': { icon: 'doc', tone: 'tone-brand-soft' },
  'dokyu:released': { icon: 'box', tone: 'tone-green' },
  'dokyu:mtr': { icon: 'box', tone: 'tone-gold' },
  'dokyu:turn': { icon: 'clock', tone: 'tone-brand-soft' },
  'dokyu:within': { icon: 'calendar', tone: 'tone-brand-soft' },
  'dokyu:waitreq': { icon: 'alert', tone: 'tone-gold' },
  'dokyu:fees': { icon: 'peso', tone: 'tone-brand-soft' },
  'residents:registered': { icon: 'users', tone: 'tone-brand-soft' },
  'residents:waiting': { icon: 'clock', tone: 'tone-gold' },
  'residents:verified': { icon: 'check', tone: 'tone-green' },
  'residents:time': { icon: 'clock', tone: 'tone-brand-soft' },
  'residents:issued': { icon: 'id', tone: 'tone-brand-soft' },
  'residents:claimed': { icon: 'id', tone: 'tone-brand-soft' },
  'residents:resub': { icon: 'doc', tone: 'tone-gold' },
  'payments:collected': { icon: 'peso', tone: 'tone-brand-soft' },
  'payments:payments': { icon: 'card', tone: 'tone-brand-soft' },
  'payments:pending': { icon: 'clock', tone: 'tone-gold' },
  'payments:failed': { icon: 'x', tone: 'tone-rose' },
  'payments:expired': { icon: 'clock', tone: 'tone-slate' },
  'payments:refunded': { icon: 'back', tone: 'tone-slate' },
  'payments:matched': { icon: 'check', tone: 'tone-green' },
  'payments:ewallet': { icon: 'card', tone: 'tone-brand-soft' },
};

/** GF-02: for each figure, which way is worse (the boards' change colours). Unlisted figures: more is worse. */
const WORSE_WHEN: Record<string, 'up' | 'down'> = {
  'sakuna:capacity': 'down',
  'sakuna:releases': 'down',
  'dokyu:released': 'down',
  'dokyu:within': 'down',
  'dokyu:fees': 'down',
  'tulong:filed': 'down',
  'tulong:people': 'down',
  'tulong:cash': 'down',
  'residents:registered': 'down',
  'residents:verified': 'down',
  'residents:issued': 'down',
  'residents:claimed': 'down',
  'payments:collected': 'down',
  'payments:payments': 'down',
  'payments:ewallet': 'down',
  'payments:matched': 'down',
};

/**
 * The shared frame of a section overview (OVERVIEW-SPEC §1, DB-01): banner with its one-line purpose and Export, the
 * filter bar (dates, barangay, one section filter), the KPI row, the "Open a section" links and the
 * blocks (projected). Each page brings its own controller, tiles and blocks.
 */
/** The banner's line: what the overview is for, nothing more (owner, 9 Dec 2026); the figures are in the cards. */
const OVERVIEW_DESC: Record<OverviewSection, string> = {
  residents: 'Registered residents, verification and Resident IDs.',
  dokyu: 'Document requests, releases and pickups.',
  tulong: 'Assistance applications, decisions and releases.',
  sakuna: 'Incidents, evacuation centers and advisories.',
  payments: 'Payments collected, pending and failed.',
};

/** The height each overview's key-figure cards had before Option B (1440 px wide, 24 Nov 2026); the chart takes what the text leaves. */
const KPI_HEIGHT: Record<OverviewSection, string> = {
  residents: '194px',
  dokyu: '191.8px',
  tulong: '186.3px',
  sakuna: '186.3px',
  payments: '177.2px',
};

/** The change badge says "no change" (or there is none). */
const badge0 = (c: { arrow: string } | null | undefined) => !c || c.arrow === '=';

@Component({
  selector: 'app-overview-frame',
  imports: [PageFrame, OverviewExport, ChipRow, Icon, KpiCard, SectionCards, NgTemplateOutlet],
  template: `
    <app-page-frame [tab]="tab()" active="overview" [title]="title()" [desc]="desc()" [live]="true" [pill]="pill()" [chip]="chip()"
      [action]="canExport() ? 'Export summary' : ''" [actionExpanded]="canExport() ? exporting() : null" actionControls="ov-export" (act)="toggleExport()">
      <!-- Kim's boards: the date range is a white pill in the banner, with the range and barangay under the preset. -->
      <label inBanner class="datepill"><app-icon name="calendar" [size]="16" />
        <span class="dp"><select aria-label="Dates" [value]="ctl().filters().preset" (change)="preset($any($event.target).value)">
          @for (p of presets; track p.key) { <option [value]="p.key" [selected]="p.key === shownPreset()">{{ p.label }}</option> }
        </select><span class="dsub">{{ dateSub() }}</span></span>
        <span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
      </label>
      @if (!parts().length) { <div inBanner class="bfilters"><ng-container [ngTemplateOutlet]="filtersTpl" /></div> }
      @if (testPayments()) {
        <p afterBanner class="sample-bar" role="note"><b>Test payments only.</b> Live payments are not switched on, so every figure here comes from test payments.</p>
      }
    </app-page-frame>
    @if (exporting() && canExport()) {
      <app-overview-export id="ov-export" [section]="section()" [filtersLine]="filtersLine()" [query]="queryFn" (closed)="closeExport()" />
    }
    <!-- Q-56: who may export the Dokyu, Tulong and Payments overviews is not decided; Export is absent there (spec §1.6). -->
    <!-- Kim's boards: one row of filters, square fields since Picker B (owner, 11 Dec 2026). Each select keeps its name (aria-label). -->
    <!-- Designer (9 Dec 2026): a page in parts shows its part buttons at the start of the filter row, so both sit on one line. -->
    <ng-template #filtersTpl>
      <form class="filters" role="search" aria-label="Filter the overview" (submit)="$event.preventDefault()">
        @if (shownPreset() === 'custom') {
          <label class="fp"><span class="pl">From</span><input type="date" [value]="customPicked() ? from() : ctl().filters().from" (change)="edit('from', $any($event.target).value)" /></label>
          <label class="fp"><span class="pl">To</span><input type="date" [value]="customPicked() ? to() : ctl().filters().to" (change)="edit('to', $any($event.target).value)" /></label>
        }
        @if (ctl().choices().fixed) {
          <p class="fp fixed"><app-icon name="pin" [size]="15" />Barangay: <b>{{ ctl().choices().names[0] }}</b></p>
        } @else {
          <label class="fp"><app-icon name="pin" [size]="15" />
            <select aria-label="Barangay" [value]="ctl().filters().barangay" (change)="ctl().set({ barangay: $any($event.target).value })">
              <option value="">{{ ctl().choices().all }}</option>
              @for (b of ctl().choices().names; track b) { <option [value]="b" [selected]="b === ctl().filters().barangay">{{ b }}</option> }
            </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
          </label>
        }
        @if (sectionFilter(); as s) {
          <label class="fp">@if (s.icon) { <app-icon [name]="s.icon" [size]="15" /> }
            <select [attr.aria-label]="s.label" [value]="ctl().filters().section" (change)="ctl().set({ section: $any($event.target).value })">
              <option value="">{{ s.all }}</option>
              @for (o of s.options; track o.value) { <option [value]="o.value" [selected]="o.value === ctl().filters().section">{{ o.label }}</option> }
            </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
          </label>
        }
      </form>
    </ng-template>
    <!-- Owner (11 Dec 2026): without part buttons the filters sit in the banner beside the dates, so no row holds only them. -->
    @if (parts().length || refreshLine()) {
    <div class="fbar" [class.has-parts]="parts().length > 0">
      @if (parts().length) {
        <!-- Owner-approved boards (30 Nov 2026): a long overview in parts, each with its own four figures and blocks. -->
        <div class="parts segbar" appChipRow role="group" aria-label="Overview parts">
          @for (p of parts(); track p.key) {
            <button type="button" [class.on]="p.key === part()" [attr.aria-pressed]="p.key === part()" (click)="partChange.emit(p.key)">{{ p.label }}</button>
          }
        </div>
      }
      @if (parts().length) { <ng-container [ngTemplateOutlet]="filtersTpl" /> }
      @if (refreshLine()) { <p class="asof" role="status">{{ refreshLine() }}</p> }
    </div>
    }
    @if (customProblem()) { <p class="note bad" role="alert">{{ customProblem() }}</p> }
    @if (ctl().addressProblem() && !customProblem()) { <p class="note warn" role="status">{{ ctl().addressProblem() }}</p> }
    <p class="sr-only" role="status" aria-live="polite">{{ ctl().announce() }}</p>

    @if (kpis().length) {
      <!-- Option B (owner, 24 Nov 2026): the shared key-figure card, at the height these cards had before. -->
      <section class="kpis" [class.four]="shownKpis().length === 4" aria-label="Key figures" [style.--cols]="kpiCols()" [style.--kpi-h]="kpiHeight()">
        @for (k of shownKpis(); track k.key) {
          <app-kpi-card class="tile" [label]="k.label" [icon]="look(k)?.icon ?? 'dash'" [tone]="look(k)?.tone ?? 'tone-brand-soft'"
            [value]="k.value ?? ''" [unit]="k.unit ?? ''" [words]="inWords(k)" [say]="say(k)" [note]="k.state === 'error' ? '' : (k.sub ?? '')" [noteTitle]="k.state === 'error' ? '' : (k.subFull ?? '')"
            [delta]="delta(k)" [series]="k.state === 'ok' || k.state === 'partial' ? k.spark : []" [chartLabel]="sparkLabel(k)"
            [link]="k.link && (k.state === 'ok' || k.state === 'partial') ? k.link.path : null" [query]="k.link?.query ?? null" [tags]="tags(k)" />
        }
      </section>
    }
    @if (foldedKpis()) { <p class="muted">{{ foldedKpis() }}</p> }

    <!-- GF-03: "Open a section" as the boards' section cards, each with its figure and mini chart, only for pages the person can open. -->
    @if (sections().length && !sectionsFolded()) { <app-section-cards [cards]="sections()" [look]="sectionLook()" /> }
    <!-- Sakuna review (23 Dec 2026): an overview may put one line above its blocks (Sakuna: the open disasters). -->
    <ng-content select="[lead]" />
    <div class="blocks"><ng-content /></div>
    <!-- Sakuna (owner, 1 Dec 2026): the section cards fold into one row under the blocks, so the page stays about one scroll. -->
    @if (sections().length && sectionsFolded()) {
      <details class="secs"><summary>Open a section <span class="n">{{ sections().length }}</span></summary>
        <app-section-cards [cards]="sections()" [look]="sectionLook()" [heading]="false" />
      </details>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .sample-bar { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); } .sample-bar b { font-weight: 600; }
    .fbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-4); }
    .filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); min-width: 0; }
    .fp { position: relative; display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); max-width: 100%; margin: 0; }
    .fp:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; border-color: var(--brand); box-shadow: var(--focus-ring); }
    .fp select { appearance: none; -webkit-appearance: none; border: 0; background: transparent; color: var(--ink); font: inherit; padding: 0 var(--s-5) 0 0; min-height: var(--ctl-sm); max-width: 100%; cursor: pointer; }
    .fp select:focus-visible, .fp input:focus-visible { outline: none; }
    .fp input { border: 0; background: transparent; color: var(--ink); font: inherit; min-height: var(--ctl-sm); }
    .fp .pl { color: var(--muted); } .fp > app-icon { color: var(--slate); flex: none; }
    .chev { position: absolute; right: var(--s-3); pointer-events: none; display: inline-flex; color: var(--slate); }
    .bfilters { display: contents; } .bfilters .fp { min-height: var(--ctl-lg); border-color: var(--white); }
    .asof { margin: 0; font-size: var(--fs-sm); color: var(--gold-800); }
    .datepill { position: relative; display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-lg); padding: var(--s-1) var(--s-3); border-radius: var(--r-md); background: var(--white); color: var(--ink); max-width: 100%; }
    .datepill:focus-within { outline: 2px solid var(--white); outline-offset: 2px; }
    .datepill .dp { display: flex; flex-direction: column; min-width: 0; }
    .datepill select { appearance: none; -webkit-appearance: none; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-sm); font-weight: 500; padding: 0 var(--s-6) 0 0; cursor: pointer; }
    .datepill select:focus-visible { outline: none; } .datepill .dsub { font-size: var(--fs-xs); color: var(--muted); padding-right: var(--s-6); } .datepill > app-icon { color: var(--slate); }
    .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .fixed { flex-direction: row; align-items: center; min-height: var(--ctl); } .fixed b { color: var(--ink); font-weight: 500; }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .secs { border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); }
    .secs > summary { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-lg); padding: 0 var(--s-4); cursor: pointer; font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .secs > summary .n { min-width: var(--s-6); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); text-align: center; }
    .secs[open] > summary { border-bottom: 1px solid var(--line); }
    .secs > app-section-cards { display: block; padding: var(--s-4); }
    /* 30 Dec 2026 (Ella: a filter row shares the whole width): the filters take what is left beside the parts, or a whole line under them. */
    .fbar.has-parts { justify-content: flex-start; } .fbar.has-parts .filters { flex: 1 1 21rem; } .fbar.has-parts .fp { flex: 1 1 10rem; } .fbar.has-parts .fp select { flex: 1 1 auto; width: 100%; }
    .kpis { display: grid; gap: var(--s-3); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @media (min-width: 768px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (min-width: 1280px) { .kpis { grid-template-columns: repeat(min(6, var(--cols)), minmax(0, 1fr)); } }
    /* Four cards (Tulong, owner 30 Nov 2026) are one row, and two by two on a phone, never three and one. 30 Dec 2026 (no
       dead space): on a tablet or in a narrow window they are one row too, each as wide as on a phone, not two by two and half empty. */
    @media (min-width: 768px) { .kpis.four { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    .blocks { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1000px) { .blocks { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
    /* On a phone the filters stand two by two, one left over across the row. */
    @media (max-width: 480px) { .filters, .fbar.has-parts .filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); flex: 1 1 100%; } .filters > :last-child:nth-child(odd) { grid-column: 1 / -1; } .fp { min-height: var(--ctl-lg); padding-inline: var(--s-2); } .fp > app-icon { display: none; } .fp select { flex: 1; width: 100%; } .datepill { flex: 1 1 100%; } }
  `,
})
export class OverviewFrame {
  protected look(k: Kpi) {
    return LOOK[this.section() + ':' + k.key] ?? null;
  }
  /**
   * GF-02: the board's change badge. The colour follows whether the move is good or bad for this figure (rose when more
   * is worse: incidents, waits, pending; green when more is better: released, verified, collected). The arrow and the
   * words say the direction, so nothing rests on the colour.
   */
  /** QA5-09: "Open requests, day by day: 0 on 5 Nov to 2 on 11 Nov, highest 2; 3 days with no figure". */
  /** A figure written in words ("Same day", "Under 1 hour"), not a count or an amount. */
  protected inWords(k: Kpi): boolean {
    return /[a-z]{3}/i.test(String(k.value ?? ''));
  }

  /** Nothing moved: no change against the earlier range and the same value every day. */
  protected flat(k: Kpi): boolean {
    const p = (k.spark ?? []).filter((v): v is number => typeof v === 'number');
    return badge0(this.badge(k)) && p.length > 1 && p.every((v) => v === p[0]);
  }

  protected sparkLabel(k: Kpi): string {
    const p = k.spark ?? [],
      d = k.sparkDates ?? [];
    const known = p.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
    if (!known.length) return '';
    const u = k.sparkUnit ?? '',
      f = (n: number) =>
        u === 'centavos'
          ? peso(n)
          : u === 'percent'
            ? Math.round(n * 10) / 10 + '%'
            : u === 'minutes'
              ? duration(n)
              : u === 'days' || u === 'working_days'
                ? medianDays(n).replace(/ days?$/, '') + (u === 'working_days' ? ' working days' : ' days')
                : num(n);
    const day = (i: number) => (d[i] ? ' on ' + dateShort(d[i]) : '');
    const a = known[0],
      b = known[known.length - 1],
      gaps = p.length - known.length;
    return (
      k.label +
      ', day by day: ' +
      f(a.v) +
      day(a.i) +
      (known.length > 1 ? ' to ' + f(b.v) + day(b.i) : '') +
      ', highest ' +
      f(Math.max(...known.map((x) => x.v))) +
      (gaps ? '; ' + gaps + (gaps === 1 ? ' day' : ' days') + ' with no figure' : '')
    );
  }
  protected badge(k: Kpi) {
    const c = k.change;
    if (!c) return null;
    const worse = WORSE_WHEN[this.section() + ':' + k.key] ?? 'up';
    const bad = c.arrow === '=' ? null : (c.arrow === '▲') === (worse === 'up');
    return {
      arrow: c.arrow === '▲' ? '↑' : c.arrow === '▼' ? '↓' : '=',
      short: c.short ?? '',
      words: c.text,
      tone: (bad === null ? 'slate' : bad ? 'rose' : 'green') as KpiDelta['tone'],
    };
  }
  /** The card's change chip: "No change" when nothing moved, else the arrow and amount in its good-or-bad colour. */
  protected delta(k: Kpi): KpiDelta | null {
    if (k.state !== 'ok' && k.state !== 'partial') return null;
    if (this.flat(k)) return { text: 'No change', tone: 'slate' };
    const b = this.badge(k);
    return b ? { text: b.arrow + ' ' + b.short, words: b.words, tone: b.tone } : null;
  }
  /** "Partial data" and the tile's own chips ("Test payments"), under its explanation. */
  protected tags(k: Kpi): { text: string; tone: string }[] {
    return [
      ...(k.state === 'partial' ? [{ text: 'Partial data', tone: 'tone-gold' }] : []),
      ...(k.chips ?? []).map((c) => ({ text: c, tone: 'tone-slate' })),
    ];
  }
  /** The words in the figure's place: the tile's own ("Too few cases to measure"), or its state. */
  protected say(k: Kpi): string {
    switch (k.state) {
      case 'ok':
      case 'partial':
        return k.say ?? '';
      case 'loading':
        return 'Loading…';
      case 'denied':
        return k.say || 'Not in your access';
      case 'unavailable':
        return 'Not available';
      case 'error':
        return 'Could not load';
      case 'not_recorded':
        return 'Not recorded';
    }
  }
  private readonly access = inject(AccessService);
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly section = input.required<OverviewSection>();
  readonly ctl = input.required<OverviewController>();
  readonly kpis = input<Kpi[]>([]);
  /** "Test data" when every reply on the page says so; otherwise nothing. */
  readonly allTest = input(false);
  readonly chip = input('');
  readonly sectionFilter = input<SectionFilter | null>(null);
  /** The `generated_at` of every reply shown. */
  readonly generated = input<(string | null | undefined)[]>([]);
  readonly testPayments = input(false);
  /** Q-56: the server's `can_export` on the page's reply; followed exactly when present, else the portal's rule. */
  readonly serverExport = input<boolean | null | undefined>(undefined);
  /** GF-03: the page's section cards (each page builds its own from its figures). */
  readonly sections = input<SectionCard[]>([]);
  /** `kpi`: the section cards in the key-figure look, chart along the bottom (Residents board, owner 24 Nov 2026). */
  readonly sectionLook = input<'mini' | 'kpi'>('mini');
  /** The section cards as one "Open a section" row under the blocks, opened on demand. */
  readonly sectionsFolded = input(false);
  /** A page in parts (the Sakuna overview's Response and Evacuation and relief): the buttons above the figures. */
  readonly parts = input<{ key: string; label: string }[]>([]);
  readonly part = input('');
  readonly partChange = output<string>();
  protected readonly presets = PRESETS;
  protected readonly tab = computed(() => tabByKey(this.section())!);
  protected readonly title = computed(() => OVERVIEW_TITLE[this.section()]);
  protected readonly desc = computed(() => OVERVIEW_DESC[this.section()]);
  protected readonly pill = computed(() => (this.allTest() ? 'Test data' : ''));
  protected readonly canExport = computed(() => {
    const s = this.serverExport();
    return typeof s === 'boolean' ? s : canExportOverview(this.access.current(), this.section());
  });
  protected readonly exporting = signal(false);
  /** UX-20: with three or more tiles plainly out of access, only the readable ones are drawn, then one line. */
  private readonly denied = computed(() => this.kpis().filter(plainlyDenied));
  protected readonly shownKpis = computed(() => (this.denied().length >= 3 ? this.kpis().filter((k) => !plainlyDenied(k)) : this.kpis()));
  /** A few readable tiles keep tile width (at least three columns), not one stretched tile. */
  protected readonly kpiCols = computed(() => Math.max(3, this.shownKpis().length));
  /** Option B (owner, 24 Nov 2026: "don't make the kpi cards bigger"): each overview's cards keep the height they had. */
  protected readonly kpiHeight = computed(() => KPI_HEIGHT[this.section()]);
  protected readonly foldedKpis = computed(() => (this.denied().length >= 3 ? moreDenied(this.denied().length) : ''));
  protected readonly queryFn = () => this.ctl().apiQuery();

  /** The custom range being typed, and whether "Custom" is picked before a valid range exists. */
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly customPicked = signal(false);
  protected readonly shownPreset = computed<RangePreset>(() => (this.customPicked() ? 'custom' : this.ctl().filters().preset));
  protected readonly customProblem = computed(() =>
    this.shownPreset() === 'custom' && this.customPicked() ? rangeProblem(this.from(), this.to(), MAX_RANGE_DAYS_OF[this.section()]) : '',
  );

  protected readonly filtersLine = computed(() => {
    const c = this.ctl(),
      f = c.filters(),
      s = this.sectionFilter();
    const b = f.barangay || c.choices().all;
    const sec = s ? (s.options.find((o) => o.value === f.section)?.label ?? s.all) : '';
    return [rangeWords(c), b, sec].filter(Boolean).join(' · ');
  });
  /** The date pill's second line: the range and the barangay choice, as the boards print it. */
  protected readonly dateSub = computed(() => {
    const c = this.ctl(),
      f = c.filters();
    return rangeText(f.from, f.to) + ' · ' + (f.barangay || c.choices().all.replace(/^All/, 'all'));
  });
  /** FE-16 (owner): no "Figures as of" or timing note; only a failed automatic update is said. */
  protected readonly refreshLine = computed(() => {
    if (!this.ctl().failing()) return '';
    const t = this.generated()
      .filter((g): g is string => !!g)
      .sort()[0];
    return 'Could not update automatically' + (t ? '; showing what was read at ' + clockTime(t) : '') + '. Trying again shortly.';
  });
  protected preset(p: RangePreset) {
    if (p === 'custom') {
      this.from.set(this.ctl().filters().from);
      this.to.set(this.ctl().filters().to);
      this.customPicked.set(true);
      return;
    }
    this.customPicked.set(false);
    this.ctl().set({ preset: p });
  }
  /** A typed custom date: the range is applied as soon as it is valid (at most 366 days; Sakuna 3660). */
  protected edit(end: 'from' | 'to', value: string) {
    if (!this.customPicked()) {
      this.from.set(this.ctl().filters().from);
      this.to.set(this.ctl().filters().to);
      this.customPicked.set(true);
    }
    (end === 'from' ? this.from : this.to).set(value);
    if (rangeProblem(this.from(), this.to(), MAX_RANGE_DAYS_OF[this.section()])) return;
    this.ctl().set({ preset: 'custom', from: this.from(), to: this.to() });
  }
  protected toggleExport() {
    if (this.exporting()) this.closeExport();
    else this.exporting.set(true);
  }
  protected closeExport() {
    this.exporting.set(false);
    // Focus goes back to the Export button (§1.6).
    queueMicrotask(() => (this.host.nativeElement.querySelector('.banner .btn.gold') as HTMLElement | null)?.focus());
  }
}
