import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { until } from '../../../testing/until';
import { CentresMap, MapCentre } from './centres-map';

/** L14 (24 Dec 2026): the Map view's Check in opens on the chosen center, only where the list view offers it. */
describe('Centers board map: Check in', () => {
  const centre = (id: string, name: string, canCheck: boolean): MapCentre => ({
    id,
    name,
    barangay: 'Tawad',
    status: 'Open',
    tone: 'green',
    lat: null,
    lng: null,
    inside: '12',
    ofShort: '/ 100',
    usedPct: 12,
    heldPct: 0,
    band: 'green',
    counted: 'Readiness approved',
    sub: '1 family · 0 places held for arrivals',
    setup: '',
    canCheck,
  });

  it('opens check-in on the chosen center, and offers none where the center can’t take people', async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [CentresMap],
      providers: [provideRouter([]), { provide: AccessService, useValue: { current: signal({ id: 'map-test' }) } }],
    });
    const f = TestBed.createComponent(CentresMap);
    f.componentRef.setInput('centres', [centre('c1', 'TEST Center One', true), centre('c2', 'TEST Center Two', false)]);
    f.componentRef.setInput('checkInLink', '/sakuna/evacuee-monitoring/checkin');
    const el = f.nativeElement as HTMLElement;
    const checkIn = () => Array.from(el.querySelectorAll('.macts a')).find((a) => a.textContent!.trim() === 'Check in') ?? null;
    await until(
      () => !!checkIn(),
      () => f.detectChanges(),
    );
    expect(checkIn()!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/checkin?center=c1');
    // The second center is chosen: it can't take people, so only Open center is offered.
    (el.querySelectorAll('.mpick')[1] as HTMLButtonElement).click();
    await until(
      () => el.querySelector('.mrow.on b')?.textContent === 'TEST Center Two',
      () => f.detectChanges(),
    );
    expect(checkIn()).toBeNull();
    expect(Array.from(el.querySelectorAll('.macts a')).map((a) => a.textContent!.trim())).toEqual(['Open center']);
  });
});
