import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { decisionCopy } from '../../core/action-remarks';
import { FilesApi } from '../../core/files-api';
import { ResidentsApi } from '../../core/residents-api';
import { Program, RequestDetail, ServiceDetail, ServicesApi, sourceText } from '../../core/services-api';
import { phaseOf } from '../../core/work-items';
import { until } from '../../../testing/until';
import { DokyuQueueBoard } from '../board/dokyu-queue-board';
import { ReqRow, RequestRequirements } from '../request-requirements';
import { LiveRequestPage } from './request-page';
import { LiveServicePage } from './service-page';
import { LiveWindows } from './windows';

/** Queues, overviews and services after the full test of 25 Dec 2026. All people and records are synthetic. */
const ITEM = 'Live Birth copy';
const RECORD = 'Details of the record being requested';
const sa: Person = { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} };
const manager: Person = {
  ...sa,
  id: 'mcr',
  superAdmin: false,
  tabs: { dokyu: { subs: ['services-catalogue', 'request-queue'], items: { [ITEM]: ['View', 'Process', 'Approve'] } } },
};

function mount<T>(
  page: Type<T>,
  person: Person,
  services: Record<string, unknown>,
  at: { params?: Record<string, string>; query?: Record<string, string>; tab?: string } = {},
) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: new BehaviorSubject(convertToParamMap(at.params ?? {})),
          snapshot: { data: { tab: at.tab }, queryParamMap: convertToParamMap(at.query ?? {}) },
        },
      },
      { provide: ServicesApi, useValue: { catalogue: vi.fn().mockResolvedValue({ dokyu: [], tulong: [] }), ...services } },
      { provide: FilesApi, useValue: { sample: false, meta: vi.fn(() => new Promise(() => undefined)), bytes: vi.fn() } },
      { provide: ResidentsApi, useValue: {} },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(page);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const button = (label: string) =>
    [...el.querySelectorAll('button')].filter((b) => b.textContent!.trim().startsWith(label)).at(-1) as HTMLButtonElement;
  const press = (label: string) => {
    button(label).click();
    tick();
  };
  const type = (box: HTMLInputElement, v: string) => {
    box.value = v;
    box.dispatchEvent(new Event('input'));
    tick();
  };
  return { el, tick, text, button, press, type, fixture };
}

const request = (over: Record<string, unknown> = {}) =>
  ({
    id: 'req-1',
    reference_no: 'DOK-2026-0001',
    kind: 'dokyu',
    item: ITEM,
    type_name: ITEM,
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    status: 'Under Verification',
    submitted_at: '2026-12-01T01:00:00Z',
    source: 'Mobile App',
    handled_by: 'lgu',
    open_flags: 0,
    version: 4,
    answers: [],
    history: [],
    missing_actions: [],
    requirements: [],
    steps: [],
    payment: { required: false, fee: 'Free', needs_fee: false, paid: false, method: null, reference: null },
    request: {},
    ...over,
  }) as unknown as RequestDetail;

/** A queue server: totals per status (with `limit: 1`), and the same rows for every list. */
const queue = (totals: Record<string, number>, rows: Record<string, RequestDetail[]>, appeals = 0) =>
  vi.fn((q: { status: string; limit: number; appeal?: string }) =>
    Promise.resolve(
      q.limit === 1
        ? { items: [], total: q.appeal ? appeals : (totals[q.status] ?? 0), next_cursor: null }
        : { items: rows[q.status] ?? [], total: (rows[q.status] ?? []).length, next_cursor: null },
    ),
  );

