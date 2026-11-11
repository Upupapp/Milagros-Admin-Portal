import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { signal } from '@angular/core';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { LiveCentreReview } from './centre-review';
import { CentreReviewApi } from '../../core/centre-review-api';
import { CentreConfigurationApi } from '../../core/centre-configuration-api';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
const centre = '11111111-1111-4111-8111-111111111111',
  configuration = '22222222-2222-4222-8222-222222222222',
  caseId = '33333333-3333-4333-8333-333333333333',
  uuid = '44444444-4444-4444-8444-444444444444',
  user = '55555555-5555-4555-8555-555555555555';
const actions = [
  'View',
  'View review private',
  'View review history',
  'Prepare administrative review',
  'Submit administrative review',
  'Decide administrative review',
  'Revoke administrative review',
  'Edit review provenance',
];
const boundary = {
  synthetic: true,
  real_policy: 'unavailable',
  operational_authority: 'unavailable',
  usable_capacity: null,
  occupancy: null,
  reservations: null,
};
describe('connected synthetic review privacy exactness and ambiguity', () => {
  let api: any,
    configs: any,
    person: any,
    viewAs: any,
    manifest: any,
    policy: any,
    current: any,
    ctx: any;
  const ref = {
    uuid,
    kind: 'prepare',
    centre_id: centre,
    configuration_id: configuration,
    case_id: null,
  };
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('crypto', { randomUUID: () => uuid });
    const now = Date.now(),
      effective = new Date(now - 60000).toISOString(),
      expires = new Date(now + 3600000).toISOString();
    ctx = {
      ...boundary,
      user_id: user,
      person_id: 'viewer',
      actions: [...actions],
      synthetic_enabled: true,
      server_time: new Date(now).toISOString(),
      limits: {},
    };
    const trust = {
      id: configuration,
      version: 1,
      configuration_id: configuration,
      fixture_key: 'SYNTHETIC',
      purpose: 'synthetic_centre_administrative_review',
      source: 'SYNTHETIC source',
      source_revision: 'S1',
      effective,
      expires,
      revoked: false,
      required_evidence_ids: [],
      require_originals: true,
      designations: [
        {
          user_id: user,
          person_id: 'viewer',
          role: 'preparer',
          purpose: 'synthetic_centre_administrative_review',
          qualification_source: 'SYNTHETIC qualification',
          qualification_revision: 'Q1',
          effective,
          expires,
          revoked: false,
        },
      ],
    };
    trust.designations.push({
      ...trust.designations[0],
      user_id: configuration,
      person_id: 'reviewer',
      role: 'reviewer',
    });
    manifest = {
      centre_id: centre,
      profile_revision: 1,
      profile_sha256: 'a'.repeat(64),
      configuration_snapshot: { version: 4, source: 'Private snapshot canary' },
      configuration_id: configuration,
      configuration_version: 4,
      dependency_revision: 4,
      inventory_revision: 2,
      proposal_policy_revision: 1,
      proposal_status: 'draft',
      authority_policy: trust,
      provenance: null,
      input_authors: [],
      evidence: [],
    };
    policy = {
      ...boundary,
      configuration_id: configuration,
      private_fields: 'included',
      configured: true,
      policy: trust,
      provenance: null,
      server_time: ctx.server_time,
    };
    current = {
      ...boundary,
      case: {
        id: caseId,
        version: 1,
        configuration_id: configuration,
        centre_id: centre,
        prepared_by: user,
        prepared_person_id: 'viewer',
        state: 'draft',
        manifest: structuredClone(manifest),
        predecessor_id: null,
        captured_lineage_version: 1,
        reason: 'SYNTHETIC test case',
        decision_id: null,
        invalidated_at: null,
        invalidation_reasons: [],
        created_at: ctx.server_time,
        updated_at: ctx.server_time,
      },
      decision: null,
      lineage: { id: configuration, version: 1, current_case_id: null },
      applicability: { administratively_current: false, reasons: ['draft'], invalidated_at: null },
      current_manifest: structuredClone(manifest),
      comparison_available: true,
      server_time: ctx.server_time,
    };
    person = signal({
      id: 'viewer',
      scope: ['Bacolod'],
      superAdmin: false,
      tabs: { sakuna: { subs: ['centre-administrative-review'], items: {} } },
    });
    viewAs = signal(false);
    api = {
      context: vi.fn().mockImplementation(async () => structuredClone(ctx)),
      policy: vi.fn().mockImplementation(async () => structuredClone(policy)),
      manifest: vi.fn().mockImplementation(async () => structuredClone(manifest)),
      cases: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      current: vi.fn().mockImplementation(async () => structuredClone(current)),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      command: vi.fn(),
      receipt: vi.fn(),
      fence: vi.fn(),
    };
    configs = {
      identity: vi.fn().mockResolvedValue({ user: { id: user } }),
      centres: vi
        .fn()
        .mockResolvedValue({
          items: [
            {
              id: centre,
              name: 'SYNTHETIC Centre',
              barangay: 'Bacolod',
              configuration_id: configuration,
              profile_revision: 1,
            },
          ],
          next_cursor: null,
        }),
    };
    TestBed.configureTestingModule({
      imports: [LiveCentreReview],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ view: 'compare' })),
            queryParamMap: of(convertToParamMap({ centre })),
          },
        },
        { provide: AccessService, useValue: { current: person, viewingAs: viewAs } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: CentreReviewApi, useValue: api },
        { provide: CentreConfigurationApi, useValue: configs },
      ],
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it('refresh cannot discard an unretained in-memory original reference', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.reason = 'Synthetic';
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Error('Full');
    });
    await c.command('prepare');
    write.mockRestore();
    await c.refresh();
    expect(c.pending()).toEqual(ref);
    expect(c.corrupt()).toBe(true);
    expect(api.command).not.toHaveBeenCalled();
    c.retryRetention();
    expect(c.corrupt()).toBe(false);
    expect(c.pending()).toEqual(ref);
    expect(api.command).not.toHaveBeenCalled();
  });
  it('late command response after offline retains pending reference without private success', async () => {
    const f = await create(),
      c = f.componentInstance;
    let resolve!: (x: any) => void;
    api.command.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    c.reason = 'Synthetic';
    const command = c.command('prepare');
    await vi.waitFor(() => expect(api.command).toHaveBeenCalledTimes(1));
    c.offline();
    resolve(receipt());
    await command;
    expect(c.pending()).toEqual(ref);
    expect(c.receipt()).toBeNull();
    expect(c.current()).toBeNull();
    expect(c.policy()).toBeNull();
    expect(c.reason).toBe('');
  });
  it('root preparation requires explicit known null head after earlier drafts exist', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    expect(c.canNew()).toBe(false);
    await c.openCase(caseId);
    expect(c.canNew()).toBe(true);
    c.current.set({
      ...current,
      lineage: { ...current.lineage, current_case_id: caseId, version: 2 },
    });
    expect(c.canNew()).toBe(false);
  });
  async function create() {
    const f = TestBed.createComponent(LiveCentreReview);
    f.detectChanges();
    await vi.waitFor(() => expect(f.componentInstance.busy()).toBe(false));
    return f;
  }
  function install() {
    api.cases.mockImplementation(async () => ({
      items: [{ id: caseId, version: current.case.version, state: current.case.state }],
      next_cursor: null,
    }));
  }
  function receipt(kind = 'prepare', state = 'recorded') {
    return {
      client_uuid: uuid,
      configuration_id: configuration,
      kind,
      state,
      resource_id: state === 'recorded' ? caseId : null,
      resource_version: state === 'recorded' ? current.case.version : null,
      case_id: state === 'recorded' ? caseId : null,
      recorded_at: ctx.server_time,
      definitive_no_execution: state === 'closed_without_execution',
    };
  }
  it('initial no-case entry reads no current-case and sends zero domain commands', async () => {
    const f = await create(),
      c = f.componentInstance;
    expect(c.privateRead()).toBe(true);
    expect(c.canNew()).toBe(true);
    expect(api.current).not.toHaveBeenCalled();
    expect(api.command).not.toHaveBeenCalled();
    expect(api.fence).not.toHaveBeenCalled();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain(
      'Sample administrative review. It gives no real authority.',
    );
  });
  it('failed canonical manifest remains unavailable and never falls back to fixtures', async () => {
    api.manifest.mockRejectedValue(new ApiError(503, 'REVIEW_UNAVAILABLE', 'No source'));
    const f = await create(),
      c = f.componentInstance;
    expect(c.manifest()).toBeNull();
    expect(c.canNew()).toBe(false);
    expect(c.manifestError()).not.toContain('REVIEW_UNAVAILABLE');
    expect(api.command).not.toHaveBeenCalled();
  });
  it('source bootstrap is separate from provenance editing and reviewer self-appointment', async () => {
    const f = await create(),
      c = f.componentInstance;
    expect(c.designation('editor')).toBe(false);
    c.source = 'Synthetic';
    c.sourceRevision = 'S2';
    c.notes = 'Cannot appoint';
    await c.command('provenance');
    expect(api.command).not.toHaveBeenCalled();
    expect(c.designation('reviewer')).toBe(false);
  });
  it('explicit open renders immutable case and full canonical source details without automatic polling', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    expect(api.current).not.toHaveBeenCalled();
    await c.openCase(caseId);
    f.detectChanges();
    expect(c.canSubmit()).toBe(true);
    expect(f.nativeElement.textContent).toContain('Private snapshot canary');
    expect(api.current).toHaveBeenCalledTimes(1);
  });
  it('changed manifest and changed lineage independently block submit', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    await c.openCase(caseId);
    expect(c.canSubmit()).toBe(true);
    c.manifest.set({ ...manifest, dependency_revision: 5 });
    expect(c.canSubmit()).toBe(false);
    c.manifest.set(structuredClone(manifest));
    c.current.set({ ...current, lineage: { ...current.lineage, version: 2 } });
    expect(c.canSubmit()).toBe(false);
  });
  it('unknown response stores only five identifiers and never repeats prepare', async () => {
    api.command.mockRejectedValue(new ApiError(0, 'NETWORK', 'Lost'));
    const f = await create(),
      c = f.componentInstance;
    c.reason = 'SYNTHETIC private reason';
    await c.command('prepare');
    const raw = sessionStorage.getItem(c.recoveryKey)!;
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
      'case_id',
      'centre_id',
      'configuration_id',
      'kind',
      'uuid',
    ]);
    expect(raw).not.toContain('private');
    expect(c.policy()).toBeNull();
    expect(c.reason).toBe('');
    await c.command('prepare');
    expect(api.command).toHaveBeenCalledTimes(1);
    expect(c.pending()).toEqual(ref);
  });
  it('known command reads immutable receipt and current separately before clearing reference', async () => {
    api.command.mockImplementation(async () => {
      install();
      return receipt();
    });
    const f = await create(),
      c = f.componentInstance;
    c.reason = 'Synthetic prepare';
    await c.command('prepare');
    expect(c.receipt()?.resource_version).toBe(1);
    expect(c.current()?.case.version).toBe(1);
    expect(c.pending()).toBeNull();
    expect(api.command).toHaveBeenCalledWith(
      configuration,
      'prepare',
      {
        client_uuid: uuid,
        manifest,
        predecessor_id: null,
        expected_lineage_version: 0,
        reason: 'Synthetic prepare',
      },
      undefined,
    );
  });
  it('sameUUID recovery after fresh component instance uses GET only', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    sessionStorage.setItem(c.recoveryKey, JSON.stringify(ref));
    f.destroy();
    const g = await create(),
      next = g.componentInstance;
    api.receipt.mockResolvedValue(receipt());
    await next.recover();
    expect(api.command).not.toHaveBeenCalled();
    expect(api.fence).not.toHaveBeenCalled();
    expect(api.receipt).toHaveBeenCalledWith(configuration, uuid, expect.any(AbortSignal));
    expect(next.pending()).toBeNull();
  });
  it('unknown404 receipt is not absence and never auto-fences or clears', async () => {
    const f = await create(),
      c = f.componentInstance;
    sessionStorage.setItem(c.recoveryKey, JSON.stringify(ref));
    await c.refresh();
    api.receipt.mockRejectedValue(new ApiError(404, 'REVIEW_COMMAND_UNKNOWN', 'Unknown'));
    await c.recover();
    expect(c.pending()).toEqual(ref);
    expect(sessionStorage.getItem(c.recoveryKey)).toBe(JSON.stringify(ref));
    expect(api.fence).not.toHaveBeenCalled();
    expect(c.notice()).toContain('Nothing is cancelled, deleted, started or resent automatically');
  });
  it('explicit sameUUID terminal fence confirms nonexecution only with its original bound target', async () => {
    const f = await create(),
      c = f.componentInstance;
    sessionStorage.setItem(c.recoveryKey, JSON.stringify(ref));
    await c.refresh();
    api.fence.mockResolvedValue(receipt('prepare', 'closed_without_execution'));
    await c.recover(true);
    expect(api.fence).toHaveBeenCalledWith(configuration, uuid, 'prepare');
    expect(c.pending()).toBeNull();
    expect(c.receipt()?.definitive_no_execution).toBe(true);
    expect(api.command).not.toHaveBeenCalled();
  });
  it('mismatched receipt kind remains unresolved without discarding raw', async () => {
    const f = await create(),
      c = f.componentInstance;
    sessionStorage.setItem(c.recoveryKey, JSON.stringify(ref));
    await c.refresh();
    api.receipt.mockResolvedValue(receipt('submit'));
    await c.recover();
    expect(c.pending()).toEqual(ref);
    expect(c.receipt()).toBeNull();
  });
  it('storage write failure blocks request and preserves same reference in memory', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.reason = 'Synthetic';
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Error('Full');
    });
    await c.command('prepare');
    expect(api.command).not.toHaveBeenCalled();
    expect(c.corrupt()).toBe(true);
    expect(c.pending()).toEqual(ref);
    expect(c.canNew()).toBe(false);
  });
  for (const raw of ['{bad', 'null', '{"uuid":"bad"}'])
    it('corrupt raw retained with no replacement: ' + raw, async () => {
      const f = await create(),
        c = f.componentInstance;
      sessionStorage.setItem(c.recoveryKey, raw);
      await c.refresh();
      expect(c.corrupt()).toBe(true);
      expect(sessionStorage.getItem(c.recoveryKey)).toBe(raw);
      expect(c.canNew()).toBe(false);
      expect(api.command).not.toHaveBeenCalled();
    });
  it('private policy withholding does not become empty cases or permit writes', async () => {
    policy.private_fields = 'withheld';
    policy.policy = null;
    ctx.actions = ['View'];
    const f = await create(),
      c = f.componentInstance;
    expect(c.privateRead()).toBe(false);
    expect(api.cases).not.toHaveBeenCalled();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Private review details withheld');
  });
  it('configuration-private authority loss after a current response clears every protected value', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    await c.openCase(caseId);
    c.reason = 'Private canary';
    api.policy.mockResolvedValue({
      ...policy,
      private_fields: 'withheld',
      policy: null,
      provenance: null,
    });
    await c.openCase(caseId);
    expect(c.policy()).toBeNull();
    expect(c.current()).toBeNull();
    expect(c.manifest()).toBeNull();
    expect(c.events()).toEqual([]);
    expect(c.reason).toBe('');
    expect(c.receipt()).toBeNull();
  });
  it('late response cannot repopulate after offline context loss', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    let resolve!: (x: any) => void;
    api.current.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const read = c.openCase(caseId);
    await vi.waitFor(() => expect(api.current).toHaveBeenCalledTimes(1));
    c.offline();
    resolve(current);
    await read;
    expect(c.current()).toBeNull();
    expect(c.policy()).toBeNull();
    expect(c.reason).toBe('');
  });
  it('late authority context mismatch clears old details rather than retaining a result', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    ctx.actions = ['View'];
    await c.openCase(caseId);
    expect(c.current()).toBeNull();
    expect(c.policy()).toBeNull();
    expect(c.privateRead()).toBe(false);
  });
  it('previously invalidated historical case can be read without claiming revival', async () => {
    current.case.state = 'administratively_approved';
    current.case.invalidated_at = ctx.server_time;
    current.case.invalidation_reasons = ['input_manifest_changed'];
    current.case.version = 4;
    current.applicability = {
      administratively_current: false,
      reasons: ['input_manifest_changed'],
      invalidated_at: ctx.server_time,
    };
    install();
    const f = await create(),
      c = f.componentInstance;
    await c.openCase(caseId);
    expect(c.current()?.case.invalidated_at).toBe(ctx.server_time);
    expect(c.canDecide()).toBe(false);
    expect(c.canSubmit()).toBe(false);
  });
  it('unexpected new invalidation version observation stops without polling', async () => {
    install();
    const f = await create(),
      c = f.componentInstance;
    current.case.version = 2;
    current.case.invalidated_at = ctx.server_time;
    await c.openCase(caseId);
    expect(c.current()).toBeNull();
    expect(c.notice()).toContain('Stop here');
    expect(api.current).toHaveBeenCalledTimes(1);
  });
  it('unavailable bytes do not block reasoned reviewer revocation of an exact decision', async () => {
    policy.policy.designations[0].role = 'reviewer';
    current.case.state = 'administratively_approved';
    current.case.prepared_by = configuration;
    current.case.prepared_person_id = 'different';
    current.case.decision_id = uuid;
    current.decision = { id: uuid };
    current.current_manifest = null;
    install();
    const f = await create(),
      c = f.componentInstance;
    await c.openCase(caseId);
    expect(c.manifest()).toBeNull();
    expect(c.canRevoke()).toBe(true);
    expect(c.canDecide()).toBe(false);
  });
  it('input authors cannot decide/revoke even with a reviewer designation', async () => {
    policy.policy.designations[0].role = 'reviewer';
    current.case.prepared_by = configuration;
    current.case.prepared_person_id = 'different';
    current.case.state = 'submitted';
    current.case.manifest.input_authors = [user];
    current.current_manifest.input_authors = [user];
    manifest.input_authors = [user];
    install();
    const f = await create(),
      c = f.componentInstance;
    await c.openCase(caseId);
    expect(c.canDecide()).toBe(false);
    expect(c.separated()).toBe(false);
  });
  for (const flag of ['superAdmin', 'viewAs'])
    it('actual ' + flag + ' flag supplies no authority', async () => {
      const f = await create(),
        c = f.componentInstance;
      if (flag === 'superAdmin') person.update((p: any) => ({ ...p, superAdmin: true }));
      else viewAs.set(true);
      f.detectChanges();
      await vi.waitFor(() => expect(c.busy()).toBe(false));
      expect(c.privateRead()).toBe(false);
      expect(c.canNew()).toBe(false);
      expect(c.current()).toBeNull();
    });
});
