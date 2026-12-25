import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { StaffPassword } from '../core/staff-password';
import { Icon, initials } from '../core/ui';

/**
 * Who is signed in, at the right of the top bar. Where the server lets staff change their own password (W11), the name
 * is a button that opens a small menu with it; anywhere else, and while viewing the portal as someone else, it is plain
 * text. Owner (17 Dec 2026): no "view the portal as" dropdown here; everyone sees their own name and role.
 */
@Component({
  selector: 'app-account-menu',
  imports: [Icon, RouterLink],
  host: { '(document:click)': 'outside($event)', '(document:keydown.escape)': 'escape()', '(focusout)': 'left($event)' },
  template: `
    @let me = access.current();
    <div class="me" [title]="me.name + ' · ' + me.role">
      @if (canChange()) {
        <button #opener type="button" class="mebtn" aria-haspopup="menu" [attr.aria-expanded]="open()" aria-controls="account-menu" (click)="toggle()">
          <!-- On a small screen only the avatar shows, so the button carries its own name. -->
          <span class="sr-only">Your account</span>
          <span class="avatar tone-brand" aria-hidden="true">{{ initials() }}</span>
          <span class="who"><b>{{ me.name }}</b>@if (me.role !== me.name) { <small>{{ me.role }}</small> }</span>
          <app-icon name="down" [size]="14" />
        </button>
        @if (open()) {
          <div class="pop">
            <p class="whom"><b>{{ me.name }}</b>@if (me.role !== me.name) { <small>{{ me.role }}</small> }</p>
            <div id="account-menu" role="menu" aria-label="Your account">
              <a #item role="menuitem" routerLink="/account/password" (click)="open.set(false)"><app-icon name="lock" [size]="16" />Change password</a>
            </div>
          </div>
        }
      } @else {
        <span class="avatar tone-brand">{{ initials() }}</span><div class="who"><b>{{ me.name }}</b>@if (me.role !== me.name) { <small>{{ me.role }}</small> }</div>
      }
    </div>
  `,
  styles: `
    .me { position: relative; display: flex; align-items: center; gap: var(--s-2); } b { display: block; font-size: var(--fs-sm); font-weight: 500; } small { font-size: var(--fs-xs); color: var(--muted); }
    .mebtn { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: var(--s-0) var(--s-2) var(--s-0) var(--s-0); border: 0; border-radius: var(--r-pill); background: transparent; color: var(--ink); text-align: left; cursor: pointer; }
    .mebtn:hover, .mebtn[aria-expanded='true'] { background: var(--brand-50); }
    .mebtn app-icon { display: flex; color: var(--muted); }
    .pop { position: absolute; top: calc(100% + var(--s-1)); right: 0; z-index: 40; width: max-content; min-width: 220px; max-width: calc(100vw - var(--s-6)); padding: var(--s-1); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow); }
    .whom { margin: 0; padding: var(--s-2) var(--s-3); border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
    [role='menuitem'] { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); margin-top: var(--s-1); padding: 0 var(--s-3); border-radius: var(--r-md); color: var(--ink); font-size: var(--fs-sm); text-decoration: none; }
    [role='menuitem']:hover, [role='menuitem']:focus-visible { background: var(--brand-50); }
    [role='menuitem'] app-icon { display: flex; color: var(--brand); }
    @media (max-width: 1099px) { .who, .mebtn app-icon { display: none; } .mebtn { padding: 0; } }
  `,
})
export class AccountMenu {
  protected readonly access = inject(AccessService);
  private readonly passwords = inject(StaffPassword);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly opener = viewChild<ElementRef<HTMLButtonElement>>('opener');
  private readonly item = viewChild<ElementRef<HTMLElement>>('item');
  protected readonly open = signal(false);
  protected readonly initials = computed(() => initials(this.access.current().name));
  /** Only one's own password can be changed, so there is no menu while viewing the portal as someone else. */
  protected readonly canChange = computed(() => this.access.mode === 'api' && !!this.passwords.offered() && !this.access.viewingAs());

  constructor() {
    effect(() => {
      if (this.access.mode !== 'api' || !this.access.signedIn()) return;
      // No answer shows no menu; the page itself asks again.
      untracked(() => void this.passwords.ask().catch(() => {}));
    });
    effect(() => {
      if (!this.canChange()) this.open.set(false);
    });
    // Opening the menu moves into it, as a menu is used from the keyboard.
    effect(() => this.item()?.nativeElement.focus());
  }

  protected toggle() {
    this.open.update((v) => !v);
  }

  protected escape() {
    if (!this.open()) return;
    this.open.set(false);
    this.opener()?.nativeElement.focus();
  }

  /** A click elsewhere closes it. The focus goes back to the button, unless the click put it on something else. */
  protected outside(e: MouseEvent) {
    if (!this.open() || this.host.nativeElement.contains(e.target as Node)) return;
    const at = document.activeElement;
    this.open.set(false);
    if (!at || at === document.body || this.host.nativeElement.contains(at)) this.opener()?.nativeElement.focus();
  }

  /** Tab out of the menu closes it. */
  protected left(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (this.open() && to && !this.host.nativeElement.contains(to)) this.open.set(false);
  }
}
