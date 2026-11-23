import { Component, computed, input } from '@angular/core';
import { manilaDate } from '../../core/residents-api';
import { monthShort } from '../overview/charts';

/**
 * Sakuna v2 §3: the two small chart pieces the analytics use. One series each, in the portal's brand green, with the
 * number printed beside every bar, so the chart is also its own table (no legend needed for one series, and nothing
 * is told by colour alone). No chart library: plain HTML and inline SVG with the design tokens.
 */

/** A labelled horizontal bar per row, biggest first, with its count. */
@Component({
  selector: 'app-bar-list',
  template: `
    <figure class="stack" style="gap: var(--s-2); margin: 0">
      <figcaption class="cap">{{ caption() }}@if (unit()) { <span class="muted"> · {{ unit() }}</span> }</figcaption>
      @if (note()) {
        <p class="muted" role="status">{{ note() }}</p>
      } @else if (!shown().length) {
        <p class="muted" role="status">{{ empty() }}</p>
      } @else {
        <ul class="bars">
          @for (r of shown(); track r.key) {
            <li [title]="r.label + ': ' + (r.text ?? r.value)">
              <span class="lab">{{ r.label }}</span>
              <span class="track"><span [style.width.%]="pct(r.value)"></span></span>
              <b class="val">{{ r.text ?? fmt(r.value) }}</b>
            </li>
          }
        </ul>
        @if (rest(); as o) { <p class="muted">{{ o.count }} more {{ o.count === 1 ? 'row' : 'rows' }} with {{ o.value }} in all are not drawn.</p> }
      }
    </figure>
  `,
  styles: `
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .bars li { display: grid; grid-template-columns: minmax(96px, 34%) 1fr minmax(32px, max-content); align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .lab { color: var(--text); overflow-wrap: anywhere; }
    .val { font-weight: 500; color: var(--ink); text-align: right; font-variant-numeric: tabular-nums; }
  `,
})
export class BarList {
  readonly caption = input.required<string>();
  readonly unit = input('');
  /** A row may fix its own token colour (`tone`), e.g. advisory levels; otherwise its place in the order decides. */
  readonly rows = input<{ key: string; label: string; value: number; tone?: string; text?: string }[]>([]);
  /** Rows drawn; the rest are summed in one line (never a silent cut). */
  readonly limit = input(8);
  readonly empty = input('Nothing recorded in this range.');
  /** When set, the block is not readable (denied or unavailable) and this says why instead of any bar. */
  readonly note = input('');
  protected readonly shown = computed(() => this.rows().slice(0, this.limit()));
  protected fmt(v: number) {
    return v.toLocaleString('en-PH');
  }
  protected readonly rest = computed(() => {
    const r = this.rows().slice(this.limit());
    return r.length ? { count: r.length, value: r.reduce((n, x) => n + x.value, 0) } : null;
  });
  private readonly max = computed(() => Math.max(1, ...this.rows().map((r) => r.value)));
  protected pct(v: number) {
    return v > 0 ? Math.max(2, (v / this.max()) * 100) : 0;
  }
}

