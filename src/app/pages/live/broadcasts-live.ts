import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { BARANGAYS, barangaysText } from '../../core/barangays';
import { tabByKey } from '../../core/nav';
import { dateTime } from '../../core/dates';
import { PageFrame } from '../page-frame';
import { Pager } from '../pager';
import { Icon } from '../../core/ui';
import { searchAsYouType } from '../../core/search-as-you-type';
import { ConfirmDialog, FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { DELIVERY_LABELS, toneOf } from '../../core/status';
import { AnnounceNotice } from '../announce-notice';
import { BroadcastPhone } from './broadcast-phone';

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
  host: { '(document:keydown.escape)': 'closeCompose()' },
  imports: [PageFrame, ListState, ConfirmDialog, RouterLink, AnnounceNotice, Icon, BroadcastPhone],
  template: `
    <app-page-frame [tab]="tab" active="broadcasts" title="Broadcasts" desc="Notices sent to residents' phones and app inbox." [live]="true" />
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <!-- UI audit (Kim, 21 Dec 2026): the list takes the full width; "New broadcast" opens the form above it. -->
    <!-- Owner (26 Dec 2026): a form in three narrow parts beside the phone, so no field runs the width of the page. -->
    <!-- Owner (26 Dec 2026): New broadcast opens in a pop-up over the list. -->
    @if (composing() && canSend()) {
      <div class="pop">
      <div class="scrim" (click)="closeCompose()"></div>
      <section class="compose" role="dialog" aria-modal="true" aria-labelledby="new-h">
        <div class="head"><h2 id="new-h">New broadcast</h2><button type="button" class="btn small" (click)="closeCompose()">Close</button></div>
        <div class="cgrid">
          <div class="col">
            <h3 class="ph"><span class="pn">1</span>What to say</h3>
            <label class="field">
              <span class="lrow">Title<span class="req-mark" aria-hidden="true">*</span><span class="count">{{ title().length }}/120</span></span>
              <textarea class="grow" rows="1" aria-required="true" maxlength="120" placeholder="Such as: Water interruption on Friday" [value]="title()" (keydown.enter)="$event.preventDefault()" (input)="title.set($any($event.target).value); fit($event.target)"></textarea>
            </label>
            <label class="field">
              <span class="lrow">Message<span class="req-mark" aria-hidden="true">*</span><span class="count">{{ body().length }}/1000</span></span>
              <textarea class="grow" rows="4" aria-required="true" maxlength="1000" placeholder="What residents need to know, and what to do." [value]="body()" (input)="body.set($any($event.target).value); fit($event.target)"></textarea>
            </label>
            <p class="muted small">The phone alert shows the title and message as written here. An active template for this kind of notice can change the wording.</p>
            <h3 class="ph sep"><span class="pn">2</span>Where it shows in the app</h3>
            <div class="tiles" role="group" aria-label="Shown under">
              @for (c of tiles; track c.key) {
                <button type="button" class="tile" [class.on]="cat() === c.key" [attr.aria-pressed]="cat() === c.key" (click)="cat.set(c.key)">
                  <span class="ti"><app-icon [name]="c.icon" [size]="16" /></span>
                  <span class="tt"><b>{{ c.label }}</b><small>{{ c.reach }}</small></span>
                </button>
              }
            </div>
            <div class="kind">
              <span class="kl" id="kind-l">Kind</span>
              <div class="segbar fill" role="group" aria-labelledby="kind-l">
                <button type="button" [class.on]="level() === 'info'" [attr.aria-pressed]="level() === 'info'" (click)="level.set('info')">Information</button>
                <button type="button" class="warn" [class.on]="level() === 'warning'" [attr.aria-pressed]="level() === 'warning'" (click)="level.set('warning')">Warning</button>
              </div>
            </div>
          </div>
          <div class="col">
            <h3 class="ph"><span class="pn">3</span>Who and when</h3>
            <span class="kl" id="who-l">Who gets it</span>
            <div class="segbar fill" role="group" aria-labelledby="who-l">
              <button type="button" [class.on]="whole()" [attr.aria-pressed]="whole()" (click)="whole.set(true)">Whole municipality</button>
              <button type="button" [class.on]="!whole()" [attr.aria-pressed]="!whole()" (click)="whole.set(false)">Specific barangays</button>
            </div>
            @if (!whole()) {
              <fieldset class="blist">
                <legend class="sr-only">Barangays</legend>
                @for (b of barangays; track b) {
                  <label><input type="checkbox" [checked]="chosen().includes(b)" (change)="flip(b)" /> {{ b }}</label>
                }
              </fieldset>
              <span class="muted small">{{ chosen().length ? chosen().length + ' of ' + barangays.length + ' barangays chosen' : 'Tick the barangays that should get it.' }}</span>
            }
            <span class="kl" id="when-l">When</span>
            <div class="segbar fill" role="group" aria-labelledby="when-l">
              <button type="button" [class.on]="now()" [attr.aria-pressed]="now()" (click)="now.set(true)">Send now</button>
              <button type="button" [class.on]="!now()" [attr.aria-pressed]="!now()" (click)="now.set(false)">Set a time</button>
            </div>
            @if (!now()) { <label class="field">Date and time (Manila)<span class="req-mark" aria-hidden="true">*</span><input type="datetime-local" aria-required="true" [value]="at()" (input)="at.set($any($event.target).value)" /></label> }
            <div class="send">
              <p class="sum"><app-icon name="send" [size]="16" /><span>{{ summary() }}</span></p>
              <p class="small" role="note">{{ optIn() ? 'Only residents who turned on ' + setting() + ' notices in the app get this. Everyone else is skipped: nothing in their inbox, no phone alert.' : 'Every resident with an app account gets this in their app inbox. Residents who turned off ' + setting() + ' get no phone alert.' }}</p>
              @if (formProblem()) { <p class="muted small" role="status">{{ formProblem() }}</p> }
              <button type="button" class="btn primary" [disabled]="busy() || !!formProblem()" (click)="confirming.set(true)">{{ now() ? 'Send broadcast' : 'Schedule broadcast' }}</button>
            </div>
          </div>
          <app-broadcast-phone class="pv" [title]="title()" [body]="body()" [category]="cat()" [at]="now() || !at() ? '' : isoAt()" [optIn]="optIn()" [setting]="setting()" />
        </div>
      </section>
      </div>
    }
    <!-- E2E 25 Dec 2026 (dash-22): a broadcast's title opens its message; a pop-up, as the form is (owner, 26 Dec 2026). -->
    @if (opened(); as b) {
      <div class="pop">
      <div class="scrim" (click)="opened.set(null)"></div>
      <section class="compose read" role="dialog" aria-modal="true" aria-labelledby="bo-h">
        <div class="head"><h2 id="bo-h" #openedEl tabindex="-1">{{ b.title }}</h2><button type="button" class="btn small" (click)="opened.set(null)">Close</button></div>
        <p class="msg">{{ b.body }}</p>
        <dl class="kv">
          <div><dt>Who gets it</dt><dd>{{ audienceText(b) }}</dd></div>
          <div><dt>Shown under</dt><dd>{{ category(b) }}</dd></div>
          <div><dt>Kind</dt><dd>{{ b.level === 'warning' ? 'Warning' : 'Information' }}</dd></div>
          <div><dt>When</dt><dd>{{ whenText(b) }}</dd></div>
          @if (b.created_by) { <div><dt>By</dt><dd>{{ b.created_by }}</dd></div> }
        </dl>
        @if (canSend()) { <div class="send"><button type="button" class="btn primary" (click)="copyToNew(b)">Copy to new</button></div> }
      </section>
      </div>
    }
    <div>
      <section class="card" aria-labelledby="bc-h">
        <div class="head"><h2 id="bc-h">Sent and scheduled</h2>@if (polling()) { <span class="muted" role="status">Sending… the list updates by itself.</span> }<span class="acts"><app-announce-notice />@if (canSend()) { <button type="button" class="btn primary small" (click)="startNew()">+ New broadcast</button> }</span></div>
        <app-list-state [loading]="loading() && !items().length" [error]="error()" [count]="items().length" what="broadcasts" empty="No broadcasts yet." (retry)="load()" />
        @if (items().length) {
          <div class="scroll-x"><table class="rows"><caption class="sr-only">Broadcasts</caption>
            <thead class="sr-only"><tr><th>Notice</th><th>For</th><th>Status</th><th>When</th><th>Reached</th><th>Actions</th></tr></thead>
            <tbody>
              @for (b of items(); track b.id) {
                <tr>
                  <td><span class="nt"><span class="ni"><app-icon [name]="iconOf(b)" [size]="16" /></span><span><button type="button" class="link t" [attr.aria-pressed]="opened()?.id === b.id" (click)="openOne(b)">{{ b.title }}</button><span class="muted small blk">{{ category(b) }} · {{ b.level === 'warning' ? 'Warning' : 'Information' }}</span></span></span></td>
                  <td>{{ audienceText(b) }}</td>
                  <td class="nowrap"><span [class]="'pill tone-' + tone(b)">{{ phase(b) }}</span></td>
                  <td class="small">{{ whenText(b) }}</td>
                  <td class="reach">
                    <span class="small">{{ reached(b) }}</span>
                    @if (barOf(b); as w) { <span class="bar" aria-hidden="true"><span [style.width.%]="w" [class.going]="phase(b) === 'Sending'"></span></span> }
                    @if (phones(b); as ph) { <span class="muted small blk">Phones: {{ ph }}</span> }
                  </td>
                  <td><div class="wrap acts">
                    <a class="btn small" [routerLink]="['/notifications/delivery-log']" [queryParams]="{ broadcast: b.id }">Delivery log</a>
                    @if (b.status === 'Scheduled' && canSend()) { <button type="button" class="btn small danger" [disabled]="busy()" (click)="cancelling.set(b)">{{ phase(b) === 'Sending' ? 'Stop sending' : 'Cancel' }}</button> }
                  </div></td>
                </tr>
              }
            </tbody>
          </table></div>
          <p class="muted small">"Reached" counts residents whose app inbox got the notice. "Skipped" counts residents who have not turned on Balita or Events notices: those broadcasts do not reach them at all. "Phones" says what happened on residents' phones. While a broadcast is sending, it shows how far it has got.</p>
        }
      </section>
    </div>
    @if (confirming()) {
      <app-confirm-dialog [title]="now() ? 'Send this broadcast now?' : 'Schedule this broadcast?'" [confirmLabel]="now() ? 'Send now' : 'Schedule'" [busy]="busy()" (confirm)="send()" (cancel)="confirming.set(false)">
        <p>{{ confirmSentence() }}</p>
      </app-confirm-dialog>
    }
    @if (cancelling(); as b) {
      <app-confirm-dialog [title]="(phase(b) === 'Sending' ? 'Stop sending ' : 'Cancel ') + b.title + '?'" [confirmLabel]="phase(b) === 'Sending' ? 'Stop sending' : 'Cancel broadcast'" [cancelLabel]="phase(b) === 'Sending' ? 'Cancel' : 'Keep it'" [danger]="true" [busy]="busy()" (confirm)="cancel(b)" (cancel)="cancelling.set(null)">
        <p>{{ phase(b) === 'Sending' ? 'Residents already notified keep the notice; the rest do not get it.' : 'Nobody gets this notice. This cannot be undone.' }}</p>
      </app-confirm-dialog>
    }
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .pop { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; padding: var(--s-4); }
    .scrim { position: absolute; inset: 0; background: rgb(15 23 42 / 0.45); }
    .compose { position: relative; width: min(78rem, 100%); max-height: calc(100vh - 2 * var(--s-4)); overflow: auto; box-sizing: border-box; padding: var(--s-5); border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); }
    .cgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) var(--phone-w); gap: var(--s-5); align-items: stretch; }
    @media (max-width: 1280px) { .cgrid { grid-template-columns: minmax(0, 1fr) var(--phone-w); } .col { grid-column: 1; } .pv { grid-column: 2; grid-row: 1 / span 2; align-self: start; } }
    @media (max-width: 860px) { .cgrid { grid-template-columns: 1fr; } .pv { grid-column: 1; grid-row: auto; } }
    .col { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .ph { display: flex; align-items: center; gap: var(--s-2); margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .ph.sep { margin-top: var(--s-1); padding-top: var(--s-3); border-top: 1px dashed var(--line); }
    .pn { display: grid; place-items: center; width: var(--s-6); height: var(--s-6); border-radius: 50%; background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-xs); font-weight: 600; }
    .lrow { display: flex; align-items: baseline; gap: var(--s-0); } .count { margin-left: auto; font-size: var(--fs-xs); color: var(--muted); }
    /* Owner (27 Dec 2026): Title and Message grow downward with their text instead of keeping a fixed size. */
    .field textarea.grow { field-sizing: content; resize: none; overflow: hidden; line-height: 1.5; }
    .field textarea.grow[rows='4'] { min-height: 6rem; }
    .blist { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-1) var(--s-3); margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .blist label { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); font-size: var(--fs-sm); color: var(--ink); cursor: pointer; }
    .blist input { flex: none; width: var(--s-4); height: var(--s-4); margin: 0; accent-color: var(--brand); }
    @media (max-width: 1100px) { .blist { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .tiles { display: flex; flex-direction: column; gap: var(--s-1); }
    .tile { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--text); text-align: left; cursor: pointer; font: inherit; }
    .tile:hover { border-color: var(--brand-300); }
    .tile.on { border-color: var(--brand); background: var(--brand-50); box-shadow: var(--focus-ring); }
    .ti { flex: none; display: grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); background: var(--brand-50); color: var(--brand-700); }
    .tile.on .ti { background: var(--brand); color: var(--white); }
    .tt { display: flex; flex-direction: column; } .tt b { font-weight: 500; color: var(--ink); } .tt small { font-size: var(--fs-xs); color: var(--muted); }
    .kind { display: flex; align-items: center; gap: var(--s-3); } .kl { font-size: var(--fs-sm); font-weight: 500; }
    .segbar.fill { display: flex; flex-wrap: nowrap; } .segbar.fill > button { flex: 1 1 0; justify-content: center; }
    .segbar > button.warn.on { background: var(--gold); border-color: var(--gold); color: var(--ink); }
    .send { margin-top: var(--s-2); display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); background: var(--brand-50); }
    .send p { margin: 0; } .send .btn { justify-content: center; }
    .sum { display: flex; align-items: flex-start; gap: var(--s-2); color: var(--brand-700); font-weight: 500; } .sum app-icon { flex: none; margin-top: var(--s-0); }
    .head .acts { margin-left: auto; display: flex; align-items: center; gap: var(--s-2); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); margin-bottom: var(--s-2); }
    .t { font-weight: 500; color: var(--ink); } .small { font-size: var(--fs-xs); } .nowrap { white-space: nowrap; } .blk { display: block; }
    button.link.t { padding: 0; border: 0; background: none; font: inherit; font-weight: 500; color: var(--ink); text-align: left; cursor: pointer; } button.link.t:hover { color: var(--brand-700); text-decoration: underline; }
    .acts { gap: var(--s-1); } .acts .btn { white-space: nowrap; } .read h2 { overflow-wrap: anywhere; } .msg { margin: 0 0 var(--s-3); white-space: pre-line; overflow-wrap: anywhere; }
    .compose.read { width: min(40rem, 100%); }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    table.rows { border-collapse: separate; border-spacing: 0 var(--s-2); }
    table.rows td { border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); vertical-align: middle; background: var(--white); }
    table.rows td:first-child { border-left: 1px solid var(--line); border-radius: var(--r-md) 0 0 var(--r-md); }
    table.rows td:last-child { border-right: 1px solid var(--line); border-radius: 0 var(--r-md) var(--r-md) 0; }
    .nt { display: flex; align-items: center; gap: var(--s-3); }
    .ni { flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); border-radius: var(--r-tile); background: var(--brand-50); color: var(--brand-700); }
    .reach { min-width: 12rem; }
    .bar { display: block; height: var(--s-1); margin: var(--s-1) 0; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .bar > span { display: block; height: 100%; background: var(--brand); } .bar > span.going { background: var(--gold); }
  `,
})
export class LiveBroadcasts {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('notifications')!;
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  /** "Shown under" as tiles, each with who it reaches (server policy, see OPT_IN_CATEGORIES); icons as the app's inbox draws them. */
  protected readonly tiles = [
    { key: 'advisories', label: 'Advisories', icon: 'alert', reach: 'Every app inbox' },
    { key: 'events', label: 'Events', icon: 'calendar', reach: 'Only if Events notices are on' },
    { key: 'balita', label: 'Balita', icon: 'megaphone', reach: 'Only if Balita notices are on' },
  ];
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
  /** The broadcast whose message is open above the list. */
  protected readonly opened = signal<Broadcast | null>(null);
  private readonly openedEl = viewChild<ElementRef<HTMLElement>>('openedEl');
  /** The one the "Sending" note is about: the note says Sent once it has gone out (dash-26). */
  private noted = '';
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
  /** One line above Send: who gets it, where and when. */
  protected readonly summary = computed(() => {
    const who = this.optIn() ? 'Residents with ' + this.setting() + ' notices on' : 'Every resident with the app';
    const n = this.chosen().length;
    const where = this.whole() ? 'the whole LGU' : n ? n + (n === 1 ? ' barangay' : ' barangays') : 'the barangays you choose';
    return who + ' in ' + where + ', ' + (this.now() ? 'now' : this.atText() || 'at the time you set') + '.';
  });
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
    const mine = this.noted ? this.items().find((b) => b.id === this.noted) : undefined;
    if (mine && phaseOf(mine) === 'Sent') {
      this.noted = '';
      this.notice.set('Sent: "' + mine.title + '". The list shows how many residents it has reached.');
    }
    // The opened one follows the list too (it was sent, or cancelled, meanwhile).
    this.opened.update((o) => (o && this.items().find((b) => b.id === o.id)) ?? o);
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
  /** Close, Escape or the dimmed page: closes and keeps what was typed, unless a confirm is open or it is sending. */
  protected closeCompose() {
    if (this.cancelling()) return;
    if (this.opened()) this.opened.set(null);
    else if (!this.busy() && !this.confirming()) this.composing.set(false);
  }
  protected atText = () => (this.at() ? dateTime(manilaToIso(this.at())) : '');
  protected isoAt = () => manilaToIso(this.at());
  protected iconOf = (b: Broadcast) => this.tiles.find((t) => t.key === b.category)?.icon ?? 'bell';
  /** The row's bar: how far a sending one has got (server percent), full once sent; none before it starts or when cancelled. */
  protected barOf(b: Broadcast): number {
    const ph = phaseOf(b);
    if (ph === 'Sent') return 100;
    if (ph === 'Sending') return Math.max(2, b.progress?.percent ?? 0);
    return 0;
  }
  /** Grows a text box to fit its text, for browsers without CSS field-sizing. */
  protected fit(el: EventTarget | null) {
    if (!(el instanceof HTMLTextAreaElement) || globalThis.CSS?.supports?.('field-sizing', 'content')) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 2 + 'px';
  }
  protected flip(b: string) {
    this.chosen.update((all) => (all.includes(b) ? all.filter((x) => x !== b) : [...all, b]));
  }

