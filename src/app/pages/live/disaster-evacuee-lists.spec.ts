import { TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { NavHistory } from '../../core/nav-history';
import { DisastersApi, EvacueeRecord, EvacueeRecords } from '../../core/disasters-api';
import { DisasterEvacueeListsPage } from './disaster-evacuee-lists';
import { until } from '../../../testing/until';

// Sakuna history imports (Kim, 20 Nov 2026): the past evacuee lists imported for a disaster. Sample data only.
const person = (items: Record<string, string[]>): Person => ({
  id: 'p',
  name: 'Sample staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: Object.keys(items).map((s) =>
        s
          .toLowerCase()
          .replace(/&/g, 'and')
          .replace(/[^a-z0-9]+/g, '-'),
      ),
      items,
    },
  },
});
const rec = (over: Partial<EvacueeRecord> = {}): EvacueeRecord => ({
  id: 'r1',
  import_id: 'i1',
  centre: 'Sample school',
  family_key: 'f1',
  is_head: true,
  name: 'Sample Andres Head',
  last_name: 'Head',
  first_name: 'Sample',
  middle_name: 'Andres',
  suffix: null,
  relationship: 'Head',
  birthdate: '1950-03-04',
  sex: 'Male',
  place_of_birth: null,
  civil_status: null,
  education: null,
  occupation: null,
  contact: null,
  address: null,
  pregnant: false,
  lactating: false,
  pwd: true,
  solo_parent: false,
  four_ps: true,
  person_link: { kind: 'individual', id: 'x1' },
  ...over,
});
const page = (over: Partial<EvacueeRecords> = {}): EvacueeRecords => ({
  items: [
    rec(),
    rec({
      id: 'r2',
      is_head: false,
      name: 'Sample Child Jr.',
      first_name: 'Sample',
      middle_name: null,
      last_name: 'Child',
      suffix: 'Jr.',
      relationship: 'Son',
      birthdate: null,
      sex: null,
      pwd: false,
      four_ps: false,
      pregnant: false,
      person_link: null,
    }),
    rec({
      id: 'r3',
      centre: '',
      family_key: 'f2',
      name: 'Sample Mother',
      first_name: 'Sample',
      middle_name: null,
      last_name: 'Mother',
      relationship: 'Head',
      sex: 'Female',
      pwd: false,
      four_ps: false,
      pregnant: true,
      lactating: true,
      person_link: null,
    }),
  ],
  next_cursor: 'c2',
  totals: {
    families: 2,
    people: 3,
    by_centre: [
      { centre: 'Sample school', families: 1, people: 2 },
      { centre: '', families: 1, people: 1 },
    ],
    sectors: { pwd: 1, solo_parents: 0, four_ps: 1, pregnant: 1, lactating: 1, seniors: 1 },
  },
  ...over,
});
const empty = (): EvacueeRecords => ({
  items: [],
  next_cursor: null,
  totals: {
    families: 0,
    people: 0,
    by_centre: [],
    sectors: { pwd: 0, solo_parents: 0, four_ps: 0, pregnant: 0, lactating: 0, seniors: 0 },
  },
});

@Component({ template: '' })
class Elsewhere {}

