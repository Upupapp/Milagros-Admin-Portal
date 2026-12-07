import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { LIST_STYLES, ListState } from './live-bits';

/** The parts of a published service (`GET /catalog`, public) the Fees pages read. */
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
 * Dokyu › Fees from the live published catalogue (E2E2-04: `GET /catalog?kind=dokyu`), the same one the app shows
 * residents, read-only. A fee is changed on Services (a new version of the service), so this list leads there and never
 * keeps its own copy. Requirements are the Requirements tab of Services (owner, 7 Dec 2026).
 */
@Component({
  selector: 'app-live-dokyu-catalogue-reference',
  imports: [PageFrame, ListState, Pager, Icon, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="fees" title="Fees" [live]="true"
      desc="What each Dokyu document costs and how it is paid, as residents see it in the app." />
    <div class="toolbar rise">
      <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search documents</span>
        <input type="search" placeholder="Search documents or offices" [value]="q()" (input)="q.set($any($event.target).value); page.set(0)" /></label>
      <span class="muted">From the published catalog.@if (canEdit()) { To change a fee, publish a new version in <a routerLink="/dokyu/services-catalogue">Services</a>. }</span>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="cr-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="cr-h">Fees by document</h2>
        <span class="muted">{{ shown().length }} {{ shown().length === 1 ? 'document' : 'documents' }}</span>
      </div>
      <app-list-state [loading]="loading()" [error]="error()" [count]="shown().length" what="the catalog" [empty]="q() ? 'Nothing matches this search.' : 'No Dokyu document is published yet.'" (retry)="load()" />
      @if (shown().length) {
        <div class="scroll-x"><table style="min-width: 640px"><caption class="sr-only">Fees by document</caption>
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
        <app-pager [total]="shown().length" [(page)]="page" label="Pages of documents" />
      }
    </section>
  `,
  styles: LIST_STYLES + `.title { display: block; color: var(--ink); } td .muted { display: block; }`,
})
export class LiveDokyuCatalogueReference {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('dokyu')!;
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
