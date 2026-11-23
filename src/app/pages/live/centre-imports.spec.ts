import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CentreProfilesApi, blankCentreProfile } from '../../core/centre-profiles-api';
import { CentreImportsApi, ImportCommand } from '../../core/centre-imports-api';
import { INTAKE_COLUMNS } from '../../core/centre-intake';
import { LiveCentreImports } from './centre-imports';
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
async function setup() {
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
      rows: [1, 2].map((i) => ({
        key: String(i),
        line: i + 1,
        errors: [],
        row_token: 'private-ticket-' + i,
        suggested_decision: 'Create',
      })),
    })),
    commit: vi.fn().mockImplementation(async (j, k, b) => output(j, k, b)),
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
  page.csv.set(csv);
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
    api.commit.mockImplementation(async (j, k, b) => output(j, k, b, 'Skipped'));
    await page.commitSelected();
    expect(api.commit).toHaveBeenCalledTimes(1);
    expect(page.results()[0].status).toBe('Skipped');
    expect(page.rows()[1].command).toBeNull();
    expect(page.results()[0].receipt).toBeNull();
  });
  it('treats2xx Failed as failed, preserves successful rows and never recommits final rows', async () => {
    const { page, api } = await setup();
    api.commit.mockImplementation(async (j, k, b) => output(j, k, b, k === '1' ? 'Saved' : 'Failed'));
    selectAll(page);
    await page.commitSelected();
    expect(page.results().map((r) => r.status)).toEqual(['Saved', 'Failed']);
    page.confirmed.set(true);
    await page.commitSelected();
    expect(api.commit).toHaveBeenCalledTimes(2);
  });
  it('stops on ambiguity, reads results and retries the identical body/UUID only explicitly', async () => {
    const { page, api } = await setup();
    api.commit.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    selectAll(page);
    await page.commitSelected();
    expect(api.commit).toHaveBeenCalledTimes(1);
    const body = api.commit.mock.calls[0][2];
    expect(page.unresolved()).toBe(true);
    page.retry('1');
    expect(api.commit).toHaveBeenCalledTimes(1);
    api.results.mockResolvedValue({
      job_id: page.job(),
      source_digest: 'digest',
      result_expires_at: 'later',
      items: [],
      next_cursor: null,
    });
    page.readResults();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    page.retry('1');
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(api.commit.mock.calls[1][2]).toEqual(body);
    expect(page.results()[0].status).toBe('Saved');
    expect(page.rows()[1].command).toBeNull();
  });
  it('recovers a lost successful response without issuing another commit', async () => {
    const { page, api } = await setup();
    api.commit.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    selectAll(page);
    await page.commitSelected();
    const [j, k, b] = api.commit.mock.calls[0];
    api.results.mockResolvedValue({ job_id: j, items: [output(j, k, b)], result_expires_at: 'later', next_cursor: null });
    page.readResults();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.unresolved()).toBe(false);
    page.retry('1');
    expect(api.commit).toHaveBeenCalledTimes(1);
    expect(page.rows()[0].result?.status).toBe('Saved');
    expect(page.rows()[1].command).toBeNull();
  });
  it('allows exact retry after job404 without treating absence as a durable failure', async () => {
    const { page, api } = await setup();
    api.commit.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    selectAll(page);
    await page.commitSelected();
    api.results.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unavailable'));
    page.readResults();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.reconciled()).toBe(true);
    expect(page.rows()[0].result).toBeNull();
    page.retry('1');
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(api.commit.mock.calls[1][2]).toEqual(api.commit.mock.calls[0][2]);
  });
  it('requires every result page before unresolved retry and stops repeated cursors', async () => {
    const { page, api } = await setup();
    api.commit.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    selectAll(page);
    await page.commitSelected();
    api.results.mockResolvedValue({ job_id: page.job(), items: [], result_expires_at: 'later', next_cursor: 'same' });
    page.readResults();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.reconciled()).toBe(false);
    page.readResults(true);
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.error()).toContain('repeated a cursor');
    page.retry('1');
    expect(api.commit).toHaveBeenCalledTimes(1);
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
    api.commit.mockRejectedValue(new ApiError(status, 'NO_ACCESS', 'denied'));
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
    expect(api.commit).not.toHaveBeenCalled();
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
      expect(api.commit).not.toHaveBeenCalled();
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
});
