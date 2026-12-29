import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import {
  CentreConfigurationApi,
  OView,
  OReceipt,
  OContext,
  emptyOP,
  emptyOE,
  OEvidence,
  checklistText,
  readChecklist,
  resultOf,
} from '../../core/centre-configuration-api';
import { CentreOriginalsApi } from '../../core/centre-originals-api';
import { LiveCentreConfiguration } from './centre-configuration';
import { leaveConfiguration } from '../../core/configuration-guard';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
const centre = 'f05489ff-71e8-4e29-8f51-612168bc1428',
  id = '10000000-0000-4000-8000-000000000001',
  eid = '20000000-0000-4000-8000-000000000002';
const p: Person = {
  id: 'viewer',
  name: 'Normal viewer',
  role: 'Staff',
  superAdmin: false,
  scope: ['Bacolod'],
  tabs: { sakuna: { subs: ['centre-configuration'], items: {} } },
};
const actions = [
  'View',
  'Edit configuration inventory',
  'Record configuration evidence',
  'View private configuration evidence',
  'Edit configuration policy',
  'Submit configuration proposal',
  'View configuration history',
];
export function oFixture(version = 4): OView {
  const profile = {
    name: 'Synthetic managed center',
    barangay_id: centre,
    address: 'Synthetic address',
    reported_capacity: null,
    reported_status: 'Standby',
  };
  return {
    id,
    version,
    centre_id: centre,
    profile_revision: 1,
    profile_snapshot: profile,
    dependency_revision: 3,
    inventory_revision: 2,
    policy_revision: 1,
    inventory: { zones: [], rooms: [] },
    evidence: [],
    policy: { ...emptyOP(), proposed_receiving_offices: [] },
    proposal_status: 'draft',
    private_fields: 'included',
    current_profile: profile,
    current_configuration_version: version,
    current_dependency_revision: 3,
    current_inventory_revision: 2,
    current_policy_revision: 1,
    current_profile_revision: 1,
    profile_matches: true,
    server_time: '2026-10-16T12:00:00Z',
    freshness: 'server_rechecked',
    approval: { available: false, policy: 'unconfigured', reasons: ['source_authority_unverified'] },
    operational_authority: 'unavailable',
    usable_capacity: null,
    occupancy: null,
    reservations: null,
  };
}
function receipt(uuid: string, version = 1, resource = 'configuration'): OReceipt {
  return {
    client_uuid: uuid,
    configuration_id: id,
    centre_id: centre,
    resource_kind: resource as 'configuration' | 'evidence',
    resource_id: resource === 'evidence' ? eid : id,
    resource_version: resource === 'evidence' ? 3 : version,
    configuration_version: version,
    dependency_revision: 3,
    recorded_at: '2026-10-16T12:00:00Z',
  };
}
async function setup(created = false, view = 'overview', originals?: object) {
  const actor = signal(structuredClone(p)),
    as = signal(false),
    params = new BehaviorSubject(convertToParamMap({ view })),
    query = new BehaviorSubject(convertToParamMap({ centre }));
  const api = {
    context: vi.fn(async (): Promise<OContext> => ({
      person_id: actor().id,
      actions,
      approval_available: false,
      operational_authority: 'unavailable',
      server_time: '2026-10-16T12:00:00Z',
    })),
    identity: vi.fn(async () => ({ user: { id: actor().id === 'viewer' ? 'actual-owner' : 'other-owner' } })),
    centres: vi.fn(async () => ({
      items: [
        { id: centre, name: 'Synthetic managed center', barangay: 'Bacolod', profile_revision: 1, configuration_id: created ? id : null },
      ],
      next_cursor: null,
    })),
    offices: vi.fn(async () => ({ items: [], next_cursor: null })),
    get: vi.fn(async () => oFixture()),
    receipt: vi.fn(async (uuid: string) => receipt(uuid)),
    create: vi.fn(async (uuid: string) => receipt(uuid)),
    change: vi.fn(async (_id: string, _kind: string, key: { client_uuid: string }) => receipt(key.client_uuid, 5)),
    evidence: vi.fn(async (_id: string, key: { client_uuid: string }) => receipt(key.client_uuid, 5, 'evidence')),
    history: vi.fn(async () => ({ items: [], next_cursor: null })),
  };
  TestBed.configureTestingModule({
    imports: [LiveCentreConfiguration],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query } },
      { provide: AccessService, useValue: { mode: 'api', current: actor, viewingAs: as } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
      { provide: CentreConfigurationApi, useValue: api },
      ...(originals ? [{ provide: CentreOriginalsApi, useValue: originals }] : []),
    ],
  });
  const f = TestBed.createComponent(LiveCentreConfiguration);
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
  await vi.waitFor(() => expect(f.componentInstance.busy()).toBe(false));
  f.detectChanges();
  return { f, c: f.componentInstance, api, actor, as, params, query };
}
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
describe('Edge case N16 (25 Dec 2026): a Setup link the page can’t use', () => {
  it('a part that isn’t one opens the Overview, marked in the tabs', async () => {
    const { f, c } = await setup(true, 'xyz');
    expect(c.view()).toBe('overview');
    expect(f.nativeElement.querySelector('.utabs [aria-current="page"]')!.textContent).toContain('Overview');
    expect(f.nativeElement.querySelector('.ov')).not.toBeNull();
  });
  it('a center that isn’t theirs is said beside the choice', async () => {
    const { f, c, query } = await setup(true);
    query.next(convertToParamMap({ centre: 'bogus' }));
    await until(
      () => c.centreUnknown() && !c.busy(),
      () => f.detectChanges(),
    );
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('The center in that link isn’t one of yours. Choose a center above.');
  });
});
describe('S05-O frozen API integration safety', () => {
  it('GET-only null configuration is an honest not-created state and does not call create', async () => {
    const { f, c, api } = await setup();
    expect(c.chosen()?.configuration_id).toBeNull();
    expect(c.record()).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
    expect(f.nativeElement.textContent).toContain('No setup yet');
    expect(c.context()?.actions).toContain('Edit configuration inventory');
  });
  it('persists only minimal account/environment reference before ambiguous create and recovers original versus current with GET only', async () => {
    const { c, api } = await setup();
    api.create.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.write('create');
    const pending = c.pending()!;
    expect(pending.kind).toBe('create');
    const key = Object.keys(sessionStorage).find((k) => k.includes('s05-o.reference'))!;
    expect(Object.keys(JSON.parse(sessionStorage.getItem(key)!)).sort()).toEqual(['centre_id', 'kind', 'uuid']);
    expect(key).toContain('actual-owner');
    expect(c.writable('Edit configuration inventory')).toBe(false);
    await c.initialize();
    expect(c.pending()?.uuid).toBe(pending.uuid);
    await c.recover();
    expect(api.receipt).toHaveBeenCalledWith(pending.uuid, expect.any(AbortSignal));
    expect(c.receipt()?.configuration_version).toBe(1);
    expect(c.record()?.version).toBe(4);
    expect(c.pending()).toBeNull();
    expect(api.create).toHaveBeenCalledTimes(1);
  });
  it('keeps unknown/denied receipt unresolved and never resubmits or makes replacement', async () => {
    const { c, api } = await setup();
    api.create.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await c.write('create');
    for (const e of [new ApiError(403, 'MISSING_ACTION', 'denied'), new ApiError(0, 'NETWORK', 'lost')]) {
      api.receipt.mockRejectedValue(e);
      await c.recover();
      await c.write('create');
      expect(c.pending()).not.toBeNull();
      expect(api.create).toHaveBeenCalledTimes(1);
      expect(c.notice()).toMatch(/unclear/);
    }
  });
  it('review no. 1 (25 Dec 2026): a start that never arrived is said, and the page works on', async () => {
    const { c, api } = await setup();
    api.create.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.write('create');
    api.receipt.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unknown'));
    // The center can't be read again: nothing is certain, so the lock stays.
    api.centres.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.recover();
    expect(c.pending()).not.toBeNull();
    await c.recover();
    expect(c.pending()).toBeNull();
    expect(Object.keys(sessionStorage).some((k) => k.includes('s05-o.reference'))).toBe(false);
    expect(c.notice()).toBe('It was not saved. You can do it again.');
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(c.writable('Edit configuration inventory')).toBe(true);
  });
  it('review no. 1: evidence that never arrived comes back as typed and is sent on the same version', async () => {
    const { c, api } = await setup(true, 'assessment');
    c.fields.subject = 'Sample roof check';
    c.fields.claimed_assessor = 'Engineer’s Office Staff 1';
    c.fields.source = 'MDRRMO office';
    c.note = 'Sample remark';
    c.setResult('Ready');
    api.evidence.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.write('evidence');
    expect(c.notice()).toMatch(/unclear/);
    expect(c.fields.subject).toBe('');
    api.receipt.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unknown'));
    await c.recover();
    expect(c.pending()).toBeNull();
    expect(c.notice()).toBe('It was not saved. The evidence details you hadn’t saved are here again. Check them, then save.');
    expect([c.fields.subject, c.fields.source, c.note, c.fields.status]).toEqual([
      'Sample roof check',
      'MDRRMO office',
      'Sample remark',
      'Ready',
    ]);
    expect(api.evidence).toHaveBeenCalledTimes(1);
    await c.write('evidence');
    expect(api.evidence).toHaveBeenCalledTimes(2);
    expect(api.evidence.mock.calls[1][1]).toEqual(expect.objectContaining({ expected_version: 4 }));
  });
  it('the corner says whether the setup was sent for review or taken back (29 Dec 2026)', async () => {
    const { c, api } = await setup(true, 'rooms');
    const may = { ...(await api.context()), actions: [...actions, 'Submit configuration proposal'] };
    api.context.mockResolvedValue(may);
    c.context.set(may);
    api.get.mockResolvedValue(oFixture(5));
    await c.write('submit');
    await c.write('withdraw');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['Center setup sent for review.', 'Center setup taken back from review.']);
  });
  it('review no. 1: what was typed is not offered again once the check finds it saved', async () => {
    const { c, api } = await setup(true, 'rooms');
    c.inventory.zones = [{ id: 'z1', name: 'Sample new zone', archived: false }];
    c.inventory.rooms = [
      { id: 'r1', zone_id: 'z1', name: 'Sample room', people: 10, accessible: 'Unknown', restrictions: '', archived: false },
    ];
    c.changed();
    api.change.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.write('inventory');
    expect(c.unsaved()).toBe(true);
    await c.recover();
    expect(c.notice()).toBe('Found what your last save recorded. Nothing was saved again.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('It was saved. Nothing was saved twice.');
    expect(c.unsaved()).toBe(false);
    expect(api.change).toHaveBeenCalledTimes(1);
  });
  it('blocks mutation immediately on actual actor/context change and clears private form state', async () => {
    const { f, c, api, actor } = await setup(true, 'assessment');
    c.fields.source = 'Private unsaved body';
    c.changed();
    actor.set({ ...p, id: 'other' });
    expect(c.writable('Record configuration evidence')).toBe(false);
    await c.write('evidence');
    expect(api.evidence).not.toHaveBeenCalled();
    f.detectChanges();
    await f.whenStable();
    expect(c.fields.source).toBe('');
    expect(c.pending()).toBeNull();
  });
  it('uses evidence version and distinct expected configuration version without leaking returned private metadata into fields', async () => {
    const { c, api } = await setup(true, 'assessment');
    const fields = { ...emptyOE('assessment'), subject: 'Synthetic assessment', source: 'Private source' };
    const evidence: OEvidence = {
      id: eid,
      version: 2,
      kind: 'assessment',
      withdrawn: false,
      // Test matrix D1.8: the full page checks the boxes the pop-up does, so this saved assessment has a result and a date.
      status: 'Ready',
      room_id: null,
      limit: null,
      unit: 'people',
      recorded_at: '2026-10-16T12:00:00Z',
      authorization: 'unverified',
      bindings: { profile_revision: 1, inventory_revision: 2, policy_revision: 1 },
      private: {
        subject: fields.subject,
        source: fields.source,
        claimed_assessor: 'Claimed',
        qualification_source: 'Unverified',
        source_revision: 'r1',
        effective: '2026-10-16T00:00:00Z',
        expires: null,
        finding: 'Synthetic',
        action: 'Synthetic',
        recorded_by: 'actual-user',
      },
      applicability: { approved: false, reasons: [] },
    };
    c.editEvidence(evidence);
    await c.write('evidence');
    const args = api.evidence.mock.calls[0] as unknown as [
      string,
      { expected_version: number; profile_revision: number },
      Record<string, unknown>,
      { id: string; configuration_version: number },
    ];
    expect(args[1].expected_version).toBe(2);
    expect(args[3]).toEqual({ id: eid, configuration_version: 4 });
    expect(args[2]['recorded_by']).toBeUndefined();
    expect(args[2]['private']).toBeUndefined();
    expect(args[2]['subject']).toBe(fields.subject);
  });
  it('keeps stale-conflict input until explicit current adoption and never retries', async () => {
    const { c, api } = await setup(true, 'rooms');
    c.inventory.zones = [{ id: centre, name: 'Retained draft', archived: false }];
    c.changed();
    api.change.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale'));
    api.get.mockResolvedValueOnce(oFixture(7));
    await c.write('inventory');
    expect(c.conflict()).toBe(true);
    expect(c.inventory.zones[0].name).toBe('Retained draft');
    expect(c.record()?.version).toBe(4);
    expect(c.latest()?.version).toBe(7);
    expect(c.pending()).toBeNull();
    expect(api.change).toHaveBeenCalledTimes(1);
  });
  const zone = (id: string, name: string) => ({ id, name, archived: false });
  it('desk check I2 (25 Dec 2026): what was typed can be kept on the newer setup', async () => {
    const { f, c } = await setup(true, 'rooms');
    c.record.set({ ...oFixture(), inventory: { zones: [zone('z1', 'Hall'), zone('z2', 'Annex')], rooms: [] } });
    c.inventory = { zones: [zone('z1', 'Main hall'), zone('z2', 'Annex'), zone('z3', 'Tent')], rooms: [] };
    c.changed();
    c.conflict.set(true);
    c.latest.set({ ...oFixture(7), inventory: { zones: [zone('z1', 'Hall'), zone('z2', 'New annex')], rooms: [] } });
    f.detectChanges();
    [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Keep what I typed')!.click();
    expect(c.record()!.version).toBe(7);
    expect(c.inventory.zones.map((z) => z.name)).toEqual(['Main hall', 'New annex', 'Tent']);
    expect(c.conflict()).toBe(false);
    expect(c.latest()).toBeNull();
    expect(c.dirty()).toBe(true);
  });
  it('I2: evidence being changed keeps the box changed here, and every other box takes what the other person saved (25 Dec 2026)', async () => {
    const { c } = await setup(true, 'assessment');
    const saved = (version: number, source: string, finding: string): OEvidence => ({
      id: eid,
      version,
      kind: 'assessment',
      withdrawn: false,
      status: 'Ready',
      room_id: null,
      limit: null,
      unit: 'people',
      recorded_at: '2026-10-16T12:00:00Z',
      authorization: 'unverified',
      bindings: { profile_revision: 1, inventory_revision: 2, policy_revision: 1 },
      private: {
        subject: 'Sample check',
        source,
        claimed_assessor: 'Claimed',
        qualification_source: '',
        source_revision: '',
        effective: '2026-10-16T00:00:00Z',
        expires: null,
        finding,
        action: 'Sample action',
        recorded_by: 'actual-user',
      },
      applicability: { approved: false, reasons: [] },
    });
    c.record.set({ ...oFixture(), evidence: [saved(2, 'Sample report', 'Sample finding')] });
    c.editEvidence(saved(2, 'Sample report', 'Sample finding'));
    c.fields.action = 'Typed here';
    c.changed();
    c.conflict.set(true);
    c.latest.set({ ...oFixture(7), evidence: [saved(3, 'Newer report', 'Newer finding')] });
    c.keepMine();
    expect([c.fields.action, c.fields.source, c.note]).toEqual(['Typed here', 'Newer report', 'Newer finding']);
    expect(c.record()!.version).toBe(7);
    expect(c.dirty()).toBe(true);
  });
  it('desk check X5 (25 Dec 2026): a short Wi-Fi drop hides the setup but gives back the zones and rooms typed', async () => {
    const { f, c, api } = await setup(true, 'rooms');
    c.inventory.zones = [zone('z1', 'Sample new zone')];
    c.changed();
    c.offline();
    f.detectChanges();
    expect(c.record()).toBeNull();
    expect(f.nativeElement.textContent).not.toContain('Sample new zone');
    expect(c.notice()).toContain('are kept and come back when you reconnect');
    const leaving = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    c.beforeUnload(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    // Leaving the page asks too, as nothing of it is saved yet.
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const leave = leaveConfiguration as unknown as (page: LiveCentreConfiguration) => boolean;
    expect(c.unsaved()).toBe(true);
    expect(TestBed.runInInjectionContext(() => leave(c))).toBe(false);
    expect(ask).toHaveBeenCalledExactlyOnceWith('What you typed isn’t saved. Leave this page and discard it?');
    ask.mockRestore();
    api.get.mockResolvedValue({ ...oFixture(5), inventory: { zones: [zone('z9', 'Saved meanwhile')], rooms: [] } });
    c.connected();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect(c.inventory.zones.map((z) => z.name)).toEqual(['Saved meanwhile', 'Sample new zone']);
    expect(c.dirty()).toBe(true);
    expect(c.notice()).toContain('are here again');
    expect(c.notice()).toContain('Someone else saved this setup meanwhile');
  });
  it('browser run CG5d (25 Dec 2026): a short signal loss gives back the capacity evidence typed', async () => {
    const { f, c } = await setup(true, 'capacity');
    c.fields.subject = 'Sample hall limit';
    c.fields.limit = 120;
    c.fields.source = 'Sample binder, page 2';
    c.changed();
    c.offline();
    f.detectChanges();
    expect(c.fields.subject).toBe('');
    expect(c.notice()).toContain('are kept and come back when you reconnect');
    c.connected();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect([c.fields.subject, c.fields.limit, c.fields.source]).toEqual(['Sample hall limit', 120, 'Sample binder, page 2']);
    expect(c.dirty()).toBe(true);
    expect(c.notice()).toBe('You’re back online, and the evidence details you hadn’t saved are here again. Check them, then save.');
  });
  it('CG5d: an assessment keeps its ticks and remark, and draft rules join what someone else saved', async () => {
    const { c, api } = await setup(true, 'assessment');
    c.ticks = { roof: true };
    c.note = 'Sample remark';
    c.policy.requirements = 'Sample requirement';
    c.roles = 'MSWDO';
    c.changed();
    c.offline();
    expect(c.policy.requirements).toBe('');
    const now = oFixture(5);
    now.policy!.source = 'Saved meanwhile';
    api.get.mockResolvedValue(now);
    c.connected();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect([c.ticks, c.note]).toEqual([{ roof: true }, 'Sample remark']);
    expect([c.policy.requirements, c.policy.source, c.roles]).toEqual(['Sample requirement', 'Saved meanwhile', 'MSWDO']);
    expect(c.notice()).toContain('evidence details and draft rules you hadn’t saved are here again');
    expect(c.notice()).toContain('Someone else saved this setup meanwhile');
  });
  it('CG5d: someone who may no longer see staff-only details, or another person, never gets them back', async () => {
    const { f, c, api, actor } = await setup(true, 'capacity');
    const type = () => {
      c.fields.source = 'Sample staff-only source';
      c.changed();
      c.offline();
    };
    type();
    api.get.mockResolvedValueOnce({ ...oFixture(), policy: null, private_fields: 'withheld' });
    c.connected();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect(c.fields.source).toBe('');
    expect(c.unsaved()).toBe(false);
    type();
    actor.update((a) => ({ ...a, id: 'someone-else' }));
    c.connected();
    f.detectChanges();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect(c.fields.source).toBe('');
    expect(c.unsaved()).toBe(false);
  });
  it('X5: another person signed in meanwhile never sees what was typed', async () => {
    const { f, c, actor } = await setup(true, 'rooms');
    c.inventory.zones = [zone('z1', 'Sample new zone')];
    c.changed();
    c.offline();
    actor.update((a) => ({ ...a, id: 'someone-else' }));
    c.connected();
    f.detectChanges();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect(JSON.stringify(c.inventory)).not.toContain('Sample new zone');
  });
  it('fails incomplete repeated page cursors or duplicate IDs rather than accepting partial state', async () => {
    const { c } = await setup();
    await expect(c.pages(async () => ({ items: [{ id: 'duplicate' }], next_cursor: 'again' }))).rejects.toThrow();
  });
  it('withholds failed-refresh currentness and clears sensitive inputs on private grant loss', async () => {
    const { c, api } = await setup(true, 'assessment');
    c.fields.source = 'Private draft';
    c.changed();
    api.context.mockResolvedValueOnce({
      person_id: 'viewer',
      actions: ['View', 'View configuration history'],
      approval_available: false,
      operational_authority: 'unavailable',
      server_time: '2026-10-16T12:00:00Z',
    });
    api.get.mockResolvedValueOnce({ ...oFixture(), policy: null, private_fields: 'withheld' });
    await c.refresh();
    expect(c.fields.source).toBe('');
    expect(c.record()?.private_fields).toBe('withheld');
    api.get.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'failed'));
    await c.refresh();
    expect(c.record()).toBeNull();
  });
  it('does not send a command when minimal reference storage cannot be guaranteed', async () => {
    const { c, api } = await setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw Error('no storage');
    });
    await c.write('create');
    expect(api.create).not.toHaveBeenCalled();
    expect(c.invalidRef()).toBe(true);
  });
});

