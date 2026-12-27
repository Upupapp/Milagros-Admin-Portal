import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { FilesApi, FileMeta } from '../../core/files-api';
import { OriginalFile, OriginalViewer } from '../../core/original-viewer';
import { RequestDetail, ServicesApi } from '../../core/services-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { LiveRequestPage } from './request-page';

const IMG = 'b0000000-0000-4000-8000-000000000001';
const PDF = 'b0000000-0000-4000-8000-000000000002';
const IMG2 = 'b0000000-0000-4000-8000-000000000003';
const BIG = 'b0000000-0000-4000-8000-000000000004';
const META: Record<string, FileMeta> = {
  [IMG]: { id: IMG, purpose: 'requirement', mime: 'image/jpeg', size: 40_960, original_name: 'Synthetic sample ID.jpg' },
  [PDF]: { id: PDF, purpose: 'requirement', mime: 'application/pdf', size: 2_048, original_name: 'Synthetic indigency.pdf' },
  [IMG2]: { id: IMG2, purpose: 'requirement', mime: 'image/png', size: 30_720, original_name: 'Synthetic bill page 2.png' },
  [BIG]: { id: BIG, purpose: 'requirement', mime: 'image/jpeg', size: 5_242_880, original_name: 'Synthetic large scan.jpg' },
};
const person: Person = {
  id: 'mswdo2',
  name: 'MSWDO Staff 2',
  role: 'MSWDO staff',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: {
    tulong: { subs: ['applications'], items: { 'Financial AICS': ['View', 'Process', 'Approve'] } },
    dokyu: { subs: ['request-queue'], items: { 'Barangay Clearance': ['View', 'Process'] } },
  },
};
const step = (label: string, action: string, to: string) => ({ label, action, to, danger: false, allowed: true, blocked: '' });
const detail = (status = 'Under Verification', version = 3, over: Record<string, unknown> = {}) =>
  ({
    id: 'request-files',
    reference_no: 'TUL-2026-0099',
    kind: 'tulong',
    service_key: 'tulong_financial',
    item: 'Financial AICS',
    type_name: 'Financial AICS',
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    status,
    stage: 1,
    submitted_at: '2026-11-09T01:00:00Z',
    source: 'Mobile App',
    handled_by: 'municipal',
    claimed_by_user_id: null,
    claimed_by_name: null,
    open_flags: 0,
    requires_payment: false,
    paid: false,
    appeal_state: null,
    can_work: true,
    version,
    answers: [],
    history: [],
    missing_actions: [],
    wrong_level: false,
    appeal: null,
    release: null,
    rejection: null,
    payment: { required: false, fee: 'Free', needs_fee: false, paid: false, method: null, reference: null },
    requirements: [
      { label: 'One (1) valid government-issued ID', mandatory: true, received: true, flag: null, file_ids: [IMG] },
      { label: 'Barangay Certificate of Indigency', mandatory: true, received: true, flag: null, file_ids: [PDF] },
      { label: 'Brief interview / social case study', mandatory: true, received: false, flag: null, file_ids: [] },
    ],
    steps: status === 'Approved' ? [] : [step('Approve', 'Approve', 'Approved'), step('Flag a requirement', 'Process', 'Under Review')],
    ...over,
  }) as unknown as RequestDetail;

/** Four requirements: received, to check, flagged with its reason, and flagged before but with no file now. */
const states = (status = 'Under Verification') =>
  detail(status, 5, {
    requirements: [
      { label: 'Valid ID', mandatory: true, received: true, flag: null, file_ids: [IMG] },
      { label: 'Medical certificate', mandatory: true, received: false, flag: null, file_ids: [PDF] },
      {
        label: 'Hospital bill',
        mandatory: true,
        received: false,
        flag: { id: 'f2', reason: 'The bill is cut off at the bottom.', flagged_at: '2026-11-10T01:00:00Z' },
        file_ids: [IMG2, BIG],
      },
      { label: 'Certificate of Indigency', mandatory: false, received: true, flag: null, file_ids: [] },
    ],
    request: {
      flaggedRequirements: [
        { id: 'f1', requirementLabel: 'Certificate of Indigency', reason: 'Expired.', resolvedAt: '2026-11-10T02:00:00Z' },
        { id: 'f2', requirementLabel: 'Hospital bill', reason: 'The bill is cut off at the bottom.', resolvedAt: null },
      ],
    },
  });

