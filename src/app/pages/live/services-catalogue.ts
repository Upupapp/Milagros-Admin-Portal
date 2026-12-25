import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AccessService, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CurrentRound } from '../../core/relief-current-round';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { ServiceRow, ServicesApi } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { dokyuAdmin, switchedOff } from '../../core/dokyu-scope';
import { FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Pager, pageOf } from '../pager';
import { serviceStatus } from '../../core/status';
import { textHas } from '../../core/text-match';

/** Dokyu › Services catalogue and Tulong › Programs from the server (API mode). */
@Component({
  selector: 'app-live-services-catalogue',
  imports: [PageFrame, RouterLink, Icon, ListState, FormsModule, Pager],
  template: `
    <app-page-frame [tab]="tab()" [active]="sub()" [title]="title()" [desc]="desc()" [live]="true">
      @if (kind() === 'tulong' && canAdd() && !adding()) {
        <button inBanner type="button" class="btn light" (click)="startAdd()"><app-icon name="plus" [size]="16" />Add a program</button>
      }
    </app-page-frame>
    @if (added(); as a) {
      <p class="did-note info" role="status">{{ a.name }} is saved as a draft, but its page didn’t open. Don’t add it again. <a [routerLink]="['/services', a.key]">Open {{ a.name }}</a> to finish it.</p>
    }
    <!-- Ella's relief redesign (21 Dec 2026): a new program starts as a draft with its name, group and office; its page
         then holds the rest (requirements, form) and Publish. A relief allowance can be set once it is published. -->
    @if (adding()) {
      <form class="card stack rise addp" (ngSubmit)="add()" aria-labelledby="addp-h">
        <h2 id="addp-h">Add a program</h2>
        <p class="muted">It is saved as a draft that only staff see. Finish it on its own page, then publish it. A program that gives relief goods then gets its allowance on its relief operation, in Relief &amp; logistics › Operations.</p>
        <!-- Ella (22 Dec 2026, "fix this ui"): the shared field look, each red mark beside its label, every box one height.
             Review at 1017 px (22 Dec 2026): two fields a row, so each box is wide enough for its words. -->
        <div class="addgrid">
          <label class="field">Program name<span class="req-mark" aria-hidden="true">*</span>
            <input name="pname" required minlength="3" maxlength="120" [(ngModel)]="draft.name" placeholder="For example: Medicine for senior citizens" />
          </label>
          <label class="field">Group<span class="req-mark" aria-hidden="true">*</span>
            <input name="pgroup" required maxlength="80" list="addp-groups" [(ngModel)]="draft.group" placeholder="Choose or type a group" />
            <datalist id="addp-groups">@for (g of groups(); track g) { <option [value]="g"></option> }</datalist>
          </label>
          <label class="field">Office<span class="req-mark" aria-hidden="true">*</span>
            <select name="poffice" required [(ngModel)]="draft.office">
              <option value="">Choose the office</option>
              @for (o of offices(); track o) { <option [value]="o">{{ o }}</option> }
            </select>
          </label>
          <label class="field">What it gives (Optional)
            <textarea name="pdesc" rows="1" maxlength="1000" [(ngModel)]="draft.description"></textarea>
          </label>
        </div>
        @if (addError()) { <p class="notice bad" role="alert">{{ addError() }}</p> }
        <div class="wrap">
          <button class="btn primary" type="submit" [disabled]="saving() || !addReady()">{{ saving() ? 'Saving…' : 'Save as a draft' }}</button>
          <button class="btn" type="button" [disabled]="saving()" (click)="adding.set(false)">Cancel</button>
        </div>
      </form>
    }
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search {{ title().toLowerCase() }}</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="q()" (input)="setQuery($any($event.target).value)" placeholder="Name, group or office" />
      </label>
      <div class="segbar" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) { <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="setStatus(s)">{{ s }}</button> }
      </div>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="sc-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="sc-h">{{ title() }}</h2>
        <span class="muted">{{ inApp().length }} of {{ inAppTotal() }}</span>
      </div>
      <app-list-state [loading]="loading()" [error]="error()" [count]="listed().length" [what]="title().toLowerCase()" [empty]="items().length ? 'Nothing matches these filters.' : 'Nothing in the catalog yet.'" (retry)="load()" />
      @if (listed().length) {
        <div class="scroll-x" tabindex="0" role="region" [attr.aria-label]="title() + ' table; scroll sideways for every column'">
          <!-- Ella (22 Dec 2026): 720px was wider than the card on her screen and cut off Manage. -->
          <table style="min-width: 560px"><caption class="sr-only">{{ title() }}</caption>
            <!-- Review at 1017 px (22 Dec 2026): the office is a muted line under the name, and the processing time under
                 the fee, so each reads on one line instead of four in a narrow column of its own; ten rows a page. -->
            <thead><tr><th>Name · office</th><th>Group</th><th>Fee · processing</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (s of pageRows(); track s.key) {
                <tr>
                  <td class="nm"><a class="link" [routerLink]="['/services', s.key]">{{ s.name }}</a>@if (s.office) { &ngsp;<small>{{ s.office }}</small> }</td>
                  <td>{{ s.group }}</td>
                  <td class="fp">{{ s.fee }}@if (s.days) { &ngsp;<small>{{ s.days }}</small> }</td>
                  <td><span class="wrap" style="gap: var(--s-1)"><span [class]="'pill tone-' + label(s)[1]">{{ label(s)[0] }}</span>@if (s.has_draft && s.status !== 'Draft') { <span class="pill tone-slate">Draft changes</span> }</span></td>
                  <td class="nw" style="text-align: right"><a class="btn small" [routerLink]="['/services', s.key]">{{ s.can_manage ? 'Manage' : 'View' }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [total]="inApp().length" [(page)]="page" [label]="'Pages of ' + title().toLowerCase()" />
      }
      @if (kind() === 'dokyu') {
      } @else if (!canAdd() && items().length) { <p class="muted">Adding a {{ kind() === 'tulong' ? 'program' : 'service' }} needs the Approve action on something in {{ tab().label }}.</p> }
    </section>
    <!-- Ella (22 Dec 2026): relief goods are run in Relief & logistics, not Tulong, and families ask for them through
         Family relief in the app. They are listed apart here, with the way to their relief page and their program page. -->
    @if (kind() === 'tulong' && relief().length) {
      <section class="card stack rise d3" style="gap: var(--s-2)" aria-labelledby="sc-relief-h">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2 id="sc-relief-h">Relief goods</h2>
          @if (canOpenRelief()) {
            <a class="btn small" routerLink="/sakuna/relief-and-logistics/operations">Open Relief &amp; logistics › Operations</a>
          }
        </div>
        <p class="muted">Families ask for these through Family relief in the app. Their requests, stock and hand-out are in Relief &amp; logistics.</p>
        <div class="scroll-x" tabindex="0" role="region" aria-label="Relief goods table; scroll sideways for every column">
          <table style="min-width: 480px"><caption class="sr-only">Relief goods</caption>
            <thead><tr><th>Name</th><th>Office</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (s of relief(); track s.key) {
                <tr>
                  <td><a class="link" [routerLink]="['/services', s.key]">{{ s.name }}</a></td>
                  <td>{{ s.office }}</td>
                  <td><span [class]="'pill tone-' + label(s)[1]">{{ label(s)[0] }}</span></td>
                  <td class="nw" style="text-align: right"><a class="btn small" [routerLink]="['/services', s.key]">{{ s.can_manage ? 'Program page' : 'View' }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }
    @if (kind() === 'dokyu' && off().length) {
      <section class="card stack rise d3" style="gap: var(--s-2)" aria-labelledby="sc-off-h">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2 id="sc-off-h">Switched off</h2>
          <span class="muted">{{ off().length }}</span>
        </div>
        <p class="muted">Not in the app and closed to new requests. Each keeps its history, and requests already filed stay in the queue.</p>
        <div class="scroll-x" tabindex="0" role="region" aria-label="Switched-off services table; scroll sideways for every column">
          <table style="min-width: 600px"><caption class="sr-only">Switched off</caption>
            <thead><tr><th>Name</th><th>Group</th><th>Office</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (s of off(); track s.key) {
                <tr>
                  <td><a class="link" [routerLink]="['/services', s.key]">{{ s.name }}</a></td>
                  <td>{{ s.group }}</td>
                  <td>{{ s.office }}</td>
                  <td><span class="pill tone-slate">Switched off</span></td>
                  <td style="text-align: right"><a class="btn small" [routerLink]="['/services', s.key]">View</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }
  `,
  styles: [
    LIST_STYLES,
    FIELD_STYLES,
    `/* Review at 1017 px (22 Dec 2026): the form's parts and its buttons keep the normal gaps, not pressed together. */
    .addp { gap: var(--s-3); }
    .addp > .wrap { column-gap: var(--s-2); }
    .addgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); align-items: start; }
    .addgrid .field { row-gap: var(--s-1); color: var(--text); }
    .addgrid .field select { width: 100%; min-height: var(--ctl); font-size: inherit; }
    /* What it gives starts one line high, as the boxes beside it, and grows as it is filled. */
    .addgrid textarea { min-height: var(--ctl); padding: var(--s-2); field-sizing: content; }
    @media (max-width: 700px) { .addgrid { grid-template-columns: minmax(0, 1fr); } }
    td.nm { min-width: 17.5rem; }
    td.fp small { white-space: nowrap; }
    td.nm small, td.fp small { display: block; margin-top: var(--s-0); color: var(--muted); font-size: var(--fs-xs); }
    td.nw { white-space: nowrap; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }`,
  ],
})
export class LiveServicesCatalogue {
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly kind = signal<'dokyu' | 'tulong'>(this.route.snapshot.data['tab'] === 'tulong' ? 'tulong' : 'dokyu');
  protected readonly tab = computed(() => tabByKey(this.kind())!);
  protected readonly sub = computed(() => (this.kind() === 'tulong' ? 'programs' : 'services-catalogue'));
  protected readonly title = computed(() => (this.kind() === 'tulong' ? 'Programs' : 'Services'));
  protected readonly desc = computed(() => pageFor(this.kind(), this.sub())?.desc ?? 'What residents can request in the app.');
  protected readonly statuses =
    this.kind() === 'dokyu' ? ['All', 'Open', 'Paused', 'Draft', 'Switched off'] : ['All', 'Open', 'Paused', 'Draft', 'Archived'];
  protected readonly isAdmin = computed(() => dokyuAdmin(this.access.current()));
  protected readonly status = signal('All');
  protected readonly q = signal('');
  protected readonly items = signal<ServiceRow[]>([]);
  protected readonly canAdd = signal(false);
  private readonly config = inject(API_CONFIG);
  private readonly current = inject(CurrentRound);
  /** Who can open Relief & logistics, where relief goods are run. */
  protected readonly canOpenRelief = computed(() => canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics'));
  /**
   * Relief goods programs (Ella, 22 Dec 2026): Food / Relief Assistance (tulong_food, the app's relief goods program) and
   * any program with a relief allowance, as Relief & logistics › Operations shows them. They are listed apart on Tulong.
   */
  protected readonly reliefKeys = computed(
    () =>
      new Set(
        this.kind() === 'tulong'
          ? [
              'tulong_food',
              ...this.current
                .summaries()
                .filter((r) => r.hasRule)
                .map((r) => r.key),
            ]
          : [],
      ),
  );
  protected readonly loading = signal(false);
  protected readonly error = signal('');

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    // The relief allowances are read once a session (shared with Relief & logistics), only by someone who can open it.
    effect(() => {
      if (this.kind() === 'tulong' && this.config.mode === 'api' && this.canOpenRelief()) untracked(() => void this.current.load());
    });
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.services(this.kind());
      this.items.set(r.items);
      this.canAdd.set(r.can_add);
    } catch (e) {
      this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }

