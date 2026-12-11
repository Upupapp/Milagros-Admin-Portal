import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CommandApi } from '../../core/command-api';
import { OriginalViewer, OriginalFile } from '../../core/original-viewer';
import { CommandOriginal } from './command-original';

// I-14/I-15: "Open original" opens the portal's original viewer (a noopener tab) on the press, then hands it the
// checked bytes. The viewer protocol itself is covered in core/original-viewer.spec.ts.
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
async function setup(hash?: string) {
  const current = signal(person()),
    meta = { id: 'file-a', original_name: 'synthetic.png', mime: 'image/png', size: bytes.length, sha256: hash ?? (await sha()) };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const api = {
    metadata: vi.fn().mockResolvedValue(meta),
    raw: vi.fn(async () => {
      await gate;
      return new Blob([bytes], { type: 'image/png' });
    }),
  };
  const { viewer, handles } = fakeViewer();
  TestBed.configureTestingModule({
    imports: [CommandOriginal],
    providers: [
      { provide: AccessService, useValue: { current } },
      { provide: CommandApi, useValue: api },
      { provide: OriginalViewer, useValue: viewer },
    ],
  });
  const f = TestBed.createComponent(CommandOriginal);
  f.componentRef.setInput('incident', 'record-a');
  f.componentRef.setInput('fileId', 'file-a');
  f.componentRef.setInput('context', 'Review');
  f.detectChanges();
  await f.whenStable();
  const inspected: { id: string; sha256: string }[] = [];
  f.componentInstance.inspected.subscribe((e) => inspected.push(e));
  return { f, page: f.componentInstance, api, current, inspected, viewer, handles, release };
}
describe('CommandOriginal opens originals in the viewer, never sharing the session (I-14, I-15)', () => {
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
  });
  it('opens the viewer on the press, before the bytes are read, then hands it the checked bytes', async () => {
    const { f, page, viewer, handles, inspected, release } = await setup(),
      open = vi.spyOn(window, 'open');
    const done = page.inspect('open');
    expect(viewer.open).toHaveBeenCalledOnce();
    expect(handles[0].deliver).not.toHaveBeenCalled();
    release();
    await done;
    f.detectChanges();
    const sent = handles[0].deliver.mock.calls[0][0] as OriginalFile;
    expect(sent.mime).toBe('image/png');
    expect(sent.name).toBe('synthetic.png');
    expect(Array.from(new Uint8Array(sent.bytes))).toEqual(Array.from(bytes));
    expect(open).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(inspected).toEqual([{ id: 'file-a', sha256: await sha() }]);
    expect((f.nativeElement as HTMLElement).textContent).toContain('clears itself when you sign out');
  });
  it('tells the viewer the read failed when the bytes do not match their metadata', async () => {
    const { page, handles, inspected, release } = await setup('0'.repeat(64));
    const done = page.inspect('open');
    release();
    await done;
    expect(handles[0].deliver).not.toHaveBeenCalled();
    expect(handles[0].fail).toHaveBeenCalledOnce();
    expect(inspected).toEqual([]);
    expect(page.error()).not.toBe('');
  });
  it('abandons a viewer still waiting for bytes when access changes', async () => {
    const { f, page, current, handles, release } = await setup();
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
    const { page, api, viewer, handles, release } = await setup();
    release();
    await page.inspect('open');
    api.metadata.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'No access'));
    await page.inspect('open');
    expect(viewer.revoke).toHaveBeenCalledWith(handles[0].nonce, 'access');
    expect(handles[1].fail).toHaveBeenCalledOnce();
  });
  it('still downloads as a named file, without a viewer', async () => {
    const { page, viewer, inspected, release } = await setup();
    release();
    await page.inspect('download');
    expect(viewer.open).not.toHaveBeenCalled();
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('synthetic.png');
    expect(clicked[0].target).toBe('');
    expect(inspected).toHaveLength(1);
  });
});

describe('CommandOriginal says a file’s type and size in words (E2E 10 Dec 2026)', () => {
  it('reads "PNG image · 1.2 MB", never a MIME type or a count of bytes', async () => {
    const { f } = await setup();
    f.componentRef.setInput('metadata', {
      id: 'file-a',
      original_name: 'synthetic.png',
      mime: 'image/png',
      size: 1258291,
      sha256: 'x',
      available: true,
      representation: 'original',
    });
    f.detectChanges();
    const t = (f.nativeElement as HTMLElement).textContent!;
    expect(t).toContain('synthetic.png · PNG image · 1.2 MB');
    expect(t).not.toContain('bytes');
    expect(t).not.toContain('image/png');
  });
});

describe('CommandOriginal says plainly what was checked and what comes next (E2E 11 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());
  it('says the file was opened and checked, then names the review tick when the page gives it', async () => {
    const { f, page, release } = await setup();
    f.componentRef.setInput(
      'next',
      'When you have opened each proof file, tick “I opened and reviewed the closure proof” under Your review.',
    );
    f.detectChanges();
    release();
    await page.inspect('open');
    f.detectChanges();
    const t = (f.nativeElement as HTMLElement).textContent!;
    expect(t).toContain(
      'File opened and checked: it is the file that was uploaded. When you have opened each proof file, tick “I opened and reviewed the closure proof” under Your review.',
    );
    expect(t).not.toContain('separate step');
  });
  it('says an older-app copy is a copy, and adds nothing when no step follows', async () => {
    const { f, page } = await setup();
    expect(page.doneText()).toBe('File opened and checked: it is the file that was uploaded.');
    f.componentRef.setInput('metadata', {
      id: 'file-a',
      original_name: 'synthetic.png',
      mime: 'image/png',
      size: 10,
      sha256: 'x',
      available: true,
      representation: 'legacy_normalized_copy',
    });
    expect(page.doneText()).toBe('File opened and checked. It is the older app’s copy, not the original.');
  });
});
