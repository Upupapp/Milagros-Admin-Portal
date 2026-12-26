import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { ServerClock } from '../../core/server-clock';
import { fitPoints, projectPoint, unprojectPoint } from '../../core/centre-map';
import { IncidentMap, MapPin } from './incident-map';

/** The shared incident map (owner-approved boards 1, 3 and 6, 30 Nov 2026). Synthetic points near 0°, 0° only. */
const pin = (id: string, phase: string, lat: number | null, lng: number | null, over: Partial<MapPin> = {}): MapPin => ({
  id,
  ref: 'IR-2026-' + String(parseInt(id, 36)).padStart(4, '0'),
  type: 'Flooding',
  barangay: 'Tawad',
  phase,
  lat,
  lng,
  updated_at: null,
  link: ['/sakuna/command-and-response/incident', id],
  ...over,
});

@Component({
  imports: [IncidentMap],
  template: `<app-incident-map name="Map of test incidents" [pins]="pins()" [(selected)]="picked"><span class="line">extra line</span></app-incident-map>`,
})
class Host {
  readonly pins = signal<MapPin[]>([
    pin('a', 'received', 0.01, 0.02),
    pin('b', 'responding', 0.02, 0.01, { sos: true }),
    pin('c', 'closed', 0.015, 0.015),
    pin('d', 'validated', null, null),
  ]);
  readonly picked = signal('');
}

function render() {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AccessService, useValue: { current: signal({ id: 'p1' }) } }],
  });
  const f = TestBed.createComponent(Host);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const pins = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.pin'));
  const button = (t: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === t)!;
  return { f, el, pins, button };
}

describe('Incident map', () => {
  beforeEach(() => localStorage.clear());

  it('says how old a report is by the server’s clock, on a computer two days fast too (26 Dec 2026)', () => {
    const { f, el } = render(),
      server = Date.now() - 2 * 86_400_000;
    TestBed.inject(ServerClock).learn({ server_time: new Date(server).toISOString() }, Date.now());
    f.componentInstance.pins.set([pin('a', 'received', 0.01, 0.02, { updated_at: new Date(server - 3 * 3_600_000).toISOString() })]);
    f.componentInstance.picked.set('a');
    f.detectChanges();
    expect(el.querySelector('.card')!.textContent).toMatch(/Received · (3 h|2 h) ago/);
  });

  it('pins only the incidents with a place, each a labeled button in reading order, with a legend of the colors shown', () => {
    const { el, pins } = render();
    expect(pins().map((p) => p.getAttribute('aria-label'))).toEqual([
      'IR-2026-0010, Flooding, Brgy. Tawad, Received',
      'IR-2026-0011, Flooding (SOS), Brgy. Tawad, Responding',
      'IR-2026-0012, Flooding, Brgy. Tawad, Closed',
    ]);
    expect(pins().every((p) => p.tagName === 'BUTTON' && p.type === 'button')).toBe(true);
    expect(el.querySelector('.map')!.getAttribute('role')).toBe('group');
    expect(el.querySelector('.map')!.getAttribute('aria-label')).toBe('Map of test incidents');
    // Standards batch 4: one colour per phase, the app's family, and the legend names the phases each colour stands
    // for. Batch 4 decisions (8 Dec 2026): received is the app's sky and responding stays blue, so each has its own entry.
    expect(Array.from(el.querySelectorAll('.legend li')).map((l) => l.textContent!.trim())).toEqual(['Received', 'Responding', 'Closed']);
    // Every pin is inside the frame, with room to spare.
    for (const p of pins()) {
      const x = parseFloat(p.style.left),
        y = parseFloat(p.style.top);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(100);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(100);
    }
    expect(el.querySelector('.line')?.textContent).toBe('extra line');
  });

  it('a pin selects its incident and shows a small card that opens the report; Escape or × closes it', () => {
    const { f, el, pins } = render();
    pins()[1].click();
    f.detectChanges();
    expect(f.componentInstance.picked()).toBe('b');
    expect(pins()[1].getAttribute('aria-pressed')).toBe('true');
    const card = el.querySelector('.card')!;
    expect(card.textContent!.replace(/\s+/g, ' ')).toContain('IR-2026-0011 · Flooding');
    expect(card.textContent).toContain('Brgy. Tawad · Responding');
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/sakuna/command-and-response/incident/b');
    el.querySelector('.map')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('.card')).toBeNull();
    // The page can select a pin too (a row picked in a list).
    f.componentInstance.picked.set('a');
    f.detectChanges();
    expect(el.querySelector('.card')!.textContent).toContain('IR-2026-0010');
    (el.querySelector('.card .x') as HTMLButtonElement).click();
    f.detectChanges();
    expect(f.componentInstance.picked()).toBe('');
  });

  it('a pin the person cannot open shows no link in its card', () => {
    const { f, el, pins } = render();
    f.componentInstance.pins.set([pin('z', 'received', 0.01, 0.01, { link: null })]);
    f.detectChanges();
    pins()[0].click();
    f.detectChanges();
    expect(el.querySelector('.card')).not.toBeNull();
    expect(el.querySelector('.card a')).toBeNull();
  });

  it('says so when no incident has a place, and offers the same incidents as a text list', () => {
    const { f, el, pins, button } = render();
    button('Show as a list').click();
    f.detectChanges();
    expect(
      Array.from(el.querySelectorAll('.plist li')).map((l) =>
        Array.from(l.children)
          .map((c) => c.textContent!.trim())
          .join(' '),
      ),
    ).toEqual([
      'IR-2026-0010 Flooding · Tawad Received',
      'IR-2026-0011 Flooding · Tawad Responding',
      'IR-2026-0012 Flooding · Tawad Closed',
    ]);
    (el.querySelector('.plist button') as HTMLButtonElement).click();
    f.detectChanges();
    expect(f.componentInstance.picked()).toBe('a');
    f.componentInstance.pins.set([pin('d', 'validated', null, null)]);
    f.detectChanges();
    expect(pins().length).toBe(0);
    expect(el.querySelector('.none')!.textContent).toContain('No incident with a location to show.');
    expect(el.querySelector('.plist')!.textContent).toContain('No incident on the map.');
  });

  it('loads the street map only when asked, from the center map’s tile source, and remembers it for the person', () => {
    const { f, el, button } = render();
    expect(el.querySelectorAll('svg image').length).toBe(0);
    button('Street map').click();
    f.detectChanges();
    const tiles = Array.from(el.querySelectorAll('svg image')).map((i) => i.getAttribute('href'));
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every((u) => /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(u!))).toBe(true);
    expect(el.textContent).toContain('OpenStreetMap contributors');
    expect(localStorage.getItem('milagros-admin.incident-map.street.p1')).toBe('true');
    TestBed.resetTestingModule();
    const again = render();
    expect(again.el.querySelectorAll('svg image').length).toBeGreaterThan(0);
  });
});

