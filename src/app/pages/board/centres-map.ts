import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { fitPoints, mapPoint, relativePoint, viewportTiles } from '../../core/centre-map';
import { load, save } from '../../core/persist';
import { MILAGROS_VIEW } from '../live/location-picker';

/** One center on the map view of the Evacuation centers board. */
export interface MapCentre {
  id: string;
  name: string;
  barangay: string;
  status: string;
  /** The status tag's tone (core/status.ts). */
  tone: string;
  lat: number | null;
  lng: number | null;
  /** "412" or "–" when not counted. */
  inside: string;
  /** "/ 600" or "/ capacity not recorded". */
  ofShort: string;
  /** Used share, 0–100, for the bar. */
  usedPct: number;
  heldPct: number;
  /** The bar's tone: green, gold, rose or slate. */
  band: string;
  /** "Updated 2:40 PM", "Readiness not approved"… */
  counted: string;
  /** "352 families · 12 places held for arrivals". */
  sub: string;
  setup: string;
  canCheck: boolean;
}

/** The map is drawn on a 6:5 stage that covers its box, as in the owner-approved design (Map view, 15 Dec 2026). */
const W = 1200,
  H = 1000;

/**
 * Evacuation centers › Map (owner-approved design, 15 Dec 2026): the centers as a list on the left and pins on the map,
 * filling the screen's height. A row or a pin selects the center; the selected row shows its details with Check in and
 * Open center. The street map is OpenStreetMap's: choosing the Map view loads it, and Plain map turns it off (remembered
 * per person), as the location picker loads it when Pick on map is pressed.
 */
