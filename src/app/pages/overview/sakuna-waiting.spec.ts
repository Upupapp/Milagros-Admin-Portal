import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { AlertsApi } from '../../core/alerts-api';
import { ApiError } from '../../core/api-client';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { CommandApi } from '../../core/command-api';
import { CoordinationApi } from '../../core/coordination-api';
import { DamageApi } from '../../core/damage-api';
import { DisastersApi, PinnedDisasters } from '../../core/disasters-api';
import { EvacuationApi } from '../../core/evacuation-api';
import { BarangayIds } from '../../core/incident-register-api';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { PreparednessApi } from '../../core/preparedness-api';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { SakunaOverviewApi, awaitingValidation } from '../../core/sakuna-analytics-api';
import { overLimit } from '../../../testing/server-limits';
import { until } from '../../../testing/until';
import { SakunaOverview } from './sakuna-overview';
import { SakunaWaitingList, WaitingReader, waitingAccess, waitingShown } from './sakuna-waiting';

/**
 * FI-29 (24 Dec 2026): "Waiting for me" lists what waits for the signed-in person's action across Sakuna, oldest first,
 * each row opening its page; what the person made themselves is left out where the list says who made it.
 */
const HOUR = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

interface InboxAsked {
  centre_id: string;
  limit?: number;
  cursor?: string;
}
/** A family on its way to a center, as the receiving inbox gives it. */
const onItsWay = (n: string, family_name: string) => ({
  aggregate_id: 'agg' + n,
  display: { family_name },
  transfer: {
    id: 't' + n,
    state: 'in_transit',
    member_ids: ['m1', 'm2'],
    capabilities: { receive: { allowed: true, reasons: [] } },
  },
});
/** As the server: a page of the receiving inbox larger than it gives is refused. */
const refuseTooMany = (q?: InboxAsked) => {
  if (overLimit('/staff/normal-transfer/receiving-inbox', q?.limit))
    throw new ApiError(400, 'VALIDATION_FAILED', 'Too many rows asked for');
};

function apis() {
  return {
    command: {
      list: vi.fn(async () => ({
        items: [
          {
            id: 'k1',
            ref: 'IR-2026-0101',
            barangay: 'Tawad',
            intake: { type: 'flood' },
            assessment: { type: 'flood' },
            phase: 'closure_review',
            closure: { outcome: 'resolved', proposed_by_user_id: 'u-other', proposed_at: ago(50) },
            updated_at: ago(50),
          },
          {
            id: 'k2',
            ref: 'IR-2026-0102',
            barangay: 'Bara',
            intake: { type: 'fire' },
            assessment: { type: 'fire' },
            phase: 'closure_review',
            closure: { outcome: 'resolved', proposed_by_user_id: 'u-me', proposed_at: ago(40) },
            updated_at: ago(40),
          },
        ],
        next_cursor: null,
      })),
      receiving: vi.fn(async () => ({
        items: [
          { id: 'h1', incident_ref: 'IR-2026-0103', summary: 'Two families moved', state: 'pending', current: true, created_at: ago(3) },
          { id: 'h2', incident_ref: 'IR-2026-0104', summary: '', state: 'acknowledged', current: true, created_at: ago(5) },
        ],
        next_cursor: null,
      })),
    },
    alerts: {
      list: vi.fn(async () => ({
        items: [
          {
            id: 'a1',
            state: 'Draft',
            content: { title: 'Sample flood advisory', audience: 'municipality_public' },
            review: null,
            approval: null,
            updated_at: ago(30),
          },
          {
            id: 'a2',
            state: 'In_review',
            content: { title: 'Sample advisory I reviewed', audience: 'communities' },
            review: { acting_person_id: 'p', recorded_at: ago(20) },
            approval: null,
            updated_at: ago(20),
          },
          {
            id: 'a4',
            state: 'In_review',
            content: { title: 'Sample advisory I wrote', audience: 'communities' },
            review: { acting_person_id: 'p-other', recorded_at: ago(15) },
            approval: null,
            updated_at: ago(15),
          },
          {
            id: 'a3',
            state: 'Published',
            content: { title: 'Sample published advisory', audience: 'communities' },
            review: null,
            approval: null,
            updated_at: ago(1),
          },
        ],
        next_cursor: null,
      })),
      // Who wrote one is on the advisory itself, not in the list.
      get: vi.fn(async (id: string): Promise<{ written_by_me?: boolean }> => ({ written_by_me: id === 'a4' })),
      history: vi.fn(async (_id: string, _cursor?: string): Promise<{ items: unknown[]; next_cursor: string | null }> => ({
        items: [],
        next_cursor: null,
      })),
    },
    // No contact waits unless a test says so.
    coordination: {
      list: vi.fn(async (): Promise<{ items: unknown[]; next_cursor: string | null }> => ({ items: [], next_cursor: null })),
      // The overview's phone numbers.
      publicList: vi.fn(async () => ({ items: [], next_cursor: null })),
    },
    readiness: {
      centres: vi.fn(async () => ({
        items: [
          { id: 'c1', name: 'Sample Center A', barangay: 'Tawad', profile_revision: 1 },
          { id: 'c2', name: 'Sample Center B', barangay: 'Bara', profile_revision: 1 },
        ],
        next_cursor: null,
      })),
      get: vi.fn(async (id: string) => ({
        capabilities: { approve: true },
        declaration:
          id === 'c1'
            ? { state: 'submitted', submission: { preparer_person_id: 'p-manager', recorded_at: ago(10) } }
            : { state: 'approved', submission: { preparer_person_id: 'p-manager', recorded_at: ago(100) } },
      })),
    },
    profiles: { list: vi.fn(async () => ({ items: [], next_cursor: null })) },
    preparedness: {
      identity: vi.fn(async () => ({ user: { id: 'u-me' } })),
      list: vi.fn(async () => ({
        items: [
          {
            group: 'pending',
            assessment: { id: 'r1', barangay_id: 'b-bara', barangay: 'Bara', recorded_by_user_id: 'u-other', updated_at: ago(70) },
          },
          {
            group: 'pending',
            assessment: { id: 'r2', barangay_id: 'b-tawad', barangay: 'Tawad', recorded_by_user_id: 'u-me', updated_at: ago(60) },
          },
        ],
        total: 2,
        groups: {},
        next_cursor: null,
      })),
    },
    damage: {
      list: vi.fn(async () => ({
        items: [
          { id: 'd-a1', barangay: 'Tawad', status: 'submitted', updated_at: ago(8) },
          { id: 'd-a2', barangay: 'Bara', status: 'validated', updated_at: ago(9) },
        ],
        next_cursor: null,
      })),
    },
    pinned: {
      refresh: vi.fn(async () => undefined),
      items: signal([{ id: 'd1', name: 'Sample Typhoon', state: 'active' }]),
      ordered: signal([{ id: 'd1', name: 'Sample Typhoon', state: 'active' }]),
      every: signal<object[]>([]),
      known: signal(true),
      failed: signal(null),
      open: vi.fn(async () => [{ id: 'd1', name: 'Sample Typhoon', state: 'active' }]),
    },
    intakes: {
      queue: vi.fn(async () => ({
        items: [
          {
            intake: { id: 'i1', stage: 'make_up_pending', program: { label: 'Food packs' } },
            family: { family_name: 'Sample Reyes family' },
            program: null,
          },
          { intake: { id: 'i2', stage: 'make_up_pending', program: null }, family: { family_name: 'Sample Santos family' }, program: null },
          { intake: { id: 'i3', stage: 'under_review', program: null }, family: { family_name: 'Sample Lopez family' }, program: null },
        ],
        next_cursor: null,
      })),
    },
    coverage: {
      decision: vi.fn(async (id: string) => ({
        actor: { person_id: 'p' },
        manual_decision: { actor: { person_id: id === 'i1' ? 'p-other' : 'p' }, recorded_at: ago(6), make_up: { approval: null } },
      })),
    },
    transfers: {
      context: vi.fn(async () => ({
        receiving_centre_ids: ['c1'],
        receiving_centres: [{ id: 'c1', label: 'Sample Center A' }],
        capabilities: { receive: { allowed: true, reasons: [] } },
      })),
      inbox: vi.fn(async (q?: InboxAsked): Promise<{ items: ReturnType<typeof onItsWay>[]; next_cursor: string | null }> => {
        refuseTooMany(q);
        return { items: [onItsWay('1', 'Sample Cruz family')], next_cursor: null };
      }),
    },
    // No family asked for help unless a test says so.
    evacuation: {
      openRequests: vi.fn(async (_cursor?: string): Promise<{ items: unknown[]; next_cursor: string | null }> => ({
        items: [],
        next_cursor: null,
      })),
    },
    // Nobody is recorded as dead, injured or missing unless a test says so.
    disasters: { list: vi.fn(async (): Promise<{ items: unknown[] }> => ({ items: [] })) },
    ids: { byName: async () => new Map([['Tawad', 'b-tawad']]) },
  };
}
type Apis = ReturnType<typeof apis>;
const ADMIN: Person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {} };