describe('S05-O frozen nested summaries', () => {
  it('renders private-null evidence and policy as withheld rather than empty or approved', async () => {
    const { c, f } = await setup(true, 'overview');
    const r = oFixture();
    r.private_fields = 'withheld';
    r.policy = null;
    r.evidence = [
      {
        id: eid,
        version: 1,
        kind: 'capacity',
        withdrawn: false,
        status: 'Not assessed',
        room_id: null,
        limit: 0,
        unit: 'people',
        recorded_at: '2026-10-16T12:00:00Z',
        authorization: 'unverified',
        bindings: { profile_revision: 1, inventory_revision: 1, policy_revision: 1 },
        private: null,
        applicability: { approved: false, reasons: ['source_authority_unverified'] },
      },
    ];
    c.record.set(r);
    f.detectChanges();
    const t = f.nativeElement.textContent;
    expect(t).toContain('0 people');
    expect(t).toContain('You don’t have access to this evidence’s details.');
    expect(t).toContain('You don’t have access to the draft rules.');
    expect(t).toContain('No one has checked the source yet');
  });
  it('renders original historical versus current source/version separately with immutable room limits', async () => {
    const { c, f } = await setup(true, 'review');
    const old = oFixture(2);
    old.current_configuration_version = 9;
    old.current_profile_revision = 4;
    old.profile_matches = false;
    old.current_profile = { ...old.current_profile, name: 'New current source' };
    old.inventory = {
      zones: [{ id: 'zone', name: 'Old zone', archived: false }],
      rooms: [
        {
          id: 'room',
          zone_id: 'zone',
          name: 'Old room',
          people: 0,
          accessible: 'Unknown',
          restrictions: 'Original restriction',
          archived: false,
        },
      ],
    };
    c.history.set([{ id: 'history', action: 'inventory', actor_user_id: null, recorded_at: '2026-10-16T12:00:00Z', snapshot: old }]);
    f.detectChanges();
    const t = f.nativeElement.textContent;
    expect(t).toContain('Saved version · Inventory');
    expect(t).not.toContain('Snapshot v2');
    expect(t).toContain('New current source');
    expect(t).toContain('Old zone / Old room');
    expect(t).toContain('limit 0 people');
    expect(t).toContain('The profile changed');
    expect(t).not.toContain('Withheld');
  });
});

