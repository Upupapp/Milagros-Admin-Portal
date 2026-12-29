import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RegistryApi } from '../../core/registry-api';
import { Toasts } from '../../core/toast';
import { ResidentRequestsCard } from './resident-requests';

// A resident's previous Dokyu and Tulong applications on their record (admin side, Kim 24 Nov 2026). Synthetic data.
const item = (over: object) => ({
  id: 'r-1',
  reference_no: 'TUL-2026-0001',
  kind: 'tulong',
  service: 'Medical Assistance',
  status: 'Released',
  submitted_at: '2026-03-01T00:00:00.000Z',
  closed_at: '2026-03-05T00:00:00.000Z',
  source: 'Mobile App',
  amount_centavos: 250000,
  name_in_file: null,
  version: 1,
  ...over,
});

async function render(api: Partial<RegistryApi>) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: RegistryApi, useValue: api }] });
  const f = TestBed.createComponent(ResidentRequestsCard);
  f.componentRef.setInput('accountId', 'acc-1');
  f.detectChanges();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  f.detectChanges();
  return f;
}

describe('a resident’s Dokyu and Tulong on their record', () => {
  it('lists their requests and past imported records, with the assistance released in all', async () => {
    const residentRequests = vi.fn().mockResolvedValue({
      items: [
        item({}),
        item({
          id: 'r-2',
          reference_no: 'DOK-2026-0009',
          kind: 'dokyu',
          service: 'Barangay Clearance',
          status: 'Completed',
          amount_centavos: null,
        }),
        item({ id: 'r-3', reference_no: 'IMP-2026-0002-2', source: 'Imported', service: 'Burial Assistance', amount_centavos: 300000 }),
      ],
      possible: [],
      released_centavos: 550000,
      withheld: [],
    });
    const f = await render({ residentRequests });
    const el = f.nativeElement as HTMLElement;
    expect(residentRequests).toHaveBeenCalledWith('acc-1');
    expect(el.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(el.textContent).toContain('Assistance released in all: ₱5,500.00');
    expect(el.querySelector('a[href="/requests/dokyu/r-2"]')!.textContent).toContain('DOK-2026-0009');
    const imported = Array.from(el.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes('IMP-2026-0002-2'))!;
    expect(imported.textContent).toContain('Imported');
  });

  it('offers to link a past record that may be theirs, and names what the access leaves out', async () => {
    const residentRequests = vi
      .fn()
      .mockResolvedValueOnce({
        items: [],
        possible: [
          item({ id: 'p-1', reference_no: 'IMP-2026-0003-4', source: 'Imported', name_in_file: 'Synthetic Sample Resident', version: 2 }),
        ],
        released_centavos: 0,
        withheld: ['dokyu'],
      })
      .mockResolvedValueOnce({
        items: [item({ id: 'p-1', source: 'Imported' })],
        possible: [],
        released_centavos: 250000,
        withheld: ['dokyu'],
      });
    const linkPastRecord = vi.fn().mockResolvedValue({});
    const f = await render({ residentRequests, linkPastRecord });
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('No Dokyu requests or Tulong applications yet.');
    expect(el.textContent).toContain('Not shown: Dokyu requests, which your access does not include.');
    expect(el.textContent).toContain('Name in the file: Synthetic Sample Resident');
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Link to this resident'))!
      .click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    f.detectChanges();
    expect(linkPastRecord).toHaveBeenCalledWith('p-1', 'acc-1', 2);
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['IMP-2026-0003-4 is linked to this resident now.']);
    expect(el.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});
