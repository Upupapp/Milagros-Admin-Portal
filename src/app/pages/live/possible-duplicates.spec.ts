import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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

@Component({
  imports: [PossibleDuplicates],
  template: `<app-possible-duplicates [subject]="subject" barangay="Tawad" [picked]="picked()" (pick)="picks.push($event); picked.set($event)" />`,
})
class Host {
  subject = subject;
  picked = signal('');
  picks: string[] = [];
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
  });

  async function mount(list: ReturnType<typeof vi.fn>) {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: IncidentRegisterApi, useValue: { list } }] });
    const f = TestBed.createComponent(Host);
    const text = () => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');
    const settle = (ready: () => boolean) => until(ready, () => f.detectChanges());
    return { f, text, settle, el: f.nativeElement as HTMLElement };
  }

  it('reads the barangay around the report, lists each one opening in a new tab, and one press picks it', async () => {
    const list = vi.fn().mockResolvedValue({ items: [item('0101'), item('0104', { type: 'fire' })], next_cursor: null });
    const t = await mount(list);
    await t.settle(() => t.text().includes('IR-2026-0101'));
    const [filters, cursor] = list.mock.calls[0];
    expect(filters).toEqual({ barangay_id: 'b-tawad', from: manilaDay(AT - 12 * HOUR), to: manilaDay(AT + 12 * HOUR) });
    expect(cursor).toBeNull();
    expect(t.text()).toContain('Reports that may be the same');
    expect(t.text()).toContain('1 hour before this one');
    expect(t.text()).not.toContain('IR-2026-0104');
    const a = t.el.querySelector('.pdup a')!;
    expect(a.getAttribute('href')).toBe('/sakuna/command-and-response/incident/0101');
    expect(a.getAttribute('target')).toBe('_blank');
    t.el.querySelector<HTMLButtonElement>('.pdup li button')!.click();
    await t.settle(() => t.text().includes('Marked as the one it repeats'));
    expect(t.f.componentInstance.picks).toEqual(['IR-2026-0101']);
  });

  it('says when nothing like it came in, and when the register cannot be read', async () => {
    const list = vi.fn().mockResolvedValue({ items: [], next_cursor: null });
    const t = await mount(list);
    await t.settle(() => t.text().includes('No other report of this kind from Tawad came in within 12 hours of this one.'));
    list.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no'));
    const dup = t.f.debugElement.children[0].componentInstance as PossibleDuplicates;
    void dup.load();
    await t.settle(() => t.text().includes('Reports like this one could not be checked:') && !!t.el.querySelector('.pdup button'));
  });
});
