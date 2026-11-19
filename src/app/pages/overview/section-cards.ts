import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { MiniColumns, ProgressBar, RingGauge, Segment, SegmentBar, Sparkline } from './charts';

/** A section card's mini chart (GRAPH-FIDELITY §3–§7, the "Open a section" rows of the boards). */
export type Mini =
  | { kind: 'columns'; values: (number | null)[]; highlight?: 'peak' | 'last' | 'none' | number[]; tone?: string; highlightTone?: string; max?: number | null }
  | { kind: 'progress'; share: number | null; tone: string }
  | { kind: 'segments'; parts: Segment[] }
  | { kind: 'ring'; share: number | null; tone?: string }
  | { kind: 'spark'; points: (number | null)[]; tone: string };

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
}

/**
 * GF-03: the boards' section cards: a 30 px icon tile, the title and a "›" disc; the figure (22 px) and its sub-line
 * with a 110 × 40 mini chart at the right; the "Open …" link over a rule. The mini is decorative (the figure and the
 * sub-line say it), as on the boards. A mini whose series the server doesn't send yet is simply absent (never drawn).
 */
@Component({
  selector: 'app-section-cards',
  imports: [RouterLink, Icon, MiniColumns, ProgressBar, SegmentBar, RingGauge, Sparkline],
  template: `
    <section class="sc" aria-labelledby="ov-links-h">
      <h2 id="ov-links-h">Open a section</h2>
      <div class="cards">
        @for (c of cards(); track c.key) {
          <a class="card-s" [routerLink]="c.path" [queryParams]="c.query ?? null">
            <span class="hd"><span class="ico" aria-hidden="true"><app-icon [name]="c.icon" [size]="15" /></span><b class="t">{{ c.title }}</b>@for (x of c.chips ?? []; track x) { <span class="pill plain tone-slate">{{ x }}</span> }<span class="go" aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></span>
            <span class="body">
              <span class="fig">@if (c.value) { <b class="v">{{ c.value }}</b> } @else if (c.say) { <span class="say">{{ c.say }}</span> }@if (c.sub) { <span class="sub">{{ c.sub }}</span> }</span>
              @if (c.mini; as m) {
                <span class="mini">
                  @switch (m.kind) {
                    @case ('columns') { <app-mini-columns [values]="m.values" [highlight]="m.highlight ?? 'peak'" [tone]="m.tone ?? 'var(--brand-300)'" [highlightTone]="m.highlightTone ?? 'var(--brand-700)'" [max]="m.max ?? null" /> }
                    @case ('progress') { <app-progress-bar [share]="m.share" [tone]="m.tone" /> }
                    @case ('segments') { <app-segment-bar [segments]="m.parts" [decorative]="true" width="110px" /> }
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
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .sc { display: flex; flex-direction: column; gap: var(--s-2); }
    .sc h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
    .cards { display: flex; flex-wrap: wrap; gap: var(--s-3); }
    /* Owner, 19 Nov 2026: the section cards stand out as the page header does: solid brand green, white words, the mini
       chart on a light panel so its colours read as before. */
    .card-s { position: relative; overflow: hidden; flex: 1 1 14rem; min-width: 0; display: flex; flex-direction: column; gap: calc(var(--s-2) + var(--s-0)); padding: calc(var(--s-3) + var(--s-0)) var(--s-4); border-radius: var(--r-lg); border: 0; background: var(--banner); color: var(--white); text-decoration: none; box-shadow: var(--shadow-brand); transition: transform .18s ease, box-shadow .18s ease; }
    .card-s::after { content: ''; position: absolute; right: calc(var(--s-8) * -1); top: calc(var(--s-8) * -1); width: calc(var(--s-8) * 3); height: calc(var(--s-8) * 3); border-radius: 50%; background: var(--on-brand-chip); pointer-events: none; }
    .card-s > * { position: relative; }
    @media (hover: hover) { .card-s:hover { transform: translateY(-2px); box-shadow: var(--shadow-feature); } }
    .card-s:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
    .hd { display: flex; align-items: center; gap: var(--s-2); }
    .ico { flex: none; width: 30px; height: 30px; border-radius: var(--r-sm); background: var(--on-brand-chip); color: var(--white); display: flex; align-items: center; justify-content: center; }
    .t { flex: 1; font-size: var(--fs-md); font-weight: 600; min-width: 0; color: var(--white); }
    .go { flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--white); color: var(--brand-700); display: flex; align-items: center; justify-content: center; }
    .body { display: flex; align-items: flex-end; justify-content: space-between; gap: calc(var(--s-2) + var(--s-0)); }
    .fig { display: flex; flex-direction: column; min-width: 0; }
    .v { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.5px; line-height: 1.1; font-variant-numeric: tabular-nums; color: var(--white); }
    .say { font-size: var(--fs-sm); color: var(--white); } .sub { font-size: var(--fs-xs); color: var(--brand-100); line-height: 1.4; }
    .mini { flex: none; display: flex; align-items: flex-end; padding: var(--s-2); border-radius: var(--r-md); background: var(--white); box-shadow: var(--shadow-sm); }
    .open { margin-top: auto; padding-top: var(--s-2); border-top: 1px solid var(--on-brand-line); font-size: var(--fs-sm); font-weight: 500; color: var(--gold-300); }
    @media (prefers-reduced-motion: reduce) { .card-s { transition: none; } }
  `,
})
export class SectionCards {
  readonly cards = input<SectionCard[]>([]);
}
