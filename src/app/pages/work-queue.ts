import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { AccessService } from '../core/access';
import { tabByKey } from '../core/nav';
import { PageData } from '../core/page-data';
import { load, save } from '../core/persist';
import { StaffNoticesApi } from '../core/staff-notices-api';
import { WorkCard, cardFromLocal } from '../core/work-items';
import { NoticeTabs, tabFromAddress } from './notice-tabs';
import { PageFrame } from './page-frame';
import { SystemNotices } from './system-notices';
import { WorkBoard } from './work-board';

/**
 * My notifications in the sample-data build (owner, 27 Nov 2026): Waiting for action holds everything still open across
 * the queues this person can open, by phase (records they can only view are marked so), and System notices the sample
 * notices kept in this browser.
 */
@Component({
  selector: 'app-work-queue',
  imports: [PageFrame, NoticeTabs, WorkBoard, SystemNotices, NgTemplateOutlet],
  template: `
    <app-page-frame [tab]="tab" active="my-work-queue" title="My notifications"
      desc="Open records waiting in your queues." />
    <app-notice-tabs [(tab)]="view" [waiting]="cards().length" [unread]="notices.summary()?.unread ?? 0">
      @if (view() === 'work') { @if (board(); as b) { <ng-container [ngTemplateOutlet]="b.bar()" /> } }
    </app-notice-tabs>
    @if (view() === 'work') {
      <section id="np-work" role="tabpanel" aria-labelledby="nt-work" class="stack panel">
        <h2 class="sr-only">Waiting for action</h2>
        <!-- Owner (18 Dec 2026): the lanes stay when nothing is waiting; each empty lane says so. -->
        @if (!cards().length) { <p class="sr-only">Nothing is waiting on you.</p> }
        <app-work-board [cards]="cards()" [isNew]="isNew" [lastVisit]="lastVisit()" [barOutside]="true" />
      </section>
    } @else {
      <section id="np-system" role="tabpanel" aria-labelledby="nt-system" class="stack panel">
        <h2 class="sr-only">System notices</h2>
        <app-system-notices />
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .panel { gap: var(--s-3); }
    .none { margin: 0; padding: var(--s-3); border-radius: var(--r-md); background: var(--green-50); color: var(--green); }
  `,
})
export class WorkQueue {
  /** The board below, whose filter bar sits on the tabs row. */
  protected readonly board = viewChild(WorkBoard);
  private readonly data = inject(PageData);
  private readonly access = inject(AccessService);
  protected readonly notices = inject(StaffNoticesApi);
  protected readonly tab = tabByKey('dashboard')!;
  protected readonly view = tabFromAddress();
  private readonly now = Date.now();
  protected readonly cards = computed<WorkCard[]>(() => this.data.workQueue().map((w) => cardFromLocal(w, this.now)));
  /** The records there at this person's last visit (in this browser); null on a first visit. */
  protected readonly lastVisit = signal<ReadonlySet<string> | null>(null);
  /** On the sample build a record is New when it was not there at the last visit. */
  protected readonly isNew = (c: WorkCard) => {
    const before = this.lastVisit();
    return !!before && !before.has(c.key);
  };

  constructor() {
    // Once per person per visit: keep what the last visit saw, and remember what this one sees.
    effect(() => {
      const id = this.access.current().id;
      untracked(() => {
        const name = 'work-visit.' + id;
        const before = load<string[] | null>(name, null);
        this.lastVisit.set(before ? new Set(before) : null);
        save(
          name,
          this.cards().map((c) => c.key),
        );
      });
    });
  }
}
