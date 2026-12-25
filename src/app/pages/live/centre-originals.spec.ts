import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { signal } from '@angular/core';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { LiveCentreOriginals } from './centre-originals';
import { CentreOriginalsApi } from '../../core/centre-originals-api';
import { CentreConfigurationApi } from '../../core/centre-configuration-api';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
const centre = '11111111-1111-4111-8111-111111111111',
  config = '22222222-2222-4222-8222-222222222222',
  evidence = '33333333-3333-4333-8333-333333333333',
  uuid = '44444444-4444-4444-8444-444444444444',
  fileid = '55555555-5555-4555-8555-555555555555';
const actions = ['View', 'View private configuration evidence', 'Record configuration evidence', 'View configuration history'];
const saved = {
  id: config,
  centre_id: centre,
  version: 2,
  profile_matches: true,
  current_profile_revision: 1,
  private_fields: 'included',
  evidence: [{ id: evidence, version: 1, kind: 'assessment', private: { subject: 'Synthetic private subject' } }],
};
const bundle = {
  configuration_id: config,
  evidence_id: evidence,
  configuration_version: 2,
  evidence_version: 1,
  private_fields: 'included',
  history_fields: 'included',
  current: null,
  history: [],
  purge_available: false,
};
const minimal = { uuid, kind: 'upload', centre_id: centre, configuration_id: config, evidence_id: evidence };
const intent = {
  client_uuid: uuid,
  intent_version: 1,
  configuration_id: config,
  evidence_id: evidence,
  state: 'reserved',
  file_id: null,
  committed_at: null,
  closed_at: null,
  definitive_no_publication: false,
  purge_available: false,
};
const original = {
  id: fileid,
  purpose: 'centre_configuration_evidence',
  mime: 'application/pdf',
  size: 5,
  sha256: 'a'.repeat(64),
  original_name: 'Synthetic.pdf',
  uploaded_by: 'actual-user',
  uploaded_at: '2026-10-16T12:00:00Z',
  scan_status: 'skipped',
  available: true,
  retention_policy: 'unknown_no_purge',
};
describe('connected originals recovery privacy and command boundaries', () => {
  let api: any, configs: any, person: any;
  const key = 'milagros.s05-oe.reference.v1:/api/v1:actual-user:viewer';
  beforeEach(() => {
    sessionStorage.clear();
    person = signal({
      id: 'viewer',
      scope: ['Bacolod'],
      tabs: { sakuna: { subs: ['centre-configuration'], items: {} } },
      superAdmin: false,
    });
    api = {
      context: vi.fn().mockResolvedValue({ person_id: 'viewer', actions: [...actions], limits: { max_bytes: 10485760 } }),
      get: vi.fn().mockImplementation(async () => structuredClone(bundle)),
      intent: vi.fn().mockResolvedValue(intent),
      file: vi.fn().mockResolvedValue(original),
      reserve: vi.fn().mockResolvedValue(intent),
      cancel: vi.fn(),
      transfer: vi.fn(),
      link: vi.fn(),
      download: vi.fn(),
    };
    configs = {
      identity: vi.fn().mockResolvedValue({ user: { id: 'actual-user' } }),
      centres: vi.fn().mockResolvedValue({
        items: [{ id: centre, configuration_id: config, name: 'Synthetic Center', barangay: 'Bacolod', profile_revision: 1 }],
        next_cursor: null,
      }),
      get: vi.fn().mockImplementation(async () => structuredClone(saved)),
      receipt: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveCentreOriginals],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ view: 'transfer' })), queryParamMap: of(convertToParamMap({ centre, evidence })) },
        },
        { provide: AccessService, useValue: { current: person, viewingAs: signal(false) } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: CentreOriginalsApi, useValue: api },
        { provide: CentreConfigurationApi, useValue: configs },
      ],
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function create() {
    const f = TestBed.createComponent(LiveCentreOriginals);
    f.detectChanges();
    await vi.waitFor(() => expect(f.componentInstance.busy()).toBe(false));
    return f;
  }
  async function select(c: LiveCentreOriginals) {
    vi.stubGlobal('crypto', { randomUUID: () => uuid, subtle: { digest: vi.fn().mockResolvedValue(new Uint8Array(32).buffer) } });
    const file = new File(['%PDF-'], 'Synthetic.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode('%PDF-').buffer });
    const input = { files: [file], value: 'chosen' };
    await c.selectFile({ target: input } as unknown as Event);
    expect(input.value).toBe('');
    expect(c.selectedFileInMemory).toBe(true);
    return file;
  }
  it('unavailable bytes still block attachment and download', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.uploaded.set({ ...original, available: false } as any);
    c.uploadReviewed.set(true);
    c.pending.set(minimal as any);
    c.intent.set({ ...intent, state: 'committed', file_id: fileid } as any);
    expect(c.canAttach()).toBe(false);
    await c.link('attach');
    await c.download({ ...original, available: false } as any);
    expect(api.link).not.toHaveBeenCalled();
    expect(api.download).not.toHaveBeenCalled();
  });
  it('unavailable current original can be explicitly unlinked once with exact versions/reason and retained unavailable history', async () => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { paramMap: of(convertToParamMap({ view: 'history' })), queryParamMap: of(convertToParamMap({ centre, evidence })) },
    });
    const missing = { ...original, available: false };
    api.get.mockResolvedValue({ ...bundle, current: missing });
    const f = await create(),
      c = f.componentInstance;
    vi.stubGlobal('crypto', { randomUUID: () => uuid });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.link.mockImplementation(async () => {
      configs.get.mockResolvedValue({ ...saved, version: 3, evidence: [{ ...saved.evidence[0], version: 2 }] });
      api.get.mockResolvedValue({
        ...bundle,
        configuration_version: 3,
        evidence_version: 2,
        current: null,
        history: [
          {
            configuration_id: config,
            evidence_id: evidence,
            file_id: fileid,
            action: 'unlink',
            reason: 'Synthetic unavailable correction',
            actor_user_id: 'actual-user',
            recorded_at: '2026-10-16T13:00:00Z',
            configuration_version: 3,
            evidence_version: 2,
            dependency_revision: 3,
            file: missing,
          },
        ],
      });
      return {
        client_uuid: uuid,
        configuration_id: config,
        centre_id: centre,
        resource_kind: 'evidence',
        resource_id: evidence,
        resource_version: 2,
        configuration_version: 3,
        dependency_revision: 3,
        recorded_at: '2026-10-16T13:00:00Z',
      };
    });
    c.reason = 'Synthetic unavailable correction';
    await c.link('unlink');
    expect(api.link).toHaveBeenCalledTimes(1);
    expect(api.link).toHaveBeenCalledWith(
      { configuration_id: config, evidence_id: evidence },
      'unlink',
      uuid,
      fileid,
      { expected_version: 1, expected_configuration_version: 2, profile_revision: 1 },
      'Synthetic unavailable correction',
    );
    expect(c.bundle()?.current).toBeNull();
    expect(c.bundle()?.history[0].file?.available).toBe(false);
    expect(c.bundle()?.history[0].reason).toBe('Synthetic unavailable correction');
    expect(c.pending()).toBeNull();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Synthetic unavailable correction');
    expect(f.nativeElement.textContent).not.toContain('actual-user');
    expect(f.nativeElement.textContent).toContain('can’t be opened now');
  });
  it('selects and hashes bytes locally without reserving', async () => {
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    expect(c.selected()?.size).toBe(5);
    expect(c.selected()?.mime).toBe('application/pdf');
    expect(c.selected()?.sha256).toBe('0'.repeat(64));
    expect(api.reserve).not.toHaveBeenCalled();
    c.clearSelection();
    expect(c.selected()).toBeNull();
  });
  it('failed reference write prevents reservation and keeps same UUID blocked', async () => {
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Error('No storage');
    });
    await c.reserve();
    expect(api.reserve).not.toHaveBeenCalled();
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.invalidRef()).toBe(true);
    expect(c.selected()).toBeNull();
    expect(c.writable()).toBe(false);
    await c.reserve();
    expect(api.reserve).not.toHaveBeenCalled();
  });
  it('reservation acknowledgment never auto-transfers, and loss never auto-reserves again', async () => {
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    expect(api.reserve).toHaveBeenCalledTimes(1);
    expect(api.transfer).not.toHaveBeenCalled();
    expect(c.canTransfer()).toBe(true);
    c.offline();
    expect(c.selectedFileInMemory).toBe(false);
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.canTransfer()).toBe(false);
  });
  it('ambiguous reservation keeps UUID and clears private file bytes, no retry', async () => {
    api.reserve.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.selectedFileInMemory).toBe(false);
    await c.reserve();
    expect(api.reserve).toHaveBeenCalledTimes(1);
  });
  it('transfer failure cannot be replayed and leaves the stored upload reference', async () => {
    api.transfer.mockRejectedValue(new DOMException('Unknown', 'AbortError'));
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    await c.transfer();
    expect(api.transfer).toHaveBeenCalledTimes(1);
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.canTransfer()).toBe(false);
    expect(c.selected()).toBeNull();
    await c.transfer();
    expect(api.transfer).toHaveBeenCalledTimes(1);
  });
  it('transfer validates returned file identity against local byte declaration', async () => {
    api.transfer.mockResolvedValue({ ...intent, state: 'committed', file_id: fileid });
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    await c.transfer();
    expect(c.uploaded()).toBeNull();
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.notice()).toContain('We could not confirm the upload.');
  });
  it('committed upload stays recoverable until attach reference is safely retained', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({ ...intent, state: 'committed', file_id: fileid });
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    await c.finishUploadReview();
    expect(c.canAttach()).toBe(true);
    const before = sessionStorage.getItem(key);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Error('Full');
    });
    await c.link('attach');
    expect(api.link).not.toHaveBeenCalled();
    expect(c.invalidRef()).toBe(true);
    expect(sessionStorage.getItem(key)).toBe(before);
  });
  // Words review (25 Dec 2026): both make a new version of the evidence, so the server no longer takes the center's approval.
  const undoes =
    'If this center’s readiness is approved or was sent for approval, this undoes it: check-in stops until it is saved, sent and approved again.';
  const showing = (view: string) =>
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { paramMap: of(convertToParamMap({ view })), queryParamMap: of(convertToParamMap({ centre, evidence })) },
    });
  it('attaching a file says, on its card and in the question, that it undoes the center’s approval', async () => {
    showing('attach');
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({ ...intent, state: 'committed', file_id: fileid });
    const f = await create(),
      c = f.componentInstance,
      sure = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await c.recover();
    await c.finishUploadReview();
    f.detectChanges();
    const text = (f.nativeElement as HTMLElement).textContent!;
    expect(text).toContain(undoes);
    // The server counts evidence without a file too, so nothing says that it counts only once one is attached.
    expect(text).not.toContain('counts only');
    await c.link('attach');
    expect(sure.mock.calls[0][0]).toBe('Attach this file to the evidence? ' + undoes);
    expect(api.link).not.toHaveBeenCalled();
  });
  it('removing a file says the same, above Remove and in the question', async () => {
    showing('history');
    api.get.mockResolvedValue({ ...bundle, current: original });
    const f = await create(),
      c = f.componentInstance,
      sure = vi.spyOn(window, 'confirm').mockReturnValue(false);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain(undoes);
    c.reason = 'Wrong scan';
    await c.link('unlink');
    expect(sure.mock.calls[0][0]).toBe('Remove this file from the evidence? The file and its history are kept. ' + undoes);
    expect(api.link).not.toHaveBeenCalled();
  });
  it('fresh action loss clears previously recovered original and private comparison', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({ ...intent, state: 'committed', file_id: fileid });
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    expect(c.uploaded()).not.toBeNull();
    api.context.mockResolvedValue({
      person_id: 'viewer',
      actions: ['View', 'View configuration history'],
      limits: { max_bytes: 10485760 },
    });
    api.get.mockResolvedValue({ ...bundle, private_fields: 'withheld', history_fields: 'withheld' });
    configs.get.mockResolvedValue({
      ...saved,
      private_fields: 'withheld',
      evidence: [{ id: evidence, version: 1, kind: 'assessment', private: null }],
    });
    await c.refresh();
    expect(c.uploaded()).toBeNull();
    expect(c.intent()).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(c.bundle()?.private_fields).toBe('withheld');
    expect(c.pending()?.uuid).toBe(uuid);
  });
  it('loads saved evidence without reserve/cancel/transfer/link side effects', async () => {
    const f = await create(),
      c = f.componentInstance;
    expect(c.evidence()?.id).toBe(evidence);
    expect(c.record()?.version).toBe(2);
    f.detectChanges();
    await f.whenStable();
    expect((f.nativeElement.querySelectorAll('select')[0] as HTMLSelectElement).value).toBe(centre);
    expect((f.nativeElement.querySelectorAll('select')[1] as HTMLSelectElement).value).toBe(evidence);
    expect(c.privateRead()).toBe(true);
    for (const k of ['reserve', 'cancel', 'transfer', 'link']) expect(api[k]).not.toHaveBeenCalled();
  });
  it('successful current reads replace the cleared-cache status and preserve readonly behavior', async () => {
    const f = await create(),
      c = f.componentInstance;
    expect(c.phase()).toBe('ready');
    await c.refresh();
    expect(c.phase()).toBe('ready');
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role=status]').textContent).toContain('This evidence is up to date on this page.');
    for (const k of ['reserve', 'cancel', 'transfer', 'link']) expect(api[k]).not.toHaveBeenCalled();
  });
  for (const raw of ['{broken', 'null', '{"uuid":"bad"}'])
    it('preserves corrupt raw and blocks new intents: ' + raw, async () => {
      sessionStorage.setItem(key, raw);
      const f = await create(),
        c = f.componentInstance;
      expect(c.invalidRef()).toBe(true);
      expect(c.writable()).toBe(false);
      await c.reserve();
      expect(api.reserve).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(key)).toBe(raw);
      f.detectChanges();
      expect(f.nativeElement.textContent).toContain('no new upload can be started here');
    });
  it('unreadable storage fails closed without deletion', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw Error('Unreadable');
      }),
      remove = vi.spyOn(Storage.prototype, 'removeItem');
    const f = await create();
    expect(f.componentInstance.invalidRef()).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    get.mockRestore();
  });
  it('reload restores only upload identifiers, never reclaims a reserved transfer', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    const f = await create(),
      c = f.componentInstance;
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.selected()).toBeNull();
    await c.recover();
    expect(c.intent()?.state).toBe('reserved');
    expect(c.canTransfer()).toBe(false);
    expect(api.transfer).not.toHaveBeenCalled();
    expect(c.pending()?.uuid).toBe(uuid);
  });
  it('404 remains unresolved and no new reservation or UUID is sent', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Unknown'));
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.writable()).toBe(false);
    await c.reserve();
    expect(api.reserve).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(key)).toBe(JSON.stringify(minimal));
  });
  it('only explicit terminal no-publication plus current GET clears upload reference', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({
      ...intent,
      state: 'closed_without_commit',
      definitive_no_publication: true,
      closed_at: '2026-10-16T12:00:00Z',
    });
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    expect(c.pending()).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(c.notice()).toBe('This upload was canceled, so the evidence has no file from it. You can start a new one.');
    expect(api.cancel).not.toHaveBeenCalled();
  });
  it('committed recovery keeps reference until distinct attach and clears private caches on offline', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({ ...intent, state: 'committed', file_id: fileid, committed_at: '2026-10-16T12:00:00Z' });
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    await c.finishUploadReview();
    expect(c.canAttach()).toBe(true);
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.uploaded()?.id).toBe(fileid);
    c.reason = 'Private reason';
    c.offline();
    expect(c.uploaded()).toBeNull();
    expect(c.bundle()).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(c.reason).toBe('');
    expect(c.pending()?.uuid).toBe(uuid);
    expect(c.canAttach()).toBe(false);
  });
  it('withheld is distinct from no original and never enables upload', async () => {
    api.context.mockResolvedValue({
      person_id: 'viewer',
      actions: ['View', 'View configuration history'],
      limits: { max_bytes: 10485760 },
    });
    api.get.mockResolvedValue({ ...bundle, private_fields: 'withheld', history_fields: 'withheld' });
    configs.get.mockResolvedValue({
      ...saved,
      private_fields: 'withheld',
      evidence: [{ id: evidence, version: 1, kind: 'assessment', private: null }],
    });
    const f = await create(),
      c = f.componentInstance;
    f.detectChanges();
    expect(c.bundle()?.private_fields).toBe('withheld');
    expect(c.writable()).toBe(false);
    expect(f.nativeElement.textContent).toContain('You can’t see this evidence’s files');
    expect(f.nativeElement.textContent).not.toContain('This is not a statement that no original exists');
  });
  it('late current reads cannot restore private state after context failure', async () => {
    const f = await create(),
      c = f.componentInstance;
    let resolve!: (v: any) => void;
    api.get.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const refresh = c.refresh();
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    c.offline();
    resolve({ ...bundle, current: original });
    await refresh;
    expect(c.bundle()).toBeNull();
    expect(c.uploaded()).toBeNull();
    expect(c.selected()).toBeNull();
  });
  it('failed private current GET removes cached files/receipt/history/forms', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.uploaded.set(original as any);
    c.reason = 'Private canary';
    api.get.mockRejectedValue(new ApiError(503, 'UNAVAILABLE', 'Unavailable'));
    await c.refresh();
    expect(c.bundle()).toBeNull();
    expect(c.uploaded()).toBeNull();
    expect(c.reason).toBe('');
    expect(c.ctx()).toBeNull();
  });
  // C2 (25 Dec 2026): "Reserve target → single transfer…", and "Abort transport" that went grey while the file was checked.
  it('C2: the steps read in plain words, and Stop works from the first byte until the file is checked', async () => {
    let sent!: (loaded: number, total: number) => void, stopped!: AbortSignal;
    api.transfer.mockImplementation(
      (_t: unknown, _id: string, _file: File, progress: typeof sent, signal: AbortSignal) =>
        new Promise((_done, no) => {
          sent = progress;
          stopped = signal;
          signal.addEventListener('abort', () => no(new DOMException('Stopped', 'AbortError')));
        }),
    );
    const f = await create(),
      c = f.componentInstance,
      el = f.nativeElement as HTMLElement;
    const button = (name: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === name)!;
    await select(c);
    f.detectChanges();
    button('Start the upload').click();
    await vi.waitFor(() => expect(c.canTransfer()).toBe(true));
    f.detectChanges();
    expect(button('Stop').disabled).toBe(true);
    button('Upload the file').click();
    f.detectChanges();
    expect(button('Stop').disabled).toBe(false);
    sent(5, 5);
    f.detectChanges();
    expect(el.textContent).toContain('Uploaded. The file is being checked…');
    expect(button('Stop').disabled).toBe(false);
    button('Stop').click();
    expect(stopped.aborted).toBe(true);
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    f.detectChanges();
    expect(el.textContent).toContain('We could not confirm the upload.');
    expect(button('Check if it was uploaded').disabled).toBe(false);
    expect(button('Cancel this upload').disabled).toBe(false);
    for (const word of ['bytes', 'transfer', 'intent', 'serialized', 'reference', 'Original'])
      expect(el.textContent!.toLowerCase()).not.toContain(word.toLowerCase());
  });
  it('refuses mismatched intent identity without clearing pending storage', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({ ...intent, evidence_id: centre });
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    expect(c.intent()).toBeNull();
    expect(c.pending()?.uuid).toBe(uuid);
    expect(sessionStorage.getItem(key)).toBe(JSON.stringify(minimal));
  });
});