  /** Add a program (Tulong): name, group and office; the server fills the rest and keeps it a draft. */
  protected readonly adding = signal(false);
  protected readonly saving = signal(false);
  protected readonly addError = signal('');
  /** Saved, but its page didn't open (weak line, new version): said here, with the way to it, so it isn't added twice. */
  protected readonly added = signal<{ key: string; name: string } | null>(null);
  protected draft = { name: '', group: '', office: '', description: '' };
  /** Groups and offices the programs already use: the app's own groups and the LGU's office names. */
  protected readonly groups = computed(() =>
    [
      ...new Set(
        this.items()
          .map((s) => s.group)
          .filter(Boolean),
      ),
    ].sort(),
  );
  protected readonly offices = computed(() =>
    [
      ...new Set(
        this.items()
          .map((s) => s.office)
          .filter(Boolean),
      ),
    ].sort(),
  );
  protected addReady() {
    return this.draft.name.trim().length >= 3 && !!this.draft.group.trim() && !!this.draft.office;
  }
  protected startAdd() {
    this.draft = { name: '', group: '', office: '', description: '' };
    this.addError.set('');
    this.added.set(null);
    this.adding.set(true);
  }
  async add() {
    if (this.saving() || !this.addReady()) return;
    this.saving.set(true);
    this.addError.set('');
    try {
      const d = this.draft;
      const made = await this.api.create('tulong', {
        name: d.name.trim(),
        group: d.group.trim(),
        office: d.office,
        description: d.description.trim(),
      });
      this.adding.set(false);
      // Its own step: the program is saved by now, so a page that doesn't open is not a failed save.
      if (await this.router.navigate(['/services', made.key]).catch(() => false)) return;
      this.added.set({ key: made.key, name: d.name.trim() });
      void this.load();
    } catch (e) {
      this.addError.set(describeError(e, { name: 'Program name', group: 'Group', office: 'Office', description: 'What it gives' }));
    } finally {
      this.saving.set(false);
    }
  }