async function open(opts: { who?: Person; reply?: () => Promise<EvacueeRecords>; query?: string } = {}) {
  const who = opts.who ?? person({ 'Evacuee monitoring': ['View'] });
  const api = { evacueeRecords: vi.fn().mockImplementation(opts.reply ?? (async () => page())) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'sakuna/disasters/:id/evacuee-lists', component: DisasterEvacueeListsPage },
        { path: 'elsewhere', component: Elsewhere },
      ]),
      {
        provide: AccessService,
        useValue: { current: signal(who), signedIn: signal({ id: 'p' }), viewingAs: signal(null), scopeFilter: signal(null), mode: 'api' },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: DisastersApi, useValue: api },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/sakuna/disasters/d1/evacuee-lists' + (opts.query ?? ''), DisasterEvacueeListsPage);
  await new Promise((r) => setTimeout(r));
  const el = () => {
    harness.fixture.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  };
  return { harness, api, el, text: () => el().textContent?.replace(/\s+/g, ' ') ?? '' };
}
/** An element's text pieces joined by single spaces (cells and tiles keep their parts apart). */
const words = (e: Element) => {
  const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  while (w.nextNode()) {
    const t = w.currentNode.textContent!.trim();
    if (t) out.push(t);
  }
  return out.join(' ').replace(/\s+/g, ' ');
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('Sakuna history imports: a disaster’s evacuee lists', () => {
  afterEach(() => vi.restoreAllMocks());

  it('N4: a link to no disaster shows the not-here panel with the way back, not a Try again', async () => {
    const s = await open({ reply: () => Promise.reject(new ApiError(404, 'NOT_FOUND', 'Not found')) });
    expect(s.text()).toContain('That disaster is not here');
    expect(s.text()).not.toContain('Try again');
    expect(s.el().querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/disasters');
  });
  it('shows the figures, the by-centre table and the people with their notes', async () => {
    const s = await open();
    expect(s.api.evacueeRecords).toHaveBeenCalledWith('d1', { centre: undefined, q: undefined, cursor: null, limit: 50 });
    const t = s.text();
    expect(t).toContain('Lists from the Pre-Disaster Profile form.');
    const figs = Array.from(s.el().querySelectorAll('.kvs > div')).map(words);
    expect(figs).toEqual(['Families 2', 'People 3', 'PWD 1', 'Solo parents 0', '4Ps 1', 'Pregnant 1', 'Lactating 1', 'Senior citizens 1']);
    const centres = Array.from(s.el().querySelectorAll('section[aria-labelledby=ev-c-h] tbody tr')).map(words);
    expect(centres).toEqual(['Sample school 1 2', 'No center named 1 1']);
    const rows = Array.from(s.el().querySelectorAll('section[aria-labelledby=ev-l-h] tbody tr')).map((r) =>
      Array.from(r.querySelectorAll('td')).map(words),
    );
    expect(rows[0]).toEqual(['Sample A. Head Head', 'Head', '4 Mar 1950', 'Male', 'Sample school', 'PWD 4Ps', 'Yes']);
    expect(rows[1]).toEqual(['Sample Child Jr.', 'Son', 'Not recorded', 'Not recorded', 'Sample school', '–', '–']);
    expect(rows[2]).toEqual(['Sample Mother Head', 'Head', '4 Mar 1950', 'Female', 'No center named', 'Pregnant Lactating', '–']);
  });

  it('narrows by center and name, and pages with the server’s cursor', async () => {
    const s = await open();
    const select = s.el().querySelector<HTMLSelectElement>('#ev-centre')!;
    expect(Array.from(select.options).map((o) => o.textContent!.trim())).toEqual(['All centers', 'Sample school', 'No center named']);
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    await tick();
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: '', q: undefined, cursor: null, limit: 50 });
    const input = s.el().querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = ' Mother ';
    input.dispatchEvent(new Event('input'));
    await tick(350);
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: '', q: 'Mother', cursor: null, limit: 50 });
    Array.from(s.el().querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Next')!
      .click();
    await tick();
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: '', q: 'Mother', cursor: 'c2', limit: 50 });
    s.el().querySelector<HTMLSelectElement>('#ev-centre')!.value = 'all';
    s.el().querySelector<HTMLSelectElement>('#ev-centre')!.dispatchEvent(new Event('change'));
    await tick();
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: undefined, q: 'Mother', cursor: null, limit: 50 });
  });

  it('Edge matrix O7 (25 Dec 2026): the center stays in the address, “No center named” too; a name searched for never does', async () => {
    const s = await open({ query: '?center=&q=Mother' });
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: '', q: 'Mother', cursor: null, limit: 50 });
    const select = s.el().querySelector<HTMLSelectElement>('#ev-centre')!;
    expect(select.selectedOptions[0].textContent!.trim()).toBe('No center named');
    const box = () => s.el().querySelector<HTMLInputElement>('input[type=search]')!;
    expect(box().value).toBe('Mother');
    const router = TestBed.inject(Router),
      at = '/sakuna/disasters/d1/evacuee-lists';
    // An older link's name works once, then it is taken out of the address.
    await until(
      () => router.url === at + '?center=',
      () => s.el(),
    );
    select.value = 'all';
    select.dispatchEvent(new Event('change'));
    await until(
      () => router.url === at,
      () => s.el(),
    );
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: undefined, q: 'Mother', cursor: null, limit: 50 });
    // Back brings it back, from memory; another disaster's lists start with none.
    await s.harness.navigateByUrl('/elsewhere');
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('Mother');
    expect(TestBed.inject(NavHistory).back()).toBe(true);
    await until(
      () => router.url === at && box()?.value === 'Mother',
      () => s.el(),
    );
    expect(s.api.evacueeRecords).toHaveBeenLastCalledWith('d1', { centre: undefined, q: 'Mother', cursor: null, limit: 50 });
    await s.harness.navigateByUrl('/sakuna/disasters/d2/evacuee-lists');
    expect(box().value).toBe('');
  });

  it('says when no list is imported, with the import link only for people who import Sakuna records', async () => {
    const importer = await open({ reply: async () => empty(), who: person({ 'Reports & executive': ['View', 'Import records'] }) });
    expect(importer.text()).toContain('No evacuee list has been imported for this disaster yet.');
    const link = Array.from(importer.el().querySelectorAll<HTMLAnchorElement>('a')).find((a) =>
      a.textContent?.includes('Import an evacuee list'),
    )!;
    // Connected modules: the import starts on this disaster.
    expect(link.getAttribute('href')).toBe('/sakuna/imports/new?kind=evacuees&event=d1');
    TestBed.resetTestingModule();
    const reader = await open({ reply: async () => empty(), who: person({ 'Reports & executive': ['View'] }) });
    expect(reader.text()).toContain('No evacuee list has been imported for this disaster yet.');
    expect(reader.text()).not.toContain('Import an evacuee list');
  });

  it('shows a plain line, not an error, to staff the server turns away', async () => {
    const s = await open({
      reply: async () => {
        throw new ApiError(
          403,
          'NO_ACCESS',
          'Past evacuee lists need Evacuee monitoring, Damage & needs or Reports & executive, for the whole municipality',
        );
      },
    });
    expect(s.text()).toContain(
      'Past evacuee lists are shown to municipal staff who open Evacuee monitoring, Damage & needs or Reports & executive.',
    );
    expect(s.el().querySelector('[role=alert]')).toBeNull();
    expect(s.text()).not.toContain('NO_ACCESS');
  });
});
