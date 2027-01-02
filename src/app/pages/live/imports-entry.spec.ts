import { RegistryApi } from '../../core/registry-api';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { Import, ImportsApi } from '../../core/imports-api';
import { ResidentsApi } from '../../core/residents-api';
import { RequestDetail, ServicesApi } from '../../core/services-api';
import { IMPORT_KINDS, importGuard } from './import-kinds';
import { ImportedRecord } from './imported-record';
import { ImportsPage } from './imports-page';
import { DokyuQueueBoard } from '../board/dokyu-queue-board';
import { LiveResidentRegistry } from './resident-registry';

/** Synthetic people and records only. */
const person = (tabs: Person['tabs'], superAdmin = false): Person => ({
  id: 'syn',
  name: 'Synthetic staff',
  role: 'Synthetic',
  superAdmin,
  scope: 'lgu',
  tabs,
});
const importer = person({
  residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Import residents'] } },
  tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Process', 'Import past records'] } },
});
const reader = person({
  residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } },
  tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Process'] } },
});
const access = (p: Person) => ({
  provide: AccessService,
  useValue: { current: signal(p), signedIn: signal(p), scopeFilter: signal('ALL'), viewingAs: signal(false) },
});
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');
const filter = (el: HTMLElement, label: string) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('button.filter')).find((b) => b.textContent!.trim() === label);
const imp = (over: Partial<Import> = {}): Import => ({
  id: 'imp-1',
  ref: 'IMP-2026-0001',
  kind: 'residents',
  kind_label: 'Resident registry',
  filename: 'synthetic-households.xlsx',
  columns: [],
  status: 'finished',
  mapping: { fields: {} },
  counts: { created: 12, linked: 0, duplicate: 3, failed: 1, skipped: 0 },
  created_by: 'Synthetic staff',
  created_at: '2026-11-20T01:00:00Z',
  finished_at: '2026-11-20T01:05:00Z',
  finished_by: 'Synthetic staff',
  finish_note: null,
  undone_at: null,
  undone_by: null,
  undone_reason: null,
  undo_kept: [],
  version: 2,
  ...over,
});

