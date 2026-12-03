import { Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { fitPoints, mapPoint, relativePoint, viewportTiles } from '../../core/centre-map';
import { load, save } from '../../core/persist';
import { waited } from '../board/board-kit';
import { phaseTone as incidentPhaseTone } from '../../core/incident-register-api';
import { toneOf } from '../../core/ui';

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

/** The map's colour groups, in pipeline order. Each pin's label and card say its phase in words, so no meaning rests on the colour. */
export const PIN_GROUPS = [
  { key: 'received', label: 'Received', tone: 'var(--brand)' },
  { key: 'validated', label: 'Validated', tone: 'var(--gold)' },
  { key: 'moving', label: 'Dispatched or responding', tone: 'var(--processing)' },
  { key: 'review', label: 'Closure review', tone: 'var(--slate)' },
  { key: 'closed', label: 'Closed', tone: 'var(--muted)' },
] as const;
const GROUP_OF: Record<string, (typeof PIN_GROUPS)[number]['key']> = {
  received: 'received',
  New: 'received',
  validated: 'validated',
  Acknowledged: 'validated',
  dispatched: 'moving',
  responding: 'moving',
  closure_review: 'review',
  closed: 'closed',
  legacy_closed: 'closed',
  Closed: 'closed',
};
export const PHASE_WORDS: Record<string, string> = {
  received: 'Received',
  validated: 'Validated',
  dispatched: 'Dispatched',
  responding: 'Responding',
  closure_review: 'Closure review',
  closed: 'Closed',
  legacy_closed: 'Closed before this system',
};
/** A phase in words: the command phase words Command & response shows, or the older-app status as stored. */
export const phaseWords = (p: string | null | undefined) => (p ? (PHASE_WORDS[p] ?? p) : 'Not recorded');
/**
 * The pill tone class of a phase (the boards' phase pills). UI review FE-03 (3 Dec 2026): the portal's one tone per
 * phase or status (`toneOf`), so a phase reads the same here as on Incident reports, the Dashboard and Command & response.
 */
export function phaseTone(p: string | null | undefined): string {
  if (!p) return 'tone-slate';
  return 'tone-' + (p in PHASE_WORDS ? incidentPhaseTone(p) : toneOf(p));
}
/** Closed (or closed before this system): left off the map unless "Show closed" asks for it. */
export const isClosed = (p: string | null | undefined) => GROUP_OF[p ?? ''] === 'closed';

const W = 768;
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
  template: `
    <div class="im">
      <div class="top">
        <ul class="legend" aria-label="Map colours">
          @for (g of legend(); track g.key) { <li><i [style.background]="g.tone" aria-hidden="true"></i>{{ g.label }}</li> }
        </ul>
        <ng-content select="[mapTools]" />
      </div>
      <div class="map" role="group" [attr.aria-label]="name()" [style.aspect-ratio]="ratio()" (keydown.escape)="selected.set('')">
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
        @if (picked(); as p) {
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
      @if (listOpen()) {
        <ul class="plist" aria-label="Incidents on the map">
          @for (p of placed(); track p.pin.id) {
            <li><button type="button" class="linkish" [attr.aria-pressed]="p.pin.id === selected()" (click)="toggle(p.pin.id)">{{ p.pin.ref }}</button>
              <span>{{ p.pin.type }} · {{ p.pin.barangay || 'Barangay not recorded' }}</span><span [class]="'pill ' + tone(p.pin.phase)">{{ phase(p.pin.phase) }}</span></li>
          } @empty { <li>No incident on the map.</li> }
        </ul>
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .im { display: flex; flex-direction: column; gap: var(--s-2); }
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
    .tools { display: inline-flex; flex-wrap: wrap; gap: var(--s-3); margin-left: auto; }
    .linkish { background: none; border: 0; padding: 0; min-height: var(--ctl-sm); color: var(--brand-700); font-size: var(--fs-sm); text-decoration: underline; cursor: pointer; }
    .plist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; font-size: var(--fs-sm); }
    .plist li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); padding: var(--s-1) 0; border-top: 1px solid var(--line); }
    .plist li > span:first-of-type { flex: 1 1 auto; color: var(--text); }
  `,
})
export class IncidentMap {
  private readonly access = inject(AccessService);
  readonly pins = input<MapPin[]>([]);
  /** The group's accessible name ("Map of active incidents"). */
  readonly name = input('Map of incidents');
  /** `wide` (the overview and a disaster) or `tall` (beside the Incident reports list). */
  readonly shape = input<'wide' | 'tall'>('wide');
  readonly emptyText = input('No incident with a location to show.');
  /** Offer the street map (OpenStreetMap tiles). */
  readonly streetMap = input(true);
  /** The selected pin's id ('' for none); a page can follow it (the Incident reports list selects the same row). */
  readonly selected = model('');
  protected readonly w = W;
  protected readonly h = computed(() => SHAPE[this.shape()]);
  protected readonly ratio = computed(() => W + ' / ' + this.h());
  protected readonly gridX = computed(() => Array.from({ length: 7 }, (_, i) => Math.round(((i + 1) * W) / 8)));
  protected readonly gridY = computed(() => Array.from({ length: 3 }, (_, i) => Math.round(((i + 1) * this.h()) / 4)));
  protected readonly listOpen = signal(false);
  private readonly streetKey = computed(() => 'incident-map.street.' + this.access.current().id);
  protected readonly street = signal(false);

  private readonly located = computed(() => this.pins().filter((p) => mapPoint(p.lat, p.lng)));
  private readonly view = computed(() =>
    fitPoints(
      this.located().map((p) => ({ lat: p.lat!, lng: p.lng! })),
      { w: W, h: this.h() },
      PAD,
    ),
  );
  /** Each located pin at its place on the map, in percent of the map's width and height. */
  protected readonly placed = computed(() => {
    const v = this.view(),
      size = { w: W, h: this.h() };
    if (!v) return [];
    return this.located().map((pin) => {
      const r = relativePoint(pin.lat!, pin.lng!, v.centre, v.zoom, size);
      return { pin, x: (r.x / W) * 100, y: (r.y / this.h()) * 100, tone: this.toneOf(pin.phase) };
    });
  });
  protected readonly tiles = computed(() => {
    const v = this.view();
    return this.street() && v ? viewportTiles(v.centre, v.zoom, { w: W, h: this.h() }) : [];
  });
  /** The legend lists the colours on the map now (all of them while the map is empty). */
  protected readonly legend = computed(() => {
    const on = new Set(this.placed().map((p) => GROUP_OF[p.pin.phase]));
    const shown = PIN_GROUPS.filter((g) => on.has(g.key));
    return shown.length ? shown : PIN_GROUPS.filter((g) => g.key !== 'closed');
  });
  protected readonly picked = computed(() => this.placed().find((p) => p.pin.id === this.selected())?.pin ?? null);

  constructor() {
    effect(() => {
      const key = this.streetKey();
      untracked(() => this.street.set(load<boolean>(key, false) === true));
    });
  }
  protected setStreet(on: boolean) {
    this.street.set(on);
    save(this.streetKey(), on);
  }
  protected toggle(id: string) {
    this.selected.set(this.selected() === id ? '' : id);
  }
  protected toneOf(phase: string) {
    return PIN_GROUPS.find((g) => g.key === GROUP_OF[phase])?.tone ?? 'var(--slate)';
  }
  protected phase(p: string) {
    return phaseWords(p);
  }
  protected tone(p: string) {
    return phaseTone(p);
  }
  protected ago(iso: string) {
    return waited(iso);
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
      phaseWords(p.phase)
    );
  }
}