/** Counts per day or week as thin columns from a zero baseline; hover shows the exact value, the table is one click away. */
@Component({
  selector: 'app-trend-columns',
  template: `
    <figure class="stack" style="gap: var(--s-2); margin: 0">
      <figcaption class="cap">{{ caption() }} <span class="muted">· per {{ bucket() }}</span></figcaption>
      @if (note()) {
        <p class="muted" role="status">{{ note() }}</p>
      } @else if (!points().length && !second()?.length) {
        <p class="muted" role="status">Nothing recorded in this range.</p>
      } @else if (paired()) {
        <!-- Two series on one scale, side by side and never added (OVERVIEW-SPEC §7.6); the legend sits above. -->
        <ul class="legend2">
          <li><span class="sw one"></span>{{ names()[0] }} <b>{{ total() }}</b></li>
          <li><span class="sw two"></span>{{ names()[1] }} <b>{{ total2() }}</b></li>
        </ul>
        <svg class="trend" [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img" [attr.aria-label]="caption() + ': ' + names()[0] + ' ' + total() + ' in all, ' + names()[1] + ' ' + total2() + ' in all, highest ' + top() + ' in one ' + bucket()">
          <line class="base" x1="0" [attr.y1]="height - 1" [attr.x2]="width" [attr.y2]="height - 1" />
          @for (p of pairs(); track p.start; let i = $index) {
            @if (p.a > 0) { <rect class="col" [attr.x]="i * step() + gap()" [attr.y]="height - 1 - h(p.a)" [attr.width]="half()" [attr.height]="h(p.a)" rx="1"><title>{{ label(p.start) }}: {{ names()[0] }} {{ p.a }}</title></rect> }
            @if (p.b > 0) { <rect class="col two" [attr.x]="i * step() + gap() + half()" [attr.y]="height - 1 - h(p.b)" [attr.width]="half()" [attr.height]="h(p.b)" rx="1"><title>{{ label(p.start) }}: {{ names()[1] }} {{ p.b }}</title></rect> }
          }
        </svg>
        <div class="axis muted"><span>{{ label(pairs()[0].start) }}</span><span>highest {{ top() }}</span><span>{{ label(pairs()[pairs().length - 1].start) }}</span></div>
        @if (table()) { <details><summary class="muted">Show as a table</summary>
          <table><caption class="sr-only">{{ names()[0] }} and {{ names()[1] }} per {{ bucket() }}</caption><thead><tr><th>{{ bucket() === 'month' ? 'Month' : bucket() === 'week' ? 'Week from' : 'Day' }}</th><th>{{ names()[0] }}</th><th>{{ names()[1] }}</th></tr></thead>
            <tbody>@for (p of pairs(); track p.start) { <tr><td>{{ label(p.start) }}</td><td>{{ p.a }}</td><td>{{ p.b }}</td></tr> }</tbody></table>
        </details> }
      } @else {
        <svg class="trend" [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img" [attr.aria-label]="caption() + ': ' + total() + ' in all, highest ' + top() + ' in one ' + bucket()">
          <line class="base" x1="0" [attr.y1]="height - 1" [attr.x2]="width" [attr.y2]="height - 1" />
          @for (p of points(); track p.start; let i = $index) {
            <rect class="hit" [attr.x]="i * step()" y="0" [attr.width]="step()" [attr.height]="height"><title>{{ label(p.start) }}: {{ p.count }}</title></rect>
            @if (p.count > 0) {
              <rect class="col" [attr.x]="i * step() + gap()" [attr.y]="height - 1 - h(p.count)" [attr.width]="Math.max(1, step() - gap() * 2)" [attr.height]="h(p.count)" rx="1"><title>{{ label(p.start) }}: {{ p.count }}</title></rect>
            }
          }
        </svg>
        <div class="axis muted"><span>{{ label(points()[0].start) }}</span><span>highest {{ top() }}</span><span>{{ label(points()[points().length - 1].start) }}</span></div>
        <details><summary class="muted">Show as a table</summary>
          <table><caption class="sr-only">Count per {{ bucket() }}</caption><thead><tr><th>{{ bucket() === 'month' ? 'Month' : bucket() === 'week' ? 'Week from' : 'Day' }}</th><th>Count</th></tr></thead>
            <tbody>@for (p of points(); track p.start) { <tr><td>{{ label(p.start) }}</td><td>{{ p.count }}</td></tr> }</tbody></table>
        </details>
      }
    </figure>
  `,
  styles: `
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .trend { width: 100%; height: 96px; display: block; }
    .trend .base { stroke: var(--line); stroke-width: 1; }
    .trend .col { fill: var(--brand); }
    .trend .hit { fill: transparent; }
    .trend .hit:hover + .col, .trend .col:hover { fill: var(--brand-700); }
    .axis { display: flex; justify-content: space-between; gap: var(--s-2); }
    details table { max-width: 320px; }
    details > summary { min-height: var(--ctl-sm); display: list-item; line-height: var(--ctl-sm); cursor: pointer; }
    .trend .col.two { fill: var(--gold-600); }
    .legend2 { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); font-size: var(--fs-sm); color: var(--text); }
    .legend2 li { display: flex; align-items: center; gap: var(--s-1); } .legend2 b { font-weight: 500; color: var(--ink); }
    .sw { width: 10px; height: 10px; border-radius: 3px; background: var(--brand); } .sw.two { background: var(--gold-600); }
  `,
})
export class TrendColumns {
  protected readonly Math = Math;
  readonly caption = input.required<string>();
  readonly bucket = input<'day' | 'week' | 'month'>('day');
  readonly points = input<{ start: string; count: number }[]>([]);
  readonly note = input('');
  /** A second series on the same buckets and scale (Dokyu vs Tulong, command vs older app); drawn beside, never added. */
  readonly second = input<{ start: string; count: number }[] | null>(null);
  /** The two series' names, for the legend and the table. */
  readonly names = input<string[]>(['', '']);
  /** False when the block already has a fuller table of the same days (Evacuee flows). */
  readonly table = input(true);
  protected readonly paired = computed(() => this.second() !== null);
  /** Both series by bucket, zero where one has no point. */
  protected readonly pairs = computed(() => {
    const m = new Map<string, { start: string; a: number; b: number }>();
    for (const p of this.points()) m.set(p.start, { start: p.start, a: p.count, b: 0 });
    for (const p of this.second() ?? []) m.set(p.start, { start: p.start, a: m.get(p.start)?.a ?? 0, b: p.count });
    return [...m.values()].sort((x, y) => x.start.localeCompare(y.start));
  });
  protected readonly width = 600;
  protected readonly height = 96;
  protected readonly step = computed(() => this.width / Math.max(1, this.paired() ? this.pairs().length : this.points().length));
  protected readonly gap = computed(() => Math.min(2, this.step() / 6));
  protected readonly half = computed(() => Math.max(1, (this.step() - this.gap() * 2) / 2));
  protected readonly top = computed(() => Math.max(0, ...this.points().map((p) => p.count), ...(this.second() ?? []).map((p) => p.count)));
  protected readonly total = computed(() => this.points().reduce((n, p) => n + p.count, 0));
  protected readonly total2 = computed(() => (this.second() ?? []).reduce((n, p) => n + p.count, 0));
  protected h(v: number) {
    return ((this.height - 4) * v) / Math.max(1, this.top());
  }
  protected label(d: string) {
    return this.bucket() === 'month' ? monthShort(d) : manilaDate(d);
  }
}

