import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { DisastersApi } from '../../core/disasters-api';
import { Import, ImportsApi, ParsedFile, RowIn } from '../../core/imports-api';
import { ImportWizard, batchesOf } from './import-wizard';
import { importRecordWord } from './import-summary';
import { ApiError } from '../../core/api-client';
import { Toasts } from '../../core/toast';
import { fileDate } from '../../core/dates';

/** Synthetic files and people only. */
const me: Person = {
  id: 'syn-head',
  name: 'Synthetic MSWDO head',
  role: 'Synthetic',
  superAdmin: false,
  scope: 'lgu',
  tabs: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Import past records'] } } },
};
const parsed: ParsedFile = {
  columns: ['Pangalan', 'Brgy', 'Uri ng tulong', 'Petsa', 'Remarks'],
  rows: [
    ['Sample, Rosa', 'Poblacion Tawad', 'Medical', '2024-03-15', 'Hospital bill'],
    ['Sample, Ben', 'Tawad', 'Burial AICS', '2024-06-02', ''],
    ['Sample, Ana', 'Bacolod', 'Medical AICS', '', ''],
  ],
  row_numbers: [2, 3, 4],
  header_row: 1,
  suggested_mapping: { fields: { name: 0, barangay: 1, service: 2, date: 3, remarks: null }, values: {} },
  fields: [
    { key: 'name', label: 'Full name', required: false, kind: 'text', hint: 'The person helped.' },
    { key: 'barangay', label: 'Barangay', required: true, kind: 'enum', options: ['Tawad', 'Bacolod'], hint: 'Required.' },
    { key: 'service', label: 'Assistance type', required: true, kind: 'enum', options: ['Medical AICS', 'Burial AICS'], hint: 'Required.' },
    { key: 'date', label: 'Date released or decided', required: true, kind: 'date', hint: 'Required.' },
    { key: 'remarks', label: 'Remarks', required: false, kind: 'text', hint: 'Optional.' },
  ],
};
const imp = (over: Partial<Import> = {}): Import => ({
  id: 'imp-1',
  ref: 'IMP-2026-0001',
  kind: 'tulong_history',
  kind_label: 'Tulong past records',
  filename: 'synthetic.csv',
  columns: parsed.columns,
  status: 'open',
  mapping: parsed.suggested_mapping,
  counts: { created: 0, linked: 0, duplicate: 0, failed: 0, skipped: 0 },
  created_by: 'Synthetic MSWDO head',
  created_at: '2026-11-20T01:00:00Z',
  finished_at: null,
  finished_by: null,
  finish_note: null,
  undone_at: null,
  undone_by: null,
  undone_reason: null,
  undo_kept: [],
  version: 1,
  ...over,
});
const finished = imp({
  status: 'finished',
  finished_at: '2026-11-20T01:05:00Z',
  finished_by: 'Synthetic MSWDO head',
  counts: { created: 0, linked: 1, duplicate: 1, failed: 1, skipped: 0 },
  version: 3,
});

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');
/** The check step's Import button, whatever number of rows it shows. */
const importButton = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^Import \d+ rows?$/.test(b.textContent!.trim()));
const button = (el: HTMLElement, label: string) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(
    (b) => b.textContent!.trim() === label || b.textContent!.trim().startsWith(label),
  );
const choose = (s: HTMLSelectElement, value: string) => {
  s.value = value;
  s.dispatchEvent(new Event('change'));
};

function mockApi() {
  return {
    template: vi.fn(),
    parse: vi.fn().mockResolvedValue(parsed),
    check: vi.fn().mockImplementation(async (_k: string, _m: unknown, rows: RowIn[]) => ({
      items: rows.map((r) =>
        r.row_no === 2
          ? {
              row_no: 2,
              outcome: 'possible',
              messages: ['Released 2024-03-15. 2 residents could be this person: choose one, or save it with the name only.'],
              candidates: [
                { id: 'acc-1', name: 'Rosa Sample', detail: 'R-0001 · Tawad' },
                { id: 'acc-2', name: 'Rosa Sample', detail: 'R-0002 · Tawad' },
              ],
              normalized: {},
            }
          : r.row_no === 3
            ? {
                row_no: 3,
                outcome: 'duplicate',
                messages: ['Already recorded as TUL-2024-0007 (same program, day and person).'],
                normalized: {},
              }
            : { row_no: 4, outcome: 'error', messages: ['Date released or decided is missing.'], normalized: {} },
      ),
      summary: {},
    })),
    start: vi.fn().mockResolvedValue(imp()),
    saveRows: vi.fn().mockImplementation(async (_id: string, rows: RowIn[]) => ({
      import: imp(),
      items: rows.map((r) => ({ row_no: r.row_no, outcome: 'created', record_id: null, record_ref: null, message: '', replayed: false })),
    })),
    finish: vi.fn().mockResolvedValue(finished),
    get: vi.fn().mockResolvedValue(finished),
    rows: vi.fn().mockImplementation(async (_id: string, q: { outcome?: string }) => ({
      items:
        q.outcome === 'failed' || !q.outcome
          ? [
              {
                row_no: 4,
                outcome: 'failed',
                record_id: null,
                record_ref: null,
                message: 'Date released or decided is missing.',
                values: parsed.rows[2],
                undone: false,
              },
            ]
          : [],
      total: 1,
      next_cursor: null,
    })),
    rowsCsv: vi.fn().mockResolvedValue({
      blob: new Blob(['x']),
      headers: new Headers({ 'content-disposition': 'attachment; filename="milagros-import-imp-2026-0001-failed-2026-11-09.csv"' }),
    }),
    undo: vi.fn().mockResolvedValue({
      ...finished,
      status: 'undone',
      undone_at: '2026-11-20T02:00:00Z',
      undone_by: 'Synthetic MSWDO head',
      undone_reason: 'Wrong file chosen',
      undo_kept: [{ row_no: 2, reason: 'The record was changed after the import (for example linked to a resident).' }],
      version: 4,
    }),
    list: vi.fn(),
  };
}