describe('Request queue: what waits for whom', () => {
  it('counts a resubmitted request as waiting for staff, and an open appeal as not needing the resident (D17, X06)', async () => {
    const requests = queue({ open: 7, Submitted: 2, 'Under Review': 2, Resubmitted: 1 }, {}, 1);
    const t = mount(DokyuQueueBoard, sa, { requests });
    await until(() => /waiting to be opened\s*3/.test(t.text()), t.tick);
    expect(t.text()).toMatch(/need the resident\s*1/);
    expect(t.button('Resubmitted').textContent!.replace(/\s+/g, ' ').trim()).toMatch(/^Resubmitted ?1$/);
    expect(requests).toHaveBeenCalledWith(expect.objectContaining({ status: 'Under Review', appeal: 'open' }));
  });
  it('lists the cancelled ones too, counted, beside Released and Rejected (Kim, 27 Dec 2026)', async () => {
    const t = mount(DokyuQueueBoard, sa, { requests: queue({ open: 1, Cancelled: 3 }, {}) });
    const chips = () => (t.fixture.componentInstance as unknown as { chips: () => Array<{ label: string; count: number | null }> }).chips();
    await until(() => chips().find((c) => c.label === 'Cancelled')?.count === 3, t.tick);
    expect(
      chips()
        .map((c) => c.label)
        .slice(-4),
    ).toEqual(['Released', 'Rejected', 'Cancelled', 'All']);
  });
  it('says To check for a file that was sent, and Not received yet only when there is none (D15)', async () => {
    const r = request({
      requirements: [
        { label: 'Valid ID', mandatory: true, received: false, flag: null, file_ids: ['f1'] },
        { label: 'Marriage contract', mandatory: true, received: false, flag: null, file_ids: [] },
        { label: RECORD, mandatory: true, received: false, flag: null, file_ids: [], answer: 'text' },
      ],
    });
    const t = mount(DokyuQueueBoard, sa, { requests: queue({}, { open: [r] }), request: vi.fn().mockResolvedValue(r) });
    await until(() => !!t.el.querySelector('.reqs'), t.tick);
    expect([...t.el.querySelectorAll('.reqs .s')].map((x) => x.textContent!.trim())).toEqual(['To check', 'Not received yet', 'To check']);
  });
  it('opens on Approved and Ready for pickup together from the Releases card, oldest first (T29)', async () => {
    const a = request({ id: 'a', kind: 'tulong', status: 'Approved', reference_no: 'TUL-2026-0002', submitted_at: '2026-12-05T01:00:00Z' });
    const b = request({
      id: 'b',
      kind: 'tulong',
      status: 'Mark to Release',
      reference_no: 'TUL-2026-0001',
      source: 'Barangay Encoder',
    });
    const requests = queue({ open: 3, Approved: 1, 'Mark to Release': 1 }, { Approved: [a], 'Mark to Release': [b] });
    const t = mount(
      DokyuQueueBoard,
      sa,
      { requests, request: vi.fn().mockResolvedValue(b) },
      {
        tab: 'tulong',
        query: { status: 'for-release' },
      },
    );
    await until(() => t.el.querySelectorAll('tbody tr').length === 2, t.tick);
    await until(() => /Waiting for release\s*2/.test(t.text()), t.tick);
    // T30: a walk-in is called that, whoever filed it.
    expect([...t.el.querySelectorAll('.rowpick .s')].map((x) => x.textContent!.trim())).toEqual([
      'TUL-2026-0001 · Walk-in',
      'TUL-2026-0002 · Mobile App',
    ]);
    expect(t.text()).toContain('filed 1 Dec 2026 as a walk-in');
    expect(t.text()).not.toContain('Barangay Encoder');
    expect(requests.mock.calls.every(([q]) => q.status !== 'for-release')).toBe(true);
    expect(sourceText('Mobile App')).toBe('Mobile App');
  });
  it.each([
    ['Cancelled', false],
    ['Rejected', false],
    ['Expired', false],
    ['Declined', false],
    ['Under Verification', true],
    ['Released', true],
  ])('a request that is %s shows steps in the side preview: %s (T8)', async (status, steps) => {
    const r = request({ kind: 'tulong', status });
    const t = mount(
      DokyuQueueBoard,
      sa,
      { requests: queue({ all: 1 }, { all: [r] }), request: vi.fn().mockResolvedValue(r) },
      { tab: 'tulong', query: { status: 'all' } },
    );
    await until(() => !!t.el.querySelector('.bpanel .kvs'), t.tick);
    const panel = t.el.querySelector('.bpanel')!;
    expect(panel.querySelector('.tag')!.textContent!.trim()).toBe(status);
    expect(!!panel.querySelector('app-step-progress')).toBe(steps);
    if (!steps) expect(panel.textContent).not.toMatch(/Step 1|Next:/);
  });
  it('puts an appeal to decide under To approve in My work queue (X06)', () => {
    expect(phaseOf('Decide the appeal', 'Under Review')).toBe('decide');
  });
});