function setup(first: RequestDetail = detail(), tab = 'tulong') {
  const services = {
    request: vi.fn().mockResolvedValue(first),
    transition: vi.fn().mockResolvedValue(detail('Approved', 4)),
    receive: vi.fn().mockResolvedValue(first),
  };
  let n = 0;
  const files = {
    sample: false,
    meta: vi.fn(async (id: string) => META[id]),
    bytes: vi.fn(async (id: string) => new Blob(['SYNTHETIC ' + ++n], { type: META[id]?.mime ?? '' })),
  };
  const handles: { deliver: ReturnType<typeof vi.fn>; fail: ReturnType<typeof vi.fn> }[] = [];
  const viewer = {
    open: vi.fn(() => {
      const h = { nonce: 'n' + handles.length, deliver: vi.fn((_f: OriginalFile) => {}), fail: vi.fn() };
      handles.push(h);
      return h;
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab, id: 'request-files' })) } },
      { provide: ServicesApi, useValue: services },
      { provide: FilesApi, useValue: files },
      { provide: OriginalViewer, useValue: viewer },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveRequestPage);
  document.body.appendChild(fixture.nativeElement);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const norm = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const button = (text: string, within: ParentNode = el) =>
    [...within.querySelectorAll('button')].find((b) => norm(b) === text) as HTMLButtonElement | undefined;
  const tabButton = (start: string) => [...el.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((b) => norm(b).startsWith(start));
  const press = (b: HTMLElement) => {
    b.focus();
    b.click();
    tick();
  };
  const rows = () => [...el.querySelectorAll<HTMLElement>('.req')];
  const modal = () => el.querySelector<HTMLElement>('app-file-preview [role=dialog]');
  const key = (k: string) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    tick();
  };
  return { fixture, el, tick, norm, button, tabButton, press, rows, modal, key, services, files, viewer, handles };
}

