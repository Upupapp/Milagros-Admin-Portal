import { Component, Type, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiError } from '../../core/api-client';
import { IncidentRegisterApi, RegisterItem } from '../../core/incident-register-api';
import { manilaDay } from '../../core/dates';
import { until } from '../../../testing/until';
import { DupSubject, PossibleDuplicates, gapWords, possibleDuplicates, similarType } from './possible-duplicates';

const HOUR = 3_600_000;
/** Well before now, so the read's end day is 12 hours after the report, not today. */
const AT = Math.floor((Date.now() - 30 * HOUR) / 60_000) * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const item = (id: string, over: Partial<RegisterItem> = {}): RegisterItem =>
  ({
    kind: 'command',
    id,
    ref: 'IR-2026-' + id,
    title: 'Sample report ' + id,
    type: 'flood',
    barangay_id: 'b-tawad',
    barangay: 'Tawad',
    phase: 'received',
    legacy_status: null,
    received_at: iso(AT - HOUR),
    open: null,
    ...over,
  }) as RegisterItem;
const subject: DupSubject = { id: '0100', barangay_id: 'b-tawad', type: 'flood', created_at: iso(AT) };
/** What the server says of the reports this person may not read. */
const DENIED = { command: { status: 'denied', reasons: ['COMMAND_OFFICE_UNASSIGNED'] } };

@Component({
  imports: [PossibleDuplicates],
  template: `<app-possible-duplicates [subject]="subject" barangay="Tawad" [picked]="picked()" (pick)="picks.push($event); picked.set($event)" />`,
})
class Host {
  subject = subject;
  picked = signal('');
  picks: string[] = [];
}
/** Under the phone form: the call isn't saved, so it has no id. */
@Component({
  imports: [PossibleDuplicates],
  template: `<app-possible-duplicates call [subject]="subject" barangay="Tawad" />`,
})
class CallHost {
  subject: DupSubject = { ...subject, id: '' };
}

/** A call that is being typed now. */
@Component({
  imports: [PossibleDuplicates],
  template: `<app-possible-duplicates call [subject]="subject" barangay="Tawad" />`,
})
class NowHost {
  subject: DupSubject = { ...subject, id: '', created_at: iso(Date.now()) };
}

