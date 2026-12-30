import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { KpiChart } from '../kpi-card';
import { MiniColumns, ProgressBar, RingGauge, Segment, SegmentBar, Sparkline } from './charts';

/** A section card's mini chart (GRAPH-FIDELITY §3–§7, the "Open a section" rows of the boards). */
export type Mini =
  | {
      kind: 'columns';
      values: (number | null)[];
      highlight?: 'peak' | 'last' | 'none' | number[];
      tone?: string;
      highlightTone?: string;
      max?: number | null;
    }
  | { kind: 'progress'; share: number | null; tone: string }
  | { kind: 'segments'; parts: Segment[] }
  | { kind: 'ring'; share: number | null; tone?: string }
  | { kind: 'spark'; points: (number | null)[]; tone: string };

/**
 * The key-figure look of a section card (Residents board, owner 24 Nov 2026): the chart along the bottom of the card,
 * edge to edge, as on the Option B key-figure cards. A line (with the latest point), up to three waiting bars, or one
 * share bar. Each is drawn only from figures the overview already has.
 */
export type CardChart =
  | { kind: 'line'; points: (number | null)[] }
  | { kind: 'bars'; bars: { label: string; value: number; tone: string }[] }
  | { kind: 'share'; label: string; share: number };

export interface SectionCard {
  key: string;
  title: string;
  icon: string;
  path: string;
  query?: Record<string, string> | null;
  /** The figure; empty while its series is not served yet (GF-31) or the block can't be read. */
  value?: string;
  sub?: string;
  /** Said in the value's place when there is no figure: "Not in your access", "Not counted here yet". */
  say?: string;
  mini?: Mini | null;
  chips?: string[];
  /** Key-figure look only: the card's tone (top line, icon tile, chart), a word after the figure, its chip, the chart and the link words. */
  tone?: string;
  unit?: string;
  delta?: { text: string; tone: 'green' | 'gold' | 'rose' | 'slate' } | null;
  chart?: CardChart | null;
  open?: string;
}

/**
 * GF-03: the boards' section cards: a 30 px icon tile, the title and a "›" disc; the figure (22 px) and its sub-line
 * with a 110 × 40 mini chart at the right; the "Open …" link over a rule. The mini is decorative (the figure and the
 * sub-line say it), as on the boards. A mini whose series the server doesn't send yet is simply absent (never drawn).
 */
