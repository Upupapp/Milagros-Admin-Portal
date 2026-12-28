import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { EvacuationApi } from '../../core/evacuation-api';
import { EvacueeProfilingApi } from '../../core/evacuee-profiling-api';
import { Call, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';
import { FamilyProfiling } from '../live/family-profiling';
import { BarangayFilterState } from './barangay-filter';

/**
 * FE-27 (owner, 18 Nov 2026): the Sakuna lists staff print before a storm. Each sheet holds what the page read, in the
 * page's own order, and names the time and the role at its foot. All rows are synthetic.
 */
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const sheet = () => document.querySelector('body > .print-sheet');
const cells = () =>
  Array.from(sheet()?.querySelectorAll('tbody tr') ?? []).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent));
const button = (root: ParentNode, text: string) =>
  (Array.from(root.querySelectorAll('button')) as HTMLButtonElement[]).find((b) => b.textContent!.includes(text));

afterEach(() => {
  sheet()?.remove();
  document.body.classList.remove('printing');
  vi.restoreAllMocks();
});

describe('FE-27 printing the Sakuna boards (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let print: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    print = vi.spyOn(window, 'print').mockImplementation(() => {});
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  async function open(url: string, handler: (c: Call) => { status: number; body: unknown } | undefined, who = 'sa') {
    api.on(handler, true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const main = () => body.querySelector('main')!;
    return { harness, body, settle, main };
  }

  it('Evacuation centers: name, barangay, status, capacity, the people inside and the contact', async () => {
    const profile = (id: string, name: string, status: string, cap: number, contact: string) => ({
      id,
      version: 1,
      created_at: iso(0),
      updated_at: iso(0),
      state: {
        profile: {
          name,
          barangay_id: 'b-tawad',
          address: '',
          manager: contact ? 'Sample manager role' : '',
          contact,
          reported_capacity: cap,
          reported_status: status,
          latitude: null,
          longitude: null,
          location_source: '',
          source_evidence: '',
        },
        content_revision: 1,
        supplied_by: null,
        supplied_at: iso(0),
        sample_origin: false,
        sharing: null,
      },
      sharing_current: false,
      location_review: 'unconfirmed',
      operational_authority: 'unavailable',
      server_time: iso(0),
    });
    const t = await open('/sakuna/evacuation-centres', (c) => {
      if (c.path === '/staff/centre-profiles')
        return {
          status: 200,
          body: {
            items: [profile('c1', 'TEST Center One', 'Open', 200, '0917 000 0001'), profile('c2', 'TEST Center Two', 'Standby', 0, '')],
            next_cursor: null,
          },
        };
      if (c.path === '/barangays') return { status: 200, body: { items: [{ id: 'b-tawad', name: 'Tawad' }] } };
      if (c.path === '/staff/centre-readiness-centres')
        return {
          status: 200,
          body: { items: [{ id: 'c1', name: 'TEST Center One', barangay: 'Tawad', profile_revision: 1 }], next_cursor: null },
        };
      if (c.path === '/staff/centre-readiness/c1')
        return {
          status: 200,
          body: { basis: { counts: { present: 190, present_families: 50, reserved: 4, reserved_families: 1, rooms: [] } } },
        };
      return undefined;
    });
    await t.settle(() => (t.main().textContent ?? '').includes('190') && !button(t.main(), 'Print')!.disabled);
    button(t.main(), 'Print')!.click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Evacuation centers');
    expect(Array.from(sheet()!.querySelectorAll('thead th')).map((h) => h.textContent)).toEqual([
      'Center',
      'Barangay',
      'Status',
      'Capacity',
      'Present now',
      'Contact',
    ]);
    expect(cells()).toEqual([
      ['TEST Center One', 'Tawad', 'Open', '200', '190 people, 50 families', 'Sample manager role · 0917 000 0001'],
      ['TEST Center Two', 'Tawad', 'Standby', 'Not recorded', 'Not counted', 'Not recorded'],
    ]);
    expect(sheet()!.querySelector('tfoot td')!.textContent).toMatch(/^Printed .+ by Super Admin$/);
    // P8 (25 Dec 2026): a barangay with no center is a filter with nothing in it, not "no center profiles yet".
    TestBed.inject(BarangayFilterState).picked.set(new Set());
    t.harness.detectChanges();
    button(t.main(), 'Print')!.click();
    expect(cells()).toEqual([['No center matches these filters.']]);
  });

  it("Hotlines: 911 first, the staff list in the app's order with its state, then any live contact outside the staff list", async () => {
    const now = Date.now();
    const data = (name: string) => ({
      name,
      organization: 'Synthetic MDRRMO',
      group: 'Responder',
      office_id: 'o1',
      barangay_ids: [],
      event_ids: [],
      centre_ids: [],
      phone: '+639170000000',
      website: null,
      visibility: 'public',
      public_location: null,
      private_location: '',
      public_source_label: 'Synthetic source',
      source_evidence: 'x',
      source_checked_at: iso(now - HOUR),
      source_expires_at: iso(now + 24 * HOUR),
      fallback: 'Call 911',
      private_note: '',
    });
    const contact = (id: string, name: string, verified: boolean) => ({
      id,
      version: 1,
      created_at: iso(now),
      updated_at: iso(now),
      verification_current: verified,
      publication_current: verified,
      server_time: iso(now),
      state: {
        data: data(name),
        content_revision: 1,
        verification: null,
        publication: null,
        revoked_at: null,
        revoked_reason: null,
        availability: { value: 'unknown', source_evidence: '', checked_at: null, expires_at: null },
      },
    });
    const t = await open('/sakuna/hotlines', (c) => {
      if (c.path === '/staff/coordination-context')
        return {
          status: 200,
          body: { person_id: 'p', super_admin: true, scope: null, actions: [], centre_authority: 'unavailable', server_time: iso(now) },
        };
      if (c.path === '/staff/coordination-contacts')
        return {
          status: 200,
          body: {
            items: [contact('c1', 'TEST live desk', true), contact('c2', 'TEST new desk', false)],
            next_cursor: null,
            server_time: iso(now),
          },
        };
      if (c.path === '/coordination-contacts') {
        const pub = (id: string, name: string, phone: string | null, website: string | null) => ({
          id,
          version: 1,
          content_revision: 1,
          name,
          organization: 'Synthetic MDRRMO',
          group: 'Responder',
          jurisdiction: [],
          phone,
          website,
          public_location: null,
          public_source_label: 'Synthetic source',
          verification_statement: 'Channel verification recorded by authorized staff',
          checked_at: iso(now - HOUR),
          verification_expires_at: iso(now + 24 * HOUR),
          fallback: 'Call 911',
          availability: 'unknown',
          availability_checked_at: null,
          availability_expires_at: null,
          server_time: iso(now),
          valid_until: iso(now + 30_000),
          dial_requires_fresh_detail: true,
        });
        return {
          status: 200,
          body: {
            availability: 'available',
            next_cursor: null,
            server_time: iso(now),
            valid_until: iso(now + 30_000),
            items: [pub('c1', 'TEST live desk', '+639170000000', null), pub('c5', 'TEST other office', null, 'https://example.test')],
          },
        };
      }
      if (c.path === '/hotlines')
        return {
          status: 200,
          body: {
            items: [
              { id: 'n1', name: 'National emergency hotline', office: 'National', number: '911', kind: 'emergency', source: 'EO 56' },
            ],
            notice: 'x',
          },
        };
      return undefined;
    });
    await t.settle(() => (t.main().textContent ?? '').includes('TEST new desk') && !!button(t.main(), 'Print list'));
    button(t.main(), 'Print list')!.click();
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Hotlines');
    // Round 6: on screen the source sits in an "i" beside the name; the printed list prints it.
    expect(sheet()!.querySelector('thead')!.textContent).toContain('Source');
    expect(cells().map((r) => [r[0], r[1], r[3], r[5], r[6]])).toEqual([
      ['1', 'National emergency hotline', '911', '', 'Always shown in the app'],
      ['2', 'TEST live desk', '0917 000 0000', 'Synthetic source', 'Live in the app'],
      ['3', 'TEST new desk', '0917 000 0000', 'Synthetic source', 'Needs verification'],
      ['4', 'TEST other office', 'https://example.test', 'Synthetic source', 'Live in the app'],
    ]);
  });

  it('Advisories: only those in effect, most urgent first, whichever view is open', async () => {
    const now = Date.now();
    const content = (title: string, level: string, expires: number) => ({
      office_id: 'o1',
      title,
      authority: 'MDRRMO',
      authority_source: 'x',
      level,
      audience: 'municipality_public',
      community_ids: [],
      body: 'Synthetic body.',
      protective_action: 'Stay indoors.' as string | null,
      assistance: 'Call the hotline.',
      assistance_source: 'x',
      source_url: null,
      issued_at: iso(now - HOUR),
      expires_at: iso(expires),
      push_text: 'x',
      sms_text: 'x',
    });
    const adv = (id: string, state: string, title: string, level: string, expires = now + 5 * HOUR) => ({
      id,
      version: 1,
      created_at: iso(now - 2 * HOUR),
      updated_at: iso(now - HOUR),
      advisory_id: id,
      office_id: 'o1',
      content: content(title, level, expires),
      content_revision: 1,
      state,
      review: null,
      approval: null,
      published_at: iso(now - HOUR),
      published_by_user_id: 'u',
      withdrawal_reason: null,
      superseded_by: null,
      legacy_origin: null,
    });
    const info = adv('a1', 'Published', 'TEST info', 'info');
    info.content.protective_action = null;
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories')
        return {
          status: 200,
          body: {
            items: [
              info,
              adv('a2', 'Published', 'TEST danger', 'danger'),
              adv('a3', 'In_review', 'TEST draft', 'warning'),
              adv('a4', 'Published', 'TEST ended', 'danger', now - HOUR),
            ],
            next_cursor: null,
          },
        };
      return undefined;
    });
    await t.settle(() => (t.main().textContent ?? '').includes('TEST danger') && !!button(t.main(), 'Print live advisories'));
    button(t.main(), 'Print live advisories')!.click();
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Advisories in effect');
    expect(cells().map((r) => [r[0], r[1]!.split('\n')[0], r[2]])).toEqual([
      ['Danger', 'TEST danger', 'Whole municipality'],
      ['Information', 'TEST info', 'Whole municipality'],
    ]);
    // WA6 (25 Dec 2026): what residents should do goes on the paper too, and only when the advisory has it.
    expect(cells().map((r) => r[1])).toEqual(['TEST danger\nSynthetic body.\nWhat to do: Stay indoors.', 'TEST info\nSynthetic body.']);
  });

  it('a person without the page has no print button: the board itself does not open', async () => {
    const t = await open('/sakuna/advisories-and-alerts', () => undefined, 'mswdo2');
    expect(button(t.body, 'Print')).toBeUndefined();
  });
});

