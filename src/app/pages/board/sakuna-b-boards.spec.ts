import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { DamageApi, DamageAssessment, emptyDamageContent } from '../../core/damage-api';
import { PreparednessApi, PreparednessBundle } from '../../core/preparedness-api';
import { DamageBoard } from './damage-board';
import { PlanningBoard } from './planning-board';
import { PreparednessBoard } from './preparedness-board';

const person = (items: Record<string, string[]>, subs: string[]): Person => ({
  id: 'synthetic',
  name: 'Synthetic staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs, items } },
});
const access = (p: Person) => ({ current: signal(p), scopeFilter: signal('ALL'), signedIn: () => p, viewingAs: () => false, mode: 'api' });

function assessment(id: string, barangay: string, status: DamageAssessment['status'], families: number | null): DamageAssessment {
  return {
    id,
    version: 2,
    event_id: 'ev',
    barangay_id: 'b-' + id,
    barangay,
    office_id: 'o',
    content_revision: 1,
    status,
    data: { ...emptyDamageContent(), families, houses_total: 3, houses_partial: 1, method: 'House-to-house' },
    submitted_revision: null,
    validated_revision: null,
    identity_fingerprint: null,
    canonical_person_keys: [],
    review_source: '',
    correction_reason: '',
    created_at: '2026-11-10T01:00:00Z',
    updated_at: '2026-11-10T01:00:00Z',
  };
}

describe('FE-01 Damage & needs board', () => {
  const rows = [
    assessment('a', 'Synthetic A', 'validated', 12),
    assessment('b', 'Synthetic B', 'submitted', 86),
    assessment('c', 'Synthetic C', 'submitted', 9),
  ];
  const api = {
    context: async () => ({
      person_id: 'p',
      office_ids: ['o'],
      offices: [{ id: 'o', name: 'Office' }],
      barangays: [...rows.map((r) => ({ id: r.barangay_id, name: r.barangay })), { id: 'b-d', name: 'Synthetic D' }],
    }),
    events: async () => ({
      items: [{ id: 'ev', version: 1, name: 'Synthetic event', started_on: '2026-11-04', source: 's', created_at: '', updated_at: '' }],
      next_cursor: null,
    }),
    list: async () => ({ items: rows, next_cursor: null }),
  };
  async function open(p: Person) {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessService, useValue: access(p) }, { provide: DamageApi, useValue: api }],
    });
    const f = TestBed.createComponent(DamageBoard);
    f.detectChanges();
    await until(
      () => f.nativeElement.querySelectorAll('.tile').length === 4,
      () => f.detectChanges(),
    );
    return f.nativeElement as HTMLElement;
  }

  it('shows every barangay as a tile, the reports waiting largest first, and opens the review for a validator', async () => {
    const el = await open(
      person({ 'Damage & needs': ['View', 'Edit assessment', 'Validate assessment', 'Consolidate assessments'] }, ['damage-and-needs']),
    );
    expect(Array.from(el.querySelectorAll('.queue .t')).map((x) => x.textContent)).toEqual(['Synthetic B', 'Synthetic C']);
    expect(el.querySelector('.bpanel h2')?.textContent).toContain('Synthetic B');
    expect(el.querySelector('.bpanel a.primary')?.getAttribute('href')).toBe('/sakuna/damage-and-needs/review/b');
    expect(el.textContent).toContain('12');
    expect(Array.from(el.querySelectorAll('app-board-tabs a')).map((a) => a.textContent!.trim().replace(/\s+/g, ' '))).toEqual([
      'Review board2',
      'Capture',
      'Summary',
    ]);
  });

  it('shows no review, capture or summary link to a person who cannot open them', async () => {
    const el = await open(person({ 'Damage & needs': ['View'] }, ['damage-and-needs']));
    expect(el.querySelector('a[href*="/review/"]')).toBeNull();
    expect(el.querySelector('a[href$="/capture"]')).toBeNull();
    expect(el.querySelector('a[href$="/summary"]')).toBeNull();
  });
});

