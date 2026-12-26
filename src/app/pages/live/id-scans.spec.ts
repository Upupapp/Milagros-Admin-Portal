import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import { QrReader } from '../../core/qr-reader';
import { until } from '../../../testing/until';
import { LiveIdScans, ScanCheck, ScanResult, ScanRow } from './id-scans';

const me: Person = {
  id: 'synthetic-checker',
  name: 'Synthetic checker',
  role: 'Descriptive title',
  superAdmin: false,
  scope: 'lgu',
  tabs: { 'digital-id': { subs: ['qr-scan-log'], items: { 'Milagros Resident ID': ['View'] } } },
};
/** A made-up compact JWS: it must never reach the screen. */
const TOKEN = 'eyJhbGciOiJFZERTQSIsInR5cCI6Im1pbGFncm9zLWlkK2p3cyJ9.eyJuIjoiTU0tUkVTLTIwMjYtOTAwMSJ9.c3ludGhldGljLXNpZ25hdHVyZQ';
const HOLDER = { number: 'MM-RES-2026-9001', name: 'Sample Resident 04', barangay: 'Tawad', valid_until: '2029-12-14' };
const checked = (result: ScanResult, reason: string | null, holder: ScanCheck['holder'] = HOLDER): ScanCheck => ({
  result,
  reason,
  scan_id: 'scan-new',
  holder,
});
const row = (id: string, at: string, extra: Partial<ScanRow> = {}): ScanRow => ({
  id,
  number: HOLDER.number,
  name: HOLDER.name,
  barangay: HOLDER.barangay,
  result: 'Valid',
  reason: null,
  location: 'MSWDO counter',
  by: 'MSWDO Staff 2',
  at,
  ...extra,
});

