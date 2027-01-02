import { Component, DestroyRef, ElementRef, afterNextRender, effect, inject, input, signal, untracked, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MemberPhotos } from '../core/member-photos';
import { Icon, initials } from '../core/ui';

/** The three practical needs a member card marks (household vulnerability: medical, mobility, assisted evacuation). */
export type NeedDomain = 'medical' | 'mobility' | 'assisted';
export type NeedState = 'unknown' | 'none' | 'required';
export const NEED_LABEL: Record<NeedDomain, string> = {
  medical: 'Medical support',
  mobility: 'Mobility support',
  assisted: 'Assisted evacuation',
};
const NEED_ICON: Record<NeedDomain, string> = { medical: 'plus', mobility: 'access', assisted: 'home' };
/** One need's mark: what it is and what is recorded, for its title and screen readers ("Medical support: help needed"). */
export function needText(domain: NeedDomain, s: NeedState): string {
  return NEED_LABEL[domain] + ': ' + (s === 'unknown' ? 'not recorded' : s === 'required' ? 'help needed' : 'none needed');
}
export interface NeedMark {
  domain: NeedDomain;
  status: NeedState;
}

/**
 * A member's round photo: their latest verification selfie where the person may see it (`core/member-photos.ts`),
 * loaded once the card comes into view; the initials otherwise, and again if the picture fails to load.
 */
@Component({
  selector: 'app-member-avatar',
  host: { class: 'mav', '[class.head]': 'head()', '[class.photo]': '!!src()' },
  template: `
    @if (src(); as s) {
      <img [src]="s" alt="" (error)="failed()" />
    } @else {
      <span aria-hidden="true">{{ letters() }}</span>
    }
  `,
  styles: `
    :host { flex: none; display: inline-flex; align-items: center; justify-content: center; overflow: hidden; width: var(--mav, calc(var(--ctl-lg) * 2)); height: var(--mav, calc(var(--ctl-lg) * 2)); border-radius: 50%; background: var(--brand-50); color: var(--brand-700); box-shadow: 0 0 0 var(--s-1) var(--white), 0 0 0 calc(var(--s-1) + 1px) var(--line); font-size: var(--fs-xl); font-weight: 600; }
    :host(.head) { background: var(--brand-100); }
    :host(.photo) { background: var(--paper); }
    img { width: 100%; height: 100%; object-fit: cover; display: block; }
  `,
})
export class MemberAvatar {
  readonly name = input.required<string>();
  /** The member's resident account; none: the initials. */
  readonly accountId = input<string | null>(null);
  readonly head = input(false);
  private readonly photos = inject(MemberPhotos);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroy = inject(DestroyRef);
  protected readonly src = signal('');
  private seen = false;
  private retried = false;
  private asked = 0;
  protected letters() {
    return initials(this.name()) || '?';
  }
  constructor() {
    // Lazily: the selfie is asked for once the card is in view (at once where the browser cannot tell).
    afterNextRender(() => {
      const host = this.el.nativeElement;
      if (typeof IntersectionObserver !== 'function') {
        this.seen = true;
        void this.load();
        return;
      }
      const io = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        this.seen = true;
        void this.load();
      });
      io.observe(host);
      this.destroy.onDestroy(() => io.disconnect());
    });
    effect(() => {
      this.accountId();
      untracked(() => {
        this.src.set('');
        this.retried = false;
        if (this.seen) void this.load();
      });
    });
  }
  private async load(fresh = false) {
    const mine = ++this.asked;
    const url = await this.photos.url(this.accountId(), fresh);
    if (mine === this.asked) this.src.set(url ?? '');
  }
  /** A signed link that stopped working is signed again once; after that the initials stay. */
  protected failed() {
    this.src.set('');
    if (this.retried) return;
    this.retried = true;
    void this.load(true);
  }
}

/**
 * One household member as a card (Proposal B, owner, 10 Dec 2026): photo, name, relationship and age, flags, and the
 * three need marks where the family's vulnerability record has them. Status pills go in `[pills]` (beside the name),
 * the member's own buttons in the default slot (at the foot). Used by the family vulnerability profile and the
 * household page.
 */