@Component({
  selector: 'app-section-cards',
  imports: [RouterLink, Icon, KpiChart, MiniColumns, ProgressBar, SegmentBar, RingGauge, Sparkline],
  template: `
    <section class="sc" aria-labelledby="ov-links-h">
      <h2 id="ov-links-h" [class.sr-only]="!heading()">Open a section</h2>
      @if (look() === 'kpi') {
        <div class="kcards" [style.--per]="per()">
          @for (c of cards(); track c.key) {
            <a class="card-s kc" [routerLink]="c.path" [queryParams]="c.query ?? null" [style.--kpi-tone]="c.tone ?? 'var(--brand)'">
              <span class="kt">
                <span class="hd"><span class="kico" aria-hidden="true"><app-icon [name]="c.icon" [size]="14" /></span><b class="t">{{ c.title }}</b><span class="go" aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></span>
                <span class="num">
                  @if (c.value) { <b class="val">{{ c.value }}</b>@if (c.unit) { <span class="unit">{{ c.unit }}</span> } } @else if (c.say) { <span class="say">{{ c.say }}</span> }
                  @if (c.value && c.delta; as d) { <span [class]="'chg ' + d.tone">{{ d.text }}</span> }
                </span>
                @if (c.sub) { <span class="note">{{ c.sub }}</span> }
              </span>
              @if (c.chart; as g) {
                @switch (g.kind) {
                  @case ('line') { <span class="kline" aria-hidden="true"><app-kpi-chart [points]="g.points" /></span> }
                  @case ('bars') {
                    <span class="kbars">@for (b of g.bars; track b.label) {
                      <span class="kbar"><span class="plot" aria-hidden="true"><span class="col" [style.height.%]="barHeight(g.bars, b.value)" [style.background]="b.value ? b.tone : 'var(--line)'"></span></span><span class="bl">{{ b.label }}<i> · </i><b>{{ b.value }}</b></span></span>
                    }</span>
                  }
                  @case ('share') {
                    <span class="kshare"><span class="sl"><span>{{ g.label }}</span><b>{{ pct(g.share) }}%</b></span><span class="trk" aria-hidden="true"><span class="fill" [style.width.%]="pct(g.share)"></span></span></span>
                  }
                }
              }
              <span class="kopen">{{ c.open ?? 'Open ' + c.title }}</span>
            </a>
          }
        </div>
      } @else {
      <div class="cards" [style.--per]="per()">
        @for (c of cards(); track c.key) {
          <a class="card-s" [routerLink]="c.path" [queryParams]="c.query ?? null">
            <span class="hd"><span class="ico" aria-hidden="true"><app-icon [name]="c.icon" [size]="15" /></span><b class="t">{{ c.title }}</b>@for (x of c.chips ?? []; track x) { <span class="pill plain tone-slate">{{ x }}</span> }<span class="go" aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></span>
            <span class="body">
              <span class="fig">@if (c.value) { <b class="v">{{ c.value }}</b> } @else if (c.say) { <span class="say">{{ c.say }}</span> }@if (c.sub) { <span class="sub">{{ c.sub }}</span> }</span>
              @if (drawn(c.mini); as m) {
                <span class="mini">
                  @switch (m.kind) {
                    @case ('columns') { <app-mini-columns [values]="m.values" [highlight]="m.highlight ?? 'peak'" [tone]="m.tone ?? 'var(--brand-300)'" [highlightTone]="m.highlightTone ?? 'var(--brand-700)'" [max]="m.max ?? null" /> }
                    @case ('progress') { <app-progress-bar [share]="m.share" [tone]="m.tone" width="100%" /> }
                    @case ('segments') { <app-segment-bar [segments]="m.parts" [decorative]="true" width="100%" /> }
                    @case ('ring') { <app-ring-gauge [share]="m.share" [tone]="m.tone ?? 'var(--brand)'" /> }
                    @case ('spark') { <app-sparkline [points]="m.points" [tone]="m.tone" /> }
                  }
                </span>
              }
            </span>
            <span class="open">Open {{ c.title }}</span>
          </a>
        }
      </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .sc { display: flex; flex-direction: column; gap: var(--s-2); }
    .sc h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
    .cards { display: flex; flex-wrap: wrap; gap: var(--s-3); }
    /* Owner, 23 Nov 2026: the section cards are white like the key-figure cards (styles.css): a brand line along the
       top edge, the lifted shadow, the icon on a solid brand tile, dark words and a brand-green "Open …" link. */
    .card-s { container: card / inline-size; flex: 1 1 max(12.75rem, calc((100% - (var(--per) - 1) * var(--s-3)) / var(--per) - 1px)); min-width: 0; display: flex; flex-direction: column; gap: calc(var(--s-2) + var(--s-0)); padding: calc(var(--s-3) + var(--s-0)) var(--s-4); border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); color: var(--ink); text-decoration: none; box-shadow: inset 0 3px 0 var(--brand), var(--shadow); transition: transform .18s ease, border-color .18s ease; }
    @media (hover: hover) { .card-s:hover { transform: translateY(-2px); border-color: var(--brand-200); } }
    .hd { display: flex; align-items: center; gap: var(--s-2); }
    .ico { flex: none; width: 30px; height: 30px; border-radius: var(--r-sm); background: var(--brand); color: var(--white); display: flex; align-items: center; justify-content: center; }
    .t { flex: 1; font-size: var(--fs-md); font-weight: 600; min-width: 0; color: var(--ink); }
    .go { flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--brand-50); color: var(--brand-700); display: flex; align-items: center; justify-content: center; }
    .body { display: flex; align-items: flex-end; justify-content: space-between; gap: calc(var(--s-2) + var(--s-0)); }
    .fig { display: flex; flex-direction: column; min-width: 0; }
    .v { white-space: nowrap; font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.5px; line-height: 1.1; font-variant-numeric: tabular-nums; color: var(--ink); }
    .say { font-size: var(--fs-sm); color: var(--text); } .sub { font-size: var(--fs-xs); color: var(--muted); line-height: 1.4; }
    .mini { flex: none; display: flex; align-items: flex-end; } .mini > app-progress-bar, .mini > app-segment-bar { flex: none; width: 110px; }
    /* 30 Dec 2026: in a narrow card the words have the whole width, a bar stands under them and a small chart beside the figure; beside the words it left them a thin column. */
    @container card (max-width: 17rem) {
      .body { flex-wrap: wrap; gap: var(--s-1) var(--s-2); } .fig { display: contents; } .sub { order: 2; flex: 1 1 100%; } .mini { order: 1; }
      .mini:has(> app-progress-bar), .mini:has(> app-segment-bar) { order: 3; flex: 1 1 100%; } .mini > app-progress-bar, .mini > app-segment-bar { flex: 1 1 100%; width: 100%; }
      /* The small columns as tall as the figure, so that it stands level with the figures of the cards beside it. */
      .mini { --mini-h: var(--s-6); } .card-s .open { font-size: var(--fs-xs); }
    }
    /* Where some titles take two lines, each has room for two, so the figures of a row stand level. */
    @container card (max-width: 14rem) { .cards .t { min-height: 2lh; align-content: center; } }
    .open { margin-top: auto; padding-top: var(--s-2); border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); }
    /* The key-figure look (Residents board, owner 24 Nov 2026): Option B's card, its text compressed at the top and the
       chart edge to edge along the bottom; the "Open …" words sit over the chart's bottom right corner. */
    .kcards { display: flex; flex-wrap: wrap; gap: var(--s-3); } .kcards > * { flex: 1 1 max(min(100%, 14rem), calc((100% - (var(--per) - 1) * var(--s-3)) / var(--per) - 1px)); min-width: 0; }
    .kc { position: relative; height: 214px; padding: 0; gap: 0; overflow: hidden; box-shadow: inset 0 3px 0 var(--kpi-tone), var(--shadow); }
    .kt { display: flex; flex-direction: column; gap: var(--s-1); padding: calc(var(--s-3) + var(--s-0)) var(--s-4) 0; min-width: 0; }
    .kico { flex: none; width: var(--s-6); height: var(--s-6); border-radius: var(--r-sm); background: var(--kpi-tone); color: var(--white); display: flex; align-items: center; justify-content: center; }
    .kc .t { font-size: var(--fs-md); }
    .kc .go { width: calc(var(--s-6) + var(--s-0)); height: calc(var(--s-6) + var(--s-0)); }
    /* A change that doesn't fit beside its figure goes under it, never cut off. */
    .num { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); margin-top: var(--s-1); min-width: 0; }
    .val { flex: none; font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -0.02em; line-height: 1.05; font-variant-numeric: tabular-nums; color: var(--ink); }
    .unit { font-size: var(--fs-xs); color: var(--muted); }
    .chg { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-2xs); font-weight: 500; }
    .chg.green { background: var(--green-50); color: var(--green); } .chg.gold { background: var(--gold-50); color: var(--gold-800); }
    .chg.rose { background: var(--rose-50); color: var(--rose); } .chg.slate { background: var(--slate-50); color: var(--slate); }
    .note { font-size: var(--fs-xs); line-height: 1.4; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .kline { position: relative; display: block; flex: 1 1 0; min-height: 0; margin-top: var(--s-2); }
    .kline app-kpi-chart { position: absolute; inset: 0; }
    .kbars { flex: 1 1 0; min-height: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: calc(var(--s-2) + var(--s-0)); align-items: end; padding: var(--s-2) var(--s-4) calc(var(--s-6) + var(--s-1)); }
    .kbar { display: flex; flex-direction: column; justify-content: flex-end; gap: var(--s-1); height: 100%; min-width: 0; }
    /* Each bar stands in a pale column, so with no one waiting the chart reads as empty, not as a gap in the tile (30 Dec 2026). */
    .kbar .plot { flex: 1 1 auto; min-height: 0; position: relative; border-radius: calc(var(--r-sm) - var(--s-0)) calc(var(--r-sm) - var(--s-0)) var(--s-0) var(--s-0); background: var(--slate-50); overflow: hidden; }
    .kbar .col { position: absolute; inset: auto 0 0; min-height: var(--s-1); border-radius: inherit; }
    .kbar .bl { font-size: var(--fs-2xs); color: var(--muted); text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .bl i { font-style: normal; } .bl b { font-weight: 500; color: var(--ink); }
    /* 30 Dec 2026: in a narrow tile the number stands under its words; at their end it was the part that was cut off. */
    @container card (max-width: 20rem) { .kbars { gap: var(--s-1); padding-inline: var(--s-3); } .bl i { display: none; } .bl b { display: block; } }
    .kshare { flex: 1 1 0; display: flex; flex-direction: column; justify-content: flex-end; gap: calc(var(--s-1) + var(--s-0)); padding: 0 var(--s-4) calc(var(--s-7) + var(--s-1)); }
    .kshare .sl { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-2xs); color: var(--muted); } .kshare b { font-weight: 600; color: var(--ink); }
    .kshare .trk { display: block; height: 14px; border-radius: var(--r-pill); background: var(--brand-50); overflow: hidden; }
    .kshare .fill { display: block; height: 100%; border-radius: var(--r-pill); background: var(--kpi-tone); }
    .kopen { position: absolute; right: var(--s-4); bottom: calc(var(--s-2) + var(--s-0)); padding: var(--s-0) calc(var(--s-1) + var(--s-0)); border-radius: calc(var(--r-sm) - var(--s-0)); background: var(--white); font-size: var(--fs-xs); font-weight: 500; color: var(--brand-700); }
    @media (prefers-reduced-motion: reduce) { .card-s { transition: none; } }
  `,
})
export class SectionCards {
  readonly cards = input<SectionCard[]>([]);
  /** Ella (27 Dec 2026): how many stand in a row, so that the last row never holds one card alone (nine are three rows of three). */
  protected readonly per = computed(() => {
    const n = this.cards().length;
    return n <= 4 ? Math.max(1, n) : n === 5 || n === 6 || n === 9 ? 3 : 4;
  });
  /** 30 Dec 2026: a small chart with nothing in it (no day has a count, a share of 0) isn't drawn; it looked like a stray line beside the words. */
  protected drawn(m: Mini | null | undefined): Mini | null {
    if (!m || (m.kind === 'progress' && !((m.share ?? 0) > 0))) return null;
    const v = m.kind === 'columns' ? m.values : m.kind === 'spark' ? m.points : m.kind === 'segments' ? m.parts.map((p) => p.value) : null;
    return v && !v.some((x) => (x ?? 0) > 0) ? null : m;
  }
  /** `kpi`: the key-figure look with the chart along the bottom (Residents); `mini`: the figure beside a small chart. */
  readonly look = input<'mini' | 'kpi'>('mini');
  /** The visible "Open a section" heading; off when a disclosure's summary already says it (the h2 stays for screen readers). */
  readonly heading = input(true);
  /** A waiting bar's height, as a share of the tallest (a bar of 0 keeps a sliver, in the pale line colour). */
  protected barHeight(bars: { value: number }[], v: number): number {
    const max = Math.max(1, ...bars.map((b) => b.value));
    return Math.round((v / max) * 100);
  }
  protected pct(share: number): number {
    return Math.round(Math.max(0, Math.min(1, share)) * 100);
  }
}