  /** Ten rows a page (STYLE.md); a new search or status starts at the first page. */
  protected readonly page = signal(0);
  protected readonly pageRows = computed(() => pageOf(this.inApp(), this.page()).rows);
  protected setQuery(q: string) {
    this.q.set(q);
    this.page.set(0);
  }
  protected setStatus(s: string) {
    this.status.set(s);
    this.page.set(0);
  }
  /** The whole catalogue is one short list, so search and status filter on the page. */
  protected readonly rows = computed(() => {
    return this.items().filter(
      (s) => (this.status() === 'All' || this.label(s)[0] === this.status()) && textHas(s.name + ' ' + s.group + ' ' + s.office, this.q()),
    );
  });
  /** DOKYU-TWO-SERVICES: Dokyu lists the services in the app first and the switched-off ones in their own group. */
  protected readonly inApp = computed(() =>
    this.kind() === 'dokyu' ? this.rows().filter((s) => !switchedOff(s)) : this.rows().filter((s) => !this.reliefKeys().has(s.key)),
  );
  protected readonly inAppTotal = computed(() =>
    this.kind() === 'dokyu'
      ? this.items().filter((s) => !switchedOff(s)).length
      : this.items().filter((s) => !this.reliefKeys().has(s.key)).length,
  );
  /** What the main table and its count go by: on Tulong, the programs that are not relief goods. */
  protected readonly listed = computed(() => (this.kind() === 'tulong' ? this.inApp() : this.rows()));
  /** Tulong: the relief goods programs, listed apart (see reliefKeys). */
  protected readonly relief = computed(() => (this.kind() === 'tulong' ? this.rows().filter((s) => this.reliefKeys().has(s.key)) : []));
  protected readonly off = computed(() => (this.kind() === 'dokyu' ? this.rows().filter((s) => switchedOff(s)) : []));
  protected label(s: ServiceRow): [string, string] {
    return serviceStatus(s.status, this.kind() === 'dokyu' && switchedOff(s));
  }
}