/** A synthetic MDRRMO head: imports Sakuna records and starts disasters. */
const mdrrmo: Person = {
  id: 'syn-mdrrmo',
  name: 'Synthetic MDRRMO head',
  role: 'Synthetic',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['reports-and-executive', 'incident-reports'],
      items: { 'Reports & executive': ['View', 'Manage disasters', 'Import records'], 'Incident reports': ['View'] },
    },
  },
};

async function setup(kinds: string[], api = mockApi(), who: Person = me) {
  const disasters = {
    list: vi.fn().mockResolvedValue({ items: [{ disaster: { id: 'd-1', name: 'Synthetic Typhoon', started_on: '2026-11-01' } }] }),
    get: vi.fn().mockResolvedValue({ disaster: { id: 'd-1', name: 'Synthetic Typhoon', started_on: '2026-11-01' } }),
  };
  TestBed.configureTestingModule({
    imports: [ImportWizard],
    providers: [
      provideRouter([]),
      { provide: ImportsApi, useValue: api },
      { provide: DisastersApi, useValue: disasters },
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal(who) } },
    ],
  });
  const f: ComponentFixture<ImportWizard> = TestBed.createComponent(ImportWizard);
  f.componentRef.setInput('kinds', kinds);
  f.detectChanges();
  return { f, el: f.nativeElement as HTMLElement, api, disasters };
}
async function pickFile(f: ComponentFixture<ImportWizard>, el: HTMLElement, name = 'synthetic.csv', content = 'x') {
  const input = el.querySelector<HTMLInputElement>('#iw-file')!;
  Object.defineProperty(input, 'files', { value: [new File([content], name, { type: 'text/csv' })], configurable: true });
  input.dispatchEvent(new Event('change'));
  f.detectChanges();
}

