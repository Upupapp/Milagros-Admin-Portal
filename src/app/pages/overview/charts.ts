import { Component, DestroyRef, ElementRef, Signal, computed, inject, input, signal } from '@angular/core';
import { num } from '../../core/money';
import { fmtDate, monthYear } from '../../core/dates';
import { InfoTip } from '../info-tip';

/**
 * GF-01 (GRAPH-FIDELITY §10): the chart kit of Kim's six dashboard boards. Inline SVG or plain HTML with the portal's
 * colour tokens only (callers pass `var(--token)` strings). Nothing here invents a value: an empty series draws its frame
 * with zero-height marks and "0" labels, a null point is a gap (never interpolated), and every chart carries an
 * `aria-label` sentence built from its figures plus a table of the same numbers (visually hidden unless `table` is set,
 * GRAPH-FIDELITY §8). Designer (9 Dec 2026): each chart also shows the figures under the pointer, or under the keyboard
 * (Tab to the chart, then the arrow keys), in a small card in the portal's own style (`ChartHover`, `app-chart-tip`).
 *
 * Charts with text inside the SVG measure their own width, so labels stay at their true size at 390 px.
 */

// ------------------------------------------------------------------ helpers

/** The host's content width, following resizes (jsdom and the first paint use the fallback). */
function hostWidth(fallback: number): Signal<number> {
  const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  const w = signal(fallback);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((e) => {
      const x = Math.floor(e[0]?.contentRect.width ?? 0);
      if (x > 40 && x !== w()) w.set(x);
    });
    ro.observe(el);
    inject(DestroyRef).onDestroy(() => ro.disconnect());
  }
  return w;
}

/** The host's height, following resizes: a chart that fills its card draws to it. 0 until measured. */
function hostHeight(fallback: number): Signal<number> {
  const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  const h = signal(fallback);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((e) => {
      const y = Math.floor(e[0]?.contentRect.height ?? 0);
      if (y > 40 && Math.abs(y - h()) > 1) h.set(y);
    });
    ro.observe(el);
    inject(DestroyRef).onDestroy(() => ro.disconnect());
  }
  return h;
}

const fmt = (n: number) => num(n);
/** Each line chart's own gradient ids, so two charts on one page never share one. */
let lineChartIds = 0;

// ------------------------------------------------------------------ hover and focus details (designer, 9 Dec 2026)

/** One line of a chart's detail card: an optional swatch, a name and its figure. */
export interface TipRow {
  label: string;
  value: string;
  tone?: string;
}
export interface TipData {
  title: string;
  rows: TipRow[];
  note?: string;
}

/**
 * The detail card of one chart: which mark is active and where its card sits, in the chart's own box. Pointer: the
 * mark under it. Keyboard: Tab to the chart, then ← → (or ↑ ↓), Home and End; Escape closes. The card never covers
 * the mark it describes: it sits above it, or below when the mark is at the top.
 */
export class ChartHover {
  private readonly host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  readonly data = signal<TipData | null>(null);
  readonly at = signal({ x: 0, y: 0, side: 'mid' as 'left' | 'mid' | 'right', below: false });
  readonly active = signal<number | null>(null);
  /** Show `d` for mark `i`, anchored at (x, y) in the chart's own box (the top centre of the mark). */
  show(i: number, d: TipData, x: number, y: number) {
    const w = this.host.clientWidth || 600;
    this.active.set(i);
    this.data.set(d);
    this.at.set({ x, y, side: x < 96 ? 'left' : x > w - 96 ? 'right' : 'mid', below: y < 72 });
  }
  /** The same, anchored to an element of an HTML chart. */
  showAt(i: number, d: TipData, el: Element | null) {
    if (!el) return;
    const h = this.host.getBoundingClientRect(),
      r = el.getBoundingClientRect();
    this.show(i, d, r.left - h.left + r.width / 2, r.top - h.top);
  }
  /** For marks a page draws itself: anchor to `el`, measured inside `box` (the positioned box the card sits in). */
  showIn(box: Element, i: number, d: TipData, el: Element | null) {
    if (!el) return;
    const h = box.getBoundingClientRect(),
      r = el.getBoundingClientRect(),
      x = r.left - h.left + r.width / 2,
      y = r.top - h.top;
    this.active.set(i);
    this.data.set(d);
    this.at.set({ x, y, side: x < 96 ? 'left' : x > h.width - 96 ? 'right' : 'mid', below: y < 72 });
  }
  hide() {
    this.active.set(null);
    this.data.set(null);
  }
  /** The mark the key moves to among `n`, or null (Escape closes the card). */
  key(ev: KeyboardEvent, n: number): number | null {
    if (!n) return null;
    const cur = this.active() ?? -1;
    let next: number | null = null;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') next = Math.min(n - 1, cur + 1);
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') next = cur < 0 ? n - 1 : Math.max(0, cur - 1);
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = n - 1;
    else if (ev.key === 'Escape') this.hide();
    if (next !== null) ev.preventDefault();
    return next;
  }
}

/** Share of a whole in whole percent ("12%"), or '' when there is no whole. */
export const shareText = (v: number, whole: number) => (whole > 0 ? Math.round((v / whole) * 100) + '%' : '');

/** The detail card itself: a white card with the portal's line, corner and shadow, inside the chart's box. */
@Component({
  selector: 'app-chart-tip',
  template: `
    @if (hover().data(); as d) {
      <div class="tip" role="status" aria-live="polite" [class.left]="hover().at().side === 'left'" [class.right]="hover().at().side === 'right'" [class.below]="hover().at().below" [style.left.px]="hover().at().x" [style.top.px]="hover().at().y">
        <b class="tt">{{ d.title }}</b>
        @for (r of d.rows; track $index) { <span class="tr">@if (r.tone) { <i [style.background]="r.tone" aria-hidden="true"></i> }<span class="tl">{{ r.label }}</span><b>{{ r.value }}</b></span> }
        @if (d.note) { <span class="tn">{{ d.note }}</span> }
      </div>
    }
  `,
  styles: `
    :host { position: absolute; inset: 0; pointer-events: none; z-index: 4; }
    .tip { --tx: -50%; --ty: calc(-100% - var(--s-2)); position: absolute; transform: translate(var(--tx), var(--ty)); display: flex; flex-direction: column; gap: var(--s-1); min-width: 10rem; max-width: 17rem; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow); font-size: var(--fs-xs); line-height: 1.35; color: var(--text); }
    .tip.left { --tx: calc(-1 * var(--s-4)); } .tip.right { --tx: calc(-100% + var(--s-4)); } .tip.below { --ty: var(--s-5); }
    .tt { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .tr { display: flex; align-items: center; gap: var(--s-2); } .tl { flex: 1; min-width: 0; }
    .tr i { flex: none; width: 8px; height: 8px; border-radius: 2px; } .tr b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .tn { margin-top: var(--s-0); padding-top: var(--s-1); border-top: 1px solid var(--line); color: var(--muted); }
  `,
})
export class ChartTip {
  readonly hover = input.required<ChartHover>();
}

/** Rows of an HTML chart: the row under the pointer lights up, the others fade. */
const ROW_HOVER_STYLES = `
  .hv-row { transition: background-color 0.15s ease, opacity 0.15s ease; border-radius: var(--r-sm); }
  .hv-list.hov .hv-row:not(.on) { opacity: 0.55; } .hv-row.on { background: var(--brand-wash); }
  .hv-list:focus { outline: none; } .hv-list:focus-visible { outline: 2px solid var(--brand); outline-offset: var(--s-1); border-radius: var(--r-sm); }
  @media (prefers-reduced-motion: reduce) { .hv-row { transition: none; } }
`;

/** The look every interactive chart shares: a focus ring on the chart, the other marks fade while one is active. */
const HOVER_STYLES = `
  :host { position: relative; }
  svg[tabindex]:focus { outline: none; } svg[tabindex]:focus-visible { outline: 2px solid var(--brand); outline-offset: var(--s-1); border-radius: var(--r-sm); }
  .mk { transition: opacity 0.15s ease; } svg.hov .mk:not(.on) { opacity: 0.4; }
  .hit { fill: transparent; } .band { fill: var(--brand-wash); }
  @media (prefers-reduced-motion: reduce) { .mk { transition: none; } }
`;
/** "4 Nov" and "4": the board's day labels (dates are Manila calendar days already). */
/** "Nov 2026": the label of a monthly bucket. */
export const monthShort = (d: string) => monthYear(d.slice(0, 10));
export const dayShort = (d: string) => fmtDate(d.slice(0, 10)).replace(/ \d{4}$/, '');
export const dayNumber = (d: string) => String(Number(d.slice(8, 10)));

/** Gridline values from 0: a "nice" step so `count` steps reach the largest value (whole steps for counts). */
export function niceTicks(max: number, count = 3, whole = true): number[] {
  if (!(max > 0)) return Array.from({ length: count + 1 }, (_, i) => i);
  const raw = max / count,
    mag = Math.pow(10, Math.floor(Math.log10(raw))),
    norm = raw / mag;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10) * mag;
  if (whole) step = Math.max(1, Math.ceil(step));
  const out = [0];
  while (out[out.length - 1] < max) out.push(+(out.length * step).toFixed(6));
  return out;
}

