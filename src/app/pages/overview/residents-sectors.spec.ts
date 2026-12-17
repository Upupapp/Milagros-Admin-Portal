import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { SECTOR_FILTER, sectorChips, sectorsOfClasses } from '../../core/sectors';
import { Call, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';

/**
 * Sectors filter (owner, 7 Dec 2026): a second pill beside "All barangays" on Residents › Overview. The server counts
 * every figure for the sector (`sector` on resident-analytics, echoed back) and words the sentences; every link carries
 * it, so a filtered overview never opens an unfiltered list; the choice is kept for the visit. The verification review
 * shows the resident's sectors as chips. All people and figures here are synthetic.
 */
const T0 = '2026-12-07T02:00:00.000Z';
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });

/** A resident-analytics reply; with a sector, smaller figures and the server's sentence for it. */
function analytics(sector: string | null, echo = true) {
  const n = sector ? 12 : 10359;
  return {
    contract: 'resident-analytics-v1',
    generated_at: T0,
    test_data: true,
    test_data_reasons: ['NON_PRODUCTION'],
    range: { from: '2026-11-08', to: '2026-12-07' },
    not_available: [],
    ...(echo ? { sector } : {}),
    registrations: ok({
      registered: n,
      registered_in_range: sector ? 2 : 120,
      by_week: { bucket: 'week', points: [{ start: '2026-11-30', count: sector ? 2 : 31 }] },
      by_barangay: [{ barangay_id: 'a', barangay: 'Tawad', registered: n }],
      note: 'counts_only_no_population',
    }),
    verification: ok({
      waiting: sector ? 3 : 256,
      by_status: { 'Pending Review': sector ? 3 : 256 },
      oldest_waiting_days: 2,
      waiting_by_age: [{ band: 'under_1_day', count: sector ? 3 : 256 }],
      verified_in_range: sector ? 1 : 300,
      rejected_in_range: 0,
      time_to_verify: { basis: 'submitted_to_approved', n: 1, median_days: 1, p90_days: 1 },
    }),
    funnel: ok({
      basis: 'x',
      signed_up: 5,
      submitted_verification: 4,
      verified: 3,
      id_issued: 2,
      id_claimed: null,
      id_issued_reason: null,
      id_claimed_reason: null,
      id_claimed_recorded_since: null,
    }),
    digital_id: ok({
      issued: 2,
      by_status: {},
      claimed: null,
      not_claimed: 0,
      not_recorded: 2,
      recorded_since: null,
      claimed_basis: 'x',
      verified_without_id: 0,
    }),
    channels: ok({
      resident_accounts: { app: n, basis: 'x' },
      staff_entered_people: { walk_in: 0, outreach: 0, not_recorded: 0, basis: 'x', reason: null },
      recorded_since: null,
      groups: [
        {
          key: 'resident_accounts',
          label: 'Resident accounts · created in the app',
          rows: [{ channel: 'app', count: n }],
          recorded_since: null,
        },
      ],
      not_summable: true,
    }),
    households: ok({ households: sector ? 11 : 2915, with_another_member_on_the_app: 4, note: 'x' }),
    demographics: ok({
      basis: 'x',
      age_by_sex: { hidden_table: true, sentence: 'Too few residents in this selection to show safely', total: n },
    }),
    summary: sector
      ? ['12 solo parents are registered.', '3 solo parents are waiting for verification now; the oldest has waited 2 days.']
      : ['10,359 residents are registered.'],
  };
}