function providers(a: Apis, person: Person, viewingAs = false) {
  return [
    provideRouter([]),
    {
      provide: AccessService,
      useValue: {
        current: signal(person),
        signedIn: signal(person),
        viewingAs: signal(viewingAs ? person : null),
        scopeFilter: signal('ALL'),
        mode: 'api',
        tabs: signal([]),
      },
    },
    { provide: BarangayIds, useValue: a.ids },
    { provide: CommandApi, useValue: a.command },
    { provide: AlertsApi, useValue: a.alerts },
    { provide: CoordinationApi, useValue: a.coordination },
    { provide: CentreReadinessApi, useValue: a.readiness },
    { provide: CentreProfilesApi, useValue: a.profiles },
    { provide: PreparednessApi, useValue: a.preparedness },
    { provide: DamageApi, useValue: a.damage },
    { provide: PinnedDisasters, useValue: a.pinned },
    { provide: DisastersApi, useValue: a.disasters },
    { provide: ReliefIntakeApi, useValue: a.intakes },
    { provide: ReliefCoverageApi, useValue: a.coverage },
    { provide: NormalTransferApi, useValue: a.transfers },
    { provide: EvacuationApi, useValue: a.evacuation },
  ];
}

@Component({
  imports: [SakunaWaitingList],
  template: `<app-sakuna-waiting [reader]="reader" [barangay]="barangay()" />`,
})
class Host {
  readonly reader = new WaitingReader();
  readonly barangay = signal('');
}

async function renderList(person: Person = ADMIN, a: Apis = apis(), viewingAs = false) {
  TestBed.configureTestingModule({ providers: providers(a, person, viewingAs) });
  const f = TestBed.createComponent(Host);
  f.componentInstance.reader.load();
  f.detectChanges();
  await until(
    () => viewingAs || (f.componentInstance.reader.kinds().length > 0 && !f.componentInstance.reader.loading().length),
    () => f.detectChanges(),
  );
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const items = () => Array.from(el.querySelectorAll('tbody tr .it')).map((x) => x.textContent?.trim());
  const hrefs = () => Array.from(el.querySelectorAll('tbody td.act a')).map((x) => x.getAttribute('href'));
  return { f, el, a, items, hrefs };
}

