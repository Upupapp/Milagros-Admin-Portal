import { TestBed } from '@angular/core/testing';
import { Type, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { Affected, DisasterSitrepSnapshot, DisastersApi } from '../../core/disasters-api';
import { DisasterAffectedPage } from './disaster-affected';
import { DisasterSitrepPage } from './disaster-sitrep';
import { until } from '../../../testing/until';

// Sakuna step 5b (Kim, 19 Nov 2026): who a disaster affected, by sector, and one of its own SitReps. Sample data only.
const person: Person = {
  id: 'p',
  name: 'Sample staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: { subs: ['damage-and-needs', 'reports-and-executive'], items: { 'Damage & needs': ['View'], 'Reports & executive': ['View'] } },
  },
};
const affected = (names = true): Affected => ({
  coverage: { assessments_validated: 2, families_named: 3, people_named: 11, families_reported: 7, people_reported: 30 },
  by_barangay: [
    { barangay: 'Bangad', families: 3, people: 11, seniors: '<5', pwd: 0, solo_parents: 0, four_ps: 6, farmers: '<5', fisherfolk: 0 },
  ],
  totals: { families: 3, people: 11, seniors: '<5', pwd: 0, solo_parents: 0, four_ps: 6, farmers: '<5', fisherfolk: 0 },
  farmers_fisherfolk: names
    ? [{ name: 'Sample Farmer', barangay: 'Bangad', farmer: true, fisherfolk: false, rsbsa_no: 'SAMPLE-1', fishr_no: null }]
    : null,
});
const sitrep: DisasterSitrepSnapshot = {
  id: 's1',
  event_id: 'd1',
  number: 4,
  by_name: 'MDRRMO Head',
  from_at: '2026-09-24T02:00:00Z',
  cutoff_at: '2026-09-24T03:00:00Z',
  content: {
    disaster: { name: 'Sample typhoon', hazard: 'typhoon', level: 'signal_3', state: 'active', started_on: '2026-09-24', ended_on: null },
    every_hours: 1,
    incidents: { total: 3, open: 2 },
    damage: null,
    affected: null,
    teams: { centres: 7, with_team: 2, without_leader: 5, officers: 5 },
    relief: null,
  },
};

async function open<T>(url: string, page: Type<T>, data: { affected?: Affected; sitrep?: DisasterSitrepSnapshot; fail?: ApiError }) {
  const api = {
    affected: data.fail ? vi.fn().mockRejectedValue(data.fail) : vi.fn().mockResolvedValue(data.affected ?? affected()),
    sitrep: data.fail ? vi.fn().mockRejectedValue(data.fail) : vi.fn().mockResolvedValue(data.sitrep ?? sitrep),
    exportAffected: vi.fn().mockResolvedValue({
      blob: new Blob(['x']),
      headers: new Headers({ 'content-disposition': 'attachment; filename="affected-by-sector-sample.csv"' }),
    }),
    exportSitrep: vi.fn().mockImplementation((_id: string, format: string) =>
      Promise.resolve({
        blob: new Blob(['x']),
        headers: new Headers({ 'content-disposition': `attachment; filename="SitRep-4-sample-typhoon-2026-09-24.${format}"` }),
      }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'sakuna/disasters/:id/affected', component: DisasterAffectedPage },
        { path: 'sakuna/disasters/:id/sitreps/:sitrep', component: DisasterSitrepPage },
      ]),
      {
        provide: AccessService,
        useValue: {
          current: signal(person),
          signedIn: signal({ id: 'p' }),
          viewingAs: signal(null),
          scopeFilter: signal(null),
          mode: 'api',
        },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: DisastersApi, useValue: api },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, page);
  await new Promise((r) => setTimeout(r));
  const el = () => {
    harness.fixture.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  };
  return { api, el, text: () => el().textContent?.replace(/\s+/g, ' ') ?? '' };
}