describe('Historical imports: entry points, guard and labels', () => {
  afterEach(() => vi.restoreAllMocks());

  it("opens each area's imports only for people with its import action", () => {
    const run = (p: Person, area: string) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter([]), access(p)] });
      const route = { data: { area } } as unknown as ActivatedRouteSnapshot;
      const out = TestBed.runInInjectionContext(() => importGuard(route, {} as RouterStateSnapshot));
      return out instanceof UrlTree ? TestBed.inject(Router).serializeUrl(out) : out;
    };
    expect(run(importer, 'residents')).toBe(true);
    expect(run(importer, 'tulong')).toBe(true);
    expect(run(importer, 'sakuna')).toBe('/no-access');
    expect(run(reader, 'residents')).toBe('/no-access');
    expect(run(reader, 'tulong')).toBe('/no-access');
    expect(
      run(person({ sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Import records'] } } }), 'sakuna'),
    ).toBe(true);
    expect(run(person({}, true), 'sakuna')).toBe(true);
  });

  it("lists an area's past imports with their counts and state, one kind at a time on Sakuna", async () => {
    const list = vi.fn().mockResolvedValue({ items: [imp()], next_cursor: null });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'residents/imports', component: ImportsPage, data: { area: 'residents', view: 'list' } },
          { path: 'sakuna/imports', component: ImportsPage, data: { area: 'sakuna', view: 'list' } },
        ]),
        access(person({}, true)),
        { provide: ImportsApi, useValue: { list } },
      ],
    });
    const h = await RouterTestingHarness.create('/residents/imports');
    const el = h.routeNativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('tbody tr'),
      () => h.detectChanges(),
    );
    expect(list).toHaveBeenLastCalledWith({ kind: 'residents', cursor: null, limit: 20 });
    expect(text(el.querySelector('tbody tr')!)).toContain('IMP-2026-0001');
    expect(text(el.querySelector('tbody tr')!)).toContain('12 added · 3 already in the system · 1 needs fixing');
    // UI review FE-15: State is a pill, then when and by whom.
    expect(el.querySelector('tbody tr .pill')!.textContent).toBe('Finished');
    expect(text(el.querySelector('tbody tr')!)).toContain('20 Nov 2026');
    expect(el.querySelector('a[href="/residents/imports/imp-1"]')).toBeTruthy();
    // New import is a banner action, and the back link sits above the banner as on a request page.
    expect(el.querySelector('.banner a[href="/residents/imports/new"]')!.textContent!.trim()).toBe('New import');
    expect(el.querySelector('a.back[href="/residents/resident-registry"]')).toBeTruthy();

    await h.navigateByUrl('/sakuna/imports');
    const s = h.routeNativeElement as HTMLElement;
    await until(
      () => list.mock.calls.some((c) => c[0].kind === 'disasters') && !!s.querySelector('button.filter .n'),
      () => h.detectChanges(),
    );
    // QA (1 Dec 2026): each kind's button says how many imports it has, so the other kinds are not hidden.
    expect(Array.from(s.querySelectorAll('button.filter')).map((b) => b.textContent!.trim())).toEqual([
      'Past disasters (1)',
      'Past incident reports (1)',
      'Evacuee list from the Pre-Disaster Profile form (1)',
    ]);
    filter(s, 'Evacuee list from the Pre-Disaster Profile form (1)')!.click();
    await until(
      () => list.mock.calls.some((c) => c[0].kind === 'evacuees'),
      () => h.detectChanges(),
    );
    expect(s.querySelector('a[href="/sakuna/imports/new?kind=evacuees"]')).toBeTruthy();
    // Edge matrix O7 (25 Dec 2026): the kind is in the address, so a reload keeps it; the menu's own link starts over.
    const router = TestBed.inject(Router);
    await until(
      () => router.url === '/sakuna/imports?kind=evacuees',
      () => h.detectChanges(),
    );
    await h.navigateByUrl('/sakuna/imports');
    await until(
      () => !!s.querySelector('a[href="/sakuna/imports/new?kind=disasters"]'),
      () => h.detectChanges(),
    );
    expect(router.url).toBe('/sakuna/imports');
  });

  it('resident registry: Import residents for importers only; an Imported filter and chip', async () => {
    const people = vi.fn().mockResolvedValue({
      items: [
        {
          key: 'r:a-1',
          kind: 'resident',
          account_id: 'a-1',
          household_id: null,
          resident_no: 'R-0001',
          name: 'Rosa Sample',
          last_name: 'Sample',
          first_name: 'Rosa',
          sex: null,
          age: null,
          birthdate: null,
          barangay: 'Tawad',
          purok: null,
          household: null,
          relationship: null,
          sectors: [],
          status: 'Unverified',
          life: 'living',
          imported: true,
        },
        {
          key: 'r:a-2',
          kind: 'resident',
          account_id: 'a-2',
          household_id: null,
          resident_no: 'R-0002',
          name: 'Ben Sample',
          last_name: 'Sample',
          first_name: 'Ben',
          sex: null,
          age: null,
          birthdate: null,
          barangay: 'Tawad',
          purok: null,
          household: null,
          relationship: null,
          sectors: [],
          status: 'Verified',
          life: 'living',
          imported: false,
        },
      ],
      total: 2,
      counts: { residents: 2, members: 0 },
      as_of: '2026-11-24',
    });
    TestBed.configureTestingModule({
      providers: [provideRouter([]), access(importer), { provide: RegistryApi, useValue: { people } }],
    });
    const f = TestBed.createComponent(LiveResidentRegistry);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('.pc').length === 2,
      () => f.detectChanges(),
    );
    expect(el.querySelector('a[href="/residents/imports"]')!.textContent!.trim()).toBe('Import residents');
    // The split page (Residents board): the first card is selected, and its panel says whether it came from a file.
    const imported = () =>
      text(
        Array.from(el.querySelectorAll('.panel .facts div'))
          .find((d) => d.querySelector('dt')!.textContent === 'Imported')!
          .querySelector('dd')!,
      ).trim();
    expect(imported()).toBe('Yes, brought in from a file');
    el.querySelectorAll<HTMLButtonElement>('.pc')[1].click();
    f.detectChanges();
    expect(imported()).toBe('No');
    expect(people.mock.calls[0][0].imported).toBeUndefined();
    filter(el, 'Imported')!.click();
    await until(
      () => people.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(people.mock.calls[1][0]).toMatchObject({ imported: 'true' });

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([]), access(reader), { provide: RegistryApi, useValue: { people } }] });
    const g = TestBed.createComponent(LiveResidentRegistry);
    g.detectChanges();
    await g.whenStable();
    expect((g.nativeElement as HTMLElement).querySelector('a[href="/residents/imports"]')).toBeNull();
  });

  it('Tulong applications: Import past records for importers; an Imported chip and a Source filter', async () => {
    const requests = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'r-1',
          reference_no: 'IMP-2026-0001-4',
          kind: 'tulong',
          applicant_name: 'Sample, Ana',
          type_name: 'Medical AICS',
          barangay: 'Tawad',
          submitted_at: '2024-03-08T00:00:00Z',
          status: 'Released',
          source: 'Imported',
          can_work: false,
        },
        {
          id: 'r-2',
          reference_no: 'TUL-2026-0002',
          kind: 'tulong',
          applicant_name: 'Ben Sample',
          type_name: 'Medical AICS',
          barangay: 'Tawad',
          submitted_at: '2026-11-03T03:00:00Z',
          status: 'Submitted',
          source: 'Mobile App',
          can_work: true,
        },
      ],
      total: 2,
      next_cursor: null,
    });
    const setup = async (p: Person) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([{ path: 'tulong/applications', component: DokyuQueueBoard, data: { tab: 'tulong' } }]),
          access(p),
          { provide: ServicesApi, useValue: { catalogue: vi.fn().mockResolvedValue({ tulong: [], dokyu: [] }), requests } },
        ],
      });
      const h = await RouterTestingHarness.create('/tulong/applications');
      const el = h.routeNativeElement as HTMLElement;
      await until(
        () => el.querySelectorAll('tbody tr').length === 2,
        () => h.detectChanges(),
      );
      return { h, el };
    };
    const { h, el } = await setup(importer);
    expect(el.querySelector('a[href="/tulong/imports"]')!.textContent!.trim()).toBe('Import past records');
    const chip = (r: Element) => Array.from(r.querySelectorAll('.pill, .tag')).some((p) => p.textContent!.trim() === 'Imported');
    expect(Array.from(el.querySelectorAll('tbody tr')).map(chip)).toEqual([true, false]);
    const before = requests.mock.calls.length;
    filter(el, 'Imported')!.click();
    await until(
      () => requests.mock.calls.length > before,
      () => h.detectChanges(),
    );
    expect(requests.mock.calls.at(-1)![0]).toMatchObject({ kind: 'tulong', source: 'Imported', status: 'all' });
    const other = await setup(reader);
    expect(other.el.querySelector('a[href="/tulong/imports"]')).toBeNull();
  });

  it('an imported record says where it came from and links to a resident', async () => {
    const d = {
      id: 'r-1',
      reference_no: 'IMP-2026-0001-4',
      kind: 'tulong',
      item: 'Medical AICS',
      applicant_name: 'Sample, Ana',
      version: 2,
      source: 'Imported',
      imported: {
        import_id: 'imp-1',
        import_ref: 'IMP-2026-0001',
        filename: 'synthetic.csv',
        file_row: 4,
        name_in_file: 'Sample, Ana',
        birthdate: '1960-04-12',
        barangay: 'Tawad',
        reference: 'SAMPLE-DV-0001',
        remarks: null,
        amount_centavos: 250000,
        linked: false,
      },
    } as unknown as RequestDetail;
    const residents = vi.fn().mockResolvedValue({
      items: [{ id: 'acc-9', residentNo: 'R-0009', name: 'Ana Sample', barangay: 'Tawad', birthdate: '1960-04-12' }],
      total: 1,
    });
    const linkResident = vi
      .fn()
      .mockResolvedValue({ ...d, applicant_name: 'Ana Sample', version: 3, imported: { ...d.imported!, linked: true } });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        access(importer),
        { provide: ResidentsApi, useValue: { residents } },
        { provide: ImportsApi, useValue: { linkResident } },
      ],
    });
    const f = TestBed.createComponent(ImportedRecord);
    f.componentRef.setInput('d', d);
    const linked: RequestDetail[] = [];
    f.componentInstance.linked.subscribe((x) => {
      linked.push(x);
      f.componentRef.setInput('d', x);
    });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(text(el)).toContain('Imported from synthetic.csv, row 4 (IMP-2026-0001).');
    expect(el.querySelector('a[href="/tulong/imports/imp-1"]')).toBeTruthy();
    expect(text(el)).toContain('₱2,500.00');
    expect(text(el)).toContain('Not linked to a resident yet.');
    const q = el.querySelector<HTMLInputElement>('#ir-q')!;
    q.value = 'Ana Sample';
    q.dispatchEvent(new Event('input'));
    f.detectChanges();
    el.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
    await until(
      () => !!el.querySelector('.hits li'),
      () => f.detectChanges(),
    );
    expect(residents).toHaveBeenCalledWith({ q: 'Ana Sample', limit: 10 });
    Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Link to this resident')!
      .click();
    await until(
      () => text(el).includes('Linked to Ana Sample.'),
      () => f.detectChanges(),
    );
    expect(linkResident).toHaveBeenCalledWith('r-1', 2, 'acc-9');
    expect(linked).toHaveLength(1);
    expect(text(el)).not.toContain('Not linked to a resident yet.');
  });
});

describe('what to know before a file is imported (CI-6, 25 Dec 2026)', () => {
  it('says how to keep two families, and two people with one name, apart', () => {
    expect(IMPORT_KINDS.residents.description).toContain('If barangays reuse the same household numbers, import one barangay at a time.');
    // Testers, 2 Jan 2027: what the number does, and how two households become one later.
    expect(IMPORT_KINDS.residents.note).toContain('People with the same household number go into one household.');
    expect(IMPORT_KINDS.residents.note).toContain('use Combine with another household');
    expect(IMPORT_KINDS.evacuees.description).toContain('Fill in each person’s date of birth');
  });
});
