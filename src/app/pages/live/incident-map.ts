import { Component, ElementRef, computed, effect, inject, input, model, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { fitPoints, mapPoint, nearMilagros, relativePoint, viewportTiles } from '../../core/centre-map';
import { load, save } from '../../core/persist';
import { ServerClock } from '../../core/server-clock';
import { waited } from '../board/board-kit';
import { TONE_FILL, Tone, phaseLabel, phaseTone } from '../../core/status';

/** One incident on the map: where it is (or null), its phase and where "Open the report" goes (null: not openable). */
export interface MapPin {
  id: string;
  ref: string;
  /** The incident type in words ("Flooding"). */
  type: string;
  barangay: string;
  /** A command phase (`received` … `closed`) or an older-app status (`New`, `Acknowledged`, `Closed`). */
  phase: string;
  lat: number | null;
  lng: number | null;
  updated_at?: string | null;
  sos?: boolean;
  link?: string[] | null;
  query?: Record<string, string> | null;
}

/**
 * The phases in pipeline order, for the legend (an older-app status beside the phase it reads as). Each pin is in its
 * phase's one colour (`phaseTone`, core/status.ts, the same family as the app); the legend names the phases each colour
 * stands for, and each pin's label and card say its phase in words, so no meaning rests on the colour.
 */
const PIPELINE = [
  'received',
  'New',
  'validated',
  'Acknowledged',
  'dispatched',
  'responding',
  'closure_review',
  'closed',
  'Closed',
  'legacy_closed',
];
const OPEN_PHASES = ['received', 'validated', 'dispatched', 'responding', 'closure_review'];
const CLOSED = new Set(['closed', 'legacy_closed', 'Closed']);
/** "Received, dispatched, responding or closure review". */
const wordList = (words: string[]) =>
  words
    .map((w, i) => (i ? w.charAt(0).toLowerCase() + w.slice(1) : w))
    .join(', ')
    .replace(/, ([^,]*)$/, ' or $1');
/** Closed (or closed before this system): left off the map unless "Show closed" asks for it. */
export const isClosed = (p: string | null | undefined) => CLOSED.has(p ?? '');

const W = 768;
/** The drawing's height for its 768 units of width. A `tall` map is redrawn to the room its card has once it is measured. */
const SHAPE = { wide: 320, tall: 600 } as const;
const PAD = 28;

/**
 * The incident map (owner-approved boards 1, 3 and 6, 30 Nov 2026), shared by the Sakuna overview, Incident reports and a
 * disaster's Response tab. It reuses the centre map's projection and tile source (`core/centre-map.ts`, OpenStreetMap,
 * already allowed by the CSP): the pins are framed on a plain offline base, and the street map is loaded only when the
 * person asks for it (it sends the viewed tile area to OpenStreetMap), remembered per person. Pins are labelled
 * buttons in reading order, with a legend and a text list of the same incidents.
 */
@Component({
  selector: 'app-incident-map',
  imports: [RouterLink],
  host: { '[class.tall]': "shape() === 'tall'" },
  template: `
    <div class="im">
      <div class="top">
        <ul class="legend" aria-label="Map colors">
          @for (g of legend(); track g.key) { <li><i [style.background]="g.tone" aria-hidden="true"></i>{{ g.label }}</li> }
        </ul>
        <ng-content select="[mapTools]" />
      </div>
      <div #frame class="map" role="group" [attr.aria-label]="name()" [style.aspect-ratio]="ratio()" (keydown.escape)="selected.set('')">
        <svg [attr.viewBox]="'0 0 ' + w + ' ' + h()" preserveAspectRatio="none" aria-hidden="true">
          <rect class="bg" [attr.width]="w" [attr.height]="h()" />
          @for (x of gridX(); track x) { <path class="grid" [attr.d]="'M' + x + ' 0V' + h()" /> }
          @for (y of gridY(); track y) { <path class="grid" [attr.d]="'M0 ' + y + 'H' + w" /> }
          @for (t of tiles(); track t.key) {
            <image [attr.href]="t.url" [attr.x]="t.x" [attr.y]="t.y" width="256" height="256" referrerpolicy="strict-origin-when-cross-origin" />
          }
        </svg>
        @for (p of placed(); track p.pin.id) {
          <button type="button" class="pin" [class.on]="p.pin.id === selected()" [style.left.%]="p.x" [style.top.%]="p.y" [style.--pin]="p.tone"
            [attr.aria-pressed]="p.pin.id === selected()" [attr.aria-label]="pinLabel(p.pin)" [title]="pinLabel(p.pin)" (click)="toggle(p.pin.id)"><span aria-hidden="true"></span></button>
        }
        @if (!placed().length) { <p class="none" role="status">{{ emptyText() }}</p> }
        @if (card() && picked(); as p) {
          <div class="card" role="region" aria-label="Selected incident">
            <b>{{ p.ref }} · {{ p.type }}</b>
            <span>{{ p.barangay ? 'Brgy. ' + p.barangay : 'Barangay not recorded' }} · {{ phase(p.phase) }}@if (p.updated_at) { · {{ ago(p.updated_at) }} ago }</span>
            @if (p.link) { <a [routerLink]="p.link" [queryParams]="p.query ?? null">Open the report</a> }
            <button type="button" class="x" aria-label="Close the selected incident" (click)="selected.set('')">×</button>
          </div>
        }
        @if (street()) { <span class="attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></span> }
      </div>
      <div class="foot">
        <ng-content />
        <span class="tools">
          <button type="button" class="linkish" [attr.aria-expanded]="listOpen()" (click)="listOpen.set(!listOpen())">{{ listOpen() ? 'Hide the list' : 'Show as a list' }}</button>
          @if (streetMap() && placed().length) {
            <button type="button" class="linkish" [attr.aria-pressed]="street()" (click)="setStreet(!street())">{{ street() ? 'Plain map' : 'Street map' }}</button>
          }
        </span>
      </div>
      <!-- Edge check J5 (25 Dec 2026): the map stays on Milagros; a report from elsewhere is counted here and opens on it. -->
      @if (outside().length; as n) {
        <p class="far" role="status">{{ n === 1 ? '1 report is' : n + ' reports are' }} outside Milagros{{ showAll() ? '.' : ', so not on this map.' }}
          @if (near().length) { <button type="button" class="linkish" [attr.aria-pressed]="showAll()" (click)="showOutside(!showAll())">{{ showAll() ? 'Show Milagros only' : n === 1 ? 'Show it' : 'Show them' }}</button> }</p>
      }
      @if (listOpen()) {
        <ul class="plist" aria-label="Incidents on the map">
          @for (p of located(); track p.id) {
            <li><button type="button" class="linkish" [attr.aria-pressed]="p.id === selected()" (click)="toggle(p.id)">{{ p.ref }}</button>
              <span>{{ p.type }} · {{ p.barangay || 'Barangay not recorded' }}{{ near().length && outside().includes(p) ? ' · outside Milagros' : '' }}</span><span [class]="'pill ' + tone(p.phase)">{{ phase(p.phase) }}</span></li>
          } @empty { <li>No incident on the map.</li> }
        </ul>
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .im { display: flex; flex-direction: column; gap: var(--s-2); }
    /* Tall: the map takes the height its card has (the list beside it), so no blank is left under it. */
    :host(.tall) { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
    :host(.tall) .im { flex: 1 1 auto; min-height: 0; } :host(.tall) .map { flex: 1 1 auto; min-height: var(--map-min, 20rem); } :host(.tall) .plist { min-height: 0; overflow-y: auto; }
    .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-1) var(--s-3); }
    .legend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); color: var(--text); }
    .legend li { display: inline-flex; align-items: center; gap: var(--s-1); }
    .legend i { width: 10px; height: 10px; border-radius: 50%; border: 1px solid var(--white); box-shadow: 0 0 0 1px var(--line); }
    .map { position: relative; width: 100%; overflow: hidden; border-radius: var(--r-md); border: 1px solid var(--line); background: var(--brand-wash); }
    .map svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .bg { fill: var(--brand-50); } .grid { stroke: var(--white); stroke-width: 2; }
    .pin { position: absolute; z-index: 1; width: 24px; height: 24px; margin: -24px 0 0 -12px; padding: 0; border: 0; background: transparent; cursor: pointer; display: grid; place-items: center; }
    .pin span { width: 18px; height: 18px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); background: var(--pin); border: 2px solid var(--white); box-shadow: var(--shadow-sm); }
    .pin.on { z-index: 2; } .pin.on span { width: 24px; height: 24px; box-shadow: 0 0 0 4px var(--brand-200); }
    .pin:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; border-radius: var(--r-sm); }
    .none { position: absolute; inset: 0; margin: auto; height: fit-content; width: fit-content; max-width: calc(100% - var(--s-6)); padding: var(--s-2) var(--s-4); border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); font-size: var(--fs-sm); color: var(--text); text-align: center; }
    .card { position: absolute; z-index: 3; left: var(--s-3); bottom: var(--s-3); max-width: min(320px, calc(100% - var(--s-6))); display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-7) var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow); font-size: var(--fs-xs); color: var(--text); }
    .card b { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .card a { font-size: var(--fs-sm); font-weight: 500; margin-top: var(--s-1); }
    .card .x { position: absolute; top: var(--s-1); right: var(--s-1); width: var(--ctl-sm); height: var(--ctl-sm); border: 0; border-radius: var(--r-pill); background: transparent; color: var(--muted); font-size: var(--fs-lg); cursor: pointer; }
    .attr { position: absolute; right: 0; bottom: 0; z-index: 1; padding: var(--s-0) var(--s-1); background: var(--white); font-size: var(--fs-2xs); color: var(--text); }
    .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-1) var(--s-3); font-size: var(--fs-sm); color: var(--text); }
    .far { margin: 0; font-size: var(--fs-sm); color: var(--text); }
    .tools { display: inline-flex; flex-wrap: wrap; gap: var(--s-3); margin-left: auto; }
    .linkish { background: none; border: 0; padding: 0; min-height: var(--ctl-sm); color: var(--brand-700); font-size: var(--fs-sm); text-decoration: underline; cursor: pointer; }
    .plist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; font-size: var(--fs-sm); }
    .plist li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); padding: var(--s-1) 0; border-top: 1px solid var(--line); }
    .plist li > span:first-of-type { flex: 1 1 auto; color: var(--text); }
  `,
})
export class IncidentMap {
  private readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  readonly pins = input<MapPin[]>([]);
  /** The group's accessible name ("Map of active incidents"). */
  readonly name = input('Map of incidents');
  /** `wide` (a disaster) or `tall` (beside the Incident reports list and on the overview: it fills its card's height). */
  readonly shape = input<'wide' | 'tall'>('wide');
  readonly emptyText = input('No incident with a location to show.');
  /** Offer the street map (OpenStreetMap tiles). */
  readonly streetMap = input(true);
  /** Show the selected incident's card on the map; off where the page shows its details beside it. */
  readonly card = input(true);
  /** The selected pin's id ('' for none); a page can follow it (the Incident reports list selects the same row). */
  readonly selected = model('');
  protected readonly w = W;
  private readonly frame = viewChild<ElementRef<HTMLElement>>('frame');
  /** A tall map's height for its width as drawn on the screen; 0 until it is measured. */
  private readonly measured = signal(0);
  protected readonly h = computed(() => (this.shape() === 'tall' && this.measured()) || SHAPE[this.shape()]);
  protected readonly ratio = computed(() => (this.shape() === 'tall' ? null : W + ' / ' + this.h()));
  protected readonly gridX = computed(() => Array.from({ length: 7 }, (_, i) => Math.round(((i + 1) * W) / 8)));
  protected readonly gridY = computed(() => Array.from({ length: 3 }, (_, i) => Math.round(((i + 1) * this.h()) / 4)));
  protected readonly listOpen = signal(false);
  private readonly streetKey = computed(() => 'incident-map.street.' + this.access.current().id);
  protected readonly street = signal(false);

  protected readonly located = computed(() => this.pins().filter((p) => mapPoint(p.lat, p.lng)));
  protected readonly near = computed(() => this.located().filter((p) => nearMilagros(p.lat!, p.lng!)));
  protected readonly outside = computed(() => this.located().filter((p) => !nearMilagros(p.lat!, p.lng!)));
  private readonly withOutside = signal(false);
  /** Every pin is framed: when asked, when the one chosen (here or in the page's list) is outside, or when none is near. */
  protected readonly showAll = computed(
    () => this.withOutside() || !this.near().length || this.outside().some((p) => p.id === this.selected()),
  );
  private readonly framed = computed(() => (this.showAll() ? this.located() : this.near()));
  private readonly view = computed(() =>
    fitPoints(
      this.framed().map((p) => ({ lat: p.lat!, lng: p.lng! })),
      { w: W, h: this.h() },
      PAD,
    ),
  );
  /** Each located pin at its place on the map, in percent of the map's width and height. */
  protected readonly placed = computed(() => {
    const v = this.view(),
      size = { w: W, h: this.h() };
    if (!v) return [];
    return this.framed().map((pin) => {
      const r = relativePoint(pin.lat!, pin.lng!, v.centre, v.zoom, size);
      return { pin, x: (r.x / W) * 100, y: (r.y / this.h()) * 100, tone: TONE_FILL[phaseTone(pin.phase)] };
    });
  });
  protected readonly tiles = computed(() => {
    const v = this.view();
    return this.street() && v ? viewportTiles(v.centre, v.zoom, { w: W, h: this.h() }) : [];
  });
  /** The legend lists the colours on the map now (all of them while the map is empty). */
  protected readonly legend = computed(() => {
    const on = new Set(this.placed().map((p) => p.pin.phase));
    const phases = on.size ? [...PIPELINE.filter((p) => on.has(p)), ...[...on].filter((p) => !PIPELINE.includes(p))] : OPEN_PHASES;
    const groups = new Map<Tone, string[]>();
    for (const p of phases) {
      const words = groups.get(phaseTone(p)) ?? [];
      if (!words.includes(phaseLabel(p))) words.push(phaseLabel(p));
      groups.set(phaseTone(p), words);
    }
    return [...groups].map(([tone, words]) => ({ key: tone, label: wordList(words), tone: TONE_FILL[tone] }));
  });
  protected readonly picked = computed(() => this.placed().find((p) => p.pin.id === this.selected())?.pin ?? null);

  constructor() {
    effect(() => {
      const key = this.streetKey();
      untracked(() => this.street.set(load<boolean>(key, false) === true));
    });
    effect((onCleanup) => {
      const el = this.frame()?.nativeElement;
      if (!el || this.shape() !== 'tall' || typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver((e) => {
        const { width, height } = e[0].contentRect;
        if (width > 0 && height > 0) this.measured.set(Math.round((W * height) / width));
      });
      ro.observe(el);
      onCleanup(() => ro.disconnect());
    });
  }
  protected setStreet(on: boolean) {
    this.street.set(on);
    save(this.streetKey(), on);
  }
  protected showOutside(on: boolean) {
    this.withOutside.set(on);
    // Back to Milagros only: a chosen pin that is outside it is let go, or it would keep the map wide.
    if (!on && this.outside().some((p) => p.id === this.selected())) this.selected.set('');
  }
  protected toggle(id: string) {
    this.selected.set(this.selected() === id ? '' : id);
  }
  protected phase(p: string) {
    return phaseLabel(p);
  }
  protected tone(p: string) {
    return 'tone-' + phaseTone(p);
  }
  protected ago(iso: string) {
    return waited(iso, this.serverClock.near());
  }
  protected pinLabel(p: MapPin) {
    return (
      p.ref +
      ', ' +
      p.type +
      (p.sos && p.type !== 'SOS' ? ' (SOS)' : '') +
      ', ' +
      (p.barangay ? 'Brgy. ' + p.barangay : 'barangay not recorded') +
      ', ' +
      phaseLabel(p.phase)
    );
  }
}
