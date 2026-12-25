import { TestBed } from '@angular/core/testing';
import { FamilyRecordCapture } from './family-record-capture';
import { QrReader } from '../core/qr-reader';
import { until } from '../../testing/until';
async function setup() {
  const reader = { camera: vi.fn(), image: vi.fn() };
  TestBed.configureTestingModule({ imports: [FamilyRecordCapture], providers: [{ provide: QrReader, useValue: reader }] });
  const fixture = TestBed.createComponent(FamilyRecordCapture);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance, reader, decoded: vi.spyOn(fixture.componentInstance.decoded, 'emit') };
}
const event = () =>
  ({ target: { files: [new File(['synthetic'], 'reference.png', { type: 'image/png' })], value: 'chosen' } }) as unknown as Event;
describe('family record local capture privacy', () => {
  afterEach(() => vi.restoreAllMocks());
  it('discards a delayed image when office/privacy context changes', async () => {
    const x = await setup();
    let resolve!: (v: string) => void;
    x.reader.image.mockReturnValue(new Promise<string>((r) => (resolve = r)));
    const pending = x.page.readImage(event());
    x.fixture.componentRef.setInput('context', 'different-office');
    x.fixture.detectChanges();
    resolve('MLG-EVAC-FAMILY1:00000000-0000-4000-8000-000000000001');
    await pending;
    expect(x.decoded).not.toHaveBeenCalled();
    expect(x.page.working()).toBe(false);
  });
  it('leaves purpose validation and explicit lookup to the parent after local decoding', async () => {
    const x = await setup();
    x.reader.image.mockResolvedValue('MLG-EVAC-FAMILY1:00000000-0000-4000-8000-000000000001');
    await x.page.readImage(event());
    expect(x.decoded).toHaveBeenCalledOnce();
    expect(x.page.message()).toContain('explicitly');
  });
  it('offers a readable/manual alternative after denied camera permission', async () => {
    const x = await setup();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')) },
    });
    await x.page.start();
    expect(x.page.message()).toContain('permission was denied');
    expect(x.decoded).not.toHaveBeenCalled();
  });
  it('asks for the QR only once the scanner itself is there (25 Dec 2026)', async () => {
    const x = await setup();
    const stream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    for (const compact of [false, true]) {
      x.fixture.componentRef.setInput('compact', compact);
      x.fixture.detectChanges();
      let there!: (stop: () => void) => void;
      x.reader.camera.mockReturnValue(new Promise((r) => (there = r)));
      const says = () => x.fixture.nativeElement.querySelector('p[role="status"]')?.textContent.trim() ?? '',
        starting = x.page.start();
      await until(
        () => x.page.active(),
        () => x.fixture.detectChanges(),
      );
      x.fixture.detectChanges();
      expect(says()).toBe('Getting the scanner ready…');
      there(vi.fn());
      await starting;
      x.fixture.detectChanges();
      expect(says()).toContain('Point the camera at one QR.');
      x.page.stop();
    }
  });
  it('says when the scanner itself didn’t load, instead of asking for a clearer picture', async () => {
    const x = await setup();
    x.reader.image.mockRejectedValue(new TypeError('Failed to fetch dynamically imported module: https://portal/chunk-A.js'));
    await x.page.readImage(event());
    expect(x.page.message()).toBe(
      "The scanner couldn't load. Type a name in Find the family, or check your connection and reload the page.",
    );
  });
  it('as two buttons beside the lookup box: Scan QR opens the camera, QR image opens the device picker', async () => {
    const x = await setup();
    x.fixture.componentRef.setInput('compact', true);
    x.fixture.detectChanges();
    const el = x.fixture.nativeElement as HTMLElement;
    expect(el.classList).toContain('compact');
    expect(el.querySelector('section.card')).toBeNull();
    const [scan, image] = Array.from(el.querySelectorAll('button')) as HTMLButtonElement[];
    expect([scan.textContent, image.textContent]).toEqual(['Scan QR', 'QR image']);
    const file = el.querySelector('input[type="file"]') as HTMLInputElement;
    expect(file.hidden).toBe(true);
    const picked = vi.spyOn(file, 'click').mockImplementation(() => {});
    image.click();
    expect(picked).toHaveBeenCalledOnce();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')) },
    });
    scan.click();
    await until(
      () => x.page.message().includes('permission was denied'),
      () => x.fixture.detectChanges(),
    );
    expect((el.querySelector('.extra') as HTMLElement).hidden).toBe(false);
    expect(el.querySelector('.extra')!.textContent).toContain('permission was denied');
    x.reader.image.mockResolvedValue('MLG-EVAC-FAMILY1:00000000-0000-4000-8000-000000000001');
    await x.page.readImage(event());
    expect(x.decoded).toHaveBeenCalledOnce();
  });
});
