import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { RegistryApi } from '../../core/registry-api';
import { Toasts } from '../../core/toast';
import { RegistryReports } from './registry-reports';

// Esperanza's registry reports and "New resident" (Kim, 24 Nov 2026). Synthetic people only.
const exporter: Person = {
  id: 'synthetic-mpdc',
  name: 'Synthetic Planner',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: 'lgu',
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Export', 'Edit'] } } },
};
const viewer: Person = {
  ...exporter,
  id: 'synthetic-viewer',
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } },
};

function setup<T>(cmp: Type<T>, who: Person, api: Partial<RegistryApi>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal(who), scopeFilter: signal('ALL') } },
      { provide: RegistryApi, useValue: api },
    ],
  });
  const f = TestBed.createComponent(cmp);
  f.detectChanges();
  return f;
}
const settle = async (f: { detectChanges: () => void }) => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  f.detectChanges();
};
const button = (el: HTMLElement, text: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === text)!;

describe('Registry reports (Esperanza)', () => {
  afterEach(() => {
    TestBed.inject(Toasts).clear();
    vi.restoreAllMocks();
  });

  it('shows residents by age and sex as cards on the screen; an age group it does not know stays a table', async () => {
    const report = (first: string) => ({
      title: 'POPULATION SUMMARY',
      office: null,
      subOffice: null,
      period: 'As of today',
      summary: [],
      signatures: [],
      sections: [
        {
          title: 'Residents by age and sex',
          columns: ['Age group', 'Male', 'Female', 'Sex not recorded', 'Total'],
          rows: [
            [first, 0, 0, 0, 0],
            ['31-59', 5, 4, 0, 9],
            ['60 and over', 0, 1, 0, 1],
            ['Age not recorded', 0, 0, 2, 2],
          ],
          total: ['Total', 5, 5, 2, 12],
        },
      ],
    });
    const population = vi.fn().mockResolvedValueOnce(report('0-5')).mockResolvedValueOnce(report('0-9'));
    const f = setup(RegistryReports, exporter, { population } as unknown as Partial<RegistryApi>);
    const el = f.nativeElement as HTMLElement;
    button(el, 'Preview').click();
    await settle(f);
    const words = (x: Element) => x.textContent!.replace(/\s+/g, ' ').trim();
    expect(Array.from(el.querySelectorAll('.ages li')).map(words)).toEqual([
      '0 Under 6 0–5 years No one',
      '9 Adults 31–59 years 5 male 4 female',
      '1 Seniors 60 and over 0 male 1 female',
      '2 No age No birth date 2 not stated',
    ]);
    expect(words(el.querySelector('.who')!)).toBe('12residents inthe registry Male 5Female 5');
    expect(el.querySelector('.paper table')).toBeNull();
    button(el, 'Preview').click();
    await settle(f);
    expect(el.querySelector('.ages')).toBeNull();
    expect(el.querySelector('.paper table')!.textContent).toContain('0-9');
  });

  it('2 Jan 2027: "Not stated" holds the not recorded ones and the ones who prefer not to say, also in an older server’s words', async () => {
    const report = (column: string, note: string) => ({
      title: 'POPULATION SUMMARY',
      office: null,
      subOffice: null,
      period: 'As of today',
      summary: [],
      signatures: [],
      sections: [
        {
          title: 'Residents by age and sex',
          columns: ['Age group', 'Male', 'Female', column, 'Total'],
          rows: [['31-59', 5, 4, 7, 16]],
          total: ['Total', 5, 4, 7, 16],
          ...(note ? { note } : {}),
        },
        {
          title: 'Residents by barangay',
          columns: ['Barangay', 'Male', 'Female', column, 'Total', 'Households'],
          rows: [['Tawad', 5, 4, 7, 16, 3]],
          total: ['Total', 5, 4, 7, 16, 3],
          ...(note ? { note } : {}),
        },
      ],
    });
    const line = 'Not stated: 5 not recorded yet, 2 prefer not to say.';
    const population = vi.fn().mockResolvedValueOnce(report('Not stated', line)).mockResolvedValueOnce(report('Sex not recorded', ''));
    const f = setup(RegistryReports, exporter, { population } as unknown as Partial<RegistryApi>);
    const el = f.nativeElement as HTMLElement;
    const words = (x: Element) => x.textContent!.replace(/\s+/g, ' ').trim();
    const heads = () => Array.from(el.querySelectorAll('.paper th')).map(words);
    for (const notes of [[line, line], []]) {
      button(el, 'Preview').click();
      await settle(f);
      expect(Array.from(el.querySelectorAll('.ages li')).map(words)).toEqual(['16 Adults 31–59 years 5 male 4 female 7 not stated']);
      expect(heads()).toEqual(['Barangay', 'Male', 'Female', 'Not stated', 'Total', 'Households']);
      expect(Array.from(el.querySelectorAll('.nt')).map(words)).toEqual(notes);
    }
  });

  it('a download of one report leaves the buttons of the other alone (tester, 28 Dec 2026)', async () => {
    const reportFile = vi.fn().mockReturnValue(new Promise(() => {}));
    const f = setup(RegistryReports, exporter, { reportFile } as unknown as Partial<RegistryApi>);
    const el = f.nativeElement as HTMLElement;
    const grey = (id: string) =>
      Array.from(el.querySelectorAll<HTMLButtonElement>(`section[aria-labelledby="${id}"] .wrap button`)).map((b) => b.disabled);
    button(el, 'Download Excel').click();
    await settle(f);
    expect(reportFile).toHaveBeenCalledTimes(1);
    expect(grey('ps-h')).toEqual([true, true, true]);
    expect(grey('pc-h')).toEqual([false, false, false]);
  });

  it('previews the Population Summary with the signature names and downloads the PDF', async () => {
    const population = vi.fn().mockResolvedValue({
      title: 'POPULATION SUMMARY',
      office: null,
      subOffice: null,
      period: 'As of November 24, 2026',
      summary: ['As of November 24, 2026, the Municipality of Milagros has 3 residents in the registry.'],
      sections: [
        {
          title: 'Households and families',
          columns: ['Item', 'Number'],
          rows: [
            ['Households', 2],
            ['Families', 2],
          ],
        },
      ],
      signatures: [{ label: 'Prepared by:', name: 'Synthetic Planner', position: 'Records Officer' }],
    });
    const reportFile = vi.fn().mockResolvedValue({
      blob: new Blob(['%PDF']),
      headers: new Headers({ 'content-disposition': 'attachment; filename="population-summary_all-barangays_2026-11-24.pdf"' }),
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const f = setup(RegistryReports, exporter, { population, reportFile });
    const el = f.nativeElement as HTMLElement;
    button(el, 'Preview').click();
    await settle(f);
    expect(population.mock.calls[0][0]).toMatchObject({ prepared_by: 'Synthetic Planner' });
    expect(el.textContent).toContain('POPULATION SUMMARY');
    expect(el.textContent).toContain('3 residents in the registry');
    expect(el.querySelector('.sigs')!.textContent).toContain('Records Officer');
    button(el, 'Download PDF').click();
    await settle(f);
    expect(reportFile).toHaveBeenCalledWith('population-summary', 'pdf', expect.objectContaining({ prepared_by: 'Synthetic Planner' }));
    expect(el.textContent).toContain('Downloaded population-summary_all-barangays_2026-11-24.pdf.');
    // Owner, 26 Nov 2026: and a toast in the lower right.
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((x) => [x.tone, x.text]),
    ).toEqual([['success', 'Downloaded population-summary_all-barangays_2026-11-24.pdf.']]);
  });

  it('says so to someone without Export on the registry', () => {
    const f = setup(RegistryReports, viewer, {});
    expect((f.nativeElement as HTMLElement).textContent).toContain('does not include exporting the resident registry');
  });
});
