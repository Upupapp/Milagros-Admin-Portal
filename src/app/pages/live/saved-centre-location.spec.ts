import { TestBed } from '@angular/core/testing';
import { SavedCentreLocationView, SavedCentreLocation } from './saved-centre-location';
const point: SavedCentreLocation = {
  id: 'synthetic',
  version: 1,
  name: 'Synthetic center',
  address: 'Synthetic address',
  latitude: 0,
  longitude: 0,
  reported_status: 'Standby',
};
async function setup(c = point, allowed = true) {
  TestBed.configureTestingModule({ imports: [SavedCentreLocationView] });
  const f = TestBed.createComponent(SavedCentreLocationView);
  f.componentRef.setInput('centre', c);
  f.componentRef.setInput('externalAllowed', allowed);
  f.detectChanges();
  await f.whenStable();
  return f;
}
describe('saved supplied center destination', () => {
  it('plots valid zero coordinates without loading external tiles or launching navigation', async () => {
    const f = await setup(),
      p = f.componentInstance;
    expect(p.validPoint()).toBe(true);
    expect(p.tiles()).toEqual([]);
    expect(p.directionsUrl()).toBeNull();
    expect(f.nativeElement.querySelector('image')).toBeNull();
    expect(f.nativeElement.textContent).toContain('not confirmed on site');
  });
  it('requires deliberate consent and encodes the exact destination without an inferred origin', async () => {
    const f = await setup(),
      p = f.componentInstance;
    p.consent.set(true);
    f.detectChanges();
    const url = new URL(p.directionsUrl()!);
    expect(url.hostname).toBe('www.google.com');
    expect(url.searchParams.get('destination')).toBe('0,0');
    expect(url.searchParams.has('origin')).toBe(false);
    expect(f.nativeElement.textContent).toContain('Get external directions');
  });
  it.each([
    { ...point, latitude: null },
    { ...point, longitude: null },
    { ...point, latitude: NaN },
    { ...point, longitude: 181 },
  ])('withholds a malformed or incomplete point and all destination links', async (c) => {
    const f = await setup(c),
      p = f.componentInstance;
    p.consent.set(true);
    p.loadProvider();
    expect(p.validPoint()).toBe(false);
    expect(p.directionsUrl()).toBeNull();
    expect(p.tiles()).toEqual([]);
  });
  it('does not shift valid polar coordinates into the basemap', async () => {
    const f = await setup({ ...point, latitude: 90 });
    expect(f.componentInstance.validPoint()).toBe(true);
    expect(f.componentInstance.plottable()).toBe(false);
    f.componentInstance.loadProvider();
    expect(f.componentInstance.tiles()).toEqual([]);
  });
  it('clears consent, loaded tiles and late tile callbacks when the record or lease changes', async () => {
    const f = await setup(),
      p = f.componentInstance;
    p.consent.set(true);
    p.loadProvider();
    const t = p.tiles()[0];
    f.componentRef.setInput('centre', { ...point, version: 2, longitude: 1 });
    f.detectChanges();
    await f.whenStable();
    p.tileResult(t.key, t.epoch, true);
    expect(p.consent()).toBe(false);
    expect(p.enabled()).toBe(false);
    expect(p.loaded()).toEqual([]);
    p.consent.set(true);
    f.componentRef.setInput('externalAllowed', false);
    f.detectChanges();
    await f.whenStable();
    expect(p.consent()).toBe(false);
    expect(p.directionsUrl()).toBeNull();
  });
  it('withholds directions to a reported closed center even with consent', async () => {
    const f = await setup({ ...point, reported_status: 'Closed' });
    f.componentInstance.consent.set(true);
    expect(f.componentInstance.directionsUrl()).toBeNull();
    expect(f.nativeElement.textContent).toContain('Reported closed');
  });
  it('keeps numeric destination usable after basemap failure without claiming loaded imagery', async () => {
    const f = await setup(),
      p = f.componentInstance;
    p.loadProvider();
    const t = p.tiles()[0];
    p.tileResult(t.key, t.epoch, false);
    expect(p.providerState()).toContain('unavailable');
    p.consent.set(true);
    expect(new URL(p.mapUrl()!).searchParams.get('query')).toBe('0,0');
  });
});
describe('external map handoff never shares the session (I-5)', () => {
  /** The links the page clicked to open a tab; nothing is navigated in the test. */
  function links() {
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    return clicked;
  }
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it('rechecks, then opens only the exact destination through a noopener link and never window.open', async () => {
    const f = await setup(),
      p = f.componentInstance,
      clicked = links(),
      open = vi.spyOn(window, 'open');
    f.componentRef.setInput('recheck', async () => true);
    p.consent.set(true);
    await p.openExternal(true);
    expect(open).not.toHaveBeenCalled();
    expect(clicked).toHaveLength(1);
    expect(clicked[0].target).toBe('_blank');
    expect(clicked[0].rel).toBe('noopener noreferrer');
    expect(new URL(clicked[0].href).searchParams.get('destination')).toBe('0,0');
    expect(clicked[0].isConnected).toBe(false);
    expect(p.handoffNotice()).toContain('If nothing opened');
  });
  it('opens nothing when the destination changed or could not be checked', async () => {
    const f = await setup(),
      p = f.componentInstance,
      clicked = links(),
      open = vi.spyOn(window, 'open');
    f.componentRef.setInput('recheck', async () => false);
    p.consent.set(true);
    await p.openExternal(true);
    expect(p.consent()).toBe(false);
    expect(p.handoffNotice()).toContain('Destination changed');
    f.componentRef.setInput('recheck', async () => {
      throw new Error('offline');
    });
    p.consent.set(true);
    await expect(p.openExternal(false)).resolves.toBeUndefined();
    expect(p.handoffNotice()).toContain('could not be checked');
    expect(p.checking()).toBe(false);
    expect(clicked).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });
  it('after a slow check asks for another press and opens the checked destination on it without checking again', async () => {
    const f = await setup(),
      p = f.componentInstance,
      clicked = links(),
      recheck = vi.fn(async () => true);
    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: false } });
    f.componentRef.setInput('recheck', recheck);
    p.consent.set(true);
    await p.openExternal(false);
    expect(clicked).toEqual([]);
    expect(p.handoffNotice()).toContain('press the same button again');
    await p.openExternal(false);
    expect(recheck).toHaveBeenCalledOnce();
    expect(clicked).toHaveLength(1);
    expect(new URL(clicked[0].href).searchParams.get('query')).toBe('0,0');
  });
  it('does not reuse a checked destination after the record changes', async () => {
    const f = await setup(),
      p = f.componentInstance,
      clicked = links(),
      recheck = vi.fn(async () => true);
    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: false } });
    f.componentRef.setInput('recheck', recheck);
    p.consent.set(true);
    await p.openExternal(false);
    f.componentRef.setInput('centre', { ...point, version: 2 });
    f.detectChanges();
    await f.whenStable();
    p.consent.set(true);
    await p.openExternal(false);
    expect(recheck).toHaveBeenCalledTimes(2);
    expect(clicked).toEqual([]);
  });
});