/** Gridline values for a line that need not start at zero (a running total): nice steps around [min, max]. */
export function niceRange(min: number, max: number, count = 3): number[] {
  if (!(max > min)) return min > 0 ? niceTicks(min, count) : niceTicks(0, count);
  const raw = (max - min) / count,
    mag = Math.pow(10, Math.floor(Math.log10(raw))),
    norm = raw / mag;
  const step = Math.max(1, (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag);
  const lo = Math.floor(min / step) * step,
    out = [lo];
  while (out[out.length - 1] < max) out.push(lo + out.length * step);
  return out;
}

/** Shares of a whole in whole units that add up to `of` (largest remainder; ties keep the caller's order). */
export function largestRemainder(values: number[], of = 100): number[] {
  const total = values.reduce((n, v) => n + Math.max(0, v), 0);
  if (!total) return values.map(() => 0);
  const raw = values.map((v) => (Math.max(0, v) * of) / total),
    out = raw.map(Math.floor);
  let left = of - out.reduce((n, v) => n + v, 0);
  raw
    .map((r, i) => [r - Math.floor(r), i] as const)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .forEach(([, i]) => {
      if (left > 0) {
        out[i]++;
        left--;
      }
    });
  return out;
}

/** Which x labels to print when there are too many for the width: every k-th, and always the last. */
function labelEvery(n: number, step: number, minGap = 44): (i: number) => boolean {
  const k = Math.max(1, Math.ceil(minGap / Math.max(1, step)));
  return (i) => i % k === 0 || (i === n - 1 && (n - 1) % k >= Math.ceil(k / 2));
}

/** A polyline through the defined points, split at each gap. */
export function segments(xs: number[], ys: (number | null)[]): { x: number; y: number }[][] {
  const out: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  ys.forEach((y, i) => {
    if (y === null) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push({ x: xs[i], y });
  });
  if (cur.length) out.push(cur);
  return out;
}
const pathOf = (pts: { x: number; y: number }[]) => pts.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');

export interface LegendItem {
  label: string;
  tone: string;
  kind?: 'line' | 'square' | 'dot' | 'ring';
  value?: string;
}

// ------------------------------------------------------------------ the shared table and legend

/** The same numbers as the chart beside it (GRAPH-FIDELITY §8): hidden for screen readers only, or shown. */
@Component({
  selector: 'app-chart-table',
  template: `
    <div [class.sr-only]="!visible()"><table class="ct">
      <caption [class.sr-only]="!visible()">{{ caption() }}</caption>
      <thead><tr>@for (h of head(); track $index) { <th scope="col">{{ h }}</th> }</tr></thead>
      <tbody>@for (r of rows(); track $index) { <tr>@for (c of r; track $index; let first = $first) { @if (first) { <th scope="row">{{ c }}</th> } @else { <td>{{ c }}</td> } }</tr> }</tbody>
    </table></div>
  `,
  styles: `:host { display: contents; } .ct { width: 100%; font-variant-numeric: tabular-nums; } .ct caption { text-align: left; font-size: var(--fs-sm); color: var(--muted); padding-bottom: var(--s-1); } .ct th[scope="row"] { font-weight: 400; text-align: left; }`,
})
export class ChartTable {
  readonly caption = input('');
  readonly head = input<string[]>([]);
  readonly rows = input<(string | number)[][]>([]);
  readonly visible = input(false);
}

/** The boards' legends: a 14 × 3 line swatch for lines, a 10 px square for areas and bars, a dot for points. */
@Component({
  selector: 'app-legend',
  template: `
    <ul class="lg" [class.col]="column()">
      @for (i of items(); track i.label) {
        <li><span [class]="'sw ' + (i.kind ?? 'square')" [style.background]="i.kind === 'ring' ? null : i.tone" [style.border-color]="i.tone" aria-hidden="true"></span><span class="l">{{ i.label }}</span>@if (i.value) { <b>{{ i.value }}</b> }</li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .lg { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1) calc(var(--s-3) + var(--s-0)); font-size: var(--fs-sm); color: var(--text); }
    .lg.col { flex-direction: column; gap: var(--s-2); }
    .lg li { display: flex; align-items: center; gap: calc(var(--s-1) + var(--s-0)); min-width: 0; } .lg.col li { justify-content: space-between; }
    .lg.col .l { flex: 1; } .lg b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; }
    .sw { flex: none; display: inline-block; }
    .sw.line { width: 14px; height: 3px; border-radius: var(--r-pill); } .sw.square { width: 10px; height: 10px; border-radius: 3px; }
    .sw.dot { width: 10px; height: 10px; border-radius: 50%; } .sw.ring { width: 10px; height: 10px; border-radius: 50%; border: 2px solid; box-sizing: border-box; background: var(--white); }
  `,
})
export class Legend {
  readonly items = input<LegendItem[]>([]);
  readonly column = input(false);
}

// ------------------------------------------------------------------ figure-card and section-card minis

/** 84 × 26 sparkline (figure cards): 1.8 px line, area at 12 %, end dot r 2.6, all in the change colour. A null is a gap. */
@Component({
  selector: 'app-sparkline',
  template: `
    @if (paths(); as p) {
      <svg [attr.width]="w" [attr.height]="h" [attr.viewBox]="'0 0 ' + w + ' ' + h" [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null" [attr.aria-hidden]="label() ? null : 'true'">
        @for (a of p.areas; track $index) { <path [attr.d]="a" [style.fill]="tone()" opacity="0.12" /> }
        @for (l of p.lines; track $index) { <path [attr.d]="l" fill="none" [style.stroke]="tone()" stroke-width="1.8" stroke-linejoin="round" /> }
        @for (d of p.dots; track $index) { <circle [attr.cx]="d.x" [attr.cy]="d.y" r="2" [style.fill]="tone()" class="lone" /> }
        @if (p.end; as e) { <circle [attr.cx]="e.x" [attr.cy]="e.y" r="2.6" [style.fill]="tone()" /> }
      </svg>
    } @else { <span class="slot" aria-hidden="true"></span> }
  `,
  styles: `:host { display: inline-flex; flex: none; } svg { display: block; } .slot { display: block; width: 84px; height: 26px; }`,
})
export class Sparkline {
  protected readonly w = 84;
  protected readonly h = 26;
  /** One value per day; null where the figure can't be worked out for that day. Empty: the slot stays empty. */
  readonly points = input<(number | null)[]>([]);
  readonly tone = input('var(--brand)');
  readonly label = input('');
  protected readonly paths = computed(() => {
    const ys = this.points();
    const vals = ys.filter((v): v is number => v !== null);
    if (!vals.length) return null;
    const lo = Math.min(...vals),
      hi = Math.max(...vals),
      span = hi - lo || 1;
    const xs = ys.map((_, i) => (ys.length === 1 ? this.w - 2 : 2 + (i * (this.w - 4)) / (ys.length - 1)));
    const y = (v: number) => (hi === lo ? this.h / 2 : 5 + (1 - (v - lo) / span) * (this.h - 9));
    const segs = segments(
      xs,
      ys.map((v) => (v === null ? null : y(v))),
    );
    const last = [...ys.keys()].reverse().find((i) => ys[i] !== null)!;
    // QA5-03: a known value between two gaps (a median between days with too few cases) is a dot, never dropped.
    return {
      dots: segs.filter((s) => s.length === 1 && s[0].x !== xs[last]).map((s) => s[0]),
      lines: segs.filter((s) => s.length > 1).map(pathOf),
      areas: segs
        .filter((s) => s.length > 1)
        .map((s) => pathOf(s) + ' L' + s[s.length - 1].x.toFixed(1) + ' ' + this.h + ' L' + s[0].x.toFixed(1) + ' ' + this.h + ' Z'),
      end: { x: xs[last], y: y(ys[last]!) },
    };
  });
}

/** 110 × 40 mini columns (section cards), rx 2, one or more highlighted. A zero is a zero-height column on a baseline. */
@Component({
  selector: 'app-mini-columns',
  template: `
    <svg [attr.width]="w()" [attr.height]="h" [attr.viewBox]="'0 0 ' + w() + ' ' + h" aria-hidden="true">
      <line x1="0" [attr.x2]="w()" [attr.y1]="h - 0.5" [attr.y2]="h - 0.5" class="base" />
      @for (b of bars(); track $index) { @if (b.height > 0) { <rect [attr.x]="b.x" [attr.y]="h - b.height" [attr.width]="b.width" [attr.height]="b.height" rx="2" [style.fill]="b.tone" /> } }
    </svg>
  `,
  styles: `:host { display: inline-flex; flex: none; } svg { display: block; } .base { stroke: var(--slate-50); stroke-width: 1; }`,
})
export class MiniColumns {
  protected readonly h = 40;
  /** One value per column; null draws no column (a day with no figure is not a 0). */
  readonly values = input<(number | null)[]>([]);
  /** 'peak' (the largest; ties go to the latest), 'last', or the indexes to highlight. */
  readonly highlight = input<'peak' | 'last' | 'none' | number[]>('peak');
  readonly tone = input('var(--brand-300)');
  readonly highlightTone = input('var(--brand-700)');
  /** Columns of one value each against their own whole (S-s6: on hand as a share of each item's line). */
  readonly max = input<number | null>(null);
  protected readonly w = computed(() => 110);
  protected readonly bars = computed(() => {
    const v = this.values(),
      n = Math.max(1, v.length),
      nums = v.map((x) => x ?? 0),
      max = this.max() ?? Math.max(1, ...nums);
    const step = this.w() / n,
      width = Math.max(2, step * 0.82),
      hl = this.highlight();
    const peak = nums.reduce((m, x, i) => (x >= nums[m] ? i : m), 0);
    const on = (i: number) =>
      hl === 'peak' ? i === peak && nums[i] > 0 : hl === 'last' ? i === v.length - 1 : hl === 'none' ? false : hl.includes(i);
    return v.map((x, i) => ({
      x: +(i * step + (step - width) / 2).toFixed(1),
      width: +width.toFixed(1),
      height: x === null ? 0 : +((Math.min(x, max) / max) * (this.h - 4)).toFixed(1),
      tone: on(i) ? this.highlightTone() : this.tone(),
    }));
  });
}

/** A rounded progress bar on `--slate-50` (S-s3, S-s5, S-s7, T-s2): `share` from 0 to 1, or null for no bar. */
@Component({
  selector: 'app-progress-bar',
  template: `<span class="tr" [style.width]="width()" [style.height.px]="height()" [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null" [attr.aria-hidden]="label() ? null : 'true'">@if (pct() > 0) { <span class="f" [style.width.%]="pct()" [style.background]="tone()"></span> }</span>`,
  styles: `:host { display: inline-flex; flex: none; min-width: 0; } .tr { display: block; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; } .f { display: block; height: 100%; border-radius: var(--r-pill); }`,
})
export class ProgressBar {
  readonly share = input<number | null>(0);
  readonly tone = input('var(--brand)');
  readonly width = input('110px');
  readonly height = input(10);
  readonly label = input('');
  protected readonly pct = computed(() => {
    const s = this.share();
    return s === null || !(s > 0) ? 0 : Math.max(2, Math.min(100, s * 100));
  });
}

export interface Segment {
  label: string;
  value: number;
  tone: string;
  ink?: string;
  text?: string;
}

/** A segmented bar with 2 px gaps (S-s4, P-s3, R-s2, R-4, R-6): each part's width is its share. Optional labels inside. */
@Component({
  selector: 'app-segment-bar',
  imports: [ChartTable, ChartTip],
  template: `
    <span class="bar" [class.hov]="hv.active() !== null" [style.height.px]="height()" [style.width]="width()" [attr.role]="decorative() ? null : 'img'" [attr.aria-hidden]="decorative() ? 'true' : null" [attr.aria-label]="decorative() ? null : sentence()" (mouseleave)="hv.hide()">
      @for (p of parts(); track p.label; let i = $index) {
        <span class="seg" [class.on]="hv.active() === i" [style.flex-grow]="p.value" [style.background]="p.tone" [style.color]="p.ink ?? 'var(--white)'" (mouseenter)="hover(i, $event)">@if (inside()) { {{ p.text ?? fmtN(p.value) }} }</span>
      }
      @if (!parts().length) { <span class="seg empty"></span> }
    </span>
    @if (!decorative()) { <app-chart-tip [hover]="hv" /><app-chart-table [caption]="name()" [head]="['Part', 'Count']" [rows]="tableRows()" /> }
  `,
  styles: `
    :host { display: block; min-width: 0; position: relative; }
    .seg { transition: opacity 0.15s ease; } .bar.hov .seg:not(.on) { opacity: 0.4; }
    .bar { display: flex; gap: var(--s-0); border-radius: var(--r-pill); overflow: hidden; }
    .seg { flex: 1 1 0; min-width: 4px; display: flex; align-items: center; justify-content: center; font-size: var(--fs-xs); font-weight: 600; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap; }
    .seg.empty { background: var(--slate-50); }
  `,
})
export class SegmentBar {
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    if (this.decorative()) return;
    const p = this.parts()[i];
    if (!p) return;
    const sum = this.parts().reduce((n, x) => n + x.value, 0);
    this.hv.showAt(
      i,
      {
        title: p.label,
        rows: [{ label: 'Count', value: p.text ?? fmt(p.value), tone: p.tone }],
        note: shareText(p.value, sum) + ' of all ' + fmt(sum),
      },
      ev.currentTarget as Element,
    );
  }
  readonly segments = input<Segment[]>([]);
  readonly height = input(10);
  readonly width = input('100%');
  readonly inside = input(false);
  readonly name = input('');
  /** Section-card minis are decorative: the card's figure and sub-line already say it. */
  readonly decorative = input(false);
  protected readonly parts = computed(() => this.segments().filter((s) => s.value > 0));
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      (this.segments()
        .map((s) => s.label + ' ' + fmt(s.value))
        .join(', ') || 'none'),
  );
  protected readonly tableRows = computed(() => this.segments().map((s) => [s.label, s.text ?? fmt(s.value)]));
  protected fmtN(n: number) {
    return fmt(n);
  }
}

