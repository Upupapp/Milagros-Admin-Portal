import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { PreparednessApi, PreparednessBundle } from '../../core/preparedness-api';
import { RiskProfileApi, RiskProfiles, RiskRow, readinessWord, small } from '../../core/risk-profile-api';
import { RiskProfilesBoard } from './risk-profiles-board';
import { RiskProfilePage } from './risk-profile-page';

const person = (tabs: Person['tabs']): Person => ({
  id: 'synthetic',
  name: 'Synthetic staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs,
});
const prep = { subs: ['barangay-preparedness'], items: { 'Barangay preparedness': ['View'] } };
const access = (p: Person) => ({ current: signal(p), scopeFilter: signal('ALL'), signedIn: () => p, viewingAs: () => false, mode: 'api' });
const D = ['assistance', 'response', 'centres', 'relief', 'communication'] as const;

function row(name: string, over: Partial<RiskRow> & { st?: RiskRow['checks'][number]['status'][] } = {}): RiskRow {
  const st = over.st ?? ['complete', 'complete', 'complete', 'open', 'unknown'];
  const n = (s: string) => st.filter((x) => x === s).length;
  const group = over.group ?? 'validated';
  return {
    barangay_id: 'id-' + name,
    barangay: name,
    group,
    risk: 'high',
    freshness: 'current',
    validation: 'validated',
    hazard: 'Synthetic flood',
    assessed_on: '2026-10-01',
    expires_on: '2027-06-30',
    exposed_households: 40,
    capacity: 30,
    capacity_source: 'Synthetic list',
    assets: 'Synthetic boat',
    gaps: 'Synthetic gap',
    checks: D.map((d, i) => ({ domain: d, owner: 'Synthetic owner', status: st[i] })),
    readiness: { counted: group === 'validated', complete: n('complete'), open: n('open'), unknown: n('unknown') },
    people: {
      people: 1000,
      households: 230,
      families: 250,
      children: 360,
      seniors: 90,
      pwd: 3,
      solo_parent: 20,
      four_ps: 120,
      farmer: 150,
      fisherfolk: 40,
      households_with: { senior: 70, pwd: 3, four_ps: 30, solo_parent: 18 },
    },
    incidents_12mo: 4,
    ...over,
  };
}
const page = (items: RiskRow[], over: Partial<RiskProfiles> = {}): RiskProfiles => ({
  as_of: '2026-12-11',
  access: { people: true, incidents: true },
  items,
  trend: null,
  ...over,
});

