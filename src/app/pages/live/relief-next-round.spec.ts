import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import type { ReliefContext } from '../../core/relief-api';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound, type CurrentRoundRow } from '../../core/relief-current-round';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefNextRoundPage, disasterRoundName, regularRoundName } from './relief-next-round';

describe('Start the next round names', () => {
  it('names a regular round by its months', () => {
    const opens = Date.parse('2027-01-01T00:00:00+08:00'),
      closes = Date.parse('2027-04-01T00:00:00+08:00');
    expect(regularRoundName(opens, closes)).toBe('Regular relief, Jan–Mar 2027');
    expect(regularRoundName(Date.parse('2026-12-17T09:00:00+08:00'), Date.parse('2027-03-17T09:00:00+08:00'))).toBe(
      'Regular relief, Dec 2026–Mar 2027',
    );
  });
  it('names a disaster operation by the disaster and month, never "round" (relief plan 5.10)', () => {
    const dec = Date.parse('2026-12-18T02:00:00Z');
    expect(disasterRoundName('Typhoon Kristine', 'Regular relief, Jan–Mar 2027', dec)).toBe('Typhoon Kristine relief, Dec 2026');
    expect(disasterRoundName('Typhoon Kristine', 'Typhoon Kristine relief, Dec 2026', dec)).toBe('Typhoon Kristine relief, Dec 2026 (2)');
    expect(disasterRoundName('', 'Anything', dec)).toBe('Typhoon relief, Dec 2026');
  });
});

const office = '00000000-0000-4000-8000-0000000000a1',
  other = '00000000-0000-4000-8000-0000000000a2';
const person = (actions = ['View', 'Manage relief catalogue']): Person => ({
  id: 'staff-person',
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const context = (over: Partial<ReliefContext> = {}): ReliefContext => ({
  offices: [{ id: office, name: 'Sample office' }],
  inventory: { warehouses: [], items: [] },
  office_ids: [office],
  warehouse_ids: [],
  policy: 'unavailable',
  submission: 'unavailable',
  stock: 'unavailable',
  centre_dependency: 'unavailable',
  server_time: new Date().toISOString(),
  ...over,
});

async function setup(opts: { who?: Person; ctx?: ReliefContext; complete?: boolean } = {}) {
  const who = opts.who ?? person();
  const rows = signal<CurrentRoundRow[] | null>([]);
  const current = { rows, summaries: signal([]), complete: signal(opts.complete ?? true), load: vi.fn().mockResolvedValue(undefined) };
  const api = {
    context: vi.fn().mockResolvedValue(opts.ctx ?? context()),
    offices: vi.fn().mockResolvedValue([]),
    officeChoices: vi.fn(),
    cycles: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    createCycle: vi.fn(async (b: { client_uuid: string; data: { name: string; opens_at: string; closes_at: string } }) => ({
      id: b.client_uuid,
      ...b.data,
    })),
  };
  api.officeChoices.mockImplementation(() => ReliefApi.prototype.officeChoices.call(api as never));
  const intakes = { queue: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) };
  TestBed.configureTestingModule({
    imports: [ReliefNextRoundPage],
    providers: [
      provideRouter([]),
      {
        provide: AccessService,
        useValue: { current: signal(who), signedIn: signal({ id: who.id, name: who.name }), viewingAs: signal(null) },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: CurrentRound, useValue: current },
      { provide: ReliefApi, useValue: api },
      { provide: ReliefIntakeApi, useValue: intakes },
      { provide: ReliefOperationsApi, useValue: {} },
    ],
  });
  const fixture = TestBed.createComponent(ReliefNextRoundPage);
  fixture.detectChanges();
  await fixture.whenStable();
  const page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  const render = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  return { page, api, intakes, el, render };
}

describe('New relief operation with no relief program yet (19 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('makes the first operation in the only office and points to giving a program its allowance', async () => {
    const { page, api, intakes, el, render } = await setup();
    await vi.waitFor(() => expect(page.office()).toBe(office));
    let text = render();
    expect(text).toContain('Office');
    expect(text).not.toContain('Now:');
    expect(text).not.toContain('Programs that move to it');
    page.choose('regular');
    render();
    expect(page.problem()).toBe('');
    await page.start();
    expect(api.createCycle).toHaveBeenCalledTimes(1);
    expect(api.createCycle.mock.calls[0]![0].data).toMatchObject({ office_id: office, kind: 'regular', active: true });
    expect(intakes.queue).not.toHaveBeenCalled();
    text = render();
    expect(page.error()).toBe('');
    expect(text).toContain('None yet');
    expect(text).not.toContain('The earlier operation is still open');
    const next = [...el.querySelectorAll('a')].find((a) => a.textContent?.includes('Next: give a program its allowance'));
    expect(next?.getAttribute('href')).toBe('/sakuna/relief-and-logistics/program-rules');
  });

  it('asks for the office when there is more than one, and starts nothing until one is chosen', async () => {
    const { page, api } = await setup({
      ctx: context({
        office_ids: null,
        offices: [
          { id: office, name: 'Sample office' },
          { id: other, name: 'Other office' },
        ],
      }),
    });
    await vi.waitFor(() => expect(page.offices()?.length).toBe(2));
    page.choose('regular');
    expect(page.office()).toBe('');
    expect(page.problem()).toBe('Choose the office the operation belongs to.');
    await page.start();
    expect(api.createCycle).not.toHaveBeenCalled();
    page.office.set(other);
    expect(page.problem()).toBe('');
  });

  it('keeps its message for someone without Manage relief catalogue and reads no office', async () => {
    const { api, render } = await setup({ who: person(['View']) });
    expect(render()).toContain('Starting a relief operation needs Manage relief catalogue');
    expect(api.context).not.toHaveBeenCalled();
  });

  it('does not offer the first operation when the programs could not all be read', async () => {
    const { api, render } = await setup({ complete: false });
    const text = render();
    expect(text).toContain('The relief programs could not all be read');
    expect(text).not.toContain('Start the operation');
    expect(api.createCycle).not.toHaveBeenCalled();
  });
});
