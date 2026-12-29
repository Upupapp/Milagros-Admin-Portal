import { Toasts } from '../../core/toast';
import { plainKey } from '../../core/plain-words';
import { Component, DestroyRef, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { loadApiSession } from '../../core/session';
import { ApiError, describeError, isStaleWrite } from '../../core/api-client';
import { neverArrived } from '../../core/lost-answer';
import { OTHER_UPLOAD_OPEN, UnfinishedUpload } from '../../core/unfinished-upload';
import { CentreConfigurationApi, OCentre, OView, OReceipt } from '../../core/centre-configuration-api';
import {
  CentreOriginalsApi,
  OriginalContext,
  OriginalTarget,
  OriginalIntent,
  OriginalFile,
  OriginalDeclaration,
  Originals,
  originalDigest,
  originalMime,
  saidNo,
} from '../../core/centre-originals-api';
import { dateTime } from '../../core/dates';
import { fileSize } from '../../core/files-api';
/** `upload` is the uploaded file an attach was for, so its own note can come back when the attach never arrived. */
export type OriginalReference = OriginalTarget & {
  uuid: string;
  kind: 'upload' | 'attach' | 'unlink';
  centre_id: string;
  upload?: string;
};
/** Where the file is on its way to the evidence. The page's buttons go by the key, never by the words (C2, 25 Dec 2026). */
const PHASES = {
  cleared: 'Nothing is shown yet.',
  withheld: 'You can’t see this evidence’s files.',
  ready: 'This evidence is up to date on this page.',
  chosen: 'Chosen, not uploaded yet.',
  starting: 'Starting the upload…',
  started: 'Ready to send. Nothing was uploaded yet.',
  'start-unsure': 'We could not confirm that the upload started.',
  uploading: 'Uploading…',
  checking: 'Uploaded. The file is being checked…',
  uploaded: 'Uploaded. Now attach it.',
  unreadable: 'Uploaded, but the file can’t be opened.',
  unsure: 'We could not confirm the upload. Check it before trying again.',
  unfinished: 'The upload isn’t finished.',
  refused: 'The file was not accepted.',
  canceling: 'Canceling the upload…',
  canceled: 'The upload was canceled.',
  'cancel-unsure': 'We could not confirm the cancel.',
  attached: 'Attached to the evidence.',
  removed: 'Removed from the evidence.',
};
const TYPES: Record<string, string> = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'application/pdf': 'PDF' };
const STATES: Record<OriginalIntent['state'], string> = {
  reserved: 'Started. The file wasn’t sent yet.',
  receiving: 'The file didn’t fully arrive. Cancel this upload, then start again.',
  committed: 'The file was uploaded.',
  closed_without_commit: 'This upload was canceled.',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Refused for what the file is, not for the line, the person's access or a change by someone else. */
const aboutTheFile = (e: ApiError) => [400, 413, 415, 422].includes(e.status) && e.code !== 'ORIGINAL_TRANSFER_TIMEOUT';
/**
 * Words review (25 Dec 2026): attaching or removing a file makes a new version of the evidence, and the server then takes
 * neither the center's approval nor what was only sent for it. Said to everyone, and before the question: it needs no
 * read that some people aren't allowed.
 */
const UNDOES_APPROVAL =
  'If this center’s readiness is approved or was sent for approval, this undoes it: check-in stops until it is saved, sent and approved again.';
@Component({
  selector: 'app-live-centre-originals',
  imports: [FormsModule, RouterLink],
  templateUrl: './centre-originals.html',
  styleUrls: ['../original-evidence.css'],
})
export class LiveCentreOriginals {
  readonly w = plainKey;
  readonly when = dateTime;
  readonly size = fileSize;
  readonly undoes = UNDOES_APPROVAL;
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  readonly api = inject(CentreOriginalsApi);
  readonly configs = inject(CentreConfigurationApi);
  private config = inject(API_CONFIG);
  private unfinished = inject(UnfinishedUpload);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroy = inject(DestroyRef);
  readonly view = toSignal(this.route.paramMap.pipe(map((p) => p.get('view') ?? 'originals')), { initialValue: 'originals' });
  readonly query = toSignal(
    this.route.queryParamMap.pipe(map((p) => ({ centre: p.get('centre') ?? '', evidence: p.get('evidence') ?? '' }))),
    { initialValue: { centre: '', evidence: '' } },
  );
  readonly tabs = [
    ['originals', 'File on record'],
    ['select', 'Choose the file'],
    ['transfer', 'Upload'],
    ['attach', 'Attach'],
    ['download', 'Download'],
    ['history', 'History'],
  ];
  readonly uploadReviewed = signal(false);
  readonly ctx = signal<OriginalContext | null>(null);
  readonly centres = signal<OCentre[]>([]);
  readonly centre = signal('');
  readonly evidenceId = signal('');
  readonly record = signal<OView | null>(null);
  readonly bundle = signal<Originals | null>(null);
  readonly intent = signal<OriginalIntent | null>(null);
  readonly uploaded = signal<OriginalFile | null>(null);
  readonly receipt = signal<OReceipt | null>(null);
  readonly pending = signal<OriginalReference | null>(null);
  readonly invalidRef = signal(false);
  readonly busy = signal(false);
  readonly conflict = signal(false);
  readonly notice = signal('');
  readonly error = signal('');
  readonly phase = signal<keyof typeof PHASES>('cleared');
  readonly phaseText = computed(() => (this.busy() && this.phase() === 'cleared' ? 'Loading…' : PHASES[this.phase()]));
  /** The one button that asks the server what it saved: an upload, or attaching and removing a file. */
  readonly checkLabel = computed(() => {
    const p = this.pending();
    return p && p.kind !== 'upload' ? 'Check if it was saved' : 'Check if it was uploaded';
  });
  typeLabel(mime: string) {
    return TYPES[mime] ?? mime;
  }
  stateLabel(state: OriginalIntent['state']) {
    return STATES[state];
  }
  readonly progress = signal<number | null>(null);
  readonly selected = signal<{ name: string; size: number; mime: string; sha256: string } | null>(null);
  readonly transferAllowed = signal(false);
  readonly online = signal(typeof navigator === 'undefined' || navigator.onLine);
  readonly chosen = computed(() => this.centres().find((c) => c.id === this.centre()) ?? null);
  readonly evidence = computed(() => this.record()?.evidence.find((e) => e.id === this.evidenceId()) ?? null);
  readonly target = computed<OriginalTarget | null>(() =>
    this.record() && this.evidence() ? { configuration_id: this.record()!.id, evidence_id: this.evidence()!.id } : null,
  );
  reason = '';
  private file: File | null = null;
  private declaration: OriginalDeclaration | null = null;
  private epoch = 0;
  private reads = new AbortController();
  private transferController: AbortController | null = null;
  private identity = '';
  private scope = '';
  private key = '';
  /** Whose uploads these are: the server lets a person have one open at a time, at any center. */
  private owner = '';
  private urls = new Set<string>();
  constructor() {
    effect(() => {
      this.access.current();
      this.access.viewingAs();
      this.query();
      untracked(() => {
        this.scope = this.stamp();
        void this.initialize();
      });
    });
    this.destroy.onDestroy(() => {
      this.epoch++;
      this.reads.abort();
      this.transferController?.abort();
      this.clearProtected();
      this.ctx.set(null);
      this.identity = '';
    });
  }
  private stamp() {
    const p = this.access.current();
    return JSON.stringify({ id: p.id, scope: p.scope, tabs: p.tabs, as: this.access.viewingAs(), sid: loadApiSession()?.sessionId });
  }
  private valid(n: number) {
    return n === this.epoch && this.scope === this.stamp();
  }
  actor() {
    return !!this.identity && this.scope === this.stamp() && !this.access.viewingAs() && this.ctx()?.person_id === this.access.current().id;
  }
  can(action: string) {
    return this.actor() && !!this.ctx()?.actions.includes(action);
  }
  privateRead() {
    return this.online() && this.can('View private configuration evidence') && this.bundle()?.private_fields === 'included';
  }
  writable() {
    return (
      this.privateRead() &&
      this.can('Record configuration evidence') &&
      !this.busy() &&
      !this.pending() &&
      !this.invalidRef() &&
      !this.conflict() &&
      !!this.target() &&
      this.record()?.profile_matches === true
    );
  }
  /** Also right after a lost answer, when the page has put the files away: checking reads them again itself (C2, 25 Dec 2026). */
  canRecover() {
    return (
      this.online() &&
      this.can('View private configuration evidence') &&
      this.can('Record configuration evidence') &&
      this.bundle()?.private_fields !== 'withheld' &&
      !this.busy() &&
      !this.invalidRef() &&
      !!this.pending()
    );
  }
  canTransfer() {
    return this.canRecover() && this.privateRead() && this.transferAllowed() && this.intent()?.state === 'reserved' && !!this.file;
  }
  canAttach() {
    return (
      this.privateRead() &&
      this.can('Record configuration evidence') &&
      !this.busy() &&
      !this.invalidRef() &&
      !this.conflict() &&
      this.record()?.profile_matches === true &&
      !!this.uploaded()?.available &&
      !this.bundle()?.current &&
      this.uploadReviewed() &&
      this.pending()?.kind === 'upload' &&
      this.intent()?.state === 'committed'
    );
  }
  get selectedFileInMemory() {
    return !!this.file;
  }
  get recoveryKey() {
    return this.key;
  }
  private clearSelected() {
    this.file = null;
    this.declaration = null;
    this.selected.set(null);
  }
  clearProtected() {
    this.clearSelected();
    this.uploadReviewed.set(false);
    this.bundle.set(null);
    this.record.set(null);
    this.intent.set(null);
    this.uploaded.set(null);
    this.receipt.set(null);
    this.reason = '';
    this.progress.set(null);
    this.phase.set('cleared');
    this.transferAllowed.set(false);
    this.conflict.set(false);
    this.notice.set('');
    this.error.set('');
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
  }
  private failure(e: unknown) {
    this.clearProtected();
    this.ctx.set(null);
    this.error.set(
      e instanceof ApiError ? describeError(e) : 'This evidence couldn’t be read, so nothing is shown. Press Reload to try again.',
    );
  }
  private fault(message: string) {
    this.invalidRef.set(true);
    this.clearProtected();
    this.notice.set(message + ' No new upload can be started here until it is checked.');
  }
  private restore() {
    this.pending.set(null);
    this.invalidRef.set(false);
    try {
      const raw = sessionStorage.getItem(this.key);
      if (raw === null) return;
      const p = JSON.parse(raw) as OriginalReference;
      if (
        !p ||
        Object.keys(p).sort().join(',') !==
          'centre_id,configuration_id,evidence_id,kind,' + (p.kind === 'attach' && 'upload' in p ? 'upload,' : '') + 'uuid' ||
        !['upload', 'attach', 'unlink'].includes(p.kind) ||
        ![p.uuid, p.centre_id, p.configuration_id, p.evidence_id, p.upload ?? p.uuid].every((v) => typeof v === 'string' && UUID.test(v))
      )
        throw Error('Invalid reference');
      this.pending.set(p);
    } catch {
      this.fault('The note of your last upload can’t be read.');
    }
  }
  private keep(p: OriginalReference, prior?: OriginalReference) {
    if (this.invalidRef()) return false;
    try {
      const raw = JSON.stringify(p),
        old = sessionStorage.getItem(this.key);
      if (prior ? old !== JSON.stringify(prior) : old !== null && old !== raw) throw Error('Different reference exists');
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw Error('Readback failed');
      this.pending.set(p);
      return true;
    } catch {
      this.pending.set(p);
      this.fault('This browser couldn’t keep a note of the upload, so nothing was sent. Try again.');
      return false;
    }
  }
  private resolve() {
    try {
      const raw = sessionStorage.getItem(this.key);
      if (raw !== JSON.stringify(this.pending())) throw Error('Recovery reference changed');
      sessionStorage.removeItem(this.key);
      if (sessionStorage.getItem(this.key) !== null) throw Error('Reference not removed');
      this.pending.set(null);
      this.invalidRef.set(false);
      return true;
    } catch {
      this.fault('The result was read, but this browser couldn’t clear its note of it.');
      return false;
    }
  }
  retryRetention() {
    if (!this.pending() || !this.invalidRef()) return;
    const p = this.pending()!;
    try {
      const raw = JSON.stringify(p),
        old = sessionStorage.getItem(this.key);
      if (old !== null && old !== raw) throw Error('Different stored reference');
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw Error('Readback failed');
      this.invalidRef.set(false);
      this.notice.set('The note is kept now. Open Upload and press ' + this.checkLabel() + '. Nothing was sent.');
    } catch {
      this.notice.set(
        'This browser still can’t keep the note. Leave this page open and ask an administrator to check this evidence’s files.',
      );
    }
  }
  reconcile() {
    this.notice.set('Ask an administrator to check this evidence’s files before you upload another. Nothing was removed or sent.');
  }
  private versions() {
    return {
      expected_version: this.evidence()!.version,
      expected_configuration_version: this.record()!.version,
      profile_revision: this.record()!.current_profile_revision,
    };
  }
  private assertBundle(b: Originals, t: OriginalTarget) {
    if (
      b.configuration_id !== t.configuration_id ||
      b.evidence_id !== t.evidence_id ||
      b.history.length > 128 ||
      b.purge_available !== false ||
      (b.private_fields === 'withheld' && (b.current !== null || b.history.length > 0)) ||
      (b.history_fields === 'withheld' && b.history.length > 0)
    )
      throw Error('Invalid protected projection');
  }
  private checkIntent(i: OriginalIntent, p: OriginalReference) {
    if (
      i.client_uuid !== p.uuid ||
      i.configuration_id !== p.configuration_id ||
      i.evidence_id !== p.evidence_id ||
      !['reserved', 'receiving', 'committed', 'closed_without_commit'].includes(i.state) ||
      (i.state === 'committed' && !i.file_id) ||
      (i.state === 'closed_without_commit' && !i.definitive_no_publication) ||
      (i.state !== 'closed_without_commit' && i.definitive_no_publication)
    )
      throw Error('Intent identity/state mismatch');
  }
  private checkFile(f: OriginalFile) {
    if (
      f.purpose !== 'centre_configuration_evidence' ||
      !UUID.test(f.id) ||
      f.size < 1 ||
      f.size > (this.ctx()?.limits.max_bytes ?? 0) ||
      !/^[a-f0-9]{64}$/.test(f.sha256) ||
      !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(f.mime)
    )
      throw Error('Original metadata invalid');
  }
  async initialize() {
    this.epoch++;
    this.reads.abort();
    this.reads = new AbortController();
    this.transferController?.abort();
    const n = this.epoch;
    this.clearProtected();
    this.pending.set(null);
    this.invalidRef.set(false);
    this.ctx.set(null);
    this.centres.set([]);
    this.centre.set('');
    this.evidenceId.set('');
    this.identity = '';
    this.key = '';
    this.busy.set(true);
    try {
      if (!this.online()) return;
      const [auth, ctx] = await Promise.all([this.configs.identity(this.reads.signal), this.api.context(this.reads.signal)]);
      if (!this.valid(n)) return;
      if (!auth.user?.id || ctx.person_id !== this.access.current().id) throw Error('Sign in as yourself to do this.');
      this.identity = auth.user.id;
      this.owner = this.identity + ':' + ctx.person_id;
      this.key = 'milagros.s05-oe.reference.v1:' + this.config.baseUrl + ':' + this.owner;
      this.ctx.set(ctx);
      this.restore();
      const rows: OCentre[] = [],
        ids = new Set<string>(),
        cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await this.configs.centres(cursor, this.reads.signal);
        if (!this.valid(n)) return;
        for (const c of page.items) {
          if (ids.has(c.id)) throw Error('Duplicate center');
          ids.add(c.id);
          rows.push(c);
        }
        if (rows.length > 500) throw Error('Center bound exceeded');
        if (!page.next_cursor) break;
        if (cursors.has(page.next_cursor)) throw Error('Repeated cursor');
        cursors.add(page.next_cursor);
        cursor = page.next_cursor;
      } while (true);
      this.centres.set(rows);
      const p = this.pending();
      this.centre.set(p?.centre_id || this.query().centre);
      this.evidenceId.set(p?.evidence_id || this.query().evidence);
      if (this.chosen()?.configuration_id) await this.readCurrent(n);
      else if (this.centre())
        this.notice.set('This center has no saved evidence you can open. Save the evidence first, in Setup on the center’s page.');
      if (this.invalidRef()) this.notice.set('The note of your last upload can’t be read, so no new upload can be started here.');
      else if (this.pending())
        this.notice.set(
          'Something you started here isn’t confirmed yet. Open Upload and press ' + this.checkLabel() + '. Nothing is sent twice.',
        );
    } catch (e) {
      if (this.valid(n)) this.failure(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  private async readCurrent(n: number) {
    const c = this.chosen();
    if (!c?.configuration_id) throw Error('No saved configuration');
    const ctx = await this.api.context(this.reads.signal);
    if (!this.valid(n)) return;
    if (ctx.person_id !== this.access.current().id) throw Error('Context mismatch');
    if (JSON.stringify(ctx.actions) !== JSON.stringify(this.ctx()?.actions)) this.clearProtected();
    this.ctx.set(ctx);
    const r = await this.configs.get(c.configuration_id, this.reads.signal);
    if (!this.valid(n)) return;
    if (r.centre_id !== c.id) throw Error('Center mismatch');
    const id = this.evidenceId() || (r.evidence.length === 1 ? r.evidence[0].id : '');
    this.evidenceId.set(id);
    if (!r.evidence.some((e) => e.id === id)) {
      this.clearProtected();
      this.record.set(r);
      this.notice.set('Choose the evidence the file belongs to. Evidence that isn’t listed has to be saved first, in Setup.');
      return;
    }
    const t = { configuration_id: r.id, evidence_id: id },
      p = this.pending();
    if (p && (p.configuration_id !== t.configuration_id || p.evidence_id !== t.evidence_id || p.centre_id !== c.id))
      throw Error('Pending target mismatch');
    const b = await this.api.get(t, this.reads.signal);
    if (!this.valid(n)) return;
    this.assertBundle(b, t);
    if (
      !ctx.actions.includes('View private configuration evidence') &&
      (r.private_fields !== 'withheld' || b.private_fields !== 'withheld')
    )
      throw Error('Private projection contradicts current authority');
    if (b.configuration_version !== r.version || b.evidence_version !== r.evidence.find((e) => e.id === id)!.version)
      throw Error('Current versions changed during read');
    if (
      b.private_fields === 'withheld' ||
      r.private_fields === 'withheld' ||
      !ctx.actions.includes('View private configuration evidence')
    ) {
      this.clearProtected();
      this.ctx.set(ctx);
      this.record.set(r);
      this.bundle.set(b);
      this.phase.set('withheld');
      return;
    }
    this.record.set(r);
    this.bundle.set(b);
    this.phase.set('ready');
  }
  async refresh() {
    if (this.busy() || !this.actor() || !this.chosen()) return;
    const n = this.epoch;
    this.busy.set(true);
    this.clearProtected();
    try {
      await this.readCurrent(n);
    } catch (e) {
      if (this.valid(n)) this.failure(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  async pick(centre: string, evidence = '') {
    if (this.pending() || this.invalidRef() || this.busy()) {
      this.notice.set('Finish, check or cancel what you started before you choose something else.');
      return;
    }
    if (this.selected() && !confirm('The file you chose isn’t uploaded yet. Choose something else and take it off?')) return;
    await this.router.navigate([], { relativeTo: this.route, queryParams: { centre, evidence } });
  }
  async selectFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.writable() || this.bundle()?.current) return;
    this.clearSelected();
    this.error.set('');
    const n = this.epoch,
      max = this.ctx()!.limits.max_bytes;
    if (file.size < 1 || file.size > max || !file.name || file.name.length > 200 || /[\x00-\x1f\x7f]/.test(file.name)) {
      this.error.set('Choose a file that isn’t empty, up to ' + fileSize(max) + ', with a name of 200 letters or fewer.');
      return;
    }
    this.busy.set(true);
    try {
      const bytes = await file.arrayBuffer();
      if (!this.valid(n)) return;
      const mime = originalMime(new Uint8Array(bytes));
      if (!mime) throw Error('File signature not supported');
      const sha256 = await originalDigest(bytes);
      if (!this.valid(n) || !this.can('Record configuration evidence') || !this.privateRead()) return;
      this.file = file;
      this.declaration = { size: file.size, sha256, original_name: file.name };
      this.selected.set({ name: file.name, size: file.size, mime, sha256 });
      this.phase.set('chosen');
      this.notice.set('File chosen. Open Upload to send it.');
    } catch {
      if (this.valid(n)) {
        this.clearSelected();
        this.error.set('This file can’t be read, or it isn’t a JPEG, PNG, WebP or PDF. Nothing was uploaded.');
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  clearSelection() {
    if (this.pending() || this.busy()) return;
    this.clearSelected();
    this.phase.set('ready');
    this.notice.set('The file was taken off. Nothing was uploaded.');
  }
  async reserve() {
    if (!this.writable() || !this.file || !this.declaration || this.bundle()?.current) return;
    const t = this.target()!,
      p: OriginalReference = { ...t, uuid: crypto.randomUUID(), kind: 'upload', centre_id: this.centre() },
      versions = this.versions(),
      declaration = { ...this.declaration },
      owner = this.owner,
      n = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    this.phase.set('starting');
    let answered = false;
    try {
      // One left behind would have this one refused, so it is canceled first (no. 4). Nothing new is sent until that is done.
      const wait = await this.unfinished.clear(owner);
      if (!this.valid(n)) return;
      if (wait) {
        this.phase.set('chosen');
        this.error.set(wait);
        return;
      }
      if (!this.keep(p)) return;
      this.unfinished.keep(owner, p, p.uuid);
      const i = await this.api.reserve(t, p.uuid, versions, declaration);
      answered = true;
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
      this.intent.set(i);
      this.transferAllowed.set(i.state === 'reserved' && !!this.file);
      this.phase.set('started');
      this.notice.set('Ready to send. Press Upload the file. If you leave or reload this page first, cancel this upload and start again.');
    } catch (e) {
      const no = !answered && saidNo(e);
      if (no) this.unfinished.forget(owner, p.uuid);
      if (!this.valid(n)) return;
      if (no) {
        await this.startRefused(e as ApiError, n);
        return;
      }
      this.clearProtected();
      this.phase.set('start-unsure');
      this.error.set(e instanceof ApiError ? describeError(e) : 'No clear answer came back.');
      this.notice.set('We could not confirm that the upload started. Check it or cancel it in Upload before you start another.');
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /**
   * The server said no to starting an upload, so none is open (25 Dec 2026: the page said it could not tell). Its note goes, the
   * chosen file stays, and the evidence is read again, so Start works on what is saved now.
   */
  private async startRefused(e: ApiError, n: number) {
    if (!this.resolve()) return;
    const no = 'The upload didn’t start, so nothing was uploaded. ';
    try {
      await this.readCurrent(n);
    } catch {
      if (!this.valid(n)) return;
      this.clearProtected();
      this.error.set(no + 'This evidence couldn’t be read again. Press Reload.');
      return;
    }
    if (!this.valid(n)) return;
    if (this.selected()) this.phase.set('chosen');
    this.error.set(
      no +
        (this.bundle()?.current
          ? 'This evidence has a file now. Remove that one in History first.'
          : isStaleWrite(e)
            ? 'This center’s setup changed meanwhile. It was read again: press Start the upload once more.'
            : e.code !== 'ORIGINAL_CONFLICT'
              ? describeError(e)
              : this.record()?.profile_matches
                ? OTHER_UPLOAD_OPEN + ' Then start again here.'
                : 'The center’s details changed. Save the evidence again in Setup first.'),
    );
  }
  async transfer() {
    if (!this.canTransfer()) return;
    const p = this.pending()!,
      file = this.file!,
      declaration = this.declaration ? { ...this.declaration } : null,
      owner = this.owner,
      n = this.epoch;
    this.transferAllowed.set(false);
    this.transferController = new AbortController();
    this.busy.set(true);
    this.notice.set('');
    this.error.set('');
    this.phase.set('uploading');
    this.progress.set(0);
    this.unfinished.keep(owner, p, p.uuid, true);
    let answered = false;
    try {
      const i = await this.api.transfer(
        p,
        p.uuid,
        file,
        (loaded, total) => {
          if (this.valid(n)) {
            this.progress.set(total ? Math.min(100, Math.floor((loaded * 100) / total)) : null);
            if (total && loaded === total) this.phase.set('checking');
          }
        },
        this.transferController.signal,
      );
      answered = true;
      this.unfinished.seen(owner, i);
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead()) throw Error('Private read unavailable');
      this.intent.set(i);
      this.clearSelected();
      if (i.state === 'committed') {
        const f = await this.api.file(p, p.uuid, this.reads.signal);
        if (!this.valid(n)) return;
        this.checkFile(f);
        if (f.id !== i.file_id || !declaration || f.size !== declaration.size || f.sha256 !== declaration.sha256)
          throw Error('File receipt/declaration mismatch');
        this.uploaded.set(f);
        this.uploadedNote(f);
      } else this.phase.set('unsure');
    } catch (e) {
      if (!this.valid(n)) return;
      if (!answered && saidNo(e)) {
        await this.transferRefused(e, n);
        return;
      }
      this.clearProtected();
      this.phase.set('unsure');
      this.notice.set('We could not confirm the upload. The file may have arrived: check it before trying again, or cancel this upload.');
    } finally {
      this.unfinished.stopped(owner, p.uuid);
      if (this.valid(n)) {
        this.busy.set(false);
        this.transferController = null;
      }
    }
  }
  /**
   * The server said no to the file, so it was not kept (read-care no. 7, 25 Dec 2026: the page said it may have arrived and threw
   * the reason away). An upload it never took can send the same file again; any other stays open until it is canceled.
   */
  private async transferRefused(e: ApiError, n: number) {
    // Reading again renews a sign-in that ran out, and hides what this person may no longer see.
    if (e.status === 401 || e.status === 403)
      try {
        await this.readCurrent(n);
      } catch {
        if (this.valid(n)) this.clearProtected();
      }
    if (!this.valid(n)) return;
    this.progress.set(null);
    if ((e.status === 401 || e.status === 429 || e.code === 'ORIGINAL_BUSY') && this.privateRead() && this.file) {
      this.transferAllowed.set(true);
      this.phase.set('started');
      this.error.set(e.status === 401 ? '' : describeError(e));
      this.notice.set('The file wasn’t sent yet. Press Upload the file again.');
      return;
    }
    this.clearSelected();
    this.phase.set('refused');
    this.error.set(
      isStaleWrite(e)
        ? 'This center’s setup changed meanwhile.'
        : e.code === 'ORIGINAL_CONFLICT'
          ? 'This upload is no longer open.'
          : describeError(e),
    );
    this.notice.set(
      aboutTheFile(e)
        ? 'The file was not accepted. Cancel this upload and choose another file.'
        : 'The file was not uploaded. Cancel this upload, then start again.',
    );
  }
  /** The file is on the server but not on the evidence yet: what comes next, or why it can't go on. */
  private uploadedNote(f: OriginalFile) {
    if (this.bundle()?.current) {
      this.letGo(f.id);
      return;
    }
    this.phase.set(f.available ? 'uploaded' : 'unreadable');
    this.notice.set(
      f.available
        ? 'Uploaded. Now attach it: check the file in Upload first, then open Attach.'
        : 'Uploaded, but the file can’t be opened, so it can’t be attached. Ask an administrator to check it.',
    );
  }
  /**
   * This upload can't be attached any more: the evidence has a file by now, or this one was used before. Its note goes, or the
   * page stays blocked for good (attaching, removing and canceling all refuse then). `refused` says what was not saved.
   */
  private letGo(id: string, refused = '') {
    const current = this.bundle()?.current;
    if (!this.resolve()) return;
    const mine = current?.id === id;
    this.uploaded.set(null);
    this.intent.set(null);
    this.phase.set(mine ? 'attached' : 'ready');
    this.notice.set(mine ? 'This file is attached to the evidence already.' : '');
    this.error.set(
      mine
        ? ''
        : refused +
            (current
              ? 'This evidence has another file now, so yours can’t be attached. Remove that one in History first, then choose and upload yours again.'
              : 'This file can’t be attached any more. Choose it and upload it again.'),
    );
  }
  abortTransfer() {
    this.transferController?.abort();
    this.notice.set('Upload stopped.');
  }
  async recover() {
    if (!this.canRecover()) return;
    const n = this.epoch;
    let p = this.pending()!,
      lost = false;
    this.busy.set(true);
    this.clearProtected();
    try {
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead() || !this.can('Record configuration evidence'))
        throw Error('Recovery authority unavailable');
      const receipt = p.kind === 'upload' ? null : await this.savedLink(p);
      if (!this.valid(n)) return;
      if (p.kind !== 'upload' && receipt === null) {
        // It never arrived (review of 25 Dec 2026, no. 1). The server takes a file once and removes it once, so a copy that
        // still comes in changes nothing twice. The uploaded file gets its own note back; without one there is nothing left.
        const { upload, ...rest } = p,
          own: OriginalReference | null = upload ? { ...rest, uuid: upload, kind: 'upload' } : null;
        if (!(own ? this.keep(own, p) : this.resolve())) return;
        if (!own) {
          this.notice.set(
            p.kind === 'attach'
              ? 'It was not saved. Choose the file and upload it again.'
              : this.bundle()?.current
                ? 'It was not saved, so the file is still on this evidence. To remove it, open History and write the reason again.'
                : 'It was not saved, but this evidence has no file now.',
          );
          this.toasts.info(this.notice());
          return;
        }
        p = own;
        lost = true;
      }
      if (p.kind === 'upload') {
        const i = await this.api.intent(p, p.uuid, this.reads.signal);
        if (!this.valid(n)) return;
        this.checkIntent(i, p);
        this.unfinished.seen(this.owner, i);
        const f = i.state === 'committed' ? await this.api.file(p, p.uuid, this.reads.signal) : null;
        if (!this.valid(n)) return;
        if (f) {
          this.checkFile(f);
          if (f.id !== i.file_id) throw Error('Recovered file mismatch');
        }
        await this.readCurrent(n);
        if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
        this.intent.set(i);
        this.uploaded.set(f);
        this.transferAllowed.set(false);
        if (i.state === 'closed_without_commit' && i.definitive_no_publication) {
          if (this.resolve()) this.notice.set('This upload was canceled, so the evidence has no file from it. You can start a new one.');
          this.phase.set('canceled');
        } else if (f) {
          this.uploadedNote(f);
          if (lost && this.pending() && f.available)
            this.notice.set('It was not saved: the file isn’t attached yet. Check the file in Upload, then open Attach.');
        } else {
          this.phase.set('unfinished');
          this.notice.set('The upload isn’t finished. Check it again in a moment, or cancel it, choose the file again and start anew.');
        }
      } else {
        await this.readCurrent(n);
        if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
        this.validateReceipt(receipt!, p);
        this.receipt.set(receipt!);
        if (this.resolve()) {
          this.notice.set('Found what was saved. Nothing was saved again.');
          this.toasts.success('It was saved. Nothing was saved twice.');
        }
      }
    } catch (e) {
      if (this.valid(n)) {
        this.clearProtected();
        this.error.set(e instanceof ApiError ? describeError(e) : 'No clear answer came back.');
        this.notice.set(
          p.kind === 'upload'
            ? 'We still can’t tell if it was uploaded. Check again in a moment, or cancel this upload before you start another.'
            : 'We still can’t tell if it was saved. Check again in a moment, and don’t do it again.',
        );
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /** What attaching or removing saved; null when the server has nothing under its number. Anything else is thrown. */
  private async savedLink(p: OriginalReference): Promise<OReceipt | null> {
    try {
      return await this.configs.receipt(p.uuid, this.reads.signal);
    } catch (e) {
      if (neverArrived(e, 'NOT_FOUND')) return null;
      throw e;
    }
  }
  async cancel() {
    if (!this.canRecover() || this.pending()?.kind !== 'upload') return;
    const p = this.pending()!,
      n = this.epoch;
    if (!confirm('Cancel this upload? If the file was already uploaded, it is kept and you can still attach it.')) return;
    this.busy.set(true);
    this.clearSelected();
    this.notice.set('');
    this.error.set('');
    this.phase.set('canceling');
    try {
      const i = await this.api.cancel(p, p.uuid);
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      this.unfinished.seen(this.owner, i);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
      this.intent.set(i);
      if (i.state === 'closed_without_commit' && i.definitive_no_publication) {
        this.uploaded.set(null);
        if (this.resolve()) this.notice.set('The upload was canceled. You can start a new one.');
        this.phase.set('canceled');
      } else {
        this.notice.set('The file was uploaded before the cancel, so it is kept. Press Check if it was uploaded, then attach it.');
        this.phase.set('uploaded');
      }
    } catch {
      if (this.valid(n)) {
        this.clearProtected();
        this.phase.set('cancel-unsure');
        this.notice.set('We could not confirm the cancel. Press Check if it was uploaded to see how it ended.');
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /** Resolve a known committed upload only after fresh receipt+metadata+current reads; no mutation. */
  async finishUploadReview() {
    if (!this.canRecover() || this.pending()?.kind !== 'upload' || this.intent()?.state !== 'committed' || !this.uploaded()?.available)
      return;
    const p = this.pending()!,
      n = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const i = await this.api.intent(p, p.uuid, this.reads.signal),
        f = await this.api.file(p, p.uuid, this.reads.signal);
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      this.checkFile(f);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead() || i.state !== 'committed' || f.id !== i.file_id || !f.available)
        throw Error('Original review not current');
      if (this.bundle()?.current) {
        this.letGo(f.id);
        return;
      }
      this.intent.set(i);
      this.uploaded.set(f);
      this.uploadReviewed.set(true);
      this.notice.set('The file is checked. Now open Attach and press Attach it to the evidence.');
    } catch (e) {
      if (this.valid(n)) this.failure(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  private validateReceipt(r: OReceipt, p: OriginalReference) {
    if (
      r.client_uuid !== p.uuid ||
      r.configuration_id !== p.configuration_id ||
      r.centre_id !== p.centre_id ||
      r.resource_kind !== 'evidence' ||
      r.resource_id !== p.evidence_id ||
      !this.record() ||
      this.record()!.version < r.configuration_version ||
      !this.evidence() ||
      this.evidence()!.version < r.resource_version
    )
      throw Error('Command receipt/current mismatch');
  }
  async link(kind: 'attach' | 'unlink') {
    if (kind === 'attach' ? !this.canAttach() : !this.writable()) return;
    const t = this.target()!,
      f = kind === 'attach' ? this.uploaded() : this.bundle()?.current;
    if (
      !f ||
      (kind === 'attach' && !f.available) ||
      (kind === 'attach' && this.bundle()?.current) ||
      (kind === 'unlink' && (!this.reason.trim() || this.reason.trim().length > 1000))
    )
      return;
    const sure =
      kind === 'attach' ? 'Attach this file to the evidence?' : 'Remove this file from the evidence? The file and its history are kept.';
    if (!confirm(sure + ' ' + UNDOES_APPROVAL)) return;
    const reason = this.reason.trim(),
      versions = this.versions(),
      prior = kind === 'attach' ? this.pending()! : undefined,
      p: OriginalReference = {
        ...t,
        uuid: crypto.randomUUID(),
        kind,
        centre_id: this.centre(),
        ...(prior ? { upload: prior.uuid } : {}),
      };
    if (!this.keep(p, prior)) return;
    this.uploadReviewed.set(false);
    const n = this.epoch;
    let answered = false;
    this.busy.set(true);
    this.notice.set('');
    this.error.set('');
    try {
      const r = await this.api.link(t, kind, p.uuid, f.id, versions, reason);
      answered = true;
      if (!this.valid(n)) return;
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead() || !this.can('Record configuration evidence'))
        throw Error('Current private authority unavailable');
      this.validateReceipt(r, p);
      this.receipt.set(r);
      this.uploaded.set(null);
      this.reason = '';
      if (this.resolve())
        this.notice.set(
          kind === 'attach'
            ? 'Attached. The file is now part of this evidence.'
            : 'Removed from this evidence. The file and the reason are kept in History.',
        );
      this.toasts.success(kind === 'attach' ? 'File attached to the evidence.' : 'File removed from the evidence.');
      this.phase.set(kind === 'attach' ? 'attached' : 'removed');
    } catch (e) {
      if (!this.valid(n)) return;
      if (!answered && saidNo(e)) {
        await this.linkRefused(e, prior, f.id, n);
        return;
      }
      this.clearProtected();
      this.error.set(e instanceof ApiError ? describeError(e) : 'No clear answer came back.');
      this.notice.set('We could not confirm that it was saved. Open Upload and press Check if it was saved before you try again.');
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /**
   * The server said no to attaching or removing, so nothing was saved (read-care no. 3, 25 Dec 2026: the page said it could not
   * tell, and stayed locked for good). The uploaded file gets its own note back, or the note goes, and the evidence is read
   * again, so the next press is made on what is saved now.
   */
  private async linkRefused(e: ApiError, prior: OriginalReference | undefined, id: string, n: number) {
    if (prior ? !this.keep(prior, this.pending()!) : !this.resolve()) return;
    const no =
      'Nothing was saved' +
      (isStaleWrite(e)
        ? ': this center’s setup changed meanwhile. '
        : e.code === 'ORIGINAL_CONFLICT'
          ? ': the file on this evidence changed meanwhile. '
          : '. ' + describeError(e) + ' ');
    try {
      await this.readCurrent(n);
    } catch {
      if (!this.valid(n)) return;
      this.clearProtected();
      this.conflict.set(e.status === 409);
      this.error.set(no + 'This evidence couldn’t be read again. Press Reload.');
      return;
    }
    if (!this.valid(n)) return;
    const current = this.bundle()?.current,
      toSetup = 'The center’s details changed: save the evidence again in Setup first.';
    if (!this.privateRead() || !this.can('Record configuration evidence')) this.error.set(no.trim());
    else if (prior && (current || e.code === 'ORIGINAL_CONFLICT')) this.letGo(id, no);
    else if (prior) {
      this.phase.set('uploaded');
      this.error.set(no + (this.record()!.profile_matches ? 'Open Upload and check the file again, then attach it.' : toSetup));
    } else
      this.error.set(
        no +
          (!current
            ? 'This evidence has no file now.'
            : current.id !== id
              ? 'This evidence has another file now. Check it before you remove it.'
              : this.record()!.profile_matches
                ? 'Your reason is still here: remove the file again if it should still go.'
                : toSetup),
      );
  }
  async download(file: OriginalFile, ownIntent = false) {
    if (this.busy() || !this.privateRead() || !file.available || !this.target()) return;
    const n = this.epoch,
      t = this.target()!,
      p = this.pending(),
      intent = ownIntent ? (p?.kind === 'upload' ? p.uuid : null) : undefined;
    if (ownIntent && !intent) return;
    this.busy.set(true);
    try {
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead()) throw Error('Private authority unavailable');
      const fresh = ownIntent
        ? await this.api.file(t, intent!, this.reads.signal)
        : [this.bundle()?.current, ...(this.bundle()?.history.map((e) => e.file) ?? [])].find((f) => f?.id === file.id);
      if (!fresh || !fresh.available) throw Error('Original unavailable');
      this.checkFile(fresh);
      const bytes = await this.api.download(t, fresh, this.reads.signal, intent ?? undefined);
      if (!this.valid(n)) return;
      const ctx = await this.api.context(this.reads.signal);
      if (
        !this.valid(n) ||
        JSON.stringify(ctx.actions) !== JSON.stringify(this.ctx()?.actions) ||
        ctx.person_id !== this.access.current().id
      )
        throw Error('Authority changed');
      const url = URL.createObjectURL(new Blob([bytes], { type: fresh.mime }));
      this.urls.add(url);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        fresh.id + '.' + ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[fresh.mime] ?? 'bin');
      a.click();
      URL.revokeObjectURL(url);
      this.urls.delete(url);
      this.notice.set('Downloaded. Files are not scanned for viruses, so open it only if you trust where it came from.');
    } catch (e) {
      if (this.valid(n)) this.failure(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  @HostListener('window:offline') offline() {
    this.online.set(false);
    this.epoch++;
    this.reads.abort();
    this.transferController?.abort();
    this.clearProtected();
    this.ctx.set(null);
    this.busy.set(false);
    this.notice.set('You’re offline, so the files are hidden. They come back once you’re online; check anything you had started then.');
  }
  @HostListener('window:online') connected() {
    this.online.set(true);
    void this.initialize();
  }
  @HostListener('window:beforeunload', ['$event']) beforeUnload(e: BeforeUnloadEvent) {
    if (this.selected() || this.busy()) {
      e.preventDefault();
      e.returnValue = '';
    }
  }
}
