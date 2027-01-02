import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { EvacueeProfilingApi, ProfilingSummary } from '../../core/evacuee-profiling-api';
import { ExportButtons, exportError, fileNameOf } from './export-buttons';
import { FamilyProfiling } from './family-profiling';
import { until } from '../../../testing/until';
import { Toasts } from '../../core/toast';

/** Sakuna v2 §4–§5: exports ask the server for the file with the page's filters; nothing is built in the browser. */
function words(el: Node): string {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
const headers = (h: Record<string, string>) => new Headers(h);

afterEach(() => vi.restoreAllMocks());

describe('Sakuna v2 §4 export helpers', () => {
  it('takes the server file name, never a path', () => {
    expect(
      fileNameOf(headers({ 'content-disposition': 'attachment; filename="milagros-sakuna-incident-register-2026-11-09.xlsx"' }), 'x'),
    ).toBe('milagros-sakuna-incident-register-2026-11-09.xlsx');
    expect(fileNameOf(headers({ 'content-disposition': 'attachment; filename="../../evil.xlsx"' }), 'x')).toBe('.._.._evil.xlsx');
    expect(fileNameOf(headers({}), 'fallback.pdf')).toBe('fallback.pdf');
  });
  it('says why an export was refused, in plain words', () => {
    expect(exportError(new ApiError(403, 'EXPORT_NOT_GRANTED', ''))).toContain('Export reports');
    expect(exportError(new ApiError(409, 'EXPORT_TOO_LARGE', '', { rows: 6200, max: 5000 }))).toContain('(6200; the limit is 5000)');
    expect(exportError(new ApiError(403, 'ACTUAL_ACTOR_REQUIRED', ''))).toContain('your own account');
  });
});

describe('Sakuna v2 §4 export buttons', () => {
  function setup(download: ReturnType<typeof vi.fn>) {
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { download } }] });
    const f = TestBed.createComponent(ExportButtons);
    f.componentRef.setInput('dataset', 'incident-register');
    f.componentRef.setInput('query', { source: 'resident', phase: '', barangay_id: 'b-tawad', from: undefined });
    f.componentRef.setInput('label', 'Export this list');
    f.detectChanges();
    return f;
  }
  it('sends the page filters and the format, saves the file and shows the row count', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const download = vi.fn().mockResolvedValue({
      blob: new Blob(['x']),
      headers: headers({
        'content-disposition': 'attachment; filename="milagros-sakuna-incident-register-2026-11-09.xlsx"',
        'x-export-rows': '12',
      }),
    });
    const f = setup(download);
    (f.nativeElement.querySelectorAll('button')[0] as HTMLButtonElement).click();
    await until(
      () => !!f.componentInstance.done(),
      () => f.detectChanges(),
    );
    expect(download).toHaveBeenCalledWith('/staff/sakuna-exports/incident-register', {
      query: { source: 'resident', barangay_id: 'b-tawad', format: 'xlsx' },
    });
    expect(click).toHaveBeenCalled();
    expect(words(f.nativeElement)).toContain('Downloaded milagros-sakuna-incident-register-2026-11-09.xlsx · 12 rows.');
    const toasts = TestBed.inject(Toasts);
    expect(toasts.list().map((x) => x.text)).toEqual(['Downloaded milagros-sakuna-incident-register-2026-11-09.xlsx · 12 rows.']);
    toasts.clear();
  });
  it('shows "Preparing" while it waits, then the refusal, and keeps the buttons usable', async () => {
    let reject!: (e: unknown) => void;
    const f = setup(vi.fn().mockReturnValue(new Promise((_r, j) => (reject = j))));
    (f.nativeElement.querySelectorAll('button')[1] as HTMLButtonElement).click();
    f.detectChanges();
    expect(words(f.nativeElement)).toContain('Preparing PDF…');
    reject(new ApiError(409, 'EXPORT_TOO_LARGE', '', { rows: 5200, max: 5000 }));
    await until(
      () => !!f.componentInstance.error(),
      () => f.detectChanges(),
    );
    expect(words(f.nativeElement)).toContain('Too many rows to export (5200; the limit is 5000)');
    expect((f.nativeElement.querySelectorAll('button')[1] as HTMLButtonElement).disabled).toBe(false);
  });
});