describe('FE-01 Barangay preparedness board', () => {
  const row = (
    name: string,
    risk: PreparednessBundle['assessment']['risk'],
    state: 'draft' | 'pending' | 'validated',
  ): PreparednessBundle => ({
    freshness: 'current',
    group: 'pending',
    planning_only: true,
    assessment: {
      id: 'as-' + name,
      barangay_id: 'id-' + name,
      barangay: name,
      version: 1,
      created_at: '',
      updated_at: '',
      hazard: 'Flooding',
      risk,
      source: '',
      method: '',
      assessed_on: '2026-10-01',
      expires_on: null,
      exposed_households: 40,
      vulnerable_groups: '',
      household_refs: [],
      assets: 'Two-way radio',
      assets_source: '',
      capacity: 120,
      capacity_source: '',
      gaps: '',
      validation: { state, source: '', actor_user_id: null, at: null },
      publication: null,
      actions: [{ id: name + ':relief', domain: 'relief', owner: 'MSWDO', evidence: '', status: 'complete', confirmed: null }],
    },
  });
  const api = {
    list: vi.fn(async () => ({
      items: [row('Synthetic Low', 'low', 'validated'), row('Synthetic High', 'high', 'draft')],
      total: 2,
      groups: {},
      next_cursor: null,
    })),
  };

  it('lists the barangays risk first and opens the top priority on its edit view', async () => {
    const p = person({ 'Barangay preparedness': ['View', 'Edit'] }, ['barangay-preparedness']);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessService, useValue: access(p) }, { provide: PreparednessApi, useValue: api }],
    });
    const f = TestBed.createComponent(PreparednessBoard);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('tbody tr').length === 2,
      () => f.detectChanges(),
    );
    expect(Array.from(el.querySelectorAll('tbody .t')).map((x) => x.textContent)).toEqual(['Synthetic High', 'Synthetic Low']);
    expect(
      Array.from(el.querySelectorAll('a'))
        .find((a) => a.textContent?.includes('Open the top priority'))
        ?.getAttribute('href'),
    ).toBe('/sakuna/barangay-preparedness/edit/id-Synthetic%20High');
    // Owner (12 Dec 2026): the panel has no buttons; a row opens the profile, which has Edit assessment.
    expect(el.querySelector('.bpanel')?.textContent).toContain('Planning checks');
    expect(el.querySelector('.bpanel .bfoot')).toBeNull();
    expect(el.querySelector('.season')?.textContent).toContain('1 of 2 validated');
  });

  // Owner (12 Dec 2026): a search box for the barangay's name, and a row opens the barangay's profile.
  it('finds a barangay by name and opens its profile from the row', async () => {
    const p = person({ 'Barangay preparedness': ['View', 'Edit'] }, ['barangay-preparedness']);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessService, useValue: access(p) }, { provide: PreparednessApi, useValue: api }],
    });
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const f = TestBed.createComponent(PreparednessBoard);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('tbody tr').length === 2,
      () => f.detectChanges(),
    );
    const box = el.querySelector<HTMLInputElement>('input[type=search]')!;
    box.value = 'low';
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(Array.from(el.querySelectorAll('tbody .t')).map((x) => x.textContent)).toEqual(['Synthetic Low']);
    expect(el.querySelector('tbody a.rowpick')?.getAttribute('href')).toBe('/sakuna/barangay-preparedness/profile/id-Synthetic%20Low');
    el.querySelector<HTMLElement>('tbody tr td:nth-child(3)')!.click();
    expect(go).toHaveBeenCalledWith(['/sakuna/barangay-preparedness', 'profile', 'id-Synthetic Low']);
    box.value = 'nowhere';
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(el.textContent).toContain('No barangays match these filters.');
  });

  // Owner (12 Dec 2026): Planning is the same kind of page, with the same views bar and names, and the search in its card.
  it('lists the unresolved planning checks, searches them in the card, and a row opens the checks step', async () => {
    const high = row('Synthetic High', 'high', 'draft');
    high.assessment.actions.push({ id: 'h:response', domain: 'response', owner: '', evidence: '', status: 'open', confirmed: null });
    const plan = {
      list: async () => ({ items: [row('Synthetic Low', 'low', 'validated'), high], total: 2, groups: {}, next_cursor: null }),
    };
    const p = person({ 'Barangay preparedness': ['View', 'Edit'] }, ['barangay-preparedness']);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessService, useValue: access(p) }, { provide: PreparednessApi, useValue: plan }],
    });
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const f = TestBed.createComponent(PlanningBoard);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('tbody tr').length === 1,
      () => f.detectChanges(),
    );
    expect(Array.from(el.querySelectorAll('app-board-tabs a')).map((a) => a.textContent?.trim())).toEqual([
      'Risk profiles',
      'Registry',
      'Planning',
    ]);
    expect(el.querySelector('app-board-tabs a[aria-current=page]')?.textContent?.trim()).toBe('Planning');
    expect(el.querySelector('tbody tr')?.textContent).toContain('Synthetic High');
    expect(el.querySelector('tbody tr')?.textContent).toContain('Unassigned');
    expect(el.querySelector('.season')?.textContent).toContain('2 of 3 complete');
    // The search box sits in the list's card.
    const box = el.querySelector<HTMLInputElement>('.bcard input[type=search]')!;
    expect(box).toBeTruthy();
    el.querySelector<HTMLSelectElement>('select[aria-label="Filter by status"]')!.value = 'all';
    el.querySelector<HTMLSelectElement>('select[aria-label="Filter by status"]')!.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect(el.querySelectorAll('tbody tr').length).toBe(3);
    box.value = 'low';
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(Array.from(el.querySelectorAll('tbody .t')).map((x) => x.textContent)).toEqual(['Synthetic Low']);
    expect(el.querySelector('tbody a.rowpick')?.getAttribute('href')).toBe('/sakuna/barangay-preparedness/edit/id-Synthetic%20Low?step=3');
    el.querySelector<HTMLElement>('tbody tr td:nth-child(2)')!.click();
    expect(go).toHaveBeenCalledWith(['/sakuna/barangay-preparedness', 'edit', 'id-Synthetic Low'], { queryParams: { step: 3 } });
  });
});
