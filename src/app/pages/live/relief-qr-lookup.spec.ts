import { TestBed } from '@angular/core/testing';
import { until } from '../../../testing/until';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefQrApi } from '../../core/relief-qr';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import { ReliefQrModel } from '../../core/relief-qr-model';
import { ReliefQrLookupPage } from './relief-qr-lookup';
import { ReliefApi } from '../../core/relief-api';
import { ReliefOperationsApi } from '../../core/relief-operations-api';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const cycle = '00000000-0000-4000-8000-0000000000c1';
const programPage = {
  items: [
    {
      program: { key: 'tulong_medical', label: 'Medical Assistance (AICS)' },
      applicable_assignment: null,
      can_open: { allowed: true, reasons: [] },
    },
  ],
  next_cursor: null,
  server_time: '2026-11-10T02:00:00Z',
};
const cycle2 = '00000000-0000-4000-8000-0000000000c2';
const reference = 'MLG-RD1.00000000-0000-4000-8000-0000000000a1';
const cyclePage = {
  items: [{ id: cycle, name: 'Sample relief cycle', code: 'SAMPLE-RELIEF-R2' }],
  next_cursor: null,
  server_time: '2026-11-10T02:00:00Z',
};
/** Two open cycles: nothing can be chosen for staff. */
const twoCycles = [
  { id: cycle, name: 'Sample relief cycle', code: 'SAMPLE-RELIEF-R2' },
  { id: cycle2, name: 'Second sample cycle', code: 'SAMPLE-RELIEF-R3' },
];
async function setup(
  opts: {
    who?: Person;
    viewingAs?: string | null;
    mode?: 'api' | 'local';
    query?: string;
    listsFail?: boolean;
    cycleItems?: Record<string, unknown>[];
    page?: typeof programPage;
    rules?: (key: string) => Promise<unknown>;
  } = {},
) {
  const programs = opts.listsFail ? vi.fn().mockRejectedValue(new Error('refused')) : vi.fn().mockResolvedValue(opts.page ?? programPage),
    cycles = opts.listsFail
      ? vi.fn().mockRejectedValue(new Error('refused'))
      : vi.fn().mockResolvedValue(opts.cycleItems ? { ...cyclePage, items: opts.cycleItems } : cyclePage);
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const lookup = vi.spyOn(ReliefQrModel.prototype, 'lookup').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/distribution-lookup', component: ReliefQrLookupPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefQrApi, useValue: {} },
      { provide: ReliefPhysicalApi, useValue: {} },
      { provide: ReliefOperationsApi, useValue: { programs, ...(opts.rules ? { rules: vi.fn(opts.rules) } : {}) } },
      { provide: ReliefApi, useValue: { cycles } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/distribution-lookup' + (opts.query ?? ''), ReliefQrLookupPage);
  const el = () => harness.routeNativeElement as HTMLElement;
  const render = () => {
    harness.fixture.detectChanges();
    return el().textContent ?? '';
  };
  render();
  return { harness, page, lookup, current, signedIn, render, el, programs, cycles };
}

const listed = async (x: Awaited<ReturnType<typeof setup>>) =>
  until(
    () => x.page.listsRead(),
    () => x.render(),
  );

describe('ReliefQrLookupPage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('prefills the program and cycle from the physical record link', async () => {
    const x = await setup({ query: '?program=sample-program&cycle=' + cycle });
    expect(x.page.model.program()).toBe('sample-program');
    expect(x.page.model.cycle()).toBe(cycle);
    expect(x.render()).toContain('Look up a relief QR code');
  });

  it('offers Program and Cycle as pickers from the program and relief-cycle lists, keeping a linked value', async () => {
    const x = await setup({ query: '?program=sample-program', cycleItems: twoCycles });
    await until(
      () => x.page.listsRead(),
      () => x.render(),
    );
    const text = x.render();
    const program = x.el().querySelector('select[name=program]') as HTMLSelectElement,
      cycleSelect = x.el().querySelector('select[name=cycle]') as HTMLSelectElement;
    expect(program).not.toBeNull();
    expect(cycleSelect).not.toBeNull();
    expect(text).toContain('Medical Assistance (AICS)');
    expect(text).toContain('Sample relief cycle · SAMPLE-RELIEF-R2');
    expect(text).toContain('sample-program (from the request link)');
    expect([...cycleSelect.options].map((o) => o.value)).toContain(cycle);
    expect(x.cycles).toHaveBeenCalledWith({ cursor: undefined, limit: 50 }, expect.anything());
  });

  it('keeps Program and Cycle typed when the lists cannot be read', async () => {
    const x = await setup({ listsFail: true });
    await until(
      () => x.page.listsRead(),
      () => x.render(),
    );
    const text = x.render();
    expect(x.el().querySelector('input[name=program]')).not.toBeNull();
    expect(x.el().querySelector('input[name=cycle]')).not.toBeNull();
    expect(text).toContain('could not be read with your access');
  });

  it('caps the prefilled values at the field lengths', async () => {
    const x = await setup({ query: '?program=' + 'p'.repeat(250) + '&cycle=' + cycle + '-extra' });
    expect(x.page.model.program()).toHaveLength(200);
    expect(x.page.model.cycle()).toBe(cycle);
  });

  it('offers no lookup without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup({ ...opts, query: '?program=sample-program' });
      expect(x.render()).toContain('Sign in with your own relief staff account to look up QR codes.');
      expect(x.el().querySelector('form')).toBeNull();
      x.page.model.update('reference', 'MLG-RD1.' + cycle);
      x.page.lookup();
      expect(x.lookup).not.toHaveBeenCalled();
      expect(x.page.model.reference()).toBe('');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('looks up only for an allowed account, and the next family clears only the code and result', async () => {
    const x = await setup({ query: '?program=sample-program&cycle=' + cycle });
    x.page.model.update('reference', 'MLG-RD1.' + cycle);
    x.page.lookup();
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.next();
    expect(x.page.model.reference()).toBe('');
    expect(x.page.model.result()).toBeNull();
    expect(x.page.model.program()).toBe('sample-program');
    expect(x.page.model.cycle()).toBe(cycle);
  });

  it('chooses the only program and the only open cycle, and shows them as this hand-out', async () => {
    const x = await setup();
    await listed(x);
    expect(x.page.model.program()).toBe('tulong_medical');
    expect(x.page.model.cycle()).toBe(cycle);
    const text = x.render();
    expect(text).toContain('This hand-out');
    expect(text).toContain('Medical Assistance (AICS)');
    expect(text).toContain('Sample relief cycle · SAMPLE-RELIEF-R2');
    expect(text).toContain('Kept for every family you scan');
    expect(x.el().querySelector('select[name=cycle]')).toBeNull();
  });

  it('offers only programs with a published relief rule, and fills in that rule’s cycle (owner, 17 Dec 2026)', async () => {
    const row = (key: string, label: string) => ({
      program: { key, label },
      applicable_assignment: null,
      can_open: { allowed: true, reasons: [] },
    });
    const published = (key: string) => ({
      head: {
        active: {
          material: {
            cycle_id: cycle2,
            items: [{ item_id: 'i1', unit: { unit_code: 'pack', precision: 0 }, quantity_rule: { kind: 'exact', amount: '1' } }],
            coverage: { unit: 'canonical_family', repeat: 'once_per_cycle' },
          },
        },
      },
      options: { items: [{ id: 'i1', label: 'Family food pack' }] },
      program: { key },
    });
    const x = await setup({
      cycleItems: twoCycles,
      page: {
        ...programPage,
        items: [
          row('tulong_medical', 'Medical Assistance (AICS)'),
          row('tulong_food', 'Food / Relief Assistance'),
          row('tesda', 'TESDA Skills Training Registration'),
        ],
      },
      rules: async (key) => (key === 'tulong_food' ? published(key) : { head: { active: null }, options: { items: [] } }),
    });
    await listed(x);
    expect(x.page.programs()?.map((p) => p.label)).toEqual(['Food / Relief Assistance']);
    expect(x.page.model.program()).toBe('tulong_food');
    expect(x.page.model.cycle()).toBe(cycle2);
  });

  it('never chooses a closed or switched-off cycle for staff', async () => {
    const x = await setup({
      cycleItems: [
        { id: cycle, name: 'Closed sample cycle', code: 'SAMPLE-OLD', closes_at: '2020-01-01T00:00:00Z' },
        { id: cycle2, name: 'Off sample cycle', code: 'SAMPLE-OFF', active: false },
      ],
    });
    await listed(x);
    expect(x.page.model.program()).toBe('tulong_medical');
    expect(x.page.model.cycle()).toBe('');
    expect(x.el().querySelector('select[name=cycle]')).not.toBeNull();
  });

  it('looks a scanned family up at once, and waits for the hand-out when it is not chosen yet', async () => {
    const x = await setup({ cycleItems: twoCycles });
    await listed(x);
    x.page.setReference(reference);
    expect(x.lookup).not.toHaveBeenCalled();
    x.page.setCycle(cycle);
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.next();
    x.page.setReference(reference.slice(0, -1));
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.setReference(reference);
    expect(x.lookup).toHaveBeenCalledTimes(2);
  });

  it('keeps the chosen hand-out for this account after a reload', async () => {
    const x = await setup({ cycleItems: twoCycles });
    await listed(x);
    x.page.setCycle(cycle2);
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const y = await setup({ cycleItems: twoCycles });
    await listed(y);
    expect(y.page.model.program()).toBe('tulong_medical');
    expect(y.page.model.cycle()).toBe(cycle2);
    TestBed.resetTestingModule();
    const other = await setup({ who: person(['View'], 'another-person'), cycleItems: twoCycles });
    await listed(other);
    expect(other.page.model.cycle()).toBe('');
  });

  it('looks nothing up while the hand-out is being changed, until Use this hand-out', async () => {
    const x = await setup({ cycleItems: twoCycles, query: '?program=tulong_medical&cycle=' + cycle });
    await listed(x);
    const change = [...x.el().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Change') as HTMLButtonElement;
    change.click();
    x.render();
    expect(x.el().querySelector('select[name=cycle]')).not.toBeNull();
    x.page.setCycle(cycle2);
    x.page.setReference(reference);
    expect(x.lookup).not.toHaveBeenCalled();
    const use = [...x.el().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Use this hand-out') as HTMLButtonElement;
    use.click();
    expect(x.lookup).toHaveBeenCalledOnce();
    expect(x.render()).toContain('Second sample cycle · SAMPLE-RELIEF-R3');
  });

  it('drops the typed reference when the signed-in account changes', async () => {
    const x = await setup({ query: '?program=sample-program' });
    x.page.model.update('reference', 'MLG-RD1.' + cycle);
    x.current.set(person(['View'], 'second-person'));
    x.signedIn.set({ id: 'second-person' });
    x.render();
    expect(x.page.model.reference()).toBe('');
    expect(x.page.model.program()).toBe('sample-program');
  });
});