describe('S05-O recovery and draft context boundaries', () => {
  it('clears private command bodies on reload while preserving only the owner recovery reference', async () => {
    const { c, api } = await setup(true, 'assessment');
    c.fields.subject = 'Synthetic proposed assessment';
    c.fields.source = 'PRIVATE UNSAVED BODY';
    c.fields.claimed_assessor = 'Engineer’s Office Staff 1';
    c.setResult('Ready');
    c.changed();
    api.evidence.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'ambiguous'));
    await c.write('evidence');
    expect(c.pending()?.kind).toBe('evidence');
    const raw = Object.keys(sessionStorage)
      .filter((k) => k.includes('s05-o.reference'))
      .map((k) => sessionStorage.getItem(k))
      .join('');
    expect(raw).not.toContain('PRIVATE UNSAVED BODY');
    const uuid = c.pending()!.uuid;
    await c.initialize();
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.fields.source).toBe('');
    expect(api.evidence).toHaveBeenCalledTimes(1);
  });
  it('retains dirty input and the selected center when center switching is cancelled', async () => {
    const { c } = await setup(true, 'rooms');
    c.inventory.zones = [{ id: centre, name: 'Retained zone', archived: false }];
    c.changed();
    const select = document.createElement('select');
    for (const value of [centre, id]) {
      const o = document.createElement('option');
      o.value = value;
      select.add(o);
    }
    select.value = id;
    vi.spyOn(globalThis, 'confirm').mockReturnValueOnce(false);
    await c.pick(id, select);
    expect(c.selected()).toBe(centre);
    expect(select.value).toBe(centre);
    expect(c.inventory.zones[0].name).toBe('Retained zone');
  });
  it('blocks corrupt recovery metadata instead of creating a replacement', async () => {
    const { c, api } = await setup();
    sessionStorage.setItem('milagros.s05-o.reference.v1:/api/v1:actual-owner:viewer', '{"uuid":"broken","body":"not permitted"}');
    await c.initialize();
    expect(c.invalidRef()).toBe(true);
    await c.write('create');
    expect(api.create).not.toHaveBeenCalled();
  });
  it('withholds current state if an acknowledged evidence result is missing from current GET', async () => {
    const { c, api } = await setup(true, 'assessment');
    c.fields.subject = 'Synthetic';
    c.fields.claimed_assessor = 'Engineer’s Office Staff 1';
    c.fields.source = 'MDRRMO office';
    c.setResult('Ready');
    await c.write('evidence');
    expect(c.receipt()).toBeNull();
    expect(c.record()).toBeNull();
    expect(c.pending()?.kind).toBe('evidence');
    expect(c.notice()).toMatch(/unclear/);
    expect(api.evidence).toHaveBeenCalledTimes(1);
  });
});

