import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './api-client';
import { API_CONFIG } from './api-config';
import { FILE_COPY, FilesApi, fileKind, fileName, fileProblem, fileSize, fileType, sampleFiles } from './files-api';

const ID = '0b6f8f5e-1c1e-4a51-9a51-5e0b8b8a0001';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) => json(status, { error: { code, message: 'Synthetic ' + code } });
let n = 0;
const signed = () => ({
  url: 'http://localhost:3000/api/v1/files/' + ID + '/raw?exp=' + ++n + '&sig=synthetic-sig-' + n,
  path: '/api/v1/files/' + ID + '/raw?exp=' + n + '&sig=synthetic-sig-' + n,
  expires_at: '2026-11-09T00:05:00Z',
});

function setup(mode: 'api' | 'local' = 'api') {
  const api = { get: vi.fn(), url: (p: string) => '/api/v1' + p };
  TestBed.configureTestingModule({
    providers: [
      { provide: ApiClient, useValue: api },
      { provide: API_CONFIG, useValue: { mode, baseUrl: mode === 'api' ? '/api/v1' : null } },
    ],
  });
  return { api, files: TestBed.inject(FilesApi) };
}

describe('file words', () => {
  it('opens images inline, PDFs in a tab, and anything else as a download', () => {
    expect(fileKind('image/jpeg')).toBe('image');
    expect(fileKind('image/png')).toBe('image');
    expect(fileKind('application/pdf')).toBe('pdf');
    expect(fileKind('application/zip')).toBe('other');
    expect(fileKind(undefined)).toBe('other');
  });
  it('names the type, size and file', () => {
    expect(fileType('image/jpeg')).toBe('JPEG image');
    expect(fileType('video/mp4')).toBe('MP4 video');
    expect(fileType('application/pdf')).toBe('PDF');
    expect(fileType('text/csv')).toBe('text/csv');
    expect(fileSize(512)).toBe('512 B');
    expect(fileSize(86_016)).toBe('84 KB');
    expect(fileSize(1_258_291)).toBe('1.2 MB');
    expect(fileSize(2 * 1024 * 1024)).toBe('2 MB');
    expect(fileName({ original_name: 'Synthetic ID.jpg' }, 0)).toBe('Synthetic ID.jpg');
    expect(fileName({ original_name: null }, 1)).toBe('Attachment 2');
  });
  it('says plainly why a file cannot be opened', () => {
    expect(fileProblem(new ApiError(403, 'FILE_FORBIDDEN', ''))).toBe("You don't have access to this file.");
    expect(fileProblem(new ApiError(404, 'NOT_FOUND', ''))).toBe('This file was removed.');
    expect(fileProblem(new ApiError(503, 'STORAGE_UNAVAILABLE', ''))).toBe('File storage is unavailable, try again.');
    expect(fileProblem(new ApiError(403, 'URL_EXPIRED', ''))).toBe(FILE_COPY.expired);
    expect(fileProblem(new Error('boom'))).toBe('Something went wrong. Try again.');
  });
  it('makes clearly labeled synthetic placeholders for sample mode', () => {
    const [id] = sampleFiles('One (1) valid government-issued ID');
    expect(id.sample).toBe(true);
    expect(id.original_name).toMatch(/^Sample .*\.jpg$/);
    const [pdf] = sampleFiles('Barangay Certificate of Indigency');
    expect(pdf.mime).toBe('application/pdf');
    expect(pdf.original_name).toMatch(/^Sample /);
  });
});

describe('FilesApi', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads the details with GET /files/:id', async () => {
    const { api, files } = setup();
    api.get.mockResolvedValue({ id: ID, mime: 'application/pdf', size: 10, original_name: 'Synthetic.pdf' });
    await files.meta(ID);
    expect(api.get).toHaveBeenCalledWith('/files/' + ID);
  });

  it('asks for a new signed link on every open, and fetches without credentials or cache', async () => {
    const { api, files } = setup();
    api.get.mockImplementation(async () => signed());
    // A string body, not a Blob: on some Node builds the test DOM's Blob and fetch's Response come from different realms.
    fetchMock.mockImplementation(
      async () => new Response('SAMPLE DOCUMENT', { status: 200, headers: { 'content-type': 'application/pdf' } }),
    );
    expect(await (await files.bytes(ID)).text()).toBe('SAMPLE DOCUMENT');
    await files.bytes(ID);
    expect(api.get.mock.calls.map((c) => c[0])).toEqual(['/files/' + ID + '/url', '/files/' + ID + '/url']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).not.toBe(fetchMock.mock.calls[1][0]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  });

  it('asks again once when the link has expired by the time it is used', async () => {
    const { api, files } = setup();
    api.get.mockImplementation(async () => signed());
    fetchMock
      .mockResolvedValueOnce(err(403, 'URL_EXPIRED'))
      .mockResolvedValueOnce(new Response('x', { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    const blob = await files.bytes(ID);
    expect(blob.size).toBe(1);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).not.toBe(fetchMock.mock.calls[1][0]);
  });

  it('does not loop on a link that keeps expiring', async () => {
    const { api, files } = setup();
    api.get.mockImplementation(async () => signed());
    fetchMock.mockImplementation(async () => err(403, 'URL_EXPIRED'));
    await expect(files.bytes(ID)).rejects.toMatchObject({ code: 'URL_EXPIRED' });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('passes on storage, removal and access errors as they are', async () => {
    const { api, files } = setup();
    api.get.mockImplementation(async () => signed());
    fetchMock.mockResolvedValueOnce(err(503, 'STORAGE_UNAVAILABLE'));
    await expect(files.bytes(ID)).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    fetchMock.mockResolvedValueOnce(err(404, 'NOT_FOUND'));
    await expect(files.bytes(ID)).rejects.toMatchObject({ status: 404 });
    api.get.mockRejectedValueOnce(new ApiError(403, 'FILE_FORBIDDEN', 'Synthetic'));
    await expect(files.bytes(ID)).rejects.toMatchObject({ status: 403, code: 'FILE_FORBIDDEN' });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(files.bytes(ID)).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('never stores a signed link', async () => {
    const { api, files } = setup();
    api.get.mockImplementation(async () => signed());
    fetchMock.mockImplementation(async () => new Response('x', { status: 200 }));
    await files.bytes(ID);
    const saved = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(saved).not.toContain('sig=');
    expect(saved).not.toContain('/raw');
  });

  it('is in sample mode without a server', () => {
    expect(setup('local').files.sample).toBe(true);
    TestBed.resetTestingModule();
    expect(setup('api').files.sample).toBe(false);
  });
});
