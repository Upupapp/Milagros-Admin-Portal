import { Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { completePoint, destinationUrl, mapPoint, viewportTiles } from '../../core/centre-map';
import { activationLeft, openInNewTab } from '../../core/new-tab';

/** How long a destination checked after the click's activation ran out stays ready for the next press. */
const READY_MS = 30_000;

export interface SavedCentreLocation {
  id: string;
  version: number;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  reported_status: string;
}

@Component({
  selector: 'app-saved-centre-location',
  template: `
@if(compact()){
<div class="cmap stack">
 @if(plottable()){
  <div class="point-map" role="img" [attr.aria-label]="'Supplied location of '+centre().name+'; unconfirmed'">
   <svg viewBox="0 0 768 512" aria-hidden="true"><rect width="768" height="512" class="map-background"/>
    @for(t of tiles();track t.epoch+':'+t.key){@if(!failed().includes(t.key)){<image [attr.href]="t.url" [attr.x]="t.x" [attr.y]="t.y" width="256" height="256" referrerpolicy="strict-origin-when-cross-origin" (load)="tileResult(t.key,t.epoch,true)" (error)="tileResult(t.key,t.epoch,false)"/>}}
    <circle cx="384" cy="256" r="14" fill="#fff2d8" stroke="#523000" stroke-width="4"/><path d="M384 234v44 M362 256h44" class="crosshair"/>
   </svg>
   <span class="mpills"><span class="pill plain tone-gold">Unconfirmed location</span><span class="pill plain tone-slate">{{centre().latitude}}, {{centre().longitude}}</span></span>
   @if(enabled()){<button type="button" class="btn small mbtn" (click)="stopProvider()">Remove map</button>}@else{<button type="button" class="btn small mbtn" title="Sends the visible area to OpenStreetMap. Your device location is not used." (click)="loadProvider()">Load map · OpenStreetMap</button>}
  </div>
  @if(enabled()){<p class="fine" role="status">{{providerState()}} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></p>}
 } @else if(validPoint()) {<p class="fine">{{centre().latitude}}, {{centre().longitude}} · outside the map's range</p>}
 @else {<p class="fine" role="status">No coordinates saved. Use the address.</p>}
 @if(validPoint() && externalAllowed() && centre().reported_status!=='Closed') {
  <label class="check"><input type="checkbox" [checked]="consent()" (change)="consent.set($any($event.target).checked)"/>Open this supplied destination in an external map. Conditions and admission are checked separately.</label>
  @if(consent()){<div class="row wrap"><button class="btn small" [disabled]="checking()" (click)="openExternal(false)">Open in maps</button><button class="btn small" [disabled]="checking()" (click)="openExternal(true)">Directions</button></div>}
  @if(handoffNotice()){<p class="fine" role="status">{{handoffNotice()}}</p>}
 }
</div>
}@else{
<section class="card stack" aria-label="Saved center location">
 <h2>Saved location · {{centre().name}}</h2>
 <p>{{centre().address || 'Address unavailable'}}</p>
 <p>Location entered by staff · not confirmed on site.</p>
 @if(validPoint()) {
  <p>Latitude {{centre().latitude}} · longitude {{centre().longitude}}</p>
  @if(plottable()) {
   <div class="point-map" role="img" [attr.aria-label]="'Supplied location of '+centre().name+'; unconfirmed'">
    <svg viewBox="0 0 768 512" aria-hidden="true"><rect width="768" height="512" class="map-background"/>
     @for(t of tiles();track t.epoch+':'+t.key){@if(!failed().includes(t.key)){<image [attr.href]="t.url" [attr.x]="t.x" [attr.y]="t.y" width="256" height="256" referrerpolicy="strict-origin-when-cross-origin" (load)="tileResult(t.key,t.epoch,true)" (error)="tileResult(t.key,t.epoch,false)"/>}}
     <circle cx="384" cy="256" r="14" fill="#fff2d8" stroke="#523000" stroke-width="4"/><path d="M384 234v44 M362 256h44" class="crosshair"/>
    </svg>
    <span class="map-attribution">{{enabled()?'Basemap: OpenStreetMap':'Coordinate plot · no basemap loaded'}}</span>
   </div>
   <p role="status">{{providerState()}}</p>
   <p>Loading a basemap sends the visible map area to OpenStreetMap. No device location is requested.</p>
   <div class="row wrap"><button class="btn" [disabled]="enabled()" (click)="loadProvider()">Load external basemap</button>@if(enabled()){<button class="btn" (click)="stopProvider()">Remove basemap</button>}</div>
   @if(enabled()){<p>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></p>}
  } @else {<p>These coordinates are outside this basemap's supported latitude range. The saved numeric destination is retained without moving the point.</p>}
  @if(externalAllowed() && centre().reported_status!=='Closed') {
   <label class="check"><input type="checkbox" [checked]="consent()" (change)="consent.set($any($event.target).checked)"/>I want to open this supplied destination in an external map. I will check current conditions and admission separately.</label>
   @if(consent()){<div class="row wrap"><button class="btn" [disabled]="checking()" (click)="openExternal(false)">Open location in maps</button><button class="btn" [disabled]="checking()" (click)="openExternal(true)">Get external directions</button></div>}
   @if(handoffNotice()){<p role="status">{{handoffNotice()}}</p>}
   <p>Google Maps chooses any route. If it cannot open, use the coordinates and address above; no route is confirmed here.</p>
  } @else {<p>{{centre().reported_status==='Closed'?'Reported closed. Choose another center or contact local staff.':'For external directions, read a fresh currently shared public profile below. Private or stale profiles do not enable navigation.'}}</p>}
 } @else {<p role="status">Precise location unavailable. Both valid coordinates are required. Use the saved address; no point is guessed from its text.</p>}
</section>}`,
  styleUrls: ['../vulnerability.css', '../centres.css', '../centre-map.css'],
  styles: [
    ':host{display:block;min-width:0}.card{min-width:0;overflow-wrap:anywhere}.row>*{white-space:normal;max-width:100%}',
    '.cmap{gap:var(--s-2)}.mpills{position:absolute;left:var(--s-2);top:var(--s-2);display:flex;flex-wrap:wrap;gap:var(--s-1)}.mbtn{position:absolute;right:var(--s-2);bottom:var(--s-2);background:var(--white)}.fine{margin:0;font-size:var(--fs-xs);color:var(--muted)}',
  ],
})
export class SavedCentreLocationView {
  readonly centre = input.required<SavedCentreLocation>();
  readonly externalAllowed = input(false);
  /** Centre public preview B (owner, 10 Dec 2026): the map alone, its state as pills on it, inside the page's own card. */
  readonly compact = input(false);
  readonly recheck = input<(() => Promise<boolean>) | null>(null);
  readonly checking = signal(false);
  readonly handoffNotice = signal('');
  readonly consent = signal(false);
  readonly enabled = signal(false);
  readonly epoch = signal(0);
  readonly loaded = signal<string[]>([]);
  readonly failed = signal<string[]>([]);
  readonly timedOut = signal(false);
  private timer?: ReturnType<typeof setTimeout>;
  readonly validPoint = computed(() => completePoint(this.centre().latitude, this.centre().longitude));
  readonly plottable = computed(() => mapPoint(this.centre().latitude, this.centre().longitude));
  readonly tiles = computed(() =>
    this.enabled() && this.plottable()
      ? viewportTiles({ lat: this.centre().latitude!, lng: this.centre().longitude! }, 13).map((t) => ({ ...t, epoch: this.epoch() }))
      : [],
  );
  readonly providerState = computed(() =>
    !this.enabled()
      ? 'Coordinate plot only. No external basemap has been loaded.'
      : this.failed().length
        ? 'Basemap unavailable or partly loaded. The supplied coordinate marker is unchanged.'
        : this.loaded().length === this.tiles().length
          ? 'Visible basemap tiles loaded. Location and route remain unconfirmed.'
          : this.timedOut()
            ? 'Basemap response unconfirmed. Use the coordinates or remove and retry the basemap.'
            : 'Loading basemap…',
  );
  readonly mapUrl = computed(() => (this.canNavigate() ? destinationUrl(this.centre().latitude, this.centre().longitude) : null));
  readonly directionsUrl = computed(() =>
    this.canNavigate() ? destinationUrl(this.centre().latitude, this.centre().longitude, true) : null,
  );
  constructor() {
    effect(() => {
      this.centre();
      this.externalAllowed();
      this.consent.set(false);
      this.ready = null;
      this.stopProvider();
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }
  /** A destination checked after the click's activation ran out: the next press opens it at once, within READY_MS. */
  private ready: { basis: string; directions: boolean; url: string; at: number } | null = null;
  async openExternal(directions: boolean) {
    if (this.checking() || !this.canNavigate() || !this.recheck()) return;
    const basis = JSON.stringify(this.centre()),
      r = this.ready;
    this.ready = null;
    if (r && r.basis === basis && r.directions === directions && Date.now() - r.at < READY_MS) {
      this.handOver(r.url);
      return;
    }
    this.checking.set(true);
    this.handoffNotice.set('Checking the current shared destination…');
    try {
      const fresh = await this.recheck()!();
      if (!fresh || basis !== JSON.stringify(this.centre()) || !this.canNavigate()) {
        this.consent.set(false);
        this.handoffNotice.set('Destination changed or is unavailable. Read and review the current public profile before trying again.');
        return;
      }
      const url = directions ? this.directionsUrl() : this.mapUrl();
      if (!url) this.handoffNotice.set('External map could not open. Use the supplied coordinates and address above.');
      else if (activationLeft()) this.handOver(url);
      else {
        this.ready = { basis, directions, url, at: Date.now() };
        this.handoffNotice.set('Destination checked. The browser needs another press to open a new tab: press the same button again.');
      }
    } catch {
      this.consent.set(false);
      this.handoffNotice.set('Current destination could not be checked. Refresh the public profile; no external destination was opened.');
    } finally {
      this.checking.set(false);
    }
  }
  /** Opens with noopener, so the map tab gets no copy of this tab's session (see openInNewTab). */
  private handOver(url: string) {
    try {
      openInNewTab(url);
      this.handoffNotice.set(
        'External map opening in a new tab. If nothing opened, allow pop-ups for this site, or use the coordinates and address above. Its route and availability are not confirmed here.',
      );
    } catch {
      this.handoffNotice.set(
        'External map could not open. Use the supplied coordinates and address above, or allow a new window and try again.',
      );
    }
  }
  private canNavigate() {
    return this.validPoint() && this.externalAllowed() && this.centre().reported_status !== 'Closed' && this.consent();
  }
  stopProvider() {
    clearTimeout(this.timer);
    this.enabled.set(false);
    this.epoch.update((v) => v + 1);
    this.loaded.set([]);
    this.failed.set([]);
    this.timedOut.set(false);
  }
  loadProvider() {
    if (!this.plottable()) return;
    this.stopProvider();
    this.enabled.set(true);
    const e = this.epoch();
    this.timer = setTimeout(() => {
      if (this.enabled() && this.epoch() === e) this.timedOut.set(true);
    }, 10000);
  }
  tileResult(key: string, epoch: number, success: boolean) {
    if (!this.enabled() || epoch !== this.epoch() || !this.tiles().some((t) => t.key === key)) return;
    const target = success ? this.loaded : this.failed;
    target.update((keys) => [...new Set([...keys, key])]);
    if (this.loaded().length + this.failed().length >= this.tiles().length) clearTimeout(this.timer);
  }
}