describe('S05-O manually supplied original references', () => {
  it('26 Dec 2026: Check what was saved with nothing typed says what is missing, instead of doing nothing', async () => {
    const { f, c, api } = await setup(true, 'review');
    const check = [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find(
      (b) => b.textContent!.trim() === 'Check what was saved',
    )!;
    expect(check.disabled).toBe(false);
    check.click();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('To look up an earlier save, type its reference first.');
    expect(api.receipt).not.toHaveBeenCalled();
    expect(c.pending()).toBeNull();
  });
  it('retains an unknown receipt kind after404 and later resolves the same evidence UUID without a replacement write', async () => {
    const { c, api } = await setup(true, 'review');
    const uuid = '50000000-0000-4000-8000-000000000001';
    c.manual.set(uuid);
    api.receipt.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'not visible yet'));
    await c.recover();
    expect(c.pending()).toEqual({ uuid, kind: 'lookup', centre_id: centre });
    api.receipt.mockResolvedValueOnce(receipt(uuid, 4, 'evidence'));
    const current = oFixture();
    current.evidence = [
      {
        id: eid,
        version: 3,
        kind: 'capacity',
        withdrawn: false,
        status: 'Not assessed',
        room_id: null,
        limit: 0,
        unit: 'people',
        recorded_at: '2026-10-16T12:00:00Z',
        authorization: 'unverified',
        bindings: { profile_revision: 1, inventory_revision: 1, policy_revision: 1 },
        private: null,
        applicability: { approved: false, reasons: [] },
      },
    ];
    api.get.mockResolvedValueOnce(current);
    await c.recover();
    expect(c.pending()).toBeNull();
    expect(c.receipt()?.resource_kind).toBe('evidence');
    expect(api.create).not.toHaveBeenCalled();
    expect(api.evidence).not.toHaveBeenCalled();
  });
});

