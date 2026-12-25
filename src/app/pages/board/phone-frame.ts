import { Component, input } from '@angular/core';
import { Icon } from '../../core/ui';

/**
 * FE-02: the one phone frame for every preview of a Milagros app screen in the portal. Section 34 (Kim, 18 Dec 2026):
 * every phone is one size (--phone-w, --phone-ratio) and a long screen scrolls inside it. It only draws the frame, the camera island and, when `title` is set, the
 * app's bar: a round back button and the screen title, as the app's MilagrosAppBar and SoftFlowScaffold draw them.
 * The title is one line and ends in "…" when it is long, as the app's bar cuts it; `refresh` adds the app's round
 * refresh button at the right (Public contact, Emergency contacts, Center detail).
 * The screen inside is the page's own markup, copied from the app screen it names (Upupapp/Milagros-Mobile).
 * `lock` paints a lock screen (dark, no app bar) for a system notification. The frame is decorative for assistive
 * technology unless the page gives it a label; the page always says in text what the preview shows.
 */
@Component({
  selector: 'app-phone-frame',
  imports: [Icon],
  template: `
    <div class="phone" [class.fit]="fit()" [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null" [attr.aria-hidden]="label() ? null : 'true'">
      <div class="screen" [class.lock]="lock()">
        <span class="island"></span>
        @if (title() && !lock()) {
          <div class="abar" [class.center]="center()">
            <span class="back"><app-icon name="back" [size]="14" /></span>
            <b>{{ title() }}</b>
            @if (refresh()) {
              <span class="back refresh"><app-icon name="rotate" [size]="14" /></span>
            } @else if (center()) {
              <span class="back ghost"></span>
            }
          </div>
        }
        <div class="body"><ng-content /></div>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .phone { width: min(100%, var(--phone-w)); min-height: 0; aspect-ratio: var(--phone-ratio); margin: 0 auto; padding: var(--s-2); border-radius: var(--r-phone); background: var(--ink); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; }
    .phone.fit { aspect-ratio: auto; max-height: calc(var(--phone-w) / (var(--phone-ratio))); }
    .screen { position: relative; flex: 1; min-height: 0; border-radius: var(--r-phone-in); background: var(--paper); overflow: hidden; display: flex; flex-direction: column; font-size: var(--fs-xs); color: var(--text); padding-top: var(--s-7); }
    .screen.lock { background: linear-gradient(var(--brand-800), var(--brand-900)); color: var(--white); }
    .island { position: absolute; top: var(--s-2); left: 50%; transform: translateX(-50%); width: 84px; height: var(--s-5); border-radius: var(--r-pill); background: var(--ink); }
    .abar { flex: none; display: flex; align-items: center; gap: var(--s-2); padding: var(--s-1) var(--s-3) var(--s-2); }
    .abar b { flex: 1; min-width: 0; font-size: var(--fs-md); font-weight: 600; line-height: 1.3; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .abar.center b { text-align: center; }
    .back { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; display: grid; place-items: center; background: var(--white); color: var(--ink); box-shadow: var(--shadow-sm); }
    .back.ghost { visibility: hidden; }
    .back.refresh { color: var(--brand-700); }
    .body { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; display: flex; flex-direction: column; gap: var(--s-2); padding: 0 var(--s-3) var(--s-4); }
    .body > * { flex-shrink: 0; }
  `,
})
export class PhoneFrame {
  /** The app bar's title; empty for a screen without one. */
  readonly title = input('');
  /** Centred title (the app's SoftFlowScaffold with centerTitle, e.g. Notifications). */
  readonly center = input(false);
  /** The app's round refresh button at the right of the bar. */
  readonly refresh = input(false);
  /** A screen that can be short (a list of a few contacts): the phone ends where the screen does, never half empty, and is never taller than the one size. */
  readonly fit = input(false);
  /** A lock screen: dark, no app bar. */
  readonly lock = input(false);
  /** A text label when the preview stands on its own; otherwise the frame is hidden from assistive technology. */
  readonly label = input('');
}
