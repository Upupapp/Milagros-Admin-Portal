import { TestBed } from '@angular/core/testing';
import { FamilyRecordCapture } from './family-record-capture';
import { QrReader } from '../core/qr-reader';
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
});
