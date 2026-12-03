import { DokyuServiceState } from '../../core/dokyu-scope';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { readOverviewQuery, undatedNote } from '../../core/list-filters';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { canImportTulong } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { manilaDate } from '../../core/residents-api';
import { CatalogItem, RequestRow, ServicesApi, requestTone } from '../../core/services-api';
import { ChipRow, Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';

/**
 * Dokyu › Request queue and Tulong › Applications from the server (API mode). The server limits the rows to the
 * person's barangays and items, and says per row whether this person can work it.
 */
@Component({
  selector: 'app-live-request-queue',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager, ChipRow],
  template: `
    <app-page-frame [tab]="tab()" [active]="sub()" [title]="title()" [desc]="desc()" [live]="true">
      @if (canImport()) { <a inBanner class="btn light" routerLink="/tulong/imports">Import past records</a> }
    </app-page-frame>
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search {{ noun() }}s</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Reference, name or service" />
      </label>
      <div class="wrap" appChipRow style="gap: var(--s-1)" role="group" aria-label="Filter by status">
        @for (s of statuses; track s[0]) {
          <button type="button" class="filter" [class.on]="status() === s[0]" [attr.aria-pressed]="status() === s[0]" (click)="status.set(s[0])">{{ s[1] }}</button>
        }
      </div>
      <button type="button" class="filter" [class.on]="mine()" [attr.aria-pressed]="mine()" (click)="mine.set(!mine())">Claimed by me</button>
      @if (kind() === 'tulong') { <button type="button" class="filter" [class.on]="imported()" [attr.aria-pressed]="imported()" (click)="toggleImported()">Imported</button> }
      @if (item()) { <button type="button" class="filter on" aria-pressed="true" (click)="item.set('')">Service: {{ item() }} <span aria-hidden="true">×</span><span class="sr-only">, remove this filter</span></button> }
      @if (fileable().length) {
        <div class="walkin" role="group" aria-labelledby="wi-l">
          <label id="wi-l" for="wi-pick">New walk-in request</label>
          <select id="wi-pick" (change)="pick.set($any($event.target).value)"><option value="">Choose a service</option>@for (c of fileable(); track c.key) { <option [value]="c.key">{{ c.name }}</option> }</select>
          <button type="button" class="btn small primary" [disabled]="!pick()" (click)="startWalkIn()">Start</button>
        </div>
      }
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="rq-h" [attr.aria-busy]="list.loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="rq-h" class="sr-only">{{ title() }}</h2>
        <span class="muted">{{ shown() }}</span>
      </div>
      @if (undated) { <p class="muted">{{ undated }}</p> }
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" [what]="noun() + 's'" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <div class="scroll-x">
          <table style="min-width: 760px"><caption class="sr-only">{{ title() }}</caption>
            <thead><tr><th>Reference</th><th>Resident</th><th>{{ kind() === 'tulong' ? 'Program' : 'Service' }}</th><th>Barangay</th><th>Submitted</th><th>Status</th><th>Working on it</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (r of list.items(); track r.id) {
                <tr>
                  <td><a class="link request-reference" [routerLink]="['/requests', tab().key, r.id]">{{ r.reference_no }}</a></td>
                  <td>{{ r.applicant_name }}@if (r.source === 'Imported') { <span class="pill plain tone-slate" style="margin-left: var(--s-1)" title="Brought in from a file">Imported</span> }</td>
                  <td>{{ r.type_name }}@if (svc.isOff(r)) { <span class="pill plain tone-slate" style="margin-left: var(--s-1)">Service switched off</span> }</td>
                  <td>{{ r.barangay }}</td>
                  <td>{{ date(r.submitted_at) }}</td>
                  <td><span class="wrap" style="gap: var(--s-1); align-items: center">
                    <span [class]="'pill tone-' + tone(r.status)">{{ r.status }}</span>
                    @if (r.open_flags) { <span class="pill tone-gold">{{ r.open_flags }} flagged</span> }
                    @if (r.appeal_state === 'open') { <span class="pill tone-blue">Appeal</span> }
                    @if (r.requires_payment && !r.paid && r.status !== 'Rejected') { <span class="pill tone-slate">Unpaid</span> }
                  </span></td>
                  <td>{{ r.claimed_by_name || '—' }}</td>
                  <td style="text-align: right"><a class="btn small" [routerLink]="['/requests', tab().key, r.id]">{{ r.can_work ? 'Open' : 'View' }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" [label]="'Pages of ' + noun() + 's'" (prev)="list.prev()" (next)="list.next()" />
    </section>
  `,
  styles:
    LIST_STYLES +
    `
    .request-reference { display: inline-block; white-space: nowrap; }
    .walkin { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-left: auto; font-size: var(--fs-sm); max-width: 100%; }
    .walkin label { color: var(--slate); font-weight: 500; white-space: nowrap; } .walkin select { min-height: var(--ctl-sm); min-width: 0; max-width: 100%; flex: 1 1 12rem; }
  `,
})
export class LiveRequestQueue {
  /** DOKYU-TWO-SERVICES: which Dokyu services are switched off, for the note on requests already filed. */
  protected readonly svc = inject(DokyuServiceState);
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly kind = signal<'dokyu' | 'tulong'>(this.route.snapshot.data['tab'] === 'tulong' ? 'tulong' : 'dokyu');
  protected readonly tab = computed(() => tabByKey(this.kind())!);
  protected readonly sub = computed(() => (this.kind() === 'tulong' ? 'applications' : 'request-queue'));
  protected readonly title = computed(() => (this.kind() === 'tulong' ? 'Applications' : 'Request queue'));
  protected readonly noun = computed(() => (this.kind() === 'tulong' ? 'application' : 'request'));
  protected readonly desc = computed(() => pageFor(this.kind(), this.sub())?.desc ?? 'Requests from residents, oldest first.');
  protected readonly statuses: [string, string][] = [
    ['open', 'Open'],
    ['Submitted', 'Submitted'],
    ['Under Verification', 'Under Verification'],
    ['Under Review', 'Under Review'],
    ['Approved', 'Approved'],
    ['Mark to Release', 'Mark to Release'],
    ['Released', 'Released'],
    ['Rejected', 'Rejected'],
    ['all', 'All'],
  ];
  /** §9: arriving from an overview tile, the list takes its status, service and barangay from the address. */
  private readonly fromOverview = readOverviewQuery(this.route, this.access, this.kind());
  protected readonly undated = undatedNote(this.fromOverview);
  protected readonly status = signal(this.fromOverview.status || 'open');
  /** One service, by its catalogue item (the overview links by service key). */
  protected readonly item = signal('');
  protected readonly mine = signal(false);
  /** Historical imports (Tulong): only past records imported from a file (`?source=Imported` from an import's summary). They are closed, so all statuses show. */
  protected readonly imported = signal(this.kind() === 'tulong' && this.route.snapshot?.queryParamMap?.get('source') === 'Imported');
  protected readonly canImport = computed(() => this.kind() === 'tulong' && canImportTulong(this.access.current()));
  protected toggleImported() {
    const on = !this.imported();
    this.imported.set(on);
    if (on && this.status() === 'open') this.status.set('all');
  }
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  private destroyed = false;
  protected readonly list = new RemoteList<RequestRow>(async (cursor) => {
    const actor = this.access.signedIn(),
      person = this.access.current();
    if (!actor || !canOpenSub(person, this.kind(), this.sub()))
      throw new ApiError(403, 'NO_ACCESS', 'Current request queue access is required');
    const page = await this.api.requests({
      kind: this.kind(),
      status: this.status(),
      q: this.query() || undefined,
      mine: this.mine() ? true : undefined,
      source: this.imported() ? 'Imported' : undefined,
      item: this.item() || undefined,
      barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
      cursor,
      limit: 20,
    });
    if (this.destroyed || actor !== this.access.signedIn() || person !== this.access.current())
      throw new DOMException('Request queue context changed', 'AbortError');
    return page;
  });

