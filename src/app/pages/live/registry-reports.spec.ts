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