describe('Requirements tab: Missing only when nothing was sent (D15, T12)', () => {
  it('labels an attached file To check until it is ticked', () => {
    const t = mount(RequestRequirements, sa, {});
    const row = (label: string, fileIds: string[], state: ReqRow['state'] = 'missing'): ReqRow => ({
      label,
      optional: false,
      received: state === 'received',
      state,
      reason: '',
      fileIds,
    });
    t.fixture.componentRef.setInput('rows', [row('Valid ID', ['f1']), row('Bill', []), row('Letter', ['f2'], 'received')]);
    t.tick();
    expect([...t.el.querySelectorAll('.pill.state')].map((x) => x.textContent!.trim())).toEqual(['To check', 'Missing', 'Received']);
  });
  it('shows a long requirement name in full: it wraps and is never cut', () => {
    const t = mount(RequestRequirements, sa, {});
    const label = 'Brief interview / social case study with the Municipal Social Welfare and Development Office';
    t.fixture.componentRef.setInput('rows', [{ label, optional: false, received: false, state: 'missing', reason: '', fileIds: [] }]);
    t.tick();
    const name = t.el.querySelector('.name')!;
    expect(name.textContent!.trim()).toBe(label);
    const css = getComputedStyle(name);
    expect(css.fontWeight).toBe('500');
    expect(css.whiteSpace).not.toBe('nowrap');
    expect(css.textOverflow).not.toBe('ellipsis');
  });
});

describe('Decision dialogs', () => {
  const step = (label: string, to: string) => ({ label, action: 'Approve', to, danger: false, allowed: true, blocked: '' });
  const open = async (r: RequestDetail, label: string) => {
    const t = mount(LiveRequestPage, sa, { request: vi.fn().mockResolvedValue(r) }, { params: { tab: 'dokyu', id: 'req-1' } });
    await until(() => !!t.button(label), t.tick);
    t.press(label);
    return t;
  };
  it('never offers a second appeal once one was used (T05)', async () => {
    const appeal = { state: 'granted', grounds: 'x', filed_at: '2026-12-01T01:00:00Z', filed_by: 'x', rejected_by: 'y' };
    const steps = [step('Reject', 'Rejected')];
    let t = await open(request({ steps, appeal }), 'Reject');
    const guide = () => (t.el.querySelector('textarea[id$="-guide"]') as HTMLTextAreaElement).value;
    expect(t.el.querySelector('.happens')!.textContent).toContain('Their one appeal was already used');
    expect(guide()).toBe('The one appeal for this request was already used. You can submit a new Live Birth copy request.');
    expect(t.text()).not.toContain('can appeal once');
    TestBed.resetTestingModule();
    t = await open(request({ steps, appeal: null }), 'Reject');
    expect(t.el.querySelector('.happens')!.textContent).toContain('can appeal once within');
    expect(guide()).toContain('you can appeal it once');
  });
  it('asks for corrected words, not a file, when the requirement is typed details (X05)', async () => {
    const req = (label: string, answer?: string) => ({ label, mandatory: true, received: false, flag: null, file_ids: [], answer });
    const steps = [step('Flag a requirement', 'Under Review')];
    const t = await open(request({ steps, requirements: [req('Valid ID', 'file'), req(RECORD, 'text')] }), 'Flag a requirement');
    const said = () => (t.el.querySelector('textarea[id$="-text"]') as HTMLTextAreaElement).value;
    expect(said()).toContain('clearer copy of your Valid ID');
    t.press('Could not verify');
    const select = t.el.querySelector('app-action-dialog select') as HTMLSelectElement;
    select.value = RECORD;
    select.dispatchEvent(new Event('change'));
    t.tick();
    expect(said()).toBe('Some details are missing. Please write the full name and the date on the record you are requesting.');
    expect(t.el.querySelector('.happens')!.textContent).toContain('asked in the app to correct these details');
    for (const s of decisionCopy('flag', { typed: true }).text.suggestions) expect(s.text).not.toMatch(/upload|copy|file/i);
  });
  it('keeps the file wording on a server that does not say how a requirement is met', async () => {
    const steps = [step('Flag a requirement', 'Under Review')];
    const requirements = [{ label: RECORD, mandatory: true, received: false, flag: null, file_ids: [] }];
    const t = await open(request({ steps, requirements }), 'Flag a requirement');
    expect(t.el.querySelector('.happens')!.textContent).toContain('upload this requirement again');
  });
});

