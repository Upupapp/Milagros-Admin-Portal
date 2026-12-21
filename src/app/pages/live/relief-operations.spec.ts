import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService, type Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi, type ReliefCycle } from '../../core/relief-api';
import { CurrentRound, type CurrentRoundRow } from '../../core/relief-current-round';
import { until } from '../../../testing/until';
import { ReliefOperationsPage, closeCarriesOn, operationDates, operationStatus } from './relief-operations';

const old = '00000000-0000-4000-8000-0000000000c1',
  next = '00000000-0000-4000-8000-0000000000c2';
const row = (key: string, cycleId = next, open = true): CurrentRoundRow => ({
  program: { key, label: key },
  cycleId,
  label: cycleId === next ? 'Typhoon Kristine relief, Dec 2026' : 'Regular relief, Dec 2026–Mar 2027',
  opens_at: '2026-12-01T00:00:00Z',
  closes_at: '2027-03-01T00:00:00Z',
  office_id: 'office',
  open,
  canMove: true,
});

describe('Close operation: where its requests carry on (19 Dec 2026)', () => {
  it('names the other open operation when every program moved there, and says nothing when one would be left out', () => {
    const none = { cycle_id: old, programs: [] };
    expect(closeCarriesOn(none, [row('tulong_food'), row('tulong_medical')])).toBe('Typhoon Kristine relief, Dec 2026');
    expect(closeCarriesOn({ cycle_id: old, programs: [{ key: 'tulong_food', label: 'Food' }] }, [row('tulong_food', old)])).toBe('');
    expect(closeCarriesOn(none, [row('tulong_food'), row('tulong_medical', next, false)])).toBe('');
    expect(closeCarriesOn(none, [])).toBe('');
    expect(closeCarriesOn(none, null)).toBe('');
  });
});

describe('relief plan 4.1 and 5.10: the Operations list', () => {
  it('says the dates plainly: an open-ended operation runs until closed, a closed one to the day it closed', () => {
    const opens = '2026-12-01T00:00:00+08:00';
    expect(operationDates({ opens_at: opens, closes_at: '2027-03-01T00:00:00+08:00', closed_at: null, active: true })).toBe(
      '1 Dec 2026 to 1 Mar 2027',
    );
    expect(operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: null, active: true })).toBe(
      '1 Dec 2026, until closed',
    );
    expect(
      operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: '2026-12-18T05:00:00Z', active: false }),
    ).toBe('1 Dec 2026 to 18 Dec 2026');
  });
});

describe('relief stage C: a draft operation reads Draft (21 Dec 2026)', () => {
  it('words each status the server sends, and an older server by active and closed', () => {
    expect(operationStatus({ active: true, closed_at: null, status: 'draft' })).toEqual({ label: 'Draft', tone: 'tone-gold' });
    expect(operationStatus({ active: true, closed_at: null, status: 'scheduled' }).label).toBe('Scheduled');
    expect(operationStatus({ active: true, closed_at: null, status: 'open' }).label).toBe('Open');
    expect(operationStatus({ active: true, closed_at: '2026-12-20T00:00:00Z', status: 'closed' }).label).toBe('Closed');
    expect(operationStatus({ active: true, closed_at: null }).label).toBe('Open');
  });
});

describe('Archived operations on the Operations list (22 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());
  const who: Person = {
    id: 'staff-person',
    name: 'Synthetic relief staff',
    role: 'Test',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Manage relief catalogue'] } } },
  };
  const op = (n: number, over: Partial<ReliefCycle> = {}): ReliefCycle =>
    ({
      id: '00000000-0000-4000-8000-0000000000e' + n,
      version: 1,
      office_id: 'office',
      code: 'SAMPLE-OP-' + n,
      name: 'Sample operation ' + n,
      opens_at: '2026-1' + n + '-01T00:00:00Z',
      closes_at: '2027-03-01T00:00:00Z',
      event_id: null,
      active: true,
      kind: 'regular',
      closed_at: null,
      provenance: { source: 'Sample', checked_at: '2026-12-01T00:00:00Z', expires_at: '2027-12-01T00:00:00Z' },
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      ...over,
    }) as ReliefCycle;
  async function setup(items: ReliefCycle[]) {
    const api = {
      cycles: vi.fn().mockResolvedValue({ items, next_cursor: null }),
      archiveCycle: vi.fn(async (id: string, b: { expected_version: number }, on: boolean) => ({
        ...items.find((c) => c.id === id)!,
        version: b.expected_version + 1,
        archived_at: on ? '2026-12-22T01:00:00Z' : null,
        status: on ? 'archived' : 'closed',
      })),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(who), signedIn: signal({ id: who.id }), viewingAs: signal(null) } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: ReliefApi, useValue: api },
        {
          provide: CurrentRound,
          useValue: { rows: signal([]), summaries: signal([]), complete: signal(true), load: vi.fn().mockResolvedValue(undefined) },
        },
      ],
    });
    const fixture = TestBed.createComponent(ReliefOperationsPage);
    const el = fixture.nativeElement as HTMLElement;
    const render = () => {
      fixture.detectChanges();
      return el.textContent ?? '';
    };
    await until(
      () => fixture.componentInstance.rows() !== null,
      () => render(),
    );
    render();
    const button = (name: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);
    const chip = (start: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('.segbar button')].find((b) => b.textContent?.trim().startsWith(start));
    return { page: fixture.componentInstance, el, api, render, button, chip };
  }
  const closed = { closed_at: '2026-12-20T00:00:00Z', status: 'closed' as const };

  it('keeps archived operations under Archived, and archives a closed one from its row', async () => {
    const x = await setup([
      op(1, { archived_at: null, status: 'open' }),
      op(2, { ...closed, archived_at: null }),
      op(3, { ...closed, archived_at: '2026-12-21T00:00:00Z', status: 'archived' }),
    ]);
    let text = x.render();
    expect(text).toContain('Current · 2');
    expect(text).toContain('Archived · 1');
    expect(text).toContain('Sample operation 2');
    expect(text).not.toContain('Sample operation 3');
    x.button('Archive')!.click();
    await until(
      () => x.render().includes('Sample operation 2 is archived.'),
      () => x.render(),
    );
    expect(x.api.archiveCycle).toHaveBeenCalledWith(op(2).id, expect.objectContaining({ expected_version: 1 }), true);
    text = x.render();
    expect(text).toContain('Current · 1');
    expect(text).toContain('Archived · 2');
    x.chip('Archived ·')!.click();
    text = x.render();
    expect(text).toContain('Sample operation 3');
    expect(text).toContain('Archived');
    expect(x.button('Bring back')).toBeTruthy();
  });

  it('shows no Archived list or Archive button on an older server', async () => {
    const x = await setup([op(1), op(2, { ...closed })]);
    const text = x.render();
    expect(text).not.toContain('Archived ·');
    expect(x.button('Archive')).toBeUndefined();
  });

  it('words an archived operation Archived', () => {
    expect(
      operationStatus({ active: true, closed_at: '2026-12-20T00:00:00Z', status: 'archived', archived_at: '2026-12-21T00:00:00Z' }).label,
    ).toBe('Archived');
  });
});