describe('FI-40 (24 Dec 2026): reports that may be the same, offered while a report is checked', () => {
  it('keeps the same barangay, a similar type and 12 hours either side; closest first; never the report itself', () => {
    expect(similarType('sos', 'rescue')).toBe(true);
    expect(similarType('flood', 'other')).toBe(true);
    expect(similarType('flood', 'fire')).toBe(false);
    const rows = possibleDuplicates(subject, [
      item('0100'),
      item('0101', { received_at: iso(AT - 3 * HOUR) }),
      item('0102', { received_at: iso(AT + 20 * 60_000) }),
      item('0103', { barangay_id: 'b-bara' }),
      item('0104', { type: 'fire' }),
      item('0105', { received_at: iso(AT - 13 * HOUR) }),
      item('0106', { kind: 'legacy' }),
      item('0107', { type: 'other', received_at: iso(AT - 11 * HOUR) }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(['0102', '0101', '0107']);
    expect(gapWords(iso(AT - 40 * 60_000), iso(AT))).toBe('40 minutes before this one');
    expect(gapWords(iso(AT + 2 * HOUR), iso(AT))).toBe('2 hours after this one');
    expect(gapWords(iso(AT), iso(AT))).toBe('at the same time');
    // During a call.
    expect(gapWords(iso(AT - 40 * 60_000), iso(AT), true)).toBe('40 minutes ago');
    expect(gapWords(iso(AT + 5 * 60_000), iso(AT), true)).toBe('just now');
  });

  async function mount<T>(list: ReturnType<typeof vi.fn>, host: Type<T>) {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: IncidentRegisterApi, useValue: { list } }] });
    const f = TestBed.createComponent(host);
    const text = () => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');
    const settle = (ready: () => boolean) => until(ready, () => f.detectChanges());
    return { f, text, settle, el: f.nativeElement as HTMLElement };
  }

  it('reads the barangay around the report, lists each one opening in a new tab, and one press picks it', async () => {
    const list = vi.fn().mockResolvedValue({ items: [item('0101'), item('0104', { type: 'fire' })], next_cursor: null });
    const t = await mount(list, Host);
    await t.settle(() => t.text().includes('IR-2026-0101'));
    const [filters, cursor] = list.mock.calls[0];
    expect(filters).toEqual({ barangay_id: 'b-tawad', from: manilaDay(AT - 12 * HOUR), to: manilaDay(AT + 12 * HOUR) });
    expect(cursor).toBeNull();
    expect(t.text()).toContain('Reports that may be the same');
    expect(t.text()).toContain('1 hour before this one');
    expect(t.text()).not.toContain('IR-2026-0104');
    const a = t.el.querySelector('.pdup a')!;
    expect(a.getAttribute('href')).toBe('/sakuna/command-and-response/incident/0101?view=report');
    expect(a.getAttribute('target')).toBe('_blank');
    t.el.querySelector<HTMLButtonElement>('.pdup li button')!.click();
    await t.settle(() => t.text().includes('Marked as the one it repeats'));
    expect(t.f.componentInstance.picks).toEqual(['IR-2026-0101']);
  });

  it('says when nothing like it came in, and when the register cannot be read', async () => {
    const list = vi.fn().mockResolvedValue({ items: [], next_cursor: null });
    const t = await mount(list, Host);
    await t.settle(() => t.text().includes('No other report of this kind from Tawad came in within 12 hours of this one.'));
    list.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no'));
    const dup = t.f.debugElement.children[0].componentInstance as PossibleDuplicates;
    void dup.again();
    await t.settle(() => t.text().includes('Reports like this one could not be checked:') && !!t.el.querySelector('.pdup button'));
    // An empty list because this person may not read the reports is not "no other report".
    list.mockResolvedValue({ items: [], next_cursor: null, sources: DENIED });
    void dup.again();
    await t.settle(() => t.text().includes('could not be checked: No Command & response office is assigned to you.'));
  });

  describe('CMD-7 (25 Dec 2026): under the phone form', () => {
    const child = (t: { f: ComponentFixture<CallHost> }) => t.f.debugElement.children[0].componentInstance as PossibleDuplicates;

    it('lists the reports still open as links, says what to do with them, and marks nothing', async () => {
      const list = vi.fn().mockResolvedValue({
        items: [
          item('0101', { phase: 'dispatched', received_at: iso(AT - 12 * 60_000) }),
          item('0102', { phase: 'closed' }),
          item('0103', { phase: 'closure_review' }),
          item('0104', { decision: 'duplicate' }),
        ],
        next_cursor: null,
      });
      const t = await mount(list, CallHost);
      await t.settle(() => t.text().includes('IR-2026-0101'));
      expect(list.mock.calls[0][0]).toMatchObject({ barangay_id: 'b-tawad', from: manilaDay(AT - 12 * HOUR), open_only: 'true' });
      expect(t.text()).toContain('If it is the same event, don’t add it again. Open that report and add the new facts there.');
      expect(t.text()).toContain('12 minutes ago · Dispatched');
      expect(Array.from(t.el.querySelectorAll('.pdup a')).map((a) => [a.textContent, a.getAttribute('target')])).toEqual([
        ['IR-2026-0101', '_blank'],
      ]);
      expect(t.el.querySelector('.pdup button')).toBeNull();
    });

    it('lists the five newest, and the rest after one press', async () => {
      const items = Array.from({ length: 7 }, (_, n) => item('020' + n, { received_at: iso(AT - n * 60_000) }));
      const t = await mount(vi.fn().mockResolvedValue({ items, next_cursor: null }), CallHost);
      await t.settle(() => t.el.querySelectorAll('.pdup li').length === 5);
      const more = t.el.querySelector<HTMLButtonElement>('.pdup > .btn')!;
      expect(more.textContent).toBe('Show 2 more');
      more.click();
      await t.settle(() => t.el.querySelectorAll('.pdup li').length === 7);
      expect(t.el.querySelector('.pdup > .btn')).toBeNull();
    });

    it('says when nothing is open and when the list could not be read; without the right to read it, nothing is shown', async () => {
      const list = vi.fn().mockResolvedValue({ items: [item('0102', { phase: 'closed' })], next_cursor: null });
      const t = await mount(list, CallHost);
      await t.settle(() => t.text().includes('No open report of this kind from Tawad in the last 12 hours.'));
      list.mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
      void child(t).again();
      await t.settle(() => t.text().includes('Reports like this one could not be checked:') && !!t.el.querySelector('.pdup button'));
      for (const refuse of [
        () => list.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'no')),
        () => list.mockResolvedValue({ items: [], next_cursor: null, sources: DENIED }),
      ]) {
        list.mockResolvedValue({ items: [item('0101', { received_at: iso(Date.now() - HOUR) })], next_cursor: null });
        void child(t).again();
        await t.settle(() => t.text().includes('IR-2026-0101'));
        refuse();
        void child(t).again();
        await t.settle(() => !t.el.querySelector('.pdup'));
      }
    });

    it('a form left open reads the list again when someone types; the rows stay meanwhile, also when that fails (25 Dec 2026)', async () => {
      const start = Date.now(),
        now = vi.spyOn(Date, 'now').mockReturnValue(start),
        first = item('0101', { received_at: iso(start - 5 * 60_000) }),
        list = vi.fn().mockResolvedValue({ items: [first], next_cursor: null }),
        type = () => document.dispatchEvent(new Event('input')),
        t = await mount(list, NowHost);
      await t.settle(() => t.text().includes('IR-2026-0101'));
      type();
      expect(list).toHaveBeenCalledTimes(1);
      // Three minutes later a colleague has added one.
      now.mockReturnValue(start + 3 * 60_000);
      let answer!: (page: unknown) => void;
      list.mockReturnValueOnce(new Promise((r) => (answer = r)));
      type();
      type();
      expect(list).toHaveBeenCalledTimes(2);
      await t.settle(() => t.text().includes('IR-2026-0101'));
      answer({ items: [first, item('0102', { received_at: iso(start + 2 * 60_000) })], next_cursor: null });
      await t.settle(() => t.text().includes('IR-2026-0102'));
      expect(t.text()).toContain('1 minute ago');
      expect(t.text()).toContain('8 minutes ago');
      now.mockReturnValue(start + 6 * 60_000);
      list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
      type();
      await t.settle(() => t.text().includes('This list could not be read again since'));
      expect(t.text()).toContain('IR-2026-0102');
      // "Try again" on a line that is still dead: the reports stay, with the time they are from (26 Dec 2026).
      const again = () => Array.from(t.el.querySelectorAll('button')).find((b) => /^Try/.test(b.textContent!.trim()))!;
      let drop!: () => void;
      list.mockReturnValueOnce(new Promise((_, no) => (drop = () => no(new ApiError(0, 'NETWORK', 'offline')))));
      again().click();
      await t.settle(() => again().textContent!.trim() === 'Trying again…');
      expect(t.text()).toContain('IR-2026-0102');
      drop();
      await t.settle(() => again().textContent!.trim() === 'Try again');
      expect(t.text()).toContain('IR-2026-0102');
      expect(t.text()).toContain('This list could not be read again since');
      again().click();
      await t.settle(() => !t.text().includes('This list could not be read again since'));
      expect(t.text()).toContain('IR-2026-0101');
      now.mockRestore();
    });

    it('is one quiet line while nothing is open, and counts what it lists for the words at Add (26 Dec 2026)', async () => {
      const list = vi.fn().mockResolvedValue({ items: [], next_cursor: 'more' }),
        t = await mount(list, CallHost),
        box = () => t.el.querySelector('.pdup')!;
      await t.settle(() => t.text().includes('No open report of this kind from Tawad in the last 12 hours.'));
      expect(box().classList.contains('line')).toBe(true);
      expect(box().querySelector('h3')).toBeNull();
      expect(Array.from(box().querySelectorAll('p')).map((p) => p.textContent!.trim())).toEqual([
        'No open report of this kind from Tawad in the last 12 hours. Only the 50 newest reports were read.',
      ]);
      expect(child(t).count()).toBe(0);
      const at = iso(Date.now() - HOUR);
      list.mockResolvedValue({ items: [item('0101', { received_at: at }), item('0102', { received_at: at })], next_cursor: null });
      void child(t).again();
      await t.settle(() => t.text().includes('IR-2026-0102'));
      expect(box().classList.contains('line')).toBe(false);
      expect(box().querySelector('h3')!.textContent).toBe('Reports that may be the same');
      expect(child(t).count()).toBe(2);
      // Read for another barangay or kind: the old number is not said meanwhile, nor when that fails.
      list.mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
      void child(t).again();
      expect(child(t).count()).toBe(0);
      await t.settle(() => t.text().includes('Reports like this one could not be checked:'));
      expect(child(t).count()).toBe(0);
    });

    it('never gets shorter under someone who types in a box above it, until their next click (26 Dec 2026)', async () => {
      const start = Date.now(),
        now = vi.spyOn(Date, 'now').mockReturnValue(start),
        rows = ['0101', '0102', '0103'].map((id) => item(id, { received_at: iso(start - 5 * 60_000) })),
        list = vi.fn().mockResolvedValue({ items: rows, next_cursor: null }),
        type = () => document.dispatchEvent(new Event('input')),
        t = await mount(list, NowHost),
        box = () => t.el.querySelector<HTMLElement>('.pdup')!,
        // The list as it is answered later, so what happens while it is read can be looked at.
        later = () => {
          let answer!: (items: RegisterItem[]) => void;
          list.mockReturnValueOnce(new Promise((r) => (answer = (items) => r({ items, next_cursor: null }))));
          return (items: RegisterItem[]) => answer(items);
        };
      await t.settle(() => t.text().includes('IR-2026-0103'));
      expect(box().style.minHeight).toBe('');
      Object.defineProperty(box(), 'offsetHeight', { configurable: true, value: 180 });
      // Three minutes later two of the three are closed, and the typing reads the list again.
      now.mockReturnValue(start + 3 * 60_000);
      let answer = later();
      type();
      answer(rows.slice(0, 1));
      await t.settle(() => !t.text().includes('IR-2026-0103'));
      expect(box().style.minHeight).toBe('180px');
      type();
      t.f.detectChanges();
      expect(box().style.minHeight).toBe('180px');
      document.body.click();
      t.f.detectChanges();
      expect(box().style.minHeight).toBe('');
      // Another barangay or kind is chosen: it keeps its height only while it is read.
      answer = later();
      void child(t).again();
      t.f.detectChanges();
      expect(box().style.minHeight).toBe('180px');
      answer([]);
      await t.settle(() => t.text().includes('No open report of this kind'));
      expect(box().style.minHeight).toBe('');
      // The same, and someone types before the answer is in.
      answer = later();
      void child(t).again();
      type();
      answer(rows.slice(0, 1));
      await t.settle(() => t.text().includes('IR-2026-0101'));
      expect(box().style.minHeight).toBe('180px');
      now.mockRestore();
    });
  });
});