@Component({
  selector: 'app-member-card',
  imports: [RouterLink, Icon, MemberAvatar],
  host: { class: 'mcard' },
  template: `
    <app-member-avatar [name]="name()" [accountId]="accountId()" [head]="head()" />
    <span class="nm">@if (link(); as l) { <a [routerLink]="l">{{ name() }}</a> } @else { {{ name() }} }<ng-content select="[pills]" /></span>
    @if (meta()) { <span class="ln">{{ meta() }}</span> }
    @if (note()) { <span class="job">{{ note() }}</span> }
    <span class="flags">
      @for (f of flags(); track f) { <span class="pill plain tone-brand-soft">{{ f }}</span> }
      @empty { <span class="none">No flags</span> }
    </span>
    @if (needs(); as ns) {
      <span class="needs">
        @for (n of ns; track n.domain) {
          <span class="need" [class]="'need n-' + n.status" role="img" [attr.title]="text(n)" [attr.aria-label]="text(n)"><app-icon [name]="icon[n.domain]" [size]="16" /></span>
        }
      </span>
    }
    <div class="foot"><ng-content /></div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); min-width: 0; height: 100%; box-sizing: border-box; padding: var(--s-4) var(--s-3) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); text-align: center; }
    app-member-avatar { margin-bottom: var(--s-2); }
    .nm { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: var(--s-1); max-width: 100%; font-size: var(--fs-md); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .nm a { color: var(--brand-700); text-decoration: none; } .nm a:hover { color: var(--brand-700); text-decoration: underline; }
    .ln { font-size: var(--fs-sm); color: var(--muted); }
    .job { font-size: var(--fs-xs); color: var(--slate); overflow-wrap: anywhere; }
    .flags { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-1); min-height: var(--s-6); align-items: center; }
    .flags .pill { padding: var(--s-0) var(--s-2); }
    .none { font-size: var(--fs-sm); color: var(--muted); }
    .needs { display: flex; justify-content: center; gap: var(--s-2); width: 100%; margin-top: auto; padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .need { display: inline-flex; align-items: center; justify-content: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); }
    .n-required { background: var(--gold-50); color: var(--gold-800); box-shadow: inset 0 0 0 1px var(--gold-300); }
    .n-none { background: var(--brand-50); color: var(--brand-700); }
    .n-unknown { background: var(--slate-50); color: var(--muted); }
    .foot { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-1); }
    .foot:empty { display: none; }
    .needs + .foot { padding-top: var(--s-1); }
  `,
})
export class MemberCard {
  readonly name = input.required<string>();
  /** "Head · 68", "Father · 68 · Male": what is recorded of relationship and age. */
  readonly meta = input('');
  /** A second, quieter line (the occupation on the household page). */
  readonly note = input('');
  /** Senior, PWD, Infant and the like; none reads "No flags". */
  readonly flags = input<string[]>([]);
  /** Null: no vulnerability record for this member, so no need row. */
  readonly needs = input<NeedMark[] | null>(null);
  readonly accountId = input<string | null>(null);
  readonly head = input(false);
  /** The member's own page, for someone who may open it. */
  readonly link = input<unknown[] | null>(null);
  protected readonly icon = NEED_ICON;
  protected text(n: NeedMark) {
    return needText(n.domain, n.status);
  }
}

/**
 * One household member as a row of the household page's "Members and needs" list (Proposal A, owner, 10 Dec 2026):
 * photo, name with relationship and age, occupation, the three need marks where the family's vulnerability record has
 * them, flags, whether they are on the app, and the member's own buttons (default slot). The columns come from the
 * list's `--mcols`, so every row and the list's header line up.
 */