/** One slice of a donut: its share in whole percent (largest-remainder rounding, so the shares add up to 100). */
export interface DonutSlice {
  key: string;
  label: string;
  value: number;
  pct: number;
  tone: string;
  members?: { label: string; value: number }[];
}

/**
 * The slices of a donut from counts, in the caller's fixed order, so each category keeps its colour whatever its rank
 * ("colour follows the entity"). Zero rows are dropped. At most three coloured slices plus "Other": the three token
 * colours that pass the colour checks together, and a grey (Kim's rule allows five; the token palette only three).
 * With five or more parts the three biggest keep their names and the rest fold into "Other", which lists what it holds.
 * Returns null when a donut would mislead: fewer than three parts (a number or a meter says it better) or an empty whole.
 */
export function donutSlices(rows: { key: string; label: string; value: number; tone?: string }[]): DonutSlice[] | null {
  const tones = ['var(--brand)', 'var(--gold-600)', 'var(--processing)', 'var(--slate)'];
  const parts = rows.map((r, i) => ({ ...r, at: i })).filter((r) => r.value > 0);
  const total = parts.reduce((n, r) => n + r.value, 0);
  if (parts.length < 3 || total <= 0) return null;
  let named = parts,
    tail: typeof parts = [];
  if (parts.length > 4) {
    const top = new Set(
      [...parts]
        .sort((x, y) => y.value - x.value || x.at - y.at)
        .slice(0, 3)
        .map((r) => r.key),
    );
    named = parts.filter((r) => top.has(r.key));
    tail = parts.filter((r) => !top.has(r.key));
  }
  // Each named part keeps the colour of its place in the caller's order; a part past the third takes a free colour.
  const used = new Set<number>();
  const slices: Omit<DonutSlice, 'pct'>[] = named.map((r) => {
    let t = r.at < 3 && !used.has(r.at) ? r.at : [0, 1, 2, 3].find((i) => !used.has(i))!;
    if (tail.length && t === 3) t = [0, 1, 2].find((i) => !used.has(i)) ?? 3;
    used.add(t);
    return { key: r.key, label: r.label, value: r.value, tone: r.tone ?? tones[t] };
  });
  if (tail.length)
    slices.push({
      key: '_other',
      label: 'Other',
      value: tail.reduce((n, r) => n + r.value, 0),
      tone: tones[3],
      members: tail.map((r) => ({ label: r.label, value: r.value })),
    });
  // Largest remainder: floor every share, then give the leftover points to the biggest remainders.
  const raw = slices.map((x) => (x.value * 100) / total);
  const pct = raw.map(Math.floor);
  let left = 100 - pct.reduce((n, p) => n + p, 0);
  raw
    .map((r, i) => [r - Math.floor(r), i] as const)
    .sort((x, y) => y[0] - x[0] || x[1] - y[1])
    .forEach(([, i]) => {
      if (left > 0) {
        pct[i]++;
        left--;
      }
    });
  return slices.map((x, i) => ({ ...x, pct: pct[i] }));
}

