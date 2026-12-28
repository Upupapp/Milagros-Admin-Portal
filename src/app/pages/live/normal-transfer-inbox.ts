import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { RECEIVING_NEEDS } from '../../core/check-in-access';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NORMAL_TRANSFER_CONTRACT as C } from '../../core/normal-transfer-types';
import type { Context, Inbox } from '../../core/normal-transfer-types';
import { missingAccessText, transferReasonText, transferStateText } from '../../core/normal-transfer-presentation';
import { plural } from '../../core/overview';
import { isRefused } from '../../core/refused-read';
import { SuperAdminReceiving, type Receiving } from '../../core/super-admin-receiving';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { tabByKey } from '../../core/nav';

/** The transfers waiting at one center. `more`: the server has more than it listed. */
interface Waiting {
  n: number;
  more: boolean;
}
/** Those listed, and those of other offices, which the server only counts. */
function waitingAt(p: Inbox): Waiting {
  const hidden = p.restricted_incoming?.transfers;
  return { n: p.items.length + (hidden && Number.isSafeInteger(hidden) && hidden > 0 ? hidden : 0), more: !!p.next_cursor };
}
/** This many centers are asked at a time when looking for families on their way. */
const AT_ONCE = 5;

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
   * Live run H2.DRRM.2 (25 Dec 2026): the server answers "not found" when the receiving center set for someone is no longer
   * on record. Nothing the person opened was deleted: they have no receiving center, and the page says so.
   */
  readonly centreGone = signal(false);
  readonly noCentre = computed(() => this.centreGone() || this.context()?.receiving_centres.length === 0);
  /**
   * 26 Dec 2026: the Super Admin went from here to their own offices, which nobody can change, and back. They receive at every
   * center now (core/super-admin-receiving.ts); this says what became of it. `skipped` for everyone else, who asks them.
   */
  private readonly superAdmin = inject(SuperAdminReceiving);
  readonly receiving = signal<Receiving>('skipped');
  /** The centers to choose from, by name: the server lists them in no order a person can follow. */
  readonly choices = computed(() => [...(this.context()?.receiving_centres ?? [])].sort((a, b) => a.label.localeCompare(b.label)));
  /** The transfers waiting at each center looked at so far, by its id; null where they couldn't be read. */
  private readonly found = signal<ReadonlyMap<string, Waiting | null>>(new Map());
  readonly looking = signal(false);
  /** Every center was looked at, and no family is on its way to any of them. */
  readonly nobody = computed(() => {
    const all = [...this.found().values()];
    return !this.looking() && !this.centre() && all.length > 1 && all.length === this.choices().length && all.every((w) => w?.n === 0);
  });
  /** The centers that couldn't be looked at: a family may be on its way there. */
  readonly unread = computed(() => (this.looking() ? 0 : [...this.found().values()].filter((w) => w === null).length));
  readonly stateText = (state: Parameters<typeof transferStateText>[0]) => transferStateText(state, 'arriving');
  readonly reasonText = transferReasonText;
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
    this.receiving.set('skipped');
    this.found.set(new Map());
    this.looking.set(false);
    this.busy.set(false);
    if (!allowed || !this.enabled) return;
    this.busy.set(true);
    let look = false;
    try {
      const receiving = await this.superAdmin.ensure();
      if (epoch !== this.epoch) return;
      this.receiving.set(receiving);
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
      } else look = ids.length > 1;
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (!this.context() && error instanceof ApiError && error.status === 404) this.centreGone.set(true);
      else this.error.set(this.message(error));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    if (look && epoch === this.epoch) await this.lookAround();
  }
  /**
   * 26 Dec 2026: with several centers and none chosen, finds the ones with families on their way, says how many beside each
   * name, and opens the first. They had to be opened one by one, and the Super Admin has them all. Another center can be chosen
   * meanwhile.
   */
  private async lookAround(ids = this.choices().map((c) => c.id)) {
    const { signal: stop } = this.controller;
    this.looking.set(true);
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      const part = await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => this.lookAt(id, stop)));
      if (stop.aborted) return;
      const refused = part.find((p) => isRefused(p.error));
      if (refused) {
        // The person's own access is missing something: every other center would answer the same.
        this.looking.set(false);
        this.found.set(new Map());
        this.error.set(this.message(refused.error));
        return;
      }
      this.found.update((all) => new Map([...all, ...part.map((p): [string, Waiting | null] => [p.id, p.waiting])]));
      const first = part.find((p) => p.waiting?.n);
      if (first && !this.centre() && !this.busy()) void this.selectCentre(first.id);
    }
    this.looking.set(false);
  }
  /** Only the centers that couldn't be read. A center that is open stays open. */
  lookAgain() {
    return this.lookAround([...this.found()].filter(([, w]) => w === null).map(([id]) => id));
  }
  private async lookAt(id: string, stop: AbortSignal): Promise<{ id: string; waiting: Waiting | null; error?: unknown }> {
    try {
      const p = await this.api.inbox({ contract: C, centre_id: id, limit: 20 }, stop);
      return { id, waiting: p.centre_id === id && Array.isArray(p.items) ? waitingAt(p) : null };
    } catch (error) {
      return { id, waiting: null, error };
    }
  }
  /** " · 2 transfers" beside a center's name in the list, once it was looked at. */
  waitingText(id: string): string {
    const w = this.found().get(id);
    if (w === null) return ' · couldn’t be read';
    if (!w?.n) return '';
    return ' · ' + (w.more ? w.n + '+ transfers' : plural(w.n, 'transfer', 'transfers'));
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
    if (!state && !cursor) this.found.update((all) => new Map(all).set(centre, waitingAt(page)));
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