@Component({
  selector: 'app-member-row',
  imports: [RouterLink, Icon, MemberAvatar],
  host: { class: 'mrow-c' },
  template: `
    <app-member-avatar [name]="name()" [accountId]="accountId()" [head]="head()" />
    <span class="who">
      <span class="nm">@if (link(); as l) { <a [routerLink]="l">{{ name() }}</a> } @else { {{ name() }} }<ng-content select="[pills]" /></span>
      @if (meta()) { <span class="ln">{{ meta() }}</span> }
    </span>
    <span class="job">{{ note() || 'Not recorded' }}</span>
    @if (needCol()) {
      @if (needs(); as ns) {
        <span class="needs">
          @for (n of ns; track n.domain) {
            <span [class]="'need n-' + n.status" role="img" [attr.title]="text(n)" [attr.aria-label]="text(n)"><app-icon [name]="icon[n.domain]" [size]="16" /></span>
          }
        </span>
      } @else { <span class="nocol muted">Not in the record</span> }
    }
    <span class="flags">
      @for (f of flags(); track f) { <span class="pill plain tone-brand-soft">{{ f }}</span> }
      @empty { <span class="none">No flags</span> }
    </span>
    <span class="app" [class.on]="onApp()">{{ onApp() ? 'On app' : 'No app' }}</span>
    <span class="foot"><ng-content /></span>
  `,
  styles: `
    :host { display: grid; grid-template-columns: var(--mcols, var(--ctl-lg) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.3fr) calc(var(--ctl-xl) * 1.2) calc(var(--ctl-xl) * 2.8)); gap: var(--s-3); align-items: center; padding: var(--s-2) var(--s-1); border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    app-member-avatar { --mav: var(--ctl-lg); font-size: var(--fs-sm); }
    .who { display: flex; flex-direction: column; min-width: 0; }
    .nm { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); font-size: var(--fs-md); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .nm a { color: var(--brand-700); text-decoration: none; } .nm a:hover { text-decoration: underline; }
    .ln { font-size: var(--fs-xs); color: var(--muted); }
    .job { color: var(--slate); overflow-wrap: anywhere; }
    .needs { display: flex; gap: var(--s-1); }
    .nocol { font-size: var(--fs-xs); }
    .need { display: inline-flex; align-items: center; justify-content: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); }
    .n-required { background: var(--gold-50); color: var(--gold-800); box-shadow: inset 0 0 0 1px var(--gold-300); }
    .n-none { background: var(--brand-50); color: var(--brand-700); }
    .n-unknown { background: var(--slate-50); color: var(--muted); }
    .flags { display: flex; flex-wrap: wrap; gap: var(--s-1); min-width: 0; }
    .flags .pill { padding: var(--s-0) var(--s-2); }
    .none { font-size: var(--fs-xs); color: var(--muted); }
    .app { font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; } .app.on { color: var(--brand-700); font-weight: 500; }
    .foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-1); }
    .foot:empty { display: none; }
    @media (max-width: 760px) {
      :host { grid-template-columns: var(--ctl-lg) minmax(0, 1fr); row-gap: var(--s-1); }
      :host > :nth-child(n + 3) { grid-column: 2; }
      .foot { justify-content: flex-start; }
    }
  `,
})
export class MemberRow {
  readonly name = input.required<string>();
  /** "Father · 68 · Male": what is recorded of relationship, age and sex. */
  readonly meta = input('');
  /** The occupation. */
  readonly note = input('');
  readonly flags = input<string[]>([]);
  /** Whether the list shows the needs column (the family has a vulnerability record). */
  readonly needCol = input(false);
  /** Null: this member is not in the family's vulnerability record. */
  readonly needs = input<NeedMark[] | null>(null);
  readonly accountId = input<string | null>(null);
  /** Whether the person signs in to the app. Without an answer the account decides, as before 2 Jan 2027. */
  readonly usesApp = input<boolean | undefined>(undefined);
  protected readonly onApp = computed(() => this.usesApp() ?? !!this.accountId());
  readonly head = input(false);
  readonly link = input<unknown[] | null>(null);
  protected readonly icon = NEED_ICON;
  protected text(n: NeedMark) {
    return needText(n.domain, n.status);
  }
}

/** The key to the need marks: help needed, none needed, not recorded. */
@Component({
  selector: 'app-need-legend',
  imports: [Icon],
  template: `
    @for (k of keys; track k[0]) {
      <span class="k"><span [class]="'need n-' + k[0]" aria-hidden="true"><app-icon name="plus" [size]="12" /></span>{{ k[1] }}</span>
    }
  `,
  styles: `
    :host { display: inline-flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); color: var(--muted); }
    .k { display: inline-flex; align-items: center; gap: var(--s-1); }
    .need { display: inline-flex; align-items: center; justify-content: center; width: var(--s-5); height: var(--s-5); border-radius: var(--r-sm); }
    .n-required { background: var(--gold-50); color: var(--gold-800); box-shadow: inset 0 0 0 1px var(--gold-300); }
    .n-none { background: var(--brand-50); color: var(--brand-700); }
    .n-unknown { background: var(--slate-50); color: var(--muted); }
  `,
})
export class NeedLegend {
  protected readonly keys = [
    ['required', 'Help needed'],
    ['none', 'None needed'],
    ['unknown', 'Not recorded'],
  ] as const;
}