/**
 * Sakuna v2 §3: a donut for one real whole split into a few parts (Kim's request). Every slice is named with its
 * count and share in the legend beside it, the total and unit sit in the middle, and the table view lists everything,
 * including what "Other" holds. The parent passes `note` instead of rows when any part is denied or unavailable: then
 * no donut is drawn, because a missing slice would be hidden.
 */
@Component({
  selector: 'app-donut',
  template: `
    <figure class="stack" style="gap: var(--s-2); margin: 0">
      <figcaption class="cap">{{ caption() }}</figcaption>
      @if (note()) {
        <p class="muted" role="status">{{ note() }}</p>
      } @else if (slices(); as s) {
        <div class="donut">
          <svg viewBox="0 0 120 120" role="img" [attr.aria-label]="caption() + ': ' + total() + ' ' + unit() + '. ' + summary()">
            @for (a of arcs(); track a.key) {
              <circle cx="60" cy="60" r="46" fill="none" [attr.stroke]="a.tone" stroke-width="18" [attr.stroke-dasharray]="a.dash" [attr.stroke-dashoffset]="a.offset" transform="rotate(-90 60 60)"><title>{{ a.label }}: {{ a.value }} ({{ a.pct }}%)</title></circle>
            }
            <text x="60" y="58" text-anchor="middle" class="tot">{{ total() }}</text>
            <text x="60" y="74" text-anchor="middle" class="unit">{{ unit() }}</text>
          </svg>
          <ul class="legend">
            @for (x of s; track x.key) {
              <li><span class="sw" [style.background]="x.tone"></span><span class="lab">{{ x.label }}</span><b>{{ x.value }}</b><span class="muted">{{ x.pct }}%</span></li>
            }
          </ul>
        </div>
        <details><summary class="muted">Show as a table</summary>
          <table><caption class="sr-only">Each part, its count and share</caption><thead><tr><th>Part</th><th>Count</th><th>Share</th></tr></thead>
            <tbody>
              @for (x of s; track x.key) {
                <tr><td>{{ x.label }}</td><td>{{ x.value }}</td><td>{{ x.pct }}%</td></tr>
                @for (m of x.members ?? []; track m.label) { <tr class="member"><td>· {{ m.label }}</td><td>{{ m.value }}</td><td></td></tr> }
              }
              <tr><td><b>Total</b></td><td><b>{{ total() }}</b></td><td>100%</td></tr>
            </tbody></table>
        </details>
      } @else {
        <p class="muted" role="status">{{ fallback() }}</p>
      }
    </figure>
  `,
  styles: `
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .donut { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); }
    .donut svg { width: 120px; height: 120px; flex: none; }
    .tot { font-size: var(--fs-xl); font-weight: 600; fill: var(--ink); }
    .unit { font-size: var(--fs-xs); fill: var(--muted); }
    .legend { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); flex: 1 1 160px; min-width: 0; }
    .legend li { display: grid; grid-template-columns: max-content 1fr max-content max-content; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .legend b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; }
    .sw { width: 10px; height: 10px; border-radius: 3px; }
    .lab { color: var(--text); overflow-wrap: anywhere; }
    tr.member td { color: var(--muted); }
    details table { max-width: 360px; }
  `,
})
export class Donut {
  readonly caption = input.required<string>();
  /** The unit of the whole, shown under the total: "reports", "centres". */
  readonly unit = input('');
  readonly rows = input<{ key: string; label: string; value: number }[]>([]);
  readonly note = input('');
  /** Said when there are too few parts for a donut. */
  readonly fallback = input('Too few parts to draw; see the figures above.');
  protected readonly slices = computed(() => donutSlices(this.rows()));
  protected readonly total = computed(() => (this.slices() ?? []).reduce((n, s) => n + s.value, 0));
  protected readonly summary = computed(() => (this.slices() ?? []).map((s) => s.label + ' ' + s.value + ' (' + s.pct + '%)').join(', '));
  /** Each slice as a dash on one circle, with a 2-unit gap of surface between slices. */
  protected readonly arcs = computed(() => {
    const c = 2 * Math.PI * 46,
      total = this.total() || 1,
      gap = 2;
    let at = 0;
    return (this.slices() ?? []).map((s) => {
      const len = (s.value / total) * c;
      const arc = { ...s, dash: Math.max(0.5, len - gap) + ' ' + (c - Math.max(0.5, len - gap)), offset: -at };
      at += len;
      return arc;
    });
  });
}

