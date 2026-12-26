import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CentreProfilesApi, blankCentreProfile } from '../../core/centre-profiles-api';
import { BatchCommand, CentreImportsApi, ImportCommand } from '../../core/centre-imports-api';
import { INTAKE_COLUMNS, centreTemplateCsv, parseCentreCsv } from '../../core/centre-intake';
import { until } from '../../../testing/until';
import { LiveCentreImports, fixWords } from './centre-imports';
const csv =
  INTAKE_COLUMNS.join(',') +
  '\n,,Synthetic,Bacolod,Test address,Private manager,,0,Standby,,,\n,,Second,Bacolod,Other address,Private manager,,,Standby,,,\n';
const output = (job: string, key: string, body: ImportCommand, status = 'Saved') => ({
  job_id: job,
  row_key: key,
  line: Number(key) + 1,
  client_uuid: body.client_uuid,
  decision: body.decision,
  status,
  receipt: status === 'Saved' ? { entity_id: 'centre-' + key, version: 1, content_revision: 1 } : null,
  error_code: status === 'Failed' ? 'VERSION_CONFLICT' : null,
  recorded_at: 'now',
});
const many = (n: number) =>
  INTAKE_COLUMNS.join(',') +
  '\n' +
  Array.from({ length: n }, (_, i) => `,,Synthetic ${i + 1},Bacolod,Test address,Private manager,,,Standby,,,`).join('\n') +
  '\n';
