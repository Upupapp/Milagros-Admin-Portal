/** Isolated synthetic adapter. No HTTP, file reads, byte storage or backend authority. */
export type Stage =
  'empty' | 'selected' | 'reserved' | 'transferring' | 'validating' | 'cancelling' | 'unknown' | 'uploaded' | 'attached' | 'conflict';
export interface Original {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  uploader: string;
  created: string;
  available: boolean;
  configurationVersion: number;
  evidenceVersion: number;
}
export interface RecoveryRef {
  uuid: string;
  kind: 'upload' | 'attach';
  centre: string;
}
const ORIGINAL: Original = {
  id: 'synthetic-original-01',
  name: 'Synthetic-capacity-note.pdf',
  mime: 'application/pdf',
  size: 2048,
  sha256: 'a'.repeat(64),
  uploader: 'Sample evidence recorder',
  created: '2026-10-16T12:00:00Z',
  available: true,
  configurationVersion: 12,
  evidenceVersion: 2,
};
export const EXAMPLES = {
  valid: { name: ORIGINAL.name, size: 2048, type: 'application/pdf' },
  empty: { name: 'Synthetic-empty.pdf', size: 0, type: 'application/pdf' },
  oversize: { name: 'Synthetic-large.pdf', size: 10 * 1024 * 1024 + 1, type: 'application/pdf' },
  spoof: { name: 'Synthetic-spoof.pdf', size: 2048, type: 'application/x-msdownload' },
  malformed: { name: 'Synthetic-invalid.pdf', size: 2048, type: 'application/pdf' },
};
export class OriginalEvidenceExercise {
  referenceUnavailable = false;
  unlinkEvents: Readonly<{ reason: string; actor: string; at: string; configurationVersion: number; evidenceVersion: number }>[] = [];
  receipt: { kind: string; configurationVersion: number; evidenceVersion: number } | null = null;
  retired = false;
  stage: Stage = 'empty';
  selected: typeof EXAMPLES.valid | null = null;
  original: Original | null = null;
  pending: RecoveryRef | null = null;
  message = '';
  progress = 0;
  privateAllowed = true;
  online = true;
  current = true;
  parentSaved = true;
  profileVersion = 1;
  configurationVersion = 12;
  evidenceVersion = 2;
  historical: Original | null = null;
  linked = false;
  get authorized() {
    return !this.referenceUnavailable && this.privateAllowed && this.online && this.current;
  }
  get blocked() {
    return (
      this.referenceUnavailable ||
      !this.authorized ||
      !!this.pending ||
      this.retired ||
      this.stage === 'transferring' ||
      this.stage === 'validating'
    );
  }
  recoveryFault(message: string) {
    this.referenceUnavailable = true;
    this.clearPrivate();
    this.stage = 'unknown';
    this.message =
      message +
      ' Replacement, reservation, transfer and attachment are blocked. The original stored reference is not deleted or overwritten. Manual reconciliation may be required.';
  }
  choose(kind: keyof typeof EXAMPLES) {
    if (this.blocked || !this.parentSaved || this.linked) return;
    this.selected = null;
    this.message = '';
    const f = EXAMPLES[kind];
    if (!f.size) {
      this.stage = 'empty';
      this.message = 'The sample file is empty. Select a file that has content.';
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      this.stage = 'empty';
      this.message = 'The proposed per-file limit is 10 MiB.';
      return;
    }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
      this.stage = 'empty';
      this.message = 'Detected type is not permitted; the filename does not establish the type.';
      return;
    }
    this.selected = { ...f };
    this.stage = 'selected';
  }
  start(uuid: string) {
    if (this.blocked || !this.parentSaved || !this.selected || this.stage !== 'selected') return;
    this.pending = { uuid, kind: 'upload', centre: 'synthetic-centre-01' };
    this.stage = 'reserved';
    this.progress = 0;
    this.message = 'Sample upload started. No file has been sent yet; the transfer still has to run.';
  }
  claim() {
    if (this.referenceUnavailable || !this.authorized || this.stage !== 'reserved' || this.pending?.kind !== 'upload') return;
    this.stage = 'transferring';
    this.message = 'Sample file is being sent. Checking and attaching are still to come.';
  }
  advance() {
    if (this.referenceUnavailable || !this.authorized || this.stage !== 'transferring') return;
    this.progress = 100;
    this.stage = 'validating';
    this.message = 'Transfer complete; server validation is pending. Evidence is not attached.';
  }
  validate(malformed = false) {
    if (this.referenceUnavailable || !this.authorized || this.stage !== 'validating') return;
    if (malformed) {
      this.pending = null;
      this.selected = null;
      this.stage = 'empty';
      this.message = 'Sample rejection: the PDF is invalid or encrypted. No file was saved.';
      return;
    }
    this.original = { ...ORIGINAL };
    this.receipt = { kind: 'upload', configurationVersion: 12, evidenceVersion: 2 };
    this.pending = null;
    this.stage = 'uploaded';
    this.selected = null;
    this.message = 'Sample upload confirmed. Review the file before you attach it.';
  }
  cancel() {
    if (this.referenceUnavailable) return;
    if (this.pending?.kind === 'upload') {
      this.stage = 'cancelling';
      this.selected = null;
      this.message =
        'Cancellation pending / upload outcome unknown. Abort is not absence. A proposed serialized cancel must fence late publication; if commit won, recover the committed original. No replacement until a terminal fenced receipt and fresh current read.';
    } else if (!this.pending) {
      this.selected = null;
      this.stage = 'empty';
      this.message = 'Selection cleared before sending; no upload intent was created.';
    }
  }
  loseResponse() {
    if (!this.pending) return;
    this.stage = 'unknown';
    this.selected = null;
    this.original = null;
    this.message = 'Response unavailable. Keep the same UUID and recover; do not resend.';
  }
  recover(result: 'found' | 'cancelled' | '404' | 'unavailable') {
    if (this.referenceUnavailable || !this.authorized || !this.pending) return;
    if (result === 'cancelled' && this.pending.kind === 'upload') {
      this.pending = null;
      this.stage = 'empty';
      this.original = null;
      this.message = 'Sample upload cancelled and confirmed. No file was published, and it cannot be published later.';
      return;
    }
    if (result !== 'found') {
      this.message =
        result === '404'
          ? '404 does not prove absence. Outcome remains unresolved; replacement stays blocked.'
          : 'Recovery unavailable. Keep the same UUID; no replacement or replay.';
      return;
    }
    const kind = this.pending.kind;
    this.original = { ...ORIGINAL };
    this.pending = null;
    this.linked = kind === 'attach';
    this.stage = kind === 'attach' ? 'attached' : 'uploaded';
    if (this.linked) {
      this.configurationVersion = 13;
      this.evidenceVersion = 3;
      this.original = { ...this.original, configurationVersion: 13, evidenceVersion: 3 };
      this.historical = { ...this.original };
    }
    this.receipt = { kind, configurationVersion: kind === 'attach' ? 13 : 12, evidenceVersion: kind === 'attach' ? 3 : 2 };
    this.message =
      'Sample result found and current details reloaded. Original receipt ' +
      (kind === 'attach' ? 'configuration v13 / evidence v3' : 'configuration v12 / evidence v2') +
      '; current versions are shown separately. No retry was sent.';
  }
  attach(uuid: string, expectedConfig: number, expectedEvidence: number, expectedProfile = 1) {
    if (this.blocked || !this.parentSaved || !this.original?.available || this.stage !== 'uploaded') return;
    if (
      expectedConfig !== this.configurationVersion ||
      expectedEvidence !== this.evidenceVersion ||
      expectedProfile !== this.profileVersion
    ) {
      this.stage = 'conflict';
      this.message =
        'Version conflict. Compare authorized current configuration, evidence and profile values; explicit re-review is required.';
      return;
    }
    this.pending = { uuid, kind: 'attach', centre: 'synthetic-centre-01' };
    this.message = 'Sample attach is waiting for its result. An uploaded file is not attached until this finishes.';
  }
  confirmAttach() {
    if (this.referenceUnavailable || !this.authorized || this.pending?.kind !== 'attach' || !this.original) return;
    this.configurationVersion++;
    this.evidenceVersion++;
    this.original = { ...this.original, configurationVersion: this.configurationVersion, evidenceVersion: this.evidenceVersion };
    this.historical = { ...this.original };
    this.receipt = { kind: 'attach', configurationVersion: this.configurationVersion, evidenceVersion: this.evidenceVersion };
    this.pending = null;
    this.linked = true;
    this.stage = 'attached';
    this.message = 'Sample file attached. The file and what it claims are not certified.';
  }
  adopt() {
    if (this.stage !== 'conflict' || !this.authorized) return;
    this.stage = 'uploaded';
    this.message = 'Current values loaded for review. Confirm a new attachment yourself.';
  }
  unlink(reason: string, at = new Date().toISOString()) {
    if (this.blocked || !this.linked || !reason.trim()) return;
    this.linked = false;
    this.retired = true;
    this.configurationVersion++;
    this.evidenceVersion++;
    this.stage = 'empty';
    this.unlinkEvents = [
      ...this.unlinkEvents,
      Object.freeze({
        reason: reason.trim(),
        actor: 'Sample evidence recorder',
        at,
        configurationVersion: this.configurationVersion,
        evidenceVersion: this.evidenceVersion,
      }),
    ];
    this.message = 'Sample unlink recorded. The file and its history are kept; nothing was deleted.';
  }
  clearPrivate() {
    this.unlinkEvents = [];
    this.receipt = null;
    this.selected = null;
    this.original = null;
    this.historical = null;
    this.message = 'Private details cleared. Restore authority and a successful current read before accessing originals.';
    this.linked = false;
    this.stage = this.pending ? 'unknown' : 'empty';
  }
  setContext(kind: 'revoked' | 'offline' | 'failed' | 'centre') {
    if (kind === 'revoked') this.privateAllowed = false;
    if (kind === 'offline') this.online = false;
    if (kind === 'failed' || kind === 'centre') this.current = false;
    this.clearPrivate();
  }
  restore() {
    this.privateAllowed = true;
    this.online = true;
    this.current = true;
    this.message = 'Sample access restored and current details reloaded. Private details were not restored from saved copies.';
  }
  hydrate(ref: RecoveryRef | null) {
    this.pending = ref;
    this.stage = ref ? 'unknown' : 'empty';
    if (ref) this.message = 'Sample recovery reference restored. No file, file name or source details were kept.';
  }
}
