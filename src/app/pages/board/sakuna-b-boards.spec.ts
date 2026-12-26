import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { DamageAggregate, DamageApi, DamageAssessment, emptyDamageContent } from '../../core/damage-api';
import { DisastersApi } from '../../core/disasters-api';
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
/** The disaster register, with no states unless a test gives some (then ended disasters are marked and listed last). */
const disasters = { provide: DisastersApi, useValue: { list: async () => ({ items: [] }) } };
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
      providers: [disasters, provideRouter([]), { provide: AccessService, useValue: access(p) }, { provide: DamageApi, useValue: api }],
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
        disasters,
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

  it('beside a barangay with no report, the panel names the others still to hear from, each with its assessment (25 Dec 2026)', async () => {
    TestBed.configureTestingModule({
      providers: [
        disasters,
        provideRouter([]),
        { provide: AccessService, useValue: access(person({ 'Damage & needs': ['View', 'Edit assessment'] }, ['damage-and-needs'])) },
        { provide: DamageApi, useValue: { ...api, list: async () => ({ items: [rows[0]], next_cursor: null }) } },
      ],
    });
    const f = TestBed.createComponent(DamageBoard),
      el = f.nativeElement as HTMLElement;
    f.detectChanges();
    await until(
      () => el.querySelectorAll('.tile').length === 4 && !!el.querySelector('.bpanel .kvs'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('.silent')).toBeNull();
    Array.from(el.querySelectorAll<HTMLButtonElement>('.tile'))
      .find((t) => t.textContent!.includes('Synthetic D'))!
      .click();
    f.detectChanges();
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.silent a'));
    expect(links.map((a) => a.textContent!.trim())).toEqual(['Assessment for Synthetic B', 'Assessment for Synthetic C']);
    expect(links[0].getAttribute('href')).toBe('/sakuna/damage-and-needs/capture?barangay=' + rows[1].barangay_id + '&event=ev');
    expect(el.querySelector('.bpanel')!.textContent).toContain('Also no report yet · 2');
  });

  it('FI-19 (24 Dec 2026): a figure link opens the validated reports, and a barangay link opens that barangay', async () => {
    TestBed.configureTestingModule({
      providers: [
        disasters,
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

  it('a new disaster typed on the board asks before the page is left (25 Dec 2026)', async () => {
    TestBed.configureTestingModule({
      providers: [
        disasters,
        provideRouter([]),
        {
          provide: AccessService,
          useValue: access(person({ 'Damage & needs': ['View', 'Consolidate assessments'] }, ['damage-and-needs'])),
        },
        { provide: DamageApi, useValue: api },
      ],
    });
    const f = TestBed.createComponent(DamageBoard),
      el = f.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    f.componentInstance['toggleNewDisaster']();
    await until(
      () => !!el.querySelector('#ev-name'),
      () => f.detectChanges(),
    );
    const name = el.querySelector<HTMLInputElement>('#ev-name')!;
    name.value = 'Sample flood';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    expect(f.componentInstance.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('The new disaster isn’t started yet. Leave this page and discard what you typed?');
    ask.mockRestore();
  });

  it('says once, in one card with one button, that there is no disaster event yet', async () => {
    TestBed.configureTestingModule({
      providers: [
        disasters,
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
  const consolidator = person({ 'Damage & needs': ['View', 'Edit assessment', 'Validate assessment', 'Consolidate assessments'] }, [
    'damage-and-needs',
  ]);
  async function summary(aggregate: () => Promise<DamageAggregate>, items: DamageAssessment[], who: Person = consolidator) {
    const hint = officeHint({ offices: 0, extra: null });
    TestBed.configureTestingModule({
      providers: [
        disasters,
        provideRouter([{ path: '**', component: DamageBoard }]),
        { provide: AccessService, useValue: access(who) },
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

  /** The same report with lost boats described but no amount given for them. */
  const boats = (r: DamageAssessment): DamageAssessment => ({
    ...r,
    data: { ...r.data, categories: r.data.categories.map((c) => (c.kind === 'livelihood' ? { ...c, description: 'Boats lost' } : c)) },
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
      [boats(rows[0]), rows[1], rows[2]],
    );
    await settle(() => el.querySelectorAll('app-damage-summary .c').length === 5);
    const text = el.querySelector('app-damage-summary')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('1 of 4 barangays validated');
    expect(text).toContain('People not recorded');
    expect(text).toContain('₱1,000,000.30');
    expect(text).toContain('Waiting');
    expect(el.textContent).toContain('No amount given: Livelihood 1.');
  });

  /** Prints the Summary and gives back what is on the paper. */
  function printed(el: HTMLElement) {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    Array.from(el.querySelectorAll<HTMLButtonElement>('.viewrow button'))
      .find((b) => b.textContent!.includes('Print'))!
      .click();
    expect(print).toHaveBeenCalledOnce();
    const sheet = document.querySelector('body > .print-sheet')!;
    window.dispatchEvent(new Event('afterprint'));
    print.mockRestore();
    return sheet;
  }

  it('DMG-2 (25 Dec 2026): a validated report the totals leave out is named with why and what to do, also on paper', async () => {
    const items = [...rows, assessment('d', 'Synthetic D', 'validated', 85)],
      totals = sums({ sources: [{ id: 'a' }] as DamageAggregate['sources'], families: { known_sum: 12, unknown_record_count: 0 } });
    const { el, settle } = await summary(async () => totals, items);
    await settle(() => !!el.querySelector('app-damage-summary') && !!el.querySelector('.linknote'));
    const note = el.querySelector('.linknote')!,
      said = note.textContent!.replace(/\s+/g, ' ').trim();
    expect(said).toContain('Not in these totals: Barangay Synthetic D (85 families). The record of a family chosen in the report changed');
    expect(said).toContain('Open the report and return it for correction, so it can be checked and validated again.');
    expect(said).toContain('The green figures at the top and the SitRep still count it.');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/damage-and-needs/review/d');
    const line = Array.from(printed(el).querySelectorAll('.ps-line')).find((l) => l.textContent!.startsWith('Not in the totals: '));
    expect(line!.textContent).toContain('Barangay Synthetic D (85 families). The record of a family chosen in the report changed');
    expect(line!.textContent).toContain('The SitRep still counts it.');
  });

  it('S14 (26 Dec 2026): the totals name the counted reports that came by phone and that nobody has seen on site, also on paper', async () => {
    const phoned = assessment('d', 'Synthetic D', 'validated', 85);
    phoned.data = { ...phoned.data, method: 'Phone or radio call; Barangay report' };
    const visited = assessment('e', 'Synthetic E', 'validated', 5);
    visited.data = { ...visited.data, method: 'Phone or radio call; Site visit' };
    const totals = sums({ sources: ['a', 'd', 'e'].map((id) => ({ id })) as DamageAggregate['sources'] });
    const { el, settle } = await summary(async () => totals, [...rows, phoned, visited]);
    await settle(() => !!el.querySelector('app-damage-summary') && !!el.querySelector('.linknote'));
    const line = 'Barangay Synthetic D: this report was given by phone or radio and is not seen on site yet. The totals count it.';
    expect(el.querySelector('.linknote')!.textContent).toBe(line);
    expect(Array.from(printed(el).querySelectorAll('.ps-line')).map((l) => l.textContent)).toContain(line);
  });

  it('DMG-2: nothing is said when every validated report counts', async () => {
    const { el, settle } = await summary(async () => sums({ sources: [{ id: 'a' }] as DamageAggregate['sources'] }), rows);
    await settle(() => !!el.querySelector('app-damage-summary'));
    expect(el.querySelector('.linknote')).toBeNull();
  });

  describe('DMG-7 (25 Dec 2026): a total says how many of the counted reports it is without', () => {
    const counts = (known_sum: number | null, unknown_record_count: number) => ({ known_sum, unknown_record_count });
    const none = (['housing', 'infrastructure', 'agriculture', 'livelihood'] as const).map((kind) => ({
      kind,
      known_sum_php: null,
      unknown_record_count: 1,
    }));
    const words = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim();
    const card = (el: HTMLElement, name: string) =>
      Array.from(el.querySelectorAll('app-damage-summary .c')).find((c) => c.querySelector('h2')!.textContent === name)!;

    it('on Families, People and each of the two house counts', async () => {
      const { el, settle } = await summary(
        async () =>
          sums({
            sources: [{ id: 'a' }, { id: 'd' }] as DamageAggregate['sources'],
            families: counts(12, 1),
            people: counts(null, 2),
            houses_total: counts(3, 0),
            houses_partial: counts(1, 1),
          }),
        [...rows, assessment('d', 'Synthetic D', 'validated', null)],
      );
      await settle(() => el.querySelectorAll('app-damage-summary .c').length === 5);
      expect(words(card(el, 'Families affected'))).toContain('12 families');
      expect(words(card(el, 'Families affected'))).toContain('1 report gave no family count · 2 reports gave no people count');
      const houses = Array.from(card(el, 'Houses damaged').querySelectorAll('.pair > div'));
      expect(houses.map((h) => Array.from(h.children).map(words))).toEqual([
        ['Totally', '3'],
        ['Partly', '1', '1 report gave no count'],
      ]);
    });

    it('reads "Not recorded", never 0 or "No report", when the counted reports gave no house count and no amount', async () => {
      const { el, settle } = await summary(
        async () =>
          sums({
            sources: [{ id: 'a' }] as DamageAggregate['sources'],
            families: counts(12, 0),
            people: counts(40, 0),
            houses_total: counts(null, 1),
            houses_partial: counts(null, 1),
            category_estimates: none,
          }),
        [boats(rows[0]), rows[1], rows[2]],
      );
      await settle(() => el.querySelectorAll('app-damage-summary .c').length === 5);
      const houses = words(card(el, 'Houses damaged')),
        cost = card(el, 'Damage cost');
      expect(houses).toContain('Not recorded');
      expect(houses).not.toContain('0 houses');
      expect(houses).not.toContain('No report');
      expect(words(cost)).not.toContain('₱0.00');
      // Only the lost boats have no amount; the other kinds of damage weren't there, as the Review page says it.
      expect(Array.from(cost.querySelectorAll('.costs b')).map(words)).toEqual(['None', 'None', 'None', 'Not recorded']);
      expect(words(el)).toContain('No amount given: Livelihood 1.');
      expect(words(card(el, 'Needs'))).not.toContain('No report');
    });

    it('prints the totals first, each with what it is without, and which barangays are not counted yet', async () => {
      const { el, settle } = await summary(
        async () =>
          sums({
            sources: [{ id: 'a' }] as DamageAggregate['sources'],
            families: counts(12, 0),
            people: counts(null, 1),
            houses_total: counts(3, 0),
            houses_partial: counts(1, 0),
            category_estimates: none.map((c) => (c.kind === 'housing' ? { ...c, known_sum_php: '1500.50', unknown_record_count: 0 } : c)),
          }),
        [boats(rows[0]), rows[1], { ...rows[2], status: 'correction' }],
      );
      await settle(() => !!el.querySelector('app-damage-summary'));
      const sheet = printed(el),
        totals = sheet.querySelector('.ps-section')!;
      expect(Array.from(sheet.querySelectorAll('.ps-head .ps-line')).map(words)).toContain(
        'Only validated reports are counted in the totals: 1 of 4 barangays. Not counted yet: 1 waiting for review (86 families), ' +
          '1 returned for correction (9 families), 1 with no report.',
      );
      expect(totals.querySelector('h2')!.textContent).toBe('Totals');
      expect(Array.from(totals.querySelectorAll('tbody tr')).map((r) => Array.from(r.children).map(words))).toEqual([
        ['Families affected', '12', '–'],
        ['People affected', 'Not recorded', '1 report gave no count'],
        ['Houses totally damaged', '3', '–'],
        ['Houses partly damaged', '1', '–'],
        ['Damage cost', '₱1,500.50', 'Reports without an amount: Livelihood 1'],
      ]);
    });
  });

  describe('P3-7 (26 Dec 2026): a refresh never puts 0 in the place of what was read', () => {
    const green = (el: HTMLElement) => Array.from(el.querySelectorAll('.bfig dd')).map((d) => d.textContent!.trim());
    const press = (el: HTMLElement, selector: string) => el.querySelector<HTMLButtonElement>(selector)!.click();
    const noSignal = async (): Promise<never> => {
      throw new ApiError(0, 'NETWORK', 'Synthetic network error');
    };

    it('on the Summary the last totals stay while it reads and when that fails, with their time; Try again reads them', async () => {
      let answer: () => Promise<DamageAggregate> = async () => sums({ families: { known_sum: 5, unknown_record_count: 0 } });
      const { page, el, settle } = await summary(() => answer(), rows);
      await settle(() => !!el.querySelector('app-damage-summary'));
      expect(green(el)).toEqual(['12', '95', '3']);
      let fail: ((e: unknown) => void) | undefined;
      answer = () => new Promise((_, no) => (fail = no));
      press(el, '[aria-label="Refresh the summary"]');
      await settle(() => !!fail);
      expect(el.querySelector('app-damage-summary')).not.toBeNull();
      expect(green(el)).toEqual(['12', '95', '3']);
      fail!(new ApiError(0, 'NETWORK', 'Synthetic network error'));
      await settle(() => !!el.querySelector('.state.bad'));
      expect(el.querySelector('.state.bad')!.textContent).toMatch(/What you see is from 10 Nov.*, 9:00 AM\./);
      expect(page.aggregate()?.families.known_sum).toBe(5);
      expect(green(el)).toEqual(['12', '95', '3']);
      answer = async () => sums({ families: { known_sum: 7, unknown_record_count: 0 } });
      press(el, '.state.bad button');
      await settle(() => page.aggregate()?.families.known_sum === 7 && !el.querySelector('.state.bad'));
    });

    it('the totals that never came say why, and Try again asks for them', async () => {
      let answer: () => Promise<DamageAggregate> = noSignal;
      const { page, el, settle } = await summary(() => answer(), rows);
      await settle(() => !!el.querySelector('.state.bad'));
      expect(el.querySelector('app-damage-summary')).toBeNull();
      // The reports were read, so the green figures are true.
      expect(green(el)).toEqual(['12', '95', '3']);
      answer = async () => sums({ families: { known_sum: 7, unknown_record_count: 0 } });
      press(el, '.state.bad button');
      await settle(() => page.aggregate()?.families.known_sum === 7);
    });

    it('on the Overview reports that aren’t read are "–", never 0 or "No report"; Refresh is there too and keeps the rows', async () => {
      const read = async () => ({ items: rows, next_cursor: null });
      let list: () => Promise<{ items: DamageAssessment[]; next_cursor: null }> = noSignal;
      TestBed.configureTestingModule({
        providers: [
          disasters,
          provideRouter([]),
          { provide: AccessService, useValue: access(person({ 'Damage & needs': ['View'] }, ['damage-and-needs'])) },
          { provide: DamageApi, useValue: { ...api, list: () => list() } },
        ],
      });
      const f = TestBed.createComponent(DamageBoard),
        el = f.nativeElement as HTMLElement;
      const settle = (ready: () => boolean) => until(ready, () => f.detectChanges());
      await settle(() => !!el.querySelector('.state.bad'));
      expect(green(el)).toEqual(['–', '–', '–']);
      expect(el.querySelectorAll('.tile')).toHaveLength(0);
      expect(el.textContent).not.toMatch(/No report|No assessments for this disaster yet/);
      list = read;
      press(el, '.state.bad button');
      await settle(() => el.querySelectorAll('.tile').length === 4 && !!el.querySelector('.bpanel .kvs'));
      expect(green(el)).toEqual(['12', '95', '3']);
      list = noSignal;
      press(el, '[aria-label="Refresh the reports"]');
      await settle(() => !!el.querySelector('.state.bad'));
      expect(el.querySelector('.state.bad')!.textContent).toMatch(/What you see is from .+ [AP]M\./);
      expect(el.querySelectorAll('.tile')).toHaveLength(4);
      expect(el.querySelectorAll('.list tbody tr')).toHaveLength(3);
      expect(green(el)).toEqual(['12', '95', '3']);
      // Another disaster: the reports on the screen aren't its own, so they go at once.
      await f.componentInstance.pickEvent('other');
      f.detectChanges();
      expect(green(el)).toEqual(['–', '–', '–']);
      expect(el.querySelectorAll('.tile, .list')).toHaveLength(0);
    });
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
  it('matrix G M11: follows the barangay chosen at the top, and says so beside the title', async () => {
    const a = access(person({ 'Damage & needs': ['View'] }, ['damage-and-needs']));
    a.scopeFilter.set('Synthetic A');
    TestBed.configureTestingModule({
      providers: [disasters, provideRouter([]), { provide: AccessService, useValue: a }, { provide: DamageApi, useValue: api }],
    });
    const f = TestBed.createComponent(DamageBoard),
      el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('.tile').length === 1 && !!el.querySelector('.list'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('.tile .tn')!.textContent).toBe('Synthetic A');
    expect(Array.from(el.querySelectorAll('.list tbody th')).map((x) => x.textContent)).toEqual(['Synthetic A']);
    expect(el.querySelector('.banner .snote')!.textContent!.trim()).toBe('Barangay Synthetic A only');
    expect(Array.from(el.querySelectorAll('.bfig dd')).map((d) => d.textContent)).toEqual(['12', '0', '3']);
    a.scopeFilter.set('ALL');
    await until(
      () => el.querySelectorAll('.tile').length === 4,
      () => f.detectChanges(),
    );
    expect(el.querySelector('.banner .snote')).toBeNull();
  });

  it('matrix G O13/N20: keeps the chosen disaster in the address, says when a linked one is not there, and marks ended ones', async () => {
    const event = (id: string, name: string) => ({
      id,
      version: 1,
      name,
      started_on: '2026-12-21',
      source: 's',
      created_at: '',
      updated_at: '',
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DisastersApi,
          useValue: {
            list: async () => ({ items: [{ disaster: { id: 'ada', state: 'completed' } }, { disaster: { id: 'ben', state: 'active' } }] }),
          },
        },
        provideRouter([{ path: '**', component: DamageBoard }]),
        { provide: AccessService, useValue: access(person({ 'Damage & needs': ['View'] }, ['damage-and-needs'])) },
        {
          provide: DamageApi,
          useValue: {
            ...api,
            events: async () => ({ items: [event('ada', 'Typhoon Ada'), event('ben', 'Typhoon Ben')], next_cursor: null }),
            list: async () => ({ items: [], next_cursor: null }),
          },
        },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/damage-and-needs?event=gone', DamageBoard);
    const el = harness.routeNativeElement as HTMLElement;
    const select = () => el.querySelector<HTMLSelectElement>('select[aria-label="Disaster event"]');
    await until(
      () => !!select() && select()!.options.length === 2 && !!el.querySelector('.linknote'),
      () => harness.detectChanges(),
    );
    expect(Array.from(select()!.options).map((o) => o.textContent)).toEqual(['Typhoon Ben', 'Typhoon Ada (ended)']);
    expect(select()!.value).toBe('ben');
    expect(el.querySelector('.linknote')!.textContent).toBe('The disaster in the link isn’t in the list, so Typhoon Ben is shown.');
    select()!.value = 'ada';
    select()!.dispatchEvent(new Event('change'));
    await until(
      () => TestBed.inject(Router).url.includes('event=ada') && !el.querySelector('.linknote'),
      () => harness.detectChanges(),
    );
  });

  const need = (description: string, quantity: string, unit: 'packs' | 'litres', assessment_id: string) => ({
    description,
    quantity,
    unit,
    owner_person_id: 'x',
    proposed_resource_ref: null,
    assessment_id,
    verified: false as const,
  });
  const withNeeds = () =>
    sums({
      needs: [need('Food packs', '6', 'packs', 'a'), need('Food packs', '8', 'packs', 'b'), need('Drinking water', '60', 'litres', 'b')],
    });

  it('matrix G G-DATA-3: the Summary totals each need in its one unit, with the office that hands it out', async () => {
    const { el, settle } = await summary(async () => withNeeds(), rows);
    await settle(() => el.querySelectorAll('app-damage-summary .needs li:not(.off)').length === 2);
    const lines = Array.from(el.querySelectorAll('app-damage-summary .needs li')),
      text = (li: Element, at: string) => li.querySelector(at)!.textContent!.replace(/\s+/g, ' ').trim();
    expect(lines.map((li) => text(li, '.what'))).toEqual(['Drinking water', 'Food packs']);
    expect(lines.map((li) => text(li, 'b'))).toEqual(['60', '14']);
    expect(lines.map((li) => text(li, 'b + small'))).toEqual(['liters', 'packs']);
    expect(text(lines[1], 'div small')).toBe('Handed out by the MSWDO · Synthetic A 6 · Synthetic B 8');
    expect(el.querySelector('app-damage-summary .needs a')!.getAttribute('href')).toBe('/sakuna/damage-and-needs/capture/b');
    // Someone who can't start a relief operation is not offered one; everyone can print.
    expect(el.querySelector('a[href*="next-round"]')).toBeNull();
    expect(Array.from(el.querySelectorAll('.viewrow button')).some((b) => b.textContent!.includes('Print'))).toBe(true);
  });

  it('FI-33: the Summary leads to a relief operation for the disaster, for someone who can start one', async () => {
    const both = person(
      {
        'Damage & needs': ['View', 'Validate assessment', 'Consolidate assessments'],
        'Relief & logistics': ['View', 'Manage relief catalogue'],
      },
      ['damage-and-needs', 'relief-and-logistics'],
    );
    const { el, settle } = await summary(async () => withNeeds(), rows, both);
    await settle(() => !!el.querySelector('a[href*="next-round"]'));
    expect(el.querySelector('a[href*="next-round"]')!.getAttribute('href')).toBe(
      '/sakuna/relief-and-logistics/next-round?kind=disaster&event=ev&plan=1',
    );
    expect(el.querySelector('a[href*="next-round"]')!.textContent!.trim()).toBe('Plan relief for these needs');
  });
});
