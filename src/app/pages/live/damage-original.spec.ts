import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { DamageApi } from '../../core/damage-api';
import { OriginalViewer, OriginalFile, VIEWER_OPENED } from '../../core/original-viewer';
import { until } from '../../../testing/until';
import { DamageOriginal } from './damage-original';

// Tester (14 Dec 2026): "Open original" shows an image (or a file whose type is not known yet) in a pop-up on the page,
// never a new tab; the pop-up itself is covered in pages/image-viewer.spec.ts. I-14/I-15: a PDF opens the portal's
// original viewer (a noopener tab) on the press, then hands it the checked bytes. The viewer protocol itself is covered
// in core/original-viewer.spec.ts.
const person = (id = 'staff'): Person => ({ id, name: 'Synthetic staff', role: 'Test', superAdmin: false, scope: 'lgu', tabs: {} });
const bytes = new TextEncoder().encode('SYNTHETIC ORIGINAL BYTES');
const sha = async () =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
function fakeViewer() {
  const handles: { nonce: string; deliver: ReturnType<typeof vi.fn>; fail: ReturnType<typeof vi.fn> }[] = [];
  const viewer = {
    open: vi.fn(() => {
      const h = { nonce: 'n' + handles.length, deliver: vi.fn((_f: OriginalFile) => {}), fail: vi.fn() };
      handles.push(h);
      return h;
    }),
    revoke: vi.fn(),
  };
  return { viewer, handles };
}
/** `known`: the page passes the saved details before Open is pressed (every page does); else they load on the press. */
async function setup({
  hash,
  mime = 'image/png',
  known = false,
  row = false,
}: { hash?: string; mime?: string; known?: boolean; row?: boolean } = {}) {
  const current = signal(person()),
    signedIn = signal<Person | null>(person()),
    name = mime === 'application/pdf' ? 'synthetic.pdf' : 'synthetic.png',
    meta = { id: 'file-a', original_name: name, mime, size: bytes.length, sha256: hash ?? (await sha()) };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const api = {
    metadata: vi.fn().mockResolvedValue(meta),
    raw: vi.fn(async () => {
      await gate;
      return new Blob([bytes], { type: mime });
    }),
  };
  const { viewer, handles } = fakeViewer();
  TestBed.configureTestingModule({
    imports: [DamageOriginal],
    providers: [
      { provide: AccessService, useValue: { current, signedIn } },
      { provide: DamageApi, useValue: api },
      { provide: OriginalViewer, useValue: viewer },
    ],
  });
  const f = TestBed.createComponent(DamageOriginal);
  f.componentRef.setInput('assessment', 'record-a');
  f.componentRef.setInput('fileId', 'file-a');
  f.componentRef.setInput('context', 'Review');
  f.componentRef.setInput('row', row);
  if (known) f.componentRef.setInput('metadata', { ...meta, available: true, representation: 'original' });
  f.detectChanges();
  await f.whenStable();
  const inspected: { id: string; sha256: string }[] = [];
  f.componentInstance.inspected.subscribe((e) => inspected.push(e));
  const el = f.nativeElement as HTMLElement,
    dialog = () => el.querySelector<HTMLElement>('[role="dialog"]'),
    settle = (ready: () => boolean) => until(ready, () => f.detectChanges());
  return { f, el, page: f.componentInstance, api, current, signedIn, inspected, viewer, handles, release, dialog, settle };
}
let clicked: HTMLAnchorElement[];
const blobUrls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
beforeEach(() => {
  clicked = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this);
  });
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:http://localhost/synthetic'), revokeObjectURL: vi.fn() });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(URL, { createObjectURL: blobUrls.create, revokeObjectURL: blobUrls.revoke });
  document.documentElement.style.overflow = '';
});

