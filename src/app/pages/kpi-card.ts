import { Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';
import { segments } from './overview/charts';
import { num } from '../core/money';

/** The change chip beside a figure: green when the move is good, rose when it is bad, slate for no change, gold for "since you looked". */
export interface KpiDelta {
  /** What the chip shows ("↑ 4", "No change", "+2 since you looked"). */
  text: string;
  /** The change in words, for screen readers and the tooltip ("Up 4 since 7 days ago"); the chip's text is then hidden from them. */
  words?: string;
  tone: 'green' | 'rose' | 'slate' | 'gold';
}

/** One part of a figure made of two ("Tulong 1"), with the list that shows it; no link: plain text. */
export interface KpiPart {
  text: string;
  link: string | null;
  query?: Record<string, string> | null;
  /** Where it leads, for screen readers ("Open applications"). */
  words?: string;
}

/** A card's icon tone class (as the pages name them: `tone-brand-soft`, `tone-gold` …, or `blue`, `gold` …) to its colour. */
const TONE: Record<string, string> = {
  'brand-soft': 'var(--brand)',
  brand: 'var(--brand)',
  gold: 'var(--gold)',
  green: 'var(--green)',
  rose: 'var(--rose)',
  blue: 'var(--processing)',
  slate: 'var(--slate)',
};

/** Where the line of a series that never moves sits, and the empty dashed line (per cent of the chart's height). */
const FLAT_Y = 74;
const TOP = 14;
const BOTTOM = 90;
/** How far past the line's end the shading runs, so it still reaches the card's edge (the card clips the rest). */
const PAST = 50;
/** Each chart's own gradient id, so cards in different tones on one page never share one. */
let chartIds = 0;

/** A smooth line through the points that never overshoots them (monotone cubic, Fritsch–Carlson). */
function smoothPath(p: { x: number; y: number }[]): string {
  const f = (n: number) => n.toFixed(2);
  if (p.length < 3) return p.map((q, i) => (i ? 'L' : 'M') + f(q.x) + ' ' + f(q.y)).join(' ');
  const n = p.length,
    dx: number[] = [],
    m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = p[i + 1].x - p[i].x;
    m[i] = (p[i + 1].y - p[i].y) / dx[i];
  }
  const t = p.map((_, i) => (i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i],
      b = t[i + 1] / m[i],
      s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = 'M' + f(p[0].x) + ' ' + f(p[0].y);
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d +=
      ' C' +
      f(p[i].x + h) +
      ' ' +
      f(p[i].y + t[i] * h) +
      ' ' +
      f(p[i + 1].x - h) +
      ' ' +
      f(p[i + 1].y - t[i + 1] * h) +
      ' ' +
      f(p[i + 1].x) +
      ' ' +
      f(p[i + 1].y);
  }
  return d;
}

/**
 * Option B (owner, 24 Nov 2026): the key-figure card's chart, edge to edge along the bottom of the card and as tall as
 * the room the text leaves. A smooth line in the card's tone over a soft area, and a dot with a white ring on the latest
 * point. A null is a gap; a known value between two gaps is a small dot. With fewer than two known points it is a faint
 * dashed line at the height a flat line takes, so the charts in a row line up, with the page's short reason, if it has one.
 * The chart is named for screen readers by `label`, or else by its first and last values.
 *
 * The line and its dots are drawn in one box (`.plot`) that stops a corner radius short of the card's right edge and a
 * little above its bottom, so the latest-point dot sits exactly on the end of the line and its ring is never cut by the
 * card's rounded corner (designer, 10 Dec 2026: the dot used to be pulled in from the edge while the line ran on to it).
 * The shading runs on past the dot at the latest level to the card's edge.
 */
