import { plainKey } from '../../core/plain-words';
import { Component, DestroyRef, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { loadApiSession } from '../../core/session';
import { ApiError, describeError } from '../../core/api-client';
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
} from '../../core/centre-originals-api';
import { manilaDateTime } from '../../core/dates';
export type OriginalReference = OriginalTarget & { uuid: string; kind: 'upload' | 'attach' | 'unlink'; centre_id: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
@Component({
  selector: 'app-live-centre-originals',
  imports: [FormsModule, RouterLink],
  templateUrl: './centre-originals.html',
  styleUrls: ['../original-evidence.css'],
})
export class LiveCentreOriginals {
  readonly w = plainKey;
  readonly when = manilaDateTime;
  readonly access = inject(AccessService);
  readonly api = inject(CentreOriginalsApi);
  readonly configs = inject(CentreConfigurationApi);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroy = inject(DestroyRef);
  readonly view = toSignal(this.route.paramMap.pipe(map((p) => p.get('view') ?? 'originals')), { initialValue: 'originals' });
  readonly query = toSignal(
    this.route.queryParamMap.pipe(map((p) => ({ centre: p.get('centre') ?? '', evidence: p.get('evidence') ?? '' }))),
    { initialValue: { centre: '', evidence: '' } },
  );
  readonly tabs = [
    ['originals', 'Originals'],
    ['select', 'Choose'],
    ['transfer', 'Upload & recovery'],
    ['attach', 'Review & attach'],
    ['download', 'Download'],
    ['history', 'History & unlink'],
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
  readonly phase = signal('Read current saved evidence');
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
  canRecover() {
    return this.privateRead() && this.can('Record configuration evidence') && !this.busy() && !this.invalidRef() && !!this.pending();
  }
  canTransfer() {
    return this.canRecover() && this.transferAllowed() && this.intent()?.state === 'reserved' && !!this.file;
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
    this.phase.set('Protected data cleared');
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
    this.error.set(e instanceof ApiError ? describeError(e) : 'The current read could not be verified. Protected details were cleared.');
  }
  private fault(message: string) {
    this.invalidRef.set(true);
    this.clearProtected();
    this.notice.set(
      message + ' Original recovery storage is preserved. Replacement and all new intents remain blocked; reconcile the same reference.',
    );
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
        Object.keys(p).sort().join(',') !== 'centre_id,configuration_id,evidence_id,kind,uuid' ||
        !['upload', 'attach', 'unlink'].includes(p.kind) ||
        ![p.uuid, p.centre_id, p.configuration_id, p.evidence_id].every((v) => typeof v === 'string' && UUID.test(v))
      )
        throw Error('Invalid reference');
      this.pending.set(p);
    } catch {
      this.fault('Recovery reference unavailable or corrupt.');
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
      this.fault('Cannot safely retain the minimal recovery reference. No command was sent.');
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
      this.fault('Confirmed result read, but recovery storage could not be reconciled.');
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
      this.notice.set('Same reference retained safely. Refresh the current target, then recover by GET. No command or transfer was sent.');
    } catch {
      this.notice.set('Recovery storage still cannot be reconciled. Preserve the raw reference; no replacement is authorized.');
    }
  }
  reconcile() {
    this.notice.set('A manual check is needed for this account and saved item. Nothing was removed, and no new action was started.');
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
      this.key = 'milagros.s05-oe.reference.v1:' + this.config.baseUrl + ':' + this.identity + ':' + ctx.person_id;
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
          if (ids.has(c.id)) throw Error('Duplicate centre');
          ids.add(c.id);
          rows.push(c);
        }
        if (rows.length > 500) throw Error('Centre bound exceeded');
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
        this.notice.set('No accessible saved configuration target. Save the evidence record first; this screen never creates a parent.');
      if (this.invalidRef())
        this.notice.set('Recovery reference unavailable or corrupt. Raw storage preserved; all new intents are blocked.');
      else if (this.pending())
        this.notice.set('An unfinished upload is still pending. Recover that same upload; nothing is replaced or sent automatically.');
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
    if (r.centre_id !== c.id) throw Error('Centre mismatch');
    const id = this.evidenceId() || (r.evidence.length === 1 ? r.evidence[0].id : '');
    this.evidenceId.set(id);
    if (!r.evidence.some((e) => e.id === id)) {
      this.clearProtected();
      this.record.set(r);
      this.notice.set('Select an existing saved evidence record. No original upload or evidence auto-create is available.');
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
      this.phase.set('Current access checked; private details withheld');
      return;
    }
    this.record.set(r);
    this.bundle.set(b);
    this.phase.set('Current saved evidence rechecked');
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
      this.notice.set('Reconcile the original target before changing selection.');
      return;
    }
    if (this.selected() && !confirm('Change target and discard the selected local original?')) return;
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
      this.error.set('Select a non-empty original up to ' + max + ' bytes with a valid filename (1–200 characters).');
      return;
    }
    this.busy.set(true);
    try {
      const bytes = await file.arrayBuffer();
      if (!this.valid(n)) return;
      const a = new Uint8Array(bytes);
      const mime =
        a[0] === 255 && a[1] === 216 && a[2] === 255
          ? 'image/jpeg'
          : a.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => a[i] === v)
            ? 'image/png'
            : new TextDecoder().decode(a.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(a.slice(8, 12)) === 'WEBP'
              ? 'image/webp'
              : new TextDecoder().decode(a.slice(0, 5)) === '%PDF-'
                ? 'application/pdf'
                : '';
      if (!mime) throw Error('File signature not supported');
      const sha256 = await originalDigest(bytes);
      if (!this.valid(n) || !this.can('Record configuration evidence') || !this.privateRead()) return;
      this.file = file;
      this.declaration = { size: file.size, sha256, original_name: file.name };
      this.selected.set({ name: file.name, size: file.size, mime, sha256 });
      this.phase.set('Selected locally; not uploaded');
      this.notice.set('File checked on this device. It still has to be checked after upload.');
    } catch {
      if (this.valid(n)) {
        this.clearSelected();
        this.error.set('The original could not be read or its signature is unsupported. Nothing was uploaded.');
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  clearSelection() {
    if (this.pending() || this.busy()) return;
    this.clearSelected();
    this.notice.set('Selection cleared before sending. No upload intent created.');
  }
  async reserve() {
    if (!this.writable() || !this.file || !this.declaration || this.bundle()?.current) return;
    const t = this.target()!,
      p: OriginalReference = { ...t, uuid: crypto.randomUUID(), kind: 'upload', centre_id: this.centre() },
      versions = this.versions(),
      declaration = { ...this.declaration };
    if (!this.keep(p)) return;
    const n = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.phase.set('Reserving target-bound upload intent');
    try {
      const i = await this.api.reserve(t, p.uuid, versions, declaration);
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
      this.intent.set(i);
      this.transferAllowed.set(i.state === 'reserved' && !!this.file);
      this.phase.set('Reservation confirmed; no bytes sent');
      this.notice.set(
        'Separate explicit transfer required. Reload or context loss disables transfer; recover/cancel the same intent instead.',
      );
    } catch (e) {
      if (this.valid(n)) {
        this.clearProtected();
        this.phase.set('Reservation outcome unresolved');
        this.error.set(e instanceof ApiError ? describeError(e) : 'Reservation could not be confirmed');
        this.notice.set(
          'Keep this upload reference. A not-found, rejected or unavailable reply does not allow a replacement; recover it or cancel it.',
        );
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  async transfer() {
    if (!this.canTransfer()) return;
    const p = this.pending()!,
      file = this.file!,
      declaration = this.declaration ? { ...this.declaration } : null,
      n = this.epoch;
    this.transferAllowed.set(false);
    this.transferController = new AbortController();
    this.busy.set(true);
    this.phase.set('Transferring original bytes');
    this.progress.set(0);
    try {
      const i = await this.api.transfer(
        p,
        p.uuid,
        file,
        (loaded, total) => {
          if (this.valid(n)) {
            this.progress.set(total ? Math.min(100, Math.floor((loaded * 100) / total)) : null);
            if (total && loaded === total) this.phase.set('Upload complete; waiting for the file check and publishing');
          }
        },
        this.transferController.signal,
      );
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
        this.phase.set(f.available ? 'Committed original; separate attachment required' : 'Committed identity; original bytes unavailable');
        this.notice.set('Upload confirmation is not attachment. No transfer replay is available.');
      } else this.phase.set('Upload result unresolved; recover the same upload');
    } catch {
      if (this.valid(n)) {
        this.clearProtected();
        this.phase.set('Transfer outcome unknown');
        this.notice.set(
          'A stopped, timed-out or unavailable upload may still have arrived. Recover this upload or request a cancel; do not replace it or upload again.',
        );
      }
    } finally {
      if (this.valid(n)) {
        this.busy.set(false);
        this.transferController = null;
      }
    }
  }
  abortTransfer() {
    this.transferController?.abort();
    this.notice.set('Upload stopped. This does not cancel publishing and does not prove the file was not received.');
  }
  async recover() {
    if (!this.canRecover()) return;
    const p = this.pending()!,
      n = this.epoch;
    this.busy.set(true);
    this.clearProtected();
    try {
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead() || !this.can('Record configuration evidence'))
        throw Error('Recovery authority unavailable');
      if (p.kind === 'upload') {
        const i = await this.api.intent(p, p.uuid, this.reads.signal);
        if (!this.valid(n)) return;
        this.checkIntent(i, p);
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
          if (this.resolve())
            this.notice.set(
              'Explicit terminal no-publication fence confirmed. No file was published; this does not mean physical bytes were erased.',
            );
          this.phase.set('Terminal cancellation confirmed');
        } else {
          this.phase.set(i.state === 'committed' ? 'Committed original recovered; no upload replay' : 'Unresolved ' + i.state + ' intent');
          this.notice.set(
            'Your upload and the current data were loaded separately. A started upload cannot be sent again after reload; cancel it or keep checking.',
          );
        }
      } else {
        const receipt = await this.configs.receipt(p.uuid, this.reads.signal);
        if (!this.valid(n)) return;
        await this.readCurrent(n);
        if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
        this.validateReceipt(receipt, p);
        this.receipt.set(receipt);
        if (this.resolve())
          this.notice.set(
            'Original command receipt recovered by GET. Current configuration/original history read separately; no command repeated.',
          );
      }
    } catch (e) {
      if (this.valid(n)) {
        this.clearProtected();
        this.error.set(e instanceof ApiError ? describeError(e) : 'Recovery could not be verified');
        this.notice.set(
          'Result still unresolved. Not found, denied, expired or unavailable does not mean it failed; do not start a new upload or replace it.',
        );
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  async cancel() {
    if (!this.canRecover() || this.pending()?.kind !== 'upload') return;
    const p = this.pending()!,
      n = this.epoch;
    if (!confirm('Cancel publishing for this upload? If the file was already saved, it is kept. This does not delete the stored file.'))
      return;
    this.busy.set(true);
    this.clearSelected();
    this.phase.set('Cancellation pending');
    try {
      const i = await this.api.cancel(p, p.uuid);
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead()) throw Error('Private current read unavailable');
      this.intent.set(i);
      if (i.state === 'closed_without_commit' && i.definitive_no_publication) {
        this.uploaded.set(null);
        if (this.resolve())
          this.notice.set('Serialized terminal fence confirmed: no published file under this intent. Physical purge is unavailable.');
        this.phase.set('Cancellation confirmed');
      } else {
        this.notice.set('The file was saved before the cancel. Recover the same upload and its details; nothing is replaced or deleted.');
        this.phase.set('Committed original retained');
      }
    } catch {
      if (this.valid(n)) {
        this.clearProtected();
        this.phase.set('Cancellation outcome unknown');
        this.notice.set('Recover the same upload. A stopped upload or missing reply does not mean it was cancelled.');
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
    try {
      const i = await this.api.intent(p, p.uuid, this.reads.signal),
        f = await this.api.file(p, p.uuid, this.reads.signal);
      if (!this.valid(n)) return;
      this.checkIntent(i, p);
      this.checkFile(f);
      await this.readCurrent(n);
      if (!this.valid(n) || !this.privateRead() || i.state !== 'committed' || f.id !== i.file_id || !f.available)
        throw Error('Original review not current');
      this.intent.set(i);
      this.uploaded.set(f);
      this.uploadReviewed.set(true);
      this.notice.set('Saved original reviewed with fresh data. The upload reference is kept until the attachment is safely saved.');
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
    if (
      !confirm(
        kind === 'attach'
          ? 'Attach this reviewed original to the displayed evidence/configuration/profile revisions?'
          : 'Unlink this original administratively? Original bytes and historical references are retained.',
      )
    )
      return;
    const reason = this.reason.trim(),
      versions = this.versions(),
      p: OriginalReference = { ...t, uuid: crypto.randomUUID(), kind, centre_id: this.centre() };
    const prior = kind === 'attach' ? this.pending()! : undefined;
    if (!this.keep(p, prior)) return;
    this.uploadReviewed.set(false);
    const n = this.epoch;
    this.busy.set(true);
    try {
      const r = await this.api.link(t, kind, p.uuid, f.id, versions, reason);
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
            ? 'Original attached administratively. Original receipt and current state are separate.'
            : "Original unlinked by an administrator. The reason, who did it, when, and the result are kept in private history and can't be changed; the file is still stored.",
        );
      this.phase.set(kind === 'attach' ? 'Attachment confirmed' : 'Administrative unlink confirmed');
    } catch (e) {
      if (this.valid(n)) {
        this.clearProtected();
        this.error.set(e instanceof ApiError ? describeError(e) : 'Command result unavailable');
        this.notice.set('Action result unresolved. Keep the reference; check the receipt and reload. Do not resend or replace it.');
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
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
      this.notice.set(
        'Authenticated original downloaded after exact byte length/hash check. Identity does not establish safety or qualification.',
      );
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
    this.notice.set(
      'Offline. Private files, drafts and saved copies were cleared; the pending upload reference is kept. Nothing is retried or cancelled automatically.',
    );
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