describe('Service page', () => {
  const def = { name: ITEM, group: 'Civil registry', office: 'Civil Registrar', fee: 'Free', days: '1 day', requirements: [] };
  const service = (over: Record<string, unknown> = {}) =>
    ({
      key: 'birth',
      kind: 'dokyu',
      item: ITEM,
      status: 'Published',
      published_version: 1,
      draft_version: null,
      live: def,
      draft: null,
      versions: [],
      optional_requirements: [],
      can_manage: true,
      version: 1,
      ...over,
    }) as unknown as ServiceDetail;
  const ONLY = 'Only a Super Admin can switch it on again.';
  it('says who can switch a document on again, before and after switching it off (D11)', async () => {
    let t = mount(LiveServicePage, manager, { service: vi.fn().mockResolvedValue(service()) }, { params: { key: 'birth' } });
    await until(() => !!t.button('Switch off'), t.tick);
    expect(t.text()).not.toContain(ONLY);
    t.press('Switch off');
    expect(t.text()).toContain(ONLY);
    const off = service({ status: 'Archived', switched_off: true });
    TestBed.resetTestingModule();
    t = mount(LiveServicePage, manager, { service: vi.fn().mockResolvedValue(off) }, { params: { key: 'birth' } });
    await until(() => t.text().includes('Switched off: not in the app'), t.tick);
    expect(t.text()).toContain(ONLY);
    expect(t.button('Switch back on')).toBeUndefined();
  });
  it('mentions no sample portal, and says why Description is empty (T33)', async () => {
    const t = mount(LiveServicePage, sa, { service: vi.fn().mockResolvedValue(service()) }, { params: { key: 'birth' } });
    await until(() => !!t.button('Edit as a new draft'), t.tick);
    // T30: the page says so instead of leaving the line out.
    expect(t.text()).toContain('No description.');
    t.press('Edit as a new draft');
    expect(t.text()).not.toContain('sample portal');
    expect(t.text()).toContain('There is no description. Residents see none in the app until you publish one.');
    t.type(t.el.querySelector('textarea') as unknown as HTMLInputElement, 'A certified copy.');
    expect(t.text()).not.toContain('There is no description.');
  });
  it('shows the live description and fills the box with it (T30)', async () => {
    const live = { ...def, description: 'A certified copy.' };
    const t = mount(LiveServicePage, sa, { service: vi.fn().mockResolvedValue(service({ live })) }, { params: { key: 'birth' } });
    await until(() => !!t.button('Edit as a new draft'), t.tick);
    expect(t.text()).toContain('A certified copy.');
    expect(t.text()).not.toContain('No description.');
    t.press('Edit as a new draft');
    expect(t.el.querySelector('textarea')!.value).toBe('A certified copy.');
    expect(t.text()).not.toContain('There is no description.');
  });
});

describe('Windows & eligibility', () => {
  const program = {
    key: 'tulong_burial',
    name: 'Burial Assistance (AICS)',
    item: 'Burial AICS',
    window: { mode: 'dates', from: '2026-12-30', to: '2026-12-20', slots: null },
    eligibility: { minAge: null, maxAge: null, barangays: [], oncePer: 'none' },
    slots_taken: 1,
    slots_remaining: null,
    window_status: 'Open',
    closed_reason: null,
    overridden: false,
    closed_by_staff: false,
    assistance: { form: 'Cash', amount: '' },
    version: 1,
  } as unknown as Program;
  it('says why Save is off: dates the wrong way round, or fewer than 1 slot (T31, T32)', async () => {
    const t = mount(LiveWindows, sa, { programs: vi.fn().mockResolvedValue({ items: [program] }) });
    await until(() => !!t.button('Change the window'), t.tick);
    t.press('Change the window');
    const DATES = 'The closing date must be on or after the opening date.';
    const [, to] = t.el.querySelectorAll<HTMLInputElement>('input[type=date]');
    const slots = t.el.querySelector<HTMLInputElement>('input[type=number]')!;
    expect(t.text()).toContain(DATES);
    expect(t.button('Save the window').disabled).toBe(true);
    t.type(to, '');
    expect(t.text()).toContain('Choose both dates to save.');
    t.type(to, '2026-12-31');
    expect(t.text()).not.toContain(DATES);
    expect(t.button('Save the window').disabled).toBe(false);
    t.type(slots, '0');
    expect(t.text()).toContain('Enter 1 slot or more');
    expect(t.button('Save the window').disabled).toBe(true);
    t.type(slots, '1');
    expect(t.button('Save the window').disabled).toBe(false);
  });
});