const SUMMARY = (over: Partial<ProfilingSummary> = {}): ProfilingSummary => ({
  centre: { id: 'c1', name: 'Sample center A (test only)', barangay: 'Bacolod' },
  as_of: '2026-11-09',
  timezone: 'Asia/Manila',
  families: 2,
  people: 5,
  withheld_families: 0,
  withheld_people: 0,
  rows: { template_rows: 30, rows_needed: 5, rows_added: 0 },
  rooms: [{ room_id: 'r1', label: 'Sample room 1', people: 5 }],
  distribution: {
    infant_0_6m: { male: 0, female: 0 },
    toddler_7m_2y: { male: 1, female: 0 },
    preschool_3_5: { male: 0, female: 1 },
    school_6_12: { male: 0, female: 0 },
    teen_13_17: { male: 0, female: 0 },
    adult_18_59: { male: 1, female: 1 },
    senior_60_plus: { male: 0, female: 0 },
    not_classified: { unknown_birthdate: 1, unknown_sex: 0 },
  },
  template_differences: [
    { code: 'MALE_7_11_MONTHS_UNCOUNTED', people: 1 },
    { code: 'MALE_AGE_3_COUNTED_TWICE', people: 0 },
    { code: 'FEMALE_AGE_2_UNCOUNTED', people: 0 },
    { code: 'SEX_WITHOUT_BIRTHDATE_COUNTED_SENIOR', people: 1 },
  ],
  data_gaps: {
    member_name_unplaced: 3,
    missing_birthdate: 1,
    invalid_or_future_birthdate: 0,
    missing_sex: 0,
    flags_without_sex: 0,
    missing_place_of_birth: 5,
  },
  export: { allowed: true, needs_partial_confirmation: false, reasons: [] },
  ...over,
});