/** The text of an element with a space between its parts. */
function words(el: Node) {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

const queueRow = (id: string, sectors: string[] | undefined) => ({
  id,
  attempt: 1,
  status: 'Pending Review',
  id_type: 'PhilSys',
  id_scan_file_id: null,
  selfie_file_id: null,
  submitted_at: '2026-12-05T02:00:00.000Z',
  decided_at: null,
  decided_by: null,
  checks: null,
  rejection: null,
  resident_id: 'acc-' + id,
  resident_no: 'MM-RES-2026-00' + id,
  name: 'Sample Resident ' + id,
  barangay: 'Tawad',
  account_status: 'Unverified',
  blocked: false,
  waiting_days: 2,
  can_review: true,
  ...(sectors ? { sectors } : {}),
});
/** Households, each with the sectors of its members (the fake server's own; the reply carries no such field). */
const HOUSEHOLDS = ['Sample A', 'Sample B', 'Sample C'].map((family_name, i) => ({
  id: 'h' + i,
  barangay: 'Tawad',
  family_name,
  head_name: 'Sample Head ' + i,
  resident_no: 'MM-RES-2026-002' + i,
  members: 3,
  updated_at: T0,
  sectors: i === 1 ? [] : ['solo_parent'],
}));
const QUEUE = [queueRow('01', ['solo_parent']), queueRow('02', []), queueRow('03', ['pwd', 'solo_parent'])];

describe('Residents › Overview: the sectors filter (API build)', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  async function start(opts: { echo?: boolean } = {}) {
    sessionStorage.clear();
    api = fakeBackend();
    api.on((c) => {
      const q = new URLSearchParams(c.search);
      if (c.path === '/staff/resident-analytics') return { status: 200, body: analytics(q.get('sector'), opts.echo ?? true) };
      // The server filters by sector, and `total` counts after the filter.
      if (c.path === '/staff/verification-queue') {
        const items = QUEUE.filter((r) => !q.get('sector') || r.sectors!.includes(q.get('sector')!));
        return { status: 200, body: { items, total: items.length, next_cursor: null } };
      }
      if (c.path === '/staff/households') {
        const items = HOUSEHOLDS.filter((h) => !q.get('sector') || h.sectors.includes(q.get('sector')!));
        return { status: 200, body: { items, total: items.length, next_cursor: null } };
      }
      if (c.path.startsWith('/staff/overview-exports/')) return { status: 200, body: {} };
      if (c.path === '/staff/registry/exports/households') return { status: 200, body: 'Household\r\n' };
      if (c.path === '/staff/registry/people')
        return { status: 200, body: { items: [], total: 0, counts: { residents: 0, members: 0 }, as_of: T0 } };
      return undefined;
    });
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    return { harness, router: TestBed.inject(Router), body: document.body };
  }
  const lastCall = (path: string): Call | undefined => api.calls.filter((c) => c.path === path).at(-1);
  const sectorSelect = () => document.body.querySelector<HTMLSelectElement>('form[role="search"] select[aria-label="Sector"]')!;
  async function open(harness: RouterTestingHarness, url: string) {
    const before = api.calls.length;
    await harness.navigateByUrl(url);
    await until(
      () =>
        api.calls.slice(before).some((c) => c.path === '/staff/resident-analytics') &&
        !!document.body.querySelector('app-section-cards a') &&
        !!document.body.querySelector('.banner p') &&
        !document.body.querySelector('[aria-busy="true"]'),
      () => harness.detectChanges(),
    );
  }
  async function choose(harness: RouterTestingHarness, value: string) {
    const s = sectorSelect();
    s.value = value;
    s.dispatchEvent(new Event('change'));
    await until(
      () =>
        (lastCall('/staff/resident-analytics')?.search ?? '').includes('sector=' + value) === !!value &&
        !!document.body.querySelector('app-section-cards a'),
      () => harness.detectChanges(),
    );
    await until(
      () => !document.body.querySelector('[aria-busy="true"]'),
      () => harness.detectChanges(),
    );
  }
  const cards = () =>
    Array.from(document.body.querySelectorAll<HTMLAnchorElement>('app-section-cards a')).map((a) => ({
      title: a.querySelector('.t')!.textContent!.trim(),
      href: a.getAttribute('href'),
      open: words(a),
    }));

  it('sits beside "All barangays" in the same pill, with the owner’s labels in order', async () => {
    const { harness } = await start();
    await open(harness, '/residents/overview');
    const barangay = document.body.querySelector<HTMLSelectElement>('form[role="search"] select[aria-label="Barangay"]')!;
    const sector = sectorSelect();
    expect(sector).not.toBeNull();
    // The fake server hides the age table and sends only its total: the six cards stay, without numbers.
    const ages = Array.from(document.body.querySelectorAll('app-age-cards li'));
    expect(ages).toHaveLength(6);
    expect(ages.every((li) => words(li).includes('Hidden'))).toBe(true);
    // One row: the same form, the same pill class, the sector right after the barangay.
    expect(sector.closest('form')).toBe(barangay.closest('form'));
    expect(sector.closest('label')!.className).toBe(barangay.closest('label')!.className);
    expect(barangay.closest('label')!.nextElementSibling).toBe(sector.closest('label'));
    expect(Array.from(sector.options).map((o) => o.textContent!.trim())).toEqual([
      'All residents',
      'Senior citizens',
      'Persons with disability',
      'Solo parents',
      '4Ps beneficiaries',
      'Farmers',
      'Fisherfolk',
      'Registered voters',
    ]);
    expect(Array.from(sector.options).map((o) => o.value)).toEqual([
      '',
      'senior',
      'pwd',
      'solo_parent',
      'four_ps',
      'farmer',
      'fisherfolk',
      'voter',
    ]);
    expect(sector.value).toBe('');
    // No sector: nothing extra is asked, and the cards keep their own lists.
    expect(lastCall('/staff/resident-analytics')!.search).not.toContain('sector=');
    expect(cards().map((c) => c.href)).toEqual(['/residents/resident-registry', '/residents/verification-queue', '/residents/households']);
  });

  it('passes the sector to the server, shows its figures, and every link carries it', async () => {
    const { harness, router } = await start();
    await open(harness, '/residents/overview');
    await choose(harness, 'solo_parent');
    expect(router.url).toContain('sector=solo_parent');
    expect(lastCall('/staff/resident-analytics')!.search).toContain('sector=solo_parent');
    expect(sectorSelect().value).toBe('solo_parent');
    expect(document.body.textContent).not.toContain('did not apply');
    const c = cards();
    expect(c.map((x) => x.title)).toEqual(['Resident registry', 'Verification', 'Households']);
    expect(c[0].href).toBe('/residents/resident-registry?sector=solo_parent');
    expect(c[0].open).toContain('12 registered');
    expect(c[0].open).toContain('Solo parents in your access');
    expect(c[1].href).toBe('/residents/verification-queue?sector=solo_parent');
    expect(c[2].href).toBe('/residents/households?sector=solo_parent');
    expect(c[2].open).toContain('11 households');
    expect(c[2].open).toContain('Open households');
    const queue = document.body.querySelector<HTMLAnchorElement>('app-overview-block a.open[href*="verification-queue"]')!;
    expect(queue.getAttribute('href')).toBe('/residents/verification-queue?sector=solo_parent');
    // The oldest waiting list is the queue's, asked for the sector.
    expect(lastCall('/staff/verification-queue')!.search).toContain('sector=solo_parent');
    const oldest = Array.from(document.body.querySelectorAll('ul.wl a.ref')).map((a) => a.textContent!.trim());
    expect(oldest).toEqual(['MM-RES-2026-0001', 'MM-RES-2026-0003']);
    // The export panel names the sector with the other filters.
    document.body.querySelector<HTMLButtonElement>('.banner button.btn.gold')!.click();
    harness.detectChanges();
    expect(document.body.querySelector('#ov-export')!.textContent).toContain('Solo parents');
    // …and sends it with the export.
    document.body.querySelector<HTMLInputElement>('#ov-export input[type=radio]')!.click();
    harness.detectChanges();
    document.body.querySelector<HTMLButtonElement>('#ov-export button.btn.primary')!.click();
    await until(
      () => !!lastCall('/staff/overview-exports/residents'),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/overview-exports/residents')!.search).toContain('sector=solo_parent');
  });

  it('a link from the filtered overview lands filtered: the registry, the queue and households', async () => {
    const { harness, router } = await start();
    await harness.navigateByUrl('/residents/resident-registry?sector=solo_parent');
    await until(
      () => !!lastCall('/staff/registry/people'),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/registry/people')!.search).toContain('sector=solo_parent');
    const reg = Array.from(document.body.querySelectorAll<HTMLSelectElement>('select')).find(
      (s) => s.options[0]?.textContent === 'All sectors',
    )!;
    expect(reg.value).toBe('solo_parent');

    await harness.navigateByUrl('/residents/verification-queue?sector=solo_parent');
    await until(
      () => document.body.querySelectorAll('li.vcard').length > 0,
      () => harness.detectChanges(),
    );
    expect(Array.from(document.body.querySelectorAll('li.vcard h3')).map((h) => h.textContent!.trim())).toEqual([
      'Sample Resident 01',
      'Sample Resident 03',
    ]);
    expect(document.body.querySelector('.count')!.textContent!.replace(/\s+/g, ' ')).toContain('2 shown of 2 · oldest first');
    const vq = lastCall('/staff/verification-queue')!.search;
    expect(vq).toContain('sector=solo_parent');
    expect(vq).toContain('limit=20');
    const chip = document.body.querySelector<HTMLButtonElement>('app-sector-clear button')!;
    expect(chip.textContent!.trim()).toBe('Solo parents');
    expect(chip.getAttribute('aria-label')).toBe('Solo parents only. Show every sector');
    chip.click();
    await until(
      () => document.body.querySelectorAll('li.vcard').length === 3 && !router.url.includes('sector='),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/verification-queue')!.search).not.toContain('sector=');
    expect(document.body.querySelector('app-sector-clear')).toBeNull();

    await harness.navigateByUrl('/residents/households?sector=solo_parent');
    await until(
      () => document.body.querySelectorAll('button.pick').length > 0,
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/households')!.search).toContain('sector=solo_parent');
    expect(Array.from(document.body.querySelectorAll('button.pick .name')).map((n) => n.textContent!.trim())).toEqual([
      'Sample A household',
      'Sample C household',
    ]);
    // Export carries the sector too, so the file matches the filtered list.
    Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .find((x) => x.textContent!.includes('Export CSV'))!
      .click();
    await until(
      () => !!lastCall('/staff/registry/exports/households'),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/registry/exports/households')!.search).toContain('sector=solo_parent');
    document.body.querySelector<HTMLButtonElement>('app-sector-clear button')!.click();
    await until(
      () => document.body.querySelectorAll('button.pick').length === 3 && !router.url.includes('sector='),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/households')!.search).not.toContain('sector=');
  });

  it('drops an unknown sector in a list link before asking the server (it would refuse it)', async () => {
    const { harness } = await start();
    await harness.navigateByUrl('/residents/verification-queue?sector=astronaut');
    await until(
      () => !!lastCall('/staff/verification-queue'),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/verification-queue')!.search).not.toContain('sector=');
    await harness.navigateByUrl('/residents/households?sector=astronaut');
    await until(
      () => !!lastCall('/staff/households'),
      () => harness.detectChanges(),
    );
    expect(lastCall('/staff/households')!.search).not.toContain('sector=');
    expect(document.body.querySelector('app-sector-clear')).toBeNull();
  });

  it('remembers the choice for the visit, as the header keeps the barangay', async () => {
    const { harness, router } = await start();
    await open(harness, '/residents/overview');
    await choose(harness, 'pwd');
    await harness.navigateByUrl('/residents/resident-registry');
    await open(harness, '/residents/overview');
    expect(router.url).toBe('/residents/overview');
    expect(sectorSelect().value).toBe('pwd');
    expect(lastCall('/staff/resident-analytics')!.search).toContain('sector=pwd');
    expect(cards()[0].href).toBe('/residents/resident-registry?sector=pwd');
    // "All residents" is remembered too.
    await choose(harness, '');
    expect(lastCall('/staff/resident-analytics')!.search).not.toContain('sector=');
    await harness.navigateByUrl('/residents/resident-registry');
    await open(harness, '/residents/overview');
    expect(sectorSelect().value).toBe('');
    expect(lastCall('/staff/resident-analytics')!.search).not.toContain('sector=');
  });

  it('a reply that does not echo the sector is said, never passed off as that sector’s', async () => {
    const { harness } = await start({ echo: false });
    await open(harness, '/residents/overview?sector=farmer');
    expect(lastCall('/staff/resident-analytics')!.search).toContain('sector=farmer');
    expect(document.body.textContent).toContain('These figures are for all residents: the server did not apply the Farmers filter.');
  });

  it('drops a sector the portal does not know', async () => {
    const { harness } = await start();
    await open(harness, '/residents/overview?sector=astronaut');
    expect(sectorSelect().value).toBe('');
    expect(lastCall('/staff/resident-analytics')!.search).not.toContain('sector=');
  });
});

describe('Verification review: the resident’s sectors as chips (API build)', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });
  const detail = (sectors: string[] | undefined, classes: string[] = [], age = 34) => ({
    submission: queueRow('09', sectors),
    resident: {
      id: 'acc-09',
      residentNo: 'MM-RES-2026-0009',
      name: 'Sample Resident 09',
      barangay: 'Tawad',
      purok: 'Purok 1',
      address: 'Purok 1, Barangay Tawad',
      birthdate: '1992-01-01',
      age,
      sex: 'Female',
      civilStatus: 'Single',
      mobile: null,
      email: null,
      occupation: null,
      education: null,
      classes,
      joined: T0,
      completeness: 50,
      status: 'Unverified',
      queue: 'Pending Review',
      blocked: false,
      source: 'app',
      version: 1,
    },
    history: [],
    checks: [],
    rejections: [],
  });
  async function review(body: unknown) {
    sessionStorage.clear();
    api = fakeBackend();
    api.on((c) => (c.path === '/staff/verification/v-09' ? { status: 200, body } : undefined));
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/residents/verification/v-09');
    await until(
      () => !!document.body.querySelector('app-sector-chips'),
      () => harness.detectChanges(),
    );
    const dd = document.body.querySelector('app-sector-chips')!;
    return {
      chips: Array.from(dd.querySelectorAll('.pill')).map((p) => p.textContent!.trim()),
      text: dd.textContent!.trim(),
      label: dd.closest('div')!.querySelector('dt')!.textContent,
    };
  }

  it('shows the server’s sectors in the dropdown’s order, under "Sectors"', async () => {
    const r = await review(detail(['solo_parent', 'pwd', 'voter']));
    expect(r.label).toBe('Sectors');
    expect(r.chips).toEqual(['Person with disability', 'Solo parent', 'Registered voter']);
    expect(document.body.textContent).toContain('Check the sectors against the ID and papers.');
  });

  it('says "No sector recorded" when there is none', async () => {
    const r = await review(detail([], ['Solo Parent']));
    expect(r.chips).toEqual([]);
    expect(r.text).toBe('No sector recorded');
  });

  it('an older reply without `sectors` reads them from the record by the registry’s rule (senior by age too)', async () => {
    const r = await review(detail(undefined, ['Person with Disability (PWD)', 'Farmer'], 64));
    expect(r.chips).toEqual(['Senior citizen', 'Person with disability', 'Farmer']);
  });
});

describe('core/sectors', () => {
  it('uses the shared keys, and words a resident’s sectors as chips in the dropdown’s order', () => {
    expect(SECTOR_FILTER.map((s) => s.value).sort()).toEqual(['farmer', 'fisherfolk', 'four_ps', 'pwd', 'senior', 'solo_parent', 'voter']);
    expect(sectorChips(['voter', 'four_ps', 'unknown', 'senior'])).toEqual(['Senior citizen', '4Ps beneficiary', 'Registered voter']);
    expect(sectorChips(undefined)).toEqual([]);
  });
  it('reads the record’s class words, with senior also from age 60', () => {
    expect(sectorsOfClasses(['Solo Parent', '4Ps Beneficiary', 'Fisherfolk', 'Registered Voter'], 40)).toEqual([
      'solo_parent',
      'voter',
      'four_ps',
      'fisherfolk',
    ]);
    expect(sectorsOfClasses([], 60)).toEqual(['senior']);
    expect(sectorsOfClasses(['Senior Citizen'], 59)).toEqual(['senior']);
    expect(sectorsOfClasses(null, null)).toEqual([]);
  });
});
