import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { LIST_STYLES, ListState } from './live-bits';

/** The parts of a published service (`GET /catalog`, public) these two pages read. */
export interface CatalogService {
  key: string;
  name: string;
  office: string;
  group: string;
  item: string;
  fee: string;
  days: string;
  handledBy: 'barangay' | 'lgu';
  status: 'Published' | 'Paused';
  requirements_detail: { label: string; mandatory: boolean }[];
  payment: { required: boolean; amount: number | null; methods: string[] };
}

/**
 * Dokyu › Fees and Dokyu › Requirements & forms in API builds (E2E2-04): the live published catalogue
 * (`GET /catalog?kind=dokyu`), the same one the app shows residents, read-only. Fees and requirements are changed in
 * the Services catalogue (a new version of the service), so these pages lead there and never keep their own copy.
 */
@Component({
  selector: 'app-live-dokyu-catalogue-reference',
  imports: [PageFrame, ListState, Pager, Icon, RouterLink],
  template: `
    <app-page-frame [tab]="tab" [active]="view === 'fees' ? 'fees' : 'requirements-and-forms'" [title]="view === 'fees' ? 'Fees' : 'Requirements & forms'" [live]="true"
      [desc]="view === 'fees' ? 'What each Dokyu document costs and how it is paid, as residents see it in the app.' : 'What residents must bring or upload for each Dokyu document, as they see it in the app.'" />
    <div class="toolbar rise">
      <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search documents</span>
        <input type="search" placeholder="Search documents or offices" [value]="q()" (input)="q.set($any($event.target).value); page.set(0)" /></label>
      <span class="muted">From the published catalogue.@if (canEdit()) { To change a fee or a requirement, publish a new version in <a routerLink="/dokyu/services-catalogue">Services catalogue</a>. }</span>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="cr-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="cr-h">{{ view === 'fees' ? 'Fees by document' : 'Requirements by document' }}</h2>
        <span class="muted">{{ shown().length }} {{ shown().length === 1 ? 'document' : 'documents' }}</span>
      </div>
      <app-list-state [loading]="loading()" [error]="error()" [count]="shown().length" what="the catalogue" [empty]="q() ? 'Nothing matches this search.' : 'No Dokyu document is published yet.'" (retry)="load()" />
      @if (shown().length) {
        @if (view === 'fees') {
          <div class="scroll-x"><table style="min-width: 640px"><caption class="sr-only">{{ view === 'fees' ? 'Fees by document' : 'Requirements by document' }}</caption>
            <thead><tr><th>Document</th><th>Office</th><th>Fee</th><th>How to pay</th><th>Processing time</th></tr></thead>
            <tbody>@for (s of slice().rows; track s.key) {
              <tr>
                <td><span class="title">{{ s.name }}</span>@if (s.status === 'Paused') { <span class="muted">Paused: not taking requests</span> }</td>
                <td>{{ s.office }}<span class="muted">{{ s.handledBy === 'barangay' ? 'Barangay' : 'Municipal' }}</span></td>
                <td>{{ s.payment.required ? s.fee : 'Free' }}</td>
                <td>{{ s.payment.required ? (s.payment.methods.join(', ') || 'Not recorded') : 'No payment' }}</td>
                <td>{{ s.days || 'Not recorded' }}</td>
              </tr>
            }</tbody>
          </table></div>
        } @else {
          <ul class="reqs">@for (s of slice().rows; track s.key) {
            <li>
              <div class="wrap" style="justify-content: space-between; gap: var(--s-2)"><b>{{ s.name }}</b><span class="muted">{{ s.office }}</span></div>
              @if (s.requirements_detail.length) {
                <ul class="plain">@for (r of s.requirements_detail; track r.label) { <li>{{ r.label }}@if (!r.mandatory) { <span class="muted"> (optional)</span> }</li> }</ul>
              } @else { <p class="muted">No requirements listed.</p> }
            </li>
          }</ul>
        }
        <app-pager [total]="shown().length" [(page)]="page" label="Pages of documents" />
      }
    </section>
  `,
  styles:
    LIST_STYLES +
    `.title { display: block; color: var(--ink); } td .muted { display: block; }
    .reqs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .reqs > li { padding: var(--s-2) 0; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: var(--s-1); }
    .reqs b { font-weight: 500; color: var(--ink); font-size: var(--fs-sm); }
    .plain { margin: 0; padding-left: var(--s-4); font-size: var(--fs-sm); color: var(--text); }`,
})
export class LiveDokyuCatalogueReference {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('dokyu')!;
  readonly view = inject(ActivatedRoute).snapshot.data['view'] as 'fees' | 'requirements';
  readonly items = signal<CatalogService[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly q = signal('');
  readonly page = signal(0);
  readonly canEdit = computed(() => canOpenSub(this.access.current(), 'dokyu', 'services-catalogue'));
  readonly shown = computed(() => {
    const n = this.q().trim().toLowerCase();
    return n ? this.items().filter((s) => [s.name, s.office, s.group].some((v) => v.toLowerCase().includes(n))) : this.items();
  });
  readonly slice = computed(() => pageOf(this.shown(), this.page()));
  private abort: AbortController | null = null;

  constructor() {
    void this.load();
    inject(DestroyRef).onDestroy(() => this.abort?.abort());
  }

  async load() {
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    this.error.set('');
    try {
      // A 304 (the browser's cached copy is current) comes back empty: keep what is shown.
      const r = await this.api.get<{ dokyu: CatalogService[] } | undefined>('/catalog', {
        query: { kind: 'dokyu' },
        anonymous: true,
        signal: abort.signal,
      });
      if (r?.dokyu) this.items.set([...r.dokyu].sort((a, b) => a.name.localeCompare(b.name)));
    } catch (e) {
      if (abort.signal.aborted) return;
      this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      if (!abort.signal.aborted) this.loading.set(false);
    }
  }
}
