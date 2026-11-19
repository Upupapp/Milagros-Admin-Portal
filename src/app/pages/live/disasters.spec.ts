import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Disaster, DisasterItem, DisastersApi, PinnedDisasters } from '../../core/disasters-api';
import { Disasters, day } from './disasters';

// Sakuna step 2 (Kim, 19 Nov 2026): the Disasters dashboard and one disaster's Overview. Sample data only.
const person = (items: Record<string, string[]>, extra: Partial<Person> = {}): Person => ({
  id: 'staff-person', name: 'Sample MDRRMO staff', role: 'Test', superAdmin: false, scope: 'lgu',
  tabs: { sakuna: { subs: Object.keys(items).map((s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-')), items } }, ...extra,
});
const disaster = (over: Partial<Disaster> = {}): Disaster => ({
  id: 'd1', version: 1, client_uuid: 'c1', name: 'Sample typhoon', started_on: '2026-09-24', ended_on: null, source: 'Sample bulletin',
  hazard: 'typhoon', level: 'signal_3', state: 'active', created_at: '2026-09-24T00:00:00Z', updated_at: '2026-09-24T00:00:00Z', ...over,
});
const item = (d: Disaster, families: number | null = 120): DisasterItem => ({
  disaster: d,
  figures: {
    incidents: { total: 3, open: 2, by_barangay: [{ barangay: 'Bangad', total: 2, open: 2 }, { barangay: 'Bara', total: 1, open: 0 }] },
    damage: { assessments: 4, validated: 2, families, people: 410, houses_total: 5, houses_partial: 9, by_barangay: [{ barangay: 'Jamorawon', families: 80, people: 300 }, { barangay: 'Bangad', families: 40, people: 110 }] },
    relief: null,
  },
});

async function setup(opts: { who?: Person; url?: string; list?: DisasterItem[]; one?: DisasterItem } = {}) {
  const who = opts.who ?? person({ 'Reports & executive': ['View', 'Manage disasters'] });
  const api = {
    list: vi.fn().mockResolvedValue({ items: opts.list ?? [] }),
    get: vi.fn().mockResolvedValue(opts.one ?? item(disaster())),
    create: vi.fn().mockResolvedValue(disaster({ id: 'new-one' })),
    update: vi.fn().mockImplementation(async (_id: string, b: { level?: string; state?: string }) => disaster({ version: 2, ...(b as Partial<Disaster>), ended_on: b.state === 'completed' ? '2026-09-25' : null })),
  };
  const pinned = { items: signal<Disaster[]>([]), set: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/disasters', component: Disasters }, { path: 'sakuna/disasters/:id', component: Disasters }]),
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal({ id: who.id }), viewingAs: signal(null), scopeFilter: signal(null), mode: 'api' } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: DisastersApi, useValue: api },
      { provide: PinnedDisasters, useValue: pinned },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(opts.url ?? '/sakuna/disasters', Disasters);
  await new Promise((r) => setTimeout(r));
  const el = () => { harness.fixture.detectChanges(); return harness.routeNativeElement as HTMLElement; };
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  return { harness, page, api, pinned, el, text };
}

describe('Sakuna step 2: Disasters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('formats dates the way staff read them', () => {
    expect(day('2026-09-24')).toBe('24 Sep 2026'); expect(day(null)).toBe('');
  });

  it('shows active and monitoring disasters as cards and completed ones in a table, and pins the open ones', async () => {
    const list = [item(disaster()), item(disaster({ id: 'd2', name: 'Sample flood', hazard: 'flood', level: 'none', state: 'monitoring' }), null), item(disaster({ id: 'd3', name: 'Old typhoon', state: 'completed', started_on: '2026-08-01', ended_on: '2026-08-04' }))];
    const { text, el, pinned } = await setup({ list });
    const t = text();
    expect(t).toContain('1 active, 1 monitoring');
    expect(Array.from(el().querySelectorAll('.dcard h2')).map((h) => h.textContent!.trim())).toEqual(['Sample typhoon', 'Sample flood']);
    expect(t).toContain('Signal no. 3'); expect(t).toContain('Monitoring'); expect(t).toContain('2 of 4');
    expect(t).toContain('Completed disasters'); expect(t).toContain('1 Aug 2026 to 4 Aug 2026');
    expect(pinned.set).toHaveBeenCalledWith(list.map((i) => i.disaster));
  });

  it('lets a manager start a disaster with trimmed details and opens it; others see no button', async () => {
    const s = await setup();
    const router = TestBed.inject(Router); const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const button = Array.from(s.el().querySelectorAll('button')).find((b) => b.textContent?.includes('Start a disaster record'))!;
    button.click(); s.el();
    const type = (id: string, v: string) => { const i = s.el().querySelector<HTMLInputElement>('#' + id)!; i.value = v; i.dispatchEvent(new Event('input')); };
    type('dz-name', '  Bagyong Sample  '); type('dz-source', ' Sample bulletin ');
    s.el().querySelector<HTMLFormElement>('#dz-form')!.dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r));
    expect(s.api.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bagyong Sample', source: 'Sample bulletin', hazard: 'typhoon', level: 'none', state: 'active' }));
    expect(s.pinned.refresh).toHaveBeenCalledWith(true);
    expect(go).toHaveBeenCalledWith(['/sakuna/disasters', 'new-one']);
    TestBed.resetTestingModule();
    const viewer = await setup({ who: person({ 'Incident reports': ['View'] }) });
    expect(viewer.text()).not.toContain('Start a disaster record');
  });

  it('shows one disaster with its figures, where the damage and incidents are, and changes its level and state', async () => {
    const s = await setup({ url: '/sakuna/disasters/d1' });
    const t = s.text();
    expect(s.api.get).toHaveBeenCalledWith('d1');
    expect(t).toContain('Typhoon · Signal no. 3 · Active · started 24 Sep 2026');
    expect(Array.from(s.el().querySelectorAll('.bars .bn')).map((b) => b.textContent!.trim())).toEqual(['Jamorawon', 'Bangad']);
    expect(t).toContain('2 open · 2 in all');
    expect(t).toContain('People in centres are counted for the whole municipality, not per disaster.');
    const select = s.el().querySelector<HTMLSelectElement>('#dz-level-edit')!; select.value = 'signal_4'; select.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r));
    expect(s.api.update).toHaveBeenCalledWith('d1', { expected_version: 1, level: 'signal_4' });
    const complete = Array.from(s.el().querySelectorAll('button')).find((b) => b.textContent?.includes('Mark as completed'))!;
    complete.click(); await new Promise((r) => setTimeout(r));
    expect(s.api.update).toHaveBeenLastCalledWith('d1', { expected_version: 2, state: 'completed' });
    expect(s.text()).toContain('Completed');
  });

  it('says what is missing when the person cannot see damage or incidents', async () => {
    const one = item(disaster()); one.figures.damage = null; one.figures.incidents = null;
    const s = await setup({ url: '/sakuna/disasters/d1', one, who: person({ 'Reports & executive': ['View'] }) });
    expect(s.text()).toContain('Damage figures need Damage & needs access.');
    expect(s.text()).toContain('Incident figures need Incident reports access.');
    expect(s.el().querySelector('#dz-level-edit')).toBeNull();
  });
});
