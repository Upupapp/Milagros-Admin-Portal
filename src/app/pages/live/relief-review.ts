import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import {
  ReliefReviewApi,
  ReliefReviewDetail,
  ReliefReviewSummary,
  ReviewDisposition,
  StaffReliefReview,
} from '../../core/relief-review-api';
import { plainKey } from '../../core/plain-words';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { ReliefTabs } from './relief-kit';

interface PendingReview {
  uuid: string;
  request_id: string;
  actor: string;
}
@Component({
  selector: 'app-relief-review',
  imports: [DidNote, FormsModule, RouterLink, ReliefTabs],
  templateUrl: './relief-review.html',
  styleUrl: './relief-review.css',
})
export class ReliefReviewPage {
  readonly w = plainKey;
  readonly when = dateTime;
  readonly api = inject(ReliefReviewApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  private params = toSignal(this.route.paramMap);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  readonly rows = signal<ReliefReviewSummary[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly detail = signal<ReliefReviewDetail | null>(null);
  readonly latest = signal<ReliefReviewDetail | null>(null);
  readonly history = signal<StaffReliefReview[]>([]);
  readonly historyCursor = signal<string | null>(null);
  readonly filter = signal('all');
  readonly query = signal('');
  readonly loaded = signal(false);
  readonly disposition = signal<ReviewDisposition>('needs_information');
  readonly reason = signal('');
  readonly source = signal('');
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly conflict = signal(false);
  readonly pending = signal<PendingReview | null>(null);
  readonly storageError = signal(false);
  readonly error = signal('');
  readonly historyError = signal('');
  readonly notice = signal('');
  readonly receipt = signal<StaffReliefReview | null>(null);
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly canReview = computed(
    () =>
      this.canView() &&
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'Approve relief') &&
      !!this.detail()?.capabilities.record_review,
  );
  readonly notesAllowed = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'View relief notes'));
  readonly locked = computed(() => this.busy() || this.writing() || !!this.pending() || this.storageError() || this.conflict());
  readonly valid = computed(
    () =>
      this.reason().trim().length > 0 && this.reason().length <= 2000 && this.source().trim().length > 0 && this.source().length <= 2000,
  );
  private epoch = 0;
  private controller = new AbortController();
  constructor() {
    effect(() => {
      this.actor();
      this.canView();
      this.params();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller.abort();
    });
  }
  label(d: ReviewDisposition) {
    return d === 'needs_information' ? 'Needs information' : 'Reviewed with recommendation';
  }
  stale(review: StaffReliefReview, version: number) {
    return review.reviewed_request_version !== version;
  }
  private key() {
    return (
      'milagros.relief.review.pending.v1:' +
      encodeURIComponent(this.config.baseUrl ?? 'unconfigured') +
      ':' +
      encodeURIComponent(this.actor())
    );
  }
  private reset() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.rows.set([]);
    this.cursor.set(null);
    this.detail.set(null);
    this.latest.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.loaded.set(false);
    this.pending.set(null);
    this.storageError.set(false);
    this.conflict.set(false);
    this.busy.set(false);
    this.writing.set(false);
    this.reason.set('');
    this.source.set('');
    this.receipt.set(null);
    this.error.set('');
    this.notice.set('');
    this.historyError.set('');
    if (!this.canView()) return;
    try {
      const raw = sessionStorage.getItem(this.key());
      if (raw) {
        const p: PendingReview = JSON.parse(raw);
        if (
          !p ||
          typeof p.uuid !== 'string' ||
          !/^[0-9a-f-]{36}$/i.test(p.uuid) ||
          typeof p.request_id !== 'string' ||
          !p.request_id ||
          p.actor !== this.actor()
        )
          throw Error();
        this.pending.set(p);
        this.notice.set('An earlier review needs a save-status check before another review can be recorded.');
      }
    } catch {
      this.storageError.set(true);
      this.error.set('Previous save status cannot be read safely. Review saving is paused.');
    }
    const id = this.params()?.get('id');
    if (id) void this.open(id);
    else void this.loadQueue();
  }
  private fail(e: unknown) {
    this.error.set(describeError(e));
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.loaded.set(false);
      this.cursor.set(null);
      this.detail.set(null);
      this.latest.set(null);
      this.rows.set([]);
      this.history.set([]);
      this.receipt.set(null);
      this.reason.set('');
      this.source.set('');
    }
  }
  async loadQueue(more = false) {
    if (this.busy() || this.writing() || !this.canView()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    if (!more) {
      this.rows.set([]);
      this.cursor.set(null);
      this.loaded.set(false);
    }
    try {
      const page = await this.api.queue(
        this.filter(),
        this.query().trim(),
        more ? (this.cursor() ?? undefined) : undefined,
        this.controller.signal,
      );
      if (epoch !== this.epoch) return;
      this.rows.update((rows) => (more ? [...rows, ...page.items.filter((i) => !rows.some((r) => r.id === i.id))] : page.items));
      this.cursor.set(page.next_cursor);
      this.loaded.set(true);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async open(id: string, compare = false) {
    if (this.busy() || this.writing() || !this.canView()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const d = await this.api.detail(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      if (d.request.id !== id || d.contract !== 'S07-REVIEW-1')
        throw new ApiError(409, 'REVIEW_TARGET_MISMATCH', 'The returned draft does not match the selection.');
      if (compare) this.latest.set(d);
      else {
        this.apply(d);
        afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('#detail-heading')?.focus(), { injector: this.injector });
        await this.loadHistory();
      }
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private apply(d: ReliefReviewDetail) {
    this.receipt.set(null);
    this.notice.set('');
    this.detail.set(d);
    this.latest.set(null);
    this.conflict.set(false);
    this.reason.set('');
    this.source.set('');
    this.disposition.set('needs_information');
    this.history.set([]);
    this.historyCursor.set(null);
    this.historyError.set('');
    this.rows.update((rows) =>
      rows.map((row) =>
        row.id === d.request.id
          ? {
              ...row,
              version: d.request.version,
              quantity: d.request.quantity,
              updated_at: d.request.updated_at,
              family_label: d.family_label,
              item_label: d.item_label,
              cycle_label: d.cycle_label,
              warehouse_label: d.warehouse_label,
              latest_review: d.latest_review,
            }
          : row,
      ),
    );
  }
  async reconsider() {
    const d = this.latest();
    if (!d || this.writing()) return;
    this.apply(d);
    this.notice.set('Latest draft adopted. Reconsider it before recording a new review.');
    await this.loadHistory();
  }
  async loadHistory(more = false) {
    const d = this.detail(),
      epoch = this.epoch;
    if (!d) return;
    this.historyError.set('');
    try {
      const page = await this.api.history(d.request.id, more ? (this.historyCursor() ?? undefined) : undefined, this.controller.signal);
      if (epoch !== this.epoch || this.detail()?.request.id !== d.request.id) return;
      this.history.update((rows) => (more ? [...rows, ...page.items.filter((i) => !rows.some((r) => r.id === i.id))] : page.items));
      this.historyCursor.set(page.next_cursor);
    } catch (e) {
      if (epoch === this.epoch && this.detail()?.request.id === d.request.id) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.fail(e);
        else this.historyError.set(describeError(e));
      }
    }
  }
  async save() {
    const d = this.detail();
    if (!d || !this.canReview() || this.locked() || d.request.phase !== 'draft') return;
    if (!this.valid()) {
      this.error.set('Enter a reason and source, each up to 2,000 characters.');
      return;
    }
    const epoch = this.epoch,
      p = { uuid: crypto.randomUUID(), request_id: d.request.id, actor: this.actor() };
    try {
      sessionStorage.setItem(this.key(), JSON.stringify(p));
    } catch {
      this.storageError.set(true);
      this.error.set('Save-status protection is unavailable. No review was sent.');
      return;
    }
    this.pending.set(p);
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const result = await this.api.record(d.request.id, {
        client_uuid: p.uuid,
        expected_request_version: d.request.version,
        expected_review_version: d.review_version,
        disposition: this.disposition(),
        reason: this.reason().trim(),
        source: this.source().trim(),
      });
      if (epoch !== this.epoch) return;
      this.accept(result, p);
      await this.loadHistory();
    } catch (e) {
      if (epoch !== this.epoch) return;
      const deniedAction =
        e instanceof ApiError && e.details && typeof e.details === 'object' ? (e.details as Record<string, unknown>) : null;
      // Only this newly generated UUID's first POST can use the documented precommit rejection.
      // Recovery/replay errors cannot establish whether an earlier invocation committed.
      if (
        e instanceof ApiError &&
        e.status === 403 &&
        e.code === 'MISSING_ACTION' &&
        deniedAction?.['tab'] === 'sakuna' &&
        deniedAction?.['item'] === 'Relief & logistics' &&
        deniedAction?.['action'] === 'Approve relief' &&
        this.pending()?.uuid === p.uuid &&
        this.pending()?.request_id === d.request.id &&
        this.pending()?.actor === this.actor()
      ) {
        this.clearPending();
        this.fail(e);
        this.notice.set(
          'This review was rejected before saving. After access is restored, reopen the draft and record a new review explicitly.',
        );
      } else if (
        e instanceof ApiError &&
        e.status === 409 &&
        ['VERSION_CONFLICT', 'RELIEF_REVIEW_VERSION_CONFLICT', 'RELIEF_IDENTITY_CHANGED', 'RELIEF_NOT_DRAFT'].includes(e.code)
      ) {
        this.clearPending();
        this.conflict.set(true);
        this.error.set('Someone changed this draft or its review. Your changes are kept; compare with the latest draft before saving.');
      } else if (e instanceof ApiError && [400, 422].includes(e.status)) {
        this.clearPending();
        this.fail(e);
      } else {
        this.fail(e);
        this.notice.set('Save status needs checking. The review will not be sent again automatically.');
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  private accept(result: Awaited<ReturnType<ReliefReviewApi['record']>>, p: PendingReview) {
    if (
      result.original.command_uuid !== p.uuid ||
      result.original.request_id !== p.request_id ||
      result.current.request.id !== p.request_id
    )
      throw new ApiError(409, 'REVIEW_RECEIPT_MISMATCH', 'Save receipt does not match the pending review.');
    this.clearPending();
    this.apply(result.current);
    this.receipt.set(result.original);
    this.notice.set('Administrative review recorded.');
    this.toasts.success('Administrative review recorded.');
  }
  private clearPending() {
    try {
      sessionStorage.removeItem(this.key());
      this.pending.set(null);
    } catch {
      this.storageError.set(true);
    }
  }
  async recover() {
    const p = this.pending(),
      epoch = this.epoch;
    if (!p || this.busy() || this.writing()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.recover(p.uuid, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.accept(result, p);
      await this.loadHistory();
    } catch (e) {
      if (epoch === this.epoch) {
        this.fail(e);
        if (e instanceof ApiError && e.status === 404 && e.code === 'RELIEF_REVIEW_COMMAND_NOT_FOUND')
          this.notice.set(
            'No completed review was found. Keep this pending marker and check again; this does not prove an interrupted request cannot finish.',
          );
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
