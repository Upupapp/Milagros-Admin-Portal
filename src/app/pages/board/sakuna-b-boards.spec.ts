import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { DamageApi, DamageAssessment, emptyDamageContent } from '../../core/damage-api';
import { DamageBoard } from './damage-board';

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

  it('says once, in one card with one button, that there is no disaster event yet', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: access(person({ 'Damage & needs': ['View', 'Edit assessment', 'Consolidate assessments'] }, ['damage-and-needs'])),
        },
        { provide: DamageApi, useValue: { ...api, events: async () => ({ items: [], next_cursor: null }) } },
      ],
    });
    const f = TestBed.createComponent(DamageBoard),
      el = f.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('.noevent'),
      () => f.detectChanges(),
    );
    expect(el.querySelectorAll('.bcard')).toHaveLength(1);
    expect(Array.from(el.querySelectorAll('.noevent a')).map((a) => a.textContent!.trim())).toEqual(['Add a disaster event']);
    expect(el.textContent).not.toContain('–');
  });

  it('shows no review, capture or summary link to a person who cannot open them', async () => {
    const el = await open(person({ 'Damage & needs': ['View'] }, ['damage-and-needs']));
    expect(el.querySelector('a[href*="/review/"]')).toBeNull();
    expect(el.querySelector('a[href$="/capture"]')).toBeNull();
    expect(el.querySelector('a[href$="/summary"]')).toBeNull();
  });
});