/** A ring gauge (S-s2, R-s3, P-s2): `share` of a full circle, the percent in the middle. */
@Component({
  selector: 'app-ring-gauge',
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 46 46" [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null" [attr.aria-hidden]="label() ? null : 'true'">
      <circle cx="23" cy="23" r="18" fill="none" class="tr" stroke-width="7" />
      @if (dash(); as d) { <circle cx="23" cy="23" r="18" fill="none" [style.stroke]="tone()" stroke-width="7" stroke-linecap="round" [attr.stroke-dasharray]="d" transform="rotate(-90 23 23)" /> }
      @if (showText()) { <text x="23" y="27" text-anchor="middle" font-size="11" class="t">{{ text() }}</text> }
    </svg>
  `,
  styles: `:host { display: inline-flex; flex: none; } svg { display: block; } .tr { stroke: var(--brand-100); } .t { font-weight: 600; fill: var(--ink); }`,
})
export class RingGauge {
  readonly share = input<number | null>(0);
  readonly tone = input('var(--brand)');
  readonly size = input(46);
  readonly label = input('');
  /** Off where the percent is printed beside the ring (D-2's 18 px rings). */
  readonly showText = input(true);
  protected readonly text = computed(() => {
    const s = this.share();
    return s === null ? '–' : Math.round(s * 100) + '%';
  });
  protected readonly dash = computed(() => {
    const s = this.share(),
      c = 2 * Math.PI * 18;
    if (s === null || !(s > 0)) return '';
    const len = Math.min(1, s) * c;
    return len.toFixed(1) + ' ' + c.toFixed(1);
  });
}

/** 140 × 84 semicircle gauge (P-3): a 12 px track, the value arc, the percent in the centre; the label is the caller's. */
@Component({
  selector: 'app-semi-gauge',
  template: `
    <svg width="140" height="84" viewBox="0 0 140 84" role="img" [attr.aria-label]="label()">
      <path d="M 16 74 A 54 54 0 0 1 124 74" fill="none" class="tr" stroke-width="12" stroke-linecap="round" />
      @if (arc()) { <path [attr.d]="arc()" fill="none" [style.stroke]="tone()" stroke-width="12" stroke-linecap="round" /> }
      <text x="70" y="70" text-anchor="middle" class="t">{{ text() }}</text>
    </svg>
  `,
  styles: `:host { display: inline-flex; flex: none; } svg { display: block; } .tr { stroke: var(--slate-50); } .t { font-size: var(--fs-xl); font-weight: 600; fill: var(--ink); }`,
})
export class SemiGauge {
  readonly share = input<number | null>(0);
  readonly tone = input('var(--green)');
  readonly label = input('');
  protected readonly text = computed(() => {
    const s = this.share();
    return s === null ? '' : Math.round(s * 100) + '%';
  });
  protected readonly arc = computed(() => {
    const s = this.share();
    if (s === null || !(s > 0)) return '';
    const a = Math.PI * (1 - Math.min(1, s)),
      x = 70 + 54 * Math.cos(a),
      y = 74 - 54 * Math.sin(a);
    return 'M 16 74 A 54 54 0 0 1 ' + x.toFixed(2) + ' ' + y.toFixed(2);
  });
}

// ------------------------------------------------------------------ parts of a whole

export interface Part {
  key: string;
  label: string;
  value: number;
  tone: string;
  pct?: number;
}

/** A donut (M-2, S-4): fixed colours per part, 2-unit gaps, the total and its unit in the middle, the legend beside it. */
@Component({
  selector: 'app-donut-chart',
  imports: [ChartTable],
  template: `
    <div class="dn" [class.hov]="on() !== null" (mouseleave)="on.set(null)">
      <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 120 120" role="img" [attr.aria-label]="sentence()" tabindex="0" (focus)="on.set(on() ?? firstKey())" (blur)="on.set(null)" (keydown)="onKey($event)">
        <circle cx="60" cy="60" r="46" fill="none" class="tr" [attr.stroke-width]="ring()" />
        @for (a of arcs(); track a.key) { <circle cx="60" cy="60" r="46" fill="none" class="arc" [class.on]="on() === a.key" [style.stroke]="a.tone" [attr.stroke-width]="on() === a.key ? ring() + 4 : ring()" [attr.stroke-dasharray]="a.dash" [attr.stroke-dashoffset]="a.offset" transform="rotate(-90 60 60)" (mouseenter)="on.set(a.key)" /> }
        @if (active(); as p) {
          <text x="60" y="56" text-anchor="middle" class="tot">{{ fmtN(p.value) }}</text>
          <text x="60" y="70" text-anchor="middle" class="unit">{{ p.label.length > 16 ? p.label.slice(0, 15) + '…' : p.label }}</text>
          <text x="60" y="83" text-anchor="middle" class="unit">{{ p.pct }}%</text>
        } @else {
          <text x="60" y="58" text-anchor="middle" class="tot">{{ fmtN(total()) }}</text>
          <text x="60" y="74" text-anchor="middle" class="unit">{{ unit() }}</text>
        }
      </svg>
      <ul class="lg">
        @for (p of withPct(); track p.key) { <li [class.on]="on() === p.key" (mouseenter)="on.set(p.value > 0 ? p.key : null)"><span class="sw" [style.background]="p.tone" aria-hidden="true"></span><span class="l">{{ p.label }}</span><b>{{ fmtN(p.value) }}</b>@if (showPct()) { <span class="muted">{{ p.pct }}%</span> }</li> }
      </ul>
    </div>
    <app-chart-table [caption]="name()" [head]="showPct() ? ['Part', 'Count', 'Share'] : ['Part', 'Count']" [rows]="tableRows()" />
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .dn { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--s-6); }
    svg { flex: none; display: block; } .tr { stroke: var(--slate-50); }
    .tot { font-size: var(--fs-xl); font-weight: 600; fill: var(--ink); } .unit { font-size: var(--fs-xs); fill: var(--muted); }
    .lg { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: calc(var(--s-2) + var(--s-0)); min-width: 9rem; flex: 1 1 9rem; }
    .lg li { display: grid; grid-template-columns: 12px 1fr auto auto; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); margin: 0 calc(-1 * var(--s-2)); padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); transition: background-color 0.15s ease; }
    .lg li.on { background: var(--brand-wash); } .lg li.on .l { color: var(--ink); font-weight: 500; }
    .arc { transition: opacity 0.15s ease, stroke-width 0.15s ease; } .dn.hov .arc:not(.on) { opacity: 0.35; } .dn.hov li:not(.on) { opacity: 0.7; }
    svg:focus { outline: none; } svg:focus-visible { outline: 2px solid var(--brand); outline-offset: var(--s-1); border-radius: 50%; }
    @media (prefers-reduced-motion: reduce) { .arc, .lg li { transition: none; } }
    .lg b { font-weight: 500; font-variant-numeric: tabular-nums; } .lg .muted { min-width: 2.5rem; text-align: right; font-variant-numeric: tabular-nums; }
    .sw { width: 12px; height: 12px; border-radius: 3px; }
  `,
})
export class DonutChart {
  readonly parts = input<Part[]>([]);
  /** The part under the pointer or the keyboard: it takes the middle of the ring. */
  protected readonly on = signal<string | null>(null);
  protected readonly active = computed(() => this.withPct().find((p) => p.key === this.on()) ?? null);
  protected firstKey() {
    return this.parts().find((p) => p.value > 0)?.key ?? null;
  }
  protected onKey(ev: KeyboardEvent) {
    const keys = this.parts()
      .filter((p) => p.value > 0)
      .map((p) => p.key);
    if (!keys.length) return;
    const i = keys.indexOf(this.on() ?? '');
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') this.on.set(keys[Math.min(keys.length - 1, i + 1)]);
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') this.on.set(keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)]);
    else if (ev.key === 'Escape') this.on.set(null);
    else return;
    ev.preventDefault();
  }
  readonly unit = input('');
  readonly name = input('');
  readonly size = input(148);
  readonly ring = input(16);
  readonly showPct = input(false);
  protected readonly total = computed(() => this.parts().reduce((n, p) => n + p.value, 0));
  /** Shares in whole percent that add up to 100; equal counts get equal shares where the rounding allows (UX-29). */
  protected readonly withPct = computed(() => {
    const pct = largestRemainder(this.parts().map((p) => p.value));
    return this.parts().map((p, i) => ({ ...p, pct: p.pct ?? pct[i] }));
  });
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      this.parts()
        .map((p) => p.label + ' ' + fmt(p.value))
        .join(', ') +
      ', ' +
      fmt(this.total()) +
      ' ' +
      this.unit() +
      ' in all',
  );
  protected readonly tableRows = computed(() => [
    ...this.withPct().map((p) => (this.showPct() ? [p.label, fmt(p.value), p.pct + '%'] : [p.label, fmt(p.value)])),
    this.showPct() ? ['Total', fmt(this.total()), '100%'] : ['Total', fmt(this.total())],
  ]);
  protected readonly arcs = computed(() => {
    const c = 2 * Math.PI * 46,
      total = this.total(),
      gap = this.parts().filter((p) => p.value > 0).length > 1 ? 2 : 0;
    let at = 0;
    if (!total) return [];
    return this.parts()
      .filter((p) => p.value > 0)
      .map((p) => {
        const len = (p.value / total) * c,
          d = Math.max(0.5, len - gap);
        const a = { key: p.key, tone: p.tone, dash: d.toFixed(2) + ' ' + (c - d).toFixed(2), offset: (-at).toFixed(2) };
        at += len;
        return a;
      });
  });
  protected fmtN(n: number) {
    return fmt(n);
  }
}

/** Rows of a label and value on one line, then a 6 px track and bar in the row's own tone (M-3, R-6, S-5 legend). */
@Component({
  selector: 'app-label-bars',
  imports: [ChartTip],
  template: `
    <ul class="lb hv-list" role="list" [attr.aria-label]="name()" [class.hov]="hv.active() !== null" (mouseleave)="hv.hide()">
      @for (r of rows(); track r.key; let i = $index) {
        <li class="hv-row" [class.on]="hv.active() === i" (mouseenter)="hover(i, $event)"><span class="top"><span class="l">{{ r.label }}</span><span class="vals"><b>{{ r.text ?? fmtN(r.value) }}</b>@if (r.note) { <span class="muted">{{ r.note }}</span> }</span></span>
          <span class="tr" [style.height.px]="height()" aria-hidden="true">@if (pct(r.value) > 0) { <span [style.width.%]="pct(r.value)" [style.background]="r.tone"></span> }</span></li>
      }
    </ul>
    <app-chart-tip [hover]="hv" />
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: block; min-width: 0; position: relative; }
    /* spread (designer, 9 Dec 2026): each row is a tile with its count as a figure; the tiles share the card's height. */
    :host(.spread) { flex: 1 1 auto; display: flex; flex-direction: column; } :host(.spread) .lb { flex: 1 1 auto; gap: var(--s-2); }
    :host(.spread) .lb li { flex: 1 1 auto; justify-content: center; gap: var(--s-2); margin: 0; padding: var(--s-3) var(--s-4); border-radius: var(--r-md); background: var(--slate-50); }
    :host(.spread) .lb li.on { background: var(--brand-wash); } :host(.spread) .top { align-items: baseline; }
    :host(.spread) .vals b { font-size: var(--fs-xl); font-weight: 600; line-height: 1; } :host(.spread) .tr { background: var(--white); }
    .lb { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    .lb li { display: flex; flex-direction: column; gap: calc(var(--s-1) + 1px); padding: var(--s-1) var(--s-2); margin: 0 calc(-1 * var(--s-2)); }
    .top { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); } .l { min-width: 0; overflow-wrap: anywhere; }
    .vals { display: flex; gap: var(--s-2); flex: none; } .vals b { font-weight: 500; font-variant-numeric: tabular-nums; } .vals .muted { min-width: 2.5rem; text-align: right; }
    .tr { display: block; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; } .tr span { display: block; height: 100%; border-radius: var(--r-pill); }
  `,
  host: { '[class.spread]': 'spread()' },
})
export class LabelBars {
  readonly rows = input<{ key: string; label: string; value: number; tone: string; text?: string; note?: string }[]>([]);
  /** Designer (9 Dec 2026): `spread` spaces the rows over the height the card leaves them. */
  readonly spread = input(false);
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    const r = this.rows()[i];
    if (!r) return;
    const sum = this.rows().reduce((n, x) => n + x.value, 0),
      whole = this.of() ?? sum;
    const share = shareText(r.value, whole);
    const note = [r.note, share ? share + ' of ' + (this.of() !== null ? 'the whole' : 'all ' + fmt(sum)) : ''].filter(Boolean).join(' · ');
    this.hv.showAt(
      i,
      { title: r.label, rows: [{ label: 'Count', value: r.text ?? fmt(r.value), tone: r.tone }], note: note || undefined },
      ev.currentTarget as Element,
    );
  }
  /** The scale's whole: the largest row by default, or a total (bars as shares). */
  readonly of = input<number | null>(null);
  readonly height = input(6);
  readonly name = input('');
  protected pct(v: number) {
    const m = this.of() ?? Math.max(1, ...this.rows().map((r) => r.value));
    return v > 0 && m > 0 ? Math.max(2, Math.min(100, (v / m) * 100)) : 0;
  }
  protected fmtN(n: number) {
    return fmt(n);
  }
}

// ------------------------------------------------------------------ columns over time

export interface Column {
  label: string;
  parts: number[];
}
export interface Layer {
  name: string;
  tone: string;
}

/**
 * Stacked columns per day (S-1), with the total printed above each column, gridlines and y labels at the left. Layers
 * keep their own colours and are never merged; the highlighted column's base layer takes `highlightTone` (the board's
 * peak day). With one layer it is plain columns (S-9 published per day).
 */
@Component({
  selector: 'app-stacked-columns',
  imports: [ChartTable, ChartTip],
  template: `
    <svg [attr.width]="g().W" [attr.height]="g().H" [attr.viewBox]="'0 0 ' + g().W + ' ' + g().H" role="img" [attr.aria-label]="sentence()" tabindex="0" [class.hov]="hv.active() !== null"
      (mouseleave)="hv.hide()" (blur)="hv.hide()" (focus)="hover(focusAt())" (keydown)="onKey($event)">
      @if (hv.active() !== null) { @if (g().cols[hv.active()!]; as a) { <rect class="band" [attr.x]="a.hx + 2" [attr.y]="4" [attr.width]="a.hw - 4" [attr.height]="g().base - 4" rx="6" /> } }
      @if (grid()) { @for (t of g().ticks; track t.v) { <line [attr.x1]="g().padL" [attr.x2]="g().W" [attr.y1]="t.y" [attr.y2]="t.y" class="gl" /><text [attr.x]="g().padL - 8" [attr.y]="t.y + 4" text-anchor="end" class="yl">{{ t.label }}</text> } }
      @else { <line [attr.x1]="0" [attr.x2]="g().W" [attr.y1]="g().base" [attr.y2]="g().base" class="gl" /> }
      @for (c of g().cols; track $index; let i = $index) {
        <g class="mk" [class.on]="hv.active() === i">
          @for (r of c.rects; track $index) { @if (r.h > 0) { <rect [attr.x]="c.x" [attr.y]="r.y" [attr.width]="c.w" [attr.height]="r.h" rx="3" [style.fill]="r.tone" /> } }
          @if (c.showValue) { <text [attr.x]="c.x + c.w / 2" [attr.y]="c.top - 6" text-anchor="middle" class="vl">{{ c.total }}</text> }
        </g>
        @if (c.showLabel || hv.active() === i) { <text [attr.x]="c.x + c.w / 2" [attr.y]="g().H - 6" text-anchor="middle" class="xl" [class.on]="hv.active() === i">{{ c.label }}</text> }
      }
      @for (c of g().cols; track $index; let i = $index) { <rect class="hit" [attr.x]="c.hx" y="0" [attr.width]="c.hw" [attr.height]="g().base" (mouseenter)="hover(i)" /> }
    </svg>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="tableHead()" [rows]="tableRows()" [visible]="table()" />
  `,
  styles:
    HOVER_STYLES +
    `:host { display: block; min-width: 0; } svg { display: block; overflow: visible; } .gl { stroke: var(--line); stroke-width: 1; } .yl { font-size: var(--fs-xs); fill: var(--muted); } .xl { font-size: var(--fs-xs); fill: var(--muted); } .xl.on { fill: var(--ink); font-weight: 500; } .vl { font-size: var(--fs-xs); font-weight: 500; fill: var(--ink); }
    :host(.fill) { flex: 1 1 auto; } :host(.fill) svg { position: absolute; top: 0; left: 0; }`,
  host: { '[class.fill]': 'fill() && !table()', '[style.min-height.px]': 'fill() && !table() ? height() : null' },
})
export class StackedColumns {
  private readonly width = hostWidth(600);
  /** Designer (9 Dec 2026): with `fill`, the chart grows to the height its card leaves it (never below `height`). */
  readonly fill = input(false);
  private readonly room = hostHeight(0);
  protected readonly hv = new ChartHover();
  readonly columns = input<Column[]>([]);
  readonly layers = input<Layer[]>([{ name: 'Count', tone: 'var(--brand)' }]);
  /** 'peak' (the largest total; ties go to the latest), 'last', 'none' or an index. */
  readonly highlight = input<'peak' | 'last' | 'none' | number>('peak');
  readonly highlightTone = input('var(--brand-700)');
  readonly height = input(248);
  readonly grid = input(true);
  readonly name = input('');
  readonly noun = input<[string, string]>(['report', 'reports']);
  /** Show the table under the chart ("View as table"); otherwise it is for screen readers only. */
  readonly table = input(false);
  readonly maxBar = input(48);
  /** How the table's first column is headed ("Day", "Week from", "Month"). */
  readonly bucket = input('Day');
  protected readonly totals = computed(() => this.columns().map((c) => c.parts.reduce((n, v) => n + v, 0)));
  private readonly hi = computed(() => {
    const t = this.totals(),
      h = this.highlight();
    if (h === 'none' || !t.length) return -1;
    if (h === 'last') return t.length - 1;
    if (typeof h === 'number') return h;
    const m = Math.max(...t);
    return m > 0 ? t.lastIndexOf(m) : -1;
  });
  protected readonly g = computed(() => {
    const W = Math.max(120, this.width()),
      H = this.fill() && !this.table() ? Math.max(this.height(), this.room()) : this.height(),
      grid = this.grid();
    const padL = grid ? 32 : 0,
      padT = 22,
      padB = 24,
      plotH = H - padT - padB,
      base = padT + plotH;
    const cols = this.columns(),
      n = Math.max(1, cols.length),
      step = (W - padL) / n,
      w = Math.max(2, Math.min(this.maxBar(), step * 0.62));
    const tv = niceTicks(Math.max(0, ...this.totals()), 2),
      top = tv[tv.length - 1] || 1;
    const y = (v: number) => base - (v / top) * plotH;
    const show = labelEvery(n, step),
      roomy = step >= 20;
    return {
      W,
      H,
      padL,
      base,
      ticks: tv.map((v) => ({ v, y: +y(v).toFixed(1), label: fmt(v) })),
      cols: cols.map((c, i) => {
        let at = 0;
        const rects = c.parts.map((v, j) => {
          const r = {
            y: +y(at + v).toFixed(1),
            h: +((v / top) * plotH).toFixed(1),
            tone: j === 0 && i === this.hi() ? this.highlightTone() : (this.layers()[j]?.tone ?? 'var(--brand)'),
          };
          at += v;
          return r;
        });
        return {
          x: +(padL + i * step + (step - w) / 2).toFixed(1),
          w: +w.toFixed(1),
          hx: +(padL + i * step).toFixed(1),
          hw: +step.toFixed(1),
          rects,
          total: fmt(at),
          top: y(at),
          label: c.label,
          showLabel: show(i),
          showValue: roomy || i === this.hi(),
        };
      }),
    };
  });
  protected readonly sentence = computed(() => {
    const t = this.totals(),
      sum = t.reduce((n, v) => n + v, 0),
      hi = this.hi(),
      [one, many] = this.noun();
    const layers =
      this.layers().length > 1
        ? ' (' +
          this.layers()
            .map((l, j) => l.name + ' ' + fmt(this.columns().reduce((n, c) => n + (c.parts[j] ?? 0), 0)))
            .join(', ') +
          ')'
        : '';
    return (
      this.name() +
      ': ' +
      fmt(sum) +
      ' ' +
      (sum === 1 ? one : many) +
      layers +
      (hi >= 0 && t[hi] > 0 ? ', the most on ' + this.columns()[hi].label + ' with ' + fmt(t[hi]) : '') +
      '.'
    );
  });
  /** The column the keyboard starts on: the highlighted one, else the latest. */
  protected focusAt() {
    return this.hi() >= 0 ? this.hi() : this.columns().length - 1;
  }
  protected onKey(ev: KeyboardEvent) {
    const i = this.hv.key(ev, this.columns().length);
    if (i !== null) this.hover(i);
  }
  protected hover(i: number) {
    const g = this.g(),
      c = g.cols[i],
      col = this.columns()[i];
    if (!c || !col) return;
    const t = this.totals(),
      total = t[i],
      sum = t.reduce((n, v) => n + v, 0),
      [one, many] = this.noun(),
      layers = this.layers();
    const rows =
      layers.length > 1
        ? [...layers.map((l, j) => ({ label: l.name, value: fmt(col.parts[j] ?? 0), tone: l.tone })), { label: 'Total', value: fmt(total) }]
        : [{ label: layers[0]?.name ?? 'Count', value: fmt(total), tone: i === this.hi() ? this.highlightTone() : layers[0]?.tone }];
    const title = (this.bucket() === 'Day' ? '' : this.bucket() + ' ') + col.label;
    const note =
      sum > 0
        ? shareText(total, sum) +
          ' of the ' +
          fmt(sum) +
          ' ' +
          (sum === 1 ? one : many) +
          ' shown' +
          (i === this.hi() && total > 0 ? ' · the most' : '')
        : undefined;
    this.hv.show(i, { title, rows, note }, c.x + c.w / 2, Math.min(c.top, g.base) - 4);
  }
  protected readonly tableHead = computed(() =>
    this.layers().length > 1
      ? [this.bucket(), ...this.layers().map((l) => l.name), 'Total']
      : [this.bucket(), this.layers()[0]?.name ?? 'Count'],
  );
  protected readonly tableRows = computed(() =>
    this.columns().map((c, i) =>
      this.layers().length > 1 ? [c.label, ...c.parts.map(fmt), fmt(this.totals()[i])] : [c.label, fmt(c.parts[0] ?? 0)],
    ),
  );
}

/**
 * Diverging stacked columns (S-7): up from a zero axis the "in" layers, down the "out" layers, and the day's net
 * above each column ("+n" green, "−n" rose: the sign says it, the colour repeats it).
 */
@Component({
  selector: 'app-diverging-columns',
  imports: [ChartTable, ChartTip],
  template: `
    <svg [attr.width]="g().W" [attr.height]="height()" [attr.viewBox]="'0 0 ' + g().W + ' ' + height()" role="img" [attr.aria-label]="sentence()" tabindex="0" [class.hov]="hv.active() !== null"
      (mouseleave)="hv.hide()" (blur)="hv.hide()" (focus)="hover(columns().length - 1)" (keydown)="onKey($event)">
      @if (hv.active() !== null) { @if (g().cols[hv.active()!]; as a) { <rect class="band" [attr.x]="a.hx + 2" y="4" [attr.width]="a.hw - 4" [attr.height]="height() - 28" rx="6" /> } }
      @for (t of g().ticks; track t.label) { <text [attr.x]="g().padL - 8" [attr.y]="t.y + 4" text-anchor="end" class="yl">{{ t.label }}</text> }
      @for (c of g().cols; track $index; let i = $index) {
        <g class="mk" [class.on]="hv.active() === i">
          @for (r of c.rects; track $index) { @if (r.h > 0) { <rect [attr.x]="c.x" [attr.y]="r.y" [attr.width]="c.w" [attr.height]="r.h" [style.fill]="r.tone" /> } }
          @if (c.showValue) { <text [attr.x]="c.x + c.w / 2" [attr.y]="c.top - 6" text-anchor="middle" class="vl" [style.fill]="c.netTone">{{ c.net }}</text> }
        </g>
        @if (c.showLabel || hv.active() === i) { <text [attr.x]="c.x + c.w / 2" [attr.y]="height() - 6" text-anchor="middle" class="xl">{{ c.label }}</text> }
      }
      <line [attr.x1]="g().padL" [attr.x2]="g().W" [attr.y1]="g().zero" [attr.y2]="g().zero" class="zero" />
      @for (c of g().cols; track $index; let i = $index) { <rect class="hit" [attr.x]="c.hx" y="0" [attr.width]="c.hw" [attr.height]="height() - 24" (mouseenter)="hover(i)" /> }
    </svg>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="['Day'].concat(upLayers().map(nameOf), downLayers().map(nameOf), ['Net'])" [rows]="tableRows()" />
  `,
  styles:
    HOVER_STYLES +
    `:host { display: block; min-width: 0; } svg { display: block; overflow: visible; } .zero { stroke: var(--slate); stroke-width: 1; } .yl { font-size: var(--fs-xs); fill: var(--muted); } .xl { font-size: var(--fs-xs); fill: var(--muted); } .vl { font-size: var(--fs-xs); font-weight: 600; }`,
})
export class DivergingColumns {
  private readonly width = hostWidth(600);
  protected readonly hv = new ChartHover();
  protected onKey(ev: KeyboardEvent) {
    const i = this.hv.key(ev, this.columns().length);
    if (i !== null) this.hover(i);
  }
  protected hover(i: number) {
    const c = this.g().cols[i],
      col = this.columns()[i];
    if (!c || !col) return;
    const rows = [
      ...this.upLayers().map((l, j) => ({ label: l.name, value: '+' + fmt(col.up[j] ?? 0), tone: l.tone })),
      ...this.downLayers().map((l, j) => ({ label: l.name, value: '−' + fmt(col.down[j] ?? 0), tone: l.tone })),
      { label: 'Net', value: c.net },
    ];
    this.hv.show(i, { title: col.label, rows }, c.x + c.w / 2, c.top - 4);
  }
  readonly columns = input<{ label: string; up: number[]; down: number[] }[]>([]);
  readonly upLayers = input<Layer[]>([]);
  readonly downLayers = input<Layer[]>([]);
  readonly height = input(248);
  readonly name = input('');
  readonly unit = input('people');
  protected nameOf = (l: Layer) => l.name;
  private sum = (v: number[]) => v.reduce((n, x) => n + x, 0);
  protected readonly g = computed(() => {
    const W = Math.max(120, this.width()),
      H = this.height(),
      padL = 40,
      padT = 22,
      padB = 24,
      plotH = H - padT - padB;
    const cols = this.columns(),
      n = Math.max(1, cols.length),
      step = (W - padL) / n,
      w = Math.max(2, Math.min(40, step * 0.5));
    const upT = niceTicks(Math.max(0, ...cols.map((c) => this.sum(c.up))), 1),
      dnT = niceTicks(Math.max(0, ...cols.map((c) => this.sum(c.down))), 1);
    const upMax = upT[upT.length - 1] || 1,
      dnMax = dnT[dnT.length - 1] || 1,
      k = plotH / (upMax + dnMax),
      zero = padT + upMax * k;
    const show = labelEvery(n, step),
      roomy = step >= 24;
    return {
      W,
      padL,
      zero,
      ticks: [
        { label: '+' + fmt(upMax), y: padT },
        { label: '0', y: zero },
        { label: '−' + fmt(dnMax), y: padT + plotH },
      ],
      cols: cols.map((c, i) => {
        let up = 0,
          dn = 0;
        const rects = [
          ...c.up.map((v, j) => {
            const r = { y: zero - (up + v) * k, h: v * k, tone: this.upLayers()[j]?.tone ?? 'var(--brand)' };
            up += v;
            return r;
          }),
          ...c.down.map((v, j) => {
            const r = { y: zero + dn * k, h: v * k, tone: this.downLayers()[j]?.tone ?? 'var(--gold-600)' };
            dn += v;
            return r;
          }),
        ];
        const net = up - dn;
        return {
          x: padL + i * step + (step - w) / 2,
          w,
          hx: padL + i * step,
          hw: step,
          rects,
          top: zero - up * k,
          label: c.label,
          showLabel: show(i),
          showValue: roomy && (up > 0 || dn > 0),
          net: net > 0 ? '+' + fmt(net) : net < 0 ? '−' + fmt(-net) : '0',
          netTone: net > 0 ? 'var(--green)' : net < 0 ? 'var(--rose)' : 'var(--muted)',
        };
      }),
    };
  });
  protected readonly sentence = computed(() => {
    const cols = this.columns(),
      up = cols.reduce((n, c) => n + this.sum(c.up), 0),
      dn = cols.reduce((n, c) => n + this.sum(c.down), 0),
      net = up - dn;
    return (
      this.name() +
      ': ' +
      fmt(up) +
      ' ' +
      this.unit() +
      ' in, ' +
      fmt(dn) +
      ' out, net ' +
      (net > 0 ? '+' : net < 0 ? '−' : '') +
      fmt(Math.abs(net)) +
      '.'
    );
  });
  protected readonly tableRows = computed(() =>
    this.columns().map((c) => {
      const net = this.sum(c.up) - this.sum(c.down);
      return [c.label, ...c.up.map(fmt), ...c.down.map(fmt), (net > 0 ? '+' : net < 0 ? '−' : '') + fmt(Math.abs(net))];
    }),
  );
}

export interface LineSeries {
  name: string;
  tone: string;
  values: (number | null)[];
  /** Any value shades under the line: the series' tone under the line, fading to nothing at the base (owner, 9 Dec 2026:
   *  the shading must not blend with the page's pale green). The value itself no longer sets the colour. */
  area?: string;
  areaOpacity?: number;
  width?: number;
  end?: 'dot' | 'ring' | null;
  endLabel?: string;
}

/**
 * A line chart (M-1, R-1, T-3): one or more series on shared x labels, optional area under a series, gridlines with
 * y labels at the left, and an optional end dot or ring with a label. A null is a gap. `zero: false` lets a running
 * total start near its lowest value, as the board's registered-residents line does.
 */
@Component({
  selector: 'app-line-chart',
  imports: [ChartTable, ChartTip],
  template: `
    <svg [attr.width]="g().W" [attr.height]="height()" [attr.viewBox]="'0 0 ' + g().W + ' ' + height()" role="img" [attr.aria-label]="sentence()" tabindex="0"
      (mousemove)="move($event)" (mouseleave)="hv.hide()" (blur)="hv.hide()" (focus)="hover(lastIndex())" (keydown)="onKey($event)">
      @for (t of g().ticks; track t.v) { <line [attr.x1]="g().padL" [attr.x2]="g().W - g().padR" [attr.y1]="t.y" [attr.y2]="t.y" class="gl" /><text [attr.x]="g().padL - 8" [attr.y]="t.y + 4" text-anchor="end" class="yl">{{ t.label }}</text> }
      <defs>
        @for (s of g().series; track s.name; let i = $index) {
          @if (s.areas.length) { <linearGradient [attr.id]="fillId + '-' + i" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ft" [style.stop-color]="s.tone" /><stop offset="1" class="fe" [style.stop-color]="s.tone" /></linearGradient> }
        }
      </defs>
      @for (s of g().series; track s.name; let i = $index) {
        @for (a of s.areas; track $index) { <path [attr.d]="a" [attr.fill]="'url(#' + fillId + '-' + i + ')'" /> }
        @for (l of s.lines; track $index) { <path [attr.d]="l" fill="none" [style.stroke]="s.tone" [attr.stroke-width]="s.width" stroke-linejoin="round" stroke-linecap="round" /> }
        @if (s.end; as e) {
          @if (e.kind === 'ring') { <circle [attr.cx]="e.x" [attr.cy]="e.y" r="5" class="ring" [style.stroke]="s.tone" /> } @else { <circle [attr.cx]="e.x" [attr.cy]="e.y" r="3.5" [style.fill]="s.tone" /> }
          @if (e.label) { <text [attr.x]="e.x - 8" [attr.y]="e.y - 12" text-anchor="end" class="el">{{ e.label }}</text> }
        }
      }
      @for (x of g().xs; track $index; let i = $index) { @if (x.show || hv.active() === i) { <text [attr.x]="x.x" [attr.y]="height() - 6" text-anchor="middle" class="xl" [class.on]="hv.active() === i">{{ x.label }}</text> } }
      @if (hv.active() !== null) { @if (g().xs[hv.active()!]; as x) {
        <line [attr.x1]="x.x" [attr.x2]="x.x" [attr.y1]="g().padT" [attr.y2]="g().base" class="guide" />
        @for (s of g().series; track s.name) { @if (s.pts[hv.active()!] !== null) { <circle [attr.cx]="x.x" [attr.cy]="s.pts[hv.active()!]" r="4.5" class="pt" [style.stroke]="s.tone" /> } }
      } }
    </svg>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="['Day'].concat(seriesNames())" [rows]="tableRows()" />
  `,
  styles:
    HOVER_STYLES +
    `.guide { stroke: var(--slate); stroke-width: 1; stroke-dasharray: 3 3; } .pt { fill: var(--white); stroke-width: 2.5; } .xl.on { fill: var(--ink); font-weight: 500; }
    :host { display: block; min-width: 0; } svg { display: block; overflow: visible; } .gl { stroke: var(--line); stroke-width: 1; } .yl { font-size: var(--fs-xs); fill: var(--muted); } .xl { font-size: var(--fs-xs); fill: var(--muted); } .el { font-size: var(--fs-md); font-weight: 600; fill: var(--ink); } .ring { fill: var(--white); stroke-width: 2.5; } .ft { stop-opacity: 0.3; } .fe { stop-opacity: 0; }`,
})
export class LineChart {
  private readonly width = hostWidth(600);
  protected readonly fillId = 'line-fill-' + ++lineChartIds;
  protected readonly hv = new ChartHover();
  private readonly count = computed(() => Math.max(this.labels().length, ...this.series().map((s) => s.values.length)));
  protected lastIndex() {
    return Math.max(0, this.count() - 1);
  }
  protected onKey(ev: KeyboardEvent) {
    const i = this.hv.key(ev, this.count());
    if (i !== null) this.hover(i);
  }
  /** The point nearest the pointer along x. */
  protected move(ev: MouseEvent) {
    const xs = this.g().xs;
    if (!xs.length) return;
    const left = (ev.currentTarget as Element).getBoundingClientRect().left,
      x = ev.clientX - left;
    let best = 0;
    xs.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs(xs[best].x - x)) best = i;
    });
    if (best !== this.hv.active()) this.hover(best);
  }
  protected hover(i: number) {
    const g = this.g(),
      x = g.xs[i];
    if (!x) return;
    const rows = this.series().map((s) => {
      const v = s.values[i];
      return { label: s.name, value: v === null || v === undefined ? 'Not recorded' : this.full()(v), tone: s.tone };
    });
    const ys = g.series.map((s) => s.pts[i]).filter((v): v is number => v !== null);
    this.hv.show(
      i,
      { title: (this.bucket() === 'Day' ? '' : this.bucket() + ' ') + (this.labels()[i] ?? ''), rows },
      x.x,
      (ys.length ? Math.min(...ys) : g.base) - 8,
    );
  }
  readonly series = input<LineSeries[]>([]);
  readonly labels = input<string[]>([]);
  readonly height = input(210);
  readonly zero = input(true);
  readonly ticks = input(3);
  readonly yFormat = input<(n: number) => string>(fmt);
  /** The values in the sentence and the table, in full ("₱1,234.00"); the axis keeps `yFormat` (compact). */
  readonly valueFormat = input<((n: number) => string) | null>(null);
  private readonly full = computed(() => this.valueFormat() ?? this.yFormat());
  readonly name = input('');
  /** How the table's first column is headed ("Day", "Week ending", "Month"). */
  readonly bucket = input('Day');
  /** The scale's top when every value is 0, so an empty frame keeps readable labels (₱ in centavos, for example). */
  readonly emptyMax = input(0);
  protected readonly seriesNames = computed(() => this.series().map((s) => s.name));
  protected readonly g = computed(() => {
    const W = Math.max(120, this.width()),
      H = this.height(),
      padL = 44,
      padR = 12,
      padT = 16,
      padB = 26,
      plotH = H - padT - padB,
      plotW = W - padL - padR;
    const vals = this.series().flatMap((s) => s.values.filter((v): v is number => v !== null));
    const tv = this.zero()
      ? niceTicks(Math.max(0, ...vals) || this.emptyMax(), this.ticks())
      : niceRange(vals.length ? Math.min(...vals) : 0, vals.length ? Math.max(...vals) : 0, this.ticks());
    const lo = tv[0],
      hi = tv[tv.length - 1],
      span = hi - lo || 1;
    const n = Math.max(1, this.labels().length, ...this.series().map((s) => s.values.length));
    const xs = Array.from({ length: n }, (_, i) => (n === 1 ? padL + plotW / 2 : padL + (i * plotW) / (n - 1)));
    const y = (v: number) => padT + (1 - (v - lo) / span) * plotH,
      base = padT + plotH,
      show = labelEvery(n, n > 1 ? plotW / (n - 1) : plotW, 52);
    return {
      W,
      padL,
      padR,
      padT,
      base,
      ticks: tv.map((v) => ({ v, y: +y(v).toFixed(1), label: this.yFormat()(v) })),
      xs: xs.map((x, i) => ({ x, label: this.labels()[i] ?? '', show: show(i) })),
      series: this.series().map((s) => {
        const segs = segments(
          xs,
          s.values.map((v) => (v === null ? null : y(v))),
        );
        const last = [...s.values.keys()].reverse().find((i) => s.values[i] !== null);
        return {
          name: s.name,
          tone: s.tone,
          pts: xs.map((_, i) => (s.values[i] === null || s.values[i] === undefined ? null : y(s.values[i]!))),
          width: s.width ?? 2.5,
          area: s.area ?? '',
          areaOpacity: s.areaOpacity ?? 1,
          lines: segs.map((p) => (p.length === 1 ? 'M' + (p[0].x - 0.5) + ' ' + p[0].y + ' L' + (p[0].x + 0.5) + ' ' + p[0].y : pathOf(p))),
          areas: s.area
            ? segs
                .filter((p) => p.length > 1)
                .map((p) => pathOf(p) + ' L' + p[p.length - 1].x.toFixed(1) + ' ' + base + ' L' + p[0].x.toFixed(1) + ' ' + base + ' Z')
            : [],
          end: s.end && last !== undefined ? { kind: s.end, x: xs[last], y: y(s.values[last]!), label: s.endLabel ?? '' } : null,
        };
      }),
    };
  });
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      this.series()
        .map((s) => {
          const v = s.values.filter((x): x is number => x !== null);
          if (!v.length) return s.name + ' has no figures';
          return s.name + ' from ' + this.full()(v[0]) + ' to ' + this.full()(v[v.length - 1]) + ', highest ' + this.full()(Math.max(...v));
        })
        .join('; ') +
      '.',
  );
  protected readonly tableRows = computed(() => {
    const n = Math.max(this.labels().length, ...this.series().map((s) => s.values.length));
    return Array.from({ length: n }, (_, i) => [
      this.labels()[i] ?? '',
      ...this.series().map((s) => {
        const v = s.values[i];
        return v === null || v === undefined ? 'Not recorded' : this.full()(v);
      }),
    ]);
  });
}

/** A stacked area per day (P-1): layers bottom up in their own colours, gridlines, y labels in the caller's format. */
@Component({
  selector: 'app-stacked-area',
  imports: [ChartTable, ChartTip],
  template: `
    <svg [attr.width]="g().W" [attr.height]="height()" [attr.viewBox]="'0 0 ' + g().W + ' ' + height()" role="img" [attr.aria-label]="sentence()" tabindex="0"
      (mousemove)="move($event)" (mouseleave)="hv.hide()" (blur)="hv.hide()" (focus)="hover(labels().length - 1)" (keydown)="onKey($event)">
      @for (t of g().ticks; track t.v) { <line [attr.x1]="g().padL" [attr.x2]="g().W - 12" [attr.y1]="t.y" [attr.y2]="t.y" class="gl" /><text [attr.x]="g().padL - 8" [attr.y]="t.y + 4" text-anchor="end" class="yl">{{ t.label }}</text> }
      @for (a of g().areas; track $index) { <path [attr.d]="a.d" [style.fill]="a.tone" /> }
      @for (x of g().xs; track $index) {
        @if (x.showValue) { <text [attr.x]="x.x" [attr.y]="x.top - 6" text-anchor="middle" class="vl">{{ x.total }}</text> }
        @if (x.show) { <text [attr.x]="x.x" [attr.y]="height() - 6" text-anchor="middle" class="xl">{{ x.label }}</text> }
      }
      @if (hv.active() !== null) { @if (g().xs[hv.active()!]; as x) { <line [attr.x1]="x.x" [attr.x2]="x.x" [attr.y1]="g().padT" [attr.y2]="g().base" class="guide" /><circle [attr.cx]="x.x" [attr.cy]="x.top" r="4.5" class="pt" /> } }
    </svg>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="['Day'].concat(layerNames(), ['Total'])" [rows]="tableRows()" />
  `,
  styles:
    HOVER_STYLES +
    `.guide { stroke: var(--slate); stroke-width: 1; stroke-dasharray: 3 3; } .pt { fill: var(--white); stroke: var(--ink); stroke-width: 2; }
    :host { display: block; min-width: 0; } svg { display: block; overflow: visible; } .gl { stroke: var(--line); stroke-width: 1; } .yl { font-size: var(--fs-xs); fill: var(--muted); } .xl { font-size: var(--fs-xs); fill: var(--muted); } .vl { font-size: var(--fs-xs); font-weight: 500; fill: var(--ink); }`,
})
export class StackedArea {
  private readonly width = hostWidth(600);
  protected readonly hv = new ChartHover();
  protected onKey(ev: KeyboardEvent) {
    const i = this.hv.key(ev, this.labels().length);
    if (i !== null) this.hover(i);
  }
  protected move(ev: MouseEvent) {
    const xs = this.g().xs;
    if (!xs.length) return;
    const x = ev.clientX - (ev.currentTarget as Element).getBoundingClientRect().left;
    let best = 0;
    xs.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs(xs[best].x - x)) best = i;
    });
    if (best !== this.hv.active()) this.hover(best);
  }
  protected hover(i: number) {
    const x = this.g().xs[i];
    if (!x) return;
    const rows = [
      ...[...this.layers()].reverse().map((l) => ({ label: l.name, value: this.valueFormat()(l.values[i] ?? 0), tone: l.tone })),
      { label: 'Total', value: this.valueFormat()(this.totals()[i] ?? 0) },
    ];
    this.hv.show(i, { title: this.labels()[i] ?? '', rows }, x.x, x.top - 8);
  }
  readonly layers = input<{ name: string; tone: string; values: number[] }[]>([]);
  readonly labels = input<string[]>([]);
  readonly height = input(240);
  readonly yFormat = input<(n: number) => string>(fmt);
  readonly valueFormat = input<(n: number) => string>(fmt);
  readonly name = input('');
  protected readonly layerNames = computed(() => this.layers().map((l) => l.name));
  private readonly totals = computed(() => this.labels().map((_, i) => this.layers().reduce((n, l) => n + (l.values[i] ?? 0), 0)));
  protected readonly g = computed(() => {
    const W = Math.max(120, this.width()),
      H = this.height(),
      padL = 48,
      padT = 22,
      padB = 26,
      plotH = H - padT - padB,
      plotW = W - padL - 12;
    const n = Math.max(1, this.labels().length),
      tv = niceTicks(Math.max(0, ...this.totals()), 4, false),
      top = tv[tv.length - 1] || 1;
    const xs = Array.from({ length: n }, (_, i) => (n === 1 ? padL + plotW / 2 : padL + (i * plotW) / (n - 1)));
    const y = (v: number) => padT + (1 - v / top) * plotH,
      show = labelEvery(n, n > 1 ? plotW / (n - 1) : plotW, 52);
    const lower = Array<number>(n).fill(0);
    const areas = this.layers().map((l) => {
      const upper = lower.map((b, i) => b + (l.values[i] ?? 0));
      const d =
        n === 1
          ? ''
          : xs.map((x, i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y(upper[i]).toFixed(1)).join(' ') +
            ' ' +
            [...xs.keys()]
              .reverse()
              .map((i) => 'L' + xs[i].toFixed(1) + ' ' + y(lower[i]).toFixed(1))
              .join(' ') +
            ' Z';
      upper.forEach((v, i) => (lower[i] = v));
      return { d, tone: l.tone };
    });
    const roomy = n > 1 && plotW / (n - 1) >= 40;
    return {
      W,
      padL,
      padT,
      base: padT + plotH,
      ticks: tv.map((v) => ({ v, y: y(v), label: this.yFormat()(v) })),
      areas,
      xs: xs.map((x, i) => ({
        x,
        label: this.labels()[i] ?? '',
        show: show(i),
        top: y(this.totals()[i] ?? 0),
        total: this.yFormat()(this.totals()[i] ?? 0),
        showValue: roomy && (this.totals()[i] ?? 0) > 0,
      })),
    };
  });
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      this.layers()
        .map((l) => l.name + ' ' + this.valueFormat()(l.values.reduce((n, v) => n + v, 0)))
        .join(', ') +
      '.',
  );
  protected readonly tableRows = computed(() =>
    this.labels().map((d, i) => [
      d,
      ...this.layers().map((l) => this.valueFormat()(l.values[i] ?? 0)),
      this.valueFormat()(this.totals()[i] ?? 0),
    ]),
  );
}

// ------------------------------------------------------------------ distributions

export interface HistBucket {
  label: string;
  within: number;
  over: number;
  none?: number;
}

/**
 * A histogram (D-5): one bar per bucket with its total printed on top; each bar split within (bottom) and over its own
 * target, plus requests with no target. A dashed target line between buckets only when one target applies.
 */
@Component({
  selector: 'app-histogram',
  imports: [ChartTable, ChartTip],
  template: `
    <svg [attr.width]="g().W" [attr.height]="height()" [attr.viewBox]="'0 0 ' + g().W + ' ' + height()" role="img" [attr.aria-label]="sentence()" tabindex="0" [class.hov]="hv.active() !== null"
      (mouseleave)="hv.hide()" (blur)="hv.hide()" (focus)="hover(0)" (keydown)="onKey($event)">
      @if (hv.active() !== null) { @if (g().bars[hv.active()!]; as a) { <rect class="band" [attr.x]="a.hx + 2" y="4" [attr.width]="a.hw - 4" [attr.height]="g().base - 4" rx="6" /> } }
      <line x1="0" [attr.x2]="g().W" [attr.y1]="g().base" [attr.y2]="g().base" class="gl" />
      @for (b of g().bars; track $index; let i = $index) {
        <g class="mk" [class.on]="hv.active() === i">
          @for (r of b.rects; track $index) { @if (r.h > 0) { <rect [attr.x]="b.x" [attr.y]="r.y" [attr.width]="b.w" [attr.height]="r.h" rx="3" [style.fill]="r.tone" /> } }
          <text [attr.x]="b.x + b.w / 2" [attr.y]="b.top - 6" text-anchor="middle" class="vl">{{ b.total }}</text>
        </g>
        <text [attr.x]="b.x + b.w / 2" [attr.y]="height() - 6" text-anchor="middle" class="xl">{{ b.label }}</text>
      }
      @for (b of g().bars; track $index; let i = $index) { <rect class="hit" [attr.x]="b.hx" y="0" [attr.width]="b.hw" [attr.height]="g().base" (mouseenter)="hover(i)" /> }
      @if (g().target; as t) {
        <line [attr.x1]="t.x" [attr.x2]="t.x" y1="8" [attr.y2]="g().base" class="tg" />
        <text [attr.x]="t.x + 6" y="20" class="tl">{{ targetLabel() }}</text>
      }
    </svg>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="tableHead()" [rows]="tableRows()" />
  `,
  styles:
    HOVER_STYLES +
    `:host { display: block; min-width: 0; } svg { display: block; overflow: visible; } .gl { stroke: var(--line); } .xl { font-size: var(--fs-xs); fill: var(--muted); } .vl { font-size: var(--fs-xs); font-weight: 500; fill: var(--ink); } .tg { stroke: var(--gold-800); stroke-width: 2; stroke-dasharray: 4 3; } .tl { font-size: var(--fs-md); font-weight: 600; fill: var(--gold-800); }`,
})
export class Histogram {
  private readonly width = hostWidth(600);
  protected readonly hv = new ChartHover();
  protected onKey(ev: KeyboardEvent) {
    const i = this.hv.key(ev, this.buckets().length);
    if (i !== null) this.hover(i);
  }
  protected hover(i: number) {
    const b = this.g().bars[i],
      k = this.buckets()[i];
    if (!b || !k) return;
    const t = this.tones(),
      n = this.partNames(),
      total = k.within + k.over + (k.none ?? 0),
      all = this.buckets().reduce((m, x) => m + x.within + x.over + (x.none ?? 0), 0);
    const rows = [
      { label: n[0], value: fmt(k.within), tone: t[0] },
      { label: n[1], value: fmt(k.over), tone: t[1] },
      ...((k.none ?? 0) > 0 ? [{ label: n[2], value: fmt(k.none ?? 0), tone: t[2] }] : []),
      { label: 'Total', value: fmt(total) },
    ];
    this.hv.show(
      i,
      { title: k.label, rows, note: all > 0 ? shareText(total, all) + ' of all ' + fmt(all) : undefined },
      b.x + b.w / 2,
      b.top - 4,
    );
  }
  readonly buckets = input<HistBucket[]>([]);
  /** Draw the target line after this bucket's index (one service filtered); -1 for none. */
  readonly targetAfter = input(-1);
  readonly targetLabel = input('');
  readonly tones = input<[string, string, string]>(['var(--brand)', 'var(--brand-200)', 'var(--slate-50)']);
  readonly height = input(240);
  readonly name = input('');
  readonly partNames = input<[string, string, string]>(['Within target', 'Over target', 'No target']);
  protected readonly g = computed(() => {
    const W = Math.max(120, this.width()),
      H = this.height(),
      padT = 28,
      padB = 26,
      plotH = H - padT - padB,
      base = padT + plotH;
    const bs = this.buckets(),
      n = Math.max(1, bs.length),
      step = W / n,
      w = Math.min(72, step * 0.86);
    const tot = bs.map((b) => b.within + b.over + (b.none ?? 0)),
      top = Math.max(1, ...tot);
    const k = plotH / top;
    return {
      W,
      base,
      bars: bs.map((b, i) => {
        let at = 0;
        const rects = [b.within, b.over, b.none ?? 0].map((v, j) => {
          const r = { y: base - (at + v) * k, h: v * k, tone: this.tones()[j] };
          at += v;
          return r;
        });
        return { x: i * step + (step - w) / 2, w, hx: i * step, hw: step, rects, total: fmt(tot[i]), top: base - at * k, label: b.label };
      }),
      target: this.targetAfter() >= 0 && this.targetAfter() < n - 1 ? { x: (this.targetAfter() + 1) * step } : null,
    };
  });
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      this.buckets()
        .map((b) => b.label + ' ' + fmt(b.within + b.over + (b.none ?? 0)))
        .join(', ') +
      '.',
  );
  protected readonly tableHead = computed(() => ['Bucket', ...this.partNames(), 'Total']);
  protected readonly tableRows = computed(() =>
    this.buckets().map((b) => [b.label, fmt(b.within), fmt(b.over), fmt(b.none ?? 0), fmt(b.within + b.over + (b.none ?? 0))]),
  );
}

/** A heatmap (D-4): weekday rows × week columns, the count in each cell, five shades, "Fewer … More". Null: no day yet. */
@Component({
  selector: 'app-heatmap',
  imports: [ChartTable, ChartTip],
  template: `
    <div class="scroll-x hm" tabindex="0" role="region" [attr.aria-label]="name() + '; scroll sideways for every week'">
      <div class="grid" [style.grid-template-columns]="'2.5rem repeat(' + cols().length + ', minmax(32px, 1fr))'" role="img" [attr.aria-label]="sentence()">
        <span></span>@for (c of cols(); track c) { <span class="ch">{{ c }}</span> }
        @for (r of rows(); track r; let i = $index) {
          <span class="rh">{{ r }}</span>
          @for (c of cols(); track c; let j = $index) { @if (cell(i, j); as x) { <span class="cell" [class.on]="hv.active() === i * 1000 + j" [style.background]="x.tone" [style.color]="x.ink" (mouseenter)="hover(i, j, $event)" (mouseleave)="hv.hide()">{{ x.text }}</span> } @else { <span class="cell none"></span> } }
        }
      </div>
    </div>
    <app-chart-tip [hover]="hv" />
    <p class="key" aria-hidden="true"><span>Fewer</span>@for (t of shades; track t) { <span class="k" [style.background]="t"></span> }<span>More</span></p>
    <app-chart-table [caption]="name()" [head]="['Day'].concat(cols())" [rows]="tableRows()" />
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .hm { padding-bottom: var(--s-1); } .grid { display: grid; gap: var(--s-1); min-width: min-content; }
    .ch { font-size: var(--fs-xs); color: var(--muted); text-align: center; white-space: nowrap; } .rh { font-size: var(--fs-xs); color: var(--muted); display: flex; align-items: center; }
    :host { position: relative; } .cell { height: 30px; border-radius: var(--r-sm); display: flex; align-items: center; justify-content: center; font-size: var(--fs-xs); font-weight: 500; font-variant-numeric: tabular-nums; transition: box-shadow 0.15s ease; }
    .cell.on { box-shadow: 0 0 0 2px var(--ink); }
    .cell.none { border: 1px dashed var(--line); background: var(--white); }
    .key { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); margin: 0; } .key .k { flex: none; display: inline-block; width: 18px; height: 12px; border-radius: 3px; }
  `,
})
export class Heatmap {
  protected readonly hv = new ChartHover();
  protected hover(i: number, j: number, ev: Event) {
    const v = this.cells()[i]?.[j];
    if (v === null || v === undefined) return;
    this.hv.showAt(
      i * 1000 + j,
      {
        title: this.rows()[i] + ' · ' + this.cols()[j],
        rows: [{ label: this.name() || 'Count', value: fmt(v) }],
        note: v === this.max() && v > 0 ? 'The busiest day shown' : undefined,
      },
      ev.currentTarget as Element,
    );
  }
  readonly rows = input<string[]>([]);
  readonly cols = input<string[]>([]);
  /** cells[row][col]; null for a day that has not happened (or is outside the data). */
  readonly cells = input<(number | null)[][]>([]);
  readonly name = input('');
  protected readonly shades = ['var(--brand-50)', 'var(--brand-100)', 'var(--brand-300)', 'var(--brand)', 'var(--brand-700)'];
  private readonly max = computed(() =>
    Math.max(
      0,
      ...this.cells()
        .flat()
        .filter((v): v is number => v !== null),
    ),
  );
  protected cell(i: number, j: number) {
    const v = this.cells()[i]?.[j];
    if (v === null || v === undefined) return null;
    const m = this.max(),
      bin = m > 0 ? Math.min(4, Math.floor((v / m) * 5 - 1e-9)) : 0;
    return { text: fmt(v), tone: this.shades[Math.max(0, bin)], ink: bin >= 3 ? 'var(--white)' : 'var(--ink)' };
  }
  protected readonly sentence = computed(() => {
    const all = this.cells()
        .flat()
        .filter((v): v is number => v !== null),
      sum = all.reduce((n, v) => n + v, 0);
    return this.name() + ': ' + fmt(sum) + ' in ' + this.cols().length + ' weeks, at most ' + fmt(this.max()) + ' in one day.';
  });
  protected readonly tableRows = computed(() =>
    this.rows().map((r, i) => [
      r,
      ...this.cols().map((_, j) => {
        const v = this.cells()[i]?.[j];
        return v === null || v === undefined ? '–' : fmt(v);
      }),
    ]),
  );
}

/** A 10 × 10 waffle (T-2): squares rounded to 100 by largest remainder, rx 3, 3 px gaps; the legend prints real counts. */
@Component({
  selector: 'app-waffle',
  imports: [ChartTable],
  template: `
    <div class="wf" [style.--cell.px]="cell()" role="img" [attr.aria-label]="sentence()">
      @for (s of squares(); track $index) { <span [style.background]="s"></span> }
    </div>
    <ul class="lg">
      @for (p of parts(); track p.label; let i = $index) { <li><span class="sw" [style.background]="p.tone" aria-hidden="true"></span><span class="l">{{ p.label }}</span><b>{{ fmtN(p.value) }}</b></li> }
    </ul>
    <app-chart-table [caption]="name()" [head]="['Status', 'Count', 'Squares of 100']" [rows]="tableRows()" />
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .wf { display: grid; grid-template-columns: repeat(10, var(--cell)); gap: calc(var(--s-0) + 1px); align-self: center; } .wf span { width: var(--cell); height: var(--cell); border-radius: 3px; }
    .lg { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .lg li { display: grid; grid-template-columns: 12px 1fr auto; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); } .lg b { font-weight: 600; font-variant-numeric: tabular-nums; }
    .sw { width: 12px; height: 12px; border-radius: 3px; }
  `,
})
export class Waffle {
  readonly parts = input<{ label: string; value: number; tone: string }[]>([]);
  readonly cell = input(18);
  readonly name = input('');
  readonly unit = input('applications');
  protected readonly per100 = computed(() => largestRemainder(this.parts().map((p) => p.value)));
  protected readonly squares = computed(() => {
    const out: string[] = [];
    this.parts().forEach((p, i) => {
      for (let k = 0; k < this.per100()[i]; k++) out.push(p.tone);
    });
    while (out.length < 100) out.push('var(--slate-50)');
    return out;
  });
  protected readonly sentence = computed(() => {
    const total = this.parts().reduce((n, p) => n + p.value, 0);
    return (
      this.name() +
      ': out of ' +
      fmt(total) +
      ' ' +
      this.unit() +
      ', ' +
      this.parts()
        .map((p, i) => p.label + ' ' + fmt(p.value) + ' (' + this.per100()[i] + ' in 100)')
        .join(', ') +
      '.'
    );
  });
  protected readonly tableRows = computed(() => this.parts().map((p, i) => [p.label, fmt(p.value), String(this.per100()[i])]));
  protected fmtN(n: number) {
    return fmt(n);
  }
}

/** The icon scale of a pictogram: the smallest of 1, 10, 100 or 1,000 people per icon that keeps a row to 20 icons. */
export const iconScale = (max: number) => [1, 10, 100, 1000].find((s) => max / s <= 20) ?? 10000;

/** Pictogram rows (T-4): person icons, "1 icon = N people" (a partial last icon), one row per class in its tone. */
@Component({
  selector: 'app-pictogram',
  imports: [ChartTable],
  template: `
    <p class="key"><svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><circle cx="6" cy="3.5" r="3" class="ink" /><path d="M1 16 V10.5 A5 5 0 0 1 11 10.5 V16 Z" class="ink" /></svg> = {{ scaleText() }}</p>
    <ul class="pr">
      @for (r of shown(); track r.label) {
        <li>
          <span class="top"><span>{{ r.label }}</span><span class="v"><b>{{ fmtN(r.value) }}</b>@if (r.text) { <span class="muted"> · {{ r.text }}</span> }</span></span>
          <span class="icons" role="img" [attr.aria-label]="r.label + ': ' + fmtN(r.value) + (r.text ? ', ' + r.text : '')">
            @for (f of r.icons; track $index) {
              <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true">
                @if (f < 1) { <g class="ghost"><circle cx="6" cy="3.5" r="3" /><path d="M1 16 V10.5 A5 5 0 0 1 11 10.5 V16 Z" /></g> }
                <g [attr.clip-path]="f < 1 ? 'url(#' + clipId(f) + ')' : null" [style.fill]="r.tone"><circle cx="6" cy="3.5" r="3" /><path d="M1 16 V10.5 A5 5 0 0 1 11 10.5 V16 Z" /></g>
                @if (f < 1) { <defs><clipPath [attr.id]="clipId(f)"><rect x="0" y="0" [attr.width]="12 * f" height="16" /></clipPath></defs> }
              </svg>
            }
            @if (!r.icons.length) { <span class="muted none">None</span> }
          </span>
        </li>
      }
    </ul>
    <app-chart-table [caption]="name()" [head]="['Class', 'People']" [rows]="tableRows()" />
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    .key { display: flex; align-items: center; gap: var(--s-1); margin: 0; font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; } .ink { fill: var(--ink); }
    .pr { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .pr li { display: flex; flex-direction: column; gap: calc(var(--s-1) + var(--s-0)); padding: calc(var(--s-2) + var(--s-0)) 0; border-top: 1px solid var(--slate-50); }
    .top { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); } .v { flex: none; } .v b { font-weight: 600; font-variant-numeric: tabular-nums; }
    .icons { display: flex; flex-wrap: wrap; gap: var(--s-1); min-height: 16px; } .ghost { fill: var(--line); } .none { font-size: var(--fs-xs); }
  `,
})
export class Pictogram {
  private static next = 0;
  private readonly uid = 'pg' + ++Pictogram.next;
  readonly rows = input<{ label: string; value: number; tone: string; text?: string }[]>([]);
  readonly name = input('');
  readonly noun = input<[string, string]>(['person', 'people']);
  protected readonly scale = computed(() => iconScale(Math.max(0, ...this.rows().map((r) => r.value))));
  protected readonly scaleText = computed(() => fmt(this.scale()) + ' ' + (this.scale() === 1 ? this.noun()[0] : this.noun()[1]));
  protected readonly shown = computed(() =>
    this.rows().map((r) => {
      const units = r.value / this.scale(),
        whole = Math.floor(units),
        part = +(units - whole).toFixed(2);
      return { ...r, icons: [...Array(whole).fill(1), ...(part > 0 ? [part] : [])] as number[] };
    }),
  );
  protected clipId(f: number) {
    return this.uid + '-' + Math.round(f * 100);
  }
  protected readonly tableRows = computed(() => this.rows().map((r) => [r.label, fmt(r.value) + (r.text ? ' · ' + r.text : '')]));
  protected fmtN(n: number) {
    return fmt(n);
  }
}

/**
 * A funnel (R-2): centred bars 42 px tall, rx 10, width in proportion to the first step, darkest first; the last step
 * is light, so its text is ink (AA). A step with no figure is an outline that says why.
 */
@Component({
  selector: 'app-funnel',
  imports: [InfoTip, ChartTip],
  template: `
    <ol class="fn hv-list" [attr.aria-label]="name()" [class.hov]="hv.active() !== null" (mouseleave)="hv.hide()">
      @for (s of shown(); track s.label; let i = $index) {
        <li class="hv-row" [class.on]="hv.active() === i" (mouseenter)="hover(i, $event)">
          <span class="bar" [class.none]="s.value === null" [style.width.%]="s.width" [style.background]="s.value === null ? null : s.tone" [style.color]="s.ink"><span class="lb">{{ s.label }}@if (s.tip) { <app-info [about]="s.label"><p>{{ s.tip }}</p></app-info> }</span><b>{{ s.display }}</b></span>
          @if (s.note) { <span class="muted nt">{{ s.note }}</span> }
        </li>
      }
    </ol>
    <app-chart-tip [hover]="hv" />
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: block; min-width: 0; position: relative; } .fn li.hv-row.on { background: none; } .fn li.on .bar { box-shadow: 0 0 0 2px var(--ink); }
    .fn { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .fn li { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); }
    .bar { min-height: calc(var(--ctl-lg) - var(--s-0)); box-sizing: border-box; border-radius: var(--r-tile); padding: 0 var(--s-4); display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); font-weight: 500; }
    .bar b { font-size: var(--fs-lg); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bar.none { border: 1px dashed var(--line); background: var(--white); color: var(--text); } .bar.none b { font-size: var(--fs-sm); font-weight: 500; white-space: normal; text-align: right; }
    .nt { font-size: var(--fs-xs); }
    .lb { display: inline-flex; align-items: center; gap: var(--s-1); --info-ink: currentColor; }
  `,
})
export class Funnel {
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    const st = this.steps(),
      x = st[i];
    if (!x) return;
    const first = st[0]?.value ?? null,
      prev = i > 0 ? (st[i - 1]?.value ?? null) : null;
    const rows = [{ label: 'Count', value: x.display }];
    if (x.value !== null && first && i > 0) rows.push({ label: 'Of the first step', value: shareText(x.value, first) });
    if (x.value !== null && prev && i > 0) rows.push({ label: 'Of the step before', value: shareText(x.value, prev) });
    this.hv.showAt(i, { title: x.label, rows, note: x.note }, (ev.currentTarget as Element).querySelector('.bar'));
  }
  /** `tip`: words for an "i" beside the step's label (pages/info-tip.ts). */
  readonly steps = input<{ label: string; value: number | null; display: string; note?: string; tip?: string }[]>([]);
  readonly tones = input<string[]>(['var(--brand-700)', 'var(--brand-600)', 'var(--brand)', 'var(--brand-300)', 'var(--brand-200)']);
  readonly name = input('');
  protected readonly shown = computed(() => {
    const first = this.steps()[0]?.value ?? 0;
    let prev = 100;
    return this.steps().map((s, i) => {
      const w = s.value === null ? prev : first > 0 ? Math.max(48, Math.min(100, (s.value / first) * 100)) : 100;
      prev = w;
      const tone = this.tones()[Math.min(i, this.tones().length - 1)];
      return {
        ...s,
        width: w,
        tone,
        ink: s.value === null ? null : tone === 'var(--brand-300)' || tone === 'var(--brand-200)' ? 'var(--ink)' : 'var(--white)',
      };
    });
  });
}

export interface PyramidCell {
  min: number;
  max: number;
  display: string;
}

/**
 * A population pyramid (R-5): the left group to the left, the right group to the right, the band labels between. An
 * exact cell is one solid bar; a protected cell (Q-17, Q-65) is solid to its minimum plus a light extension to its
 * maximum, labelled with what the server sends ("<5", "12–20"). Never a value the server did not give.
 */
@Component({
  selector: 'app-pyramid',
  imports: [ChartTable, ChartTip],
  template: `
    <p class="tot"><span>{{ left().label }} · {{ left().total }}</span><span>{{ right().label }} · {{ right().total }}</span></p>
    <div role="img" [attr.aria-label]="sentence()"><ul class="py hv-list" [class.hov]="hv.active() !== null" (mouseleave)="hv.hide()">
      @for (b of bands(); track b; let i = $index) {
        <li class="hv-row" [class.on]="hv.active() === i" (mouseenter)="hover(i, $event)">
          <span class="side l">@if (cellOf(left(), i); as c) { <span class="lab">{{ c.display }}</span><span class="ext" [style.width.%]="pct(c.max - c.min)" [style.background]="left().light"></span><span class="bar" [style.width.%]="pct(c.min)" [style.background]="left().tone"></span> }</span>
          <span class="band">{{ b }}</span>
          <span class="side r">@if (cellOf(right(), i); as c) { <span class="bar" [style.width.%]="pct(c.min)" [style.background]="right().tone"></span><span class="ext" [style.width.%]="pct(c.max - c.min)" [style.background]="right().light"></span><span class="lab">{{ c.display }}</span> }</span>
        </li>
      }
    </ul></div>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="['Age', left().label, right().label]" [rows]="tableRows()" />
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; position: relative; }
    .tot { display: flex; justify-content: space-between; margin: 0; font-size: var(--fs-xs); color: var(--muted); }
    .py { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: calc(var(--s-2) + var(--s-0)); }
    .py li { display: grid; grid-template-columns: minmax(0, 1fr) 6rem minmax(0, 1fr); align-items: center; gap: var(--s-2); }
    .side { display: flex; align-items: center; height: 22px; min-width: 0; } .side.l { justify-content: flex-end; }
    .bar, .ext { height: 100%; flex: none; } .side.l .bar { border-radius: 0 3px 3px 0; } .side.r .bar { border-radius: 3px 0 0 3px; }
    .side.l .ext { border-radius: 3px 0 0 3px; } .side.r .ext { border-radius: 0 3px 3px 0; }
    .side.l .bar:first-of-type:last-child, .side.l .ext + .bar { border-radius: 3px; }
    .lab { font-size: var(--fs-xs); color: var(--muted); padding: 0 var(--s-1); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .band { text-align: center; font-size: var(--fs-sm); color: var(--text); line-height: 1.2; overflow-wrap: break-word; }
  `,
})
export class Pyramid {
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    const l = this.left(),
      r = this.right();
    this.hv.showAt(
      i,
      {
        title: 'Age ' + this.bands()[i],
        rows: [
          { label: l.label, value: l.cells[i]?.display ?? 'Not recorded', tone: l.tone },
          { label: r.label, value: r.cells[i]?.display ?? 'Not recorded', tone: r.tone },
        ],
      },
      (ev.currentTarget as Element).querySelector('.band'),
    );
  }
  readonly bands = input<string[]>([]);
  readonly left = input<{ label: string; tone: string; light: string; total: string; cells: (PyramidCell | null)[] }>({
    label: '',
    tone: '',
    light: '',
    total: '',
    cells: [],
  });
  readonly right = input<{ label: string; tone: string; light: string; total: string; cells: (PyramidCell | null)[] }>({
    label: '',
    tone: '',
    light: '',
    total: '',
    cells: [],
  });
  readonly name = input('');
  private readonly max = computed(() => Math.max(1, ...[...this.left().cells, ...this.right().cells].map((c) => c?.max ?? 0)));
  protected cellOf(s: { cells: (PyramidCell | null)[] }, i: number) {
    return s.cells[i] ?? null;
  }
  /** Bars use at most 82 % of a side, leaving room for the end label. */
  protected pct(v: number) {
    return v > 0 ? (v / this.max()) * 82 : 0;
  }
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      this.bands()
        .map(
          (b, i) =>
            b +
            ' ' +
            this.left().label +
            ' ' +
            (this.left().cells[i]?.display ?? 'Not recorded') +
            ', ' +
            this.right().label +
            ' ' +
            (this.right().cells[i]?.display ?? 'Not recorded'),
        )
        .join('; ') +
      '.',
  );
  protected readonly tableRows = computed(() =>
    this.bands().map((b, i) => [b, this.left().cells[i]?.display ?? 'Not recorded', this.right().cells[i]?.display ?? 'Not recorded']),
  );
}

// ------------------------------------------------------------------ comparisons

/** Paired horizontal bars per row (P-2): the previous range in `--line`, this range in `--brand`, both labelled. */
@Component({
  selector: 'app-paired-bars',
  imports: [ChartTip],
  host: { '[class.spread]': 'spread()' },
  template: `
    <ul class="pb hv-list" [attr.aria-label]="name()" [class.hov]="hv.active() !== null" (mouseleave)="hv.hide()">
      @for (r of rows(); track r.label; let i = $index) {
        <li class="hv-row" [class.on]="hv.active() === i" (mouseenter)="hover(i, $event)">
          <span class="top"><span class="l">{{ r.label }}</span>@if (r.change; as c) { <span [class]="'dchip ' + c.tone" [attr.title]="c.words"><span aria-hidden="true">{{ c.arrow }} {{ c.short }}</span><span class="sr-only">{{ c.words }}</span></span> }</span>
          <span class="row" role="img" [attr.aria-label]="r.label + ': ' + names()[0] + ' ' + r.prevText + ', ' + names()[1] + ' ' + r.curText"><span class="n">{{ names()[0] }}</span><span class="tr"><span [style.width.%]="pct(r.prev)" class="prev"></span></span><span class="v">{{ r.prevText }}</span></span>
          <span class="row" aria-hidden="true"><span class="n">{{ names()[1] }}</span><span class="tr"><span [style.width.%]="pct(r.cur)" class="cur"></span></span><b class="v">{{ r.curText }}</b></span>
        </li>
      }
    </ul>
    <app-chart-tip [hover]="hv" />
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: block; min-width: 0; position: relative; }
    :host(.spread) { flex: 1 1 auto; display: flex; flex-direction: column; } :host(.spread) .pb { flex: 1 1 auto; justify-content: space-evenly; }
    .pb { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .pb li { display: flex; flex-direction: column; gap: var(--s-1); padding: calc(var(--s-2) + var(--s-0)) var(--s-2); margin: 0 calc(-1 * var(--s-2)); border-top: 1px solid var(--slate-50); }
    .top { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); font-weight: 500; } .l { min-width: 0; overflow-wrap: anywhere; }
    .row { display: grid; grid-template-columns: 6rem 1fr 4.5rem; align-items: center; gap: var(--s-2); font-size: var(--fs-xs); color: var(--muted); }
    .tr { display: block; height: 8px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; } .tr span { display: block; height: 100%; border-radius: var(--r-pill); }
    .prev { background: var(--line); } .cur { background: var(--brand); }
    .v { text-align: right; font-variant-numeric: tabular-nums; color: var(--text); } b.v { font-weight: 600; color: var(--ink); }
    .dchip { flex: none; display: inline-flex; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 600; white-space: nowrap; }
    .dchip.green { background: var(--green-50); color: var(--green); } .dchip.rose { background: var(--rose-50); color: var(--rose); } .dchip.muted { background: var(--slate-50); color: var(--slate); }
    @media (max-width: 480px) { .row { grid-template-columns: 4.5rem 1fr 4rem; } }
  `,
})
export class PairedBars {
  /** Designer (9 Dec 2026): `spread` spaces the rows over the height the card leaves them. */
  readonly spread = input(false);
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    const r = this.rows()[i];
    if (!r) return;
    const [a, b] = this.names();
    this.hv.showAt(
      i,
      {
        title: r.label,
        rows: [
          { label: a, value: r.prevText, tone: 'var(--line)' },
          { label: b, value: r.curText, tone: 'var(--brand)' },
        ],
        note: r.change?.words,
      },
      (ev.currentTarget as Element).querySelector('.top'),
    );
  }
  readonly rows = input<
    {
      label: string;
      prev: number;
      cur: number;
      prevText: string;
      curText: string;
      change?: { arrow: string; short: string; words: string; tone: string } | null;
    }[]
  >([]);
  readonly names = input<[string, string]>(['Before', 'This range']);
  readonly name = input('');
  private readonly max = computed(() => Math.max(1, ...this.rows().flatMap((r) => [r.prev, r.cur])));
  protected pct(v: number) {
    return v > 0 ? Math.max(1, (v / this.max()) * 100) : 0;
  }
}

/**
 * Dumbbell rows (S-10): each step on its own scale, from 0 to its 90th percentile; the median a filled `--brand` dot,
 * the 90th percentile a `--gold-600` ring, joined by a `--brand-300` line. Too few cases: no marks, the words instead.
 */
@Component({
  selector: 'app-dumbbell',
  imports: [ChartTip],
  host: { '[class.spread]': 'spread()' },
  template: `
    <ul class="db hv-list" [class.hov]="hv.active() !== null" (mouseleave)="hv.hide()">
      @for (r of rows(); track r.label; let i = $index) {
        <li class="hv-row" [class.on]="hv.active() === i" (mouseenter)="hover(i, $event)">
          <span class="l">{{ r.label }}</span>
          @if (r.median !== null && r.p90 !== null) {
            <span class="tr" role="img" [attr.aria-label]="r.label + ': median ' + r.medianText + ', 90th percentile ' + r.p90Text + ', ' + r.n">
              <span class="ln" [style.left.%]="pos(r.median, r.p90)" [style.width.%]="r.p90 > 0 ? 96 - pos(r.median, r.p90) : 0"></span>
              <span class="dot" [style.left.%]="pos(r.median, r.p90)"></span><span class="ring" [style.left.%]="r.p90 > 0 ? 96 : 2"></span>
            </span>
            <span class="t"><b>{{ r.medianText }}</b> · p90 {{ r.p90Text }}</span>
          } @else { <span class="few muted">{{ r.note ?? 'Too few cases to measure' }}</span> }
          <span class="n muted">{{ r.n }}</span>
        </li>
      }
    </ul>
    <app-chart-tip [hover]="hv" />
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: block; min-width: 0; position: relative; }
    :host(.spread) { flex: 1 1 auto; display: flex; flex-direction: column; } :host(.spread) .db { flex: 1 1 auto; justify-content: space-around; }
    .db { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .db li { padding: 0 var(--s-2); margin: 0 calc(-1 * var(--s-2)); }
    .db li { display: grid; grid-template-columns: minmax(7rem, 1.4fr) minmax(5rem, 1.2fr) minmax(6.5rem, max-content) 3rem; align-items: center; gap: var(--s-3); min-height: var(--ctl-sm); font-size: var(--fs-sm); }
    .tr { position: relative; height: 14px; } .ln { position: absolute; top: 6px; height: 2px; background: var(--brand-300); }
    .dot, .ring { position: absolute; top: 1px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; box-sizing: border-box; }
    .dot { background: var(--brand); } .ring { border: 2px solid var(--gold-600); background: var(--white); }
    .t { white-space: nowrap; } .t b { font-weight: 600; } .few { grid-column: 2 / 4; font-size: var(--fs-sm); } .n { text-align: right; font-size: var(--fs-xs); }
    @media (max-width: 480px) { .db li { grid-template-columns: 1fr auto; row-gap: var(--s-1); padding: var(--s-1) 0; } .tr { grid-column: 1 / -1; order: 3; } .t { order: 2; } .few { grid-column: 1 / -1; order: 3; } .n { order: 4; text-align: left; } }
  `,
})
export class Dumbbell {
  /** Designer (9 Dec 2026): `spread` spaces the rows over the height the card leaves them. */
  readonly spread = input(false);
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    const r = this.rows()[i];
    if (!r) return;
    const ok = r.median !== null && r.p90 !== null;
    this.hv.showAt(
      i,
      {
        title: r.label,
        rows: ok
          ? [
              { label: 'Median', value: r.medianText, tone: 'var(--brand)' },
              { label: '90th percentile', value: r.p90Text, tone: 'var(--gold-600)' },
              { label: 'Cases', value: r.n.replace(/^n=/, '') },
            ]
          : [{ label: 'Cases', value: r.n.replace(/^n=/, '') }],
        note: ok
          ? 'Half the cases took ' + r.medianText + ' or less; 9 in 10 took ' + r.p90Text + ' or less.'
          : (r.note ?? 'Too few cases to measure.'),
      },
      ev.currentTarget as Element,
    );
  }
  readonly rows = input<
    { label: string; median: number | null; p90: number | null; medianText: string; p90Text: string; n: string; note?: string }[]
  >([]);
  protected pos(m: number, p: number) {
    return p > 0 ? Math.max(2, Math.min(96, (m / p) * 96)) : 2;
  }
}

/**
 * A vertical stepper (S-2): a ring per open phase, a filled `--green` dot for Closed, a short bar under each label as a
 * share of the largest phase, the count at the right. The phase with the most open cases is highlighted on `--gold-50`
 * with a `--gold` dot and the words "· most open cases" (not colour alone).
 */
@Component({
  selector: 'app-stepper',
  template: `
    <ol class="sp" [attr.aria-label]="name()">
      @for (s of shown(); track s.key; let last = $last) {
        <li [class.hl]="s.hl" class="hv-row">
          @if (!last) { <span class="cn" aria-hidden="true"></span> }
          <span class="mk" [class.done]="s.done" [class.hot]="s.hl" aria-hidden="true"></span>
          <span class="mid"><span class="lab" [class.b]="s.hl">{{ s.label }}@if (s.hl) { · {{ highlightWords() }} }</span><span class="bar" [style.width.%]="s.pct" [class.done]="s.done" [class.hot]="s.hl"></span></span>
          <b>{{ s.text }}</b>
        </li>
      }
    </ol>
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: block; min-width: 0; } .sp li.hv-row:hover:not(.hl) { background: var(--brand-wash); }
    .sp { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .sp li { position: relative; display: grid; grid-template-columns: 16px 1fr auto; align-items: center; gap: var(--s-3); min-height: var(--ctl-lg); padding: 0 calc(var(--s-2) + var(--s-0)) 0 0; border-radius: var(--r-md); }
    .sp li.hl { background: var(--gold-50); margin: 0 calc(-1 * (var(--s-2) + var(--s-0))); padding: 0 calc(var(--s-2) + var(--s-0)); }
    .cn { position: absolute; left: 7px; top: 24px; bottom: -8px; width: 2px; background: var(--brand-100); } .sp li.hl .cn { left: 17px; }
    .mk { position: relative; z-index: 1; width: 16px; height: 16px; border-radius: 50%; border: 3px solid var(--brand-300); box-sizing: border-box; background: var(--white); }
    .mk.done { background: var(--green); border-color: var(--green); } .mk.hot { background: var(--gold); border-color: var(--gold); }
    .mid { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; } .lab { font-size: var(--fs-sm); } .lab.b { font-weight: 600; }
    .bar { height: 4px; border-radius: var(--r-pill); background: var(--brand-200); min-width: 0; } .bar.done { background: var(--green); } .bar.hot { background: var(--gold); }
    .sp b { font-size: var(--fs-lg); font-weight: 600; font-variant-numeric: tabular-nums; }
  `,
})
export class Stepper {
  readonly steps = input<{ key: string; label: string; value: number; done?: boolean }[]>([]);
  readonly highlightWords = input('most open cases');
  readonly name = input('');
  protected readonly shown = computed(() => {
    const s = this.steps(),
      max = Math.max(1, ...s.map((x) => x.value));
    const open = s.filter((x) => !x.done),
      top = Math.max(0, ...open.map((x) => x.value));
    const hlKey = top > 0 ? open.find((x) => x.value === top)?.key : undefined;
    return s.map((x) => ({ ...x, text: fmt(x.value), pct: x.value > 0 ? Math.max(3, (x.value / max) * 100) : 0, hl: x.key === hlKey }));
  });
}

/** Lollipop rows (R-3): a thin line and a dot per row, the count at the right; one colour, counts only (Q-52). */
@Component({
  selector: 'app-lollipop',
  imports: [ChartTable, ChartTip],
  host: { '[class.spread]': 'spread()' },
  template: `
    <div role="img" [attr.aria-label]="sentence()"><ul class="lp hv-list" [class.hov]="hv.active() !== null" (mouseleave)="hv.hide()">
      @for (r of rows(); track r.label; let i = $index) {
        <li class="hv-row" [class.on]="hv.active() === i" (mouseenter)="hover(i, $event)"><span class="l">{{ r.label }}</span><span class="tr" aria-hidden="true"><span class="ln" [style.width.%]="pct(r.value)"></span><span class="dot" [style.left.%]="pct(r.value)"></span></span><b>{{ fmtN(r.value) }}</b></li>
      }
    </ul></div>
    <app-chart-tip [hover]="hv" />
    <app-chart-table [caption]="name()" [head]="['Barangay', unit()]" [rows]="tableRows()" />
  `,
  styles:
    ROW_HOVER_STYLES +
    `
    :host { display: block; min-width: 0; position: relative; }
    :host(.spread) .lp { gap: var(--s-2); } :host(.spread) .lp li { min-height: var(--ctl-sm); }
    .lp li { padding: var(--s-0) var(--s-2); margin: 0 calc(-1 * var(--s-2)); }
    .lp { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: calc(var(--s-1) + var(--s-0)); }
    .lp li { display: grid; grid-template-columns: minmax(6rem, 9rem) 1fr 3rem; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); min-height: 22px; }
    .l { text-align: right; overflow-wrap: anywhere; } .lp b { font-weight: 500; text-align: right; font-variant-numeric: tabular-nums; }
    .tr { position: relative; height: 12px; } .ln { position: absolute; left: 0; top: 5px; height: 2px; background: var(--brand-300); }
    .dot { position: absolute; top: 0; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: var(--brand); }
  `,
})
export class Lollipop {
  readonly rows = input<{ label: string; value: number }[]>([]);
  /** Designer (9 Dec 2026): `spread` gives the rows a little more room. */
  readonly spread = input(false);
  protected readonly hv = new ChartHover();
  protected hover(i: number, ev: Event) {
    const r = this.rows()[i];
    if (!r) return;
    const sum = this.rows().reduce((n, x) => n + x.value, 0),
      rank = [...this.rows()].sort((a, b) => b.value - a.value).findIndex((x) => x === r) + 1;
    this.hv.showAt(
      i,
      {
        title: r.label,
        rows: [{ label: this.unit(), value: fmt(r.value), tone: 'var(--brand)' }],
        note: shareText(r.value, sum) + ' of all ' + fmt(sum) + ' · rank ' + rank + ' of ' + this.rows().length,
      },
      (ev.currentTarget as Element).querySelector('.dot') ?? (ev.currentTarget as Element),
    );
  }
  readonly name = input('');
  readonly unit = input('Count');
  private readonly max = computed(() => Math.max(1, ...this.rows().map((r) => r.value)));
  protected pct(v: number) {
    return v > 0 ? Math.max(3, (v / this.max()) * 94) : 0;
  }
  protected readonly sentence = computed(
    () =>
      this.name() +
      ': ' +
      this.rows()
        .map((r) => r.label + ' ' + fmt(r.value))
        .join(', ') +
      '.',
  );
  protected readonly tableRows = computed(() => this.rows().map((r) => [r.label, fmt(r.value)]));
  protected fmtN(n: number) {
    return fmt(n);
  }
}

/** The whole kit, for a page's `imports`. */
export const CHARTS = [
  ChartTable,
  Legend,
  Sparkline,
  MiniColumns,
  ProgressBar,
  SegmentBar,
  RingGauge,
  SemiGauge,
  DonutChart,
  LabelBars,
  StackedColumns,
  DivergingColumns,
  LineChart,
  StackedArea,
  Histogram,
  Heatmap,
  Waffle,
  Pictogram,
  Funnel,
  Pyramid,
  PairedBars,
  Dumbbell,
  Stepper,
  Lollipop,
] as const;
