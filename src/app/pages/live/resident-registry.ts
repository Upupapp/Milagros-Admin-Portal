import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { canImportResidents } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { ResidentRow, ResidentsApi, statusTone } from '../../core/residents-api';
import { Icon, initials } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';

/** Residents › Resident registry from the server (API mode). The server limits it to the person's barangays. */
@Component({
  selector: 'app-live-resident-registry',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="resident-registry" title="Resident registry" [desc]="desc" [live]="true">
      @if (canImport()) { <a inBanner class="btn light" routerLink="/residents/imports">Import residents</a> }
    </app-page-frame>
    @if (!allowed()) { <p class="card" role="status">Your current access does not include the resident registry. No resident details are displayed.</p> } @else {
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search residents</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Name, resident number or mobile" />
      </label>
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) {
          <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button>
        }
      </div>
      <button type="button" class="filter" [class.on]="imported()" [attr.aria-pressed]="imported()" (click)="imported.set(!imported())">Imported</button>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="rr-h" [attr.aria-busy]="list.loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="rr-h">Residents</h2>
        <span class="muted">{{ shown() }}</span>
      </div>
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="residents" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <div class="scroll-x">
          <table style="min-width: 640px"><caption class="sr-only">Residents</caption>
            <thead><tr><th>Name</th><th>Resident no.</th><th>Barangay</th><th>Status</th><th>Profile</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (r of list.items(); track r.id) {
                <tr>
                  <td><span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="avatar tone-blue">{{ initialsOf(r.name) }}</span><a class="link" [routerLink]="['/residents/resident', r.id]">{{ r.name }}</a></span></td>
                  <td>{{ r.residentNo }}</td>
                  <td>{{ r.barangay }}</td>
                  <td><span class="wrap" style="gap: var(--s-1); align-items: center"><span class="pill" [class]="'pill tone-' + tone(r)">{{ label(r) }}</span>@if (r.source === 'Imported') { <span class="pill plain tone-slate" title="Brought in from a file; no sign-in yet">Imported</span> }@if (r.has_open_duplicate) { <span class="pill tone-rose dup" title="Flagged in Duplicate accounts">Possible duplicate</span> }</span></td>
                  <td>{{ r.completeness }}%</td>
                  <td style="text-align: right"><a class="btn small" [routerLink]="['/residents/resident', r.id]">Open</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of residents" (prev)="list.prev()" (next)="list.next()" />
    </section>
    }
  `,
  styles: LIST_STYLES,
})
export class LiveResidentRegistry {
  private readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = pageFor('residents', 'resident-registry')?.desc ?? 'Every resident registered in the app.';
  protected readonly allowed = computed(
    () => !!this.access.signedIn() && canOpenSub(this.access.current(), 'residents', 'resident-registry'),
  );
  protected readonly statuses = ['All', 'Verified', 'Unverified', 'Rejected'];
  protected readonly status = signal('All');
  /** Historical imports: only the registry records staff imported from a file (`?imported=true` from an import's summary). */
  protected readonly imported = signal(inject(ActivatedRoute, { optional: true })?.snapshot?.queryParamMap?.get('imported') === 'true');
  protected readonly canImport = computed(() => canImportResidents(this.access.current()));
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly list = new RemoteList<ResidentRow>(async (cursor) => {
    const actor = this.access.signedIn(),
      person = this.access.current();
    if (!actor || !canOpenSub(person, 'residents', 'resident-registry')) return { items: [], total: 0 };
    const page = await this.api.residents({
      q: this.query() || undefined,
      status: this.status() === 'All' ? undefined : this.status(),
      imported: this.imported() ? 'true' : undefined,
      // The top bar's barangay filter is sent to the server; the server refuses a barangay outside the person's scope.
      barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
      cursor,
      limit: 20,
    });
    return actor === this.access.signedIn() && person === this.access.current() ? page : { items: [], total: 0 };
  });

  private owner: ReturnType<AccessService['current']> | null = null;
  private actor: ReturnType<AccessService['signedIn']> | null = null;

  constructor() {
    effect(() => {
      this.query();
      this.status();
      this.imported();
      this.access.scopeFilter();
      const person = this.access.current(),
        actor = this.access.signedIn();
      untracked(() => {
        if (this.owner !== person || this.actor !== actor) {
          this.owner = person;
          this.actor = actor;
          clearTimeout(this.timer);
          this.typed.set('');
          this.query.set('');
          this.list.items.set([]);
          this.list.total.set(null);
          this.list.error.set('');
          this.list.hasNext.set(false);
        }
        void this.list.reload();
      });
    });
  }

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }

  protected readonly shown = computed(() => {
    const t = this.list.total();
    const f = this.access.scopeFilter();
    return (t === null ? '' : t + (t === 1 ? ' resident' : ' residents')) + (f === 'ALL' ? '' : ' in Brgy. ' + f);
  });
  protected readonly emptyText = computed(() =>
    this.query() || this.status() !== 'All' || this.imported() || this.access.scopeFilter() !== 'ALL'
      ? 'No resident matches these filters.'
      : 'No residents are registered in your barangays yet.',
  );
  protected initialsOf = initials;
  protected label(r: ResidentRow) {
    return r.blocked ? 'Blocked' : r.status === 'Verified' ? 'Verified' : r.info_requested ? 'Info requested' : r.queue || r.status;
  }
  protected tone(r: ResidentRow) {
    return statusTone(this.label(r));
  }
}