const privacyCanary = 'UX002 PRIVATE CANARY';
function privateView() {
  const r = oFixture();
  r.policy!.source = privacyCanary + ' POLICY';
  r.evidence = [
    {
      id: eid,
      version: 1,
      kind: 'assessment',
      withdrawn: false,
      status: 'Not assessed',
      room_id: null,
      limit: null,
      unit: 'people',
      recorded_at: '2026-10-16T12:00:00Z',
      authorization: 'unverified',
      bindings: { profile_revision: 1, inventory_revision: 1, policy_revision: 1 },
      private: {
        subject: 'Synthetic assessment',
        claimed_assessor: privacyCanary + ' CLAIM',
        qualification_source: privacyCanary + ' QUAL',
        source: privacyCanary + ' SOURCE',
        source_revision: 'r1',
        effective: null,
        expires: null,
        finding: privacyCanary + ' FINDING',
        action: privacyCanary + ' ACTION',
        recorded_by: 'actual-owner',
      },
      applicability: { approved: false, reasons: [] },
    },
  ];
  return r;
}
function redactedView() {
  const r = privateView();
  r.policy = null;
  r.private_fields = 'withheld';
  r.evidence = r.evidence.map((e) => ({ ...e, private: null }));
  return r;
}
const privateLimited: OContext = {
  person_id: 'viewer',
  actions: ['View', 'View configuration history'],
  approval_available: false,
  operational_authority: 'unavailable',
  server_time: '2026-10-16T12:00:01Z',
};
function protectedState(c: LiveCentreConfiguration) {
  return JSON.stringify({
    record: c.record(),
    latest: c.latest(),
    receipt: c.receipt(),
    history: c.history(),
    fields: c.fields,
    policy: c.policy,
    editing: c.editing,
    roles: c.roles,
    approvers: c.approvers,
    manual: c.manual(),
    errors: c.errors(),
    notice: c.notice(),
  });
}
describe('UX-S05-O-002 same-actor private permission invalidation', () => {
  it('purges cached full comparison/receipt/history/drafts on action delta before adopting redacted current, with no private state or DOM resurrection', async () => {
    const { c, f, api } = await setup(true, 'overview');
    c.record.set(privateView());
    c.fields.source = privacyCanary + ' DRAFT';
    c.changed();
    api.get.mockResolvedValueOnce(privateView());
    await c.refresh();
    c.receipt.set(receipt('50000000-0000-4000-8000-000000000001'));
    c.history.set([
      { id: 'history', action: 'evidence', actor_user_id: 'actual-owner', recorded_at: '2026-10-16T12:00:00Z', snapshot: privateView() },
    ]);
    c.editing = privateView().evidence[0];
    c.errors.set([privacyCanary + ' ERROR']);
    f.detectChanges();
    expect(c.latest()?.private_fields).toBe('included');
    expect(f.nativeElement.textContent).toContain(privacyCanary);
    api.context.mockResolvedValueOnce(privateLimited);
    api.get.mockResolvedValueOnce(redactedView());
    await c.refresh();
    f.detectChanges();
    expect(c.latest()).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(c.history()).toEqual([]);
    expect(c.editing).toBeNull();
    expect(c.record()?.private_fields).toBe('withheld');
    expect(protectedState(c)).not.toContain(privacyCanary);
    expect(f.nativeElement.textContent).not.toContain(privacyCanary);
    expect(c.writable('Record configuration evidence')).toBe(false);
    await c.write('evidence');
    expect(api.evidence).not.toHaveBeenCalled();
  });
  it('purges full cached projections on denied refresh/offline, retains unresolved minimal UUID across reconnect, and never replaces it', async () => {
    const { c, f, api } = await setup(true, 'assessment');
    const pending = { uuid: '50000000-0000-4000-8000-000000000009', kind: 'evidence' as const, centre_id: centre };
    sessionStorage.setItem('milagros.s05-o.reference.v1:/api/v1:actual-owner:viewer', JSON.stringify(pending));
    c.pending.set(pending);
    c.record.set(privateView());
    c.latest.set(privateView());
    c.receipt.set(receipt(pending.uuid));
    c.fields.source = privacyCanary + ' DRAFT';
    api.context.mockRejectedValueOnce(new ApiError(403, 'MISSING_ACTION', 'revoked'));
    await c.refresh();
    f.detectChanges();
    expect(c.latest()).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(protectedState(c)).not.toContain(privacyCanary);
    expect(c.pending()).toEqual(pending);
    c.offline();
    expect(c.pending()).toEqual(pending);
    api.context.mockResolvedValue(privateLimited);
    api.get.mockResolvedValue(redactedView());
    c.connected();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    f.detectChanges();
    expect(c.pending()).toEqual(pending);
    expect(c.latest()).toBeNull();
    expect(protectedState(c)).not.toContain(privacyCanary);
    expect(f.nativeElement.textContent).not.toContain(privacyCanary);
    expect(c.writable('Edit configuration inventory')).toBe(false);
    expect(api.create).not.toHaveBeenCalled();
    expect(api.evidence).not.toHaveBeenCalled();
  });
  it('ignores a late full-private response after offline/reconnect establishes a redacted generation', async () => {
    const { c, f, api } = await setup(true, 'overview');
    let resolve!: (r: OView) => void;
    const late = new Promise<OView>((r) => (resolve = r));
    api.get.mockImplementationOnce(() => late);
    const oldRead = c.refresh();
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    c.offline();
    api.context.mockResolvedValue(privateLimited);
    api.get.mockResolvedValue(redactedView());
    c.connected();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    resolve(privateView());
    await oldRead;
    f.detectChanges();
    expect(c.record()?.private_fields).toBe('withheld');
    expect(c.latest()).toBeNull();
    expect(protectedState(c)).not.toContain(privacyCanary);
    expect(f.nativeElement.textContent).not.toContain(privacyCanary);
  });
  it('treats a redacted current projection as authority loss even if action-context change has not arrived yet', async () => {
    const { c, f, api } = await setup(true, 'assessment');
    c.latest.set(privateView());
    c.receipt.set(receipt('50000000-0000-4000-8000-000000000001'));
    c.fields.source = privacyCanary + ' DRAFT';
    c.changed();
    api.get.mockResolvedValueOnce(redactedView());
    await c.refresh();
    f.detectChanges();
    expect(c.latest()).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(c.writable('Record configuration evidence')).toBe(false);
    expect(protectedState(c)).not.toContain(privacyCanary);
    expect(f.nativeElement.textContent).not.toContain('Source / evidence reference · no uploads');
  });
  it('Overview (owner pick A): picker bar with the availability chips, underline tabs, figure tiles, rooms and what is withheld', async () => {
    const { f, c } = await setup(true, 'overview');
    const r = oFixture();
    r.inventory = {
      zones: [{ id: 'z', name: 'Sample zone 1', archived: false }],
      rooms: [
        { id: 'a', zone_id: 'z', name: 'Main hall', people: 300, accessible: 'Yes', restrictions: '', archived: false },
        { id: 'b', zone_id: 'z', name: 'Sample room 2', people: null, accessible: 'Unknown', restrictions: '', archived: false },
      ],
    };
    c.record.set(r);
    const readiness = (state: string, reasons: string[]) =>
      ({
        declaration: { state, decision: state === 'approved' ? { kind: 'approved' } : null },
        applicability: { available: !reasons.length, reasons },
        basis: null,
        counter: { counts: { present: 3, present_families: 1, reserved: 2, reserved_families: 1, rooms: [] } },
      }) as any;
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    const txt = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const bar = el.querySelector('.pbar')!;
    expect(txt(bar)).toContain('Center');
    // Desk check L16 (25 Dec 2026): approval and receiving are the center's readiness; unread, nothing is claimed.
    expect(txt(bar)).not.toContain('approved');
    expect(txt(bar)).not.toContain('evacuees');
    expect(txt(el.querySelector('.withheld-set'))).toContain('Whether it is approved, and who is inside, shows on its Readiness page');
    c.readiness.set(readiness('draft', ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED']));
    f.detectChanges();
    expect(txt(bar)).toContain('Not approved yet');
    expect(txt(bar)).toContain('Can’t receive evacuees now');
    expect(txt(bar)).toContain('Reload');
    expect([...el.querySelectorAll('.utabs a')].map(txt)).toEqual([
      'Overview',
      'Rooms and zones',
      'Capacity evidence',
      'Assessments',
      'Service gaps',
      'Draft policy',
      'Review and history',
    ]);
    expect(txt(el.querySelector('.utabs a[aria-current="page"]'))).toBe('Overview');
    expect([...el.querySelectorAll('.tiles dt')].map(txt)).toEqual(['Review', 'Reported capacity', 'People inside', 'Places reserved']);
    const rows = [...el.querySelectorAll('.ov table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map(txt));
    expect(rows).toEqual([
      ['Sample zone 1', 'Main hall', '300', 'Yes', 'In use'],
      ['Sample zone 1', 'Sample room 2', 'Unknown', 'Unknown', 'In use'],
    ]);
    const held = el.querySelector('.withheld-set')!;
    expect(txt(held)).toContain('Still needed');
    expect(txt(held)).toContain('No one has checked the source yet');
    expect(txt(held)).toContain('This applies to Super Admins too');
    expect(held.querySelector('a')?.getAttribute('href')).toContain('/sakuna/centre-configuration/policy');
    // Approved, with a family inside: the page says so and lists nothing as still needed.
    c.readiness.set(readiness('approved', []));
    f.detectChanges();
    expect(txt(bar)).toContain('Approved');
    expect(txt(bar)).toContain('Can receive evacuees');
    expect(txt(el.querySelector('.withheld-set'))).toContain('This center is approved and can receive evacuees.');
    expect(txt(el)).not.toContain('Still needed');
  });
});

describe('Setup pop-up: a part saves only once its required fields are filled (owner, 15 Dec 2026)', () => {
  it('names what each part still needs, keeps Save off, and writes nothing until it is filled', async () => {
    const { f, c, api } = await setup();
    // The full page keeps its own rules.
    expect(c.need('evidence')).toEqual([]);
    f.componentRef.setInput('centre', 'centre-x');
    c.inventory = { zones: [], rooms: [] };
    expect(c.need('inventory')).toEqual(['a zone in use', 'a room in use']);
    c.inventory = {
      zones: [{ id: 'z', name: 'Main', archived: false }],
      rooms: [{ id: 'r', zone_id: 'z', name: '', people: 10, accessible: 'Yes', restrictions: '', archived: false }],
    } as any;
    expect(c.need('inventory')).toEqual(['each room’s name']);
    // Test matrix B2.6: a limit below 0 is named on the page, not refused by the server as "Rooms people".
    c.inventory = {
      zones: [{ id: 'z', name: 'Main', archived: false }],
      rooms: [{ id: 'r', zone_id: 'z', name: 'Hall', people: -3, accessible: 'Yes', restrictions: '', archived: false }],
    } as any;
    expect(c.need('inventory')).toEqual(['each room’s limit as a whole number, 0 or more']);
    c.fields = { ...c.fields, kind: 'capacity', subject: '', effective: null, source: '', withdrawn: false };
    expect(c.need('evidence')).toEqual(['What this covers', 'Takes effect', 'a file, or where the evidence is']);
    // A chosen file stands in for where the evidence is.
    c.file.set(new File(['%PDF-1.4'], 'Building check.pdf', { type: 'application/pdf' }));
    expect(c.need('evidence')).toEqual(['What this covers', 'Takes effect']);
    c.file.set(null);
    c.fields = { ...c.fields, kind: 'assessment', subject: 'Fire safety', claimed_assessor: '', finding: '', status: 'Not assessed' };
    expect(c.need('evidence')).toEqual(['Who assessed it', 'the result', 'Takes effect', 'a file, or where the evidence is']);
    // Needs work and Failed say what needs to be done; Passed doesn't. What was found comes from the ticks.
    c.fields = { ...c.fields, claimed_assessor: 'Engineer’s Office Staff 1', effective: '2026-12-15T00:00:00Z', source: 'MDRRMO office' };
    c.setResult('Attention');
    expect(c.need('evidence')).toEqual(['What needs to be done']);
    c.setResult('Ready');
    expect(c.need('evidence')).toEqual([]);
    c.fields = { ...c.fields, effective: null };
    c.fields = { ...c.fields, withdrawn: true };
    expect(c.need('evidence')).toEqual([]);
    c.policy = { ...c.policy, source: '', effective: null, requirements: '' };
    expect(c.need('policy')).toEqual(['Source', 'Takes effect', 'Draft rules']);
    c.fields = { ...c.fields, withdrawn: false };
    await c.write('evidence');
    expect(api.evidence).not.toHaveBeenCalled();
  });
});

describe('Full page: Save names the empty boxes by their labels and sends nothing (test matrix D1.2, D1.4, D1.7–D1.9)', () => {
  const txt = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  it("rooms: the empty boxes turn red, one line names them, and a refusal names the page's columns", async () => {
    const { f, c, api } = await setup(true, 'rooms');
    c.inventory = {
      zones: [{ id: 'z', name: '', archived: false }],
      rooms: [{ id: 'r', zone_id: '', name: '', people: -1, accessible: 'Unknown', restrictions: '', archived: false }],
    } as any;
    c.changed();
    await c.write('inventory');
    f.detectChanges();
    expect(api.change).not.toHaveBeenCalled();
    const el: HTMLElement = f.nativeElement;
    expect(txt(el.querySelector('p.note.bad'))).toBe(
      'Fill in the boxes in red: Zone name, Room name, Zone, Limit (a whole number, 0 or more). Nothing was saved.',
    );
    expect(el.querySelectorAll('[aria-invalid="true"]').length).toBe(4);
    // Filled in and saved again, a refusal from the server reads as the page's columns, never "Rooms people".
    c.inventory = {
      zones: [{ id: 'z', name: 'Main', archived: false }],
      rooms: [{ id: 'r', zone_id: 'z', name: 'Hall', people: 10, accessible: 'Unknown', restrictions: '', archived: false }],
    } as any;
    api.change.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
        { path: '/inventory/rooms/0/people', message: 'Too small: expected number to be >=0' },
        { path: '/inventory/zones/0/name', message: 'Too small: expected string to have >=1 characters' },
      ]),
    );
    await c.write('inventory');
    expect(c.errors()).toEqual(['Some details need fixing. Limit: enter 0 or more. Zone name: fill this in.']);
  });
  it('evidence: each kind names its boxes as the form labels them, and a refusal says "Service", not "Fields subject"', async () => {
    const { f, c, api } = await setup(true, 'assessment');
    c.fields = { ...c.fields, subject: '', claimed_assessor: '', status: 'Not assessed', source: '' };
    await c.write('evidence');
    f.detectChanges();
    expect(api.evidence).not.toHaveBeenCalled();
    const el: HTMLElement = f.nativeElement;
    expect(txt(el.querySelector('p.note.bad'))).toBe(
      'Fill in the boxes in red: What this covers, Who assessed it, Result, Where the evidence is (or attach a file). Nothing was saved.',
    );
    for (const box of ['input[name="subject"]', 'input[name="claimed"]', '.seg', 'input[name="source"]'])
      expect(el.querySelector(box)!.getAttribute('aria-invalid')).toBe('true');
    // Service gaps ask only for the service.
    c.fields = { ...emptyOE('service'), effective: '2026-10-16T00:00:00Z' };
    expect(c.missingLine('evidence')).toBe('Fill in the boxes in red: Service. Nothing was saved.');
    c.fields = { ...c.fields, subject: 'Water supply' };
    expect(c.missingLine('evidence')).toBe('');
    api.evidence.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [{ path: '/fields/subject', message: 'Required' }]),
    );
    await c.write('evidence');
    expect(api.evidence).toHaveBeenCalledTimes(1);
    expect(c.errors()).toEqual(['Some details need fixing. Service: fill this in.']);
  });
  it('says another detail changed when the linked and current name and address are the same (test matrix D3.0)', async () => {
    const { f, c } = await setup(true, 'rooms');
    c.record.set({ ...oFixture(), profile_matches: false });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('another detail changed, such as its facilities or manager');
  });
  it('says beside Save that a change ends the readiness approval in force, with the people inside (test matrix D4.2)', async () => {
    const { f, c } = await setup(true, 'rooms');
    const approved = (reasons: string[]) =>
      ({
        declaration: { state: 'approved', decision: { kind: 'approved' } },
        applicability: { available: !reasons.length, reasons },
        basis: null,
        counter: { counts: { present: 3, present_families: 1, reserved: 0, reserved_families: 0, rooms: [] } },
      }) as any;
    c.readiness.set(approved([]));
    f.detectChanges();
    const said = 'Saving this change ends its readiness approval: check-in stops until it is approved again. 3 people are inside now.';
    expect([...f.nativeElement.querySelectorAll('p.note.warn')].map(txt)).toContain(said);
    // Once it has lapsed there is nothing to end.
    c.readiness.set(approved(['APPROVED_MATERIAL_CHANGED']));
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('ends its readiness approval');
    // 28 Dec 2026: a newer server goes on with the approval behind a version that waits, but a changed setup ends it there too.
    const inForce = { approved_at: '2026-12-01T00:00:00Z', expires: null, centre_limit: 80, rooms: [] };
    c.readiness.set({ ...approved([]), declaration: { state: 'submitted', decision: null }, in_force: inForce });
    f.detectChanges();
    expect([...f.nativeElement.querySelectorAll('p.note.warn')].map(txt)).toContain(said);
    // In the center page's Setup pop-up the center page says it.
    f.componentRef.setInput('centre', centre);
    f.componentRef.setInput('endsNote', said);
    expect(c.approvalNote()).toBe(said);
  });
});

