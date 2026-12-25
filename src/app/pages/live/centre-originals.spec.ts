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
    localStorage.clear();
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
  const committed = { ...intent, state: 'committed', file_id: fileid, committed_at: '2026-10-16T12:00:00Z' };
  /** A file that arrived and was checked: the page is one press from attaching it. */
  async function readyToAttach() {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue(committed);
    const f = await create(),
      c = f.componentInstance;
    await c.recover();
    await c.finishUploadReview();
    expect(c.canAttach()).toBe(true);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    return { f, c };
  }
  // read-care no. 3 (25 Dec 2026): a clear no was told as "we could not confirm", and the page could never be used again.
  it('no. 3: a refused Attach says nothing was saved, and the same file can be attached after a new check', async () => {
    const { c } = await readyToAttach();
    api.link.mockImplementationOnce(async () => {
      configs.get.mockImplementation(async () => ({ ...structuredClone(saved), version: 3 }));
      api.get.mockImplementation(async () => ({ ...structuredClone(bundle), configuration_version: 3 }));
      throw new ApiError(409, 'VERSION_CONFLICT', 'stale');
    });
    await c.link('attach');
    expect(c.error()).toBe(
      'Nothing was saved: this center’s setup changed meanwhile. Open Upload and check the file again, then attach it.',
    );
    expect(c.notice()).toBe('');
    expect(sessionStorage.getItem(key)).toBe(JSON.stringify(minimal));
    expect(c.pending()).toEqual(minimal);
    expect(c.uploaded()?.id).toBe(fileid);
    await c.finishUploadReview();
    expect(c.error()).toBe('');
    expect(c.canAttach()).toBe(true);
    api.link.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.link('attach');
    expect(api.link.mock.calls[1][4]).toEqual({ expected_version: 1, expected_configuration_version: 3, profile_revision: 1 });
    expect(api.link.mock.calls[1][2]).not.toBe(api.link.mock.calls[0][2]);
  });
  it('no. 3: when the evidence got another file first, the upload is let go and the page works on', async () => {
    const { c } = await readyToAttach();
    api.link.mockImplementationOnce(async () => {
      api.get.mockImplementation(async () => ({ ...structuredClone(bundle), current: { ...original, id: centre } }));
      throw new ApiError(409, 'VERSION_CONFLICT', 'stale');
    });
    await c.link('attach');
    expect(c.error()).toContain('This evidence has another file now, so yours can’t be attached.');
    expect(c.pending()).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(c.writable()).toBe(true);
  });
  it('no. 3: a refused Remove saves nothing, keeps the reason typed and can be pressed again', async () => {
    api.get.mockImplementation(async () => ({ ...structuredClone(bundle), current: original }));
    const f = await create(),
      c = f.componentInstance;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    c.reason = 'Sample reason';
    api.link.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale'));
    await c.link('unlink');
    expect(c.error()).toBe(
      'Nothing was saved: this center’s setup changed meanwhile. Your reason is still here: remove the file again if it should still go.',
    );
    expect(c.pending()).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(c.reason).toBe('Sample reason');
    expect(c.writable()).toBe(true);
  });
  it('no. 3: refused, and the evidence can’t be read again: still "nothing was saved", and the upload keeps its note', async () => {
    const { c } = await readyToAttach();
    api.link.mockImplementationOnce(async () => {
      api.get.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
      throw new ApiError(409, 'VERSION_CONFLICT', 'stale');
    });
    await c.link('attach');
    expect(c.error()).toBe('Nothing was saved: this center’s setup changed meanwhile. This evidence couldn’t be read again. Press Reload.');
    expect(c.bundle()).toBeNull();
    expect(sessionStorage.getItem(key)).toBe(JSON.stringify(minimal));
  });
  for (const lost of [new ApiError(0, 'NETWORK', ''), new ApiError(500, 'INTERNAL', '')])
    it('no. 3: without a clear answer (' + lost.code + ') it still can’t tell, and nothing is sent again', async () => {
      const { c } = await readyToAttach();
      api.link.mockRejectedValueOnce(lost);
      await c.link('attach');
      expect(c.notice()).toContain('We could not confirm that it was saved.');
      expect(c.pending()?.kind).toBe('attach');
      expect(JSON.parse(sessionStorage.getItem(key)!).kind).toBe('attach');
      await c.link('attach');
      expect(api.link).toHaveBeenCalledTimes(1);
    });
  // read-care no. 7 (25 Dec 2026): "The file may have arrived" for a file the server had refused, and never the reason.
  it('no. 1: an Attach that never arrived gives the uploaded file back, to attach after a new check', async () => {
    const { c } = await readyToAttach();
    api.link.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.link('attach');
    expect(JSON.parse(sessionStorage.getItem(key)!)).toMatchObject({ kind: 'attach', upload: uuid });
    configs.receipt.mockRejectedValue(new ApiError(403, 'MISSING_ACTION', 'denied'));
    await c.recover();
    expect(c.pending()?.kind).toBe('attach');
    expect(c.notice()).toContain('We still can’t tell if it was saved.');
    configs.receipt.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unknown'));
    await c.recover();
    expect(c.pending()).toEqual(minimal);
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(minimal);
    expect(c.notice()).toBe('It was not saved: the file isn’t attached yet. Check the file in Upload, then open Attach.');
    expect(api.link).toHaveBeenCalledTimes(1);
    await c.finishUploadReview();
    expect(c.canAttach()).toBe(true);
  });
  it('no. 1: a Remove that never arrived says the file is still there, and frees the page', async () => {
    api.get.mockImplementation(async () => ({ ...structuredClone(bundle), current: original }));
    const f = await create(),
      c = f.componentInstance;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    c.reason = 'Sample reason';
    api.link.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await c.link('unlink');
    expect(c.pending()?.kind).toBe('unlink');
    configs.receipt.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'unknown'));
    await c.recover();
    expect(c.pending()).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(c.notice()).toContain('It was not saved, so the file is still on this evidence.');
    expect(api.link).toHaveBeenCalledTimes(1);
  });
  it('no. 1: the note of an unclear Attach is still read after a reload', async () => {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        configuration_id: config,
        evidence_id: evidence,
        uuid: fileid,
        kind: 'attach',
        centre_id: centre,
        upload: uuid,
      }),
    );
    const f = await create();
    expect(f.componentInstance.invalidRef()).toBe(false);
    expect(f.componentInstance.pending()?.upload).toBe(uuid);
  });
  it('no. 7: a refused file shows the server’s reason and the way on', async () => {
    api.transfer.mockRejectedValue(new ApiError(422, 'INVALID_ORIGINAL', 'Unreadable, encrypted or over-limit original'));
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    await c.transfer();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain("This file can't be read. It may be damaged, password-protected or too large.");
    expect(f.nativeElement.textContent).toContain('The file was not accepted. Cancel this upload and choose another file.');
    expect(f.nativeElement.textContent).not.toContain('may have arrived');
    expect(c.pending()?.uuid).toBe(uuid);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.cancel.mockResolvedValue({
      ...intent,
      state: 'closed_without_commit',
      definitive_no_publication: true,
      closed_at: '2026-10-16T12:00:00Z',
    });
    await c.cancel();
    expect(c.notice()).toBe('The upload was canceled. You can start a new one.');
    expect(c.error()).toBe('');
    expect(c.writable()).toBe(true);
  });
  it('no. 7: a file the server was too busy to take can be sent again, without choosing it anew', async () => {
    api.transfer.mockRejectedValueOnce(new ApiError(503, 'ORIGINAL_BUSY', 'Only one'));
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    await c.transfer();
    expect(c.error()).toBe('Another file is being uploaded right now. Wait a moment and try again.');
    expect(c.notice()).toBe('The file wasn’t sent yet. Press Upload the file again.');
    expect(c.canTransfer()).toBe(true);
    api.transfer.mockResolvedValueOnce({ ...committed });
    await c.transfer();
    expect(api.transfer).toHaveBeenCalledTimes(2);
    expect(api.reserve).toHaveBeenCalledTimes(1);
  });
  it('no. 7: a file that stopped half way is no longer "on its way"', async () => {
    sessionStorage.setItem(key, JSON.stringify(minimal));
    api.intent.mockResolvedValue({ ...intent, state: 'receiving' });
    const f = await create();
    await f.componentInstance.recover();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('The file didn’t fully arrive. Cancel this upload, then start again.');
    expect(f.nativeElement.textContent).not.toContain('on its way');
  });
  it('a refused start leaves nothing open, says why and keeps the file chosen', async () => {
    api.reserve.mockRejectedValueOnce(new ApiError(409, 'ORIGINAL_CONFLICT', 'Resolve the existing upload'));
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    expect(c.error()).toContain('The upload didn’t start, so nothing was uploaded. Another upload of yours is still open');
    expect(c.pending()).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(c.selected()?.name).toBe('Synthetic.pdf');
    await c.reserve();
    expect(api.reserve).toHaveBeenCalledTimes(2);
    expect(c.canTransfer()).toBe(true);
  });
  // Review of 25 Dec 2026, no. 4: the server takes one upload a person, and a closed tab was the only one that knew it.
  const left = 'milagros.evidence-upload.v1:/api/v1:actual-user:viewer';
  const leftover = { configuration_id: config, evidence_id: centre, uuid: fileid, sending: 0 };
  const closed = { ...intent, client_uuid: fileid, state: 'closed_without_commit', definitive_no_publication: true };
  it('no. 4: an upload left behind in a closed tab is canceled before a new one starts', async () => {
    localStorage.setItem(left, JSON.stringify(leftover));
    api.cancel.mockResolvedValue(closed);
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    expect(api.cancel).toHaveBeenCalledTimes(1);
    expect(api.cancel).toHaveBeenCalledWith(expect.objectContaining({ evidence_id: centre }), fileid);
    expect(api.cancel.mock.invocationCallOrder[0]).toBeLessThan(api.reserve.mock.invocationCallOrder[0]);
    // The new one is remembered instead, by its numbers only.
    expect(JSON.parse(localStorage.getItem(left)!)).toEqual({ configuration_id: config, evidence_id: evidence, uuid, sending: 0 });
    expect(c.canTransfer()).toBe(true);
  });
  it('no. 4: nothing starts while the old one can’t be reached or is still being sent, and the file stays chosen', async () => {
    localStorage.setItem(left, JSON.stringify(leftover));
    api.cancel.mockRejectedValue(new ApiError(0, 'NETWORK', ''));
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    expect(c.error()).toContain('Nothing was uploaded. Try again when your connection is back.');
    localStorage.setItem(left, JSON.stringify({ ...leftover, sending: Date.now() }));
    await c.reserve();
    expect(c.error()).toContain('Another file of yours is still being uploaded, maybe in another tab.');
    expect(api.cancel).toHaveBeenCalledTimes(1);
    expect(api.reserve).not.toHaveBeenCalled();
    expect(c.pending()).toBeNull();
    expect(c.selected()).not.toBeNull();
    expect(c.writable()).toBe(true);
  });
  it('no. 4: a server that answers never holds a new upload up, and one that arrived is forgotten', async () => {
    localStorage.setItem(left, JSON.stringify(leftover));
    api.cancel.mockRejectedValue(new ApiError(503, 'ORIGINAL_QUOTA', ''));
    api.transfer.mockResolvedValue(committed);
    const f = await create(),
      c = f.componentInstance;
    await select(c);
    await c.reserve();
    expect(api.reserve).toHaveBeenCalledOnce();
    await c.transfer();
    expect(localStorage.getItem(left)).toBeNull();
  });
});