describe('FE-15 request page, API build', () => {
  let made: string[];
  let revoked: string[];
  beforeEach(() => {
    made = [];
    revoked = [];
    let i = 0;
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL: vi.fn(() => {
          const u = 'blob:http://localhost/synthetic-' + ++i;
          made.push(u);
          return u;
        }),
        revokeObjectURL: vi.fn((u: string) => revoked.push(u)),
      }),
    );
  });
  afterEach(() => {
    TestBed.inject(Toasts).clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('opens on a compact band, the progress and, after a step, its result beside it', async () => {
    const t = setup();
    await until(() => !!t.el.querySelector('h1'), t.tick);
    const back = t.el.querySelector<HTMLAnchorElement>('a.back')!;
    expect(t.norm(back)).toBe('Applications');
    expect(back.getAttribute('href')).toBe('/tulong/applications');
    expect(t.norm(t.el.querySelector('h1'))).toBe('Financial AICS');
    expect(t.norm(t.el.querySelector('.band p'))).toBe(
      'TUL-2026-0099 · Synthetic Resident · Brgy. Tawad · filed in the mobile app on 9 Nov 2026',
    );
    expect(t.norm(t.el.querySelector('.band .pill.state'))).toBe('Under Verification');
    expect(t.button('Back to the queue')).toBeUndefined();
    const steps = [...t.el.querySelectorAll('.miles li')];
    expect(steps.map((s) => s.classList.contains('done'))).toEqual([true, false, false, false, false]);
    expect(t.norm(t.el.querySelector('.miles [aria-current=step]'))).toBe('2 Under Verification');
    const said = t.el.querySelector('.said[role=status]')!;
    expect(t.norm(said)).toBe('');

    t.press(t.button('Approve')!);
    t.press(t.button('Approve', t.el.querySelector('app-action-dialog')!)!);
    await until(() => t.norm(said) === 'Approved. The resident sees it in the app.', t.tick);
    expect(t.norm(t.el.querySelector('.miles [aria-current=step]'))).toBe('3 Approved');
    expect([...t.el.querySelectorAll('.miles li')].map((s) => s.classList.contains('done'))).toEqual([true, true, false, false, false]);
    expect(t.norm(t.el.querySelector('.band .pill.state'))).toBe('Approved');
    // Owner, 26 Nov 2026: a toast in the lower right names the application and the status the server gave it.
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((x) => [x.tone, x.text]),
    ).toEqual([['success', 'Application TUL-2026-0099 moved to Approved.']]);
  });

  it('27 Dec 2026: a waiting appeal opens on why the resident asks again; a re-read stays on the tab in use, a decided one opens on Details', async () => {
    const appeal = (state: string) => ({
      state,
      grounds: 'The bill is in the name of my mother, whom I take care of.',
      filed_at: '2026-11-12T02:00:00Z',
      filed_by: 'Synthetic Resident',
      rejected_by: 'Sample Officer',
      rejected_by_user_id: 'u-9',
      decided_at: null,
      decided_by: null,
      decision: null,
    });
    const chosen = (el: HTMLElement) => el.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim();
    const t = setup(detail('Under Review', 5, { appeal_state: 'open', appeal: appeal('open') }));
    await until(() => !!t.el.querySelector('h1'), t.tick);
    expect(chosen(t.el)).toBe('Appeal');
    expect(t.norm(t.el)).toContain('The bill is in the name of my mother, whom I take care of.');
    t.press(t.tabButton('Details')!);
    await t.fixture.componentInstance.load();
    t.tick();
    expect(chosen(t.el)).toBe('Details');
    TestBed.resetTestingModule();
    t.el.remove();
    const done = setup(detail('Under Verification', 6, { appeal_state: 'granted', appeal: appeal('granted') }));
    await until(() => !!done.el.querySelector('h1'), done.tick);
    expect(chosen(done.el)).toBe('Details');
  });
  it('Kim, 26 Dec 2026: a step asks in a pop-up at the first click; Cancel sends nothing, its button sends once', async () => {
    const waiting = detail('Submitted', 2, { steps: [step('Start verification', 'Process', 'Under Verification')] });
    const t = setup(waiting);
    t.services.transition.mockResolvedValue(detail('Under Verification', 3));
    await until(() => !!t.button('Start verification'), t.tick);
    const box = () => t.el.querySelector<HTMLElement>('app-confirm-dialog [role=alertdialog]');
    t.press(t.button('Start verification')!);
    expect(t.norm(box()!.querySelector('h2'))).toBe('Start verification?');
    expect(t.norm(box())).toContain('TUL-2026-0099 of Synthetic Resident moves to Under Verification. The resident sees this in the app.');
    t.press(t.button('Cancel', box()!)!);
    expect(box()).toBeNull();
    expect(t.services.transition).not.toHaveBeenCalled();
    t.press(t.button('Start verification')!);
    t.press(t.button('Start verification', box()!)!);
    await until(() => !box(), t.tick);
    expect(t.services.transition).toHaveBeenCalledTimes(1);
    expect(t.services.transition.mock.calls[0]!.slice(0, 2)).toEqual(['request-files', { to: 'Under Verification', version: 2 }]);
  });

  it('shows an imported past record as imported history: the Imported chip and source, no steps, no requirements count', async () => {
    const t = setup(
      detail('Released', 2, {
        source: 'Imported',
        steps: [],
        can_work: false,
        requirements: [
          { label: 'One (1) valid government-issued ID', mandatory: true, received: false, flag: null, file_ids: [] },
          { label: 'Barangay Certificate of Indigency', mandatory: true, received: false, flag: null, file_ids: [] },
        ],
        imported: {
          import_id: 'imp-1',
          import_ref: 'IMP-2026-0008',
          filename: 'tulong-valid.csv',
          file_row: 4,
          name_in_file: 'Synthetic Resident',
          birthdate: null,
          barangay: 'Tawad',
          reference: null,
          remarks: null,
          amount_centavos: null,
          linked: true,
        },
      }),
    );
    await until(() => !!t.el.querySelector('h1'), t.tick);
    expect(t.norm(t.el.querySelector('.band p'))).toContain('filed before the app (imported from a file)');
    expect([...t.el.querySelectorAll('.band .pill')].map((p) => t.norm(p))).toContain('Imported');
    expect(t.el.querySelectorAll('.miles li').length).toBe(0);
    expect(t.norm(t.el.querySelector('.past'))).toContain('Imported history');
    expect(t.norm(t.tabButton('Requirements'))).toBe('Requirements');
    expect(t.el.textContent).toContain('Imported from tulong-valid.csv, row 4');
    expect(t.el.textContent).toContain('There are no steps to take on it.');
    t.press(t.tabButton('Requirements')!);
    expect(t.el.textContent).toContain('none are tracked here');
    expect(t.rows().length).toBe(0);
  });

  it('27 Dec 2026: says that the papers of help given long ago were deleted, and that who got it stays', async () => {
    const request = { purpose: '', flaggedRequirements: [], cleared_at: '2026-12-01T01:00:00.000Z' };
    const t = setup(detail('Released', 5, { steps: [], request }));
    await until(() => !!t.el.querySelector('h1'), t.tick);
    expect(t.norm(t.el)).toContain('The answers and papers were deleted on 1 Dec 2026, as the data retention rule says.');
    expect(t.norm(t.el)).toContain('Who got this help, and when, stays on record.');
  });

  it('names the office that can take a step on a Tulong application, not the one written on the program (review, 25 Dec 2026)', async () => {
    const t = setup(
      detail('Mark to Release', 5, {
        steps: [{ ...step('Release', 'Release', 'Released'), allowed: false }],
        request: { office: 'Office of the Mayor' },
      }),
    );
    await until(() => !!t.el.querySelector('h1'), t.tick);
    const next = t.norm(t.el.querySelector('[aria-labelledby="n-h"]'));
    expect(next).toContain('Releasing is done by staff at the Municipal Social Welfare and Development Office.');
    expect(next).not.toContain('Office of the Mayor');
  });

  it('leads a Dokyu request back to the request queue, with its Payment tab', async () => {
    const t = setup(
      detail('Approved', 2, {
        kind: 'dokyu',
        item: 'Barangay Clearance',
        type_name: 'Barangay Clearance',
        requires_payment: true,
        payment: { required: true, fee: '₱50', needs_fee: false, paid: true, method: 'GCash', reference: 'PAY-2026-0001' },
      }),
      'dokyu',
    );
    await until(() => !!t.el.querySelector('h1'), t.tick);
    const back = t.el.querySelector<HTMLAnchorElement>('a.back')!;
    expect([t.norm(back), back.getAttribute('href')]).toEqual(['Request queue', '/dokyu/request-queue']);
    t.press(t.tabButton('Payment')!);
    expect(t.el.textContent).toContain('Paid · GCash · PAY-2026-0001');
  });

  it('lists each requirement with its state, file and reason, and ticks only what can be ticked now', async () => {
    const t = setup(states());
    await until(() => !!t.tabButton('Requirements'), t.tick);
    expect(t.norm(t.tabButton('Requirements'))).toBe('Requirements 2/4');
    expect(t.files.meta).not.toHaveBeenCalled();
    t.press(t.tabButton('Requirements')!);
    await until(() => t.el.textContent!.includes('Synthetic bill page 2.png'), t.tick);
    expect(t.norm(t.el.querySelector('.sum .got'))).toBe('2 of 4 received');
    expect(t.el.querySelector('.sum .how')).toBeNull(); // FE-16: no link-lifetime note
    const rows = t.rows();
    expect(rows.map((r) => t.norm(r.querySelector('.pill.state')))).toEqual(['Received', 'To check', 'Flagged', 'Received']);
    expect(t.norm(rows[0].querySelector('.file'))).toBe('Synthetic sample ID.jpg · JPEG image · 40 KB');
    expect(t.norm(rows[2].querySelector('.file'))).toBe('Synthetic bill page 2.png · PNG image · 30 KB · 1 more file');
    expect(t.norm(rows[2].querySelector('.why'))).toBe('Flagged: The bill is cut off at the bottom.');
    expect(t.norm(rows[3].querySelector('.name'))).toBe('Certificate of Indigency (Optional)');
    // Never Replaced beside "No file uploaded" (25 Dec 2026).
    expect(t.norm(rows[3].querySelector('.file'))).toBe('No file uploaded for this requirement.');
    // A checkbox on every row that can be ticked now; the flagged one shows its state without a control.
    expect(
      rows.map(
        (r) => r.querySelector('input[type=checkbox]')?.getAttribute('aria-label') ?? r.querySelector('.mark')?.getAttribute('aria-label'),
      ),
    ).toEqual(['Received: Valid ID', 'Received: Medical certificate', 'Not received', 'Received: Certificate of Indigency']);
    expect(rows.map((r) => [...r.querySelectorAll('.acts button')].map((b) => b.getAttribute('aria-label')))).toEqual([
      ['Preview Valid ID', 'Flag Valid ID'],
      ['Preview Medical certificate', 'Flag Medical certificate'],
      ['Preview Hospital bill'],
      ['Flag Certificate of Indigency'],
    ]);
    expect(t.norm(t.el.querySelector('app-request-requirements > p.muted'))).toBe(
      'Open each file before you tick it. They can be ticked until the request is approved.',
    );
    // Thumbnails: small images only, each through FilesApi; the PDF and the 5 MB scan keep an icon.
    await until(() => rows[0].querySelector('.thumb img') !== null && rows[2].querySelector('.thumb img') !== null, t.tick);
    expect(t.files.bytes.mock.calls.map((c) => c[0]).sort()).toEqual([IMG, IMG2].sort());
    expect(rows[1].querySelector('.thumb img')).toBeNull();

    const box = rows[1].querySelector<HTMLInputElement>('input[type=checkbox]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    t.tick();
    expect(t.services.receive).toHaveBeenCalledWith('request-files', 'Medical certificate', true);
  });

  it('shows the state without any checkbox once the request is past verification', async () => {
    const t = setup(states('Approved'));
    await until(() => !!t.tabButton('Requirements'), t.tick);
    t.press(t.tabButton('Requirements')!);
    await until(() => t.rows().length === 4, t.tick);
    expect(t.el.querySelectorAll('.req input[type=checkbox]').length).toBe(0);
    expect(t.rows().map((r) => r.querySelector('.mark')!.getAttribute('aria-label'))).toEqual([
      'Received',
      'Not received',
      'Not received',
      'Received',
    ]);
    expect(t.el.querySelectorAll('.req button[aria-label^="Flag"]').length).toBe(0);
    expect(t.norm(t.el.querySelector('app-request-requirements > p.muted'))).toBe(
      'Requirements are ticked while the request is being checked.',
    );
  });

  it('opens Flag from a row preselected on that requirement (FE-13)', async () => {
    const t = setup(states());
    await until(() => !!t.tabButton('Requirements'), t.tick);
    t.press(t.tabButton('Requirements')!);
    await until(() => !!t.el.querySelector('.req button[aria-label="Flag Medical certificate"]'), t.tick);
    t.press(t.el.querySelector<HTMLElement>('.req button[aria-label="Flag Medical certificate"]')!);
    const d = t.el.querySelector('app-action-dialog [role=dialog]')!;
    expect(t.norm(d.querySelector('h2'))).toBe('Flag a requirement');
    expect(d.querySelector<HTMLSelectElement>('select')!.value).toBe('Medical certificate');
  });

  it('previews a requirement in a dialog: a fresh link each open, keys, zoom, rotate, Next file, and Escape back to Preview', async () => {
    const t = setup(states());
    await until(() => !!t.tabButton('Requirements'), t.tick);
    t.press(t.tabButton('Requirements')!);
    await until(() => !!t.el.querySelector('.req button[aria-label="Preview Valid ID"]'), t.tick);
    await until(() => t.files.bytes.mock.calls.length === 2, t.tick); // the two thumbnails
    const opener = t.el.querySelector<HTMLButtonElement>('.req button[aria-label="Preview Valid ID"]')!;
    expect(opener.getAttribute('aria-haspopup')).toBe('dialog');
    t.press(opener);
    const m = t.modal()!;
    expect(m.getAttribute('aria-modal')).toBe('true');
    const label = m
      .getAttribute('aria-labelledby')!
      .split(' ')
      .map((id) => t.norm(document.getElementById(id)))
      .join(' ');
    expect(label).toBe('Requirement 1 of 4 Valid ID');
    expect(m.textContent).not.toContain('Link expires');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
    await until(() => !!t.modal()!.querySelector('.stage img'), t.tick);
    expect(t.files.bytes).toHaveBeenCalledTimes(3);
    expect(t.files.bytes.mock.calls[2][0]).toBe(IMG);
    const img = () => t.modal()!.querySelector<HTMLImageElement>('.stage img')!;
    const first = img().getAttribute('src')!;
    expect(img().getAttribute('alt')).toBe('File sent for Valid ID: Synthetic sample ID.jpg');
    expect(t.norm(t.modal()!.querySelector('.foot .meta'))).toBe('Synthetic sample ID.jpg · JPEG image · 40 KB');
    expect([...t.modal()!.querySelectorAll('.foot .pill')].map((p) => t.norm(p))).toEqual(['Received']);

    // Zoom between 50% and 200%, and a quarter turn.
    const zoomIn = () => t.modal()!.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
    const zoomOut = () => t.modal()!.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!;
    for (let i = 0; i < 5; i++) t.press(zoomIn());
    expect(t.norm(t.modal()!.querySelector('.pct'))).toBe('200%');
    expect(zoomIn().disabled).toBe(true);
    for (let i = 0; i < 7; i++) t.press(zoomOut());
    expect(t.norm(t.modal()!.querySelector('.pct'))).toBe('50%');
    expect(zoomOut().disabled).toBe(true);
    t.press(t.modal()!.querySelector<HTMLButtonElement>('[aria-label="Rotate a quarter turn"]')!);
    expect(img().style.transform).toBe('scale(0.5) rotate(90deg)');

    // → goes to the next requirement with a file; leaving the image releases it, and the view resets.
    t.key('ArrowRight');
    expect(t.norm(t.modal()!.querySelector('.eyebrow'))).toBe('Requirement 2 of 4');
    expect(revoked).toContain(first);
    expect(t.modal()!.querySelector('.tools')).toBeNull();
    expect(t.button('Open PDF in a new tab', t.modal()!)).toBeTruthy();
    t.press(t.button('Open PDF in a new tab', t.modal()!)!);
    await until(() => t.handles[0]?.deliver.mock.calls.length === 1, t.tick);
    expect(t.handles[0].deliver.mock.calls[0][0]).toMatchObject({ mime: 'application/pdf', name: 'Synthetic indigency.pdf' });

    // The flagged requirement has two files: → lands on its first, Next file on its second, then wraps round.
    t.key('ArrowRight');
    expect(t.norm(t.modal()!.querySelector('.eyebrow'))).toBe('Requirement 3 of 4 · file 1 of 2');
    t.press(t.button('Next file', t.modal()!)!);
    expect(t.norm(t.modal()!.querySelector('.eyebrow'))).toBe('Requirement 3 of 4 · file 2 of 2');
    expect(t.norm(t.modal()!.querySelector('.foot'))).toContain('Flagged');
    t.press(t.button('Next file', t.modal()!)!);
    expect(t.norm(t.modal()!.querySelector('.eyebrow'))).toBe('Requirement 1 of 4');
    t.key('ArrowLeft');
    expect(t.norm(t.modal()!.querySelector('.eyebrow'))).toBe('Requirement 3 of 4 · file 1 of 2');
    t.press(t.modal()!.querySelector<HTMLButtonElement>('[aria-label="Previous requirement"]')!);
    expect(t.norm(t.modal()!.querySelector('.eyebrow'))).toBe('Requirement 2 of 4');

    // Escape closes, releases every image it read, and gives focus back to the Preview button.
    t.key('ArrowLeft');
    await until(() => !!t.modal()?.querySelector('.stage img'), t.tick);
    const last = img().getAttribute('src')!;
    t.key('Escape');
    expect(t.modal()).toBeNull();
    expect(revoked).toContain(last);
    expect(document.activeElement).toBe(opener);

    // Opened again, the file is read again through a new link.
    const before = t.files.bytes.mock.calls.length;
    t.press(opener);
    await until(() => !!t.modal()?.querySelector('.stage img'), t.tick);
    expect(t.files.bytes.mock.calls.length).toBe(before + 1);
    t.press(t.modal()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!);
    expect(t.modal()).toBeNull();
  });

  it('keeps Tab inside the preview, and says when a file cannot be read', async () => {
    const t = setup(states());
    await until(() => !!t.tabButton('Requirements'), t.tick);
    t.press(t.tabButton('Requirements')!);
    await until(() => !!t.el.querySelector('.req button[aria-label="Preview Valid ID"]'), t.tick);
    await until(() => t.files.bytes.mock.calls.length === 2, t.tick);
    t.files.bytes.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'gone'));
    t.press(t.el.querySelector<HTMLElement>('.req button[aria-label="Preview Valid ID"]')!);
    await until(() => t.norm(t.modal()?.querySelector('[role=alert]')) === 'This file was removed.', t.tick);
    expect(t.button('Try again', t.modal()!)).toBeUndefined();
    const focusable = [...t.modal()!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    focusable.at(-1)!.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(focusable[0]);
  });

  it('still approves the request', async () => {
    const t = setup();
    await until(() => !!t.button('Approve'), t.tick);
    t.button('Approve')!.click();
    t.tick();
    // FE-13: the approval waits for its confirmation dialog; clearing the suggested remark sends none.
    await until(() => !!t.el.querySelector('[role=dialog]'), t.tick);
    expect(t.services.transition).not.toHaveBeenCalled();
    const box = t.el.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
    box.value = '';
    box.dispatchEvent(new Event('input'));
    t.tick();
    t.el.querySelector<HTMLButtonElement>('[role=dialog] button.go')!.click();
    await until(
      () => t.el.textContent!.includes('Approved. The resident sees it in the app.') && !t.el.querySelector('[role=dialog]'),
      t.tick,
    );
    expect(t.services.transition).toHaveBeenCalledWith('request-files', { to: 'Approved', version: 3 }, expect.any(Function));
  });
});
