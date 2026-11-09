import { Component, computed, input } from '@angular/core';
import { manilaDate } from '../../core/residents-api';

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
            <li [title]="r.label + ': ' + r.value">
              <span class="lab">{{ r.label }}</span>
              <span class="track"><span [style.width.%]="pct(r.value)"></span></span>
              <b class="val">{{ r.value }}</b>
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
  readonly rows = input<{ key: string; label: string; value: number }[]>([]);
  /** Rows drawn; the rest are summed in one line (never a silent cut). */
  readonly limit = input(8);
  readonly empty = input('Nothing recorded in this range.');
  /** When set, the block is not readable (denied or unavailable) and this says why instead of any bar. */
  readonly note = input('');
  protected readonly shown = computed(() => this.rows().slice(0, this.limit()));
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
      } @else if (!points().length) {
        <p class="muted" role="status">Nothing recorded in this range.</p>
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
          <table><thead><tr><th>{{ bucket() === 'week' ? 'Week from' : 'Day' }}</th><th>Count</th></tr></thead>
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
  `,
})
export class TrendColumns {
  protected readonly Math = Math;
  readonly caption = input.required<string>();
  readonly bucket = input<'day' | 'week'>('day');
  readonly points = input<{ start: string; count: number }[]>([]);
  readonly note = input('');
  protected readonly width = 600;
  protected readonly height = 96;
  protected readonly step = computed(() => this.width / Math.max(1, this.points().length));
  protected readonly gap = computed(() => Math.min(2, this.step() / 6));
  protected readonly top = computed(() => Math.max(0, ...this.points().map((p) => p.count)));
  protected readonly total = computed(() => this.points().reduce((n, p) => n + p.count, 0));
  protected h(v: number) {
    return ((this.height - 4) * v) / Math.max(1, this.top());
  }
  protected label(d: string) {
    return manilaDate(d);
  }
}