describe('FI-29 Waiting for me', () => {
  it('S15: what a list of dead, injured and missing asks of this person, for each disaster', async () => {
    const a = apis(),
      none = { dead: 0, injured: 0, missing: 0, list_number: null, waiting: 0, to_check: 0, to_correct: 0, to_approve: false };
    a.disasters.list.mockResolvedValue({
      items: [
        { disaster: { id: 'd1', name: 'Sample Typhoon' }, figures: { casualties: { ...none, waiting: 3, to_check: 2, to_correct: 1 } } },
        { disaster: { id: 'd2', name: 'Sample Flood' }, figures: { casualties: { ...none, waiting: 1, to_approve: true } } },
        // Nobody recorded, and a server that doesn't keep the list yet.
        { disaster: { id: 'd3', name: 'Sample Fire' }, figures: { casualties: null } },
        { disaster: { id: 'd4', name: 'Older' }, figures: {} },
      ],
    });
    const doctor: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Check dead and injured'] } } },
    };
    const { items, hrefs, el } = await renderList(doctor, a);
    // None of them has a time it waits since, so they stand by name.
    expect(items()).toEqual(['Sample Flood', 'Sample Typhoon', 'Sample Typhoon']);
    expect(hrefs()).toEqual(['d2', 'd1', 'd1'].map((id) => '/sakuna/disasters/' + id + '/casualties'));
    expect(el.textContent).toContain('2 people to check on the list of dead, injured and missing');
    expect(el.textContent).toContain('1 entry returned to you: correct and save again');
    // Barangay staff add their own people; the checks are for the whole town.
    expect(waitingAccess({ ...doctor, scope: ['Tawad'] }, 'api').casualties).toBe(false);
  });

  it('lists what waits for the person from every list they act on, longest waiting first, each row opening its page', async () => {
    const { items, hrefs, el } = await renderList();
    expect(items()).toEqual([
      'Barangay Bara', // preparedness recorded by someone else, 70 h
      'IR-2026-0101 · Flooding', // closure proposed by someone else, 50 h
      'Sample flood advisory', // a draft to review, 30 h
      'Sample advisory I reviewed', // still to approve: only its writer may not, 20 h
      'Sample Center A', // readiness sent for approval, 10 h
      'Barangay Tawad · Sample Typhoon', // damage submitted, 8 h
      'Sample Reyes family', // make-up pack asked by someone else, 6 h
      'IR-2026-0103', // a handover sent to me, 3 h
      'Sample Cruz family', // on the way to my center
    ]);
    expect(hrefs()).toEqual([
      '/sakuna/barangay-preparedness/edit/b-bara?step=3',
      '/sakuna/command-and-response/closure-review/k1',
      '/sakuna/advisories-and-alerts/review/a1',
      '/sakuna/advisories-and-alerts/review/a2',
      '/sakuna/centre-readiness/c1',
      '/sakuna/damage-and-needs/review/d-a1',
      '/sakuna/relief-and-logistics/needs/i1',
      '/sakuna/command-and-response#inbox',
      '/sakuna/evacuee-monitoring/transfer/agg1?transfer=t1&phase=receive',
    ]);
    const text = el.textContent ?? '';
    expect(text).toContain('Receive 2 people on the way');
    // Left out: my own closure, preparedness and make-up pack; the advisory I wrote; a published one; an approved
    // center; a validated report; a confirmed handover; a request under review.
    for (const gone of ['IR-2026-0102', 'Barangay Tawad', 'Sample Santos family', 'Sample advisory I wrote', 'Sample published advisory'])
      expect(items()).not.toContain(gone);
    for (const gone of ['Sample Center B', 'IR-2026-0104', 'Sample Lopez family']) expect(text).not.toContain(gone);
  });

  describe('28 Dec 2026: the reports nobody has checked yet', () => {
    const report = (n: number, over: object = {}, triage: object | null = null) => ({
      id: 'r' + n,
      ref: 'IR-2026-02' + String(n).padStart(2, '0'),
      barangay: 'Tawad',
      phase: 'received',
      intake: { type: 'flood' },
      assessment: { type: 'flood', reported_urgency: 'moderate', ...over },
      triage,
      closure: null,
      created_at: ago(n),
      updated_at: ago(n),
    });
    const checker: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Verify'] } } },
    };
    const received = [
      report(9),
      report(5, {}, { decision: 'needs_information', severity: 'unknown' }),
      report(4, {}, { decision: 'duplicate', severity: 'unknown' }),
      report(3, {}, { decision: 'not_actionable', severity: 'unknown' }),
      report(2, { type: 'sos', reported_urgency: 'critical' }),
      report(1, { reported_urgency: 'critical' }),
    ];

    it('wait for whoever validates, urgent ones first, then the oldest; each opens on Check the report', async () => {
      const a = apis();
      a.command.list.mockImplementation((async (q: { phase?: string; limit?: number; cursor?: string }) => {
        if (overLimit('/staff/command-incidents', q.limit)) throw new ApiError(400, 'VALIDATION_FAILED', 'x');
        if (q.phase !== 'received') return { items: [], next_cursor: null };
        // Two pages: the newest are on the second one.
        return q.cursor ? { items: received.slice(4), next_cursor: null } : { items: received.slice(0, 4), next_cursor: 'p2' };
      }) as never);
      const r = await renderList(checker, a);
      expect(r.items()).toEqual(['IR-2026-0202 · SOS', 'IR-2026-0201 · Flooding', 'IR-2026-0209 · Flooding', 'IR-2026-0205 · Flooding']);
      expect(r.hrefs()[0]).toBe('/sakuna/command-and-response/validate/r2');
      expect(r.el.textContent).toContain('Urgent reports first, then waiting longest');
      expect(Array.from(r.el.querySelectorAll('.kw .pill')).map((p) => p.textContent?.trim())).toEqual(['SOS', 'Critical']);
      expect(r.el.textContent).toContain('Needs more information: check it again once they reply');
      // The same reports as the dashboard counts: not the duplicate, not the one to act no further on.
      const counted = awaitingValidation({
        total: received.length,
        with_location: 0,
        items: received.map((c) => ({ phase: c.phase, decision: (c.triage as { decision?: string } | null)?.decision ?? null })) as never,
      });
      expect(r.items()).toHaveLength(counted);
      // They are incidents: the figure on top counts them.
      expect(waitingShown(r.f.componentInstance.reader.rows(), '', 'incidents', Date.now())).toHaveLength(counted);
    });

    it('are not listed for someone who can’t validate', () => {
      expect(waitingAccess(checker, 'api').reports).toBe(true);
      const responder = {
        ...checker,
        tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond'] } } },
      };
      expect(waitingAccess(responder as Person, 'api').reports).toBe(false);
    });
  });

  it('28 Dec 2026: readiness to approve says whether check-in waits for it, or goes on with the last approval', async () => {
    const a = apis(),
      asRead = a.readiness.get;
    expect((await renderList(undefined, a)).el.textContent).toContain('Sent for your approval · check-in waits for it');
    TestBed.resetTestingModule();
    a.readiness.get = vi.fn(async (id: string) => ({ ...(await asRead(id)), applicability: { available: true, reasons: [] } })) as never;
    expect((await renderList(undefined, a)).el.textContent).toContain('Sent for your approval · check-in goes on meanwhile');
  });

  it('26 Dec 2026: a family on its way to the thirtieth of one’s centers is listed too, and nothing says that more are coming', async () => {
    const a = apis(),
      ids = Array.from({ length: 30 }, (_, i) => 'c' + (i + 1)),
      coming = await a.transfers.inbox();
    a.transfers.context.mockResolvedValue({
      receiving_centre_ids: ids,
      receiving_centres: ids.map((id) => ({ id, label: 'Sample receiving ' + id })),
      capabilities: { receive: { allowed: true, reasons: [] } },
    });
    a.transfers.inbox.mockImplementation(async (q) => {
      refuseTooMany(q);
      return q?.centre_id === 'c30' ? coming : { items: [], next_cursor: null };
    });
    const { items, el } = await renderList(ADMIN, a);
    expect(items()).toContain('Sample Cruz family');
    expect(el.textContent).toContain('Sample receiving c30');
    expect(el.textContent).not.toContain('more are coming');
  });

  it('28 Dec 2026: the receiving inbox gives 20 families a page and refuses a call for more; every page of it is read', async () => {
    const a = apis();
    a.transfers.inbox.mockImplementation(async (q) => {
      refuseTooMany(q);
      const page = Number(q?.cursor ?? 0),
        size = q?.limit ?? 10,
        all = Array.from({ length: 45 }, (_, i) => onItsWay(String(i + 1), 'Sample family ' + (i + 1)));
      return { items: all.slice(page * size, (page + 1) * size), next_cursor: (page + 1) * size < all.length ? String(page + 1) : null };
    });
    const { f, el } = await renderList(ADMIN, a),
      families = f.componentInstance.reader.rows().filter((r) => r.kind === 'transfers');
    expect(families).toHaveLength(45);
    expect(new Set(families.map((r) => r.key)).size).toBe(45);
    expect(el.textContent).not.toContain('could not be read');
    expect(el.textContent).not.toContain('more are coming');
  });

  it('28 Dec 2026: no center’s inbox answers a later read: the families on the screen stay, and since when is said', async () => {
    const r = await renderList();
    r.a.transfers.inbox.mockRejectedValue(new ApiError(500, 'SERVER_ERROR', 'x'));
    await r.f.componentInstance.reader.again();
    r.f.detectChanges();
    expect(r.items()).toContain('Sample Cruz family');
    expect(r.f.componentInstance.reader.notes().join(' ')).toMatch(/Could not update since .*families on their way to your center/);
  });

  it('DMG-4 (25 Dec 2026): a damage report returned for correction waits for the staff who edit it, apart from the approvals', async () => {
    const a = apis();
    a.damage.list.mockImplementation(async () => ({
      items: [
        { id: 'd-a1', barangay: 'Tawad', status: 'submitted', updated_at: ago(8) },
        { id: 'd-a3', barangay: 'Bacolod', status: 'correction', updated_at: ago(30) },
      ],
      next_cursor: null,
    }));
    const all = await renderList(ADMIN, a);
    // One read of the disaster's reports for both lists.
    expect(a.damage.list).toHaveBeenCalledTimes(1);
    const options = Array.from(all.el.querySelectorAll('select option')).map((o) => o.textContent?.trim());
    expect(options).toContain('Damage reports to correct (1)');
    expect(options).toContain('Damage reports to validate (1)');
    const kept = (show: string) => waitingShown(all.f.componentInstance.reader.rows(), '', show, Date.now()).map((r) => r.key);
    expect(kept('corrections')).toEqual(['corrections:d-a3']);
    expect(kept('approvals')).toContain('damage:d-a1');
    expect(kept('approvals')).not.toContain('corrections:d-a3');
    TestBed.resetTestingModule();
    const editor: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View', 'Edit assessment', 'Submit assessment'] } } },
    };
    const mine = await renderList(editor, a);
    expect(mine.items()).toEqual(['Barangay Bacolod · Sample Typhoon']);
    expect(mine.hrefs()).toEqual(['/sakuna/damage-and-needs/capture/d-a3']);
    expect(mine.el.textContent).toContain('Returned: correct it and send it again');
  });

  it('Advisories (25 Dec 2026): each step this person holds is read whole, so a new draft past the first pages is listed', async () => {
    const a = apis();
    const draft = (n: number) => ({
      id: 'd' + n,
      state: 'Draft',
      content: { title: 'Sample draft ' + n, audience: 'municipality_public' },
      review: null,
      approval: null,
      updated_at: ago(1),
    });
    const list = vi.fn(async (q: { state?: string; cursor?: string }) => {
      if (q.state !== 'Draft') return { items: [], next_cursor: null };
      const from = Number(q.cursor ?? 0);
      return {
        items: Array.from({ length: Math.min(50, 126 - from) }, (_, i) => draft(from + i + 1)),
        next_cursor: from + 50 < 126 ? String(from + 50) : null,
      };
    });
    Object.assign(a.alerts, { list });
    const r = await renderList(ADMIN, a);
    const options = Array.from(r.el.querySelectorAll('select option')).map((o) => o.textContent?.trim() ?? '');
    expect(options.find((o) => o.startsWith('Everything'))).toBe('Everything (133)');
    expect([...new Set(list.mock.calls.map((c) => c[0].state))].sort()).toEqual(['Approved', 'Draft', 'In_review']);
    expect(r.el.textContent).not.toContain('only the most recent ones were read');
  });

  it('WA3 (25 Dec 2026): the advisory a dropped line left in review stays with whoever reviewed it; on an older server its history says who wrote one', async () => {
    const a = apis();
    // An older server says nothing about the writer on the advisory; the history does, here on its second page.
    a.alerts.get.mockImplementation(async () => ({}));
    a.alerts.history.mockImplementation(async (id: string, cursor?: string) => {
      const by = (acting_person_id: string, action = 'create') => ({ action, acting_person_id, snapshot: { content_revision: 1 } });
      if (id !== 'a4') return { items: [by('p-other'), by('p', 'review')], next_cursor: null };
      return cursor ? { items: [by('p')], next_cursor: null } : { items: [], next_cursor: 'later' };
    });
    const r = await renderList(ADMIN, a);
    expect(r.items()).toContain('Sample advisory I reviewed');
    expect(r.items()).not.toContain('Sample advisory I wrote');
    const row = r.f.componentInstance.reader.rows().find((x) => x.key === 'advisories:a2')!;
    expect(row.what).toBe('Advisory to approve · you reviewed it already');
  });

  it('WA3 (25 Dec 2026): who wrote one can’t be read: it stays listed, and its own page says the rest; one past its end time is not waiting', async () => {
    const a = apis();
    a.alerts.get.mockImplementation(async () => {
      throw new ApiError(0, 'NETWORK', 'offline');
    });
    const lists = await a.alerts.list();
    a.alerts.list.mockImplementation(async () => ({
      ...lists,
      items: [
        ...lists.items,
        {
          ...lists.items[0],
          id: 'a5',
          content: { ...lists.items[0].content, title: 'Sample expired draft', expires_at: ago(1) },
        } as unknown as (typeof lists.items)[number],
      ],
    }));
    const r = await renderList(ADMIN, a);
    expect(r.items()).toContain('Sample advisory I wrote');
    expect(r.items()).toContain('Sample flood advisory');
    expect(r.items()).not.toContain('Sample expired draft');
  });

  it('WA1 (25 Dec 2026): a checked hotline that is out of the residents’ app waits for whoever can put it in', async () => {
    const contact = (id: string, name: string, over: object = {}, data: object = {}) => ({
      id,
      updated_at: ago(12),
      verification_current: true,
      publication_current: false,
      ...over,
      state: {
        data: { name, visibility: 'public', barangay_ids: [], ...data },
        verification: { recorded_at: ago(12), expires_at: ago(-900) },
        availability: { value: 'unknown', checked_at: null, expires_at: null },
        revoked_at: null,
      },
    });
    const a = apis();
    a.coordination.list.mockImplementation(async () => ({
      items: [
        // Staff changed the number and verified it again: it is out of the app until someone puts it back.
        contact('g1', 'Sample hospital', {}, { barangay_ids: ['b-tawad'] }),
        contact('g2', 'Sample hotline in the app', { publication_current: true }),
        contact('g3', 'Sample staff-only number', {}, { visibility: 'internal' }),
        contact('g4', 'Sample number not checked', { verification_current: false }),
        // The last thing done to it was not its check: someone took it out on purpose.
        contact('g5', 'Sample number taken out', { updated_at: ago(2) }),
      ],
      next_cursor: null,
    }));
    const who = (...actions: string[]): Person => ({
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View', ...actions] } } },
    });
    const r = await renderList(who('Publish coordination contacts'), a);
    expect(r.items()).toEqual(['Sample hospital']);
    expect(r.hrefs()).toEqual(['/sakuna/hotlines/verify/g1']);
    expect(r.f.componentInstance.reader.rows()[0].what).toBe('Verified, to put in the app · residents don’t see it now');
    expect(r.f.componentInstance.reader.rows()[0].where).toBe('Brgy. Tawad');
    // Staff who change and check contacts can't put one in the app, so it isn't their work that waits.
    expect(waitingAccess(who('Edit coordination contacts', 'Verify coordination contacts'), 'api').contacts).toBe(false);
  });

  it('Show narrows the list to one kind or what has waited over a day, and the choice stays in the address', async () => {
    const r = await renderList();
    const options = Array.from(r.el.querySelectorAll('select option')).map((o) => o.textContent?.trim());
    expect(options.slice(0, 2)).toEqual(['Everything (9)', 'Waiting over a day (3)']);
    expect(options).toContain('Handovers sent to you (1)');
    const select = r.el.querySelector('select') as HTMLSelectElement;
    select.value = 'old';
    select.dispatchEvent(new Event('change'));
    await until(
      () => r.items().length === 3,
      () => r.f.detectChanges(),
    );
    expect(TestBed.inject(Router).url).toContain('show=old');
  });

  it('reads only the lists the person may act on', async () => {
    const a = apis();
    const responder: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond'] } } },
    };
    expect(Object.entries(waitingAccess(responder, 'api')).filter(([, v]) => v)).toEqual([['handovers', true]]);
    const r = await renderList(responder, a);
    expect(r.items()).toEqual(['IR-2026-0103']);
    expect(a.command.list).not.toHaveBeenCalled();
    expect(a.alerts.list).not.toHaveBeenCalled();
    expect(a.readiness.centres).not.toHaveBeenCalled();
    expect(a.intakes.queue).not.toHaveBeenCalled();
    expect(a.transfers.context).not.toHaveBeenCalled();
  });

  it('live test E2.38 (24 Dec 2026): a handover names who sent it and from which office, when the server says', async () => {
    const a = apis();
    const now = new Date().toISOString();
    a.command.receiving.mockImplementationOnce(
      async () =>
        ({
          items: [
            {
              id: 'h3',
              incident_ref: 'IR-2026-0105',
              summary: 'Road cleared',
              state: 'pending',
              current: true,
              created_at: now,
              sender_name: 'MDRRMO Staff 2',
              sender_office_name: 'Municipal Disaster Risk Reduction and Management Office',
            },
            { id: 'h4', incident_ref: 'IR-2026-0106', summary: '', state: 'pending', current: true, created_at: now, sender_name: null },
          ],
          next_cursor: null,
        }) as never,
    );
    const responder: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond'] } } },
    };
    const r = await renderList(responder, a);
    const rows = r.f.componentInstance.reader.rows();
    const named = rows.find((x) => x.key === 'handovers:h3')!;
    expect(named.what).toBe('Confirm you received it from MDRRMO Staff 2 · Road cleared');
    expect(named.where).toBe('From Municipal Disaster Risk Reduction and Management Office');
    // An older handover (or server) names no sender: as before.
    const older = rows.find((x) => x.key === 'handovers:h4')!;
    expect(older.what).toBe('Confirm you received it');
    expect(older.where).toBe('Sent to your office');
  });

  it('reads nothing while viewing as someone else, and says why the list is empty', async () => {
    const a = apis();
    const r = await renderList(ADMIN, a, true);
    expect(a.command.receiving).not.toHaveBeenCalled();
    expect(r.el.textContent).toContain('Stop viewing as someone else to see yours.');
  });

  it('a list that fails says so and keeps the others', async () => {
    const a = apis();
    a.intakes.queue.mockImplementationOnce(async () => {
      throw new ApiError(500, 'SERVER_ERROR', 'x');
    });
    const r = await renderList(ADMIN, a);
    expect(r.items()).not.toContain('Sample Reyes family');
    expect(r.items()).toContain('IR-2026-0103');
    expect(r.el.textContent).toContain('Make-up packs to approve could not be read.');
  });

  describe('what never reached the list (25 Dec 2026)', () => {
    const only = (sub: string, item: string, ...actions: string[]): Person => ({
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: [sub], items: { [item]: ['View', ...actions] } } },
    });
    const receiver = only('command-and-response', 'Command & response', 'Respond');

    it('O2: a closure sent for review while the part stays open, without a reload; the rows stay until the new answer is in', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const a = apis(),
          first = await a.command.list(),
          r = await renderList(ADMIN, a),
          before = r.items();
        const sent = { ...first.items[0], id: 'k3', ref: 'IR-2026-0109' };
        a.command.list.mockImplementation(async () => ({ ...first, items: [...first.items, sent] }));
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        vi.setSystemTime(Date.now() + 2 * 60_000);
        // Back on the tab two minutes later.
        document.dispatchEvent(new Event('visibilitychange'));
        r.f.detectChanges();
        expect(r.items()).toEqual(before);
        await until(
          () => r.items().includes('IR-2026-0109 · Flooding'),
          () => r.f.detectChanges(),
        );
        expect(r.items()).toHaveLength(before.length + 1);
      } finally {
        vi.restoreAllMocks();
        vi.useRealTimers();
      }
    });
    it('a new handover after the person’s first hundred: the inbox lists the oldest first, confirmed ones too', async () => {
      const a = apis();
      a.command.receiving.mockImplementation((async (cursor?: string) => {
        const page = Number(cursor ?? 0),
          old = { id: 'old' + page, incident_ref: 'IR-2026-01' + page, summary: '', current: true, created_at: ago(90) },
          done = { ...old, state: 'acknowledged' },
          sent = { ...old, id: 'new', incident_ref: 'IR-2026-0199', state: 'pending', created_at: ago(1) };
        return { items: page < 6 ? [done] : [sent], next_cursor: page < 6 ? String(page + 1) : null };
      }) as never);
      expect((await renderList(receiver, a)).items()).toEqual(['IR-2026-0199']);
    });
    it('O5: a make-up pack after the town’s first hundred requests; only the open requests are gone through', async () => {
      const a = apis();
      const queue = vi.fn(async (q: { stage?: string; cursor?: string }) => {
        const page = Number(q.cursor ?? 0),
          intake = { id: 'i1', stage: 'make_up_pending', program: null },
          pack = { intake, family: { family_name: 'Sample Reyes family' }, program: null };
        return { items: page < 7 ? [] : [pack], next_cursor: page < 7 ? String(page + 1) : null };
      });
      Object.assign(a.intakes, { queue });
      // The server asks for both rights, so one alone lists nothing to do.
      const approver = (...actions: string[]) => only('relief-and-logistics', 'Relief & logistics', ...actions);
      TestBed.configureTestingModule({ providers: providers(a, approver('Approve make-up packs'), false) });
      const without = TestBed.createComponent(Host).componentInstance.reader;
      without.load();
      expect(without.kinds()).toEqual([]);
      TestBed.resetTestingModule();
      const r = await renderList(approver('Approve make-up packs', 'Approve relief'), a);
      expect(r.items()).toEqual(['Sample Reyes family']);
      expect(queue.mock.calls.every(([q]) => q.stage === undefined)).toBe(true);
      expect(r.el.textContent).not.toContain('requests were read');
    });
    it('O4: a damage report of a disaster completed this week, which can still be validated; not one of months ago', async () => {
      const a = apis();
      const done = { state: 'completed', updated_at: ago(1) };
      a.pinned.every.set([
        { ...done, id: 'd0', name: 'Sample Flood', completed_at: ago(48) },
        { ...done, id: 'd-old', name: 'Sample Storm', completed_at: ago(24 * 90) },
      ]);
      Object.assign(a.damage, {
        list: vi.fn(async (event: string) => ({
          items: [{ id: 'r-' + event, barangay: 'Tawad', status: 'submitted', updated_at: ago(event === 'd1' ? 8 : 60) }],
          next_cursor: null,
        })),
      });
      const r = await renderList(ADMIN, a);
      expect(r.items().filter((x) => x?.startsWith('Barangay Tawad'))).toEqual([
        'Barangay Tawad · Sample Flood',
        'Barangay Tawad · Sample Typhoon',
      ]);
      expect(r.hrefs()).toContain('/sakuna/damage-and-needs/review/r-d0');
    });
    it('the damage reports of every disaster are read, not only of the first five', async () => {
      const a = apis();
      const done = { state: 'completed', updated_at: ago(1), completed_at: ago(48) };
      a.pinned.every.set(Array.from({ length: 8 }, (_, i) => ({ ...done, id: 'd-' + i, name: 'Sample Flood ' + (i + 1) })));
      const list = vi.fn(async (event: string) => ({
        // The oldest report belongs to the last disaster, so it has to stand on top.
        items: [{ id: 'r-' + event, barangay: 'Tawad', status: 'submitted', updated_at: ago(event === 'd-7' ? 900 : 8) }],
        next_cursor: null,
      }));
      Object.assign(a.damage, { list });
      const r = await renderList(ADMIN, a);
      expect(r.hrefs()).toContain('/sakuna/damage-and-needs/review/r-d-7');
      expect(list.mock.calls.filter(([event]) => event.startsWith('d-')).length).toBe(8);
      expect(r.el.textContent).not.toContain('disasters were read');
    });
    it('a line that drops later leaves the damage reports of the last read, and says since when', async () => {
      const a = apis(),
        r = await renderList(ADMIN, a),
        before = r.items();
      expect(before).toContain('Barangay Tawad · Sample Typhoon');
      a.damage.list.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
      expect(await r.f.componentInstance.reader.again()).toBe(false);
      r.f.detectChanges();
      expect(r.items()).toEqual(before);
      expect(r.el.textContent).toContain('Could not update since ');
      expect(Array.from(r.el.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Try again')).toBe(true);
    });
    it('open disasters that could not be read are a list that could not be read, not a town without reports', async () => {
      const a = apis();
      a.pinned.open.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
      const r = await renderList(ADMIN, a);
      expect(r.el.textContent).toContain('Damage reports to validate could not be read.');
    });
  });

  /** A family’s request showed on that one family’s page only, so nobody at the municipality was told. */
  describe('C10 (25 Dec 2026): help a family in a center asked for in the app', () => {
    const staff = (sub: string, ...acts: string[]): Person => ({
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: [sub], items: { 'Evacuee monitoring': ['View', ...acts] } } },
    });
    const recorder = staff('evacuee-monitoring', 'Record evacuee assistance');
    const asked = (id: string, hours: number, over: object = {}) => ({
      id,
      aggregate_id: 'agg-' + id,
      family_name: 'Sample family ' + id,
      centre_names: ['Sample Center A'],
      request: 'We need a mat.',
      created_at: ago(hours),
      ...over,
    });
    const options = (el: HTMLElement) => Array.from(el.querySelectorAll('select option')).map((o) => o.textContent?.trim());

    it('waits for the staff who record assistance, in the family’s own words, opening the family’s page', async () => {
      const a = apis();
      const long =
        'We need a mat and a blanket for my mother.\nShe cannot sleep on the floor, and the two children have had a fever since last night.';
      a.evacuation.openRequests.mockResolvedValue({
        items: [
          asked('r1', 30, { request: long }),
          asked('r2', 2, { centre_names: [] }),
          asked('r3', 1, { centre_names: ['Sample Center A', 'Sample Center B'] }),
        ],
        next_cursor: null,
      });
      const r = await renderList(recorder, a);
      // By how long they wait, whoever asks: a family on the way between two centers is "not in a center now" as well.
      expect(r.items()).toEqual(['Sample family r1', 'Sample family r2', 'Sample family r3']);
      expect(r.hrefs()).toEqual(['agg-r1', 'agg-r2', 'agg-r3'].map((id) => '/sakuna/evacuee-monitoring/family/' + id));
      const rows = r.f.componentInstance.reader.rows();
      expect(rows.map((x) => x.what)).toEqual([
        '“We need a mat and a blanket for my mother. She cannot sleep on the floor, and the two…”',
        '“We need a mat.”',
        '“We need a mat.”',
      ]);
      expect(rows.map((x) => x.where)).toEqual(['Sample Center A', 'Not in a center now', 'Sample Center A and Sample Center B']);
      expect(options(r.el)).toEqual(['Everything (3)', 'Waiting over a day (1)', 'Help asked in the app (3)']);
    });
    it('is read only for staff who can open the family’s page and record assistance on it', async () => {
      expect(waitingAccess(recorder, 'api').help).toBe(true);
      expect(waitingAccess(recorder, 'local').help).toBe(false);
      expect(waitingAccess(staff('command-and-response', 'Record evacuee assistance'), 'api').help).toBe(false);
      const a = apis();
      await renderList(staff('evacuee-monitoring', 'Receive evacuation', 'Manage evacuation'), a);
      expect(a.transfers.context).toHaveBeenCalled();
      expect(a.evacuation.openRequests).not.toHaveBeenCalled();
    });
    it('a server that has no such list yet: it is left out quietly, never as “nothing waiting”, until the server has it', async () => {
      const a = apis();
      const older = new ApiError(404, 'NOT_FOUND', 'This page or action does not exist.');
      a.evacuation.openRequests.mockRejectedValueOnce(older);
      const r = await renderList(ADMIN, a),
        reader = r.f.componentInstance.reader;
      expect(r.items()).toHaveLength(9);
      expect(r.el.textContent).not.toMatch(/help asked/i);
      expect([reader.notes(), reader.failed()]).toEqual([[], false]);
      a.evacuation.openRequests.mockResolvedValue({ items: [asked('r1', 3)], next_cursor: null });
      await reader.again();
      r.f.detectChanges();
      expect(r.items()).toContain('Sample family r1');
      expect(options(r.el)).toContain('Help asked in the app (1)');

      // Staff with this list alone, on that older server.
      TestBed.resetTestingModule();
      const b = apis();
      b.evacuation.openRequests.mockRejectedValue(older);
      TestBed.configureTestingModule({ providers: providers(b, recorder) });
      const f = TestBed.createComponent(Host);
      f.componentInstance.reader.load();
      await until(
        () => f.componentInstance.reader.states()['help']?.state === 'off',
        () => f.detectChanges(),
      );
      f.detectChanges();
      expect(f.nativeElement.textContent).not.toMatch(/nothing is waiting|could not/i);
    });
    it('one that could not be read is said, not left out', async () => {
      const a = apis();
      a.evacuation.openRequests.mockRejectedValueOnce(new ApiError(500, 'SERVER_ERROR', 'x'));
      const r = await renderList(ADMIN, a);
      expect(r.items()).toHaveLength(9);
      expect(r.el.textContent).toContain('Help asked in the app could not be read.');
    });
    it('answered ones are passed over, so a page can be empty with more behind it: it is read to its end', async () => {
      const a = apis();
      a.evacuation.openRequests.mockImplementation(async (cursor?: string) =>
        cursor ? { items: [asked('r9', 1)], next_cursor: null } : { items: [], next_cursor: 'later' },
      );
      const r = await renderList(recorder, a);
      expect(r.items()).toEqual(['Sample family r9']);
      expect(a.evacuation.openRequests.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, 'later']);
      expect(r.f.componentInstance.reader.notes()).toEqual([]);
    });
  });

  it('O2 (25 Dec 2026): an empty list says what it covers and where new reports are; an unread list is never called clear', async () => {
    const receiver: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond', 'Close'] } } },
    };
    const a = apis(),
      none = { items: [], next_cursor: null };
    a.command.list.mockResolvedValue(none as never);
    a.command.receiving.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x')).mockResolvedValue(none as never);
    const r = await renderList(receiver, a);
    expect(r.el.textContent).toContain('Nothing is waiting for you in the lists read so far.');
    expect(r.el.textContent).toContain('Handovers sent to you could not be read.');
    (Array.from(r.el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Try again') as HTMLButtonElement).click();
    const now = 'Nothing is waiting for you in the lists under Show. New SOS and reports, and teams to send, are in Command & response.';
    await until(
      () => !!r.el.textContent?.includes(now),
      () => r.f.detectChanges(),
    );
    expect(r.el.textContent).not.toContain('Relief requests are in');
  });

  it('O2: a barangay that leaves every row out says so, instead of that nothing waits', async () => {
    const closer: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Close'] } } },
    };
    const r = await renderList(closer);
    expect(r.items()).toEqual(['IR-2026-0101 · Flooding']);
    r.f.componentInstance.barangay.set('Bara');
    await until(
      () => !r.items().length,
      () => r.f.detectChanges(),
    );
    expect(r.el.textContent).toContain('Your filters leave these out.');
    expect(r.el.textContent).not.toContain('Nothing is waiting');
  });

  it('the oldest stand first, whatever is waited for: a family that left a center is no exception (26 Dec 2026)', () => {
    const row = (key: string, since: string) => ({
      key,
      kind: 'help' as const,
      item: key,
      what: '',
      where: '',
      barangays: [],
      since,
      link: ['/'],
    });
    const rows = [row('new', '2026-12-25T02:00:00Z'), row('left', '2026-12-20T01:00:00Z'), row('old', '2026-12-25T01:00:00Z')];
    expect(waitingShown(rows, '', '', Date.now()).map((r) => r.key)).toEqual(['left', 'old', 'new']);
  });

  it('waitingShown keeps one barangay and the rows for the whole LGU', () => {
    const row = (key: string, barangays: string[]) => ({
      key,
      kind: 'damage' as const,
      item: key,
      what: '',
      where: '',
      barangays,
      since: '',
      link: ['/'],
    });
    const rows = [row('tawad', ['Tawad']), row('bara', ['Bara']), row('lgu', [])];
    expect(waitingShown(rows, 'Tawad', '', Date.now()).map((r) => r.key)).toEqual(['lgu', 'tawad']);
    expect(waitingShown(rows, '', 'approvals', Date.now()).length).toBe(3);
    expect(waitingShown(rows, '', 'incidents', Date.now()).length).toBe(0);
  });
});