describe('Evidence, simplified (owner, 15 Dec 2026)', () => {
  it('saves the result as the status the record keeps, and the ticks as What was found', () => {
    expect(resultOf('Ready')).toBe('Passed');
    expect(resultOf('Attention')).toBe('Needs work');
    expect(resultOf('Unavailable')).toBe('Failed');
    expect(resultOf('Not assessed')).toBe('');
    const ticks = { 'Exits clear': true, 'Toilets working': true };
    const text = checklistText(ticks, 'Ramp at the Annex is loose');
    expect(text).toBe(
      'In order: Exits clear, Toilets working.\nNot in order: Roof and walls sound, Water supply, Power or generator, Ramp or level entry.\nRamp at the Annex is loose',
    );
    expect(readChecklist(text)).toEqual({ ticks, note: 'Ramp at the Annex is loose' });
  });
  it('leaves an older typed finding as it was: no ticks, the text kept as the note', () => {
    const old = 'Exits blocked by stored chairs; cleared on 10 Dec.';
    expect(readChecklist(old)).toEqual({ ticks: {}, note: old });
    expect(checklistText({}, old)).toBe(old);
  });
  it('a new form takes effect now; a file is checked on this device before it is kept', async () => {
    const { f, c } = await setup();
    f.componentRef.setInput('centre', 'centre-x');
    c.writable = () => true;
    c.blankEvidence();
    expect(c.effectiveText()).toMatch(/^today, /);
    await c.takeFile(new File(['not a photo'], 'notes.txt', { type: 'text/plain' }));
    expect(c.file()).toBeNull();
    expect(c.fileError()).toContain('JPEG, PNG or WebP');
    await c.takeFile(new File(['%PDF-1.4 sample'], 'Building check.pdf', { type: 'application/pdf' }));
    expect(c.file()?.name).toBe('Building check.pdf');
    expect(c.fields.source_revision).toMatch(/^Uploaded /);
  });
});

