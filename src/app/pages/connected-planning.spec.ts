import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { ConnectedPlanning } from './connected-planning';
import { EvacuationPlanningApi, PlanningDetail, PlanningResult, PlanningContext } from '../core/evacuation-planning-api';
import { CentreConfigurationApi } from '../core/centre-configuration-api';
import { AccessService } from '../core/access';
import { ApiError } from '../core/api-client';
describe('connected planning privacy and pure comparison', () => {
  let api: any, config: any, access: any;
  const source = () =>
    ({
      source: {
        id: 'source',
        version: 1,
        label: 'NEW SYNTHETIC',
        family_id: 'family',
        office_id: 'office',
        centres: [{ centre_id: 'centre', rooms: [{ room_id: 'room' }] }],
        capacity: { expires: null },
        baseline_provenance: { expires: null },
        eligibility: { expires: null },
        receiver: { proof: { expires: null } },
        reservation: null,
      },
      identity: { source_sha256: 'hash', family_id: 'family', canonical_centres: [] },
      members: [
        {
          member_id: 'member',
          label: 'SYNTHETIC person',
          mobility: 'none',
          medical: 'none',
          assisted: 'none',
          current_state: 'not_present',
        },
      ],
      server_time: new Date().toISOString(),
    }) as unknown as PlanningDetail;
  const result = () =>
    ({
      identity: { source_sha256: 'hash' },
      pass: true,
      reasons: [],
      warnings: [],
      selected: [],
      selected_persons: 1,
      selected_families: 1,
      comparison_sha256: 'comparison',
      server_time: new Date().toISOString(),
    }) as unknown as PlanningResult;
  beforeEach(() => {
    api = {
      context: vi.fn().mockResolvedValue({
        user_id: 'actual',
        person_id: 'person',
        actions: ['View', 'View planning private', 'Compare evacuation plans'],
        max_selected: 31,
      } as PlanningContext),
      offices: vi.fn().mockResolvedValue({ items: [{ id: 'office', name: 'Assigned' }], next_cursor: null }),
      sources: vi.fn().mockResolvedValue({
        private_fields: 'included',
        items: [{ id: 'source', label: 'NEW SYNTHETIC' }],
        next_cursor: null,
      }),
      detail: vi.fn().mockResolvedValue(source()),
      compare: vi.fn().mockImplementation(() => Promise.resolve(result())),
    };
    config = { get: vi.fn() };
    access = {
      signedIn: signal({ id: 'actual' }),
      current: signal({ id: 'person' }),
      viewingAs: signal(false),
    };
    TestBed.configureTestingModule({
      imports: [ConnectedPlanning],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ view: 'eligibility' })) },
        },
        { provide: EvacuationPlanningApi, useValue: api },
        { provide: CentreConfigurationApi, useValue: config },
        { provide: AccessService, useValue: access },
      ],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  async function create() {
    const f = TestBed.createComponent(ConnectedPlanning);
    f.detectChanges();
    await f.whenStable();
    await f.componentInstance.readAccess();
    f.componentInstance.office = 'office';
    await f.componentInstance.readSources();
    f.componentInstance.sourceId = 'source';
    await f.componentInstance.readSource();
    return f;
  }
  it('does not auto-fetch private context and offers the five-step rail', () => {
    const f = TestBed.createComponent(ConnectedPlanning);
    f.detectChanges();
    expect(api.context).not.toHaveBeenCalled();
    expect(f.nativeElement.textContent).toContain('Sample planning only — no real operations');
    const steps = [...f.nativeElement.querySelectorAll('nav .vrail a')].map((a: Element) => a.textContent!.replace(/\s+/g, ' ').trim());
    expect(steps).toEqual([
      '1 Access and source',
      '2 Capacity & room source',
      '3 Selected-member comparison',
      '4 Receiving & reservations',
      '5 Compare',
    ]);
    // Nothing read yet: the member step shows what is withheld and leads back to step 1.
    expect(f.nativeElement.textContent).toContain('Private planning details withheld or not read');
    expect(f.nativeElement.querySelector('a[href="/sakuna/evacuation-planning/access"]')).toBeTruthy();
  });
  it('shows the members as a table with Compare as a bar under it, and the result in place', async () => {
    const f = await create(),
      c = f.componentInstance;
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('[aria-current="step"]')?.textContent).toContain('Selected-member comparison');
    expect(el.querySelector('table.members')?.textContent).toContain('SYNTHETIC person');
    expect(el.querySelector('table.members')?.textContent).toContain('Select to map rooms');
    const bar = el.querySelector('.cbar')!;
    expect(bar.textContent).toContain('0 people / 0 family');
    expect((bar.querySelector('button') as HTMLButtonElement).disabled).toBe(true);
    c.select('member', true);
    f.detectChanges();
    await f.whenStable();
    expect(el.querySelectorAll('table.members select')).toHaveLength(2);
    expect(bar.textContent).toContain('1 person / 1 family');
    (bar.querySelector('button') as HTMLButtonElement).click();
    await f.whenStable();
    f.detectChanges();
    expect(api.compare).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.result.ok')?.textContent).toContain('Fit its sample constraints');
    expect(bar.textContent).toContain('History · 1');
    // The rail marks the source and the steps before this one done, and names the source at its foot.
    expect(el.querySelectorAll('.vrail li.done')).toHaveLength(2);
    expect(el.querySelector('.srcbox')?.textContent).toContain('NEW SYNTHETIC');
    expect(el.querySelector('.srcbox')?.textContent).toContain('Assigned');
  });
  it('sends only canonical mapping, intent, family/source and expected hash; no counts/actor/UUID', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.select('member', true);
    c.mapMember('member', 'destination', 'centre/room');
    await c.compare();
    expect(api.compare.mock.calls[0][0]).toEqual({
      source_id: 'source',
      family_id: 'family',
      intent: 'arrival',
      mappings: [
        {
          member_id: 'member',
          source: null,
          destination: { centre_id: 'centre', room_id: 'room' },
        },
      ],
      expected_source_sha256: 'hash',
    });
    expect(c.result()?.pass).toBe(true);
    expect(c.history()).toHaveLength(1);
  });
  it('HTTP-success blocked comparison stays blocked and never becomes movement', async () => {
    api.compare.mockResolvedValue({
      ...result(),
      pass: false,
      reasons: ['room_capacity_exceeded'],
      proposed: null,
      deltas: null,
    });
    const c = (await create()).componentInstance;
    c.select('member', true);
    await c.compare();
    expect(c.result()?.pass).toBe(false);
    expect(c.result()?.proposed).toBeNull();
    expect(c.result()?.reasons).toContain('room_capacity_exceeded');
  });
  it('revert keeps original immutable and historical until explicit new comparison', async () => {
    const c = (await create()).componentInstance;
    c.select('member', true);
    await c.compare();
    const original = c.result();
    c.intent = 'receive';
    c.invalidate();
    c.intent = 'arrival';
    c.invalidate();
    expect(c.stale()).toBe(true);
    expect(c.result()).toBe(original);
    expect(api.compare).toHaveBeenCalledTimes(1);
  });
  it('offline clears every private panel, selection, source summary and history; no automatic replay', async () => {
    const c = (await create()).componentInstance;
    c.select('member', true);
    await c.compare();
    c.offline();
    expect(c.detail()).toBeNull();
    expect(c.result()).toBeNull();
    expect(c.history()).toEqual([]);
    expect(c.selected).toEqual([]);
    expect(c.sources()).toEqual([]);
    c.connected();
    expect(api.compare).toHaveBeenCalledTimes(1);
  });
  it('suppresses late source response after context loss', async () => {
    const c = (await create()).componentInstance;
    let done!: (v: PlanningDetail) => void;
    api.detail.mockImplementationOnce(() => new Promise((r) => (done = r)));
    const read = c.readSource();
    c.offline();
    done(source());
    await read;
    expect(c.detail()).toBeNull();
    expect(c.configurations()).toEqual([]);
  });
  it('suppresses late comparison after inputs change', async () => {
    const c = (await create()).componentInstance;
    c.select('member', true);
    let done!: (v: PlanningResult) => void;
    api.compare.mockImplementationOnce(() => new Promise((r) => (done = r)));
    const compare = c.compare();
    c.invalidate();
    done(result());
    await compare;
    expect(c.result()).toBeNull();
    expect(c.history()).toEqual([]);
  });
  it('actual account/view-as change clears private state', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.select('member', true);
    await c.compare();
    access.viewingAs.set(true);
    f.detectChanges();
    await f.whenStable();
    expect(c.detail()).toBeNull();
    expect(c.history()).toEqual([]);
    expect(c.context()).toBeNull();
  });
  it('403 clears all cached private source data and does not infer absence', async () => {
    const c = (await create()).componentInstance;
    c.select('member', true);
    api.compare.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'private'));
    await c.compare();
    expect(c.detail()).toBeNull();
    expect(c.sources()).toEqual([]);
    expect(c.notice()).toContain('Private data cleared.');
    expect(c.notice()).not.toContain('does not mean there are no records');
  });
  it('explicit withheld list is not an empty-record claim', async () => {
    const c = (await create()).componentInstance;
    api.sources.mockResolvedValue({ private_fields: 'withheld', items: null, next_cursor: null });
    await c.readSources();
    expect(c.sources()).toEqual([]);
    expect(c.notice()).toBe('Private planning fields withheld.');
  });
  it('enforces31 selected members independently of larger server bound', async () => {
    const c = (await create()).componentInstance;
    c.context.update((v) => ({ ...v!, max_selected: 100 }));
    for (let i = 0; i < 32; i++) c.select('member' + i, true);
    expect(c.selected).toHaveLength(31);
  });
  it('changed server source identity clears response rather than adopting it', async () => {
    const c = (await create()).componentInstance;
    c.select('member', true);
    api.compare.mockResolvedValue({ ...result(), identity: { source_sha256: 'changed' } });
    await c.compare();
    expect(c.result()).toBeNull();
    expect(c.detail()).toBeNull();
    expect(c.notice()).toContain('Source identity changed');
  });
  it('does not store private comparison data in browser storage', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const c = (await create()).componentInstance;
    c.select('member', true);
    await c.compare();
    expect(set).not.toHaveBeenCalled();
  });
  it('rejects configuration/current source revision mismatch before rendering source', async () => {
    const d = source();
    d.identity.canonical_centres = [
      {
        centre_id: 'centre',
        configuration_id: 'config',
        profile_revision: 2,
        configuration_version: 3,
        dependency_revision: 4,
        profile_sha256: 'p',
        configuration_sha256: 'c',
      },
    ];
    api.detail.mockResolvedValue(d);
    config.get.mockResolvedValue({
      id: 'config',
      centre_id: 'centre',
      private_fields: 'included',
      current_profile_revision: 1,
      current_configuration_version: 3,
      current_dependency_revision: 4,
    });
    const c = (await create()).componentInstance;
    expect(c.detail()).toBeNull();
    expect(c.configurations()).toEqual([]);
  });
  it('source change clears all prior comparisons and mapping', async () => {
    const c = (await create()).componentInstance;
    c.select('member', true);
    await c.compare();
    await c.readSource();
    expect(c.result()).toBeNull();
    expect(c.history()).toEqual([]);
    expect(c.mappings).toEqual({});
  });
});
