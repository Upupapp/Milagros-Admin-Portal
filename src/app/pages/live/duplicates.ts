import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { DuplicatePair, ResidentsApi, fieldLabel, humanDates, manilaDate } from '../../core/residents-api';
import { initials } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { ConfirmDialog, CursorPager, LIST_STYLES, ListState } from './live-bits';

type Ask = { id: string; kind: 'same' | 'different' | 'reopen' } | null;

/**
 * Residents › Duplicate accounts from the server: flagged pairs in the person's barangays, reported first.
 * Same person (keep the verified account, optionally move the second sign-up's requests) or different
 * people; a settled pair can be reopened with a reason. Each needs Verify on Duplicate accounts.
 */
@Component({
  selector: 'app-live-duplicates',
  imports: [PageFrame, RouterLink, ListState, ConfirmDialog, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="duplicate-accounts" title="Duplicate accounts" [desc]="desc" [live]="true" />
    <div class="toolbar rise">
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by status">
        @for (s of ['Open', 'Settled']; track s) {
          <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button>
        }
      </div>
      <label class="search">
        <span class="sr-only">Search pairs</span>
        <input type="search" style="padding-left: var(--s-2)" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Pair, name or resident number" />
      </label>
    </div>
    @if (done()) { <p class="notice ok" role="status">{{ done() }}</p> }
    <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="flagged pairs" [empty]="status() === 'Open' ? (query() || access.scopeFilter() !== 'ALL' ? 'No pair matches these filters.' : 'No possible duplicates are waiting in your barangays.') : 'No settled pairs yet.'" (retry)="list.retry()" />
    @for (p of list.items(); track p.id) {
      <section class="card stack rise d2" style="gap: var(--s-3)" [attr.aria-label]="p.ref">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2>{{ p.ref }} · Brgy. {{ p.barangay }}</h2>
          <span class="pill" [class]="'pill tone-' + (p.status === 'open' ? 'gold' : 'green')">{{ p.outcome || 'Possible duplicate' }}</span>
        </div>
        <p class="muted">Matched on {{ p.match.fields.join(', ') }} · flagged {{ date(p.detected_at) }} by {{ p.detected_by === 'scan' ? 'the nightly check' : p.detected_by }}@if (p.citizen_response) { · the resident said: {{ p.citizen_response }} }</p>
        <div class="grid">
          @for (s of p.sides; track s.account_id) {
            <div class="side">
              <div class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap">
                <span class="avatar" [class]="'avatar tone-' + (s.verified ? 'green' : 'gold')" style="width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-md)">{{ initialsOf(s.name) }}</span>
                <div class="stack" style="gap: var(--s-0)"><span style="font-size: var(--fs-md); font-weight: 500">{{ s.name }}</span><span class="muted">{{ s.resident_no }} · {{ human(s.kind) }}@if (s.blocked) { · blocked }</span></div>
              </div>
              @for (f of s.fields; track f[0]; let i = $index) {
                <div class="wrap" style="justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); flex-wrap: nowrap">
                  <span style="color: var(--muted)">{{ label(f[0]) }}</span>
                  <span [class.same]="p.same[i]" style="font-weight: 500; text-align: right">{{ human(f[1]) }}@if (p.same[i]) { <span class="sr-only"> (matches)</span> }</span>
                </div>
              }
              @if (canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', s.account_id]" style="align-self: flex-start">{{ s.verified ? 'Open the verified resident' : 'Open this account' }}</a> }
            </div>
          }
        </div>
        <p class="muted">Details in green are the same on both accounts. No password or ID photo from either account is shown.</p>

        @if (asking()?.id === p.id && asking()!.kind === 'same') {
          @let second = p.sides[1];
          <app-confirm-dialog title="Same person: keep the verified account?" confirmLabel="Yes, same person" [busy]="busy()" (confirm)="confirm(p)" (cancel)="asking.set(null)">
            <p>{{ second.resident_no }} ({{ second.name }}) will be blocked: it stays on record but can never be verified, and its open verification is rejected as a duplicate. {{ p.sides[0].resident_no }} stays verified and is not changed. Nothing is deleted.</p>
            <label class="tick"><input type="checkbox" [checked]="merge()" (change)="merge.set($any($event.target).checked)" /> Also move {{ second.resident_no }}'s requests to {{ p.sides[0].resident_no }}</label>
            <p class="muted">This can be reopened from Settled.</p>
            @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
          </app-confirm-dialog>
        }
        @if (asking()?.id === p.id && asking()!.kind !== 'same') {
          <div class="note warn stack" style="gap: var(--s-2)" role="group" [attr.aria-label]="'Confirm ' + p.ref">
            @if (asking()!.kind === 'reopen') {
              <label class="field">Why is this pair being reopened? (at least 10 characters)<textarea rows="2" [value]="why()" (input)="why.set($any($event.target).value)"></textarea></label>
              <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="why().trim().length < 10 || busy()" (click)="confirm(p)">Reopen the pair</button><button type="button" class="btn" (click)="asking.set(null)">Cancel</button></div>
            } @else {
              <span>The second sign-up will be treated as a different resident and sent on to the verification queue.</span>
              <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="busy()" (click)="confirm(p)">{{ busy() ? 'Saving…' : 'Yes, different people' }}</button><button type="button" class="btn" (click)="asking.set(null)">Cancel</button></div>
            }
            @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
          </div>
        } @else if (asking()?.id === p.id) {
        } @else if (p.status !== 'open') {
          @if (p.merged_request_ids.length) { <p class="note">{{ p.merged_request_ids.length }} {{ p.merged_request_ids.length === 1 ? 'request was' : 'requests were' }} moved to the verified account.</p> }
          @if (p.can_reopen && canDecide()) { <button type="button" class="btn small" style="align-self: flex-start" (click)="ask(p.id, 'reopen')">Reopen this pair</button> }
        } @else if (canDecide()) {
          <div class="wrap" style="gap: var(--s-2)">
            <button type="button" class="btn primary" (click)="ask(p.id, 'same')">Same person: keep the verified account</button>
            <button type="button" class="btn" (click)="ask(p.id, 'different')">Different people</button>
          </div>
        }
        @if (!canDecide()) { <p class="muted">You can view this, but your access does not include: Verify.</p> }
        @if (p.history.length) {
          <details><summary class="muted">History ({{ p.history.length }})</summary>
            <ul class="hist">@for (h of p.history; track $index) { <li><b>{{ h.what }}</b> <span class="muted">{{ h.by }} · {{ date(h.at) }}</span></li> }</ul>
          </details>
        }
      </section>
    }
    <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of pairs" (prev)="list.prev()" (next)="list.next()" />
  `,
  styles:
    LIST_STYLES +
    `
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); }
    .side { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); border: 1px solid var(--line); }
    .same { color: var(--green); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); } .field textarea { padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; font-size: var(--fs-md); }
    .tick { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .hist { margin: var(--s-2) 0 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); } .hist b { font-weight: 500; }
  `,
})
export class LiveDuplicates {
  protected readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = pageFor('residents', 'duplicate-accounts')?.desc ?? 'Two accounts that may be one person.';
  protected readonly status = signal('Open');
  protected readonly asking = signal<Ask>(null);
  protected readonly why = signal('');
  protected readonly merge = signal(false);
  protected readonly busy = signal(false);
  protected readonly failed = signal('');
  protected readonly done = signal('');
  /** Links to a resident's page only for someone who may open the registry (the server's rule for that page). */
  protected readonly canRegistry = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  protected readonly canDecide = computed(() => can(this.access.current(), 'residents', 'Duplicate accounts', 'Verify'));

  protected readonly typed = signal('');
  protected readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** v1.1.1: the server pages this list and takes the barangay filter and a search. */
  protected readonly list = new RemoteList<DuplicatePair>(
    (cursor) =>
      this.api.duplicates({
        status: this.status() === 'Open' ? 'open' : 'settled',
        q: this.query() || undefined,
        barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
        cursor,
        limit: 10,
      }),
    10,
  );

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }

  constructor() {
    effect(() => {
      this.status();
      this.query();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.list.reload());
    });
  }

  protected ask(id: string, kind: 'same' | 'different' | 'reopen') {
    this.asking.set({ id, kind });
    this.why.set('');
    this.merge.set(false);
    this.failed.set('');
    this.done.set('');
  }

  protected async confirm(p: DuplicatePair) {
    const a = this.asking();
    if (!a || this.busy()) return;
    this.busy.set(true);
    this.failed.set('');
    try {
      if (a.kind === 'reopen') await this.api.reopen(p.id, this.why().trim());
      else await this.api.resolve(p.id, a.kind, p.version, a.kind === 'same' && this.merge());
      this.asking.set(null);
      this.done.set(a.kind === 'reopen' ? p.ref + ' is open again.' : p.ref + (a.kind === 'same' ? ' settled: same person.' : ' settled: different people.'));
      await this.list.reload();
    } catch (e) {
      this.failed.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  protected initialsOf = initials;
  protected date = manilaDate;
  protected human = humanDates;
  protected label = fieldLabel;
}
