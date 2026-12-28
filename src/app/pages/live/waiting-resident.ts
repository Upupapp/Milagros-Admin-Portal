import { Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ServerClock } from '../../core/server-clock';
import { fmtDate, manilaDay } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { QueueRow } from '../../core/residents-api';
import { WaitingResidents } from '../../core/waiting-residents';
import { noBarangayYet } from '../barangay-pick';
import { PageFrame } from '../page-frame';
import { LIST_STYLES, ListState } from './live-bits';

/**
 * Residents › Verification › Waiting for the resident (28 Dec 2026): who staff asked for more information and has not
 * answered, the longest waiting first, with what was asked. It was one lane of Rejected & appeals, where staff did not
 * look for a resident who had not been rejected.
 */
@Component({
  selector: 'app-live-waiting-resident',
  imports: [PageFrame, RouterLink, ListState],
  template: `
    <app-page-frame [tab]="tab" active="waiting-for-resident" title="Waiting for the resident" [desc]="desc" [live]="true">
      @if (waiting.readAt()) {
        <div besideTabs class="vfields"><span class="muted"><span class="n">{{ rows().length }}</span> {{ rows().length === 1 ? 'resident' : 'residents' }} · longest waiting first</span></div>
      }
    </app-page-frame>
    <section class="rise d2" aria-labelledby="wr-h" [attr.aria-busy]="waiting.loading()">
      <h2 id="wr-h" class="sr-only">Residents asked for more information</h2>
      <app-list-state [loading]="waiting.loading()" [error]="waiting.error()" [count]="rows().length" what="the residents asked for more information" [empty]="emptyText()" (retry)="waiting.load()" />
      @if (rows().length) {
        <ul class="cards" aria-label="Residents asked for more information">
          @for (v of rows(); track v.id) {
            <li class="wcard">
              <div class="top"><h3>{{ v.name }}</h3><span class="pill plain tone-gold">{{ waits(v) }}</span></div>
              <span class="muted">{{ v.resident_no }} · Brgy. {{ v.barangay }}</span>
              <p class="asked"><b>{{ v.info_request?.reason }}</b>@if (v.info_request?.message) { <span>{{ v.info_request?.message }}</span> }</p>
              <div class="foot">
                <span class="muted">Asked {{ date(v.info_request?.requested_at || v.decided_at) }}@if (v.info_request?.requested_by) { by {{ v.info_request?.requested_by }}}</span>
                <a class="btn small" [routerLink]="['/residents/verification', v.id]" [attr.aria-label]="'Open the verification of ' + v.name">Open</a>
              </div>
            </li>
          }
        </ul>
      }
      @if (waiting.capped()) { <p class="muted">Only part of the list was read. <a class="link" routerLink="/residents/verification-queue" [queryParams]="{ status: 'Rejected' }">See every one under To review</a></p> }
    </section>
  `,
  styles: [
    LIST_STYLES,
    `
    .n { color: var(--ink); font-weight: 500; }
    .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--s-3); }
    .wcard { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); }
    .top { display: flex; align-items: center; gap: var(--s-2); }
    .top h3 { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .asked { display: flex; flex-direction: column; gap: var(--s-0); margin: 0; font-size: var(--fs-sm); color: var(--slate); }
    .asked b { font-weight: 500; color: var(--ink); }
    .foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-top: auto; padding-top: var(--s-1); }
    .foot .btn { margin-left: auto; }
    `,
  ],
})
export class LiveWaitingResident {
  private readonly access = inject(AccessService);
  protected readonly waiting = inject(WaitingResidents);
  /** The server's day, not the computer's. */
  private readonly serverClock = inject(ServerClock);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = 'Residents asked for more information who have not answered yet.';
  protected readonly rows = computed(() => this.waiting.rows());
  protected readonly emptyText = computed(
    () => noBarangayYet(this.access.current()) || 'Nobody is being waited for. A resident asked for more information shows here.',
  );

  constructor() {
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.waiting.load());
    });
  }

  /** "Today", "1 day", "5 days": since staff asked. */
  protected waits(v: QueueRow): string {
    const asked = v.info_request?.requested_at || v.decided_at;
    if (!asked) return 'Waiting';
    const days = Math.max(0, Math.round((Date.parse(this.serverClock.today()) - Date.parse(manilaDay(asked))) / 86_400_000));
    return days === 0 ? 'Since today' : days === 1 ? '1 day' : days + ' days';
  }
  protected date = fmtDate;
}