@Component({
  selector: 'app-centres-map',
  imports: [RouterLink],
  template: `
    <div class="msplit">
      <section class="mlist" aria-label="Centers on the map">
        <div class="mscroll">
          <div class="mhead"><b>{{ centres().length }} {{ centres().length === 1 ? 'center' : 'centers' }}</b><span>Choose a row or a pin</span></div>
          @for (c of centres(); track c.id) {
            <div class="mrow" [class.on]="c.id === selected()">
              <button type="button" class="mpick" [attr.aria-pressed]="c.id === selected()" (click)="pick(c.id)">
                <span class="mtop"><span class="mname"><b>{{ c.name }}</b><span>{{ c.barangay || 'Barangay not recorded' }} · {{ c.counted }}</span></span><span [class]="'tag tone-' + c.tone">{{ c.status }}</span></span>
                <span class="mfull"><span class="mnum"><b>{{ c.inside }}</b> <span>{{ c.ofShort }}</span></span><span class="cbar" aria-hidden="true"><i [class]="'used tone-' + c.band" [style.width.%]="c.usedPct"></i><i class="held" [style.width.%]="c.heldPct"></i></span></span>
              </button>
              @if (c.id === selected()) {
                <div class="mmore">
                  <span class="msub">{{ c.sub }}@if (c.setup) { · {{ c.setup }} }@if (!placed(c.id)) { · No map pin yet }</span>
                  <div class="macts">
                    <!-- L14: Check in opens on this center, as the list and grid views do. -->
                    @if (c.canCheck) { <a class="btn soft" [routerLink]="checkInLink()" [queryParams]="{ center: c.id }">Check in</a> }
                    <a class="btn primary" [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">Open center</a>
                  </div>
                </div>
              }
            </div>
          } @empty { <p class="mnone">No center to show.</p> }
        </div>
      </section>
      <div class="mbox" role="group" aria-label="Map of the evacuation centers">
        <div class="mstage">
          <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" preserveAspectRatio="none" aria-hidden="true">
            <rect class="bg" [attr.width]="w" [attr.height]="h" />
            @for (x of grid; track x) { <path class="grid" [attr.d]="'M' + x + ' 0V' + h" /><path class="grid" [attr.d]="'M0 ' + x * 0.8333 + 'H' + w" /> }
            @for (t of tiles(); track t.key) {
              <image [attr.href]="t.url" [attr.x]="t.x" [attr.y]="t.y" width="256" height="256" referrerpolicy="strict-origin-when-cross-origin" />
            }
          </svg>
          @for (p of pins(); track p.c.id) {
            <button type="button" class="pin" [class.on]="p.c.id === selected()" [style.left.%]="p.x" [style.top.%]="p.y" [style.--pin]="p.fill"
              [attr.aria-pressed]="p.c.id === selected()" [attr.aria-label]="p.c.name + ', ' + p.c.status" [title]="p.c.name" (click)="pick(p.c.id)"><span aria-hidden="true"></span></button>
          }
          @if (chosenPin(); as p) { <span class="plabel" [style.left.%]="p.x" [style.top.%]="p.y">{{ p.c.name }} · {{ p.c.inside }} {{ p.c.ofShort }}</span> }
        </div>
        <span class="legend"><span><i class="lg-room"></i>Has room</span><span><i class="lg-full"></i>Nearly full or full</span><span><i class="lg-off"></i>Standby or closed</span></span>
        <span class="mtools">
          <button type="button" class="btn small light" [attr.aria-pressed]="!street()" (click)="setStreet(!street())">{{ street() ? 'Plain map' : 'Street map' }}</button>
        </span>
        @if (!pins().length) { <p class="none" role="status">No center has a map pin yet. Add one with Update on the center's page.</p> }
        @if (street()) { <span class="attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></span> }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .msplit { display: grid; grid-template-columns: minmax(16rem, 24rem) minmax(0, 1fr); gap: var(--s-4); height: max(32rem, calc(100vh - 20rem)); }
    .mlist { position: relative; min-height: 0; border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); overflow: hidden; }
    .mscroll { position: absolute; inset: 0; overflow: auto; display: flex; flex-direction: column; }
    .mhead { position: sticky; top: 0; z-index: 1; display: flex; justify-content: space-between; align-items: baseline; gap: var(--s-2); padding: var(--s-3) var(--s-4); background: var(--brand-wash); border-bottom: 1px solid var(--line); font-size: var(--fs-sm); color: var(--muted); }
    .mhead b { font-weight: 500; color: var(--ink); }
    .mrow { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); }
    .mrow.on { background: var(--brand-50); }
    .mpick { display: flex; flex-direction: column; gap: var(--s-2); width: 100%; padding: 0; border: 0; background: none; text-align: left; cursor: pointer; color: var(--ink); font: inherit; }
    .mpick:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; border-radius: var(--r-sm); }
    .mtop { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-2); }
    .mname { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .mname b { font-size: var(--fs-md); font-weight: 500; }
    .mname span { font-size: var(--fs-xs); color: var(--muted); }
    .mfull { display: flex; align-items: center; gap: var(--s-3); font-size: var(--fs-sm); }
    .mnum { flex: none; min-width: 6rem; } .mnum b { font-weight: 500; } .mnum span { color: var(--muted); }
    .mfull .cbar { flex: 1; }
    .mmore { display: flex; flex-direction: column; gap: var(--s-2); }
    .msub { font-size: var(--fs-xs); color: var(--muted); }
    .macts { display: flex; gap: var(--s-2); } .macts .btn { flex: 1; justify-content: center; }
    .btn.soft { background: var(--brand-50); border-color: var(--brand-200); color: var(--brand-700); }
    .mnone { margin: 0; padding: var(--s-4); font-size: var(--fs-sm); color: var(--muted); }
    .mbox { position: relative; min-width: 0; height: 100%; container-type: size; border-radius: var(--r-lg); overflow: hidden; border: 1px solid var(--line); background: var(--brand-wash); }
    .mstage { position: absolute; left: 50%; top: 50%; width: max(100cqw, 120cqh); height: max(100cqh, 83.3333cqw); transform: translate(-50%, -50%); }
    .mstage svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .bg { fill: var(--brand-50); } .grid { stroke: var(--white); stroke-width: 2; }
    .pin { position: absolute; z-index: 1; width: 28px; height: 28px; margin: -28px 0 0 -14px; padding: 0; border: 0; background: transparent; cursor: pointer; display: grid; place-items: center; }
    .pin span { width: 20px; height: 20px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); background: var(--pin); border: 2px solid var(--white); box-shadow: var(--shadow-sm); }
    .pin.on { z-index: 2; } .pin.on span { width: 26px; height: 26px; border-color: var(--ink); }
    .pin:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; border-radius: var(--r-sm); }
    .plabel { position: absolute; z-index: 3; transform: translate(-50%, calc(-100% - var(--s-7))); padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--ink); color: var(--white); font-size: var(--fs-xs); font-weight: 500; white-space: nowrap; pointer-events: none; }
    .legend { position: absolute; left: var(--s-3); top: var(--s-3); z-index: 4; display: flex; flex-wrap: wrap; gap: var(--s-3); padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--white); font-size: var(--fs-xs); color: var(--slate); }
    .legend span { display: inline-flex; align-items: center; gap: var(--s-1); }
    .legend i { width: 10px; height: 10px; border-radius: 50%; }
    .lg-room { background: var(--brand); } .lg-full { background: var(--rose); } .lg-off { background: var(--muted); }
    .mtools { position: absolute; right: var(--s-3); top: var(--s-3); z-index: 4; }
    .btn.light { background: var(--white); }
    .none { position: absolute; inset: 0; z-index: 4; margin: auto; height: fit-content; width: fit-content; max-width: calc(100% - var(--s-6)); padding: var(--s-2) var(--s-4); border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); font-size: var(--fs-sm); color: var(--text); text-align: center; }
    .attr { position: absolute; right: 0; bottom: 0; z-index: 4; padding: var(--s-0) var(--s-2); background: var(--white); font-size: var(--fs-2xs); color: var(--slate); }
    .tag { display: inline-flex; align-items: center; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 500; white-space: nowrap; }
    .cbar { display: flex; height: 6px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .cbar .used.tone-green { background: var(--green); } .cbar .used.tone-gold { background: var(--gold); } .cbar .used.tone-rose { background: var(--rose); } .cbar .used.tone-slate { background: var(--slate); }
    .cbar .held { background: repeating-linear-gradient(135deg, var(--gold) 0 3px, transparent 3px 6px); }
    @media (max-width: 900px) {
      .msplit { grid-template-columns: minmax(0, 1fr); height: auto; }
      .mlist { order: 2; } .mscroll { position: static; max-height: 22rem; }
      .mbox { height: auto; aspect-ratio: 4 / 3; }
    }
  `,
})
export class CentresMap {
  private readonly access = inject(AccessService);
  readonly centres = input<MapCentre[]>([]);
  /** Where Check in starts (the board's own link: the family search, or the list for someone who can't register families). */
  readonly checkInLink = input('/sakuna/evacuee-monitoring/checkin');
  protected readonly w = W;
  protected readonly h = H;
  protected readonly grid = [200, 400, 600, 800, 1000];
  protected readonly selected = signal('');
  private readonly streetKey = computed(() => 'centres-map.street.' + this.access.current().id);
  protected readonly street = signal(true);

