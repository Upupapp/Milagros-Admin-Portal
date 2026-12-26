import { TestBed } from '@angular/core/testing';
import { ReliefQrCapture } from './relief-qr-capture';
import { QrReader } from '../core/qr-reader';
import { until } from '../../testing/until';

async function setup() {
  const reader = { camera: vi.fn(), image: vi.fn() };
  TestBed.configureTestingModule({ imports: [ReliefQrCapture], providers: [{ provide: QrReader, useValue: reader }] });
  const fixture = TestBed.createComponent(ReliefQrCapture);
  fixture.detectChanges();
  const stop = vi.fn(),
    stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.spyOn(fixture.nativeElement.querySelector('video'), 'play').mockResolvedValue(undefined);
  const decoded = vi.spyOn(fixture.componentInstance.decoded, 'emit');
  return { fixture, page: fixture.componentInstance, reader, getUserMedia, stop, stream, decoded };
}
const RELIEF_CODE = 'MLG-RD1.11111111-1111-4111-8111-111111111111';
function imageEvent(file: File) {
  return { target: { files: [file], value: 'selected' } } as unknown as Event;
}
describe('Local relief QR capture', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });
  it('reports denied camera permission with a readable-code alternative', async () => {
    const x = await setup();
    x.getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    await x.page.start();
    expect(x.page.message()).toContain('permission was denied');
    expect(x.page.active()).toBe(false);
    expect(x.decoded).not.toHaveBeenCalled();
  });
  it('stops all camera tracks and decoder after a single decoded reference, without an API command', async () => {
    const x = await setup(),
      stopReader = vi.fn();
    let receive: (s: string) => void = () => {};
    x.reader.camera.mockImplementation(async (_v, cb) => {
      receive = cb;
      return stopReader;
    });
    await x.page.start();
    expect(x.page.active()).toBe(true);
    receive(RELIEF_CODE);
    receive('MLG-RD1.22222222-2222-4222-8222-222222222222');
    expect(x.decoded).toHaveBeenCalledExactlyOnceWith(RELIEF_CODE);
    expect(x.stop).toHaveBeenCalled();
    expect(stopReader).toHaveBeenCalledOnce();
  });
  it('closes a late camera stream after staff cancel while permission is pending', async () => {
    const x = await setup();
    let resolve!: (s: MediaStream) => void;
    x.getUserMedia.mockReturnValue(new Promise<MediaStream>((r) => (resolve = r)));
    const pending = x.page.start();
    x.page.stop();
    resolve(x.stream);
    await pending;
    expect(x.stop).toHaveBeenCalled();
    expect(x.reader.camera).not.toHaveBeenCalled();
    expect(x.page.active()).toBe(false);
  });
  it('drops late image results after access is disabled', async () => {
    const x = await setup();
    let resolve!: (s: string) => void;
    x.reader.image.mockReturnValue(new Promise<string>((r) => (resolve = r)));
    const pending = x.page.readImage(imageEvent(new File(['x'], 'qr.png', { type: 'image/png' })));
    x.fixture.componentRef.setInput('disabled', true);
    x.fixture.detectChanges();
    resolve('private reference');
    await pending;
    expect(x.decoded).not.toHaveBeenCalled();
    expect(x.page.working()).toBe(false);
  });
  it('keeps file decoding local and explains unreadable or unsupported files', async () => {
    const x = await setup();
    await x.page.readImage(imageEvent(new File(['x'], 'bad.svg', { type: 'image/svg+xml' })));
    expect(x.reader.image).not.toHaveBeenCalled();
    expect(x.page.message()).toContain('PNG');
    x.reader.image.mockRejectedValue(new Error('not found'));
    await x.page.readImage(imageEvent(new File(['x'], 'qr.png', { type: 'image/png' })));
    expect(x.page.message()).toContain('No readable QR');
    expect(x.decoded).not.toHaveBeenCalled();
  });
  it('asks for the QR only once the scanner itself is there (25 Dec 2026)', async () => {
    const x = await setup(),
      says = () => x.fixture.nativeElement.querySelector('.hint[role="status"]')?.textContent.trim();
    let there!: (stop: () => void) => void;
    x.reader.camera.mockReturnValue(new Promise((r) => (there = r)));
    const starting = x.page.start();
    await until(
      () => !!says(),
      () => x.fixture.detectChanges(),
    );
    expect(says()).toBe('Getting the scanner ready…');
    there(vi.fn());
    await starting;
    x.fixture.detectChanges();
    expect(says()).toBe('Point the camera at one QR. It will stop after a code is read.');
  });
  it('a scanner that didn’t load is not the camera’s fault nor the picture’s: staff type the code instead', async () => {
    const x = await setup(),
      dropped = new TypeError('Failed to fetch dynamically imported module: https://portal/chunk-A.js');
    const says = "The scanner couldn't load. Type the code under the relief QR, or check your connection and reload the page.";
    x.reader.camera.mockRejectedValue(dropped);
    await x.page.start();
    expect(x.page.message()).toBe(says);
    expect(x.page.active()).toBe(false);
    expect(x.stop).toHaveBeenCalled();
    x.page.message.set('');
    x.reader.image.mockRejectedValue(dropped);
    await x.page.readImage(imageEvent(new File(['x'], 'qr.png', { type: 'image/png' })));
    expect(x.page.message()).toBe(says);
    // Any other camera fault still reads as one.
    x.reader.camera.mockRejectedValue(new Error('in use'));
    await x.page.start();
    expect(x.page.message()).toContain('Camera could not start');
  });
  it('a family QR, a Resident ID or any other QR is named at once, with what to do, and never reads as being looked up', async () => {
    const x = await setup(),
      next = ' Ask the family to show the relief QR in their app, or find them under Ready to hand out.',
      file = () => imageEvent(new File(['x'], 'qr.png', { type: 'image/png' }));
    x.fixture.componentRef.setInput('ready', true);
    for (const [text, what] of [
      ['MLG-EVAC-FAMILY1:11111111-1111-4111-8111-111111111111', 'This is the family’s QR for check-in at a center, not their relief QR.'],
      ['eyJhbGciOiJFZERTQSJ9.eyJuIjoic2FtcGxlIn0.c2FtcGxl', 'This is a Resident ID, not the relief QR.'],
      ['https://example.com/menu', 'This is not a relief QR.'],
    ]) {
      x.reader.image.mockResolvedValue(text);
      await x.page.readImage(file());
      expect(x.page.message()).toBe(what + next);
    }
    x.reader.image.mockResolvedValue(RELIEF_CODE);
    await x.page.readImage(file());
    expect(x.page.message()).toBe('Code read. Looking up the family.');
    // Nothing to look up in the first three; the page only closes the family it had open.
    expect(x.decoded.mock.calls).toEqual([[''], [''], [''], [RELIEF_CODE]]);
  });
  it('stops a decoder that finishes opening after its first result or destruction', async () => {
    const x = await setup(),
      stopReader = vi.fn();
    x.reader.camera.mockImplementation(async (_v, cb) => {
      cb(RELIEF_CODE);
      return stopReader;
    });
    await x.page.start();
    expect(stopReader).toHaveBeenCalledOnce();
    expect(x.page.active()).toBe(false);
    expect(x.decoded).toHaveBeenCalledExactlyOnceWith(RELIEF_CODE);
    x.fixture.destroy();
  });
});