function setup(post = vi.fn(), get = vi.fn().mockResolvedValue({ items: [] }), viewing = false) {
  const reader = { camera: vi.fn(), image: vi.fn() };
  TestBed.configureTestingModule({
    imports: [LiveIdScans],
    providers: [
      provideRouter([]),
      { provide: ApiClient, useValue: { get, post } },
      {
        provide: AccessService,
        useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL'), viewingAs: signal(viewing) },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
      { provide: QrReader, useValue: reader },
    ],
  });
  const fixture = TestBed.createComponent(LiveIdScans);
  const el = fixture.nativeElement as HTMLElement;
  const page = fixture.componentInstance;
  const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
  const text = () => (el.textContent ?? '').replace(/\s+/g, ' ');
  const place = (value: string) => {
    const input = el.querySelector<HTMLInputElement>('input[placeholder="MSWDO counter"]')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const upload = (file = new File(['x'], 'qr.png', { type: 'image/png' })) =>
    page.readImage({ target: { files: [file], value: 'selected' } } as unknown as Event);
  const verdict = () => el.querySelector('.verdict');
  const rows = () => Array.from(el.querySelectorAll('tbody tr')).map((r) => r.textContent!.replace(/\s+/g, ' ').trim());
  fixture.detectChanges();
  return { fixture, el, page, reader, get, post, settle, text, place, upload, verdict, rows };
}

describe('QR scan log: Check a Resident ID', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('shows the holder of a valid ID, sends only the code and the place, and never shows the code', async () => {
    const post = vi.fn().mockResolvedValue(checked('Valid', null));
    const s = setup(post);
    s.reader.image.mockResolvedValue(TOKEN);
    s.place('  MSWDO counter ');
    await s.upload();
    await s.settle(() => !!s.verdict());
    expect(post).toHaveBeenCalledExactlyOnceWith('/staff/id-scans/verify', { qr: TOKEN, location: 'MSWDO counter' });
    expect(s.verdict()!.className).toContain('tone-green');
    expect(s.verdict()!.textContent).toContain('Valid');
    const result = s.el.querySelector('.res')!.textContent!.replace(/\s+/g, ' ');
    expect(result).toContain('Sample Resident 04');
    expect(result).toContain('MM-RES-2026-9001');
    expect(result).toContain('Barangay Tawad');
    expect(result).toContain('14 Dec 2029');
    expect(result).toContain('Checked at MSWDO counter');
    expect(result).toContain('Check another');
    // The token is untrusted and private: not in the text, an attribute or a field.
    expect(s.el.innerHTML).not.toContain(TOKEN);
    expect(s.el.innerHTML).not.toContain(TOKEN.split('.')[1]);
    expect(Array.from(s.el.querySelectorAll('input')).some((i) => i.value.includes(TOKEN))).toBe(false);
    // The place is remembered for this person's next check.
    expect(localStorage.getItem('milagros-admin.id-scans.location.synthetic-checker')).toBe('"MSWDO counter"');
  });

  const others: [ScanResult, string | null, string, string][] = [
    ['Expired', 'Expired on 1 Mar 2026', 'tone-gold', 'Expired on 1 Mar 2026'],
    ['Suspended', 'Reported lost by the resident', 'tone-rose', 'Reported lost by the resident'],
    ['Replaced', 'This card was replaced by a newer one', 'tone-slate', 'This card was replaced by a newer one'],
    ['Invalid', 'The signature does not match (edited or forged)', 'tone-rose', 'The code was edited or forged'],
  ];
  for (const [result, reason, tone, plain] of others) {
    it(`shows ${result} with its reason in plain words`, async () => {
      const post = vi.fn().mockResolvedValue(checked(result, reason, result === 'Invalid' ? null : HOLDER));
      const s = setup(post);
      s.reader.image.mockResolvedValue(TOKEN);
      s.place('Barangay Tawad Hall');
      await s.upload();
      await s.settle(() => !!s.verdict());
      expect(s.verdict()!.className).toContain(tone);
      expect(s.verdict()!.querySelector('b')!.textContent).toBe(result);
      expect(s.el.querySelector('.why')!.textContent).toContain(plain);
      if (result === 'Invalid') expect(s.el.querySelector('.res dl')).toBeNull();
      else expect(s.el.querySelector('.res dl')!.textContent).toContain('MM-RES-2026-9001');
      expect(s.el.innerHTML).not.toContain(TOKEN);
    });
  }

  it('says when the scanner itself didn’t load, instead of asking for a sharper photo', async () => {
    const s = setup();
    s.reader.image.mockRejectedValue(new TypeError('Failed to fetch dynamically imported module: https://portal/chunk-A.js'));
    s.place('MSWDO counter');
    await s.upload();
    s.fixture.detectChanges();
    expect(s.text()).toContain("The scanner couldn't load. Check your connection and reload the page.");
    expect(s.text()).not.toContain('No QR code was found');
  });

  it('says plainly when an image has no QR, and sends nothing', async () => {
    const post = vi.fn();
    const s = setup(post);
    s.reader.image.mockRejectedValue(new Error('NotFoundException'));
    s.place('MSWDO counter');
    await s.upload();
    s.fixture.detectChanges();
    expect(s.text()).toContain('No QR code was found in this image.');
    expect(post).not.toHaveBeenCalled();
    // A file that is not a picture is refused before it is read.
    await s.upload(new File(['x'], 'qr.svg', { type: 'image/svg+xml' }));
    s.fixture.detectChanges();
    expect(s.text()).toContain('Choose a PNG, JPEG or WebP image');
    expect(s.reader.image).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it('needs the place first, and names the field when the server refuses it', async () => {
    const post = vi
      .fn()
      .mockRejectedValue(
        new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
          { path: '/location', message: 'Too small: expected string to have >=2 characters' },
        ]),
      );
    const s = setup(post);
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    s.reader.image.mockResolvedValue(TOKEN);
    await s.page.scan();
    await s.upload();
    s.fixture.detectChanges();
    expect(s.el.querySelector('#loc-err')!.textContent).toBe('Checked at: fill this in.');
    expect(s.el.querySelector('input[placeholder="MSWDO counter"]')!.getAttribute('aria-invalid')).toBe('true');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(s.reader.image).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    s.place('X');
    await s.upload();
    s.fixture.detectChanges();
    expect(s.el.querySelector('#loc-err')!.textContent).toBe('Checked at: use at least 2 characters.');
    expect(post).not.toHaveBeenCalled();
    // The page's own check passes; the server still refuses (here, as if the place were too short) and is named.
    s.place('Hall');
    await s.upload();
    await s.settle(() => !!s.el.querySelector('.res .bad'));
    expect(s.el.querySelector('#loc-err')).toBeNull();
    expect(s.el.querySelector('.res .bad')!.textContent).toBe('Some details need fixing. Checked at: use at least 2 characters.');
    expect(s.el.innerHTML).not.toContain(TOKEN);
  });

  it('reads the log again after a check, without filters, so the new check is on top', async () => {
    const older = row('s1', '2026-12-14T01:00:00Z', { result: 'Expired', reason: 'Expired on 1 Mar 2026', location: 'Treasurer’s Office' });
    const newest = row('s2', '2026-12-14T02:30:00Z', { location: 'MSWDO counter', by: 'Synthetic checker' });
    const get = vi
      .fn()
      .mockResolvedValueOnce({ items: [older] })
      .mockResolvedValueOnce({ items: [older] })
      .mockResolvedValue({ items: [older, newest] });
    const post = vi.fn().mockResolvedValue(checked('Valid', null));
    const s = setup(post, get);
    await s.settle(() => s.rows().length === 1);
    expect(s.rows()[0]).toContain('Expired');
    expect(s.rows()[0]).toContain('Brgy. Tawad');
    // A result filter is read on the server.
    const select = s.el.querySelector('select')!;
    select.value = 'Expired';
    select.dispatchEvent(new Event('change'));
    await s.settle(() => get.mock.calls.length === 2);
    expect(get.mock.calls[1][1].query).toEqual({ result: 'Expired', number: undefined });
    s.reader.image.mockResolvedValue(TOKEN);
    s.place('MSWDO counter');
    await s.upload();
    await s.settle(() => s.rows().length === 2);
    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls[2][1].query).toEqual({ result: undefined, number: undefined });
    expect(s.rows()[0]).toContain('MSWDO counter');
    expect(s.rows()[0]).toContain('Synthetic checker');
    expect(s.rows()[1]).toContain('Treasurer’s Office');
    expect(s.el.querySelector('select')!.value).toBe('');
  });

  it('searches the log by the whole resident number', async () => {
    const get = vi.fn().mockResolvedValue({ items: [] });
    const s = setup(vi.fn(), get);
    await s.settle(() => s.text().includes('No Resident IDs checked yet.'));
    const input = s.el.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = ' mm-res-2026-9001 ';
    input.dispatchEvent(new Event('input'));
    s.el.querySelector('form.srch')!.dispatchEvent(new Event('submit'));
    await s.settle(() => get.mock.calls.length === 2);
    expect(get.mock.calls[1][1].query).toEqual({ result: undefined, number: 'MM-RES-2026-9001' });
    await s.settle(() => s.text().includes('No checks of MM-RES-2026-9001.'));
  });

  it('explains a denied or missing camera and offers the photo instead', async () => {
    const s = setup();
    s.place('MSWDO counter');
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    await s.page.scan();
    s.fixture.detectChanges();
    expect(s.text()).toContain('Camera permission was denied. Upload a photo or screenshot of the QR instead.');
    getUserMedia.mockRejectedValue(new DOMException('none', 'NotFoundError'));
    await s.page.scan();
    s.fixture.detectChanges();
    expect(s.text()).toContain('No camera was found.');
    expect(s.page.active()).toBe(false);
    expect(s.post).not.toHaveBeenCalled();
  });

  it('checks one code from the camera, then stops it', async () => {
    const post = vi.fn().mockResolvedValue(checked('Valid', null));
    const s = setup(post);
    s.place('MSWDO counter');
    const stopTrack = vi.fn();
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
    vi.spyOn(s.el.querySelector('video')!, 'play').mockResolvedValue(undefined);
    const stopReader = vi.fn();
    let receive: (text: string) => void = () => {},
      there!: () => void;
    s.reader.camera.mockImplementation((_v: HTMLVideoElement, cb: (text: string) => void) => {
      receive = cb;
      return new Promise((r) => (there = () => r(stopReader)));
    });
    const opening = s.page.scan();
    // 25 Dec 2026: the QR is asked for once the scanner itself is there, not while it is still on its way.
    await s.settle(() => s.text().includes('Getting the scanner ready…'));
    expect(s.text()).not.toContain('Point the camera at one QR.');
    there();
    await opening;
    s.fixture.detectChanges();
    expect(s.text()).toContain('Point the camera at one QR. It will stop after a code is read.');
    expect(s.page.active()).toBe(true);
    receive(TOKEN);
    receive('a second code');
    await s.settle(() => !!s.verdict());
    expect(post).toHaveBeenCalledOnce();
    expect(stopTrack).toHaveBeenCalled();
    expect(stopReader).toHaveBeenCalledOnce();
    expect(s.page.active()).toBe(false);
  });

  it('does not check while viewing the portal as someone else', async () => {
    const s = setup(vi.fn(), undefined, true);
    expect(s.text()).toContain('Stop viewing as Synthetic checker to check an ID.');
    expect(s.el.querySelector('input[placeholder="MSWDO counter"]')).toBeNull();
    await s.page.scan();
    expect(s.post).not.toHaveBeenCalled();
  });
});