/** The batch route's reply: each row's result (Saved unless `status` says otherwise). */
const batchReply = (job: string, rows: BatchCommand[], status: (key: string) => string = () => 'Saved') => ({
  job_id: job,
  items: rows.map(({ key, ...b }) => ({ row_key: key, result: output(job, key, b, status(key)), error: null })),
});
async function setup(text = csv) {
  const current = signal({ id: 'actor' }),
    signedIn = signal({ id: 'actor' }),
    viewingAs = signal(false);
  const centres = {
    context: vi.fn().mockResolvedValue({ actions: ['View', 'Import centre profiles', 'Edit centre profiles', 'View centre private'] }),
    get: vi.fn().mockResolvedValue({ id: 'centre', version: 3, state: { profile: blankCentreProfile() } }),
  };
  const api = {
    preview: vi.fn().mockImplementation(async (job: string) => ({
      job_id: job,
      writes: 'none',
      source_digest: 'digest',
      expires_at: new Date(Date.now() + 900000).toISOString(),
      rows: parseCentreCsv(text)
        .map((r, n) => ({ i: n + 1, line: r.line }))
        .map(({ i, line }) => ({
          key: String(i),
          line,
          errors: [],
          row_token: 'private-ticket-' + i,
          suggested_decision: 'Create',
        })),
    })),
    commit: vi.fn(),
    commitRows: vi.fn().mockImplementation(async (j: string, rows: BatchCommand[]) => batchReply(j, rows)),
    results: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [LiveCentreImports],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: CentreProfilesApi, useValue: centres },
      { provide: CentreImportsApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(LiveCentreImports);
  fixture.detectChanges();
  await fixture.whenStable();
  const page = fixture.componentInstance;
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  page.csv.set(text);
  page.requestPreview();
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  return { page, fixture, api, centres, current, signedIn, viewingAs };
}
function selectAll(page: LiveCentreImports) {
  for (const row of page.rows()) page.select(row.preview.key, true);
  page.confirmed.set(true);
}
describe('S05-A2 private upload and recovery', () => {
  beforeEach(() => sessionStorage.clear());
  it('previews without committing and keeps private tickets outside rendered output/storage', async () => {
    const { page, fixture, api } = await setup();
    expect(api.commit).not.toHaveBeenCalled();
    expect(page.rows()[0].fields.capacity).toBe('0');
    expect(page.rows()[1].fields.capacity).toBe('');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('private-ticket');
    expect(JSON.stringify(sessionStorage)).not.toContain('private-ticket');
  });
  it('does not send unselected rows; explicit Skip is a distinct immutable outcome', async () => {
    const { page, api } = await setup();
    page.select('1', true);
    page.choose('1', 'Skip');
    page.confirmed.set(true);
    api.commitRows.mockImplementation(async (j: string, rows: BatchCommand[]) => batchReply(j, rows, () => 'Skipped'));
    await page.commitSelected();
    expect(api.commitRows).toHaveBeenCalledTimes(1);
    expect(api.commitRows.mock.calls[0][1].map((r: BatchCommand) => r.key)).toEqual(['1']);
    expect(page.results()[0].status).toBe('Skipped');
    expect(page.rows()[1].command).toBeNull();
    expect(page.results()[0].receipt).toBeNull();
  });
  it('treats a Failed result as failed, in plain words, keeps saved rows and never sends a final row again', async () => {
    const { page, api, fixture } = await setup();
    api.commitRows.mockImplementation(async (j: string, rows: BatchCommand[]) =>
      batchReply(j, rows, (k) => (k === '1' ? 'Saved' : 'Failed')),
    );
    selectAll(page);
    await page.commitSelected();
    expect(page.results().map((r) => r.status)).toEqual(['Saved', 'Failed']);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Not saved: someone changed this center after the preview');
    expect(fixture.nativeElement.textContent).not.toContain('VERSION_CONFLICT');
    page.confirmed.set(true);
    await page.commitSelected();
    expect(api.commitRows).toHaveBeenCalledTimes(1);
  });
  it('Select all ticks every row that can be saved, Clear unticks them; rows that need fixing stay unticked', async () => {
    const { page, api } = await setup(many(5));
    page.rows.update((rows) =>
      rows.map((r) => (r.preview.key === '3' ? { ...r, preview: { ...r.preview, errors: ['Fix it'], row_token: null } } : r)),
    );
    page.selectAll();
    expect(page.rows().map((r) => r.selected)).toEqual([true, true, false, true, true]);
    expect(page.selectedCount()).toBe(4);
    page.clearSelection();
    expect(page.selectedCount()).toBe(0);
    expect(api.commitRows).not.toHaveBeenCalled();
  });
  it('sends a 200-row file in batches of 20 with a progress line, and no "no answer" warning while rows are sending', async () => {
    const { page, api, fixture } = await setup(many(200));
    const pending: Array<() => void> = [];
    api.commitRows.mockImplementation(
      (j: string, rows: BatchCommand[]) => new Promise((done) => pending.push(() => done(batchReply(j, rows)))),
    );
    page.selectAll();
    page.confirmed.set(true);
    const sending = page.commitSelected();
    await vi.waitFor(() => expect(pending.length).toBe(1));
    expect(page.rows().filter((r) => r.sending).length).toBe(200);
    expect(page.unresolved()).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Saving 0 of 200…');
    expect(fixture.nativeElement.textContent).not.toContain("didn't hear back");
    for (let i = 0; i < 6; i++) {
      await vi.waitFor(() => expect(pending.length).toBe(i + 1));
      pending[i]();
    }
    await vi.waitFor(() => expect(page.progress()?.done).toBe(120));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Saving 120 of 200…');
    for (let i = 6; i < 10; i++) {
      await vi.waitFor(() => expect(pending.length).toBe(i + 1));
      pending[i]();
    }
    await sending;
    expect(api.commitRows).toHaveBeenCalledTimes(10);
    expect(api.commitRows.mock.calls.every((c) => (c[1] as BatchCommand[]).length === 20)).toBe(true);
    expect(page.results().length).toBe(200);
    expect(page.notice()).toBe('Done: 200 saved.');
  });
  it('waits when the server says too many requests, then sends the same batch again by itself', async () => {
    const { page, api } = await setup(many(30));
    api.commitRows
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Too many requests', undefined, 0))
      .mockImplementation(async (j: string, rows: BatchCommand[]) => batchReply(j, rows));
    page.selectAll();
    page.confirmed.set(true);
    await page.commitSelected();
    expect(api.commitRows).toHaveBeenCalledTimes(3);
    expect(api.commitRows.mock.calls[1][1]).toEqual(api.commitRows.mock.calls[0][1]);
    expect(page.results().length).toBe(30);
    expect(page.unresolved()).toBe(false);
    expect(page.error()).toBe('');
  });
  it('marks only the batch with no answer, puts later rows back as not sent, and sends the same rows again on request', async () => {
    const { page, api, fixture } = await setup(many(50));
    api.commitRows
      .mockImplementationOnce(async (j: string, rows: BatchCommand[]) => batchReply(j, rows))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    page.selectAll();
    page.confirmed.set(true);
    await page.commitSelected();
    expect(page.results().length).toBe(20);
    expect(page.unanswered().map((r) => r.preview.key)).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 21)));
    expect(
      page
        .rows()
        .slice(40)
        .every((r) => r.command === null && !r.unresolved),
    ).toBe(true);
    expect(page.notice()).toContain('20 rows got no answer from the server, and 10 rows were not sent');
    page.page.set(1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("We didn't hear back from the server for this row");
    const sent = api.commitRows.mock.calls[1][1];
    api.commitRows.mockImplementation(async (j: string, rows: BatchCommand[]) => batchReply(j, rows));
    page.retryUnanswered();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(api.commitRows.mock.calls[2][1]).toEqual(sent);
    expect(page.results().length).toBe(40);
    expect(page.unresolved()).toBe(false);
  });
  it('shows a row the server refused in plain words, and goes on with the others', async () => {
    const { page, api } = await setup();
    api.commitRows.mockImplementation(async (j: string, rows: BatchCommand[]) => ({
      job_id: j,
      items: [
        { row_key: '1', result: null, error: { code: 'CENTRE_IMPORT_PREVIEW_EXPIRED', message: 'This preview has expired.' } },
        { row_key: '2', result: output(j, '2', rows[1]), error: null },
      ],
    }));
    selectAll(page);
    await page.commitSelected();
    expect(page.rows()[0].refused).toBe('Not sent: the preview expired. Preview the file again to send this row.');
    expect(page.rows()[1].result?.status).toBe('Saved');
    expect(page.notice()).toBe('Done: 1 saved · 1 not saved.');
  });
  it('recovers a lost successful response by loading the saved results, without sending again', async () => {
    const { page, api } = await setup();
    api.commitRows.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    selectAll(page);
    await page.commitSelected();
    const [j, rows] = api.commitRows.mock.calls[0] as [string, BatchCommand[]];
    api.results.mockResolvedValue({
      job_id: j,
      items: rows.map(({ key, ...b }) => output(j, key, b)),
      result_expires_at: 'later',
      next_cursor: null,
    });
    page.readResults();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.unresolved()).toBe(false);
    page.retry('1');
    expect(api.commitRows).toHaveBeenCalledTimes(1);
    expect(page.rows()[0].result?.status).toBe('Saved');
  });
  it('26 Dec 2026: Load the saved results says so when there is no upload number, or not a whole one', async () => {
    const { page, api, fixture } = await setup();
    page.discard();
    page.go(3);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      load = [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Load the saved results')!;
    expect(load.disabled).toBe(false);
    load.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('There is no upload to look up yet.');
    page.recoveryJob.set('4f2a');
    load.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('That upload number isn’t complete.');
    expect(api.results).not.toHaveBeenCalled();
  });
  it('stops on a repeated page of saved results', async () => {
    const { page, api } = await setup();
    api.commitRows.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    selectAll(page);
    await page.commitSelected();
    api.results.mockResolvedValue({ job_id: page.job(), items: [], result_expires_at: 'later', next_cursor: 'same' });
    page.readResults();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    page.readResults(true);
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.error()).toContain('repeated a page');
  });
  it('the template explains the columns and shows examples, and none of its notes is read as a center', () => {
    const t = centreTemplateCsv();
    expect(t).toContain(INTAKE_COLUMNS.join(','));
    expect(t.split('\r\n').filter((l) => l.startsWith('#')).length).toBeGreaterThanOrEqual(5);
    expect(t).toContain('Sample Covered Court');
    expect(parseCentreCsv(t)).toEqual([]);
  });
  it('requires actual actor and fine grants and clears private state on identity/view-as changes', async () => {
    const { page, fixture, current, signedIn, viewingAs } = await setup();
    for (const change of [() => current.set({ id: 'other' }), () => signedIn.set({ id: 'other' }), () => viewingAs.set(true)]) {
      page.csv.set(csv);
      change();
      fixture.detectChanges();
      await fixture.whenStable();
      await vi.waitFor(() => expect(page.busy()).toBe(false));
      expect(page.rows()).toEqual([]);
      expect(page.csv()).toBe('');
      expect(page.current()).toBeNull();
    }
    expect(page.canImport()).toBe(false);
  });
  it.each([401, 403])('clears all protected file, tickets/results and current profile on denied action%s', async (status) => {
    const { page, api } = await setup();
    api.commitRows.mockRejectedValue(new ApiError(status, 'NO_ACCESS', 'denied'));
    selectAll(page);
    await page.commitSelected();
    expect(page.rows()).toEqual([]);
    expect(page.csv()).toBe('');
    expect(page.preview()).toBeNull();
    expect(page.context()).toBeNull();
    expect(page.canImport()).toBe(false);
    expect(page.busy()).toBe(false);
  });
  it('refuses update without explicit per-row confirmation and refreshes current separately', async () => {
    const { page, api, centres } = await setup();
    page.rows.update((rows) =>
      rows.map((r) =>
        r.preview.key === '1' ? { ...r, preview: { ...r.preview, suggested_decision: 'Update' as const }, decision: 'Update' as const } : r,
      ),
    );
    page.select('1', true);
    page.confirmed.set(true);
    await page.commitSelected();
    expect(api.commitRows).not.toHaveBeenCalled();
    page.approveUpdate('1', true);
    page.confirmed.set(true);
    await page.commitSelected();
    expect(centres.get).not.toHaveBeenCalled();
    page.readCurrent('centre');
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.current()?.version).toBe(3);
  });
  it('discards tickets for a corrected new job, retaining only the account-bound recovery reference', async () => {
    const { page } = await setup();
    selectAll(page);
    await page.commitSelected();
    const original = page.job();
    expect(sessionStorage.getItem('milagros-centre-import-job:actor')).toBe(original);
    expect(JSON.stringify(sessionStorage)).not.toContain('Private manager');
    page.discard();
    expect(page.preview()).toBeNull();
    expect(page.rows()).toEqual([]);
    page.csv.set(csv);
    page.requestPreview();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.job()).not.toBe(original);
  });
  it.each(['oversize', 'malformed'])(
    'invalidates a fully selected/confirmed old preview before %s replacement validation',
    async (kind) => {
      const { page, api } = await setup();
      selectAll(page);
      expect(page.confirmed()).toBe(true);
      const file = { name: 'replacement.csv', size: kind === 'oversize' ? 1048577 : 5, text: async () => 'wrong headings' };
      await page.pick({ target: { files: [file], value: 'replacement.csv' } } as unknown as Event);
      expect(page.csv()).toBe('');
      expect(page.fileName()).toBe('');
      expect(page.rows()).toEqual([]);
      expect(page.preview()).toBeNull();
      expect(page.confirmed()).toBe(false);
      expect(page.error()).toBeTruthy();
      await page.commitSelected();
      expect(api.commitRows).not.toHaveBeenCalled();
    },
  );
  it('ignores a late file read after a newer replacement or explicit discard', async () => {
    const { page } = await setup();
    let finish!: (value: string) => void;
    const first = page.pick({
      target: { files: [{ name: 'first.csv', size: 100, text: () => new Promise<string>((resolve) => (finish = resolve)) }], value: '' },
    } as unknown as Event);
    await page.pick({
      target: { files: [{ name: 'invalid.csv', size: 5, text: async () => 'wrong headings' }], value: '' },
    } as unknown as Event);
    finish(csv);
    await first;
    expect(page.csv()).toBe('');
    expect(page.preview()).toBeNull();
    let finishSecond!: (value: string) => void;
    const pending = page.pick({
      target: {
        files: [{ name: 'discard.csv', size: 100, text: () => new Promise<string>((resolve) => (finishSecond = resolve)) }],
        value: '',
      },
    } as unknown as Event);
    page.discard();
    finishSecond(csv);
    await pending;
    expect(page.csv()).toBe('');
    expect(page.fileName()).toBe('');
  });
  it('steps through the file, the table of centers to save and the saved results (owner pick A)', async () => {
    const { page, fixture } = await setup(many(3));
    page.rows.update((rows) =>
      rows.map((r) =>
        r.preview.key === '3' ? { ...r, preview: { ...r.preview, errors: ['Capacity is not a number.'], row_token: null } } : r,
      ),
    );
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const txt = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
    // The check moved the page to step 2, with step 1 done.
    expect(page.at()).toBe(2);
    expect(txt(el.querySelector('.steps li.now'))).toContain('Choose the centers to save');
    expect(el.querySelector('.steps li.done')).toBeTruthy();
    expect([...el.querySelectorAll('table.rows thead th')].map(txt)).toEqual([
      'Tick',
      'Line',
      'Center',
      'Status · capacity',
      'Save as',
      'Result',
    ]);
    const bad = el.querySelectorAll('table.rows tbody tr')[2];
    expect(txt(bad)).toContain('Needs fixing in the file');
    // Live test D9.3: the server's detail is in the row itself, not only behind an "i".
    expect(txt(bad.querySelector('.why.bad'))).toBe('Capacity is not a number.');
    expect(bad.querySelector('app-info')).toBeNull();
    expect(txt(el)).toContain('Select all (2)');
    page.selectAll();
    fixture.detectChanges();
    expect(txt(el)).toContain('Save 2 ticked centers');
    expect(txt(el)).toContain('I checked the ticked centers and what each will do.');
    // Saved results always opens; step 2 needs a checked file.
    page.go(3);
    fixture.detectChanges();
    expect(txt(el)).toContain('Load the saved results');
    page.discard();
    page.go(2);
    expect(page.at()).toBe(1);
  });
  // Live test D9.3 (24 Dec 2026): a row with the address left out read "San Antonio ·" and "Needs fixing in the file",
  // with the column only behind the "i".
  it('names a blank required column in the row itself, by the template’s column name', async () => {
    const text = INTAKE_COLUMNS.join(',') + '\n,,Sample Hall,San Antonio,,Sample manager,,,Standby,,,\n';
    const { page, fixture } = await setup(text);
    page.rows.update((rows) =>
      rows.map((r) => ({ ...r, preview: { ...r.preview, errors: ['Check these columns in this row: address.'], row_token: null } })),
    );
    fixture.detectChanges();
    const row = (fixture.nativeElement as HTMLElement).querySelector('table.rows tbody tr')!;
    const txt = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
    await until(
      () => !!row.querySelector('.why.bad'),
      () => fixture.detectChanges(),
    );
    expect(txt(row)).toContain('San Antonio · no address');
    expect(txt(row.querySelector('.miss'))).toBe('no address');
    // The server's own "Check these columns" only repeats it, so the row says it once.
    expect(txt(row.querySelector('.why.bad'))).toBe('Fill in the address column.');
    expect(fixWords({ ...page.rows()[0].fields, manager: '' }, ['Use a barangay name exactly as it appears in the barangay list.'])).toBe(
      'Fill in the address and manager columns. Use a barangay name exactly as it appears in the barangay list.',
    );
  });
  // Live test D9.4 (24 Dec 2026): a file without the address column said only that the columns don't match.
  it('says which template column a file is missing, or has extra', async () => {
    const without = INTAKE_COLUMNS.filter((c) => c !== 'address');
    const csvWithout = without.join(',') + '\n' + without.map((c) => (c === 'name' ? 'Sample Hall' : '')).join(',') + '\n';
    expect(() => parseCentreCsv(csvWithout)).toThrow(
      'The file’s columns don’t match the template: the address column is missing. Download the template and keep its column row as it is.',
    );
    expect(() => parseCentreCsv([...INTAKE_COLUMNS, 'notes'].join(',') + '\n')).toThrow(
      'The file’s columns don’t match the template: it has a column the template doesn’t: notes.',
    );
    expect(() => parseCentreCsv([...INTAKE_COLUMNS].reverse().join(',') + '\n')).toThrow('its columns are in another order');
    // The page shows it and keeps Check the file closed.
    const { page } = await setup();
    const file = { name: 'centers.csv', size: csvWithout.length, text: async () => csvWithout };
    void page.pick({ target: { files: [file], value: '' } } as unknown as Event);
    await until(() => page.error().includes('the address column is missing'));
    expect(page.csv()).toBe('');
  });
});