describe('Barangay risk profiles (A1)', () => {
  it('counts readiness only for validated current reviews and sorts high risk with the lowest readiness first', async () => {
    const rows = [
      row('Synthetic Ready', { st: ['complete', 'complete', 'complete', 'complete', 'complete'] }),
      row('Synthetic Pending', { group: 'pending', validation: 'pending' }),
      row('Synthetic Low', { risk: 'low', exposed_households: null, people: null, incidents_12mo: null }),
      row('Synthetic Weak', { st: ['open', 'unknown', 'unknown', 'unknown', 'complete'] }),
    ];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: access(person({ sakuna: prep })) },
        { provide: RiskProfileApi, useValue: { list: async () => page(rows) } },
      ],
    });
    const f = TestBed.createComponent(RiskProfilesBoard);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('tbody tr').length === 4,
      () => f.detectChanges(),
    );
    const names = Array.from(el.querySelectorAll('tbody .t')).map((a) => a.textContent?.trim());
    expect(names).toEqual(['Synthetic Pending', 'Synthetic Weak', 'Synthetic Ready', 'Synthetic Low']);
    const cells = (name: string) => Array.from(el.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes(name))!.textContent!;
    expect(cells('Synthetic Ready')).toContain('5/5');
    expect(cells('Synthetic Pending')).toContain('Not official');
    expect(cells('Synthetic Pending')).not.toContain('/5');
    expect(cells('Synthetic Low')).toContain('Not in your access');
    expect(cells('Synthetic Low')).toContain('Not recorded');
    expect(cells('Synthetic Weak')).toContain('90 · <5');
    expect(el.querySelector('tbody a.rowpick')?.getAttribute('href')).toBe('/sakuna/barangay-preparedness/risk/id-Synthetic%20Pending');
    const kpis = el.querySelector('.cards')!.textContent!;
    expect(kpis).toContain('High risk · validated');
    expect(kpis).toContain('In 3 of 4 assessments');
    // Each card shows its breakdown beside the figure (no dead space): risk mix, check states, most exposed, states.
    expect(el.querySelectorAll('.cards .kb').length).toBe(4);
    expect(el.querySelector('.cards .kb')?.getAttribute('aria-label')).toBe('High 3, Moderate 0, Low 1, Not assessed 0');
    // Readiness by check counts the three validated rows only.
    expect(el.querySelector('.bars')?.textContent).toContain('2 of 3 complete');
    // Live run H1.6 (25 Dec 2026): the checks and the readiness are two cards that share a row, not one long card.
    const side = Array.from(el.querySelectorAll('.rgrid > .rside > section.bcard'));
    expect(side.map((c) => c.querySelector('h2')?.textContent?.trim())).toEqual(['Planning checks by area', 'Barangays by readiness']);
    expect(side[1].textContent).toContain('Reviews ending in 30 days');
    // Four barangays make a short table, so the cards go under it, never beside a tall blank.
    expect(el.querySelector('.rgrid')?.classList.contains('few')).toBe(true);
    // No Edit: the review list offers Open, never Renew.
    expect(el.textContent).not.toContain('Renew');
    // Owner (12 Dec 2026): the search box keeps the barangays whose name holds the words.
    const box = el.querySelector<HTMLInputElement>('input[type=search]')!;
    box.value = 'WEAK';
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(Array.from(el.querySelectorAll('tbody .t')).map((a) => a.textContent?.trim())).toEqual(['Synthetic Weak']);
    // Owner (12 Dec 2026, option B): the search sits first in the card's toolbar, then Filters and Sort.
    const tools = el.querySelector('.tcard .ttools')!;
    expect(tools.firstElementChild?.tagName).toBe('APP-TABLE-SEARCH');
    expect(tools.querySelector('app-filter-panel')).not.toBeNull();
    expect(tools.querySelector('.tsort select')).not.toBeNull();
  });

  it('30 Dec 2026: a list that could not be read shows the reason alone: no zeros, and no "No planning check is open."', async () => {
    let down = true;
    const list = async () => {
      if (down) throw new Error('No answer in this test');
      return page([row('Synthetic Ready')]);
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: access(person({ sakuna: prep })) },
        { provide: RiskProfileApi, useValue: { list } },
      ],
    });
    const f = TestBed.createComponent(RiskProfilesBoard);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const say = () => el.textContent!.replace(/\s+/g, ' ');
    // While it reads, a figure is "…", not 0.
    expect(Array.from(el.querySelectorAll('.cards app-kpi-card')).filter((c) => c.textContent!.includes('…'))).toHaveLength(4);
    await until(
      () => say().includes('Try again'),
      () => f.detectChanges(),
    );
    expect(say()).not.toMatch(/\b0\b/);
    expect(say()).not.toContain('No planning check is open');
    expect(say()).not.toContain('None in the next 30 days');
    expect(el.querySelector('.cards, .season, .rside, .ttools')).toBeNull();
    down = false;
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Try again'))!
      .click();
    await until(
      () => !!el.querySelector('.rside'),
      () => f.detectChanges(),
    );
    expect(say()).toContain('1 of 1 validated');
  });

  it('shows nothing but the access note without Barangay preparedness View', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: access(person({ sakuna: { subs: ['incident-reports'], items: {} } })) },
        { provide: RiskProfileApi, useValue: { list: async () => page([]) } },
      ],
    });
    const f = TestBed.createComponent(RiskProfilesBoard);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Needs Barangay preparedness access');
  });

  it('words readiness and hides small counts', () => {
    expect([5, 4, 3, 2, 0].map(readinessWord)).toEqual(['Ready', 'Partly ready', 'Partly ready', 'Needs support', 'Needs support']);
    expect([0, 1, 4, 5, 1200].map(small)).toEqual(['0', '<5', '<5', '5', '1,200']);
  });
});

/** The barangay's assessment behind the Preparedness profile card: a draft with two fields and one complete check. */
const bundle = (r: RiskRow): PreparednessBundle => ({
  freshness: 'current',
  group: 'pending',
  planning_only: true,
  assessment: {
    id: 'as-' + r.barangay_id,
    barangay_id: r.barangay_id,
    barangay: r.barangay,
    version: 2,
    created_at: '',
    updated_at: '',
    hazard: 'Synthetic flood',
    risk: 'high',
    source: '',
    method: '',
    assessed_on: null,
    expires_on: null,
    exposed_households: null,
    vulnerable_groups: '',
    household_refs: [],
    assets: '',
    assets_source: '',
    capacity: null,
    capacity_source: '',
    gaps: '',
    validation: { state: 'draft', source: '', actor_user_id: null, at: null },
    publication: null,
    actions: D.map((d, i) => ({ id: d, domain: d, owner: '', evidence: '', status: i ? 'unknown' : 'complete', confirmed: null })),
  },
});

