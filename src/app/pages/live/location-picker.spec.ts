import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LocationPicker, MILAGROS_VIEW, PickedLocation, parseLocation } from './location-picker';
import { ListState } from './live-bits';

@Component({
  imports: [LocationPicker],
  template: `<app-location-picker [lat]="loc().latitude" [lng]="loc().longitude" [source]="loc().location_source" [around]="around()" (changed)="loc.set($event)" />`,
})
class Host {
  readonly loc = signal<PickedLocation>({ latitude: null, longitude: null, location_source: '' });
  readonly around = signal<{ lat: number; lng: number }[]>([]);
}

/**
 * Owner (15 Dec 2026): a center's location is picked, not typed. Pick on map, Use my location, or paste a map link or
 * "lat, long"; Coordinate source is set by how the point was chosen and is never a box to type in.
 */
describe('Location picker (add and edit center)', () => {
  function make() {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const q = <T extends Element = HTMLElement>(sel: string) => el.querySelector<T>(sel);
    const button = (text: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.includes(text))!;
    const paste = (text: string) => {
      const input = q<HTMLInputElement>('input[name=location_paste]')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      f.detectChanges();
    };
    return { f, el, q, button, paste, host: f.componentInstance };
  }

  it('reads coordinates from map links and plain text, and nothing else', () => {
    const google =
      'https://www.google.com/maps/place/Milagros,+Masbate/@12.1967816,123.4875206,11.64z/data=!4m6!3m5!1s0x0:0x0!8m2!3d12.2446462!4d123.5056016';
    expect(parseLocation(google)).toEqual({ lat: 12.2446462, lng: 123.5056016 });
    expect(parseLocation('https://www.google.com/maps/@12.5,123.25,17z')).toEqual({ lat: 12.5, lng: 123.25 });
    expect(parseLocation('https://maps.google.com/?q=12.1,123.2')).toEqual({ lat: 12.1, lng: 123.2 });
    expect(parseLocation('https://www.openstreetmap.org/#map=17/12.3/123.4')).toEqual({ lat: 12.3, lng: 123.4 });
    expect(parseLocation('https://www.openstreetmap.org/?mlat=12.3&mlon=123.4')).toEqual({ lat: 12.3, lng: 123.4 });
    expect(parseLocation(' 12.34567, 123.45678 ')).toEqual({ lat: 12.34567, lng: 123.45678 });
    expect(parseLocation('not a link')).toBeNull();
    expect(parseLocation('95, 123')).toBeNull();
  });

  it('has no Coordinate source box: pasting sets the point and its source, shown beside it', () => {
    const t = make();
    expect(t.q('input[name=location_source]')).toBeNull();
    expect(t.q('.lpnone')!.textContent).toContain('Not set yet');
    t.paste('https://www.google.com/maps/@12.5,123.25,17z');
    expect(t.host.loc()).toEqual({ latitude: 12.5, longitude: 123.25, location_source: 'From a map link' });
    expect(t.q('.lpv')!.textContent).toContain('12.50000, 123.25000');
    expect(t.q('.lpsrc')!.textContent).toBe('From a map link');
    // A pasted point opens the map on it, to check the spot.
    expect(t.q('.lpmap')).not.toBeNull();
    t.paste('12.1, 123.1');
    expect(t.host.loc().location_source).toBe('Typed coordinates');
  });

  it('says so when the pasted text holds no coordinates, and keeps the point', () => {
    const t = make();
    t.paste('12.5, 123.25');
    t.paste('the school near the plaza');
    expect(t.q('.hint.warn')!.textContent).toContain("doesn't hold coordinates");
    expect(t.host.loc().latitude).toBe(12.5);
  });

  it('opens on the whole town when nothing is set, and over saved centers when there are some', () => {
    const t = make();
    t.button('Pick on map').click();
    t.f.detectChanges();
    expect(t.q('.lpmap')).not.toBeNull();
    const tiles = () => [...t.el.querySelectorAll('.lpmap image')].map((i) => i.getAttribute('href')!);
    expect(tiles().every((u) => u.startsWith(`https://tile.openstreetmap.org/${MILAGROS_VIEW.zoom}/`))).toBe(true);
    t.button('Close map').click();
    t.host.around.set([
      { lat: 12.2, lng: 123.5 },
      { lat: 12.21, lng: 123.51 },
    ]);
    t.f.detectChanges();
    t.button('Pick on map').click();
    t.f.detectChanges();
    expect(t.el.querySelectorAll('.lpo').length).toBe(2);
    expect(tiles()[0]).not.toContain(`/${MILAGROS_VIEW.zoom}/`);
  });

  it('a click on the map drops the pin there; the × removes the point', () => {
    const t = make();
    t.button('Pick on map').click();
    t.f.detectChanges();
    const svg = t.q<SVGSVGElement>('.lpmap svg')!;
    svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 768, height: 300, right: 768, bottom: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const at = (type: string) => svg.dispatchEvent(new PointerEvent(type, { clientX: 384, clientY: 150, pointerId: 1, bubbles: true }));
    at('pointerdown');
    at('pointerup');
    t.f.detectChanges();
    // The middle of the map is the view's own centre.
    expect(t.host.loc().latitude).toBeCloseTo(MILAGROS_VIEW.lat, 4);
    expect(t.host.loc().longitude).toBeCloseTo(MILAGROS_VIEW.lng, 4);
    expect(t.host.loc().location_source).toBe('Picked on the map');
    expect(t.q('.lppin')).not.toBeNull();
    t.q<HTMLButtonElement>('.lpx')!.click();
    t.f.detectChanges();
    expect(t.host.loc()).toEqual({ latitude: null, longitude: null, location_source: '' });
    expect(t.q('.lppin')).toBeNull();
  });
});

@Component({
  imports: [ListState],
  template: `<app-list-state [count]="0" [empty]="'No center profiles yet'" [icon]="'building'" [hint]="hint()" />`,
})
class EmptyHost {
  readonly hint = signal('Centers added under Center profiles show up here.');
}

/** Owner (15 Dec 2026): an empty list is a white card with an icon, a short title and a smaller line, never a grey box. */
describe('Empty list card', () => {
  it('shows the icon, the title and the hint', () => {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(EmptyHost);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.state.none app-icon')).not.toBeNull();
    expect(el.querySelector('.state.none b')!.textContent).toBe('No center profiles yet');
    expect(el.querySelector('.state.none span:not(.ic)')!.textContent).toContain('Center profiles show up here');
    f.componentInstance.hint.set('');
    f.detectChanges();
    expect(el.querySelector('.state.none p span')).toBeNull();
  });
});
