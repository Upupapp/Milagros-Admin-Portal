import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NORMAL_TRANSFER_CONTRACT as C } from '../../core/normal-transfer-types';
import type { Context, Inbox } from '../../core/normal-transfer-types';
import { missingAccessText, transferReasonText, transferStateText } from '../../core/normal-transfer-presentation';
import { officeAccessGate } from '../../core/office-access-api';
import { Icon } from '../../core/ui';
import { OFFICE_ACCESS_PATH } from './office-access';
import { PageFrame } from '../page-frame';
import { tabByKey } from '../../core/nav';

/** What the receiving inbox needs in Evacuee monitoring, named when the server refuses without naming one (live test D5.9). */
export const RECEIVING_NEEDS = ['View', 'Receive evacuation', 'View evacuee needs'] as const;

@Component({
  selector: 'app-normal-transfer-inbox',
  imports: [ManilaPipe, FormsModule, RouterLink, Icon, PageFrame],
  templateUrl: './normal-transfer-inbox.html',
  styleUrl: './normal-transfer.css',
})
export class NormalTransferInbox {
  protected readonly sakunaTab = tabByKey('sakuna')!;
  readonly access = inject(AccessService);
  private readonly api = inject(NormalTransferApi);
  private readonly config = inject(API_CONFIG);
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly canView = computed(
    () =>
      !!this.access.signedIn() &&
      !this.access.viewingAs() &&
      this.access.signedIn()?.id === this.access.current().id &&
      canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring') &&
      can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'View'),
  );
  readonly context = signal<Context | null>(null);
  readonly page = signal<Inbox | null>(null);
  readonly centre = signal('');
  readonly state = signal<'' | 'reserved' | 'in_transit'>('');
  readonly busy = signal(false);
  readonly error = signal('');
  /**
   * Live run H2.DRRM.2 (25 Dec 2026): the server answers "not found" when the receiving center an Office assignment names
   * is no longer on record. Nothing the person opened was deleted: they have no receiving center, and the page says so.
   */
  readonly centreGone = signal(false);
  readonly noCentre = computed(() => this.centreGone() || this.context()?.receiving_centres.length === 0);
  readonly stateText = transferStateText;
  readonly reasonText = transferReasonText;
  /** Office assignments opens only for someone who may give them. */
  readonly mayAssign = computed(() => officeAccessGate(this.access.current()) === 'ok');
  readonly assignPath = OFFICE_ACCESS_PATH;
  private epoch = 0;
  private controller = new AbortController();

  /** Edge matrix O10 (25 Dec 2026): the center named in the address, until the person's own centers are read. */
  private readonly asked = signal('');
  private readAddress(q: ParamMap | undefined) {
    const stage = q?.get('stage');
    this.asked.set(q?.get('center') ?? '');
    this.state.set(stage === 'reserved' || stage === 'in_transit' ? stage : '');
  }

  constructor() {
    this.readAddress(inject(ActivatedRoute).snapshot?.queryParamMap);
    keepInAddress(
      () => ({
        // Someone with one center has nothing to choose, so the address stays plain.
        center: this.context()?.receiving_centre_ids.length === 1 ? null : this.centre() || this.asked() || null,
        stage: this.state() || null,
      }),
      (q) => {
        this.readAddress(q);
        void this.start();
      },
    );
    effect(() => {
      const allowed = this.canView();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => {
        void this.start(allowed);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller.abort();
    });
  }
  async start(allowed = this.canView()) {
    const epoch = ++this.epoch;
    this.controller.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.page.set(null);
    this.centre.set('');
    this.error.set('');
    this.centreGone.set(false);
    this.busy.set(false);
    if (!allowed || !this.enabled) return;
    this.busy.set(true);
    try {
      const context = await this.api.context(this.controller.signal);
      if (epoch !== this.epoch) return;
      const ids = context.receiving_centre_ids;
      if (
        context.contract !== C ||
        context.actor.person_id !== this.access.current().id ||
        !context.capabilities.view.allowed ||
        !Array.isArray(ids) ||
        !Array.isArray(context.receiving_centres) ||
        new Set(ids).size !== ids.length ||
        context.receiving_centres.length !== ids.length ||
        new Set(context.receiving_centres.map((c) => c.id)).size !== ids.length ||
        context.receiving_centres.some((c) => !ids.includes(c.id) || !c.label?.trim())
      )
        throw Error('Unverified receiving assignments');
      this.context.set(context);
      const first = ids.length === 1 ? ids[0] : ids.includes(this.asked()) ? this.asked() : '';
      this.asked.set('');
      if (first) {
        this.centre.set(first);
        await this.loadPage(null, epoch);
      }
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (!this.context() && error instanceof ApiError && error.status === 404) this.centreGone.set(true);
      else this.error.set(this.message(error));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async selectCentre(value: string) {
    this.centre.set(value);
    await this.load();
  }
  async selectState(value: '' | 'reserved' | 'in_transit') {
    this.state.set(value);
    await this.load();
  }
  async load(more = false) {
    if (this.busy() || !this.canView()) return;
    const cursor = more ? (this.page()?.next_cursor ?? null) : null;
    if (more && !cursor) return;
    this.busy.set(true);
    this.error.set('');
    this.page.set(null);
    const epoch = ++this.epoch;
    try {
      await this.loadPage(cursor, epoch);
    } catch (error) {
      if (epoch === this.epoch) this.error.set(this.message(error));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private async loadPage(cursor: string | null, epoch: number) {
    const context = this.context(),
      centre = this.centre(),
      state = this.state();
    if (!context || !context.receiving_centre_ids.includes(centre)) return;
    const page = await this.api.inbox(
      { contract: C, centre_id: centre, ...(state ? { state } : {}), limit: 20, ...(cursor ? { cursor } : {}) },
      this.controller.signal,
    );
    if (epoch !== this.epoch) return;
    const actor = page.actor;
    if (
      page.contract !== C ||
      actor.user_id !== context.actor.user_id ||
      actor.person_id !== context.actor.person_id ||
      page.centre_id !== centre ||
      page.complete_page !== true ||
      !Array.isArray(page.items) ||
      page.items.length > 20 ||
      (page.next_cursor !== null && typeof page.next_cursor !== 'string') ||
      !Number.isFinite(Date.parse(page.server_time)) ||
      new Set(page.items.map((row) => row.transfer.id)).size !== page.items.length ||
      page.items.some(
        (row) =>
          !row.aggregate_id ||
          !Number.isSafeInteger(row.aggregate_version) ||
          row.aggregate_version < 1 ||
          row.family_id !== row.transfer.family_id ||
          !row.display.family_name?.trim() ||
          !Array.isArray(row.display.members) ||
          row.transfer.destination.centre_id !== centre ||
          !['reserved', 'in_transit'].includes(row.transfer.state) ||
          (!!state && row.transfer.state !== state) ||
          !row.transfer.member_ids.length ||
          new Set(row.transfer.member_ids).size !== row.transfer.member_ids.length ||
          row.transfer.member_ids.some((id) => !row.display.members.some((member) => member.member_id === id && member.name?.trim())),
      )
    )
      throw Error('Unverified receiving inbox');
    this.page.set(page);
  }
  private message(error: unknown) {
    // Live test D5.9 (24 Dec 2026): "Your access does not include this action." never said which one.
    const missing = missingAccessText(error, RECEIVING_NEEDS, (a) => can(this.access.current(), 'sakuna', 'Evacuee monitoring', a));
    if (missing) return missing;
    return error instanceof Error && 'status' in error
      ? describeError(error)
      : 'Receiving records could not be verified. Refresh current records before proceeding.';
  }
  /** Other offices' incoming transfers, as a count only: no names, no link. Nothing when absent, zero or malformed. */
  restrictedText(page: Inbox) {
    const n = page.restricted_incoming?.transfers;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) return '';
    return n + (n === 1 ? ' transfer' : ' transfers') + ' from other offices (details restricted)';
  }
  memberNames(row: Inbox['items'][number]) {
    return row.transfer.member_ids.map((id) => row.display.members.find((m) => m.member_id === id)!.name).join(', ');
  }
}