describe('Sakuna v2 §5 Evacuee family profiling', () => {
  const person = (actions: string[]): Person => ({
    id: 'p',
    name: 'Synthetic staff',
    role: 'x',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': actions } } },
  });
  function setup(api: Partial<EvacueeProfilingApi>, actions = ['View', 'View evacuee needs', 'Export reports']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: EvacueeProfilingApi, useValue: api },
        { provide: AccessService, useValue: { current: signal(person(actions)), tabs: signal([]), barangaysFor: () => null } },
      ],
    });
    const f = TestBed.createComponent(FamilyProfiling);
    f.detectChanges();
    return f;
  }
  const centres = vi.fn().mockResolvedValue({
    items: [
      {
        centre_id: 'c1',
        name: 'Sample center A (test only)',
        barangay: 'Bacolod',
        present_people: 5,
        present_families: 2,
        can_export: true,
        reasons: [],
      },
    ],
  });

  it("shows the counts, the template bands, the template's own differences and the gaps before download, then downloads", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const exp = vi.fn().mockResolvedValue({
      blob: new Blob(['x']),
      headers: headers({
        'content-disposition': 'attachment; filename="milagros-pre-disaster-profile-sample-centre-a-2026-11-09.xlsx"',
        'x-export-rows': '5',
        'x-export-families': '2',
        'x-export-partial': 'false',
      }),
    });
    const summary = vi.fn().mockResolvedValue(SUMMARY());
    const f = setup({ centres, summary, export: exp });
    await until(
      () => !!f.nativeElement.querySelector('input[type=radio]'),
      () => f.detectChanges(),
    );
    (f.nativeElement.querySelector('input[type=radio]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await until(
      () => !!f.componentInstance.summary(),
      () => f.detectChanges(),
    );
    const t = words(f.nativeElement);
    // A card for each age group (Kim, 16 Dec 2026); the cards and the people in no group add up to everyone.
    expect(t).toContain('5 people in 2 families Male 2 Female 2');
    expect(t).toContain('1 Toddlers 7 months–2 years 1 male 0 female');
    expect(t).toContain('2 Adults 18–59 years 1 male 1 female');
    expect(t).toContain('0 Infants 0–6 months No one');
    const cards = Array.from(f.nativeElement.querySelectorAll('.ages .n')) as HTMLElement[];
    expect(cards.length).toBe(8);
    expect(cards.reduce((n, c) => n + Number(c.textContent), 0)).toBe(5);
    expect(t).toContain('Sample room 1: 5');
    expect(t).toContain('Boys aged 7–11 months: the template counts them in no age band. 1 person');
    expect(t).not.toContain('Boys aged 3');
    // One short list of what stays blank, the most people first (Kim, 16 Dec 2026).
    expect(t).toContain(
      'Missing details People whose details stay blank in the file. Place of birth 5 of 5 Last and first name 3 of 5 Date of birth 1 of 5',
    );
    expect(t).toContain('1 Not in a group No date of birth on record');
    expect(f.nativeElement.querySelector('.banner')!.textContent).toContain('Download Excel');
    expect(t).toContain("Fixing the form is the LGU's decision.");
    // Choosing a room reads the summary for that room.
    const room = f.nativeElement.querySelector('select') as HTMLSelectElement;
    room.value = 'r1';
    room.dispatchEvent(new Event('change'));
    await until(
      () => summary.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(summary.mock.calls[1].slice(0, 2)).toEqual(['c1', 'r1']);
    await until(
      () => !!f.componentInstance.summary(),
      () => f.detectChanges(),
    );
    (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((b) => b.textContent!.includes('Download Excel'))!
      .click();
    await until(
      () => !!f.componentInstance.done(),
      () => f.detectChanges(),
    );
    expect(exp).toHaveBeenCalledWith('c1', 'r1', false);
    expect(click).toHaveBeenCalled();
    expect(words(f.nativeElement)).toContain(
      'Downloaded milagros-pre-disaster-profile-sample-centre-a-2026-11-09.xlsx: 5 people in 2 families.',
    );
  });

  it('keeps those who prefer not to say with the ones not recorded yet, says how many of each, and adds nobody to female (2 Jan 2027)', async () => {
    const open = async (not_classified: ProfilingSummary['distribution']['not_classified']) => {
      TestBed.resetTestingModule();
      const f = setup({
        centres,
        summary: vi.fn().mockResolvedValue(SUMMARY({ distribution: { ...SUMMARY().distribution, not_classified } })),
      });
      await until(
        () => !!f.nativeElement.querySelector('input[type=radio]'),
        () => f.detectChanges(),
      );
      (f.nativeElement.querySelector('input[type=radio]') as HTMLInputElement).dispatchEvent(new Event('change'));
      await until(
        () => !!f.componentInstance.summary(),
        () => f.detectChanges(),
      );
      return words(f.nativeElement);
    };
    const t = await open({ unknown_birthdate: 1, unknown_sex: 3, prefer_not_to_say: 1 });
    expect(t).toContain('Male 2 Female 2');
    expect(t).toContain('4 Not in a group 1 with no date of birth, 3 with sex not stated');
    // The line names its own figure: Missing details also counts who has no date of birth either, so its number for Sex can be higher.
    expect(t).toContain('Of the 3 whose sex is not stated: 2 not recorded yet, 1 prefers not to say.');
    // Only one of the two: the part with nobody in it is left out.
    const only = (unknown_sex: number, prefer_not_to_say: number) => open({ unknown_birthdate: 0, unknown_sex, prefer_not_to_say });
    expect(await only(1, 1)).toContain('The 1 whose sex is not stated: prefers not to say.');
    expect(await only(2, 2)).toContain('The 2 whose sex is not stated: prefer not to say.');
    expect(await only(2, 0)).toContain('The 2 whose sex is not stated: not recorded yet.');
    // Everyone is male or female: nothing to explain.
    expect(await open({ unknown_birthdate: 1, unknown_sex: 0 })).not.toContain('whose sex is not stated');
  });

  it('a partial file needs an explicit yes, and is asked for with accept_partial', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const exp = vi.fn().mockResolvedValue({
      blob: new Blob(['x']),
      headers: headers({
        'content-disposition': 'attachment; filename="milagros-pre-disaster-profile-a-partial-2026-11-09.xlsx"',
        'x-export-partial': 'true',
      }),
    });
    const f = setup({
      centres,
      summary: vi.fn().mockResolvedValue(
        SUMMARY({
          withheld_families: 1,
          withheld_people: 3,
          export: { allowed: false, needs_partial_confirmation: true, reasons: ['PROFILING_SCOPE_INCOMPLETE'] },
        }),
      ),
      export: exp,
    });
    await until(
      () => !!f.nativeElement.querySelector('input[type=radio]'),
      () => f.detectChanges(),
    );
    (f.nativeElement.querySelector('input[type=radio]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await until(
      () => !!f.componentInstance.summary(),
      () => f.detectChanges(),
    );
    const btn = () =>
      (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent!.includes('Download Excel'),
      )!;
    expect(btn().disabled).toBe(true);
    expect(words(f.nativeElement)).toContain('leaves out 1 family outside my barangays');
    const box = f.nativeElement.querySelector('.tick input') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    f.detectChanges();
    btn().click();
    await until(
      () => !!f.componentInstance.done(),
      () => f.detectChanges(),
    );
    expect(exp).toHaveBeenCalledWith('c1', null, true);
    expect(words(f.nativeElement)).toContain('partial (families outside your barangays are left out)');
  });

  it('without Export reports the summary is shown but there is no download, and the page says who can', async () => {
    const exp = vi.fn();
    const f = setup(
      {
        centres,
        summary: vi
          .fn()
          .mockResolvedValue(SUMMARY({ export: { allowed: false, needs_partial_confirmation: false, reasons: ['EXPORT_NOT_GRANTED'] } })),
        export: exp,
      },
      ['View', 'View evacuee needs'],
    );
    await until(
      () => !!f.nativeElement.querySelector('input[type=radio]'),
      () => f.detectChanges(),
    );
    (f.nativeElement.querySelector('input[type=radio]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await until(
      () => !!f.componentInstance.summary(),
      () => f.detectChanges(),
    );
    expect(words(f.nativeElement)).toContain(
      'You can see this list, but not download or print it, because it has personal details. Who can download it for you: the MDRRMO.',
    );
    // 28 Dec 2026: the page names who can, instead of saying that it is somebody's decision.
    expect(words(f.nativeElement)).not.toContain('LGU decision');
    expect(
      (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).some((b) => b.textContent!.includes('Download')),
    ).toBe(false);
  });

  it("when no one in the person's scope is present it says so plainly, with no partial tick and no download (QA follow-up)", async () => {
    const exp = vi.fn();
    const empty = SUMMARY({
      families: 0,
      people: 0,
      withheld_families: 1,
      withheld_people: 1,
      export: { allowed: false, needs_partial_confirmation: true, reasons: ['PROFILING_EMPTY', 'PROFILING_SCOPE_INCOMPLETE'] },
    });
    const f = setup({ centres, summary: vi.fn().mockResolvedValue(empty), export: exp });
    await until(
      () => !!f.nativeElement.querySelector('input[type=radio]'),
      () => f.detectChanges(),
    );
    (f.nativeElement.querySelector('input[type=radio]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await until(
      () => !!f.componentInstance.summary(),
      () => f.detectChanges(),
    );
    const note = f.nativeElement.querySelector('section[aria-labelledby="fp-s"] .note')!.textContent!.replace(/\s+/g, ' ').trim();
    expect(note).toBe(
      'No one from your barangays is recorded present here; the 1 family there is from outside your barangays. There is nothing to export.',
    );
    expect(f.nativeElement.querySelector('.ages')).toBeNull();
    expect(f.nativeElement.querySelector('.tick')).toBeNull();
    expect(
      (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).some((b) => b.textContent!.includes('Download')),
    ).toBe(false);
    expect(exp).not.toHaveBeenCalled();
  });

  it('a person with no evacuation office is told so instead of an empty list', async () => {
    const f = setup({ centres: vi.fn().mockRejectedValue(new ApiError(403, 'EVAC_OFFICE_UNASSIGNED', '')) });
    await until(
      () => !!f.componentInstance.centresError(),
      () => f.detectChanges(),
    );
    expect(words(f.nativeElement)).toContain('Family profiling is not available to you: no evacuation office is assigned to you.');
  });
  it('edge matrix I46 (24 Dec 2026): a refusal this page has no words for is said in the portal’s words, never as a code', async () => {
    const f = setup({ centres: vi.fn().mockRejectedValue(new ApiError(403, 'MISSING_ACTION', 'Missing action')) });
    await until(
      () => !!f.componentInstance.centresError(),
      () => f.detectChanges(),
    );
    expect(f.componentInstance.centresError()).toMatch(/^Family profiling is not available to you\. \S/);
    expect(words(f.nativeElement)).not.toContain('MISSING_ACTION');
    expect(f.componentInstance.reasonsText(['SOME_FUTURE_CODE'])).toBe('not allowed for you here');
  });
});

describe('Edge matrix M5 (24 Dec 2026): the profiling chooser keeps to the person’s barangays', () => {
  it('offers only the centers of the barangays in scope, and follows the header choice', async () => {
    const scope = signal<string[] | null>(['Tawad']);
    const person: Person = {
      id: 'p',
      name: 'Synthetic staff',
      role: 'x',
      superAdmin: false,
      scope: ['Tawad'],
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View', 'View evacuee needs'] } } },
    };
    const centre = (centre_id: string, name: string, barangay: string) => ({
      centre_id,
      name,
      barangay,
      present_people: 1,
      present_families: 1,
      can_export: false,
      reasons: [],
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: EvacueeProfilingApi,
          useValue: {
            centres: vi.fn().mockResolvedValue({
              items: [centre('c1', 'Sample Tawad center', 'Tawad'), centre('c2', 'Sample Matanglad center (test only)', 'Matanglad')],
            }),
            summary: vi.fn().mockReturnValue(new Promise(() => {})),
          },
        },
        { provide: AccessService, useValue: { current: signal(person), tabs: signal([]), barangaysFor: () => scope() } },
      ],
    });
    const f = TestBed.createComponent(FamilyProfiling),
      text = () => (f.nativeElement as HTMLElement).textContent ?? '';
    await until(
      () => text().includes('Sample Tawad center'),
      () => f.detectChanges(),
    );
    expect(text()).not.toContain('Sample Matanglad center');
    expect(f.componentInstance.centres().map((c) => c.centre_id)).toEqual(['c1']);
    scope.set(null);
    await until(
      () => text().includes('Sample Matanglad center'),
      () => f.detectChanges(),
    );
    f.componentInstance.pick('c2');
    scope.set(['Tawad']);
    await until(
      () => !text().includes('Sample Matanglad center') && f.componentInstance.centreId() === null,
      () => f.detectChanges(),
    );
  });
});