/**
 * The figure cards' sparkline (BALITA-SPEC §0, §1.1): one inline SVG polyline over the daily values, with an area fill
 * and an end dot in the change colour. Decorative (`aria-hidden`): the card's change words carry the meaning.
 */
@Component({
  selector: 'app-sparkline',
  host: { 'aria-hidden': 'true' },
  template: `
    @if (pts(); as p) {
      <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" [attr.width]="w" [attr.height]="h" focusable="false" [class]="tone()">
        <path class="area" [attr.d]="p.area" /><polyline class="line" [attr.points]="p.line" /><circle class="end" [attr.cx]="p.x" [attr.cy]="p.y" r="2.6" />
      </svg>
    }
  `,
  styles: `
    :host { display: inline-flex; flex: none; } svg { display: block; overflow: visible; }
    .line { fill: none; stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
    .good .line { stroke: var(--green); } .good .end { fill: var(--green); } .good .area { fill: var(--green-50); }
    .bad .line { stroke: var(--rose); } .bad .end { fill: var(--rose); } .bad .area { fill: var(--rose-50); }
    .none .line { stroke: var(--muted); } .none .end { fill: var(--muted); } .none .area { fill: var(--slate-50); }
  `,
})
export class Sparkline {
  readonly values = input<number[]>([]);
  readonly tone = input<'good' | 'bad' | 'none'>('none');
  protected readonly w = 84;
  protected readonly h = 26;
  protected readonly pts = computed(() => {
    const v = this.values();
    if (v.length < 2) return null;
    const top = Math.max(...v),
      low = Math.min(...v),
      span = top - low;
    const pad = 3,
      ih = this.h - pad * 2;
    const xy = v.map((n, i) => [(i * this.w) / (v.length - 1), span ? pad + ih - ((n - low) / span) * ih : pad + ih / 2] as const);
    const line = xy.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
    const [ex, ey] = xy[xy.length - 1];
    return { line, area: 'M0,' + this.h + ' L' + line.replace(/ /g, ' L') + ' L' + this.w + ',' + this.h + ' Z', x: ex, y: ey };
  });
}
