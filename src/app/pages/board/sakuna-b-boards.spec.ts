import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { DamageAggregate, DamageApi, DamageAssessment, emptyDamageContent } from '../../core/damage-api';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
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

  it("Sakuna review (23 Dec 2026): opened from a disaster's Damage & needs tab, it shows that disaster", async () => {
    const asked: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: DamageBoard }]),
        { provide: AccessService, useValue: access(person({ 'Damage & needs': ['View'] }, ['damage-and-needs'])) },
        {
          provide: DamageApi,
          useValue: {
            ...api,
            events: async () => ({
              items: [
                { id: 'ada', version: 1, name: 'Typhoon Ada', started_on: '2026-12-21', source: 's', created_at: '', updated_at: '' },
                { id: 'ben', version: 1, name: 'Typhoon Ben', started_on: '2026-12-22', source: 's', created_at: '', updated_at: '' },
              ],
              next_cursor: null,
            }),
            list: async (event: string) => {
              asked.push(event);
              return { items: [], next_cursor: null };
            },
          },
        },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/damage-and-needs?event=ben', DamageBoard);
    const el = harness.routeNativeElement as HTMLElement;
    await until(
      () => asked.length > 0 && !!el.querySelector('select[aria-label="Disaster event"]'),
      () => harness.detectChanges(),
    );
    expect(asked).toEqual(['ben']);
    expect((el.querySelector('select[aria-label="Disaster event"]') as HTMLSelectElement).value).toBe('ben');
  });

  it('FI-19 (24 Dec 2026): a figure link opens the validated reports, and a barangay link opens that barangay', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: DamageBoard }]),
        { provide: AccessService, useValue: access(person({ 'Damage & needs': ['View'] }, ['damage-and-needs'])) },
        { provide: DamageApi, useValue: api },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/damage-and-needs?event=ev&status=validated&barangay=Synthetic%20C', DamageBoard);
    const el = harness.routeNativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('.tile').length === 4 && !!el.querySelector('.tile[aria-pressed="true"]'),
      () => harness.detectChanges(),
    );
    expect(el.querySelector('.tile[aria-pressed="true"] .tn')!.textContent).toBe('Synthetic C');
    expect(Array.from(el.querySelectorAll('.list tbody th')).map((x) => x.textContent)).toEqual(['Synthetic A']);
  });

  it('shows every barangay as a tile, the reports waiting largest first, and opens the review for a validator', async () => {
    const el = await open(
      person({ 'Damage & needs': ['View', 'Edit assessment', 'Validate assessment', 'Consolidate assessments'] }, ['damage-and-needs']),
    );
    expect(Array.from(el.querySelectorAll('.list tbody th')).map((x) => x.textContent)).toEqual([
      'Synthetic B',
      'Synthetic C',
      'Synthetic A',
    ]);
    expect(Array.from(el.querySelectorAll('.list .go a')).map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/damage-and-needs/review/b',
      '/sakuna/damage-and-needs/review/c',
      '/sakuna/damage-and-needs/capture/a',
    ]);
    expect(el.querySelector('.banner .add a')!.textContent!.trim()).toBe('Assessment');
    expect(el.querySelector('.bpanel h2')?.textContent).toContain('Synthetic B');
    expect(el.querySelector('.bpanel a.primary')?.getAttribute('href')).toBe('/sakuna/damage-and-needs/review/b');
    expect(el.textContent).toContain('12');
    expect(Array.from(el.querySelectorAll('app-board-tabs a')).map((a) => a.textContent!.trim().replace(/\s+/g, ' '))).toEqual([
      'Overview2',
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
    // Connected modules (23 Dec 2026): the disaster is started on Disasters (with its kind and signal level), then back here.
    expect(Array.from(el.querySelectorAll('.noevent a, .noevent button')).map((a) => a.textContent!.trim())).toEqual([
      'Start a disaster record',
    ]);
    expect(el.querySelector('.noevent a')!.getAttribute('href')).toBe('/sakuna/disasters?start=1&then=damage');
    expect(el.textContent).not.toContain('–');
  });

  it('shows no review, capture or summary link to a person who cannot open them', async () => {
    const el = await open(person({ 'Damage & needs': ['View'] }, ['damage-and-needs']));
    expect(el.querySelector('a[href*="/review/"]')).toBeNull();
    expect(el.querySelector('a[href*="/capture?"], a[href$="/capture"]')).toBeNull();
    expect(el.querySelector('a[href*="view=summary"]')).toBeNull();
  });

  const sums = (over: Partial<DamageAggregate> = {}): DamageAggregate => {
    const none = { known_sum: null, unknown_record_count: 0 };
    return {
      event_id: 'ev',
      cutoff: '2026-11-10T01:00:00Z',
      sources: [],
      excluded_count: 0,
      families: none,
      people: none,
      houses_total: none,
      houses_partial: none,
      unique_identified_families: 0,
      unique_identified_people: 0,
      deduplicated_totals_complete: false,
      category_estimates: [],
      economic_loss_total: null,
      needs: [],
      ...over,
    };
  };
  async function summary(aggregate: () => Promise<DamageAggregate>, items: DamageAssessment[]) {
    const hint = officeHint({ offices: 0, extra: null });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: DamageBoard }]),
        {
          provide: AccessService,
          useValue: access(
            person({ 'Damage & needs': ['View', 'Edit assessment', 'Validate assessment', 'Consolidate assessments'] }, [
              'damage-and-needs',
            ]),
          ),
        },
        {
          provide: DamageApi,
          useValue: {
            ...api,
            list: async () => ({ items, next_cursor: null }),
            aggregate,
            owner: async (id: string) => ({ person_id: id, name: 'Synthetic owner' }),
          },
        },
        hint.provider,
      ],
    });
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/sakuna/damage-and-needs?view=summary', DamageBoard),
      el = harness.routeNativeElement as HTMLElement;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    return { page, el, settle, harness, hint };
  }

  it('keeps the five summary cards with no reports, at 0 and "No report"', async () => {
    const { el, settle } = await summary(async () => sums(), []);
    await settle(() => el.querySelectorAll('app-damage-summary .c').length === 5);
    const cards = Array.from(el.querySelectorAll('app-damage-summary .c')).map((c) => c.textContent!.replace(/\s+/g, ' ').trim());
    expect(cards[0]).toContain('0 of 4 barangays validated');
    expect(cards.find((c) => c.startsWith('Families affected'))).toContain('0 families');
    expect(cards.find((c) => c.startsWith('Damage cost'))).toContain('₱0.00');
    expect(cards.find((c) => c.startsWith('Houses damaged'))).toContain('0 houses');
    expect(cards.filter((c) => c.includes('No report'))).toHaveLength(5);
    expect(el.querySelectorAll('.squares i')).toHaveLength(4);
    expect(el.querySelector('.banner h1')!.textContent).toBe('Damage & needs');
  });

  it('counts only current validated reports, adds the four amounts exactly, and says what was left blank', async () => {
    const { el, settle } = await summary(
      async () =>
        sums({
          sources: [{ id: 'a' }] as DamageAggregate['sources'],
          families: { known_sum: 12, unknown_record_count: 0 },
          people: { known_sum: null, unknown_record_count: 1 },
          houses_total: { known_sum: 3, unknown_record_count: 0 },
          houses_partial: { known_sum: 1, unknown_record_count: 0 },
          category_estimates: [
            { kind: 'housing', known_sum_php: '0.10', unknown_record_count: 0 },
            { kind: 'agriculture', known_sum_php: '1000000.20', unknown_record_count: 0 },
            { kind: 'livelihood', known_sum_php: null, unknown_record_count: 1 },
          ] as DamageAggregate['category_estimates'],
        }),
      rows,
    );
    await settle(() => el.querySelectorAll('app-damage-summary .c').length === 5);
    const text = el.querySelector('app-damage-summary')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('1 of 4 barangays validated');
    expect(text).toContain('People not recorded');
    expect(text).toContain('₱1,000,000.30');
    expect(text).toContain('Waiting');
    expect(el.textContent).toContain('No amount given: Livelihood 1.');
  });

  it('takes the old totals away while it refreshes and when the read fails, and loads again on Try again', async () => {
    let answer: () => Promise<DamageAggregate> = async () => sums({ families: { known_sum: 5, unknown_record_count: 0 } });
    const { page, el, settle } = await summary(() => answer(), rows);
    await settle(() => !!page.aggregate());
    answer = async () => {
      throw new ApiError(503, 'UNAVAILABLE', 'Synthetic totals unavailable');
    };
    const asked = page.refresh();
    expect(page.aggregate()).toBeNull();
    await asked;
    await settle(() => el.textContent!.includes('Synthetic totals unavailable'));
    expect(el.querySelector('app-damage-summary')).toBeNull();
    expect(el.textContent).not.toContain('UNAVAILABLE)');
    answer = async () => sums({ families: { known_sum: 7, unknown_record_count: 0 } });
    await page.load();
    await settle(() => page.aggregate()?.families.known_sum === 7);
  });

  it('ignores the totals of an event the person has left', async () => {
    const waiting: ((value: DamageAggregate) => void)[] = [];
    const { page, settle } = await summary(() => new Promise((done) => waiting.push(done)), rows);
    await settle(() => waiting.length === 1);
    const left = page.pickEvent('other');
    await left;
    await settle(() => waiting.length === 2);
    waiting[0](sums({ event_id: 'ev', families: { known_sum: 99, unknown_record_count: 0 } }));
    waiting[1](sums({ event_id: 'other', families: { known_sum: 1, unknown_record_count: 0 } }));
    await settle(() => !!page.aggregate());
    expect(page.aggregate()?.families.known_sum).toBe(1);
  });

  it('changes only what is under the tabs when Summary opens', async () => {
    const { el, settle, harness } = await summary(async () => sums(), rows);
    await settle(() => !!el.querySelector('app-damage-summary'));
    const banner = el.querySelector('.banner');
    await TestBed.inject(Router).navigateByUrl('/sakuna/damage-and-needs');
    await settle(() => !!el.querySelector('.list'));
    expect(harness.routeNativeElement!.querySelector('.banner')).toBe(banner);
    expect(el.querySelector('app-damage-summary')).toBeNull();
  });

  it('AC 1.3: an empty list tells a person with no office why', async () => {
    const { el, settle, harness, hint } = await summary(async () => sums(), []);
    await TestBed.inject(Router).navigateByUrl('/sakuna/damage-and-needs');
    await settle(() => el.textContent!.includes('No assessments for this disaster yet.'));
    await settleHint(harness.fixture, hint.asked);
    expect(hint.asked).toEqual(['damage']);
    expect(hintText(harness.fixture)).toContain('Why is this queue empty?');
  });
});