describe('FI-26: "Fix in Setup" opens on the evidence to save again (live test D4.4)', () => {
  it('offers Save again for evidence the center’s readiness says is out of step, and outlines the one the link was for', async () => {
    const { f, c, api } = await setup(true, 'rooms');
    // This page's own check sees nothing wrong with it; the readiness check does.
    const ev = {
      id: eid,
      version: 1,
      kind: 'assessment',
      withdrawn: false,
      status: 'Ready',
      room_id: null,
      limit: null,
      unit: 'people',
      recorded_at: '2026-10-16T12:00:00Z',
      authorization: 'unverified',
      bindings: { profile_revision: 1, inventory_revision: 2, policy_revision: 1 },
      private: {
        subject: 'Safety check of the covered court',
        claimed_assessor: 'Engineer’s Office Staff 1',
        qualification_source: '',
        source: 'Sample inspection sheet',
        source_revision: 'Rev 1',
        effective: '2026-10-01T00:00:00Z',
        expires: null,
        finding: '',
        action: '',
        recorded_by: 'MDRRMO Staff 1',
      },
      applicability: { approved: false, reasons: [] },
    } as any;
    api.get.mockImplementation(async () => ({ ...oFixture(), evidence: [ev] }));
    expect(c.stale(ev)).toBe(false);
    f.componentRef.setInput('centre', centre);
    f.componentRef.setInput('part', 'assessment');
    f.componentRef.setInput('redo', [eid]);
    f.componentRef.setInput('focus', eid);
    c.record.set({ ...oFixture(), evidence: [ev] });
    expect(c.stale(ev)).toBe(true);
    const row = () => f.nativeElement.querySelector('.ev.focus') as HTMLElement | null;
    await until(
      () => !!row() && row()!.classList.contains('stale'),
      () => f.detectChanges(),
    );
    expect(row()!.textContent).toContain('Save it again so Readiness can use it.');
    expect(Array.from(row()!.querySelectorAll('button')).map((b) => b.textContent!.trim())).toContain('Save again');
    // EC-7 (25 Dec 2026): Draft policy says beforehand that a change of it puts this evidence out of date.
    const warned = () => f.nativeElement.textContent.includes('Saving a change here puts the evidence saved so far out of date');
    f.componentRef.setInput('part', 'policy');
    await until(
      () => !!f.nativeElement.querySelector('input[name="policy-source"]') && warned(),
      () => f.detectChanges(),
    );
    c.record.set({ ...oFixture(), evidence: [{ ...ev, withdrawn: true }] });
    f.detectChanges();
    expect(warned()).toBe(false);
  });
});

