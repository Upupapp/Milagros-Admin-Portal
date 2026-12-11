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
  // Picker B (owner, 11 Dec 2026): the two tabs are one segmented bar, as every filter on the site is, with the page's
  // own controls (Refresh) at the right end of the same line, so the strip is one compact row.
  template: `
    <div class="nbar">
      <div class="ntabs segbar" role="tablist" aria-label="My notifications">
        <button type="button" role="tab" id="nt-work" aria-controls="np-work" [attr.aria-selected]="tab() === 'work'" [class.on]="tab() === 'work'" (click)="pick('work')">
          Waiting for action@if (waiting() !== null) { {{ ' ' }}<span class="n">{{ waiting() }}</span> }
        </button>
        <button type="button" role="tab" id="nt-system" aria-controls="np-system" [attr.aria-selected]="tab() === 'system'" [class.on]="tab() === 'system'" (click)="pick('system')">
          System notices@if (unread()) { {{ ' ' }}<span class="n new">{{ unread() }} new</span> }
        </button>
      </div>
      <div class="side"><ng-content /></div>
    </div>
  `,
  styles: `
    .nbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); }
    .ntabs button { min-height: var(--ctl-sm); padding: 0 var(--s-4); }
    .n { display: inline-flex; align-items: center; justify-content: center; min-width: var(--s-6); height: var(--s-5); padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--white); color: var(--slate); font-size: var(--fs-xs); font-weight: 500; font-variant-numeric: tabular-nums; }
    .on .n { background: var(--brand); color: var(--white); }
    .n.new { background: var(--gold-50); color: var(--gold-800); }
    .side { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); margin-left: auto; }
    .side:empty { display: none; }
    /* On a phone the strip stays one line: the bar scrolls sideways and the page's controls keep their place. */
    @media (max-width: 600px) { .nbar { flex-wrap: nowrap; } .ntabs { min-width: 0; } .ntabs button { padding: 0 var(--s-3); gap: var(--s-1); } }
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
