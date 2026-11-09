import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../core/api-client';
import { FILE_COPY, FilesApi, FileMeta } from '../../core/files-api';
import { OriginalFile, OriginalViewer } from '../../core/original-viewer';
import { until } from '../../../testing/until';
import { BLOB_KEEP_MS, RequestFiles } from './request-files';

const IMG = 'a0000000-0000-4000-8000-000000000001';
const PDF = 'a0000000-0000-4000-8000-000000000002';
const ZIP = 'a0000000-0000-4000-8000-000000000003';
const META: Record<string, FileMeta> = {
  [IMG]: { id: IMG, purpose: 'requirement', mime: 'image/jpeg', size: 86_016, original_name: 'Synthetic sample ID.jpg' },
  [PDF]: { id: PDF, purpose: 'requirement', mime: 'application/pdf', size: 1_258_291, original_name: 'Synthetic indigency.pdf' },
  [ZIP]: { id: ZIP, purpose: 'requirement', mime: 'application/octet-stream', size: 512, original_name: null },
};

@Component({
  imports: [RequestFiles],
  template: `@if (show()) { <app-request-files [fileIds]="ids()" requirement="One (1) valid government-issued ID" /> }`,
})
class Host {
  readonly ids = signal<string[]>([]);
  readonly show = signal(true);
}

function setup(ids: string[], opts: { sample?: boolean; meta?: (id: string) => Promise<FileMeta> } = {}) {
  const files = {
    sample: !!opts.sample,
    meta: vi.fn(opts.meta ?? (async (id: string) => META[id])),
    // The server's type is left off on purpose: a PDF must still reach the tab as application/pdf.
    bytes: vi.fn(async (id: string) => new Blob(['SAMPLE DOCUMENT'], { type: META[id]?.mime === 'image/jpeg' ? 'image/jpeg' : '' })),
  };
  // The original viewer (I-15) is faked here: its handshake is covered in core/original-viewer.spec.ts.
  const handles: { nonce: string; deliver: ReturnType<typeof vi.fn>; fail: ReturnType<typeof vi.fn> }[] = [];
  const viewer = { open: vi.fn(() => { const h = { nonce: 'n' + handles.length, deliver: vi.fn((_f: OriginalFile) => {}), fail: vi.fn() }; handles.push(h); return h; }) };
  TestBed.configureTestingModule({ providers: [{ provide: FilesApi, useValue: files }, { provide: OriginalViewer, useValue: viewer }] });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.ids.set(ids);
  fixture.detectChanges();
  document.body.appendChild(fixture.nativeElement);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const button = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, el, files, tick, button, viewer, handles };
}

const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => (resolve = r)); return { promise, resolve }; };

