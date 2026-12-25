import { Component, computed, input, signal } from '@angular/core';
import { Icon } from '../../core/ui';

/** What the phone shows: an advisory's own words and times, already formatted by the page. */
/** The GSM 7-bit alphabet a plain text message is sent in (ñ and Ñ are in it); the second string takes two places each. */
const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';
/**
 * Edge matrix J17 (24 Dec 2026): how many texts a phone sends this message as. Plain GSM text fits 160 places in one
 * text and 153 in each part of a longer one; one character outside it (an emoji such as ⚠️, curly quotes) sends the
 * whole message as Unicode, 70 in one text and 67 in each part, counting an emoji as two.
 */
export function smsTexts(text: string): number {
  let septets = 0;
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) septets += 1;
    else if (GSM_EXTENDED.includes(ch)) septets += 2;
    else {
      const units = text.length;
      return units <= 70 ? 1 : Math.ceil(units / 67);
    }
  }
  return septets <= 160 ? 1 : Math.ceil(septets / 153);
}
/** The most texts one message may take: the server sends none of a longer one (25 Dec 2026). */
export const MOST_SMS_TEXTS = 3;
/** The characters that make a phone send the whole message as Unicode (a curly quote, a long dash, an emoji), once each. */
export function smsWideMarks(text: string): string[] {
  const plain = (ch: string) => GSM_BASIC.includes(ch) || GSM_EXTENDED.includes(ch);
  // A space of another width or an emoji's hidden half can't be named: there is nothing to see.
  return [...new Set([...text].filter((ch) => !plain(ch) && !/[\s\p{M}\p{C}]/u.test(ch)))];
}

export interface AdvisoryPhoneView {
  title: string;
  body: string;
  level: string;
  action: string | null;
  help: string | null;
  authority: string;
  /** The area line as one resident gets it: their own community, or the app's whole-municipality label. */
  area: string;
  /** Under the phone when the advisory reaches several communities: each resident sees only their own. */
  areaNote?: string;
  issued: string;
  expires: string;
  sms: string;
  /** current: in effect now; later: not yet in effect (a draft, or before its issue time); ended: withdrawn, superseded or expired. */
  phase: 'current' | 'later' | 'ended';
  /** For an ended advisory, which end: the app words each one differently and hides more for withdrawn and superseded. */
  ended?: 'withdrawn' | 'superseded' | 'expired';
  /** True when residents get no lock-screen notice for it (advisory push paused, and it is not Danger). */
  noLockNotice?: boolean;
}

/** The app's state line on an ended advisory (remote_citizen_advisories_screen.dart `_state`; "Replaced" since 26 Dec 2026). */
export const ENDED_WORDS: Record<NonNullable<AdvisoryPhoneView['ended']>, string> = {
  withdrawn: 'Withdrawn · do not act on this message',
  superseded: 'Replaced · see the newest advisory',
  expired: 'Expired · historical message',
};

const LEVEL_LOOK: Record<string, { text: string; tone: string }> = {
  info: { text: 'Info', tone: 'tone-slate' },
  warning: { text: 'Warning', tone: 'tone-gold' },
  danger: { text: 'Danger', tone: 'tone-rose' },
};

/**
 * Owner (14 Dec 2026, canvas "Advisory section prototype"): the one phone that shows what residents get, beside the
 * advisory's page and beside the form. It looks like a phone (a phone's proportions, frame, camera island, home bar, a
 * screen that scrolls like the app)
 * and has three tabs:
 * - In the app: laid out like the app's advisory page (Upupapp/Milagros-Mobile advisory_parts.dart and
 *   remote_citizen_advisories_screen.dart): the state, title and area in a tinted head, the level, the message, What to do
 *   and Available assistance (or the app's note when they are not current), the times, the folded source, the feed note
 *   and the call button.
 * - Lock screen: the notification as the server sends it (be alerts/push.ts advisoryNotice): the advisory's title and its
 *   message. When advisory push is paused and it is not Danger, residents get no lock-screen notice, and the tab says so.
 * Withdrawn and superseded advisories show only the state, the title (withdrawn only) and the note, because the server
 * stops sending the rest to residents (be alerts/service.ts publicDto). An expired one keeps its level, message and times.
 * - SMS: the text message.
 * It only displays: it sends, saves and calls nothing, and it is never a link.
 */