describe('Barangay risk profile page (A2)', () => {
  async function open(p: Person, r: RiskRow, over: Partial<RiskProfiles> = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: access(p) },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: r.barangay_id })) } },
        { provide: RiskProfileApi, useValue: { one: async () => page([r], over) } },
        { provide: PreparednessApi, useValue: { get: async () => bundle(r), history: async () => ({ items: [], next_cursor: null }) } },
      ],
    });
    const f = TestBed.createComponent(RiskProfilePage);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('.rgrid') && !!el.querySelector('.ptiles')?.textContent?.includes('recorded'),
      () => f.detectChanges(),
    );
    return el;
  }
  const hrefs = (el: HTMLElement) => Array.from(el.querySelectorAll('a')).map((a) => a.getAttribute('href'));

  it('shows the ring, sectors and history, with links only to pages the person can open', async () => {
    const trend = {
      bucket: 'month' as const,
      points: [
        { start: '2026-11-01', count: 2 },
        { start: '2026-12-01', count: 1 },
      ],
    };
    const el = await open(
      person({
        sakuna: { ...prep, subs: ['barangay-preparedness', 'incident-reports'] },
        residents: { subs: ['household-vulnerability'], items: {} },
      }),
      row('Synthetic A'),
      {
        trend,
        detail: {
          disasters: [{ id: 'e1', name: 'Typhoon sample A', started_on: '2026-10-14', families_affected: 3, evacuated: null }],
          incidents: {
            total: 3,
            located: 2,
            pins: [
              { lat: 12.2, lng: 123.4, flood: true },
              { lat: 12.3, lng: 123.5, flood: false },
            ],
          },
          centres: null,
          teams: [],
          contacts: 2,
        },
      },
    );
    expect(el.textContent).toContain('2 of 3 incidents in the last 12 months are on the map');
    expect(el.querySelectorAll('.pinm').length).toBe(2);
    expect(el.textContent).toContain('Typhoon sample A');
    expect(el.querySelector('.dt tbody td.n')?.textContent?.trim()).toBe('<5');
    expect(el.textContent).toContain('2 listed');
    // Owner (13 Dec 2026): the page leads to the barangay's preparedness profile; each step is a tile that opens it there.
    expect(el.querySelector('.ptiles')?.textContent).toContain('2 of 13 recorded');
    expect(el.querySelector('.ptiles')?.textContent).toContain('1 of 5 complete');
    expect(hrefs(el)).toContain('/sakuna/barangay-preparedness/profile/id-Synthetic%20A?step=2');
    // View only: the one button opens the profile, never the edit view.
    expect(el.querySelector('.pphead .btn')?.textContent).toContain('Open preparedness profile');
    expect(hrefs(el).some((h) => h?.includes('/edit/'))).toBe(false);
    expect(el.querySelector('.res')?.textContent).toContain('No access');
    expect(el.querySelector('.dial')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('3 of 5 complete');
    expect(el.textContent).toContain('Partly ready');
    expect(el.textContent).toContain('Not in the registry');
    expect(el.querySelector('.cols')?.getAttribute('aria-label')).toContain('Nov 2026 2');
    // FI-54 (24 Dec 2026): Incident reports opens on this barangay (the register reads `?barangay=`).
    expect(hrefs(el)).toContain('/sakuna/incident-reports?barangay=Synthetic%20A');
    expect(hrefs(el)).toContain('/residents/household-vulnerability');
    expect(hrefs(el)).not.toContain('/sakuna/evacuation-centres');
    expect(hrefs(el)).not.toContain('/sakuna/damage-and-needs');
    expect(hrefs(el)).not.toContain('/sakuna/advisories-and-alerts/compose');
  });

  it('P9 (25 Dec 2026): Print makes a clean sheet of every card, and says which parts the person can’t see', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const el = await open(person({ sakuna: prep }), row('Synthetic A'), {
      trend: { bucket: 'month', points: [{ start: '2026-12-01', count: 2 }] },
      detail: {
        disasters: [{ id: 'e1', name: 'Typhoon sample A', started_on: '2026-10-14', families_affected: 3, evacuated: null }],
        incidents: null,
        centres: [{ id: 'c1', name: 'Sample hall', capacity: 40, services: [], status: 'open' }],
        teams: null,
        contacts: 2,
      },
    });
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Print')!;
    expect(el.textContent).not.toContain('Export PDF');
    button.click();
    expect(print).toHaveBeenCalledOnce();
    const sheet = document.querySelector('body > .print-sheet')!;
    expect(sheet.querySelector('h1')!.textContent).toBe('Barangay Synthetic A: risk profile');
    expect(Array.from(sheet.querySelectorAll('h2')).map((h) => h.textContent)).toEqual([
      'Preparedness readiness',
      'Vulnerable sectors',
      'Recorded risk',
      'Resources',
      'Past disasters',
      'Incidents by month, last 12',
    ]);
    const rows = Array.from(sheet.querySelectorAll('tbody tr')).map((r) => Array.from(r.querySelectorAll('td')).map((d) => d.textContent));
    expect(rows).toContainEqual(['Typhoon sample A', 'Oct 2026', '<5', 'Not recorded']);
    expect(rows).toContainEqual(['Response teams', 'Not in your access.']);
    expect(rows).toContainEqual(['Coordination contacts', '2 listed']);
    expect(rows).toContainEqual(['Dec 2026', '2']);
    sheet.remove();
    document.body.classList.remove('printing');
    print.mockRestore();
  });

  it('says in words that no incident was filed in the last 12 months, instead of twelve empty bars (30 Dec 2026)', async () => {
    const months = (count: number) => ({
      bucket: 'month' as const,
      points: Array.from({ length: 12 }, (_, i) => ({
        start: '2026-' + String(i + 1).padStart(2, '0') + '-01',
        count: i === 5 ? count : 0,
      })),
    });
    const who = person({ sakuna: { ...prep, subs: ['barangay-preparedness', 'incident-reports'] } });
    const none = await open(who, row('Synthetic A', { incidents_12mo: 0 }), { trend: months(0) });
    expect(none.textContent).toContain('None in the last 12 months.');
    expect(none.querySelector('.cols')).toBeNull();
    TestBed.resetTestingModule();
    const one = await open(who, row('Synthetic A', { incidents_12mo: 1 }), { trend: months(1) });
    expect(one.textContent).not.toContain('None in the last 12 months.');
    expect(one.querySelectorAll('.cols .bar').length).toBe(12);
  });

  it('offers to continue a draft to a person who may edit it', async () => {
    const el = await open(person({ sakuna: { ...prep, items: { 'Barangay preparedness': ['View', 'Edit'] } } }), row('Synthetic E'));
    const go = el.querySelector('.pphead .btn')!;
    expect(go.textContent).toContain('Continue the draft');
    expect(go.getAttribute('href')).toBe('/sakuna/barangay-preparedness/edit/id-Synthetic%20E');
  });

  it('keeps each panel without access, says so, and does not count a pending review', async () => {
    const el = await open(
      person({ sakuna: prep }),
      row('Synthetic P', { group: 'pending', validation: 'pending', people: null, incidents_12mo: null }),
    );
    expect(el.textContent).toContain('Not official yet');
    expect(el.querySelector('[aria-labelledby=rd-h]')!.textContent).not.toContain('of 5 complete');
    expect(el.textContent).toContain('You don’t have access to this.');
    expect(el.querySelectorAll('.bempty').length).toBeGreaterThanOrEqual(4);
    expect(hrefs(el)).not.toContain('/sakuna/disasters');
    expect(hrefs(el)).not.toContain('/residents/household-vulnerability');
    expect(hrefs(el)).not.toContain('/sakuna/incident-reports');
  });
});