describe('request files', () => {
  let made: { url: string; type: string }[];
  let revoked: string[];
  let anchors: { href: string; target: string; rel: string; download: string }[];
  let open: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    made = [];
    revoked = [];
    anchors = [];
    let i = 0;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: vi.fn((b: Blob) => { const url = 'blob:http://localhost/synthetic-' + ++i; made.push({ url, type: b.type }); return url; }),
      revokeObjectURL: vi.fn((u: string) => revoked.push(u)),
    }));
    open = vi.fn(() => null);
    vi.stubGlobal('open', open);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      anchors.push({ href: this.getAttribute('href') ?? '', target: this.target, rel: this.rel, download: this.download });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('lists each file with name, type and size, and fetches nothing until asked', async () => {
    const { el, files, tick } = setup([IMG, PDF, ZIP]);
    await until(() => el.textContent!.includes('Synthetic indigency.pdf') && el.textContent!.includes('Attachment 3'), tick);
    expect(el.textContent).toContain('Synthetic sample ID.jpg');
    expect(el.textContent).toContain('JPEG image · 84 KB');
    expect(el.textContent).toContain('PDF · 1.2 MB');
    expect(el.textContent).toContain('application/octet-stream · 512 B');
    expect([...el.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Preview', 'Open PDF', 'Download']);
    expect(files.meta.mock.calls.map((c) => c[0])).toEqual([IMG, PDF, ZIP]);
    expect(files.bytes).not.toHaveBeenCalled();
  });

  it('names each button with its file, and says the PDF opens in a new tab', async () => {
    const { el, tick, button } = setup([IMG, PDF, ZIP]);
    await until(() => !!button('Download'), tick);
    expect([...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Preview Synthetic sample ID.jpg',
      'Open PDF Synthetic indigency.pdf (opens in a new tab)',
      'Download Attachment 3',
    ]);
  });

  it('says so when the requirement has no file', () => {
    const { el } = setup([]);
    expect(el.textContent).toContain('No file uploaded for this requirement.');
  });

  it('previews an image inline from memory, tied to its button, and asks for a new link each time', async () => {
    const { el, files, tick, button } = setup([IMG]);
    await until(() => !!button('Preview'), tick);
    const b = button('Preview')!;
    expect(b.getAttribute('aria-expanded')).toBe('false');
    b.click();
    await until(() => !!el.querySelector('img.preview'), tick);
    const img = el.querySelector('img.preview') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(made[0].url);
    expect(img.alt).toBe('Preview of Synthetic sample ID.jpg');
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(b.getAttribute('aria-controls')).toBe(img.id);
    expect(b.getAttribute('aria-label')).toBe('Hide preview of Synthetic sample ID.jpg');
    expect(files.bytes).toHaveBeenCalledTimes(1);
    button('Hide preview')!.click();
    tick();
    expect(el.querySelector('img.preview')).toBeNull();
    expect(revoked).toEqual([made[0].url]);
    button('Preview')!.click();
    await until(() => !!el.querySelector('img.preview'), tick);
    expect(files.bytes).toHaveBeenCalledTimes(2);
  });

  it('keeps keyboard focus on the button while it opens, and ignores a second press', async () => {
    const { el, files, tick, button } = setup([IMG]);
    const slow = deferred<Blob>();
    files.bytes.mockReturnValueOnce(slow.promise);
    await until(() => !!button('Preview'), tick);
    const b = button('Preview')!;
    b.focus();
    b.click();
    tick();
    expect(b.hasAttribute('disabled')).toBe(false);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b.textContent?.trim()).toBe('Opening…');
    expect(document.activeElement).toBe(b);
    b.click();
    expect(files.bytes).toHaveBeenCalledTimes(1);
    slow.resolve(new Blob(['x'], { type: 'image/jpeg' }));
    await until(() => !!el.querySelector('img.preview'), tick);
    expect(document.activeElement).toBe(b);
    expect(b.getAttribute('aria-disabled')).toBe('false');
  });

  it('opens the original viewer on the press, then hands it the PDF, never a blob tab sharing this session', async () => {
    const { fixture, el, files, tick, button, viewer, handles } = setup([PDF]);
    const slow = deferred<Blob>();
    files.bytes.mockReturnValueOnce(slow.promise);
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    expect(viewer.open).toHaveBeenCalledOnce();
    expect(handles[0].deliver).not.toHaveBeenCalled();
    slow.resolve(new Blob(['SAMPLE DOCUMENT'], { type: '' }));
    await until(() => el.textContent!.includes(FILE_COPY.pdfOpened), tick);
    const sent = handles[0].deliver.mock.calls[0][0] as OriginalFile;
    expect(sent.mime).toBe('application/pdf');
    expect(sent.name).toBe('Synthetic indigency.pdf');
    expect(new TextDecoder().decode(sent.bytes)).toBe('SAMPLE DOCUMENT');
    expect(files.bytes).toHaveBeenCalledWith(PDF, expect.anything());
    expect(anchors).toEqual([]);
    expect(made).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    fixture.componentInstance.show.set(false);
    tick();
    expect(handles[0].fail).not.toHaveBeenCalled();
  });

  it('tells the viewer when the PDF could not be read, and when the list goes away first', async () => {
    const { fixture, el, files, tick, button, handles } = setup([PDF]);
    files.bytes.mockRejectedValueOnce(new ApiError(503, 'STORAGE_UNAVAILABLE', 'Synthetic'));
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    await until(() => el.textContent!.includes(FILE_COPY.storage), tick);
    expect(handles[0].fail).toHaveBeenCalledOnce();
    files.bytes.mockReturnValueOnce(new Promise<Blob>(() => {}));
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    fixture.componentInstance.show.set(false);
    tick();
    expect(handles[1].fail).toHaveBeenCalledOnce();
    expect(handles[1].deliver).not.toHaveBeenCalled();
  });

  it('explains a failed open and offers Try again next to it', async () => {
    const { el, files, tick, button, handles } = setup([PDF]);
    files.bytes.mockRejectedValueOnce(new ApiError(503, 'STORAGE_UNAVAILABLE', 'Synthetic'));
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    await until(() => el.textContent!.includes('File storage is unavailable, try again.'), tick);
    const alert = el.querySelector('[role="alert"]')!;
    const retry = [...alert.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Try again')!;
    expect(retry.getAttribute('aria-label')).toBe('Try again: Synthetic indigency.pdf');
    expect(anchors).toEqual([]);
    retry.click();
    await until(() => handles.length === 2 && handles[1].deliver.mock.calls.length === 1, tick);
    expect(handles[0].fail).toHaveBeenCalledOnce();
    expect(files.bytes).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('downloads any other type under its name and releases it shortly after', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { tick, button } = setup([ZIP]);
    const settle = async (ok: () => boolean) => { for (let n = 0; n < 200 && !ok(); n++) { await vi.advanceTimersByTimeAsync(10); tick(); } expect(ok()).toBe(true); };
    await settle(() => !!button('Download'));
    button('Download')!.click();
    await settle(() => anchors.length > 0);
    expect(anchors[0]).toEqual({ href: made[0].url, target: '', rel: 'noopener noreferrer', download: 'Attachment 1' });
    await vi.advanceTimersByTimeAsync(BLOB_KEEP_MS);
    expect(revoked).toEqual([made[0].url]);
  });

  it('shows the access and removal answers from the server, with no way to open', async () => {
    const { el, tick } = setup([IMG, PDF], { meta: async (id) => { throw id === IMG ? new ApiError(403, 'FILE_FORBIDDEN', 'Synthetic') : new ApiError(404, 'NOT_FOUND', 'Synthetic'); } });
    await until(() => el.querySelectorAll('[role="alert"]').length === 2, tick);
    const alerts = [...el.querySelectorAll('[role="alert"]')].map((a) => a.textContent?.trim());
    expect(alerts).toEqual(["You don't have access to this file.", 'This file was removed.']);
    expect(el.querySelectorAll('button').length).toBe(0);
  });

  it('shows a 403 on open as no access, with no Try again', async () => {
    const { el, files, tick, button } = setup([IMG]);
    files.bytes.mockRejectedValueOnce(new ApiError(403, 'FILE_FORBIDDEN', 'Synthetic'));
    await until(() => !!button('Preview'), tick);
    button('Preview')!.click();
    await until(() => el.textContent!.includes("You don't have access to this file."), tick);
    expect(el.querySelector('img.preview')).toBeNull();
    expect(button('Try again')).toBeUndefined();
  });

  it('offers Try again when the details could not be read for a passing reason', async () => {
    let fail = true;
    const { el, files, tick, button } = setup([IMG], { meta: async (id) => { if (fail) throw new ApiError(0, 'NETWORK', 'Network error'); return META[id]; } });
    await until(() => !!button('Try again'), tick);
    fail = false;
    button('Try again')!.click();
    await until(() => el.textContent!.includes('Synthetic sample ID.jpg'), tick);
    expect(files.meta).toHaveBeenCalledTimes(2);
  });

  it('keeps an open preview across a reload of the same files, and reads only new ones', async () => {
    const { fixture, el, files, tick, button } = setup([IMG]);
    await until(() => !!button('Preview'), tick);
    button('Preview')!.click();
    await until(() => !!el.querySelector('img.preview'), tick);
    fixture.componentInstance.ids.set([IMG]);
    tick();
    expect(el.querySelector('img.preview')).toBeTruthy();
    fixture.componentInstance.ids.set([IMG, PDF]);
    await until(() => el.textContent!.includes('Synthetic indigency.pdf'), tick);
    expect(files.meta.mock.calls.map((c) => c[0])).toEqual([IMG, PDF]);
  });

  it('releases the in-memory files when it goes away', async () => {
    const { fixture, el, tick, button } = setup([IMG]);
    await until(() => !!button('Preview'), tick);
    button('Preview')!.click();
    await until(() => !!el.querySelector('img.preview'), tick);
    fixture.componentInstance.show.set(false);
    tick();
    expect(revoked).toEqual([made[0].url]);
  });

  it('shows synthetic placeholders labelled as sample data in sample mode', () => {
    const { el, files } = setup([IMG], { sample: true });
    expect(el.textContent).toContain('Sample data');
    expect(el.textContent).toContain('Sample data: a synthetic placeholder with no file to open.');
    expect(el.textContent).toMatch(/Sample one-1-valid-government-issued-id\.jpg/);
    expect(el.querySelectorAll('button').length).toBe(0);
    expect(files.meta).not.toHaveBeenCalled();
  });
});