describe('DamageOriginal opens an image in a pop-up on the page, not a new tab (tester, 14 Dec 2026)', () => {
  it('shows the pop-up on the press, then the checked image; the file counts as opened only then', async () => {
    const { page, viewer, inspected, release, dialog, settle } = await setup({ known: true }),
      open = vi.spyOn(window, 'open');
    const done = page.inspect('open');
    await settle(() => !!dialog());
    expect(dialog()!.textContent).toContain('Checking the file');
    expect(inspected).toEqual([]);
    release();
    await done;
    await settle(() => !!dialog()!.querySelector('img'));
    expect(dialog()!.querySelector('img')!.getAttribute('src')).toBe('blob:http://localhost/synthetic');
    expect(dialog()!.querySelector('h2')!.textContent).toBe('synthetic.png');
    expect(dialog()!.textContent).toContain('Review · PNG image');
    expect(viewer.open).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
    expect(inspected).toEqual([{ id: 'file-a', sha256: await sha() }]);
  });
  it('opens a file whose type is not known yet in the pop-up too', async () => {
    const { page, viewer, inspected, release, dialog, settle } = await setup();
    const done = page.inspect('open');
    release();
    await done;
    await settle(() => !!dialog()?.querySelector('img'));
    expect(viewer.open).not.toHaveBeenCalled();
    expect(inspected).toHaveLength(1);
  });
  it('offers Download inside the pop-up, under the file’s name', async () => {
    const { page, release, dialog, settle } = await setup({ known: true });
    release();
    await page.inspect('open');
    await settle(() => !!dialog()?.querySelector('a[download]'));
    const a = dialog()!.querySelector<HTMLAnchorElement>('a[download]')!;
    expect(a.download).toBe('synthetic.png');
    expect(a.getAttribute('href')).toBe('blob:http://localhost/synthetic');
  });
  it('closes on Close, revokes the image and gives focus back to Open', async () => {
    const { el, page, release, dialog, settle } = await setup({ known: true });
    release();
    await page.inspect('open');
    await settle(() => !!dialog()?.querySelector('img'));
    dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    await settle(() => !dialog());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/synthetic');
    expect(document.activeElement).toBe(el.querySelector('.wrap button'));
    expect(document.activeElement!.textContent).toContain('Open original synthetic.png');
  });
  it('closing it before the file is on show stops the read, and nothing counts as opened', async () => {
    const { page, inspected, release, dialog, settle } = await setup({ known: true });
    const done = page.inspect('open');
    await settle(() => !!dialog());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(() => !dialog());
    expect(page.busy()).toBe(false);
    release();
    await done;
    expect(inspected).toEqual([]);
    expect(page.done()).toBe(false);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('says in the pop-up why the file could not be shown, and nothing counts as opened', async () => {
    const { page, inspected, release, dialog, settle } = await setup({ hash: '0'.repeat(64), known: true });
    const done = page.inspect('open');
    release();
    await done;
    await settle(() => !!dialog()?.querySelector('[role="alert"]'));
    expect(page.error()).not.toBe('');
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain(page.error());
    expect(dialog()!.querySelector('img')).toBeNull();
    expect(inspected).toEqual([]);
  });
  it('closes and revokes the image when access changes', async () => {
    const { page, current, release, dialog, settle } = await setup({ known: true });
    release();
    await page.inspect('open');
    await settle(() => !!dialog()?.querySelector('img'));
    current.set(person('other-staff'));
    await settle(() => !dialog());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/synthetic');
  });
  it('sends a PDF whose type was not known before to the viewer tab on a further press', async () => {
    const { page, viewer, handles, inspected, release, dialog, settle } = await setup({ mime: 'application/pdf' });
    release();
    await page.inspect('open');
    await settle(() => !!dialog()?.textContent?.includes('This PDF opens in its own tab.'));
    expect(viewer.open).not.toHaveBeenCalled();
    expect(inspected).toEqual([]);
    expect(page.done()).toBe(false);
    Array.from(dialog()!.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Open PDF in a new tab'))!
      .click();
    await settle(() => !dialog());
    expect(viewer.open).toHaveBeenCalledOnce();
    const sent = handles[0].deliver.mock.calls[0][0] as OriginalFile;
    expect(sent.mime).toBe('application/pdf');
    expect(sent.name).toBe('synthetic.pdf');
    expect(page.notice()).toBe(VIEWER_OPENED);
    expect(inspected).toEqual([{ id: 'file-a', sha256: await sha() }]);
  });
});

// Owner (18 Dec 2026): "a list of files they can view, then if a file was selected, a pop up window of the file preview".
describe('DamageOriginal as a line of the Review page’s file list', () => {
  afterEach(() => Reflect.deleteProperty(navigator, 'pdfViewerEnabled'));
  it('opens from the whole line, and reads Opened once the page says so', async () => {
    const { f, el, inspected, release, dialog, settle } = await setup({ known: true, row: true });
    const line = el.querySelector<HTMLButtonElement>('button.open')!;
    expect(line.textContent).toContain('synthetic.png');
    expect(line.textContent).toContain('View');
    release();
    line.click();
    await settle(() => !!dialog()?.querySelector('img'));
    expect(inspected).toHaveLength(1);
    f.componentRef.setInput('opened', true);
    await settle(() => line.textContent!.includes('Opened'));
    dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    await settle(() => !dialog());
    expect(document.activeElement).toBe(line);
  });
  it('shows a PDF in the pop-up where the browser can, and counts it as opened', async () => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true, configurable: true });
    const { el, viewer, inspected, release, dialog, settle } = await setup({ known: true, row: true, mime: 'application/pdf' });
    release();
    el.querySelector<HTMLButtonElement>('button.open')!.click();
    await settle(() => !!dialog()?.querySelector('iframe'));
    expect(dialog()!.querySelector('iframe')!.getAttribute('src')).toBe('blob:http://localhost/synthetic#navpanes=0');
    expect(viewer.open).not.toHaveBeenCalled();
    expect(inspected).toEqual([{ id: 'file-a', sha256: await sha() }]);
  });
  it('opens a PDF in its own tab where the browser cannot', async () => {
    const { el, viewer, inspected, release, dialog, settle } = await setup({ known: true, row: true, mime: 'application/pdf' });
    release();
    el.querySelector<HTMLButtonElement>('button.open')!.click();
    expect(viewer.open).toHaveBeenCalledOnce();
    await settle(() => inspected.length === 1);
    expect(dialog()).toBeNull();
  });
  it('says on the line why the file could not be shown', async () => {
    const { el, page, inspected, release, settle } = await setup({ known: true, row: true, hash: '0'.repeat(64) });
    release();
    await page.inspect('open');
    await settle(() => !!el.querySelector('.line .note.bad'));
    expect(inspected).toEqual([]);
    expect(el.querySelector('.ok')).toBeNull();
  });
});

