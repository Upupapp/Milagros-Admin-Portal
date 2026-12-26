import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../../core/api-client';
import { OverviewExport } from './overview-export';
import { fileDate } from '../../core/dates';
import { Toasts } from '../../core/toast';

/** Q-50 (OVERVIEW-SPEC §1.6): PDF, Excel or Word from the server, an optional "Prepared for" of at most 120 characters. */
function render(download: ReturnType<typeof vi.fn>) {
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { download } }] });
  const f = TestBed.createComponent(OverviewExport);
  f.componentRef.setInput('section', 'sakuna');
  f.componentRef.setInput('filtersLine', 'Last 7 days · 4 to 10 Nov 2026 · All barangays · All incident types');
  f.componentRef.setInput('query', async () => ({ from: '2026-11-04', to: '2026-11-10', compare: 'previous', type: 'sos' }));
  document.body.appendChild(f.nativeElement);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const button = (t: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === t) as HTMLButtonElement;
  return { f, el, button };
}

describe('Q-50 overview export panel', () => {
  it('opens as a pop-up on its heading, names the filters, and preselects no format', () => {
    const { el } = render(vi.fn());
    expect(el.querySelector('.veil > [role="dialog"]')?.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement?.id).toBe('ov-export-h');
    expect(el.textContent).toContain('Last 7 days · 4 to 10 Nov 2026 · All barangays · All incident types');
    expect(Array.from(el.querySelectorAll<HTMLInputElement>('input[type=radio]')).map((r) => r.checked)).toEqual([false, false, false]);
    expect(Array.from(el.querySelectorAll('label.opt')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'PDF — to print or share',
      'Excel — figures and tables',
      'Word — to edit first',
    ]);
  });

  it('asks for a format instead of downloading by accident', async () => {
    const download = vi.fn();
    const { f, el, button } = render(download);
    button('Download').click();
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Choose PDF, Excel or Word.');
    expect(download).not.toHaveBeenCalled();
  });

  it('stops "Prepared for" at 120 characters, counts it, and sends it trimmed with the page\'s filters', async () => {
    const download = vi.fn().mockResolvedValue({ blob: new Blob(['x']), headers: new Headers() });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { f, el, button } = render(download);
    const closed = vi.fn();
    f.componentInstance.closed.subscribe(closed);
    const input = el.querySelector<HTMLInputElement>('#ov-prepared')!;
    expect(input.maxLength).toBe(120);
    input.value = '  Sample provincial office (test only)  ';
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(el.querySelector('#ov-prepared-count')?.textContent).toBe('40 of 120');
    el.querySelectorAll<HTMLInputElement>('input[type=radio]')[2].dispatchEvent(new Event('change'));
    button('Download').click();
    // Kim, 27 Dec 2026: it closes by itself once the file has downloaded.
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    const [path, opts] = download.mock.calls[0];
    expect(path).toBe('/staff/overview-exports/sakuna');
    expect(opts.query).toEqual({
      from: '2026-11-04',
      to: '2026-11-10',
      type: 'sos',
      format: 'docx',
      prepared_for: 'Sample provincial office (test only)',
    });
    // No file name from the server: the portal's own, `milagros-<what>-<Manila day>.<ext>` (standards batch 4).
    expect(TestBed.inject(Toasts).list().at(-1)?.text).toBe('Downloaded milagros-sakuna-overview-' + fileDate() + '.docx.');
  });

  it('closed while the file is still being made: the file still comes, and nothing is closed twice', async () => {
    let answer!: (v: unknown) => void;
    const download = vi.fn(() => new Promise((r) => (answer = r)));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { f, el, button } = render(download);
    const closed = vi.fn();
    f.componentInstance.closed.subscribe(closed);
    el.querySelectorAll<HTMLInputElement>('input[type=radio]')[0].dispatchEvent(new Event('change'));
    button('Download').click();
    await vi.waitFor(() => expect(download).toHaveBeenCalled());
    const toasts = TestBed.inject(Toasts);
    f.destroy();
    answer({ blob: new Blob(['x']), headers: new Headers() });
    await vi.waitFor(() => expect(toasts.list().at(-1)?.text).toContain('Downloaded '));
    expect(closed).not.toHaveBeenCalled();
  });

  it('says why the server refused, and Esc or Cancel closes the panel', async () => {
    const download = vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'no'));
    const { f, el, button } = render(download);
    const closed = vi.fn();
    f.componentInstance.closed.subscribe(closed);
    el.querySelectorAll<HTMLInputElement>('input[type=radio]')[0].dispatchEvent(new Event('change'));
    button('Download').click();
    await vi.waitFor(() => {
      f.detectChanges();
      expect(el.querySelector('.note.bad')).not.toBeNull();
    });
    expect(el.querySelector('.note.bad')?.textContent).toBe('Your access does not include these records.');
    expect(closed).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    button('Cancel').click();
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
