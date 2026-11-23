import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { IncidentAnalytics } from '../../core/sakuna-analytics-api';
import { IncidentSummary } from './incident-summary';
import { Donut, donutSlices } from './sakuna-charts';

/** Sakuna v2 §3 (Kim's request): donuts only for one real whole in a few parts, never hiding a missing part. */
const T0 = '2026-11-09T02:00:00.000Z';
const row = (key: string, value: number) => ({ key, label: key, value });
function words(el: Node): string {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

describe('donut slices', () => {
  it('sums to the whole, with whole-number shares that add up to exactly 100 (largest remainder)', () => {
    const s = donutSlices([row('a', 1), row('b', 1), row('c', 1)])!;
    expect(s.map((x) => x.value).reduce((n, v) => n + v, 0)).toBe(3);
    expect(s.map((x) => x.pct)).toEqual([34, 33, 33]);
    const t = donutSlices([row('a', 7), row('b', 2), row('c', 1)])!;
    expect(t.map((x) => x.pct)).toEqual([70, 20, 10]);
    const u = donutSlices([row('a', 2), row('b', 2), row('c', 2), row('d', 1)])!;
    expect(u.reduce((n, x) => n + x.pct, 0)).toBe(100);
  });
  it('keeps at most three coloured slices plus "Other", and says what "Other" holds', () => {
    const s = donutSlices([row('a', 9), row('b', 5), row('c', 4), row('d', 2), row('e', 1)])!;
    expect(s.map((x) => x.label)).toEqual(['a', 'b', 'c', 'Other']);
    expect(s[3].value).toBe(3);
    expect(s[3].members).toEqual([
      { label: 'd', value: 2 },
      { label: 'e', value: 1 },
    ]);
    // Four parts: the fourth keeps its own name.
    expect(donutSlices([row('a', 4), row('b', 3), row('c', 2), row('d', 1)])!.map((x) => x.label)).toEqual(['a', 'b', 'c', 'd']);
  });
  it("keeps each category's colour whatever its rank (colour follows the entity)", () => {
    const tone = (rows: ReturnType<typeof row>[], key: string) => donutSlices(rows)!.find((x) => x.key === key)!.tone;
    expect(tone([row('info', 5), row('warning', 1), row('danger', 1)], 'info')).toBe(
      tone([row('info', 1), row('warning', 5), row('danger', 9)], 'info'),
    );
    expect(tone([row('info', 5), row('warning', 1), row('danger', 1)], 'danger')).toBe('var(--processing)');
    // A zero part does not shift the others' colours.
    expect(tone([row('a', 0), row('b', 2), row('c', 1), row('d', 1)], 'b')).toBe('var(--gold-600)');
  });
  it('draws nothing for fewer than three parts (a number or a meter says it better) or an empty whole', () => {
    expect(donutSlices([row('a', 5), row('b', 0), row('c', 0)])).toBeNull();
    expect(donutSlices([row('a', 5), row('b', 1)])).toBeNull();
    expect(donutSlices([])).toBeNull();
  });
});

describe('the donut component', () => {
  it("names every slice with count and share, puts the total and unit in the middle, and has a table with Other's parts", () => {
    const f = TestBed.createComponent(Donut);
    f.componentRef.setInput('caption', 'By level');
    f.componentRef.setInput('unit', 'advisories');
    f.componentRef.setInput('rows', [row('Info', 6), row('Warning', 3), row('Danger', 2), row('Test A', 1), row('Test B', 1)]);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('.legend li')).map((li) => words(li))).toEqual([
      'Info 6 46%',
      'Warning 3 23%',
      'Danger 2 16%',
      'Other 2 15%',
    ]);
    expect(words(el.querySelector('svg')!)).toContain('13 advisories');
    expect(el.querySelectorAll('svg circle').length).toBe(4);
    expect(el.querySelector('svg circle title')?.textContent).toBe('Info: 6 (46%)');
    const table = Array.from(el.querySelectorAll('details tbody tr')).map((tr) => words(tr));
    expect(table).toContain('· Test A 1');
    expect(table.at(-1)).toBe('Total 13 100%');
    // Colours are tokens only.
    for (const c of Array.from(el.querySelectorAll('svg circle'))) expect(c.getAttribute('stroke')).toMatch(/^var\(--/);
  });
  it('shows the note instead of a donut when part of the whole cannot be read', () => {
    const f = TestBed.createComponent(Donut);
    f.componentRef.setInput('caption', 'By level');
    f.componentRef.setInput('rows', [row('Info', 6), row('Warning', 3), row('Danger', 2)]);
    f.componentRef.setInput('note', 'Not drawn: part of the advisories is not in your access.');
    f.detectChanges();
    expect(f.nativeElement.querySelector('svg')).toBeNull();
    expect(words(f.nativeElement)).toContain('Not drawn');
  });
});

describe('Incident reports Summary: where the reports came from', () => {
  const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });
  const base = (cmdSrc: Record<string, number>, legTotal: number): IncidentAnalytics => ({
    contract: 'x',
    range: { from: '2026-08-13', to: '2026-11-10' },
    command: ok({
      total: 0,
      by_phase: {},
      by_type: {},
      by_barangay: [],
      by_source: cmdSrc,
      trend: { bucket: 'day', points: [] },
      timings: {},
    }),
    legacy: ok({ total: legTotal, by_status: {}, by_type: {}, by_barangay: [], trend: { bucket: 'day', points: [] }, timings: {} }),
    not_available: [],
  });
  const render = (a: IncidentAnalytics) => {
    const f = TestBed.createComponent(IncidentSummary);
    f.componentRef.setInput('data', a);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  };

  it('splits resident app, staff and older-app reports (adopted ones counted as older app)', () => {
    const el = render(base({ resident_app: 3, staff_intake: 1, legacy_adopted: 1 }, 2));
    expect(Array.from(el.querySelectorAll('app-donut .legend li')).map((li) => words(li))).toEqual([
      'Resident (app) 3 43%',
      'Staff 1 14%',
      'Older app (incl. adopted) 3 43%',
    ]);
  });
  it('draws no donut when a store is denied, and gives the numbers when there are too few kinds', () => {
    const denied = {
      ...base({ resident_app: 3, staff_intake: 1 }, 0),
      legacy: { status: 'denied' as const, reasons: ['NO_ACCESS'], complete: false, checked_at: T0, data: null },
    };
    let el = render(denied);
    expect(el.querySelector('app-donut svg')).toBeNull();
    expect(words(el.querySelector('app-donut')!)).toContain('Not drawn: part of the whole is not in your access');
    el = render(base({ resident_app: 3, staff_intake: 0 }, 2));
    expect(el.querySelector('app-donut svg')).toBeNull();
    expect(words(el.querySelector('app-donut')!)).toContain(
      'Resident (app) 3 · Staff 0 · Older app (incl. adopted) 2. Too few kinds of report to draw a split.',
    );
  });
});
