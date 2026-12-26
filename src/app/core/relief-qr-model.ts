import { signal } from '@angular/core';
import { ApiError } from './api-client';
import { RELIEF_QR_CONTRACT, reliefReferenceFromTyped, reliefReferenceValid } from './relief-qr';
import type { ReliefQrApi, ReliefQrResolution, ReliefQrLookup } from './relief-qr';
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 2000;
const version = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
function verifyQrResolution(r: ReliefQrResolution, b: ReliefQrLookup) {
  if (
    !r ||
    r.contract !== RELIEF_QR_CONTRACT ||
    !r.reference ||
    !uuid(r.reference.id) ||
    !version(r.reference.version) ||
    !r.intake ||
    !uuid(r.intake.id) ||
    !version(r.intake.version) ||
    !text(r.intake.stage) ||
    !r.program ||
    r.program.key !== b.expected_program_key ||
    !text(r.program.label) ||
    !r.cycle ||
    !uuid(r.cycle.id) ||
    (!!b.expected_cycle_id && r.cycle.id !== b.expected_cycle_id) ||
    !version(r.cycle.version) ||
    !text(r.cycle.label) ||
    !r.claim ||
    !uuid(r.claim.id) ||
    !version(r.claim.version) ||
    !['approved', 'reserved', 'released', 'received', 'cancelled'].includes(r.claim.state) ||
    !['matched', 'recipient_unresolved', 'already_released', 'already_received', 'blocked'].includes(r.result) ||
    !['current', 'changed', 'unavailable'].includes(r.approval_source) ||
    r.requires_staff_recipient_verification !== true ||
    r.stock_effect !== 'none_on_lookup' ||
    !Number.isFinite(Date.parse(r.server_time)) ||
    !Array.isArray(r.reasons) ||
    !r.reasons.every(text) ||
    !r.capabilities ||
    !['open_physical', 'release', 'receive'].every((k) => typeof r.capabilities[k as keyof typeof r.capabilities] === 'boolean') ||
    !(
      r.recipient === null ||
      (r.recipient && uuid(r.recipient.member_id) && text(r.recipient.label) && text(r.recipient.identity_fingerprint))
    )
  )
    throw new Error('Invalid lookup');
  if (
    ((r.result === 'matched' || r.result === 'already_released') && !r.recipient) ||
    (r.result === 'recipient_unresolved' && r.recipient !== null)
  )
    throw new Error('Invalid recipient result');
  if (
    ![
      'draft',
      'requested',
      'under_review',
      'approved',
      'declined',
      'reserved',
      'released',
      'delivery_recorded',
      'received',
      'cancelled',
      // Edge matrix L19 (24 Dec 2026): a request on the waiting list, waiting for a make-up's second approval or under
      // appeal can be scanned too; the card says what the desk does next. None of them can be released or received.
      'waiting',
      'make_up_pending',
      'appeal_under_review',
    ].includes(r.intake.stage) ||
    (['waiting', 'make_up_pending', 'appeal_under_review'].includes(r.intake.stage) &&
      (r.capabilities.release || r.capabilities.receive)) ||
    (r.result === 'matched' && r.approval_source !== 'current') ||
    (r.result === 'already_released' && r.capabilities.release) ||
    (r.result === 'already_received' && (r.capabilities.release || r.capabilities.receive)) ||
    ((!r.recipient || r.result === 'blocked') && (r.capabilities.release || r.capabilities.receive))
  )
    throw new Error('Contradictory lookup');
}
const errors: Record<string, string> = {
  RELIEF_QR_NOT_AVAILABLE: 'This code was not found, or it is outside your access. Check the code under the QR with the family.',
  RELIEF_QR_PROGRAM_CYCLE_MISMATCH:
    'This family’s request is for another program. Open the request under Requests and hand out from its last step.',
  RELIEF_QR_STALE:
    'This relief QR is out of date. Ask the family to open their request again and show the new relief QR. If the app shows no new one, open the request under Requests: its last step says why.',
  RELIEF_QR_REVOKED: 'This relief QR was replaced. Ask the family to show their latest relief QR.',
  RELIEF_QR_VERSION_CONFLICT: 'This relief QR changed. Look it up again.',
  RELIEF_QR_SOURCE_UNAVAILABLE: 'The family’s records couldn’t be checked just now. Try the lookup again in a moment.',
};
export class ReliefQrModel {
  readonly reference = signal('');
  readonly program = signal('');
  readonly result = signal<ReliefQrResolution | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly physicalOpen = signal(false);
  private epoch = 0;
  private controller = new AbortController();
  private checkedReference = '';
  constructor(private readonly api: Pick<ReliefQrApi, 'resolve'>) {}
  private invalidate() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.result.set(null);
    this.physicalOpen.set(false);
    this.checkedReference = '';
    this.busy.set(false);
    this.error.set('');
  }
  clear() {
    this.invalidate();
    this.reference.set('');
    this.program.set('');
  }
  /** The next family: its code and result go; the program being handed out stays. */
  next() {
    this.invalidate();
    this.reference.set('');
  }
  /**
   * The program being handed out is chosen. Relief plan 5.5 (19 Dec 2026): no relief operation is chosen before a scan;
   * the server finds the request's own operation (`expected_cycle_id` is optional), so only the program is sent.
   */
  programSet() {
    const program = this.program().trim();
    return !!program && program.length <= 200;
  }
  /** A complete relief code (as scanned, or typed in the app's blocks of four) and a chosen program: enough to look the family up. */
  ready() {
    return this.programSet() && reliefReferenceValid(reliefReferenceFromTyped(this.reference()));
  }
  update(field: 'reference' | 'program', value: string) {
    this.invalidate();
    this[field].set(value.slice(0, 2048));
  }
  async lookup() {
    if (this.busy()) return;
    this.invalidate();
    const reference = reliefReferenceFromTyped(this.reference()),
      program = this.program().trim();
    if (!reliefReferenceValid(reference) || !program || program.length > 200) {
      this.error.set('Enter the complete code from the family’s relief QR and choose the program. A Resident ID QR cannot be used here.');
      return;
    }
    const epoch = this.epoch,
      body: ReliefQrLookup = { contract: RELIEF_QR_CONTRACT, reference, expected_program_key: program };
    this.busy.set(true);
    try {
      const result = await this.api.resolve(body, this.controller.signal);
      if (epoch !== this.epoch) return;
      verifyQrResolution(result, body);
      this.checkedReference = reference;
      this.result.set(structuredClone(result));
    } catch (error) {
      if (epoch === this.epoch) {
        this.result.set(null);
        this.physicalOpen.set(false);
        this.error.set(
          error instanceof ApiError
            ? Object.hasOwn(errors, error.code)
              ? errors[error.code]
              : error.status === 401
                ? 'Your session ended. Sign in again.'
                : error.status === 403
                  ? 'Your current staff account is not authorized for this lookup.'
                  : error.status === 0
                    ? 'Could not connect. Check your internet connection and try the lookup again.'
                    : 'The relief QR could not be checked. Try again; if it keeps failing, ask the Super Admin to check your access.'
            : 'The lookup answer could not be checked, so nothing can be handed out from it. Look it up again.',
        );
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  open() {
    const r = this.result();
    if (!this.busy() && r?.capabilities.open_physical && r.recipient && this.checkedReference) this.physicalOpen.set(true);
  }
  binding() {
    const r = this.result();
    return r && this.checkedReference ? { reference: this.checkedReference, reference_version: r.reference.version } : null;
  }
}