describe('FI-29 the overview’s Waiting for me part', () => {
  it('opens on its own four figures and the list, read only once the part is opened', async () => {
    const a = apis();
    const no = () => Promise.reject(new ApiError(403, 'NO_ACCESS', 'Not in your access'));
    TestBed.configureTestingModule({
      providers: [
        ...providers(a, ADMIN),
        { provide: SakunaOverviewApi, useValue: { incidents: no, centres: no, advisories: no, summary: no } },
      ],
    });
    const f = TestBed.createComponent(SakunaOverview);
    f.detectChanges();
    await until(
      () => !f.nativeElement.querySelector('[aria-busy="true"]'),
      () => f.detectChanges(),
    );
    const el = f.nativeElement as HTMLElement;
    expect(a.command.receiving).not.toHaveBeenCalled();
    (Array.from(el.querySelectorAll('.parts button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.trim() === 'Waiting for me')!
      .click();
    await until(
      () => el.querySelectorAll('app-sakuna-waiting tbody tr').length === 9,
      () => f.detectChanges(),
    );
    const labels = Array.from(el.querySelectorAll('.tile .lab')).map((l) => l.textContent?.trim());
    expect(labels).toEqual(['Waiting for me', 'Waiting over a day', 'Incidents', 'Approvals']);
    const tile = (label: string) =>
      Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.trim() === label)!;
    expect(tile('Waiting for me').textContent).toContain('9');
    expect(tile('Incidents').textContent).toContain('2');
    expect(tile('Approvals').textContent).toContain('6');
    const href = tile('Approvals').querySelector('a')?.getAttribute('href') ?? '';
    expect(href).toContain('part=mine');
    expect(href).toContain('show=approvals');
    expect(a.command.receiving).toHaveBeenCalledTimes(1);
    // Look check P2 (25 Dec 2026): opened by its address on a phone, the row of parts moves to the chosen one.
    expect(el.querySelector('.parts')!.classList.contains('chiprow')).toBe(true);
  });

  it('30 Dec 2026: someone who checks only the list of dead, injured and missing sees how many under Approvals, not “Not in your access”', async () => {
    const a = apis(),
      none = { dead: 0, injured: 0, missing: 0, list_number: null, waiting: 0, to_check: 0, to_correct: 0, to_approve: false };
    a.disasters.list.mockResolvedValue({
      items: [
        { disaster: { id: 'd1', name: 'Sample Typhoon' }, figures: { casualties: { ...none, waiting: 2, to_check: 2 } } },
        { disaster: { id: 'd2', name: 'Sample Flood' }, figures: { casualties: { ...none, waiting: 1, to_approve: true } } },
      ],
    });
    const doctor: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Check dead and injured'] } } },
    };
    const no = () => Promise.reject(new ApiError(403, 'NO_ACCESS', 'Not in your access'));
    TestBed.configureTestingModule({
      providers: [
        ...providers(a, doctor),
        { provide: SakunaOverviewApi, useValue: { incidents: no, centres: no, advisories: no, summary: no } },
      ],
    });
    const f = TestBed.createComponent(SakunaOverview);
    const el = f.nativeElement as HTMLElement;
    const part = () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('.parts button')).find((b) => b.textContent?.trim() === 'Waiting for me');
    await until(
      () => !!part() && !el.querySelector('[aria-busy="true"]'),
      () => f.detectChanges(),
    );
    part()!.click();
    await until(
      () => el.querySelectorAll('app-sakuna-waiting tbody tr').length === 2,
      () => f.detectChanges(),
    );
    const tile = (label: string) =>
      Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.trim() === label)!;
    expect(tile('Approvals').querySelector('.val')?.textContent?.trim()).toBe('2');
    // The note fits its card; the tooltip names every list that is counted.
    expect(tile('Approvals').querySelector('.sub')?.textContent?.trim()).toBe('Advisories, centers, damage and more');
    expect(tile('Approvals').querySelector('.sub')?.getAttribute('title')).toContain('dead, injured and missing');
    expect(tile('Incidents').textContent).toContain('Not in your access');
  });

  it('Look check P2 (25 Dec 2026): a figure that is only a minimum says so in a line that fits its card', async () => {
    const a = apis();
    a.intakes.queue.mockRejectedValue(new ApiError(500, 'SERVER_ERROR', 'x'));
    const no = () => Promise.reject(new ApiError(403, 'NO_ACCESS', 'Not in your access'));
    TestBed.configureTestingModule({
      providers: [
        ...providers(a, ADMIN),
        { provide: SakunaOverviewApi, useValue: { incidents: no, centres: no, advisories: no, summary: no } },
      ],
    });
    const f = TestBed.createComponent(SakunaOverview);
    const el = f.nativeElement as HTMLElement;
    const part = () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('.parts button')).find((b) => b.textContent?.trim() === 'Waiting for me');
    await until(
      () => !!part() && !el.querySelector('[aria-busy="true"]'),
      () => f.detectChanges(),
    );
    part()!.click();
    const line = () =>
      Array.from(el.querySelectorAll('.tile'))
        .find((t) => t.querySelector('.lab')?.textContent?.trim() === 'Approvals')
        ?.querySelector('.sub')
        ?.textContent?.trim() ?? '';
    await until(
      () => line().startsWith('At least'),
      () => f.detectChanges(),
    );
    expect(line()).toMatch(/^At least \d+; not all was read$/);
  });
});
