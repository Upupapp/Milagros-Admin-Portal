import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../core/access';
import { timeOfDay } from '../core/dates';
import { displayLabel } from '../core/display-text';
import { menuSections } from '../core/menu';
import { menuName, refusalFrom } from '../core/refusal';
import { Icon } from '../core/ui';
import { OpenPages, STOP_CSS } from './open-pages';

/** How often someone without any page is looked up again: their first page then opens by itself. */
const WAITING_MS = 30_000;

/**
 * A page this account may not open (B4 and B14, 26 Dec 2026). It names the page, says when it was closed a moment ago, and
 * opens it with Check again once it is given. Someone who has no page at all reads what is missing and who gives it, and
 * their first page opens here as soon as it is there: "Go to my first page" only led them back to this page.
 */
@Component({
  selector: 'app-no-access',
  imports: [Icon, OpenPages, RouterLink],
  template: `
    <section class="card halt rise">
      <span class="pic" aria-hidden="true"><app-icon [name]="openNow() ? 'check' : 'lock'" [size]="24" /></span>
      <div class="say">
        <h1>{{ words().title }}</h1>
        <p>{{ words().why }}</p>
        <p class="told" role="status">{{ told() }}</p>
      </div>
      <div class="acts">
        @if (openNow()) {
          <button type="button" class="btn primary" (click)="open()">Open it</button>
        } @else if (page() || !any()) {
          <button type="button" class="btn" [class.primary]="!any()" [disabled]="busy()" (click)="again()">{{ busy() ? 'Checking…' : 'Check again' }}</button>
        }
        @if (any()) {
          <a class="btn" [class.primary]="!openNow()" routerLink="/">Go to my first page</a>
        }
      </div>
    </section>
    @if (any()) {
      <app-open-pages />
    } @else if (!access.viewingAs()) {
      <ol class="card rise d1" aria-label="What happens next">
        <li><span class="no done" aria-hidden="true"><app-icon name="tick" [size]="14" /></span><span><b>You are signed in</b><small>As {{ access.current().name }}.</small></span></li>
        <li><span class="no now" aria-hidden="true">2</span><span><b>The Super Admin gives you a role</b><small>Tell them the name you see here.</small></span></li>
        <li><span class="no" aria-hidden="true">3</span><span><b>Your first page opens</b><small>By itself within a minute, or press Check again.</small></span></li>
      </ol>
    }
  `,
  styles: [
    STOP_CSS,
    `
    .told { font-size: var(--fs-sm); }
    ol { display: flex; flex-wrap: wrap; gap: var(--s-3) var(--s-5); margin: 0; list-style: none; }
    li { flex: 1 1 14rem; min-width: 0; display: flex; align-items: center; gap: var(--s-3); }
    .no { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 1px solid var(--line); font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    .no.now { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); } .no.done { border-color: var(--brand); background: var(--brand); color: var(--white); }
    b { display: block; font-size: var(--fs-md); font-weight: 500; } small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    `,
  ],
})
export class NoAccess {
  protected readonly access = inject(AccessService);
  private readonly router = inject(Router);
  /** What was refused; null when this address was opened by itself. The browser keeps it over a reload. */
  private readonly refused = signal(refusalFrom(this.router.currentNavigation()?.extras.state));
  protected readonly page = computed(() => {
    const r = this.refused();
    return r ? (r.name ?? menuName(r.tab, r.sub)) : '';
  });
  private readonly sections = computed(() => menuSections(this.access));
  protected readonly any = computed(() => this.sections().length > 0);
  /** The page was given meanwhile: the access is read again every few minutes, on coming back and by Check again. */
  protected readonly openNow = computed(() => {
    const r = this.refused();
    if (!r?.url || r.action) return false;
    return r.sub ? canOpenSub(this.access.current(), r.tab, r.sub) : this.sections().some((s) => s.key === r.tab);
  });
  protected readonly words = computed(() => {
    const r = this.refused(),
      page = this.page(),
      who = this.access.viewingAs() ? this.access.current().name : '';
    if (!this.any()) {
      if (who)
        return {
          title: `${who} can't open any page yet`,
          why: 'Go back to your own view and give them a role on their page in Admin users.',
        };
      return {
        title: r?.changed ? 'Your account opens no page any more' : "Your account doesn't open any page yet",
        why: r?.changed
          ? 'Your access was just changed. Ask the Super Admin which role you should have.'
          : 'You are signed in, but nothing has been opened for you. Ask the Super Admin to give you a role.',
      };
    }
    if (this.openNow()) return { title: `${page} is open to you now`, why: 'The Super Admin has added it to what you can do.' };
    if (who)
      return { title: `${who} can't open ${page || 'this page'}`, why: 'You are viewing the portal as them, so you see what they see.' };
    if (r?.changed)
      return {
        title: `${page} is no longer open to you`,
        why: 'Your access was just changed. If you still need this page, ask the Super Admin.',
      };
    if (r?.action)
      return {
        title: `You can't open ${page}`,
        why: `It needs “${displayLabel(r.action)}” on ${menuName(r.tab, r.sub)}. Ask the Super Admin to add it to what you can do.`,
      };
    if (page) return { title: `You can't open ${page}`, why: 'Ask the Super Admin to add it to what you can do.' };
    return { title: "You don't have access to this page", why: 'Ask the Super Admin to add it to what you can do.' };
  });
  protected readonly told = signal('');
  protected readonly busy = signal(false);

  constructor() {
    // Another closed page was opened from here: this page stays, and is about that one from now on.
    effect(() => {
      const next = refusalFrom(this.router.lastSuccessfulNavigation()?.extras.state);
      untracked(() => {
        if (!next || next.url === this.refused()?.url) return;
        this.refused.set(next);
        this.told.set('');
      });
    });
    if (this.any()) return;
    const timer = this.access.mode === 'api' ? setInterval(() => document.hidden || void this.access.refresh(), WAITING_MS) : null;
    inject(DestroyRef).onDestroy(() => timer && clearInterval(timer));
    effect(() => {
      if (this.any()) untracked(() => void this.open());
    });
  }

  /** To the page the person wanted. */
  protected open() {
    return this.router.navigateByUrl(this.refused()?.url || '/');
  }

  /** Asks for the access again and tries the page; still refused, it says so with the time, so a second press shows too. */
  protected async again() {
    this.told.set('');
    this.busy.set(true);
    const answered = await this.access.refresh();
    if (answered) await this.open();
    this.busy.set(false);
    this.told.set(
      answered
        ? `${this.any() ? 'Still closed to you' : 'No page yet'}. Checked at ${timeOfDay(Date.now())}.`
        : "The server didn't answer. Check your connection and try again.",
    );
  }
}