describe('Import wizard (historical imports)', () => {
  let saved: Blob[] = [];
  beforeEach(() => {
    saved = [];
    Object.assign(URL, {
      createObjectURL: vi.fn((b: Blob) => {
        saved.push(b);
        return 'blob:synthetic';
      }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => {
    TestBed.inject(Toasts).clear();
    vi.restoreAllMocks();
  });

  // Testers, 2 Jan 2027: the template button was overlooked, and nobody knew how two households are put together later.
  it('offers the template with a solid button, and says how a household is made when residents are imported', async () => {
    const { f, el } = await setup(['residents']);
    expect(button(el, 'Download the template')!.classList).toContain('primary');
    expect(text(el)).toContain(
      'People with the same household number go into one household. To combine two households later, open one of them and use Combine with another household.',
    );
    await pickFile(f, el);
    expect(button(el, 'Download the template')!.classList).toContain('primary');
    TestBed.resetTestingModule();
    const other = await setup(['tulong_history']);
    expect(text(other.el)).not.toContain('household number');
  });

  it('reads the file, prefills the columns, maps values, checks, imports in batches, then shows the summary and undoes it', async () => {
    const { f, el, api } = await setup(['tulong_history']);
    expect(text(el)).toContain('Choose the file');
    expect(button(el, 'Read the file')!.disabled).toBe(true);
    await pickFile(f, el);
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    expect(api.parse).toHaveBeenCalledWith('tulong_history', expect.any(File));

    // 2 Match the columns: prefilled from the server's suggestion; required fields marked; the header row named.
    expect(text(el)).toContain('the column names are in row 1, and 3 rows are under it');
    expect(el.querySelector<HTMLSelectElement>('#iw-f-barangay')!.value).toBe('1');
    expect(el.querySelector<HTMLSelectElement>('#iw-f-remarks')!.value).toBe('');
    expect(text(el.querySelector('label[for="iw-f-barangay"]')!)).toContain('Barangay*');
    expect(el.querySelector('label[for="iw-f-barangay"] .req-mark')).not.toBeNull();
    expect(el.querySelector('#iw-f-barangay')!.getAttribute('aria-required')).toBe('true');
    expect(el.querySelector('label[for="iw-f-remarks"] .req-mark')).toBeNull();
    // Values that are not one of the choices get their own select.
    const brgyValues = el.querySelector('[aria-label="Values for Barangay"]')!;
    expect(text(brgyValues)).toContain('“Poblacion Tawad”');
    expect(text(brgyValues)).not.toContain('“Bacolod”');
    expect(text(el.querySelector('[aria-label="Values for Assistance type"]')!)).toContain('“Medical”');
    choose(brgyValues.querySelector('select')!, 'Tawad');
    // A required field without a column stops the check.
    choose(el.querySelector<HTMLSelectElement>('#iw-f-date')!, '');
    f.detectChanges();
    expect(text(el)).toContain("Choose the file's column for Date released or decided.");
    expect(button(el, 'Check the rows')!.disabled).toBe(true);
    choose(el.querySelector<HTMLSelectElement>('#iw-f-date')!, '3');
    f.detectChanges();
    button(el, 'Check the rows')!.click();
    await until(
      () => !!el.querySelector('#iw-3'),
      () => f.detectChanges(),
    );

    const mapping = {
      fields: { name: 0, barangay: 1, service: 2, date: 3, remarks: null },
      values: { barangay: { 'Poblacion Tawad': 'Tawad' } },
    };
    expect(api.check).toHaveBeenCalledWith(
      'tulong_history',
      mapping,
      [
        { row_no: 2, values: parsed.rows[0] },
        { row_no: 3, values: parsed.rows[1] },
        { row_no: 4, values: parsed.rows[2] },
      ],
      undefined,
    );
    // 3 Check: the outcomes, counts and the choice for a row that matches several residents.
    expect(Array.from(el.querySelectorAll('tbody tr td:nth-child(2)')).map((td) => td.textContent!.trim())).toEqual([
      'Choose the resident',
      'Already in the system',
      'Needs fixing',
    ]);
    expect(Array.from(el.querySelectorAll('[aria-label="Show rows"] .filter')).map((b) => b.textContent!.trim())).toEqual([
      'All (3)',
      'OK (0)',
      'Will link (0)',
      'Choose the resident (1)',
      'Already in the system (1)',
      'Needs fixing (1)',
    ]);
    const pick = el.querySelector<HTMLSelectElement>('tbody tr select')!;
    expect(Array.from(pick.options).map((o) => o.textContent!.trim())).toEqual([
      'Choose the resident',
      'Rosa Sample · R-0001 · Tawad',
      'Rosa Sample · R-0002 · Tawad',
      'None of these (keep the name only)',
      'Leave this row out',
    ]);
    choose(pick, 'id:acc-1');
    // The rows that need fixing, with the reasons, as CSV.
    button(el, 'Download rows that need fixing')!.click();
    const csv = await saved[0].text();
    expect(csv).toContain('Pangalan,Brgy,Uri ng tulong,Petsa,Remarks,Row in file,Problem');
    expect(csv).toContain('"Sample, Ana",Bacolod,Medical AICS,,,4,Date released or decided is missing.');
    expect(csv).not.toContain('Sample, Ben');

    // The button counts only the rows the import saves: row 2 (choose the resident); row 3 is already in the system and row 4 needs fixing.
    expect(importButton(el)!.textContent!.trim()).toBe('Import 1 row');
    // 4 Import: start once, rows (with the choice), finish.
    importButton(el)!.click();
    await until(
      () => text(el).includes('IMP-2026-0001'),
      () => f.detectChanges(),
    );
    expect(api.start).toHaveBeenCalledWith({
      client_uuid: expect.any(String),
      kind: 'tulong_history',
      filename: 'synthetic.csv',
      columns: parsed.columns,
      mapping,
      total_rows: 3,
    });
    expect(api.saveRows).toHaveBeenCalledWith('imp-1', [
      { row_no: 2, values: parsed.rows[0], choice: { link_to: 'acc-1' } },
      { row_no: 3, values: parsed.rows[1] },
      { row_no: 4, values: parsed.rows[2] },
    ]);
    expect(api.finish).toHaveBeenCalledWith('imp-1');
    // Owner, 26 Nov 2026: a toast says the file was imported, with the rows the server reports.
    const toasts = TestBed.inject(Toasts);
    expect(toasts.list().map((x) => x.text)).toEqual([
      'Downloaded milagros-synthetic-needs-fixing-' + fileDate() + '.csv.',
      'Imported 1 row from synthetic.csv (1 linked · 1 already in the system · 1 needs fixing).',
    ]);

    // 5 Summary: counts, the failed rows, their download, and undo with a reason.
    await until(
      () => !!el.querySelector('#is-rows') && text(el).includes('Date released or decided is missing.'),
      () => f.detectChanges(),
    );
    expect(text(el)).toContain('Finished on 20 Nov 2026');
    expect(
      Array.from(el.querySelectorAll('.figs div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent,
      ),
    ).toEqual(['Added 0', 'Linked 1', 'Already in the system 1', 'Needs fixing 1', 'Left out 0']);
    button(el, 'Download failed rows')!.click();
    await until(
      () => text(el).includes('Downloaded milagros-import-imp-2026-0001-failed-2026-11-09.csv.'),
      () => f.detectChanges(),
    );
    expect(api.rowsCsv).toHaveBeenCalledWith('imp-1', 'failed');
    expect(toasts.list().at(-1)?.text).toBe('Downloaded milagros-import-imp-2026-0001-failed-2026-11-09.csv.');
    button(el, 'Undo this import')!.click();
    f.detectChanges();
    const dialog = el.querySelector('app-confirm-dialog')!;
    const confirm = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent!.trim() === 'Undo this import',
    )!;
    expect(confirm.disabled).toBe(true);
    const reason = dialog.querySelector<HTMLTextAreaElement>('#is-reason')!;
    reason.value = 'Wrong file chosen';
    reason.dispatchEvent(new Event('input'));
    f.detectChanges();
    confirm.click();
    await until(
      () => text(el).includes('Undone on 20 Nov 2026'),
      () => f.detectChanges(),
    );
    expect(api.undo).toHaveBeenCalledWith('imp-1', 'Wrong file chosen', 3);
    expect(toasts.list().at(-1)?.text).toBe('Import IMP-2026-0001 undone.');
    expect(text(el)).toContain('Row 2: The record was changed after the import');

    // Import a corrected file: back to step 1; nothing else is sent.
    button(el, 'Import a corrected file')!.click();
    f.detectChanges();
    expect(el.querySelector('#iw-file')).toBeTruthy();
    expect(api.start).toHaveBeenCalledTimes(1);
  });

  it('asks for the disaster for an evacuee list and sends it with the check and the start', async () => {
    const api = mockApi();
    api.parse.mockResolvedValue({
      ...parsed,
      suggested_mapping: { fields: { name: 0, barangay: 1, service: 2, date: 3, remarks: 4 }, values: {} },
    });
    const { f, el, disasters } = await setup(['disasters', 'incidents', 'evacuees'], api);
    expect(Array.from(el.querySelectorAll('input[name="iw-kind"]')).length).toBe(3);
    expect(text(el)).toContain('Evacuee list from the Pre-Disaster Profile form');
    el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[2].dispatchEvent(new Event('change'));
    await until(
      () => !!el.querySelector('#iw-disaster option[value="d-1"]'),
      () => f.detectChanges(),
    );
    expect(disasters.list).toHaveBeenCalled();
    await pickFile(f, el);
    expect(button(el, 'Read the file')!.disabled).toBe(true);
    choose(el.querySelector<HTMLSelectElement>('#iw-disaster')!, 'd-1');
    f.detectChanges();
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    expect(api.parse).toHaveBeenCalledWith('evacuees', expect.any(File));
    button(el, 'Check the rows')!.click();
    await until(
      () => !!el.querySelector('tbody tr select'),
      () => f.detectChanges(),
    );
    expect(api.check.mock.calls[0][0]).toBe('evacuees');
    expect(api.check.mock.calls[0][3]).toEqual({ event_id: 'd-1' });
    importButton(el)!.click();
    await until(
      () => api.finish.mock.calls.length === 1,
      () => f.detectChanges(),
    );
    expect(api.start.mock.calls[0][0]).toMatchObject({ kind: 'evacuees', context: { event_id: 'd-1' } });
  });

  it("refuses a file that is not Excel or CSV before sending it, and shows the server's reason for an unreadable one", async () => {
    const api = mockApi();
    const { ApiError } = await import('../../core/api-client');
    api.parse.mockRejectedValue(
      new ApiError(400, 'FILE_UNREADABLE', 'The file has no header row (a row naming its columns). Add one, or start from the template.'),
    );
    const { f, el } = await setup(['residents'], api);
    await pickFile(f, el, 'synthetic.xls');
    expect(text(el)).toContain('Choose an Excel (.xlsx) or CSV file.');
    // An empty file (imports QA, 23 Nov 2026): said plainly, and never sent.
    await pickFile(f, el, 'synthetic-empty.csv', '');
    expect(text(el)).toContain('This file is empty. Choose the file with your records.');
    expect(button(el, 'Read the file')!.disabled).toBe(true);
    expect(api.parse).not.toHaveBeenCalled();
    await pickFile(f, el, 'synthetic.xlsx');
    button(el, 'Read the file')!.click();
    await until(
      () => text(el).includes('The file has no header row'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('#iw-f-barangay')).toBeNull();
  });

  it("keeps a household's rows in the same batch of at most 500", () => {
    const rows = (hh: string[]): RowIn[] => hh.map((h, i) => ({ row_no: i + 2, values: [h, 'Sample'] }));
    const b = batchesOf(rows(['HH-1', 'HH-2', 'HH-1', '', 'HH-2', 'HH-3']), 0, 3);
    expect(b.map((x) => x.map((r) => r.row_no))).toEqual([[2, 4], [3, 6, 5], [7]]);
    expect(batchesOf(rows(Array.from({ length: 1200 }, () => '')), null).map((x) => x.length)).toEqual([500, 500, 200]);
  });

  it('says where an evacuee list goes, and offers to start or import the disaster first (owner, 23 Nov 2026)', async () => {
    const api = mockApi();
    const { f, el } = await setup(['disasters', 'incidents', 'evacuees'], api, mdrrmo);
    el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[2].dispatchEvent(new Event('change'));
    await until(
      () => !!el.querySelector('#iw-disaster option[value="d-1"]'),
      () => f.detectChanges(),
    );
    expect(text(el.querySelector('#iw-where')!)).toBe(
      'The list is added to the disaster you choose, and shows on that disaster’s Evacuee lists tab. Importing it does not start a disaster record.',
    );
    const start = Array.from(el.querySelectorAll<HTMLAnchorElement>('a')).find((a) => a.textContent!.trim() === 'Start a disaster record')!;
    expect(start.getAttribute('href')).toBe('/sakuna/disasters?start=1&then=evacuees');
    // Import past disasters switches the kind (and drops a file chosen for the list), then offers the way back.
    await pickFile(f, el);
    button(el, 'Import past disasters')!.click();
    f.detectChanges();
    expect(el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[0].checked).toBe(true);
    expect(el.querySelector('#iw-disaster')).toBeNull();
    expect(button(el, 'Read the file')!.disabled).toBe(true);
    api.get.mockResolvedValue({ ...finished, kind: 'disasters', kind_label: 'Past disasters' });
    await pickFile(f, el);
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    button(el, 'Check the rows')!.click();
    await until(
      () => !!el.querySelector('#iw-3'),
      () => f.detectChanges(),
    );
    importButton(el)!.click();
    await until(
      () => !!button(el, 'Continue with the evacuee list'),
      () => f.detectChanges(),
    );
    button(el, 'Continue with the evacuee list')!.click();
    await until(
      () => !!el.querySelector('#iw-disaster option[value="d-1"]'),
      () => f.detectChanges(),
    );
    expect(el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[2].checked).toBe(true);
    // Someone who can import but not start a disaster sees no Start link.
    TestBed.resetTestingModule();
    const importer: Person = {
      ...mdrrmo,
      tabs: { sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Import records'] } } },
    };
    const other = await setup(['disasters', 'incidents', 'evacuees'], mockApi(), importer);
    other.el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[2].dispatchEvent(new Event('change'));
    await until(
      () => !!other.el.querySelector('#iw-where'),
      () => other.f.detectChanges(),
    );
    expect(Array.from(other.el.querySelectorAll('a')).some((a) => a.textContent!.includes('Start a disaster record'))).toBe(false);
    expect(button(other.el, 'Import past disasters')).toBeTruthy();
  });

  it('Test matrix F6.1 and F6.13 (24 Dec 2026): says why Read the file is greyed, and asks before a read file is left', async () => {
    const api = mockApi();
    api.parse.mockResolvedValue({
      ...parsed,
      suggested_mapping: { fields: { name: 0, barangay: 1, service: 2, date: 3, remarks: 4 }, values: {} },
    });
    const { f, el } = await setup(['disasters', 'incidents', 'evacuees'], api);
    el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[2].dispatchEvent(new Event('change'));
    await until(
      () => !!el.querySelector('#iw-disaster option[value="d-1"]'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('#iw-why')?.textContent).toBe('Choose the disaster and the file first.');
    await pickFile(f, el);
    expect(el.querySelector('#iw-why')?.textContent).toBe('Choose the disaster first.');
    expect(button(el, 'Read the file')!.getAttribute('aria-describedby')).toBe('iw-why');
    choose(el.querySelector<HTMLSelectElement>('#iw-disaster')!, 'd-1');
    f.detectChanges();
    expect(el.querySelector('#iw-why')).toBeNull();
    // Step 1 leaves at once; once the file is read, it asks.
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(f.componentInstance.leave()).toBe(true);
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    expect(f.componentInstance.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('Nothing was imported yet.'));
  });

  it('Test matrix F6.10 (24 Dec 2026): an added evacuee row reads "On the evacuee list", not "Not recorded"', () => {
    expect(importRecordWord({ record_ref: null, outcome: 'created' }, 'evacuees')).toBe('On the evacuee list');
    expect(importRecordWord({ record_ref: 'IR-2016-0001', outcome: 'created' }, 'incidents')).toBe('IR-2016-0001');
    expect(importRecordWord({ record_ref: null, outcome: 'failed' }, 'evacuees')).toBe('Not recorded');
  });

  it('chooses the disaster given by the address (back from starting one)', async () => {
    const { f, el } = await setup(['disasters', 'incidents', 'evacuees'], mockApi(), mdrrmo);
    f.componentRef.setInput('start', 'evacuees');
    f.componentRef.setInput('event', 'd-1');
    await until(
      () => el.querySelector<HTMLSelectElement>('#iw-disaster')?.value === 'd-1',
      () => f.detectChanges(),
    );
  });

  it('N9 (25 Dec 2026): a link to an unknown disaster says so and keeps Read the file off until one is chosen', async () => {
    const { f, el } = await setup(['disasters', 'incidents', 'evacuees'], mockApi(), mdrrmo);
    f.componentRef.setInput('start', 'evacuees');
    f.componentRef.setInput('event', 'not-there');
    await until(
      () => text(el).includes('The link names a disaster that isn’t in your list. Choose the disaster.'),
      () => f.detectChanges(),
    );
    const box = () => el.querySelector<HTMLSelectElement>('#iw-disaster')!;
    expect(box().value).toBe('');
    await pickFile(f, el);
    expect(button(el, 'Read the file')!.disabled).toBe(true);
    expect(el.querySelector('#iw-why')?.textContent).toBe('Choose the disaster first.');
    choose(box(), 'd-1');
    f.detectChanges();
    expect(button(el, 'Read the file')!.disabled).toBe(false);
    expect(text(el)).not.toContain('isn’t in your list');
  });

  it('disasters that could not be read once can be read again, and Read the file opens', async () => {
    const { f, el, disasters } = await setup(['disasters', 'incidents', 'evacuees'], mockApi(), mdrrmo);
    disasters.list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    f.componentRef.setInput('start', 'evacuees');
    f.componentRef.setInput('event', 'd-1');
    await until(
      () => !!button(el, 'Try again'),
      () => f.detectChanges(),
    );
    expect(text(el)).toContain('The disasters couldn’t be read.');
    await pickFile(f, el);
    expect(button(el, 'Read the file')!.disabled).toBe(true);
    button(el, 'Try again')!.click();
    await until(
      () => !button(el, 'Read the file')!.disabled,
      () => f.detectChanges(),
    );
    expect(disasters.list).toHaveBeenCalledTimes(2);
    expect(button(el, 'Try again')).toBeUndefined();
    expect(el.querySelector<HTMLSelectElement>('#iw-disaster')!.value).toBe('d-1');
  });

  it('S7 (25 Dec 2026): each new step takes the focus to its heading', async () => {
    const { f, el } = await setup(['tulong_history']);
    expect(document.activeElement?.id).not.toBe('iw-1');
    await pickFile(f, el);
    const reaches = (id: string) =>
      until(
        () => document.activeElement?.id === id,
        () => f.detectChanges(),
      );
    button(el, 'Read the file')!.click();
    await reaches('iw-2');
    button(el, 'Check the rows')!.click();
    await reaches('iw-3');
    button(el, 'Back to the columns')!.click();
    await reaches('iw-2');
  });

  it('ends an evacuee list import with a button to the disaster’s Evacuee lists tab', async () => {
    const api = mockApi();
    api.get.mockResolvedValue({
      ...finished,
      kind: 'evacuees',
      kind_label: 'Evacuee list',
      context: { event_id: 'd-1' },
      counts: { created: 3, linked: 0, duplicate: 0, failed: 0, skipped: 0 },
    });
    const { f, el, disasters } = await setup(['disasters', 'incidents', 'evacuees'], api, mdrrmo);
    el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[2].dispatchEvent(new Event('change'));
    await until(
      () => !!el.querySelector('#iw-disaster option[value="d-1"]'),
      () => f.detectChanges(),
    );
    choose(el.querySelector<HTMLSelectElement>('#iw-disaster')!, 'd-1');
    await pickFile(f, el);
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    button(el, 'Check the rows')!.click();
    await until(
      () => !!el.querySelector('#iw-3'),
      () => f.detectChanges(),
    );
    importButton(el)!.click();
    await until(
      () => el.querySelector('#is-open')?.textContent?.trim() === 'Open Synthetic Typhoon › Evacuee lists',
      () => f.detectChanges(),
    );
    expect(disasters.get).toHaveBeenCalledWith('d-1');
    const open = el.querySelector<HTMLAnchorElement>('#is-open')!;
    expect(open.getAttribute('href')).toBe('/sakuna/disasters/d-1/evacuee-lists');
    expect(open.classList.contains('primary')).toBe(true);
    expect(button(el, 'Import a corrected file')!.classList.contains('primary')).toBe(false);
  });

  it('opens imported incident reports on a range that includes old dates, filtered to imported ones', async () => {
    const api = mockApi();
    api.get.mockResolvedValue({ ...finished, kind: 'incidents', kind_label: 'Past incident reports' });
    const { f, el } = await setup(['disasters', 'incidents', 'evacuees'], api, mdrrmo);
    el.querySelectorAll<HTMLInputElement>('input[name="iw-kind"]')[1].dispatchEvent(new Event('change'));
    f.detectChanges();
    await pickFile(f, el);
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    button(el, 'Check the rows')!.click();
    await until(
      () => !!el.querySelector('#iw-3'),
      () => f.detectChanges(),
    );
    // QA (1 Dec 2026): past incidents link to no resident, so an empty "Will link" chip is not shown.
    const chips = Array.from(el.querySelectorAll('[aria-label="Show rows"] .filter')).map((b) => b.textContent!.trim());
    expect(chips.some((c) => c.startsWith('Will link'))).toBe(false);
    importButton(el)!.click();
    await until(
      () => !!el.querySelector('#is-open'),
      () => f.detectChanges(),
    );
    const href = new URL(el.querySelector('#is-open')!.getAttribute('href')!, 'https://portal.test');
    expect(el.querySelector('#is-open')!.textContent!.trim()).toBe('See the imported incident reports');
    expect(href.pathname).toBe('/sakuna/incident-reports');
    expect(href.searchParams.get('source')).toBe('imported');
    const from = href.searchParams.get('from')!,
      to = href.searchParams.get('to')!;
    expect(from <= '2022-01-01').toBe(true);
    expect((Date.parse(to) - Date.parse(from)) / 86400_000 + 1).toBe(3660);
  });

  /** A synthetic file of `n` rows (residents-like), the same person in row 10 and row 900 when `n` is large enough. */
  const big = (n: number, blank = 0): ParsedFile => ({
    ...parsed,
    rows: Array.from({ length: n }, (_, i) => [
      i === 898 ? 'Sample, Twin' : i === 8 ? 'Sample, Twin' : 'Sample, Person ' + i,
      'Tawad',
      'Medical AICS',
      '2024-03-15',
      '',
    ]),
    row_numbers: Array.from({ length: n }, (_, i) => i + 2),
    blank_lines: blank,
  });
  const throughCheck = async (f: ComponentFixture<ImportWizard>, el: HTMLElement) => {
    await pickFile(f, el);
    button(el, 'Read the file')!.click();
    await until(
      () => !!el.querySelector('#iw-f-barangay'),
      () => f.detectChanges(),
    );
    button(el, 'Check the rows')!.click();
    await until(
      () => !!el.querySelector('#iw-3'),
      () => f.detectChanges(),
    );
  };

  it('checks a file of over 500 rows in one request, so a person listed twice far apart is found as the import will', async () => {
    const api = mockApi();
    api.parse.mockResolvedValue(big(1200));
    api.check.mockImplementation(async (_k: string, _m: unknown, rows: RowIn[]) => {
      const seen = new Map<string, number>();
      return {
        items: rows.map((r) => {
          const prior = seen.get(r.values[0]);
          if (prior === undefined) seen.set(r.values[0], r.row_no);
          return prior === undefined
            ? { row_no: r.row_no, outcome: 'ok', messages: [], normalized: {} }
            : { row_no: r.row_no, outcome: 'duplicate', messages: ['The same person as row ' + prior + ' of this file.'], normalized: {} };
        }),
        summary: { blank: 0 },
      };
    });
    const { f, el } = await setup(['tulong_history'], api);
    await throughCheck(f, el);
    expect(api.check).toHaveBeenCalledTimes(1);
    expect((api.check.mock.calls[0][2] as RowIn[]).length).toBe(1200);
    expect(Array.from(el.querySelectorAll('[aria-label="Show rows"] .filter')).map((b) => b.textContent!.trim())).toContain(
      'Already in the system (1)',
    );
  });

  it('says how many blank lines were skipped, on the check step and in the summary', async () => {
    const api = mockApi();
    api.parse.mockResolvedValue({ ...parsed, blank_lines: 2 });
    const check = api.check.getMockImplementation()!;
    api.check.mockImplementation(async (...a: Parameters<typeof check>) => ({ ...(await check(...a)), summary: { blank: 1 } }));
    const { f, el } = await setup(['tulong_history'], api);
    await throughCheck(f, el);
    expect(text(el)).toContain('3 blank lines skipped.');
    importButton(el)!.click();
    await until(
      () => !!el.querySelector('.figs'),
      () => f.detectChanges(),
    );
    expect(text(el.querySelector('.figs')!)).toContain('Blank lines skipped3');
  });

  it('25 Dec 2026: a list sent in one go says how many rows it saves, with a moving bar instead of one that stays at 0', async () => {
    const api = mockApi(),
      save = api.saveRows.getMockImplementation()!;
    let answer = () => {};
    api.saveRows.mockImplementationOnce(async (...a: Parameters<typeof save>) => {
      await new Promise<void>((done) => (answer = done));
      return save(...a);
    });
    const { f, el } = await setup(['tulong_history'], api);
    await throughCheck(f, el);
    expect(importButton(el)!.textContent!.trim()).toBe('Import 1 row');
    importButton(el)!.click();
    await until(
      () => api.saveRows.mock.calls.length === 1 && !!el.querySelector('progress'),
      () => f.detectChanges(),
    );
    expect(text(el)).toContain('Saving 1 row…');
    // Without a value the browser keeps the bar moving.
    expect(el.querySelector('progress')!.hasAttribute('value')).toBe(false);
    answer();
    await until(
      () => !!el.querySelector('.figs'),
      () => f.detectChanges(),
    );
  });

  it('says how many rows were not sent when a batch fails, and the summary of an interrupted import says how many were never sent', async () => {
    const api = mockApi();
    api.parse.mockResolvedValue(big(1200));
    api.check.mockImplementation(async (_k: string, _m: unknown, rows: RowIn[]) => ({
      items: rows.map((r) => ({ row_no: r.row_no, outcome: 'ok', messages: [], normalized: {} })),
      summary: {},
    }));
    const first = api.saveRows.getMockImplementation()!;
    api.saveRows.mockImplementationOnce(first).mockRejectedValueOnce(new Error('offline'));
    const { f, el } = await setup(['tulong_history'], api);
    await throughCheck(f, el);
    importButton(el)!.click();
    await until(
      () => text(el).includes('Try again'),
      () => f.detectChanges(),
    );
    expect(text(el)).toContain('700 of 1,200 rows were not sent yet.');
    expect(api.start.mock.calls[0][0].total_rows).toBe(1200);

    // The summary of an import that stopped there (opened later from the list).
    TestBed.resetTestingModule();
    const later = mockApi();
    later.get.mockResolvedValue(imp({ total_rows: 1200, counts: { created: 500, linked: 0, duplicate: 0, failed: 0, skipped: 0 } }));
    const s = await setup(['tulong_history'], later);
    s.f.componentInstance['imp'].set(imp());
    s.f.componentInstance['step'].set(5);
    s.f.detectChanges();
    await until(
      () => text(s.el).includes('never sent'),
      () => s.f.detectChanges(),
    );
    expect(text(s.el)).toContain('500 of 1,200 rows were saved, and 700 rows were never sent');
    expect(button(s.el, 'Finish this import')).toBeTruthy();
    expect(button(s.el, 'Import the file again')).toBeTruthy();
  });

  it('after undo, the figures count what is still in the system and say what undo removed', async () => {
    const api = mockApi();
    const done = imp({ status: 'finished', counts: { created: 2, linked: 1, duplicate: 1, failed: 0, skipped: 0 }, version: 3 });
    api.get.mockResolvedValue(done);
    api.undo.mockResolvedValue({
      ...done,
      status: 'undone',
      undone_at: '2026-11-20T02:00:00Z',
      undone_by: 'Synthetic MSWDO head',
      undone_reason: 'Wrong file chosen',
      undo_kept: [{ row_no: 4, reason: 'Changed after the import.' }],
      undo_removed: { created: 2, linked: 0 },
      version: 4,
    });
    const { f, el } = await setup(['tulong_history'], api);
    f.componentInstance['imp'].set(done);
    f.componentInstance['step'].set(5);
    f.detectChanges();
    const figs = () =>
      Array.from(el.querySelectorAll('.figs div')).map(
        (d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent,
      );
    await until(
      () => figs().length > 0,
      () => f.detectChanges(),
    );
    expect(figs()).toEqual(['Added 2', 'Linked 1', 'Already in the system 1', 'Needs fixing 0', 'Left out 0']);
    button(el, 'Undo this import')!.click();
    f.detectChanges();
    const dialog = el.querySelector('app-confirm-dialog')!;
    const reason = dialog.querySelector<HTMLTextAreaElement>('#is-reason')!;
    reason.value = 'Wrong file chosen';
    reason.dispatchEvent(new Event('input'));
    f.detectChanges();
    Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Undo this import')!
      .click();
    await until(
      () => text(el).includes('Undo removed'),
      () => f.detectChanges(),
    );
    expect(text(el)).toContain('Undo removed 2 records this import had added; 1 kept.');
    expect(figs()).toEqual(['Added 0', 'Linked 1', 'Already in the system 1', 'Needs fixing 0', 'Left out 0', 'Removed by undo 2']);
  });
});
