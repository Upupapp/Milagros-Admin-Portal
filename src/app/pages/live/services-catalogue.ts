import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AccessService } from '../../core/access';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { ServiceRow, ServicesApi } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { dokyuAdmin, switchedOff } from '../../core/dokyu-scope';
import { LIST_STYLES, ListState } from './live-bits';
import { serviceStatus } from '../../core/status';

/** Dokyu › Services catalogue and Tulong › Programs from the server (API mode). */
@Component({
  selector: 'app-live-services-catalogue',
  imports: [PageFrame, RouterLink, Icon, ListState, FormsModule],
  template: `
    <app-page-frame [tab]="tab()" [active]="sub()" [title]="title()" [desc]="desc()" [live]="true">
      @if (kind() === 'tulong' && canAdd() && !adding()) {
        <button inBanner type="button" class="btn light" (click)="startAdd()"><app-icon name="plus" [size]="16" />Add a program</button>
      }
    </app-page-frame>
    <!-- Ella's relief redesign (21 Dec 2026): a new program starts as a draft with its name, group and office; its page
         then holds the rest (requirements, form) and Publish. A relief allowance can be set once it is published. -->
    @if (adding()) {
      <form class="card stack rise addp" (ngSubmit)="add()" aria-labelledby="addp-h">
        <h2 id="addp-h">Add a program</h2>
        <p class="muted">It is saved as a draft that only staff see. Finish it on its own page, then publish it.</p>
        <div class="addgrid">
          <label>Program name<span class="req" aria-hidden="true">*</span>
            <input name="pname" required minlength="3" maxlength="120" [(ngModel)]="draft.name" placeholder="For example: Typhoon relief packs" />
          </label>
          <label>Group<span class="req" aria-hidden="true">*</span>
            <input name="pgroup" required maxlength="80" list="addp-groups" [(ngModel)]="draft.group" placeholder="Choose or type a group" />
            <datalist id="addp-groups">@for (g of groups(); track g) { <option [value]="g"></option> }</datalist>
          </label>
          <label>Office<span class="req" aria-hidden="true">*</span>
            <select name="poffice" required [(ngModel)]="draft.office">
              <option value="">Choose the office</option>
              @for (o of offices(); track o) { <option [value]="o">{{ o }}</option> }
            </select>
          </label>
          <label class="wide">What it gives · optional
            <textarea name="pdesc" rows="2" maxlength="1000" [(ngModel)]="draft.description"></textarea>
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
        <input type="search" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Name, group or office" />
      </label>
      <div class="segbar" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) { <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button> }
      </div>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="sc-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="sc-h">{{ title() }}</h2>
        <span class="muted">{{ inApp().length }} of {{ inAppTotal() }}</span>
      </div>
      <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" [what]="title().toLowerCase()" [empty]="items().length ? 'Nothing matches these filters.' : 'Nothing in the catalog yet.'" (retry)="load()" />
      @if (rows().length) {
        <div class="scroll-x" tabindex="0" role="region" [attr.aria-label]="title() + ' table; scroll sideways for every column'">
          <table style="min-width: 720px"><caption class="sr-only">{{ title() }}</caption>
            <thead><tr><th>Name</th><th>Group</th><th>Office</th><th>Fee</th><th>Processing</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (s of inApp(); track s.key) {
                <tr>
                  <td><a class="link" [routerLink]="['/services', s.key]">{{ s.name }}</a></td>
                  <td>{{ s.group }}</td>
                  <td>{{ s.office }}</td>
                  <td>{{ s.fee }}</td>
                  <td>{{ s.days }}</td>
                  <td><span class="wrap" style="gap: var(--s-1)"><span [class]="'pill tone-' + label(s)[1]">{{ label(s)[0] }}</span>@if (s.has_draft && s.status !== 'Draft') { <span class="pill tone-slate">Draft changes</span> }</span></td>
                  <td style="text-align: right"><a class="btn small" [routerLink]="['/services', s.key]">{{ s.can_manage ? 'Manage' : 'View' }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      @if (kind() === 'dokyu') {
      } @else if (!canAdd() && items().length) { <p class="muted">Adding a {{ kind() === 'tulong' ? 'program' : 'service' }} needs the Approve action on something in {{ tab().label }}.</p> }
    </section>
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
    `.addgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-3); }
    .addgrid label { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--text); }
    .addgrid .wide { grid-column: 1 / -1; }
    @media (max-width: 900px) { .addgrid { grid-template-columns: minmax(0, 1fr); } }
    .req { color: var(--rose); margin-left: var(--s-0); }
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
  protected readonly loading = signal(false);
  protected readonly error = signal('');

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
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
      await this.router.navigate(['/services', made.key]);
    } catch (e) {
      this.addError.set(describeError(e, { name: 'Program name', group: 'Group', office: 'Office', description: 'What it gives' }));
    } finally {
      this.saving.set(false);
    }
  }

  /** The whole catalogue is one short list, so search and status filter on the page. */
  protected readonly rows = computed(() => {
    const t = this.q().trim().toLowerCase();
    return this.items().filter(
      (s) =>
        (this.status() === 'All' || this.label(s)[0] === this.status()) &&
        (!t || (s.name + ' ' + s.group + ' ' + s.office).toLowerCase().includes(t)),
    );
  });
  /** DOKYU-TWO-SERVICES: Dokyu lists the services in the app first and the switched-off ones in their own group. */
  protected readonly inApp = computed(() => (this.kind() === 'dokyu' ? this.rows().filter((s) => !switchedOff(s)) : this.rows()));
  protected readonly inAppTotal = computed(() =>
    this.kind() === 'dokyu' ? this.items().filter((s) => !switchedOff(s)).length : this.items().length,
  );
  protected readonly off = computed(() => (this.kind() === 'dokyu' ? this.rows().filter((s) => switchedOff(s)) : []));
  protected label(s: ServiceRow): [string, string] {
    return serviceStatus(s.status, this.kind() === 'dokyu' && switchedOff(s));
  }
}
