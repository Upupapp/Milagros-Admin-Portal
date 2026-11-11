import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { ServiceRow, ServicesApi } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { DOKYU_PUBLISH_RULE, dokyuAdmin, switchedOff } from '../../core/dokyu-scope';
import { LIST_STYLES, ListState } from './live-bits';

/** What the catalogue calls each server status (residents see Open or Closed in the app). */
export const SERVICE_STATUS: Record<string, [string, string]> = {
  Published: ['Open', 'green'], Paused: ['Paused', 'gold'], Draft: ['Draft', 'slate'], Archived: ['Archived', 'rose'],
};

/** Dokyu › Services catalogue and Tulong › Programs from the server (API mode). */
@Component({
  selector: 'app-live-services-catalogue',
  imports: [PageFrame, RouterLink, Icon, ListState],
  template: `
    <app-page-frame [tab]="tab()" [active]="sub()" [title]="title()" [desc]="desc()" [live]="true" />
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search {{ title().toLowerCase() }}</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Name, group or office" />
      </label>
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) { <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }}</button> }
      </div>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="sc-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="sc-h">{{ title() }}</h2>
        <span class="muted">{{ inApp().length }} of {{ inAppTotal() }}</span>
      </div>
      <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" [what]="title().toLowerCase()" [empty]="items().length ? 'Nothing matches these filters.' : 'Nothing in the catalogue yet.'" (retry)="load()" />
      @if (rows().length) {
        <div class="scroll-x" tabindex="0" role="region" [attr.aria-label]="title() + ' table; scroll sideways for every column'">
          <table style="min-width: 720px">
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
        @if (!isAdmin() && items().length) { <p class="muted">Only the Super Admin can add a Dokyu service, copy one or switch one back on. {{ publishRule }}</p> }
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
          <table style="min-width: 600px">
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
  styles: LIST_STYLES,
})
export class LiveServicesCatalogue {
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly route = inject(ActivatedRoute);
  protected readonly kind = signal<'dokyu' | 'tulong'>(this.route.snapshot.data['tab'] === 'tulong' ? 'tulong' : 'dokyu');
  protected readonly tab = computed(() => tabByKey(this.kind())!);
  protected readonly sub = computed(() => (this.kind() === 'tulong' ? 'programs' : 'services-catalogue'));
  protected readonly title = computed(() => (this.kind() === 'tulong' ? 'Programs' : 'Services catalogue'));
  protected readonly desc = computed(() => pageFor(this.kind(), this.sub())?.desc ?? 'What residents can request in the app.');
  protected readonly statuses = this.kind() === 'dokyu' ? ['All', 'Open', 'Paused', 'Draft', 'Switched off'] : ['All', 'Open', 'Paused', 'Draft', 'Archived'];
  protected readonly isAdmin = computed(() => dokyuAdmin(this.access.current()));
  protected readonly publishRule = DOKYU_PUBLISH_RULE;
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

  /** The whole catalogue is one short list, so search and status filter on the page. */
  protected readonly rows = computed(() => {
    const t = this.q().trim().toLowerCase();
    return this.items().filter((s) => (this.status() === 'All' || this.label(s)[0] === this.status()) && (!t || (s.name + ' ' + s.group + ' ' + s.office).toLowerCase().includes(t)));
  });
  /** DOKYU-TWO-SERVICES: Dokyu lists the services in the app first and the switched-off ones in their own group. */
  protected readonly inApp = computed(() => (this.kind() === 'dokyu' ? this.rows().filter((s) => !switchedOff(s)) : this.rows()));
  protected readonly inAppTotal = computed(() => (this.kind() === 'dokyu' ? this.items().filter((s) => !switchedOff(s)).length : this.items().length));
  protected readonly off = computed(() => (this.kind() === 'dokyu' ? this.rows().filter((s) => switchedOff(s)) : []));
  protected label(s: ServiceRow): [string, string] {
    if (this.kind() === 'dokyu' && switchedOff(s)) return ['Switched off', 'slate'];
    return SERVICE_STATUS[s.status] ?? [s.status, 'slate'];
  }
}