describe('FI-54 (24 Dec 2026): the banner counts open their group, and the filters stay in the address', () => {
  it('opens on ?group=, follows a count link, and writes a picked filter back to the address', async () => {
    const rows = [
      row('Synthetic Ready'),
      row('Synthetic Pending', { group: 'pending', validation: 'pending' }),
      row('Synthetic Stale', { group: 'stale', validation: 'validated' }),
    ];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'sakuna/barangay-preparedness/risk', component: RiskProfilesBoard }]),
        { provide: AccessService, useValue: access(person({ sakuna: prep })) },
        { provide: RiskProfileApi, useValue: { list: async () => page(rows) } },
      ],
    });
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/sakuna/barangay-preparedness/risk?group=pending', RiskProfilesBoard);
    const el = h.routeNativeElement as HTMLElement;
    const names = () => Array.from(el.querySelectorAll('tbody .t')).map((a) => a.textContent?.trim());
    await until(
      () => names().length === 1,
      () => h.detectChanges(),
    );
    expect(names()).toEqual(['Synthetic Pending']);
    const legend = Array.from(el.querySelectorAll<HTMLAnchorElement>('.slegend a'));
    expect(legend.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/barangay-preparedness/risk?group=pending',
      '/sakuna/barangay-preparedness/risk?group=stale',
      '/sakuna/barangay-preparedness/risk?group=unassessed',
    ]);
    legend[1].click();
    await until(
      () => names().join() === 'Synthetic Stale',
      () => h.detectChanges(),
    );
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/sakuna/barangay-preparedness/risk?group=stale');
    const pick = el.querySelector<HTMLSelectElement>('select[aria-label="Filter by planning checks"]')!;
    pick.value = 'open';
    pick.dispatchEvent(new Event('change'));
    await until(
      () => router.url.includes('checks=open'),
      () => h.detectChanges(),
    );
    expect(router.url).toContain('group=stale');
  });
});

