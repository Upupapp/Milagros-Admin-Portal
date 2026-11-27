import { Component, DestroyRef, WritableSignal, inject, input, model, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

export type NoticeTab = 'work' | 'system';

/** The tab the address names (`?tab=system`), kept in step while the page is open. Call it in a page's constructor. */
export function tabFromAddress(): WritableSignal<NoticeTab> {
  const route = inject(ActivatedRoute);
  const of = (v: string | null | undefined): NoticeTab => (v === 'system' ? 'system' : 'work');
  const tab = signal<NoticeTab>(of(route.snapshot?.queryParamMap?.get('tab')));
  const sub = route.queryParamMap?.subscribe((m) => tab.set(of(m.get('tab'))));
  inject(DestroyRef).onDestroy(() => sub?.unsubscribe());
  return tab;
}

/**
 * The two tabs of My notifications (owner, 27 Nov 2026): Waiting for action and System notices. Choosing one puts it in
 * the address (`?tab=system`), so the bell's "See all notifications" opens System notices and a reload stays there.
 */
@Component({
  selector: 'app-notice-tabs',
  template: `
    <div class="ntabs" role="tablist" aria-label="My notifications">
      <button type="button" role="tab" id="nt-work" aria-controls="np-work" [attr.aria-selected]="tab() === 'work'" [class.on]="tab() === 'work'" (click)="pick('work')">
        Waiting for action@if (waiting() !== null) { {{ ' ' }}<span class="n">{{ waiting() }}</span> }
      </button>
      <button type="button" role="tab" id="nt-system" aria-controls="np-system" [attr.aria-selected]="tab() === 'system'" [class.on]="tab() === 'system'" (click)="pick('system')">
        System notices@if (unread()) { {{ ' ' }}<span class="n">{{ unread() }} new</span> }
      </button>
    </div>
  `,
  styles: `
    .ntabs { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    button { min-height: var(--ctl-sm); padding: 0 var(--s-4); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); color: var(--text); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: var(--s-2); }
    button:hover { border-color: var(--brand-200); background: var(--brand-wash); }
    button.on { border-color: var(--brand); background: var(--brand); color: var(--white); }
    .n { opacity: 0.85; font-variant-numeric: tabular-nums; }
  `,
})
export class NoticeTabs {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tab = model<NoticeTab>('work');
  /** How many records wait; null hides the figure (not read yet, or no access). */
  readonly waiting = input<number | null>(null);
  /** Unread system notices. */
  readonly unread = input(0);

  protected pick(t: NoticeTab) {
    if (t === this.tab()) return;
    this.tab.set(t);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: t === 'system' ? 'system' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
