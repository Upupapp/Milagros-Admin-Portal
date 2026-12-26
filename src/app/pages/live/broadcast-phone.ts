import { Component, computed, input, signal } from '@angular/core';
import { Icon } from '../../core/ui';

/** The app's Notifications tabs (mobile `notifications_screen.dart`, `_InboxFilter`). */
const INBOX_TABS = ['All', 'Requests', 'Balita', 'Events', 'Advisories', 'Account'];
const TAB_OF: Record<string, string> = { advisories: 'Advisories', events: 'Events', balita: 'Balita' };
/** The inbox card's label and icon for a server notice (mobile `notification_feed.dart` `_serverNotification`). */
const LABEL_OF: Record<string, string> = { advisories: 'Advisory', events: 'Event', balita: 'Balita' };
const ICON_OF: Record<string, string> = { advisories: 'alert', events: 'calendar', balita: 'megaphone' };

/**
 * What a broadcast looks like on a resident's phone, drawn from the app: the Android alert (FCM title and body, the
 * app's notification icon on its brand green) and the card in the app's Notifications inbox, filed under its tab.
 * Advisories are red with a warning icon; Balita and Events are indigo, as the app colours server notices. It only
 * shows what staff typed: an active template can still change the wording.
 */
@Component({
  selector: 'app-broadcast-phone',
  imports: [Icon],
  template: `
    <div class="segbar pvtabs" role="group" aria-label="Preview">
      <button type="button" [class.on]="view() === 'alert'" [attr.aria-pressed]="view() === 'alert'" (click)="view.set('alert')">Phone alert</button>
      <button type="button" [class.on]="view() === 'inbox'" [attr.aria-pressed]="view() === 'inbox'" (click)="view.set('inbox')">App inbox</button>
    </div>
    <div class="phone" role="img" [attr.aria-label]="'Preview: ' + (view() === 'alert' ? 'phone alert' : 'app inbox')">
      <div class="screen" [class.lock]="view() === 'alert'">
        <span class="cam" aria-hidden="true"></span>
        <div class="sbar" aria-hidden="true"><span>{{ view() === 'alert' ? '' : clock() }}</span><span>5G</span></div>
        @if (view() === 'alert') {
          <div class="clock"><b>{{ clock() }}</b><span>{{ day() }}</span></div>
          <div class="alert">
            <div class="ah"><span class="aicon"><img src="img/app-notification-icon.png" alt="" /></span><b>Milagros</b><span>· now</span></div>
            <b class="one" [class.empty]="!t()">{{ t() || 'Your title' }}</b>
            <span class="one" [class.empty]="!b()">{{ b() || 'Your message shows here.' }}</span>
          </div>
          <p class="lnote">{{ optIn() ? 'Only on phones of residents who turned on ' + setting() + ' notices.' : 'Residents who turned off ' + setting() + ' get no alert, only the inbox card.' }} Phone alerts go to Android phones.</p>
        } @else {
          <div class="ibar">
            <span class="rb" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7" /></svg></span>
            <b>Notifications</b>
            <span class="rb" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></span>
          </div>
          <div class="tabs">@for (f of tabs; track f) { <span [class.on]="f === tab()">{{ f }}</span> }</div>
          <div class="count"><span>{{ tab() }} · 1</span><span class="mark">Mark all read</span></div>
          <div class="day">TODAY</div>
          <div class="card" [class.adv]="category() === 'advisories'">
            <span class="disc"><app-icon [name]="icon()" [size]="16" /></span>
            <span class="cb">
              <span class="cl"><span class="lab">{{ label() }}</span><span class="tm">{{ time() }}</span><span class="dot"></span></span>
              <b [class.empty]="!t()">{{ t() || 'Your title' }}</b>
              <span class="msg" [class.empty]="!b()">{{ b() || 'Your message shows here.' }}</span>
            </span>
          </div>
        }
        <span class="home" aria-hidden="true"></span>
      </div>
    </div>
    <p class="foot">As it shows in the app. Information and Warning look the same there.</p>
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; gap: var(--s-2); }
    .pvtabs { align-self: stretch; flex-wrap: nowrap; } .pvtabs > button { flex: 1 1 0; justify-content: center; }
    .phone { width: min(100%, var(--phone-w)); aspect-ratio: var(--phone-ratio); min-height: 0; overflow: hidden; padding: var(--s-2); border-radius: var(--r-phone); background: var(--ink); box-shadow: var(--shadow-sm); box-sizing: border-box; }
    .screen { position: relative; height: 100%; border-radius: var(--r-phone-in); overflow: hidden; display: flex; flex-direction: column; font-size: var(--fs-xs); overflow-wrap: anywhere;
      background: radial-gradient(circle at 100% 0, var(--brand-100) 0, var(--gold-50) 22%, transparent 45%), var(--paper); color: var(--text); }
    .screen.lock { background: linear-gradient(160deg, var(--brand-700), var(--brand-900)); color: var(--white); }
    .cam { position: absolute; top: var(--s-2); left: 50%; transform: translateX(-50%); width: var(--s-3); height: var(--s-3); border-radius: 50%; background: var(--ink); }
    .sbar { flex: none; display: flex; justify-content: space-between; padding: var(--s-2) var(--s-5) var(--s-0); min-height: var(--s-6); box-sizing: border-box; font-size: var(--fs-2xs); font-weight: 500; }
    .home { position: absolute; bottom: var(--s-2); left: 50%; transform: translateX(-50%); width: 30%; height: var(--s-1); border-radius: var(--r-pill); background: var(--ink); }
    .lock .home { background: var(--white); }
    .clock { display: flex; flex-direction: column; align-items: center; padding: var(--s-6) 0; }
    .clock b { font-size: calc(var(--fs-4xl) * 1.6); font-weight: 400; line-height: 1; }
    .clock span { margin-top: var(--s-2); font-size: var(--fs-xs); opacity: 0.9; }
    .alert { margin: 0 var(--s-2); padding: var(--s-3); border-radius: var(--r-xl); background: var(--white); color: var(--ink); display: flex; flex-direction: column; gap: var(--s-0); }
    .ah { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-2xs); color: var(--muted); } .ah b { color: var(--ink); font-weight: 500; }
    .aicon { display: grid; place-items: center; width: var(--s-5); height: var(--s-5); border-radius: 50%; background: var(--brand); } .aicon img { width: 65%; height: 65%; }
    .alert > b { font-size: var(--fs-sm); font-weight: 600; }
    .one { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .lnote { margin: var(--s-3) var(--s-4) 0; font-size: var(--fs-2xs); text-align: center; opacity: 0.9; }
    .ibar { flex: none; display: flex; align-items: center; justify-content: space-between; padding: var(--s-1) var(--s-3) var(--s-2); color: var(--ink); } .ibar b { font-size: var(--fs-lg); font-weight: 500; }
    .rb { display: grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; background: var(--white); box-shadow: var(--shadow-sm); }
    .rb svg { width: var(--s-4); height: var(--s-4); fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .tabs { flex: none; display: flex; gap: var(--s-1); padding: 0 var(--s-2) var(--s-3); overflow: hidden; }
    .tabs span { flex: none; padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); color: var(--ink); font-size: var(--fs-3xs); }
    .tabs span.on { background: var(--brand); border-color: var(--brand); color: var(--white); }
    .count { display: flex; justify-content: space-between; padding: 0 var(--s-3); font-size: var(--fs-2xs); color: var(--muted); } .mark { color: var(--brand-700); }
    .day { padding: var(--s-4) var(--s-3) var(--s-1); font-size: var(--fs-3xs); letter-spacing: 0.04em; color: var(--muted); }
    .card { display: flex; gap: var(--s-2); margin: 0 var(--s-2); padding: var(--s-2) var(--s-3) var(--s-3) var(--s-2); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); --c: var(--indigo-700); --w: var(--indigo-50); }
    .card.adv { --c: var(--rose); --w: var(--rose-50); }
    .disc { flex: none; display: grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-tile); background: var(--w); color: var(--c); }
    .cb { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; flex: 1; color: var(--ink); }
    .cl { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-3xs); } .lab { color: var(--c); font-weight: 500; } .tm { margin-left: auto; color: var(--muted); }
    .dot { width: var(--s-1); height: var(--s-1); border-radius: 50%; background: var(--rose); }
    .cb > b { font-size: var(--fs-sm); font-weight: 500; }
    .msg { font-size: var(--fs-2xs); color: var(--muted); line-height: 1.38; white-space: pre-line; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .empty { color: var(--muted) !important; font-style: italic; font-weight: 400 !important; }
    .foot { margin: 0; font-size: var(--fs-xs); color: var(--muted); text-align: center; }
  `,
})
export class BroadcastPhone {
  readonly title = input('');
  readonly body = input('');
  readonly category = input('advisories');
  /** When it arrives: an ISO instant, or '' for now. */
  readonly at = input('');
  readonly optIn = input(false);
  /** The resident's setting for the category, as the app names it ("General advisories", "Balita", "Events"). */
  readonly setting = input('');
  protected readonly view = signal<'alert' | 'inbox'>('alert');
  protected readonly tabs = INBOX_TABS;
  protected readonly t = computed(() => this.title().trim());
  protected readonly b = computed(() => this.body().trim());
  protected readonly tab = computed(() => TAB_OF[this.category()] ?? 'Advisories');
  protected readonly label = computed(() => LABEL_OF[this.category()] ?? 'Advisory');
  protected readonly icon = computed(() => ICON_OF[this.category()] ?? 'alert');
  private readonly when = computed(() => (this.at() ? new Date(this.at()) : new Date()));
  protected readonly time = computed(() =>
    this.when().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }),
  );
  protected readonly clock = computed(() => this.time().replace(/\s?[AP]M$/, ''));
  protected readonly day = computed(() =>
    this.when().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }),
  );
}
