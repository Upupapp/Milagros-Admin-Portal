import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { BARANGAYS, barangaysText } from '../../core/barangays';
import { tabByKey } from '../../core/nav';
import { dateTime } from '../../core/dates';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { ConfirmDialog, FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { DELIVERY_LABELS, toneOf } from '../../core/status';
import { AnnounceNotice } from '../announce-notice';

export type Delivery = Partial<Record<'sent' | 'failed' | 'no_device' | 'muted' | 'paused', number>>;
export interface Broadcast {
  id: string;
  title: string;
  body: string;
  category: 'advisories' | 'events' | 'balita';
  level: 'info' | 'warning';
  audience_barangays: string[];
  audience: string;
  status: 'Scheduled' | 'Sent' | 'Cancelled';
  scheduled_at: string;
  sent_at: string | null;
  recipients: number;
  created_by: string;
  created_at: string;
  delivery: Delivery;
  /** v1.1.5: fan-out progress from per-chunk counters (on the list, the create reply and `GET /staff/broadcasts/:id`). */
  progress?: BroadcastProgress;
}
/** `total` residents picked; `sent` inbox notices written; `skipped` turned the channel off; `failed` in chunks that failed for good. */
export interface BroadcastProgress {
  status: 'queued' | 'sending' | 'done' | 'cancelled';
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  pending: number;
  chunks_total: number;
  chunks_done: number;
  chunks_failed: number;
  percent: number;
}

const CATEGORY_LABELS: Record<string, string> = { advisories: 'Advisories', events: 'Events', balita: 'Balita' };
/** The phone part of Reached: "3 sent to a phone, 3 have no phone". */
const REACHED_WORDS: Record<string, string> = {
  sent: 'sent to a phone',
  no_device: 'have no phone',
  muted: 'phone alert turned off',
  paused: 'held (template paused)',
  failed: 'failed',
};

/**
 * Who a broadcast reaches, per category, as the server decides it (backend `notifications/notifier.ts`; IG-42).
 * The audience is every resident app account in the barangays (not blocked).
 * - Balita and Events are opt-in channels: a resident who has not turned the channel on is skipped entirely, with no
 *   app inbox item and no phone alert. The server counts them as `progress.skipped`.
 * - Advisories (Information or Warning) go to everyone's app inbox. A resident who turned off General advisories
 *   still gets the inbox item, but their phone is not alerted (delivery `muted`).
 * The UI only reports this; who receives what is server policy (defaults: Q-39).
 */
const OPT_IN_CATEGORIES: readonly string[] = ['balita', 'events'];
/** Each category's setting as the resident app names it (mobile `notificationChannelLabels`). */
const CHANNEL_SETTING: Record<string, string> = { advisories: 'General advisories', balita: 'Balita', events: 'Events' };

/** The confirm dialog's sentence for a category; `where` is "the whole LGU" or "Barangay …", `when` is " now" or " on …". */
export function confirmText(category: string, title: string, where: string, when: string): string {
  const setting = CHANNEL_SETTING[category] ?? category;
  if (OPT_IN_CATEGORIES.includes(category)) {
    return `"${title}" goes${when} only to residents in ${where} who turned on ${setting} notices in the app. Everyone else is skipped: it does not appear in their app inbox and their phone is not alerted. The list shows how many were skipped.`;
  }
  return `"${title}" goes${when} to the app inbox of every resident with an app account in ${where}. Residents who turned off ${setting} in the app still get it in their inbox, but their phone is not alerted.`;
}

/**
 * The Reached line once a broadcast is out: residents whose inbox got it, then the ones skipped and failed, from the
 * server's `progress` ("1 resident reached · 10 skipped (Balita notices off)"). Older replies without progress fall back
 * to `recipients`.
 */
export function reachedText(b: Broadcast): string {
  const p = b.progress;
  const sent = p ? p.sent : b.recipients;
  const parts = [sent + (sent === 1 ? ' resident reached' : ' residents reached')];
  if (p?.skipped)
    parts.push(
      `${p.skipped} skipped (${OPT_IN_CATEGORIES.includes(b.category) ? (CHANNEL_SETTING[b.category] ?? b.category) + ' notices off' : 'opted out'})`,
    );
  if (p?.failed) parts.push(`${p.failed} failed`);
  return parts.join(' · ');
}
/** What happened on residents' phones, from the delivery log counts: "3 sent to a phone, 3 have no phone". */
export function phoneText(d: Delivery): string {
  return Object.entries(d)
    .filter(([, n]) => n)
    .map(([k, n]) => n + ' ' + (REACHED_WORDS[k] ?? k))
    .join(', ');
}

/**
 * What the list shows for a broadcast. v1.1.5 replies carry `progress.status` (queued, sending, done, cancelled),
 * which wins; a queued one whose time has passed is going out, so it shows as Sending. Older replies without
 * progress fall back to the time: a Scheduled one past its time is Sending.
 */
export function phaseOf(b: Broadcast, now = Date.now()): 'Scheduled' | 'Sending' | 'Sent' | 'Cancelled' {
  const p = b.progress?.status;
  if (p === 'done') return 'Sent';
  if (p === 'cancelled') return 'Cancelled';
  if (p === 'sending') return 'Sending';
  return b.status === 'Scheduled' && Date.parse(b.scheduled_at) <= now ? 'Sending' : b.status;
}
/** Still going out (or due within a minute): re-read with `GET /staff/broadcasts/:id` while the page polls. */
export function isActive(b: Broadcast, now = Date.now()): boolean {
  const due = Date.parse(b.scheduled_at) <= now + 60_000;
  if (b.progress) return (b.progress.status === 'queued' || b.progress.status === 'sending') && due;
  return b.status === 'Scheduled' && due;
}
/** "45% · 90 of 200 done · 30 skipped · 2 failed" while sending; done counts every resident handled, as the percent does. */
export function progressText(p: BroadcastProgress | undefined): string {
  if (!p || p.status === 'done' || p.status === 'cancelled') return '';
  if (!p.total) return p.status === 'queued' ? 'Waiting to start' : 'Starting';
  return (
    `${p.percent}% · ${p.total - p.pending} of ${p.total} done` +
    (p.skipped ? ` · ${p.skipped} skipped` : '') +
    (p.failed ? ` · ${p.failed} failed` : '')
  );
}

/** Polling while something is sending: 2 s, doubling to 30 s; back to 2 s whenever a count moves. */
export const POLL_MIN = 2000;
export const POLL_MAX = 30000;
export const nextDelay = (prev: number, moved: boolean) => (moved ? POLL_MIN : Math.min(POLL_MAX, prev * 2));

/** Manila wall time from a `datetime-local` value ("2026-10-05T08:00") as an ISO instant. */
export const manilaToIso = (local: string) => new Date(local + ':00+08:00').toISOString();

/**
 * Notifications › Broadcasts (API mode): compose (`POST /staff/broadcasts`, now or at a time), the list with
 * delivery counts, and Cancel for ones not yet sent (`POST /:id/cancel`, red confirm). While one is queued or sending
 * (v1.1.5 `progress`), only those are read again, each with `GET /staff/broadcasts/:id`, with backoff; polling pauses
 * while the browser tab is hidden and stops when nothing is going out.
 */
@Component({
  selector: 'app-live-broadcasts',
  imports: [PageFrame, ListState, ConfirmDialog, RouterLink, AnnounceNotice],
  template: `
    <app-page-frame [tab]="tab" active="broadcasts" title="Broadcasts" desc="Notices sent to residents' phones and app inbox." [live]="true" />
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <!-- UI audit (Kim, 21 Dec 2026): the list takes the full width; "New broadcast" opens the form above it. -->
    @if (composing() && canSend()) {
      <section class="card compose" aria-labelledby="new-h">
        <div class="head"><h2 id="new-h">New broadcast</h2><button type="button" class="btn small" (click)="composing.set(false)">Close</button></div>
        <div class="cgrid">
          <div class="side stack">
            <label class="field">Title<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" maxlength="120" [value]="title()" (input)="title.set($any($event.target).value)" /></label>
            <label class="field">Message<span class="req-mark" aria-hidden="true">*</span><textarea rows="4" aria-required="true" maxlength="1000" [value]="body()" (input)="body.set($any($event.target).value)"></textarea></label>
            <label class="field">Shown under<select [value]="cat()" (change)="cat.set($any($event.target).value)">@for (c of cats; track c[0]) { <option [value]="c[0]" [selected]="c[0] === cat()">{{ c[1] }}</option> }</select></label>
            <p class="muted" role="note">{{ optIn() ? 'Only residents who turned on ' + setting() + ' notices in the app get this. Everyone else is skipped.' : 'Every resident with an app account gets this in their app inbox.' }}</p>
            <label class="field">Kind<select [value]="level()" (change)="level.set($any($event.target).value)"><option value="info" [selected]="level() === 'info'">Information</option><option value="warning" [selected]="level() === 'warning'">Warning</option></select></label>
          </div>
          <div class="side stack">
            <fieldset class="edit"><legend>Who gets it</legend>
              <label class="opt"><input type="radio" name="aud" [checked]="whole()" (change)="whole.set(true)" /> The whole LGU</label>
              <label class="opt"><input type="radio" name="aud" [checked]="!whole()" (change)="whole.set(false)" /> Only these barangays</label>
              @if (!whole()) { <div class="brgys">@for (b of barangays; track b) { <label class="opt"><input type="checkbox" [checked]="chosen().includes(b)" (change)="flip(b)" /> {{ b }}</label> }</div> }
            </fieldset>
            <fieldset class="edit"><legend>When</legend>
              <label class="opt"><input type="radio" name="when" [checked]="now()" (change)="now.set(true)" /> Send now</label>
              <label class="opt"><input type="radio" name="when" [checked]="!now()" (change)="now.set(false)" /> At a set time (Manila)</label>
              @if (!now()) { <label class="field">Date and time<span class="req-mark" aria-hidden="true">*</span><input type="datetime-local" aria-required="true" [value]="at()" (input)="at.set($any($event.target).value)" /></label> }
            </fieldset>
          </div>
        </div>
        <div class="send">
          @if (formProblem()) { <p class="muted" role="status">{{ formProblem() }}</p> }
          <button type="button" class="btn primary" [disabled]="busy() || !!formProblem()" (click)="confirming.set(true)">{{ now() ? 'Send broadcast' : 'Schedule broadcast' }}</button>
        </div>
      </section>
    }
    <div>
      <section class="card" aria-labelledby="bc-h">
        <div class="head"><h2 id="bc-h">Broadcasts</h2>@if (polling()) { <span class="muted" role="status">Sending… the list updates by itself.</span> }@if (canSend() && !composing()) { <button type="button" class="btn primary small new" (click)="composing.set(true)">+ New broadcast</button> }</div>
        <app-list-state [loading]="loading() && !items().length" [error]="error()" [count]="items().length" what="broadcasts" empty="No broadcasts yet." (retry)="load()" />
        @if (items().length) {
          <div class="tablewrap"><table><caption class="sr-only">Broadcasts</caption>
            <thead><tr><th>Notice</th><th>For</th><th>Status</th><th>When</th><th>Reached</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (b of items(); track b.id) {
                <tr>
                  <td><span class="t">{{ b.title }}</span><div class="muted small">{{ category(b) }} · {{ b.level === 'warning' ? 'Warning' : 'Information' }}</div></td>
                  <td>{{ audienceText(b) }}</td>
                  <td class="nowrap"><span [class]="'pill tone-' + tone(b)">{{ phase(b) }}</span></td>
                  <td class="nowrap">{{ whenText(b) }}</td>
                  <td>{{ reached(b) }}@if (phones(b); as ph) { <div class="muted small">Phones: {{ ph }}</div> }</td>
                  <td class="nowrap">
                    <a class="btn small" [routerLink]="['/notifications/delivery-log']" [queryParams]="{ broadcast: b.id }">Delivery log</a>
                    @if (b.status === 'Scheduled' && canSend()) { <button type="button" class="btn small danger" [disabled]="busy()" (click)="cancelling.set(b)">{{ phase(b) === 'Sending' ? 'Stop sending' : 'Cancel' }}</button> }
                  </td>
                </tr>
              }
            </tbody>
          </table></div>
          <p class="muted small">"Reached" counts residents whose app inbox got the notice. "Skipped" counts residents who have not turned on Balita or Events notices: those broadcasts do not reach them at all. "Phones" says what happened on residents' phones. While a broadcast is sending, it shows how far it has got.</p>
        }
      </section>
    </div>
    <!-- UI audit (Kim, 21 Dec 2026): the Super Admin's notice to all staff moved here from System settings › Barangays. -->
    <app-announce-notice class="staff" />
    @if (confirming()) {
      <app-confirm-dialog [title]="now() ? 'Send this broadcast now?' : 'Schedule this broadcast?'" [confirmLabel]="now() ? 'Send now' : 'Schedule'" [busy]="busy()" (confirm)="send()" (cancel)="confirming.set(false)">
        <p>{{ confirmSentence() }}</p>
      </app-confirm-dialog>
    }
    @if (cancelling(); as b) {
      <app-confirm-dialog [title]="(phase(b) === 'Sending' ? 'Stop sending ' : 'Cancel ') + b.title + '?'" [confirmLabel]="phase(b) === 'Sending' ? 'Stop sending' : 'Cancel broadcast'" [danger]="true" [busy]="busy()" (confirm)="cancel(b)" (cancel)="cancelling.set(null)">
        <p>{{ phase(b) === 'Sending' ? 'Residents already notified keep the notice; the rest do not get it.' : 'Nobody gets this notice. This cannot be undone.' }}</p>
      </app-confirm-dialog>
    }
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .side { gap: var(--s-2); } .side .field, .side .edit { width: 100%; }
    .compose { margin-bottom: var(--s-3); } .cgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); align-items: start; } @media (max-width: 900px) { .cgrid { grid-template-columns: 1fr; } }
    .send { display: flex; justify-content: flex-end; align-items: center; gap: var(--s-2); margin-top: var(--s-3); } .send p { margin: 0; }
    .head .new { margin-left: auto; }
    .staff { display: block; margin-top: var(--s-3); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); margin-bottom: var(--s-2); }
    .tablewrap { max-width: 100%; overflow-x: auto; }
    .t { font-weight: 500; } .small { font-size: var(--fs-xs); } .nowrap { white-space: nowrap; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .edit { display: flex; flex-direction: column; gap: var(--s-1); border: 0; padding: 0; margin: 0; } .edit legend { font-size: var(--fs-sm); font-weight: 500; margin-bottom: var(--s-1); }
    .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); } .opt input { width: 18px; height: 18px; accent-color: var(--brand); }
    .brgys { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-1) var(--s-3); max-height: 220px; overflow: auto; }
  `,
})
export class LiveBroadcasts {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('notifications')!;
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly cats = Object.entries(CATEGORY_LABELS);
  protected readonly items = signal<Broadcast[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly busy = signal(false);
  protected readonly polling = signal(false);
  protected readonly confirming = signal(false);
  /** The New broadcast form is open (UI audit, 21 Dec 2026: it opens from a button, not beside the list). */
  protected readonly composing = signal(false);
  protected readonly cancelling = signal<Broadcast | null>(null);
  protected readonly title = signal('');
  protected readonly body = signal('');
  protected readonly cat = signal('advisories');
  protected readonly level = signal<'info' | 'warning'>('info');
  protected readonly whole = signal(true);
  protected readonly chosen = signal<string[]>([]);
  protected readonly now = signal(true);
  protected readonly at = signal('');
  private timer: ReturnType<typeof setTimeout> | null = null;
  private delay = POLL_MIN;
  private readonly onVisible = () => {
    if (!document.hidden && this.polling() && !this.timer) this.schedule(POLL_MIN);
  };

  protected readonly canSend = computed(() => {
    const me = this.access.current();
    return !!me && (me.superAdmin || can(me, 'notifications', 'Broadcasts', 'Send'));
  });
  protected readonly optIn = computed(() => OPT_IN_CATEGORIES.includes(this.cat()));
  protected readonly setting = computed(() => CHANNEL_SETTING[this.cat()] ?? this.cat());
  protected readonly confirmSentence = computed(() =>
    confirmText(
      this.cat(),
      this.title().trim(),
      this.whole() ? 'the whole LGU' : barangaysText(this.chosen()),
      this.now() ? ' now' : ' on ' + this.atText(),
    ),
  );
  protected readonly formProblem = computed(() => {
    if (this.title().trim().length < 3) return 'Write a title of at least 3 characters.';
    if (this.body().trim().length < 3) return 'Write a message of at least 3 characters.';
    if (!this.whole() && !this.chosen().length) return 'Choose at least one barangay.';
    if (!this.now() && !(this.at() && Date.parse(manilaToIso(this.at())) > Date.now())) return 'Pick a date and time in the future.';
    return '';
  });

  constructor() {
    document.addEventListener('visibilitychange', this.onVisible);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', this.onVisible);
      this.stop();
    });
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      this.items.set((await this.api.get<{ items: Broadcast[] }>('/staff/broadcasts')).items);
    } catch (e) {
      if (!this.polling()) this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
    this.watch();
  }

  /** One poll: only the broadcasts still going out, each from its own GET (a failed read keeps the row). True when any count moved. */
  async refreshActive(): Promise<boolean> {
    const active = this.items().filter((b) => isActive(b));
    const sig = (b: Broadcast) => JSON.stringify([b.status, b.recipients, b.delivery, b.progress]);
    const fresh = await Promise.all(
      active.map((b) => this.api.get<Broadcast>('/staff/broadcasts/' + encodeURIComponent(b.id)).catch(() => b)),
    );
    let moved = false;
    this.items.update((all) =>
      all.map((b) => {
        const f = fresh.find((x) => x.id === b.id);
        if (f && sig(f) !== sig(b)) moved = true;
        return f ?? b;
      }),
    );
    this.watch();
    return moved;
  }

  /** Starts or stops polling: only while a broadcast is queued or sending (or due within a minute). */
  private watch() {
    const active = this.items().some((b) => isActive(b));
    this.polling.set(active);
    if (!active) this.stop();
    else if (!this.timer) this.schedule(this.delay);
  }
  private schedule(ms: number) {
    this.delay = ms;
    if (document.hidden) return; // picked up again on visibilitychange
    this.timer = setTimeout(async () => {
      this.timer = null;
      const moved = await this.refreshActive();
      if (this.polling() && !this.timer) this.schedule(nextDelay(this.delay, moved));
    }, ms);
  }
  private stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.delay = POLL_MIN;
  }

  protected phase = (b: Broadcast) => phaseOf(b);
  protected tone = (b: Broadcast) => toneOf(phaseOf(b));
  protected category = (b: Broadcast) => CATEGORY_LABELS[b.category] ?? b.category;
  protected audienceText = (b: Broadcast) => (b.audience_barangays.length ? 'Brgy. ' + b.audience_barangays.join(', ') : 'Whole LGU');
  protected whenText(b: Broadcast) {
    if (b.status === 'Sent') return 'Sent ' + dateTime(b.sent_at);
    if (b.status === 'Cancelled') return 'Was set for ' + dateTime(b.scheduled_at);
    return (phaseOf(b) === 'Sending' ? 'Started ' : 'Goes out ') + dateTime(b.scheduled_at);
  }
  protected reached(b: Broadcast) {
    if (b.status === 'Cancelled' && !b.recipients) return 'Nobody';
    if (phaseOf(b) === 'Scheduled') return 'Not sent yet';
    return progressText(b.progress) || reachedText(b);
  }
  protected phones(b: Broadcast) {
    return phaseOf(b) === 'Scheduled' ? '' : phoneText(b.delivery);
  }
  protected atText = () => (this.at() ? dateTime(manilaToIso(this.at())) : '');
  protected flip(b: string) {
    this.chosen.update((all) => (all.includes(b) ? all.filter((x) => x !== b) : [...all, b]));
  }

  protected async send() {
    this.busy.set(true);
    this.problem.set('');
    this.notice.set('');
    try {
      const body: Record<string, unknown> = {
        title: this.title().trim(),
        body: this.body().trim(),
        category: this.cat(),
        level: this.level(),
        audience_barangays: this.whole() ? [] : this.chosen(),
      };
      if (!this.now()) body['scheduled_at'] = manilaToIso(this.at());
      const made = await this.api.post<Broadcast>('/staff/broadcasts', body);
      this.confirming.set(false);
      this.notice.set(this.now() ? 'Sending. The list shows how many residents it has reached.' : 'Scheduled for ' + this.atText() + '.');
      this.toasts.success(this.now() ? 'Sending the broadcast "' + made.title + '".' : 'Broadcast scheduled for ' + this.atText() + '.');
      this.title.set('');
      this.body.set('');
      this.composing.set(false);
      this.delay = POLL_MIN;
      // The create reply carries progress: show it and start polling from it, without reading the whole list again.
      this.items.update((all) => [made, ...all.filter((x) => x.id !== made.id)]);
      this.watch();
    } catch (e) {
      this.confirming.set(false);
      this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancel(b: Broadcast) {
    this.busy.set(true);
    this.problem.set('');
    try {
      await this.api.post('/staff/broadcasts/' + encodeURIComponent(b.id) + '/cancel', {});
      this.notice.set(phaseOf(b) === 'Sending' ? 'Stopped. Residents already notified keep it.' : 'The broadcast is cancelled.');
      this.toasts.success(phaseOf(b) === 'Sending' ? 'Broadcast stopped.' : 'Broadcast cancelled.');
    } catch (e) {
      this.problem.set(
        e instanceof ApiError && e.code === 'NOT_SCHEDULED' ? 'It finished sending before it could be stopped.' : describeError(e),
      );
    } finally {
      this.cancelling.set(null);
      this.busy.set(false);
      await this.load();
    }
  }
}

export interface DeliveryRow {
  id: string;
  at: string;
  status: string;
  transport: string;
  provider: string;
  error: string | null;
  kind: string;
  title: string;
  barangay: string | null;
  broadcast_id: string | null;
}

/**
 * Notifications › Delivery log (API mode): `GET /staff/delivery-log?status&broadcast_id&limit` with the summary
 * counts as filter chips. The server pages by `limit` only (newest first, up to 500), so "Show more" asks for more.
 */
@Component({
  selector: 'app-live-delivery-log',
  imports: [PageFrame, ListState, RouterLink, Pager],
  template: `
    <app-page-frame [tab]="tab" active="delivery-log" title="Delivery log" desc="What happened to each phone notification." [live]="true" />
    @if (broadcastId()) { <div class="did-note info" role="status">Showing one broadcast. <a [routerLink]="['/notifications/delivery-log']">Show all notifications</a></div> }
    <!-- The result filter and, at the right end, the pager: one row (owner, 11 Dec 2026). -->
    <div class="toolbar dbar">
      <div class="chips segbar" role="group" aria-label="Filter by result">
        <button type="button" class="fchip" [class.on]="!status()" (click)="setStatus('')">All · {{ total() }}</button>
        @for (k of keys; track k) { <button type="button" class="fchip" [class.on]="status() === k" (click)="setStatus(k)">{{ label(k) }} · {{ summary()[k] ?? 0 }}</button> }
      </div>
      <app-pager [total]="rows().length" [(page)]="page" label="Pages of deliveries" />
    </div>
    <section class="card" aria-labelledby="dl-h">
      <h2 id="dl-h" class="sr-only">Deliveries</h2>
      <app-list-state [loading]="loading() && !rows().length" [error]="error()" [count]="rows().length" what="deliveries" empty="Nothing matches. Notifications show up here once they are sent." (retry)="load()" />
      @if (rows().length) {
        <div class="tablewrap"><table><caption class="sr-only">Deliveries</caption>
          <thead><tr><th>When</th><th>Notice</th><th>Barangay</th><th>Result</th><th>How</th></tr></thead>
          <tbody>
            @for (r of shown().rows; track r.id) {
              <tr>
                <td class="nowrap">{{ when(r.at) }}</td>
                <td>{{ r.title }}<div class="muted small">{{ r.broadcast_id ? 'Broadcast' : kindText(r.kind) }}</div></td>
                <td>{{ r.barangay || 'Not recorded' }}</td>
                <td><span [class]="'pill tone-' + tone(r.status)">{{ label(r.status) }}</span>@if (r.error) { <div class="muted small">{{ r.error }}</div> }</td>
                <td class="nowrap">{{ r.transport === 'push' ? 'Phone' : r.transport }}{{ r.provider === 'mock' ? ' (test sender)' : '' }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (shown().page === shown().pages - 1 && rows().length >= limit() && limit() < 500) { <button type="button" class="btn small" [disabled]="loading()" (click)="more()">{{ loading() ? 'Loading…' : 'Show more' }}</button> }
      }
    </section>
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .dbar { margin-bottom: var(--s-2); }
    .tablewrap { max-width: 100%; overflow-x: auto; }
    .small { font-size: var(--fs-xs); } .nowrap { white-space: nowrap; }
  `,
})
export class LiveDeliveryLog {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('notifications')!;
  protected readonly keys = ['sent', 'no_device', 'muted', 'paused', 'failed'];
  protected readonly broadcastId = signal<string | null>(null);
  protected readonly status = signal('');
  protected readonly limit = signal(100);
  protected readonly rows = signal<DeliveryRow[]>([]);
  /** QA-03 M6: ten rows a page (STYLE.md), so the log stays one scroll as it grows. */
  protected readonly page = signal(0);
  protected readonly shown = computed(() => pageOf(this.rows(), this.page()));
  protected readonly summary = signal<Record<string, number>>({});
  protected readonly total = computed(() => Object.values(this.summary()).reduce((a, n) => a + n, 0));
  protected readonly loading = signal(false);
  protected readonly error = signal('');

  constructor() {
    const route = inject(ActivatedRoute);
    route.queryParamMap.subscribe((q) => {
      this.broadcastId.set(q.get('broadcast'));
      this.page.set(0);
      void this.load();
    });
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.get<{ summary: Record<string, number>; items: DeliveryRow[] }>('/staff/delivery-log', {
        query: { status: this.status() || undefined, broadcast_id: this.broadcastId() ?? undefined, limit: this.limit() },
      });
      this.rows.set(r.items);
      // The summary follows the filters except the status, so chips keep their counts.
      if (!this.status()) this.summary.set(r.summary);
    } catch (e) {
      this.rows.set([]);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }
  protected setStatus(k: string) {
    this.status.set(k);
    this.page.set(0);
    this.limit.set(100);
    void this.load();
  }
  protected more() {
    this.limit.set(Math.min(500, this.limit() + 100));
    void this.load();
  }
  protected label = (k: string) => DELIVERY_LABELS[k] ?? k;
  protected tone = toneOf;
  protected when = dateTime;
  protected kindText = (k: string) => k.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());
}