  /** Open services this person can file at the counter (Process on the item), from the public catalogue. */
  private readonly catalogue = signal<CatalogItem[]>([]);
  protected readonly pick = signal('');
  protected readonly fileable = computed(() => {
    const me = this.access.current();
    return me
      ? this.catalogue().filter((c) => c.status === 'Published' && c.accepting_requests !== false && can(me, c.kind, c.item, 'Process'))
      : [];
  });
  protected startWalkIn() {
    if (this.pick()) void this.router.navigate(['/services', this.pick(), 'new-request']);
  }

  constructor() {
    void this.svc.load();
    if (this.imported() && this.status() === 'open') this.status.set('all');
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearTimeout(this.timer);
    });
    // A stored status the pills do not list (e.g. Waiting Requirements, from an overview) gets its own pill.
    if (!this.statuses.some((x) => x[0] === this.status()))
      this.statuses.splice(this.statuses.length - 1, 0, [this.status(), this.status()]);
    this.api.catalogue().then(
      (c) => {
        const list = this.kind() === 'tulong' ? c.tulong : c.dokyu;
        this.catalogue.set(list);
        const svc = this.fromOverview.service && list.find((x) => x.key === this.fromOverview.service);
        if (svc) this.item.set(svc.item);
      },
      () => this.catalogue.set([]),
    );
    let lastActor = this.access.signedIn(),
      lastPerson = this.access.current();
    effect(() => {
      const actor = this.access.signedIn(),
        person = this.access.current();
      this.query();
      this.status();
      this.mine();
      this.imported();
      this.item();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => {
        if (actor !== lastActor || person !== lastPerson) {
          clearTimeout(this.timer);
          this.typed.set('');
          this.query.set('');
          this.list.items.set([]);
          this.list.total.set(null);
          this.list.hasNext.set(false);
          this.list.loaded.set(false);
          lastActor = actor;
          lastPerson = person;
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
    return (t === null ? '' : t + ' ' + this.noun() + (t === 1 ? '' : 's')) + (f === 'ALL' ? '' : ' in Brgy. ' + f);
  });
  protected readonly emptyText = computed(() =>
    this.query() || this.mine() || this.imported() || this.item() || this.status() !== 'open' || this.access.scopeFilter() !== 'ALL'
      ? `No ${this.noun()} matches these filters.`
      : `No open ${this.noun()}s. New ones from the app and the counter show up here.`,
  );
  protected date = manilaDate;
  protected tone = requestTone;
}