@Component({
  selector: 'app-advisory-phone',
  imports: [Icon],
  template: `
    <div class="pvtabs segbar fill" role="group" aria-label="Preview">
      <button type="button" [class.on]="tab() === 'app'" [attr.aria-pressed]="tab() === 'app'" (click)="tab.set('app')">In the app</button>
      <button type="button" [class.on]="tab() === 'lock'" [attr.aria-pressed]="tab() === 'lock'" (click)="tab.set('lock')">Lock screen</button>
      <button type="button" [class.on]="tab() === 'sms'" [attr.aria-pressed]="tab() === 'sms'" (click)="tab.set('sms')">SMS</button>
    </div>
    @let v = view();
    <!-- S9 (25 Dec 2026): not a live region: the form beside it already has the words, so they are not read twice while typing. -->
    <div class="phone">
      <div class="screen" [class.lock]="tab() === 'lock'">
        <span class="island" aria-hidden="true"></span>
        <div class="sbar" aria-hidden="true"><span>{{ tab() === 'lock' ? '' : '9:41' }}</span><span>5G</span></div>
        @if (tab() === 'app') {
          <div class="pbar"><span class="rb" aria-hidden="true"><app-icon name="back" [size]="12" /></span><b>Advisory</b><span class="rb" aria-hidden="true"><app-icon name="rotate" [size]="12" /></span></div>
          <div class="pscreen">
            <div class="pcard">
              <div class="phead" [class.later]="v.phase === 'later'" [class.ended]="v.phase === 'ended'">
                <span class="pstate">{{ stateWord() }}</span>
                @if (v.title && v.ended !== 'superseded') { <b class="pst">{{ v.title }}</b> }
                @if (v.area && !hidden()) { <span class="parea">{{ v.area }}</span> }
              </div>
              <div class="pbody">
                @if (!hidden() && level(); as lv) { <span [class]="'pill plain plv ' + lv.tone">{{ lv.text }}</span> }
                @if (v.body && !hidden()) { <p class="pmsg">{{ v.body }}</p> }
                @if (v.phase === 'current') {
                  @if (v.action) { <div class="ppanel act"><span class="pico"><app-icon name="user" [size]="12" /></span><span><b>What to do</b>{{ v.action }}</span></div> }
                  @if (v.help) { <div class="ppanel help"><span class="pico"><app-icon name="building" [size]="12" /></span><span><b>Available assistance</b>{{ v.help }}</span></div> }
                } @else {
                  <p class="pinfo"><app-icon name="info" [size]="12" /><span>Protective actions from this message are not presented as current. Check the latest verified guidance.</span></p>
                }
                @if (!hidden() && (v.issued || v.expires)) {
                  <div class="ptimes">
                    @if (v.issued) { <span><small>Issued</small>{{ v.issued }}</span> }
                    @if (v.expires) { <span><small>Expires</small>{{ v.expires }}</span> }
                  </div>
                }
              </div>
            </div>
            @if (v.authority && !hidden()) {
              <details class="pfold"><summary>Source and authority<app-icon name="down" [size]="12" /></summary><div class="prow"><span>From</span><span>{{ v.authority }}</span></div></details>
            }
            <p class="pinfo"><app-icon name="info" [size]="12" /><span>An unavailable or empty feed does not mean there is no danger.</span></p>
            <span class="p911"><app-icon name="phone" [size]="12" />Emergency · Call 911</span>
          </div>
        } @else if (tab() === 'lock') {
          <div class="clock" aria-hidden="true"><span>Monday</span><b>9:41</b></div>
          <div class="pscreen">
            @if (v.noLockNotice) {
              <p class="pnone">Phone notifications for advisories are paused, so residents get no lock-screen notice. They see it only in Alerts.</p>
            } @else {
              <div class="pnote">
                <span class="papp"><span class="pm" aria-hidden="true">M</span>Milagros<span class="pnow">now</span></span>
                @if (v.title) { <b>{{ v.title }}</b> }
                <span class="pclip">{{ v.body || 'The message appears here.' }}</span>
              </div>
            }
          </div>
        } @else {
          <div class="pbar sms"><span class="pm big" aria-hidden="true">M</span><b>Milagros</b></div>
          <div class="pscreen">
            <small class="pday">Text message</small>
            <div class="psms">{{ v.sms || 'The SMS text appears here.' }}</div>
            @if (v.sms) { <small class="pcount">{{ v.sms.length }} characters · {{ smsTexts(v.sms) === 1 ? '1 text' : smsTexts(v.sms) + ' texts' }}</small> }
          </div>
        }
        <span class="home" aria-hidden="true"></span>
      </div>
    </div>
    @if (v.areaNote && tab() === 'app' && !hidden()) { <p class="pcap">{{ v.areaNote }}</p> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); min-width: 0; }
    .pvtabs { align-self: stretch; flex-wrap: nowrap; }
    .pvtabs > button { flex: 1 1 0; min-width: 0; padding-inline: var(--s-2); white-space: nowrap; font-size: var(--fs-sm); }
    /* Owner (14 Dec 2026): a phone with a phone's proportions, the whole screen from the status bar to the home bar,
       as a 390 × 844 screen. The app page scrolls inside it as it does on the phone. min-height: 0 keeps those proportions
       however long the message is (live test L1.5, 25 Dec 2026: 4,000 letters made the phone 3,987 px tall). */
    .phone { display: flex; flex-direction: column; width: min(100%, var(--phone-w)); min-height: 0; aspect-ratio: var(--phone-ratio); padding: var(--s-2); border-radius: var(--r-phone); background: var(--ink); box-shadow: var(--shadow-sm); flex: none; }
    .screen { position: relative; flex: 1 1 0; min-height: 0; border-radius: var(--r-phone-in); background: var(--paper); overflow: hidden; display: flex; flex-direction: column; font-size: var(--fs-xs); color: var(--text); overflow-wrap: anywhere; }
    .screen.lock { background: linear-gradient(var(--brand-800), var(--brand-900)); color: var(--white); }
    .island { position: absolute; top: var(--s-2); left: 50%; transform: translateX(-50%); width: 84px; height: var(--s-5); border-radius: var(--r-pill); background: var(--ink); }
    .sbar { flex: none; display: flex; justify-content: space-between; padding: var(--s-2) var(--s-5) var(--s-1); min-height: var(--s-7); font-size: var(--fs-2xs); font-weight: 600; }
    .pbar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-1) var(--s-3) var(--s-2); color: var(--ink); }
    .pbar b { font-size: var(--fs-sm); font-weight: 600; }
    .pbar.sms { flex-direction: column; justify-content: center; gap: var(--s-1); background: var(--white); border-bottom: 1px solid var(--line); }
    .rb { width: var(--s-6); height: var(--s-6); border-radius: 50%; display: grid; place-items: center; background: var(--white); box-shadow: var(--shadow-sm); }
    .pscreen { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-1) var(--s-3) var(--s-6); }
    /* The home bar at the foot of the screen, over the page as on the phone. */
    .home { position: absolute; bottom: var(--s-2); left: 50%; transform: translateX(-50%); width: 36%; height: var(--s-1); border-radius: var(--r-pill); background: var(--ink); }
    .screen.lock .home { background: var(--white); }
    .pscreen > * { flex: none; }
    .pcard { border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); overflow: hidden; }
    .phead { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); padding: var(--s-2); background: var(--gold-50); color: var(--gold-800); }
    .phead.later { background: var(--brand-50); color: var(--brand-700); }
    .phead.ended { background: var(--slate-50); color: var(--slate); }
    .pstate { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--white); font-size: var(--fs-2xs); font-weight: 500; }
    .pst { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .parea { font-size: var(--fs-2xs); }
    .pbody { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-2); }
    .plv { align-self: flex-start; }
    .pmsg { margin: 0; color: var(--ink); white-space: pre-line; }
    .ppanel { display: flex; align-items: flex-start; gap: var(--s-2); padding: var(--s-2); border-radius: var(--r-sm); background: var(--brand-50); color: var(--brand-700); }
    .ppanel.help { background: var(--processing-50); color: var(--processing-700); }
    .ppanel > span:last-child { display: flex; flex-direction: column; gap: var(--s-0); color: var(--ink); white-space: pre-line; }
    .ppanel b { font-weight: 600; }
    .ppanel.act b { color: var(--brand-700); }
    .ppanel.help b { color: var(--processing-700); }
    .pico { flex: none; display: grid; place-items: center; width: var(--s-6); height: var(--s-6); border-radius: var(--r-sm); background: var(--white); }
    .ptimes { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-2); }
    /* Inside the white card, so the grey tile never touches the screen's own grey. */
    .ptimes > span { display: flex; flex-direction: column; padding: var(--s-1) var(--s-2); border-radius: var(--r-tile); background: var(--slate-50); color: var(--ink); font-size: var(--fs-2xs); }
    .ptimes small { color: var(--muted); }
    .pfold { border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); }
    .pfold summary { display: flex; align-items: center; justify-content: space-between; padding: var(--s-2); list-style: none; cursor: pointer; font-weight: 500; color: var(--brand-700); }
    .pfold summary::-webkit-details-marker { display: none; }
    .pfold[open] summary app-icon { transform: rotate(180deg); }
    .prow { display: grid; grid-template-columns: 2fr 5fr; gap: var(--s-2); padding: 0 var(--s-2) var(--s-2); color: var(--ink); }
    .prow span:first-child { color: var(--muted); }
    /* The feed note is white with a line on the grey screen, never grey on grey. */
    .pinfo { display: flex; align-items: flex-start; gap: var(--s-2); margin: 0; padding: var(--s-2); border-radius: var(--r-tile); background: var(--white); border: 1px solid var(--line); color: var(--text); font-size: var(--fs-2xs); }
    .pbody .pinfo { background: var(--slate-50); border-color: transparent; }
    .pinfo app-icon { flex: none; color: var(--muted); }
    .p911 { display: flex; align-items: center; justify-content: center; gap: var(--s-1); min-height: var(--ctl); border-radius: var(--r-pill); background: var(--rose); color: var(--white); font-weight: 500; }
    .clock { flex: none; display: flex; flex-direction: column; align-items: center; padding: var(--s-3) 0 var(--s-4); }
    .clock span { font-size: var(--fs-xs); opacity: .85; }
    .clock b { font-size: var(--fs-4xl); font-weight: 600; line-height: 1; }
    .pnote { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--white); color: var(--text); box-shadow: var(--shadow-sm); }
    .pnote b { color: var(--ink); font-weight: 600; }
    .pclip { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; }
    .papp { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-2xs); color: var(--muted); }
    .pnow { margin-left: auto; }
    .pm { width: var(--s-4); height: var(--s-4); border-radius: var(--r-sm); display: grid; place-items: center; background: var(--brand); color: var(--white); font-size: var(--fs-3xs); font-weight: 600; }
    .pm.big { width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; font-size: var(--fs-sm); }
    .pday { align-self: center; color: var(--muted); font-size: var(--fs-2xs); }
    .psms { align-self: flex-start; max-width: 85%; padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); color: var(--ink); white-space: pre-line; }
    .pcount { color: var(--muted); font-size: var(--fs-2xs); }
    .pnone { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--white); color: var(--text); }
    .pcap { margin: 0; align-self: stretch; text-align: center; font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class AdvisoryPhone {
  readonly view = input.required<AdvisoryPhoneView>();
  readonly tab = signal<'app' | 'lock' | 'sms'>('app');
  protected readonly level = computed(() => LEVEL_LOOK[this.view().level] ?? null);
  protected readonly stateWord = computed(() => {
    const v = this.view();
    return v.phase === 'current' ? 'Current' : v.phase === 'later' ? 'Not yet in effect' : ENDED_WORDS[v.ended ?? 'expired'];
  });
  /** Withdrawn or superseded: the server sends residents no message, area, level, times or source. */
  protected readonly hidden = computed(() => this.view().ended === 'withdrawn' || this.view().ended === 'superseded');
  protected readonly smsTexts = smsTexts;
}