describe('DamageOriginal opens a PDF in the viewer, never sharing the session (I-14, I-15)', () => {
  const pdf = { mime: 'application/pdf', known: true };
  it('opens the viewer on the press, before the bytes are read, then hands it the checked bytes', async () => {
    const { f, page, viewer, handles, inspected, release } = await setup(pdf),
      open = vi.spyOn(window, 'open');
    const done = page.inspect('open');
    expect(viewer.open).toHaveBeenCalledOnce();
    expect(handles[0].deliver).not.toHaveBeenCalled();
    release();
    await done;
    f.detectChanges();
    const sent = handles[0].deliver.mock.calls[0][0] as OriginalFile;
    expect(sent.mime).toBe('application/pdf');
    expect(sent.name).toBe('synthetic.pdf');
    expect(Array.from(new Uint8Array(sent.bytes))).toEqual(Array.from(bytes));
    expect(open).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(inspected).toEqual([{ id: 'file-a', sha256: await sha() }]);
    expect((f.nativeElement as HTMLElement).textContent).toContain('clears itself when you sign out');
    expect((f.nativeElement as HTMLElement).querySelector('[role="dialog"]')).toBeNull();
  });
  it('tells the viewer the read failed when the bytes do not match their metadata', async () => {
    const { page, handles, inspected, release } = await setup({ ...pdf, hash: '0'.repeat(64) });
    const done = page.inspect('open');
    release();
    await done;
    expect(handles[0].deliver).not.toHaveBeenCalled();
    expect(handles[0].fail).toHaveBeenCalledOnce();
    expect(inspected).toEqual([]);
    expect(page.error()).not.toBe('');
  });
  it('abandons a viewer still waiting for bytes when access changes', async () => {
    const { f, page, current, handles, release } = await setup(pdf);
    const done = page.inspect('open');
    current.set(person('other-staff'));
    f.detectChanges();
    await f.whenStable();
    expect(handles[0].fail).toHaveBeenCalledOnce();
    release();
    await done;
    expect(handles[0].deliver).not.toHaveBeenCalled();
  });
  it('closes the viewer tabs it filled when this record later refuses the person', async () => {
    const { page, api, viewer, handles, release } = await setup(pdf);
    release();
    await page.inspect('open');
    api.metadata.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'No access'));
    await page.inspect('open');
    expect(viewer.revoke).toHaveBeenCalledWith(handles[0].nonce, 'access');
    expect(handles[1].fail).toHaveBeenCalledOnce();
  });
  it('still downloads an image as a named file, without a viewer or the pop-up', async () => {
    const { page, viewer, inspected, release } = await setup({ known: true });
    release();
    await page.inspect('download');
    expect(viewer.open).not.toHaveBeenCalled();
    expect(page.popup()).toBeNull();
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('synthetic.png');
    expect(clicked[0].target).toBe('');
    expect(inspected).toHaveLength(1);
  });
});