@Component({
  selector: 'app-kpi-chart',
  template: `
    <div class="plot">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" [class.empty]="!shape()" [attr.role]="name() ? 'img' : null" [attr.aria-label]="name() || null" [attr.aria-hidden]="name() ? null : 'true'">
      @if (shape(); as s) {
        <defs>
          <linearGradient [attr.id]="fillId" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="top" /><stop offset="1" class="end" /></linearGradient>
        </defs>
        @for (a of s.areas; track $index) { <path class="area" [attr.d]="a" [attr.fill]="'url(#' + fillId + ')'" /> }
        @for (l of s.lines; track $index) { <path class="line" [attr.d]="l" vector-effect="non-scaling-stroke" /> }
      } @else {
        <path class="none" [attr.d]="'M0 ' + flatY + ' L' + (100 + past) + ' ' + flatY" vector-effect="non-scaling-stroke" />
      }
    </svg>
    @if (shape(); as s) {
      @for (d of s.lone; track $index) { <span class="lone" aria-hidden="true" [style.left]="'max(var(--s-1), ' + d.x + '%)'" [style.top.%]="d.y"></span> }
      <span class="dot" aria-hidden="true" [style.left.%]="s.end.x" [style.top.%]="s.end.y"></span>
    } @else if (emptyText()) {
      <span class="why">{{ emptyText() }}</span>
    }
    </div>
  `,
  styles: `
    :host { position: relative; display: block; min-height: 0; overflow: hidden; }
    .plot { position: absolute; top: 0; left: 0; right: var(--r-lg); bottom: var(--s-2); }
    svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; overflow: visible; }
    .line { fill: none; stroke: var(--kpi-tone, var(--brand)); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
    /* Owner (9 Dec 2026): the shading under the line must not blend with the page's pale green. It is strong under the
       line and fades to the card's white at the bottom edge. */
    .top { stop-color: var(--kpi-tone, var(--brand)); stop-opacity: 0.38; }
    .end { stop-color: var(--kpi-tone, var(--brand)); stop-opacity: 0; }
    .none { fill: none; stroke: var(--muted); stroke-opacity: 0.4; stroke-width: 1.5; stroke-dasharray: 4 5; }
    .dot, .lone { position: absolute; border-radius: 50%; background: var(--kpi-tone, var(--brand)); transform: translate(-50%, -50%); }
    .dot { width: 10px; height: 10px; box-shadow: 0 0 0 3px var(--white); }
    .lone { width: 5px; height: 5px; }
    .why { position: absolute; left: calc(var(--s-3) + var(--s-0)); right: calc(var(--s-3) + var(--s-0) - var(--r-lg)); bottom: calc(26% + var(--s-1)); font-size: var(--fs-xs); line-height: 1.3; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
})
export class KpiChart {
  /** One value per day; null where the figure is not known for that day. */
  readonly points = input<readonly (number | null)[] | null | undefined>([]);
  /** What a screen reader hears for the chart; empty: "Trend over the range: from X to Y" when there is a line. */
  readonly label = input('');
  /** Why there is no line, said over the dashed line ("Trend starts when claims are recorded"); empty: nothing. */
  readonly emptyText = input('');
  protected readonly flatY = FLAT_Y;
  protected readonly past = PAST;
  protected readonly fillId = 'kpi-fill-' + ++chartIds;
  protected readonly shape = computed(() => {
    const ys = this.points() ?? [];
    const known = ys.filter((v): v is number => typeof v === 'number');
    if (known.length < 2) return null;
    const lo = Math.min(...known),
      hi = Math.max(...known);
    const xs = ys.map((_, i) => (i * 100) / (ys.length - 1));
    const y = (v: number) => (hi === lo ? FLAT_Y : TOP + (1 - (v - lo) / (hi - lo)) * (BOTTOM - TOP));
    const segs = segments(
      xs,
      ys.map((v) => (v === null ? null : y(v))),
    );
    const last = [...ys.keys()].reverse().find((i) => ys[i] !== null)!;
    const runs = segs.filter((s) => s.length > 1);
    // The run that ends on the latest point carries its shading on, level, past the dot to the card's edge.
    const tail = (s: { x: number; y: number }[]) => {
      const e = s[s.length - 1];
      return e.x === xs[last] ? ' L' + (100 + PAST) + ' ' + e.y.toFixed(2) + ' L' + (100 + PAST) + ' 100' : ' L' + e.x.toFixed(2) + ' 100';
    };
    return {
      lines: runs.map(smoothPath),
      areas: runs.map((s) => smoothPath(s) + tail(s) + ' L' + s[0].x.toFixed(2) + ' 100 Z'),
      lone: segs.filter((s) => s.length === 1 && s[0].x !== xs[last]).map((s) => s[0]),
      end: { x: xs[last], y: y(ys[last]!) },
    };
  });
  protected readonly name = computed(() => {
    if (this.label()) return this.label();
    const known = (this.points() ?? []).filter((v): v is number => typeof v === 'number');
    return known.length > 1 ? 'Trend over the range: from ' + num(known[0]) + ' to ' + num(known[known.length - 1]) : '';
  });
}

/**
 * Option B key-figure card (owner, 24 Nov 2026: "focus more on the graphs and numbers", "more compressed", "don't make the
 * kpi cards bigger"). One card for every dashboard and overview: a white card with a tone line along the top and the icon
 * on a solid tone tile (owner, 19 and 23 Nov 2026). The text is compressed at the top: the icon and the label on one line,
 * the figure and its change chip on one line, and the explanation in at most two lines (the full text stays in the page
 * for screen readers and shows as a tooltip). The chart takes the rest of the card, edge to edge.
 *
 * The card keeps the height the page gives it in `--kpi-h` (each page sets the height its cards had before), so the chart
 * is as tall as the room left. `chart` false: no chart area, for a card too short for one.
 */
@Component({
  selector: 'app-kpi-card',
  imports: [Icon, KpiChart, NgTemplateOutlet, RouterLink],
  host: { '[style.--kpi-tone]': 'toneColour()' },
  template: `
    <ng-template #body>
      <span class="kbody" [class.split]="side()">
      <span class="kt">
        <span class="lab"><span class="ico" aria-hidden="true"><app-icon [name]="icon()" [size]="12" /></span><span class="name" [attr.title]="label()">{{ label() }}</span></span>
        <span class="num" [class.wraps]="!say() && !words()">
          @if (say()) {
            <span class="say" [attr.title]="say()">{{ say() }}</span>
          } @else {
            <b class="val" [class.words]="words()" [class.long]="!words() && value().length > 10" [attr.title]="words() ? value() : null">{{ value() }}@if (unit()) { <span class="unit">{{ unit() }}</span> }</b>
          }
          @if (delta(); as d) {
            <span [class]="'chg ' + d.tone" [attr.title]="d.words || d.text">@if (d.words) { <span aria-hidden="true">{{ d.text }}</span><span class="sr-only">{{ d.words }}</span> } @else { {{ d.text }} }</span>
          }
        </span>
        <span class="notes" [class.free]="parts().length">
          @if (parts().length) {
            <span class="parts">@for (p of parts(); track p.text) { @if (p.link) { <a class="part" [routerLink]="p.link" [queryParams]="p.query">{{ p.text }}<span class="sr-only">, {{ p.words }}</span></a> } @else { <span class="part">{{ p.text }}</span> } }</span>
          }
          <span class="sub" [class.one]="tags().length" [attr.title]="noteTitle() || note() || null">{{ note() }}</span>
          @if (tags().length) { <span class="tags">@for (t of tags(); track t.text) { <span [class]="'tg ' + t.tone" [attr.title]="t.text">{{ t.text }}</span> }</span> }
        </span>
      </span>
      @if (side()) { <span class="kside"><ng-content select="[kpiSide]" /></span> }
      </span>
      @if (chart()) { <app-kpi-chart [points]="series()" [label]="chartLabel()" [emptyText]="emptyText()" /> }
      @if (linkWords()) { <span class="sr-only">{{ linkWords() }}</span> }
    </ng-template>
    @if (link(); as to) {
      <a class="kc lift" [class.nochart]="!chart()" [routerLink]="to" [queryParams]="query()" [queryParamsHandling]="queryHandling()"><ng-container *ngTemplateOutlet="body" /></a>
    } @else {
      <div class="kc" [class.nochart]="!chart()"><ng-container *ngTemplateOutlet="body" /></div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .kc { display: flex; flex-direction: column; height: var(--kpi-h, auto); overflow: hidden; border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line);
      box-shadow: inset 0 3px 0 var(--kpi-tone), var(--shadow); color: var(--ink); text-decoration: none; min-width: 0; }
    .kt { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3) calc(var(--s-3) + var(--s-0)) 0; min-width: 0; }
    .nochart .kt { padding-bottom: var(--s-3); }
    /* Owner, 11 Dec 2026 (no dead space): a card may put a small breakdown beside its figure ([kpiSide]). */
    .kbody { display: flex; flex-direction: column; min-width: 0; }
    .kbody.split { flex-direction: row; flex: 1 1 auto; }
    .split .kt { flex: 1 1 52%; }
    .kside { flex: 0 1 48%; min-width: 0; display: flex; flex-direction: column; justify-content: center; padding: var(--s-3) var(--s-3) var(--s-3) 0; }
    /* A board that makes its cards a "kpi" container (the relief Overview): a card too narrow for the breakdown beside its
       figure puts it under the figure, so no label is cut off. */
    @container kpi (max-width: 16rem) {
      .kbody.split { flex-direction: column; }
      .split .kt { flex: none; padding-bottom: 0; }
      .kside { flex: 1 1 auto; justify-content: flex-end; padding: var(--s-2) calc(var(--s-3) + var(--s-0)) var(--s-3); }
    }
    /* UI review FE-09 (3 Dec 2026): room for two lines of the label on every card, so the figures in a row share one line even when one label wraps. */
    .lab { display: flex; align-items: center; gap: calc(var(--s-1) + var(--s-0)); min-width: 0; min-height: calc(2 * 1.3 * var(--fs-xs)); font-size: var(--fs-xs); font-weight: 500; color: var(--muted); line-height: 1.3; }
    .lab .name { flex: 1 1 auto; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
    .ico { flex: none; width: var(--s-5); height: var(--s-5); border-radius: calc(var(--r-sm) - var(--s-0)); display: inline-flex; align-items: center; justify-content: center; background: var(--kpi-tone); color: var(--white); }
    .num { display: flex; align-items: center; gap: calc(var(--s-1) + var(--s-0)); height: var(--s-7); margin-top: var(--s-0); min-width: 0; }
    /* PAY-25, X11: a change that does not fit beside a long amount goes under it, never cut off (30 Dec 2026: any figure, "= Same" was cut in a narrow card). */
    .num.wraps { flex-wrap: wrap; height: auto; min-height: var(--s-7); }
    .wraps .chg { flex: none; max-width: 100%; }
    .val { flex: none; font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -0.02em; line-height: 1.1; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .val.words, .say { flex: 0 1 auto; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; line-height: 1; }
    .val.words { font-size: var(--fs-lg); letter-spacing: 0; }
    /* 30 Dec 2026: an amount such as ₱1,234,567.00 was cut off at the card's edge in a narrow window. */
    @media (max-width: 1150px) { .val.long { font-size: var(--fs-xl); } }
    .say { font-size: var(--fs-sm); line-height: 1.2; color: var(--text); }
    .unit { margin-left: var(--s-1); font-size: var(--fs-sm); font-weight: 400; letter-spacing: 0; color: var(--muted); }
    .chg { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: var(--s-0) calc(var(--s-1) + var(--s-0)); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 500; line-height: 1.3; font-variant-numeric: tabular-nums; }
    .chg.green { background: var(--green-50); color: var(--green); } .chg.rose { background: var(--rose-50); color: var(--rose); }
    .chg.slate { background: var(--slate-50); color: var(--slate); } .chg.gold { background: var(--gold-50); color: var(--gold-800); }
    .notes { display: flex; flex-direction: column; height: var(--kpi-notes, 2.7em); font-size: var(--fs-xs); line-height: 1.35; min-width: 0; }
    /* Each part is a link of its own, tall enough to press. */
    .notes.free { height: auto; min-height: var(--kpi-notes, 2.7em); }
    .parts { display: flex; flex-wrap: wrap; gap: 0 var(--s-3); } .part { display: inline-flex; align-items: center; min-height: var(--s-6); color: var(--muted); } a.part { color: var(--brand-700); font-weight: 500; text-decoration: underline; }
    .sub { color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
    .sub.one { -webkit-line-clamp: 1; }
    .tags { display: flex; gap: var(--s-1); min-width: 0; overflow: hidden; }
    .tg { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 calc(var(--s-1) + var(--s-0)); border-radius: var(--r-pill); font-weight: 500; }
    app-kpi-chart { flex: 1 1 0; margin-top: var(--s-1); }
  `,
})
export class KpiCard {
  readonly label = input.required<string>();
  readonly icon = input('dash');
  /** The icon tone: `tone-brand-soft`, `tone-gold`, `tone-green`, `tone-rose`, `tone-blue`, `tone-slate` (or without `tone-`). */
  readonly tone = input('tone-brand-soft');
  readonly value = input<string>('');
  readonly unit = input('');
  /** The figure is in words ("Under 1 hour"): smaller, in up to two lines. */
  readonly words = input(false);
  /** Shown in the figure's place instead of it ("Loading…", "Not in your access", "Too few cases to measure"). */
  readonly say = input('');
  /** The explanation under the figure: two lines at most on screen, all of it for screen readers and in the tooltip. */
  readonly note = input('');
  /** UI review FE-09: a longer form of the explanation for the tooltip, when the card shows a shorter one. */
  readonly noteTitle = input('');
  readonly delta = input<KpiDelta | null>(null);
  /** The card shows the content marked `kpiSide` beside the figure (a small breakdown), filling the card's width. */
  readonly side = input(false);
  /** Small labels on the line under the explanation ("Partial data", "Test payments"), in a pill tone (`tone-gold`, `tone-slate`). */
  readonly tags = input<readonly { text: string; tone: string }[]>([]);
  /** The figure's daily values for the chart; fewer than two known values draw the empty dashed line. */
  readonly series = input<readonly (number | null)[] | null | undefined>([]);
  readonly chart = input(true);
  readonly chartLabel = input('');
  readonly emptyText = input('');
  /** The figure's parts, each a link to its own list, in the note's place. Use with no `link`: a link can't hold links. */
  readonly parts = input<readonly KpiPart[]>([]);
  /** The page the card opens; null: a card that leads nowhere is not a link. */
  readonly link = input<string | readonly unknown[] | null | undefined>(null);
  readonly query = input<Record<string, string> | null | undefined>(null);
  readonly queryHandling = input<'merge' | null>(null);
  /** Where the card leads, for screen readers ("Open resident registry"). */
  readonly linkWords = input('');
  protected readonly toneColour = computed(() => TONE[this.tone().replace(/^tone-/, '')] ?? 'var(--brand)');
}
