import { Component, computed, input, output, signal } from '@angular/core';
import { Icon } from '../../core/ui';
import { fitPoints, mapPoint, relativePoint, unprojectPoint, projectPoint, viewportTiles } from '../../core/centre-map';

/** A location the picker sets: both coordinates and where they came from, or all empty. */
export interface PickedLocation {
  latitude: number | null;
  longitude: number | null;
  location_source: string;
}

const W = 768,
  H = 300,
  MIN_ZOOM = 5,
  MAX_ZOOM = 18;

/**
 * Where the map opens when no point is set and no center is saved yet: the whole municipality. Source: the owner's
 * Google Maps link for "Milagros, Masbate" (15 Dec 2026), view @12.1967816,123.4875206 at zoom 11.64 (rounded to 12).
 */
export const MILAGROS_VIEW = { lat: 12.1967816, lng: 123.4875206, zoom: 12 };

/**
 * "12.2201, 123.5102", a Google Maps link (`@lat,lng`, `q=lat,lng`, `!3dlat!4dlng`) or an OpenStreetMap link
 * (`#map=z/lat/lng`, `mlat=…&mlon=…`) → the point, or null.
 */
export function parseLocation(text: string): { lat: number; lng: number } | null {
  const t = decodeURIComponent(text.trim());
  const pairs = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /mlat=(-?\d+(?:\.\d+)?)&mlon=(-?\d+(?:\.\d+)?)/,
    /#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /(?:q|query|ll|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /^\(?\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*\)?$/,
  ];
  for (const re of pairs) {
    const m = t.match(re);
    if (m) {
      const lat = Number(m[1]),
        lng = Number(m[2]);
      if (mapPoint(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Owner, 15 Dec 2026: a center's location is picked, not typed. Pick on map (click the spot, drag to move the map),
 * Use my location (staff on site), or paste a map link or "lat, long". Coordinate source is set by how the point
 * was chosen and shown beside it, never typed (owner, 15 Dec 2026). The street map is OpenStreetMap's, loaded only when Pick on map is pressed.
 */
@Component({
  selector: 'app-location-picker',
  imports: [Icon],
  template: `
    <div class="lp" role="group" aria-labelledby="lp-label">
      <div class="lprow">
        <span class="lpl" id="lp-label">Location</span>
        @if (has()) {
          <span class="lpv"><app-icon name="pin" [size]="16" />{{ fmt(lat()!) }}, {{ fmt(lng()!) }}<button type="button" class="lpx" aria-label="Remove location" title="Remove location" (click)="clear()"><app-icon name="x" [size]="14" /></button></span>
          @if (source()) { <span class="lpsrc">{{ source() }}</span> }
        } @else {
          <span class="lpnone">Not set yet</span>
        }
      </div>
      <div class="lpbar">
        <span class="lpq">
          <input name="location_paste" aria-label="Paste a map link or coordinates" placeholder="Paste a map link, or lat, long" [value]="pasteText()" (input)="paste($any($event.target).value)" />
          @if (pasteNote()) { <small class="hint warn" role="status">{{ pasteNote() }}</small> }
        </span>
        <span class="lpacts">
          <button type="button" class="btn small" [class.primary]="open()" [attr.aria-expanded]="open()" (click)="toggle()"><app-icon name="pin" [size]="16" />{{ open() ? 'Close map' : 'Pick on map' }}</button>
          <button type="button" class="btn small" [disabled]="locating()" (click)="useMine()"><app-icon name="send" [size]="16" />{{ locating() ? 'Finding you…' : 'Use my location' }}</button>
        </span>
      </div>
      @if (note()) { <p class="hint" role="status">{{ note() }}</p> }
      @if (open()) {
        <div class="lpmap" [class.grab]="dragging()">
          <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" preserveAspectRatio="xMidYMid slice" role="application" aria-label="Map: click the center's spot"
            (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointerleave)="dragging.set(false)">
            <rect [attr.width]="w" [attr.height]="h" class="lpbg" />
            @for (t of tiles(); track t.key) { <image [attr.href]="t.url" [attr.x]="t.x" [attr.y]="t.y" width="256" height="256" referrerpolicy="strict-origin-when-cross-origin" /> }
            @for (p of others(); track $index) { <circle [attr.cx]="p.x" [attr.cy]="p.y" r="5" class="lpo" /> }
            @if (pinAt(); as p) {
              <g [attr.transform]="'translate(' + p.x + ' ' + p.y + ')'" class="lppin"><path d="M0 0c-6-9-11-14-11-20a11 11 0 0 1 22 0c0 6-5 11-11 20z" /><circle cy="-20" r="4" /></g>
            }
          </svg>
          <span class="lpzoom"><button type="button" class="pg" aria-label="Zoom in" (click)="zoomBy(1)"><app-icon name="plus" [size]="16" /></button><button type="button" class="pg" aria-label="Zoom out" (click)="zoomBy(-1)"><app-icon name="minus" [size]="16" /></button></span>
          <span class="lptip">Click the spot · drag to move the map</span>
          <span class="lpcopy">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></span>
        </div>
      }
    </div>
  `,
  styles: `
    .lpq input:disabled { border-color: var(--line); background: var(--slate-50); color: var(--muted); cursor: not-allowed; }
    .hint { color: var(--muted); font-size: var(--fs-sm); } .hint.warn { color: var(--rose); }
    .lp { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
    .lprow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
    .lpl { color: var(--ink); font-weight: 500; }
    .lpv { display: inline-flex; align-items: center; gap: var(--s-1); padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); font-variant-numeric: tabular-nums; }
    .lpnone { color: var(--muted); font-size: var(--fs-sm); }
    .lpbar { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--s-2); }
    .lpq { display: flex; flex: 1 1 260px; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .lpq input { width: 100%; min-height: var(--ctl); padding: var(--s-1) var(--s-3); border: 1px solid var(--slate); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; }
    .lpacts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .lpx { display: grid; place-items: center; margin-left: var(--s-1); padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--brand-700); cursor: pointer; }
    .lpx:hover { background: var(--white); }
    .lpsrc { color: var(--muted); font-size: var(--fs-sm); }
    @media (max-width: 640px) { .lpmap { aspect-ratio: 4 / 3; } }
    .lpmap { position: relative; overflow: hidden; border-radius: var(--r-md); border: 1px solid var(--line); aspect-ratio: 768 / 300; cursor: crosshair; touch-action: none; }
    .lpmap.grab { cursor: grabbing; }
    .lpmap svg { display: block; width: 100%; height: 100%; }
    .lpbg { fill: var(--paper); }
    .lpo { fill: var(--white); stroke: var(--muted); stroke-width: 2; }
    .lppin path { fill: var(--rose); stroke: var(--white); stroke-width: 2; }
    .lppin circle { fill: var(--white); }
    .lpzoom { position: absolute; top: var(--s-2); right: var(--s-2); display: flex; flex-direction: column; gap: var(--s-1); }
    .lpzoom .pg { display: grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--ink); cursor: pointer; }
    .lptip { position: absolute; top: var(--s-2); left: var(--s-2); padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font-size: var(--fs-xs); box-shadow: var(--shadow-sm); }
    .lpcopy { position: absolute; right: 0; bottom: 0; padding: 0 var(--s-1); background: var(--white); color: var(--slate); font-size: var(--fs-2xs); }
  `,
})
export class LocationPicker {
  readonly lat = input<number | null>(null);
  readonly lng = input<number | null>(null);
  readonly source = input('');
  /** Saved centers to show as grey dots and to start the map over when no point is set yet. */
  readonly around = input<{ lat: number; lng: number }[]>([]);
  readonly changed = output<PickedLocation>();

  protected readonly w = W;
  protected readonly h = H;
  protected readonly open = signal(false);
  protected readonly locating = signal(false);
  protected readonly note = signal('');
  protected readonly pasteText = signal('');
  protected readonly pasteNote = signal('');
  protected readonly dragging = signal(false);
  private readonly view = signal<{ lat: number; lng: number; zoom: number } | null>(null);
  private start: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;

  protected readonly has = computed(() => mapPoint(this.lat(), this.lng()));
  protected readonly tiles = computed(() => {
    const v = this.view();
    return v ? viewportTiles(v, v.zoom, { w: W, h: H }) : [];
  });
  protected readonly pinAt = computed(() => {
    const v = this.view();
    return v && this.has() ? relativePoint(this.lat()!, this.lng()!, v, v.zoom, { w: W, h: H }) : null;
  });
  protected readonly others = computed(() => {
    const v = this.view();
    return v
      ? this.around()
          .filter((p) => mapPoint(p.lat, p.lng))
          .map((p) => relativePoint(p.lat, p.lng, v, v.zoom, { w: W, h: H }))
      : [];
  });

  /** A pasted point or the device's location: open the map on it, close enough to check the spot. */
  private showAt(lat: number, lng: number) {
    this.view.set({ lat, lng, zoom: Math.max(this.open() ? (this.view()?.zoom ?? 0) : 0, 16) });
    this.open.set(true);
  }

  protected fmt = (n: number) => n.toFixed(5);

  protected toggle() {
    if (this.open()) return this.open.set(false);
    if (this.has()) this.view.set({ lat: this.lat()!, lng: this.lng()!, zoom: 16 });
    else {
      const fit = fitPoints(this.around(), { w: W, h: H }, 40, 15);
      this.view.set(fit ? { ...fit.centre, zoom: fit.zoom } : MILAGROS_VIEW);
    }
    this.open.set(true);
  }
  protected zoomBy(d: number) {
    const v = this.view();
    if (v) this.view.set({ ...v, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom + d)) });
  }
  /** SVG units per screen pixel: the map is drawn with `slice`, so one scale fits both axes. */
  private scale(svg: Element) {
    const r = svg.getBoundingClientRect();
    return { k: Math.max(W / r.width, H / r.height), r };
  }
  protected down(e: PointerEvent) {
    const v = this.view();
    if (!v) return;
    const c = projectPoint(v.lat, v.lng, v.zoom);
    this.start = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }
  protected move(e: PointerEvent) {
    const s = this.start,
      v = this.view();
    if (!s || !v) return;
    const dx = e.clientX - s.x,
      dy = e.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) < 4) return;
    s.moved = true;
    this.dragging.set(true);
    const { k } = this.scale(e.currentTarget as Element);
    this.view.set({ ...unprojectPoint(s.cx - dx * k, s.cy - dy * k, v.zoom), zoom: v.zoom });
  }
  protected up(e: PointerEvent) {
    const s = this.start,
      v = this.view();
    this.start = null;
    this.dragging.set(false);
    if (!s || !v || s.moved) return;
    const { k, r } = this.scale(e.currentTarget as Element);
    const c = projectPoint(v.lat, v.lng, v.zoom);
    const p = unprojectPoint(c.x + (e.clientX - r.left - r.width / 2) * k, c.y + (e.clientY - r.top - r.height / 2) * k, v.zoom);
    this.note.set('');
    this.emit(round(p.lat), round(p.lng), 'Picked on the map');
  }
  protected useMine() {
    if (!navigator.geolocation) return this.note.set("This browser can't share its location. Pick on the map instead.");
    this.locating.set(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.locating.set(false);
        const acc = Math.round(pos.coords.accuracy);
        this.note.set(acc > 50 ? `Your device placed you within about ${acc} m. Check the pin on the map.` : '');
        this.emit(round(pos.coords.latitude), round(pos.coords.longitude), `Device location on site (about ${acc} m)`);
        this.showAt(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        this.locating.set(false);
        this.note.set("Your location wasn't shared. Allow it in the browser, or pick on the map.");
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }
  protected paste(text: string) {
    this.pasteText.set(text);
    if (!text.trim()) return this.pasteNote.set('');
    const p = parseLocation(text);
    if (!p) return this.pasteNote.set("That doesn't hold coordinates. Try a link from Share in your maps app.");
    this.pasteNote.set('');
    this.note.set('');
    this.emit(round(p.lat), round(p.lng), /^https?:/i.test(text.trim()) ? 'From a map link' : 'Typed coordinates');
    this.showAt(p.lat, p.lng);
  }
  protected clear() {
    this.pasteText.set('');
    this.note.set('');
    this.emit(null, null, '');
  }
  protected emit(lat: number | null, lng: number | null, source: string) {
    this.changed.emit({ latitude: lat, longitude: lng, location_source: source });
  }
}