  private readonly located = computed(() => this.centres().filter((c) => mapPoint(c.lat, c.lng)));
  /** Framed on the stage's middle, so the pins stay in view whichever way the box crops the stage. */
  private readonly view = computed(() => {
    const fit = fitPoints(
      this.located().map((c) => ({ lat: c.lat!, lng: c.lng! })),
      { w: W * 0.66, h: H * 0.7 },
      40,
      15,
    );
    return fit ?? { centre: { lat: MILAGROS_VIEW.lat, lng: MILAGROS_VIEW.lng }, zoom: MILAGROS_VIEW.zoom };
  });
  protected readonly pins = computed(() => {
    const v = this.view();
    return this.located().map((c) => {
      const r = relativePoint(c.lat!, c.lng!, v.centre, v.zoom, { w: W, h: H });
      const off = c.status === 'Standby' || c.status === 'Closed',
        full = c.status === 'Full' || c.band === 'rose';
      return { c, x: (r.x / W) * 100, y: (r.y / H) * 100, fill: off ? 'var(--muted)' : full ? 'var(--rose)' : 'var(--brand)' };
    });
  });
  protected readonly chosenPin = computed(() => this.pins().find((p) => p.c.id === this.selected()) ?? null);
  protected readonly tiles = computed(() => {
    const v = this.view();
    return this.street() ? viewportTiles(v.centre, v.zoom, { w: W, h: H }) : [];
  });

  constructor() {
    effect(() => {
      const key = this.streetKey();
      untracked(() => this.street.set(load<boolean>(key, true) !== false));
    });
    // The first center is selected until the person picks one, as in the design.
    effect(() => {
      const list = this.centres();
      untracked(() => {
        if (!list.some((c) => c.id === this.selected())) this.selected.set(list[0]?.id ?? '');
      });
    });
  }
  protected placed(id: string) {
    return this.pins().some((p) => p.c.id === id);
  }
  protected pick(id: string) {
    this.selected.set(id);
  }
  protected setStreet(on: boolean) {
    this.street.set(on);
    save(this.streetKey(), on);
  }
}