describe('A file added with new evidence, on a weak line (review of 25 Dec 2026, no. 4)', () => {
  const kept = 'milagros.evidence-upload.v1:/api/v1:actual-owner:viewer';
  const upload = (uuid: string, state: string) => ({ client_uuid: uuid, state, file_id: state === 'committed' ? eid : null });
  /** Presses Add evidence with a file chosen; `originals` is how the uploads answer. */
  async function add(originals: Record<string, unknown>) {
    vi.stubGlobal('crypto', {
      randomUUID: () => '50000000-0000-4000-8000-' + String(++uuids).padStart(12, '0'),
      subtle: { digest: async () => new Uint8Array(32).buffer },
    });
    const { c, api } = await setup(true, 'capacity', originals);
    const saved = oFixture(5);
    saved.evidence = [
      { id: eid, version: 3, kind: 'capacity', bindings: {}, private: null, applicability: { reasons: [] } } as unknown as OEvidence,
    ];
    api.get.mockResolvedValue(saved);
    const file = new File(['%PDF-'], 'Sample.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(5) });
    c.fields.subject = 'Sample hall';
    c.file.set(file);
    await c.write('evidence');
    return c;
  }
  let uuids = 0;
  it('a cut-off upload is remembered, and the next one cancels it first', async () => {
    const lost = new ApiError(0, 'NETWORK', '');
    const first = await add({ reserve: vi.fn(), transfer: vi.fn().mockRejectedValue(lost), cancel: vi.fn().mockRejectedValue(lost) });
    expect(first.notice()).toContain('The evidence is saved, but the file didn’t attach.');
    const note = JSON.parse(localStorage.getItem(kept)!);
    expect(note).toEqual({ configuration_id: id, evidence_id: eid, uuid: note.uuid, sending: 0 });
    TestBed.resetTestingModule();
    const next = {
      reserve: vi.fn(),
      transfer: vi.fn(async (_t: unknown, uuid: string) => upload(uuid, 'committed')),
      cancel: vi.fn(async (_t: unknown, uuid: string) => upload(uuid, 'closed_without_commit')),
      link: vi.fn(),
    };
    const second = await add(next);
    expect(next.cancel).toHaveBeenCalledTimes(1);
    expect(next.cancel).toHaveBeenCalledWith(note, note.uuid);
    expect(next.cancel.mock.invocationCallOrder[0]).toBeLessThan(next.reserve.mock.invocationCallOrder[0]);
    expect(second.notice()).toContain('Saved with the file attached.');
    expect(localStorage.getItem(kept)).toBeNull();
  });
  it('evidence whose answer got lost: the check says that its file was never sent, also after a reload (30 Dec 2026)', async () => {
    const { c, api } = await setup(true, 'capacity', { reserve: vi.fn() });
    const saved = oFixture(5);
    saved.evidence = [
      { id: eid, version: 3, kind: 'capacity', bindings: {}, private: null, applicability: { reasons: [] } } as unknown as OEvidence,
    ];
    c.fields.subject = 'Sample hall';
    c.file.set(new File(['%PDF-'], 'Sample.pdf', { type: 'application/pdf' }));
    api.evidence.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.write('evidence');
    expect(c.pending()?.file).toBe(true);
    // The name of the file stays out of the browser's note.
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('Sample.pdf');
    api.get.mockResolvedValue(saved);
    api.receipt.mockImplementation(async (uuid: string) => receipt(uuid, 5, 'evidence'));
    await c.initialize();
    expect(c.pending()?.file).toBe(true);
    await c.recover();
    expect(c.pending()).toBeNull();
    expect(c.notice()).toContain('The file you picked isn’t attached to it yet.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['It was saved, but the file you picked isn’t attached. Add it with Files beside the evidence.']);
  });
  it('attaching without an answer is not called "didn’t attach"', async () => {
    const c = await add({
      reserve: vi.fn(),
      transfer: vi.fn(async (_t: unknown, uuid: string) => upload(uuid, 'committed')),
      cancel: vi.fn(),
      link: vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', '')),
    });
    expect(c.notice()).toContain('we couldn’t confirm that the file attached');
    expect(c.notice()).not.toContain('didn’t attach');
    // The corner says the same, not that the file isn't there.
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual([c.notice()]);
  });
});