describe('Sakuna step 5b: affected people and the disaster SitRep', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the sector table with "<5" for small counts, the coverage, and the named farmers', async () => {
    const s = await open('/sakuna/disasters/d1/affected', DisasterAffectedPage, {});
    expect(s.text()).toContain('Counts cover the 3 families named in 2 validated damage assessments, of 7 families reported.');
    const head = Array.from(s.el().querySelectorAll('thead th'))
      .slice(0, 9)
      .map((t) => t.textContent!.trim());
    expect(head).toEqual(['Barangay', 'Families', 'People', 'Senior citizens', 'PWD', 'Solo parents', '4Ps', 'Farmers', 'Fisherfolk']);
    expect(s.el().querySelector('tbody tr')!.textContent).toContain('<5');
    expect(s.text()).toContain('Sample Farmer');
    expect(s.text()).toContain('SAMPLE-1');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Array.from(s.el().querySelectorAll('button'))
      .find((b) => b.textContent?.includes('Export sector report'))!
      .click();
    await new Promise((r) => setTimeout(r));
    expect(s.api.exportAffected).toHaveBeenCalledWith('d1', 'sectors');
    expect(s.text()).toContain('Downloaded affected-by-sector-sample.csv.');
  });

  it('FI-19 (24 Dec 2026): each barangay row opens its damage report for this disaster', async () => {
    const s = await open('/sakuna/disasters/d1/affected', DisasterAffectedPage, {});
    const a = s.el().querySelector<HTMLAnchorElement>('tbody tr td a')!;
    expect(a.textContent).toBe('Bangad');
    expect(a.getAttribute('href')).toBe('/sakuna/damage-and-needs?event=d1&barangay=Bangad');
  });

  it('keeps names away from staff who may not see them', async () => {
    const s = await open('/sakuna/disasters/d1/affected', DisasterAffectedPage, { affected: affected(false) });
    expect(s.text()).not.toContain('Sample Farmer');
    expect(s.text()).toContain('Names are shown to municipal staff who consolidate damage assessments or manage disasters.');
    expect(Array.from(s.el().querySelectorAll('button')).some((b) => b.textContent?.includes('Export names'))).toBe(false);
  });

  it('shows a saved SitRep with its frozen figures and says what was not available', async () => {
    const s = await open('/sakuna/disasters/d1/sitreps/s1', DisasterSitrepPage, {});
    expect(s.api.sitrep).toHaveBeenCalledWith('s1');
    expect(s.text()).toContain('SitRep 4');
    expect(s.text()).toContain('generated by MDRRMO Head');
    expect(s.text()).toContain('2 of 7');
    expect(s.text()).toContain('Not available: the person who generated it does not open Damage & needs.');
    expect(s.text()).not.toContain('Evacuees on record');
    // 30 Dec 2026: an operation, as on every other page; it stands with the incidents, not in a card of its own.
    expect([...s.el().querySelectorAll('section[aria-labelledby="sr-i"] dt')].map((d) => d.textContent)).toEqual([
      'Incidents linked',
      'Still open',
      'Relief operations',
    ]);
    expect(s.text()).not.toContain('Relief cycles');
    // An older SitRep (or server) has no check-ins: no card for them.
    expect(s.text()).not.toContain('Checked in at evacuation centers');
  });

  it('N4 (25 Dec 2026): a link to no disaster or SitRep shows the way back, never "Id: enter a valid ID" with a Try again', async () => {
    const bad = new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid UUID' }]);
    const gone = new ApiError(404, 'NOT_FOUND', 'Not found');
    for (const fail of [bad, gone]) {
      const a = await open('/sakuna/disasters/abc/affected', DisasterAffectedPage, { fail });
      expect(a.text()).toContain('That disaster is not here');
      expect(a.text()).not.toMatch(/enter a valid ID|Try again|Export sector report/);
      expect(a.el().querySelector('a')!.getAttribute('href')).toBe('/sakuna/disasters');
      TestBed.resetTestingModule();
      const s = await open('/sakuna/disasters/d1/sitreps/abc', DisasterSitrepPage, { fail });
      expect(s.text()).toContain('That SitRep is not here');
      expect(s.text()).not.toMatch(/enter a valid ID|Try again|Download/);
      TestBed.resetTestingModule();
    }
    // Not reached, or not in this person's access: still said, with Try again.
    const down = await open('/sakuna/disasters/d1/affected', DisasterAffectedPage, { fail: new ApiError(0, 'NETWORK', '') });
    expect(down.text()).toContain('Try again');
  });

  it("N3 (24 Dec 2026): a SitRep opened under another disaster's address moves to its own disaster", async () => {
    const s = await open('/sakuna/disasters/d2/sitreps/s1', DisasterSitrepPage, {});
    const router = TestBed.inject(Router);
    await until(
      () => router.url === '/sakuna/disasters/d1/sitreps/s1' && s.text().includes('SitRep 4'),
      () => s.el(),
    );
    expect(s.api.sitrep).toHaveBeenCalledWith('s1');
  });

  it('FI-41: a SitRep of an earthquake shows its kind and no signal level', async () => {
    const quake = {
      ...sitrep,
      content: { ...sitrep.content, disaster: { ...sitrep.content.disaster, hazard: 'earthquake' as const, level: 'none' as const } },
    };
    const s = await open('/sakuna/disasters/d1/sitreps/s1', DisasterSitrepPage, { sitrep: quake });
    expect(s.text()).toContain('Earthquake');
    expect(s.text()).not.toContain('Signal level');
  });

  it('shows the evacuees on record from imported lists on a SitRep that saved them', async () => {
    const s = await open('/sakuna/disasters/d1/sitreps/s1', DisasterSitrepPage, {
      sitrep: { ...sitrep, content: { ...sitrep.content, evacuees_recorded: { families: 40, people: 1520 } } },
    });
    const card = Array.from(s.el().querySelectorAll('section.bcard')).find(
      (c) => c.querySelector('h2')?.textContent === 'Evacuees on record (imported lists)',
    )!;
    expect(
      Array.from(card.querySelectorAll('.figs > div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent,
      ),
    ).toEqual(['Families 40', 'People 1,520']);
  });

  it('matrix S S2.51 (25 Dec 2026): a SitRep that counted the check-ins at the centers shows them in plain words', async () => {
    const s = await open('/sakuna/disasters/d1/sitreps/s1', DisasterSitrepPage, {
      sitrep: {
        ...sitrep,
        content: {
          ...sitrep.content,
          evacuees_checked_in: { inside_now: { people: 12, families: 5, centres: 2 }, since_start: null },
        },
      },
    });
    const card = Array.from(s.el().querySelectorAll('section.bcard')).find(
      (c) => c.querySelector('h2')?.textContent === 'Checked in at evacuation centers',
    )!;
    expect(
      Array.from(card.querySelectorAll('.figs > div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent,
      ),
    ).toEqual([
      'People inside now 12',
      'Families inside now 5',
      'Centers with people inside 2',
      'People since it started Too many to count',
      'Families since it started Too many to count',
    ]);
  });

  it('Test matrix F5.9 (24 Dec 2026): with no family named yet, the sectors read "None named yet", not 0', async () => {
    const s = await open('/sakuna/disasters/d1/sitreps/s1', DisasterSitrepPage, {
      sitrep: { ...sitrep, content: { ...sitrep.content, affected: { families: 0, people: 0, sectors: { seniors: 0, pwd: 0 } } } },
    });
    const card = Array.from(s.el().querySelectorAll('section.bcard')).find(
      (c) => c.querySelector('h2')?.textContent === 'Affected people, by sector',
    )!;
    expect(
      Array.from(card.querySelectorAll('.figs > div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent,
      ),
    ).toEqual(['Families named 0', 'People 0', 'By sector None named yet']);
  });

  it('downloads a SitRep as PDF, Excel or CSV and names the file it saved', async () => {
    const s = await open('/sakuna/disasters/d1/sitreps/s1', DisasterSitrepPage, {});
    const saved: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    const buttons = () => Array.from(s.el().querySelectorAll('button')).filter((b) => b.textContent?.includes('Download'));
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(['Download PDF', 'Download Excel', 'Download CSV']);
    for (const [i, format] of (['pdf', 'xlsx', 'csv'] as const).entries()) {
      buttons()[i]!.click();
      await new Promise((r) => setTimeout(r));
      expect(s.api.exportSitrep).toHaveBeenLastCalledWith('s1', format);
      expect(s.text()).toContain('Downloaded SitRep-4-sample-typhoon-2026-09-24.' + format + '.');
    }
    expect(saved).toEqual(['pdf', 'xlsx', 'csv'].map((f) => 'SitRep-4-sample-typhoon-2026-09-24.' + f));
  });
});