describe('Edge matrix O12 (25 Dec 2026): the board’s sort, search and page are in the address', () => {
  it('opens on them, and a new search starts at its first page', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => row('Synthetic ' + String(i + 1).padStart(2, '0')));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'sakuna/barangay-preparedness/risk', component: RiskProfilesBoard }]),
        { provide: AccessService, useValue: access(person({ sakuna: prep })) },
        { provide: RiskProfileApi, useValue: { list: async () => page(rows) } },
      ],
    });
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/sakuna/barangay-preparedness/risk?sort=name&page=2', RiskProfilesBoard);
    const el = h.routeNativeElement as HTMLElement,
      router = TestBed.inject(Router);
    const names = () => Array.from(el.querySelectorAll('tbody .t')).map((a) => a.textContent?.trim());
    await until(
      () => names().length === 2,
      () => h.detectChanges(),
    );
    expect(names()).toEqual(['Synthetic 11', 'Synthetic 12']);
    expect(router.url).toBe('/sakuna/barangay-preparedness/risk?sort=name&page=2');
    const box = el.querySelector<HTMLInputElement>('app-table-search input')!;
    box.value = '03';
    box.dispatchEvent(new Event('input'));
    await until(
      () => names().join() === 'Synthetic 03' && router.url === '/sakuna/barangay-preparedness/risk?sort=name&q=03',
      () => h.detectChanges(),
    );
  });
});

describe('Edge matrix Q7 (25 Dec 2026): whose planning checks the figure counts', () => {
  it('names the barangay chosen at the top, and never says all barangays for part of them', async () => {
    const who = access(person({ sakuna: prep }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: who },
        { provide: RiskProfileApi, useValue: { list: async () => page([row('Tawad'), row('Bara')]) } },
      ],
    });
    const f = TestBed.createComponent(RiskProfilesBoard);
    const card = () =>
      Array.from((f.nativeElement as HTMLElement).querySelectorAll('app-kpi-card')).find((c) =>
        // 28 Dec 2026: "Open planning checks" was cut off after its second word; two short words fit every card width.
        c.textContent!.includes('Open checks'),
      )?.textContent ?? '';
    const shows = (words: string) =>
      until(
        () => card().includes(words),
        () => f.detectChanges(),
      );
    await shows('Across all barangays');
    who.scopeFilter.set('Tawad');
    await shows('In Barangay Tawad');
    expect(card()).not.toContain('Across all barangays');
    who.scopeFilter.set('ALL');
    who.current.update((p) => ({ ...p, scope: ['Tawad', 'Bara'] }));
    await shows('Across your barangays');
  });
});

describe('Test matrix F3.5 (24 Dec 2026): the planning checks in a sentence', () => {
  it('says all checks are done instead of "0 checks are still open and 0 not reviewed yet", and leaves out a zero part', () => {
    const words = (x: { complete: number; open: number; unknown: number }) =>
      (RiskProfilePage.prototype as unknown as { checksWords(x: unknown): string }).checksWords(x);
    expect(words({ complete: 5, open: 0, unknown: 0 })).toBe('All five checks are done.');
    expect(words({ complete: 3, open: 2, unknown: 0 })).toBe('2 checks are still open.');
    expect(words({ complete: 3, open: 1, unknown: 1 })).toBe('1 check is still open and 1 not reviewed yet.');
    expect(words({ complete: 4, open: 0, unknown: 1 })).toBe('1 not reviewed yet.');
  });
});
