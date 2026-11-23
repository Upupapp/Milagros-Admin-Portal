import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ApiClient } from './api-client';
import { CentreOriginalsApi } from './centre-originals-api';
describe('originals frozen operation binding', () => {
  const t = { configuration_id: 'config', evidence_id: 'evidence' },
    versions = { expected_version: 1, expected_configuration_version: 2, profile_revision: 1 };
  let api: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    api = { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}) };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: api }] });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('one XHR transfer has one file part, no fields, and no 401 replay', async () => {
    let sends = 0;
    class Xhr {
      upload: any = {};
      onload: any;
      onerror: any;
      ontimeout: any;
      onabort: any;
      timeout = 0;
      status = 401;
      statusText = 'Unauthorized';
      responseText = '{"error":{"code":"UNAUTHORIZED","message":"Expired"}}';
      open = vi.fn();
      setRequestHeader = vi.fn();
      abort() {}
      send(body: FormData) {
        sends++;
        expect([...body.keys()]).toEqual(['file']);
        queueMicrotask(() => this.onload());
      }
    }
    vi.stubGlobal('XMLHttpRequest', Xhr);
    Object.assign(api, { token: () => 'synthetic-test-token', viewAs: () => null, url: (p: string) => p });
    const c = TestBed.inject(CentreOriginalsApi);
    await expect(c.transfer(t, 'uuid', new File(['%PDF-'], 'Synthetic.pdf'), () => {}, new AbortController().signal)).rejects.toMatchObject(
      { status: 401 },
    );
    expect(sends).toBe(1);
    expect(api.post).not.toHaveBeenCalled();
  });
  it('an already aborted transfer sends no bytes', async () => {
    const xhr = vi.fn();
    vi.stubGlobal('XMLHttpRequest', xhr);
    const abort = new AbortController();
    abort.abort();
    await expect(
      TestBed.inject(CentreOriginalsApi).transfer(t, 'uuid', new File(['x'], 'Synthetic.pdf'), () => {}, abort.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(xhr).not.toHaveBeenCalled();
  });
  it('binds saved targets and minimal UUID GET separately from metadata', () => {
    const c = TestBed.inject(CentreOriginalsApi);
    void c.intent(t, 'uuid');
    void c.file(t, 'uuid');
    expect(api.get.mock.calls.map((c) => c[0])).toEqual([
      '/staff/centre-configurations/config/evidence/evidence/originals/intents/uuid',
      '/staff/centre-configurations/config/evidence/evidence/originals/intents/uuid/file',
    ]);
  });
  it('reserve and fence never enable ApiClient automatic 401 replay', () => {
    const c = TestBed.inject(CentreOriginalsApi);
    void c.reserve(t, 'uuid', versions, { size: 1, sha256: 'a'.repeat(64), original_name: 'Synthetic.pdf' });
    void c.cancel(t, 'uuid');
    expect(api.post.mock.calls[0][2]).toEqual({ retried: true });
    expect(api.post.mock.calls[1].slice(1)).toEqual([{}, { retried: true }]);
  });
  it('attach/unlink use all expected versions and independent commands', () => {
    const c = TestBed.inject(CentreOriginalsApi);
    void c.link(t, 'attach', 'attach-id', 'file', versions);
    void c.link(t, 'unlink', 'unlink-id', 'file', versions, 'Synthetic correction');
    expect(api.post.mock.calls[0][1]).toEqual({ client_uuid: 'attach-id', file_id: 'file', ...versions });
    expect(api.post.mock.calls[1][1]).toEqual({ client_uuid: 'unlink-id', file_id: 'file', ...versions, reason: 'Synthetic correction' });
    expect(api.post.mock.calls.every((c) => c[2].retried)).toBe(true);
  });
});