describe('Incident map, tall (live run H1.13)', () => {
  const was = globalThis.ResizeObserver;
  afterEach(() => (globalThis.ResizeObserver = was));

  it('has no fixed shape and is redrawn to the room its card gives it', async () => {
    let measure: ResizeObserverCallback = () => undefined;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        measure = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessService, useValue: { current: signal({ id: 'p1' }) } }],
    });
    const f = TestBed.createComponent(IncidentMap);
    f.componentRef.setInput('shape', 'tall');
    f.componentRef.setInput('pins', [pin('a', 'received', 0.01, 0.02)]);
    f.detectChanges();
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.classList.contains('tall')).toBe(true);
    expect(el.querySelector<HTMLElement>('.map')!.style.aspectRatio).toBe('');
    expect(el.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 768 600');
    // 384 wide and 500 tall on the screen: the drawing takes the same shape, so nothing is stretched.
    measure([{ contentRect: { width: 384, height: 500 } } as ResizeObserverEntry], {} as ResizeObserver);
    f.detectChanges();
    expect(el.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 768 1000');
  });
});

describe('Incident map framing (core/centre-map.ts)', () => {
  it('unprojects what it projects', () => {
    const p = projectPoint(12.3, 123.5, 12),
      back = unprojectPoint(p.x, p.y, 12);
    expect(back.lat).toBeCloseTo(12.3, 6);
    expect(back.lng).toBeCloseTo(123.5, 6);
  });
  it('frames the points at the closest zoom that keeps them inside the padding, and nothing for no point', () => {
    const pts = [
      { lat: 0.01, lng: 0.02 },
      { lat: 0.02, lng: 0.01 },
    ];
    const v = fitPoints(pts, { w: 768, h: 320 }, 28)!;
    expect(v.zoom).toBeGreaterThan(10);
    const at = (z: number) => pts.map((p) => projectPoint(p.lat, p.lng, z));
    const span = (z: number) => Math.max(...at(z).map((p) => p.y)) - Math.min(...at(z).map((p) => p.y));
    expect(span(v.zoom)).toBeLessThanOrEqual(320 - 56);
    expect(span(v.zoom + 1)).toBeGreaterThan(320 - 56);
    expect(v.centre.lat).toBeCloseTo(0.015, 3);
    expect(fitPoints([], { w: 768, h: 320 }, 28)).toBeNull();
    expect(fitPoints([{ lat: 89, lng: 0 }], { w: 768, h: 320 }, 28)).toBeNull();
    // One point: the closest zoom allowed.
    expect(fitPoints([pts[0]], { w: 768, h: 320 }, 28)!.zoom).toBe(16);
  });
  it('J5 (edge check, 25 Dec 2026): one report from another place does not shrink the map; it is counted and opens on request', () => {
    const { f, el, pins, button } = render();
    const refs = () => pins().map((p) => p.getAttribute('aria-label')!.split(',')[0]);
    f.componentInstance.pins.set([
      pin('a', 'received', 12.2, 123.49),
      pin('b', 'responding', 12.21, 123.5),
      pin('c', 'received', 14.5995, 120.9842),
    ]);
    f.detectChanges();
    expect(refs()).toEqual(['IR-2026-0010', 'IR-2026-0011']);
    const line = () => el.querySelector('.far')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(line()).toBe('1 report is outside Milagros, so not on this map. Show it');
    button('Show it').click();
    f.detectChanges();
    expect(refs()).toEqual(['IR-2026-0010', 'IR-2026-0011', 'IR-2026-0012']);
    expect(line()).toBe('1 report is outside Milagros. Show Milagros only');
    button('Show Milagros only').click();
    f.detectChanges();
    expect(refs()).toHaveLength(2);
    // Chosen in the page's list: the map opens on it.
    f.componentInstance.picked.set('c');
    f.detectChanges();
    expect(refs()).toHaveLength(3);
    // Every pin in Milagros: nothing is said.
    f.componentInstance.pins.set([pin('a', 'received', 12.2, 123.49)]);
    f.detectChanges();
    expect(line()).toBeUndefined();
  });
});
