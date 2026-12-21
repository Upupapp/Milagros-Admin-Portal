import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AccessService, type Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefApi, type ReliefCloseImpact, type ReliefCycle } from '../../core/relief-api';
import { CurrentRound, type CurrentRoundRow } from '../../core/relief-current-round';
import { until } from '../../../testing/until';
import { ReliefOperationDetailPage } from './relief-operation-detail';

const id = '00000000-0000-4000-8000-0000000000c1';
const person = (actions: string[]): Person => ({
  id: 'staff-person',
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const cycle = (over: Partial<ReliefCycle> = {}): ReliefCycle =>
  ({
    id,
    version: 1,
    office_id: 'office',
    code: 'SAMPLE-OP-1',
    name: 'Sample relief operation (synthetic)',
    opens_at: '2026-12-01T00:00:00+08:00',
    closes_at: '2027-03-01T00:00:00+08:00',
    event_id: null,
    active: true,
    kind: 'regular',
    closed_at: null,
    close_reason: null,
    provenance: { source: 'Sample', checked_at: '2026-12-01T00:00:00Z', expires_at: '2027-12-01T00:00:00Z' },
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  }) as ReliefCycle;
const impact: ReliefCloseImpact = {
  cycle_id: id,
  open: true,
  programs: [],
  approved: 3,
  under_review: 2,
  waiting: 1,
  server_time: '2026-12-21T00:00:00Z',
};
const round = (label: string, cycleId = id): CurrentRoundRow => ({
  program: { key: label, label },
  cycleId,
  label: 'Sample relief operation (synthetic)',
  opens_at: '2026-12-01T00:00:00Z',
  closes_at: '2027-03-01T00:00:00Z',
  office_id: 'office',
  open: true,
  canMove: true,
});

async function setup(opts: { actions?: string[]; op?: ReliefCycle; impactFails?: boolean } = {}) {
  const who = person(opts.actions ?? ['View', 'Manage relief catalogue']);
  const api = {
    cycle: vi.fn().mockResolvedValue(opts.op ?? cycle()),
    closeImpact: opts.impactFails ? vi.fn().mockRejectedValue(new ApiError(500, 'INTERNAL', 'x')) : vi.fn().mockResolvedValue(impact),
  };
  const rows = signal<CurrentRoundRow[] | null>([round('Sample food packs'), round('Other program', 'other-op')]);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }), queryParamMap: convertToParamMap({}) } } },
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal({ id: who.id }), viewingAs: signal(null) } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefApi, useValue: api },
      {
        provide: CurrentRound,
        useValue: { rows, summaries: signal([]), complete: signal(true), load: vi.fn().mockResolvedValue(undefined) },
      },
    ],
  });
  const fixture = TestBed.createComponent(ReliefOperationDetailPage);
  const el = fixture.nativeElement as HTMLElement;
  const render = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  await until(
    () => !fixture.componentInstance.busy(),
    () => render(),
  );
  render();
  return { fixture, el, api, render };
}

describe('a relief operation’s own page (redesign brief, 21 Dec 2026)', () => {
  it('shows what it is, the programs giving relief in it, and its requests by stage', async () => {
    const x = await setup();
    const text = x.render();
    expect(x.api.cycle).toHaveBeenCalledWith(id, expect.anything());
    expect(x.el.querySelector('.rhead h2')!.textContent).toBe('Sample relief operation (synthetic)');
    expect(text).toContain('Open');
    expect(text).toContain('SAMPLE-OP-1');
    expect([...x.el.querySelectorAll('.plist li')].map((li) => li.textContent!.trim())).toEqual(['Sample food packs']);
    const figs = [...x.el.querySelectorAll('.figs dd')].map((d) => d.textContent);
    expect(figs).toEqual(['3', '2', '1']);
  });

  it('offers Close operation to catalogue staff, opening the one close form on Operations', async () => {
    const x = await setup();
    const close = [...x.el.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent!.trim() === 'Close operation')!;
    expect(close.getAttribute('href')).toBe('/sakuna/relief-and-logistics/operations?close=' + id);
    TestBed.resetTestingModule();
    const viewer = await setup({ actions: ['View'] });
    expect([...viewer.el.querySelectorAll('a')].some((a) => a.textContent!.includes('Close operation'))).toBe(false);
  });

  it('says why a closed operation closed, and offers no Close', async () => {
    const x = await setup({
      op: cycle({ active: false, closed_at: '2026-12-18T05:00:00Z', close_reason: 'The flood response has ended' }),
    });
    const text = x.render();
    expect(text).toContain('Closed');
    expect(text).toContain('The flood response has ended');
    expect(text).not.toContain('Close operation');
  });

  it('keeps the page when its requests cannot be counted, and says so', async () => {
    const x = await setup({ impactFails: true });
    expect(x.render()).toContain('Its requests could not be counted.');
    expect(x.el.querySelector('.rhead h2')!.textContent).toBe('Sample relief operation (synthetic)');
  });
});