describe("FE-27 printing a centre's evacuee roster", () => {
  const person = (actions: string[]): Person => ({
    id: 'p',
    name: 'Synthetic staff',
    role: 'MSWDO staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': actions } } },
  });
  const summary = {
    centre: { id: 'c1', name: 'Sample center A (test only)', barangay: 'Tawad' },
    as_of: '2026-11-18',
    timezone: 'Asia/Manila',
    families: 2,
    people: 3,
    withheld_families: 0,
    withheld_people: 0,
    rows: { template_rows: 40, rows_needed: 3, rows_added: 0 },
    rooms: [
      { room_id: 'r1', label: 'Room 1', people: 2 },
      { room_id: 'r2', label: 'Room 2', people: 1 },
    ],
    distribution: {
      infant_0_6m: { male: 0, female: 0 },
      toddler_7m_2y: { male: 0, female: 0 },
      preschool_3_5: { male: 0, female: 0 },
      school_6_12: { male: 0, female: 0 },
      teen_13_17: { male: 0, female: 0 },
      adult_18_59: { male: 0, female: 0 },
      senior_60_plus: { male: 0, female: 0 },
      not_classified: { unknown_birthdate: 3, unknown_sex: 0 },
    },
    template_differences: [],
    data_gaps: {},
    export: { allowed: true, needs_partial_confirmation: false, reasons: [] },
  };
  const F1 = '11111111-1111-4111-8111-111111111111',
    F2 = '22222222-2222-4222-8222-222222222222';
  const bundle = (
    family: string,
    name: string,
    barangay: string,
    members: [string, string, boolean][],
    stays: [string, string, string | null][],
  ) => ({
    aggregate: {
      id: 'agg-' + family.slice(0, 4),
      version: 1,
      created_at: '',
      updated_at: '',
      family_id: family,
      household_id: 'h',
      owner_account_id: 'a',
      owner_user_id: 'u',
      barangay_id: barangay,
      office_id: 'o',
      state: {
        stays: stays.map(([member_id, state, centre]) => ({
          member_id,
          family_id: family,
          state,
          placement: centre ? { centre_id: centre, room_id: member_id === 'm3' ? 'r2' : 'r1' } : null,
        })),
        transfers: [],
      },
    },
    display: { family_name: name, members: members.map(([member_id, n, is_head]) => ({ member_id, name: n, is_head })) },
    office: { id: 'o', name: 'Office' },
    server_time: '',
    freshness: 'server_rechecked',
    dependencies: { admission: 'unavailable', relief: 'unavailable' },
    private_needs: null,
    identity_current: true,
  });
  const families = [
    bundle(
      F1,
      'Sample family Uno',
      'b-tawad',
      [
        ['m2', 'Sample child Uno', false],
        ['m1', 'Sample head Uno', true],
      ],
      [
        ['m1', 'present', 'c1'],
        ['m2', 'present', 'c1'],
      ],
    ),
    bundle(
      F2,
      'Sample family Dos',
      'b-bacolod',
      [
        ['m3', 'Sample head Dos', true],
        ['m4', 'Sample away Dos', false],
      ],
      [
        ['m3', 'present', 'c1'],
        ['m4', 'departed', null],
      ],
    ),
    bundle(
      '33333333-3333-4333-8333-333333333333',
      'Sample family elsewhere',
      'b-tawad',
      [['m5', 'Sample head Tres', true]],
      [['m5', 'present', 'c9']],
    ),
  ];
  function setup(actions: string[], empty = false) {
    const centres = vi.fn().mockResolvedValue({
      items: empty
        ? []
        : [
            {
              centre_id: 'c1',
              name: 'Sample center A (test only)',
              barangay: 'Tawad',
              present_people: 3,
              present_families: 2,
              can_export: actions.includes('Export reports'),
              reasons: [],
            },
          ],
    });
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: families.slice(0, 2), next_cursor: 'next' })
      .mockResolvedValueOnce({ items: families.slice(2), next_cursor: null });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: EvacueeProfilingApi, useValue: { centres, summary: vi.fn().mockResolvedValue(summary) } },
        { provide: EvacuationApi, useValue: { list } },
        {
          provide: CentreProfilesApi,
          useValue: {
            barangays: vi.fn().mockResolvedValue({
              items: [
                { id: 'b-tawad', name: 'Tawad' },
                { id: 'b-bacolod', name: 'Bacolod' },
              ],
            }),
          },
        },
        { provide: AccessService, useValue: { current: signal(person(actions)), tabs: signal([]), barangaysFor: () => null } },
      ],
    });
    const f = TestBed.createComponent(FamilyProfiling);
    f.detectChanges();
    return { f, list };
  }
  async function pickCentre(f: ReturnType<typeof setup>['f']) {
    await until(
      () => !!f.nativeElement.querySelector('input[type=radio]'),
      () => f.detectChanges(),
    );
    (f.nativeElement.querySelector('input[type=radio]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await until(
      () => !!f.componentInstance.summary(),
      () => f.detectChanges(),
    );
  }

  it('lists the families present here, head first, with barangay, room and family record reference, and is confidential', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const { f, list } = setup(['View', 'View evacuee needs', 'Export reports']);
    await pickCentre(f);
    button(f.nativeElement, 'Print roster')!.click();
    await until(
      () => print.mock.calls.length === 1,
      () => f.detectChanges(),
    );
    expect(list).toHaveBeenCalledTimes(2);
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Evacuee roster');
    expect(Array.from(sheet()!.querySelectorAll('.ps-line')).map((p) => p.textContent)).toEqual([
      'Sample center A (test only) · Tawad',
      '2 families, 3 people recorded present',
    ]);
    expect(cells()).toEqual([
      ['Sample family Uno', 'Sample head Uno (head)\nSample child Uno', '2', 'Tawad', 'Room 1', 'MLG-EVAC-FAMILY1:' + F1],
      ['Sample family Dos', 'Sample head Dos (head)', '1', 'Bacolod', 'Room 2', 'MLG-EVAC-FAMILY1:' + F2],
    ]);
    expect(sheet()!.querySelector('tfoot td')!.textContent).toMatch(/^Printed .+ by MSWDO staff — confidential$/);
  });

  it('Connected modules (23 Dec 2026): with no one checked in, no greyed buttons, and the next step is Check in a family', async () => {
    const { f } = setup(['View', 'View evacuee needs', 'Export reports', 'Register evacuees', 'Manage evacuation'], true);
    await until(
      () => (f.nativeElement.textContent ?? '').includes('No one is checked in'),
      () => f.detectChanges(),
    );
    expect(button(f.nativeElement, 'Print roster')).toBeUndefined();
    expect(button(f.nativeElement, 'Download Excel')).toBeUndefined();
    expect(f.nativeElement.textContent).toContain('Nothing to fill in yet');
    expect(f.nativeElement.querySelector('a[href="/sakuna/evacuee-monitoring/checkin"]')!.textContent.trim()).toBe('Check in a family');
  });

  it('26 Dec 2026: the tick "Check in" alone gives no button, since the check-in page would say no', async () => {
    const { f } = setup(['View', 'View evacuee needs', 'Export reports', 'Check in'], true);
    await until(
      () => (f.nativeElement.textContent ?? '').includes('Nothing to fill in yet'),
      () => f.detectChanges(),
    );
    expect(f.nativeElement.textContent).not.toContain('Check in a family');
  });

  it('is not offered to someone who may not take the roster out (no Export reports)', async () => {
    const { f, list } = setup(['View', 'View evacuee needs']);
    await pickCentre(f);
    expect(button(f.nativeElement, 'Print roster')).toBeUndefined();
    expect(f.nativeElement.textContent).toContain(
      'You can see this list, but not download or print it, because it has personal details. Who can download it for you: the MDRRMO.',
    );
    expect(list).not.toHaveBeenCalled();
  });
});

describe('FE-27 printing a Sakuna list in the sample-data build', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('prints the sample rows shown and says they are sample data', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('sa');
    await harness.navigateByUrl('/sakuna/hotlines');
    harness.detectChanges();
    const main = document.body.querySelector('main')!;
    await until(
      () => !!button(main, 'Print'),
      () => harness.detectChanges(),
    );
    button(main, 'Print')!.click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(sheet()!.querySelector('.ps-sample')!.textContent).toBe('Sample data, not live LGU records');
    expect(cells().length).toBeGreaterThan(0);
  });
});
