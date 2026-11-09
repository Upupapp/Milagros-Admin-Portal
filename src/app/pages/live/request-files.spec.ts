import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../core/api-client';
import { FilesApi, FileMeta } from '../../core/files-api';
import { until } from '../../../testing/until';
import { RequestFiles } from './request-files';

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
    bytes: vi.fn(async (id: string) => new Blob(['SAMPLE DOCUMENT'], { type: META[id]?.mime ?? 'application/octet-stream' })),
  };
  TestBed.configureTestingModule({ providers: [{ provide: FilesApi, useValue: files }] });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.ids.set(ids);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const button = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, el, files, tick, button };
}

describe('request files', () => {
  let made: string[];
  let revoked: string[];
  beforeEach(() => {
    made = [];
    revoked = [];
    let i = 0;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => { const u = 'blob:http://localhost/synthetic-' + ++i; made.push(u); return u; }),
      revokeObjectURL: vi.fn((u: string) => revoked.push(u)),
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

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

  it('says so when the requirement has no file', () => {
    const { el } = setup([]);
    expect(el.textContent).toContain('No file uploaded for this requirement.');
  });

  it('previews an image inline from memory, and asks for a new link each time it is opened again', async () => {
    const { el, files, tick, button } = setup([IMG]);
    await until(() => !!button('Preview'), tick);
    button('Preview')!.click();
    await until(() => !!el.querySelector('img.preview'), tick);
    const img = el.querySelector('img.preview') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(made[0]);
    expect(img.alt).toBe('Preview of Synthetic sample ID.jpg');
    expect(files.bytes).toHaveBeenCalledTimes(1);
    button('Hide preview')!.click();
    tick();
    expect(el.querySelector('img.preview')).toBeNull();
    expect(revoked).toEqual([made[0]]);
    button('Preview')!.click();
    await until(() => !!el.querySelector('img.preview'), tick);
    expect(files.bytes).toHaveBeenCalledTimes(2);
  });

  it('opens a PDF in a new tab opened during the click', async () => {
    const tab = { opener: {}, document: { title: '', body: { textContent: '' } }, location: { href: '' }, close: vi.fn() };
    const open = vi.fn(() => tab);
    vi.stubGlobal('open', open);
    const { files, tick, button } = setup([PDF]);
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    await until(() => tab.location.href !== '', tick);
    expect(tab.location.href).toBe(made[0]);
    expect(files.bytes).toHaveBeenCalledWith(PDF, expect.anything());
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('closes the new tab and explains when the PDF cannot be read', async () => {
    const tab = { opener: {}, document: { title: '', body: { textContent: '' } }, location: { href: '' }, close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => tab));
    const { el, files, tick, button } = setup([PDF]);
    files.bytes.mockRejectedValueOnce(new ApiError(503, 'STORAGE_UNAVAILABLE', 'Synthetic'));
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    await until(() => el.textContent!.includes('File storage is unavailable, try again.'), tick);
    expect(tab.close).toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).toBeTruthy();
    expect(button('Open PDF')!.disabled).toBe(false);
  });

  it('says when the browser blocked the new tab, without fetching the file', async () => {
    vi.stubGlobal('open', vi.fn(() => null));
    const { el, files, tick, button } = setup([PDF]);
    await until(() => !!button('Open PDF'), tick);
    button('Open PDF')!.click();
    tick();
    expect(el.textContent).toContain('The browser blocked the new tab.');
    expect(files.bytes).not.toHaveBeenCalled();
  });

  it('downloads any other type under its name', async () => {
    const clicked: { href: string; download: string }[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ href: this.href, download: this.download }); });
    const { tick, button } = setup([ZIP]);
    await until(() => !!button('Download'), tick);
    button('Download')!.click();
    await until(() => clicked.length > 0, tick);
    expect(clicked[0]).toEqual({ href: made[0], download: 'Attachment 1' });
    spy.mockRestore();
  });

  it('shows the access and removal answers from the server, with no way to open', async () => {
    const { el, tick } = setup([IMG, PDF], { meta: async (id) => { throw id === IMG ? new ApiError(403, 'FILE_FORBIDDEN', 'Synthetic') : new ApiError(404, 'NOT_FOUND', 'Synthetic'); } });
    await until(() => el.querySelectorAll('[role="alert"]').length === 2, tick);
    const alerts = [...el.querySelectorAll('[role="alert"]')].map((a) => a.textContent?.trim());
    expect(alerts).toEqual(["You don't have access to this file.", 'This file was removed.']);
    expect(el.querySelectorAll('button').length).toBe(0);
  });

  it('shows a 403 on open as no access', async () => {
    const { el, files, tick, button } = setup([IMG]);
    files.bytes.mockRejectedValueOnce(new ApiError(403, 'FILE_FORBIDDEN', 'Synthetic'));
    await until(() => !!button('Preview'), tick);
    button('Preview')!.click();
    await until(() => el.textContent!.includes("You don't have access to this file."), tick);
    expect(el.querySelector('img.preview')).toBeNull();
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
    expect(revoked).toEqual([made[0]]);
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