  /** An empty form: nothing of the last broadcast stays, least of all a barangay ticked further down the list (dash-09). */
  private blankForm() {
    this.title.set('');
    this.body.set('');
    this.cat.set('advisories');
    this.level.set('info');
    this.whole.set(true);
    this.chosen.set([]);
    this.now.set(true);
    this.at.set('');
  }
  protected startNew() {
    this.opened.set(null);
    this.composing.set(true);
  }
  protected openOne(b: Broadcast) {
    this.composing.set(false);
    this.opened.set(b);
    // The panel is above the list: bring it into view and move there, so it is seen on a small screen too (dash-24).
    setTimeout(() => {
      const el = this.openedEl()?.nativeElement;
      el?.focus({ preventScroll: true });
      el?.closest('section')?.scrollIntoView?.({ block: 'nearest' });
    });
  }
  /** A new broadcast with the same words and audience, to be sent now unless a time is set. */
  protected copyToNew(b: Broadcast) {
    this.blankForm();
    this.title.set(b.title);
    this.body.set(b.body);
    this.cat.set(b.category);
    this.level.set(b.level);
    this.whole.set(!b.audience_barangays.length);
    this.chosen.set([...b.audience_barangays]);
    this.startNew();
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
      this.noted = this.now() ? made.id : '';
      this.blankForm();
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
  /** Who it was for and the request it was about: only for staff who may open residents, from newer servers. */
  person?: string | null;
  reference?: string | null;
}
/** Rows read from the server at a time; the pager shows ten and the next read comes when they run out. */
const LOG_READ = 100;
const LOG_PAGE = 10;

/**
 * Notifications › Delivery log (API mode): `GET /staff/delivery-log?status&broadcast_id&limit&cursor` with the summary
 * counts as filter chips. The pager counts every matching row (the server's summary); the rows are read 100 at a time, newest
 * first, with the server's cursor as the pages are turned (dash-X03).
 */
@Component({
  selector: 'app-live-delivery-log',
  imports: [PageFrame, ListState, RouterLink, Pager, Icon],
  template: `
    <app-page-frame [tab]="tab" active="delivery-log" title="Delivery log" desc="What happened to each phone notification." [live]="true" />
    @if (broadcastId()) { <div class="did-note info" role="status">Showing one broadcast. <a [routerLink]="['/notifications/delivery-log']">Show all notifications</a></div> }
    <!-- The result filter and, at the right end, the pager: one row (owner, 11 Dec 2026). -->
    <div class="toolbar dbar">
      <div class="chips segbar" role="group" aria-label="Filter by result">
        <button type="button" class="fchip" [class.on]="!status()" (click)="setStatus('')">All · {{ total() }}</button>
        @for (k of keys; track k) { <button type="button" class="fchip" [class.on]="status() === k" (click)="setStatus(k)">{{ label(k) }} · {{ summary()[k] ?? 0 }}</button> }
      </div>
      @if (canFind()) {
        <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search by resident or request number</span><input type="search" maxlength="100" placeholder="Name or request number" [value]="q()" (input)="search.typed($any($event.target).value)" (change)="search.now($any($event.target).value)" /></label>
      }
      <app-pager [total]="matching()" [(page)]="page" label="Pages of deliveries" />
    </div>
    <section class="card" aria-labelledby="dl-h">
      <h2 id="dl-h" class="sr-only">Deliveries</h2>
      <app-list-state [loading]="loading() && !rows().length" [error]="error()" [count]="rows().length" what="deliveries" empty="Nothing matches. Notifications show up here once they are sent." (retry)="load()" />
      @if (rows().length) {
        <div class="tablewrap"><table><caption class="sr-only">Deliveries</caption>
          <thead><tr><th>When</th><th>Notice</th>@if (named()) { <th>Resident</th> }<th>Barangay</th><th>Result</th><th>How</th></tr></thead>
          <tbody>
            @for (r of shown(); track r.id) {
              <tr>
                <td class="nowrap">{{ when(r.at) }}</td>
                <td>{{ r.title }}<div class="muted small">{{ r.broadcast_id ? 'Broadcast' : kindText(r.kind) }}</div></td>
                @if (named()) { <td>{{ r.person || 'Not recorded' }}@if (r.reference) { <div class="muted small">{{ r.reference }}</div> }</td> }
                <td>{{ r.barangay || 'Not recorded' }}</td>
                <td><span [class]="'pill tone-' + tone(r.status)">{{ label(r.status) }}</span>@if (r.error) { <div class="muted small">{{ r.error }}</div> }</td>
                <td class="nowrap">{{ r.transport === 'push' ? 'Phone' : r.transport }}{{ r.provider === 'mock' ? ' (test sender)' : '' }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (loading() && shown().length < size) { <p class="muted" role="status">Loading…</p> }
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
  /** A resident's name or a whole request number: only for staff who may open the resident registry, as on the server. */
  protected readonly canFind = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  protected readonly q = signal('');
  protected readonly search = searchAsYouType((v) => {
    if (v.trim() === this.q()) return;
    this.q.set(v.trim());
    // The numbers are read without a result chosen, so they follow the new words.
    this.status.set('');
    this.page.set(0);
    void this.load();
  });
  protected readonly size = LOG_PAGE;
  private readonly next = signal<string | null>(null);
  private read = 0;
  protected readonly rows = signal<DeliveryRow[]>([]);
  /** QA-03 M6: ten rows a page (STYLE.md), so the log stays one scroll as it grows. */
  protected readonly page = signal(0);
  protected readonly shown = computed(() => this.rows().slice(this.page() * LOG_PAGE, (this.page() + 1) * LOG_PAGE));
  protected readonly summary = signal<Record<string, number>>({});
  protected readonly total = computed(() => Object.values(this.summary()).reduce((a, n) => a + n, 0));
  /** Every row that matches, read or not; once all are read, the rows themselves. */
  protected readonly matching = computed(() => {
    const read = this.rows().length;
    return this.next() ? Math.max(read, this.status() ? (this.summary()[this.status()] ?? 0) : this.total()) : read;
  });
  /** The Resident column shows only when the server names anyone. */
  protected readonly named = computed(() => this.rows().some((r) => !!r.person || !!r.reference));
  protected readonly loading = signal(false);
  protected readonly error = signal('');

  constructor() {
    const route = inject(ActivatedRoute);
    route.queryParamMap.subscribe((q) => {
      // Another broadcast, or all of them: the result chosen for the last list is let go, so the numbers follow (dash-14).
      this.broadcastId.set(q.get('broadcast'));
      this.status.set('');
      this.page.set(0);
      void this.load();
    });
    // The page turned to is past what was read: read on.
    effect(() => {
      if ((this.page() + 1) * LOG_PAGE > this.rows().length && this.next()) untracked(() => void this.load(this.next()));
    });
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  /** The first rows, or the next ones after `cursor`. A reply to an older question never replaces a newer one. */
  async load(cursor: string | null = null) {
    if (cursor && this.loading()) return;
    const read = ++this.read;
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.get<{ next_cursor?: string | null; summary: Record<string, number>; items: DeliveryRow[] }>(
        '/staff/delivery-log',
        {
          query: {
            status: this.status() || undefined,
            broadcast_id: this.broadcastId() ?? undefined,
            q: (this.canFind() && this.q()) || undefined,
            limit: LOG_READ,
            cursor: cursor ?? undefined,
          },
        },
      );
      if (read !== this.read) return;
      this.rows.update((all) => (cursor ? [...all, ...r.items] : r.items));
      this.next.set(r.next_cursor ?? null);
      // The summary follows the filters except the status, so chips keep their counts.
      if (!this.status()) this.summary.set(r.summary);
    } catch (e) {
      if (read !== this.read) return;
      this.rows.set([]);
      this.next.set(null);
      this.error.set(describeError(e));
    } finally {
      if (read === this.read) this.loading.set(false);
    }
  }
  protected setStatus(k: string) {
    this.status.set(k);
    this.page.set(0);
    void this.load();
  }
  protected label = (k: string) => DELIVERY_LABELS[k] ?? k;
  protected tone = toneOf;
  protected when = dateTime;
  protected kindText = (k: string) => k.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());
}
