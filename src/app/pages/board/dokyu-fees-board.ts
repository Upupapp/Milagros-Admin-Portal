import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import type { CatalogService } from '../live/dokyu-catalogue-reference';
import { ListState } from '../live/live-bits';
import { BannerFigure, PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { BOARD_STYLES } from './board-kit';
import { dokyuCatalogue, feeText } from './dokyu-catalogue-data';
import { InfoTip } from '../info-tip';
import { RowOpen } from '../row-open';

/** Where each way to pay happens, in the words the portal uses elsewhere (Payments). */
const METHOD_NOTE: Record<string, string> = { GCash: 'In the app', Maya: 'In the app', Onsite: 'At the office, before release' };

/**
 * FE-01 Dokyu › Fees board (API builds): the published catalogue's fees and ways to pay (`GET /catalog?kind=dokyu`),
 * read-only. A fee changes with a new version of the service, published in the Services catalogue; the panel links
 * there for those who can open it. Owner's drop list: no "Starts on", no fee history, no per-service payment editor.
 * The banner counts the catalogue (the payments list has no week or kind filter).
 */
@Component({
  selector: 'app-dokyu-fees-board',
  imports: [RowOpen, PageFrame, RouterLink, Icon, ListState, Pager, InfoTip],
  template: `
    <app-page-frame [tab]="tab" active="fees" title="Fees" [board]="true" [live]="true" icon="peso" [figures]="figures()"
      desc="Document fees and how residents pay.">
      @if (canPayments()) { <a inBanner class="btn ghost" routerLink="/payments/transactions"><app-icon name="card" [size]="16" />Open Payments</a> }
    </app-page-frame>
    <div class="bsplit">
      <section class="bcard rise d2" aria-labelledby="fe-h" [attr.aria-busy]="cat.loading()">
        <h2 id="fe-h" class="sr-only">Fees by document</h2>
        <div class="bhead">
          <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search documents</span>
            <input type="search" [value]="q()" (input)="q.set($any($event.target).value); page.set(0)" placeholder="Search documents or offices" /></label>
          <app-pager [total]="shown().length" [(page)]="page" label="Pages of documents" />
        </div>
        <app-list-state [loading]="cat.loading()" [error]="cat.error()" [count]="shown().length" what="the catalog" [empty]="q() ? 'Nothing matches this search.' : 'No Dokyu document is published yet.'" (retry)="cat.load()" />
        @if (shown().length) {
          <div class="scroll-x"><table class="blist" style="min-width: 600px"><caption class="sr-only">Fees by document</caption>
            <thead><tr><th>Service</th><th>Fee</th><th>Paid with</th><th>Processing</th></tr></thead>
            <tbody>@for (s of slice().rows; track s.key) {
              <tr [class.on]="s.key === picked()?.key" (click)="cat.selected.set(s.key)" [appRowOpen]="['/services', s.key]">
                <td><button type="button" class="rowpick" [attr.aria-pressed]="s.key === picked()?.key" (click)="cat.selected.set(s.key); $event.stopPropagation()"><span class="t">{{ s.name }}</span>
                  <span class="s">{{ s.office }}@if (s.status === 'Paused') { · Paused }</span></button></td>
                <td class="fee">{{ fee(s) }}</td>
                <td>@if (s.payment.required) { <span class="pills">@for (m of s.payment.methods; track m) { <span class="tag dot tone-green">{{ m }}</span> } @empty { <span class="none">Not recorded</span> }</span> } @else { <span class="none">No payment</span> }</td>
                <td>{{ s.days || 'Not recorded' }}</td>
              </tr>
            }</tbody>
          </table></div>
        }
      </section>
      <aside class="bcard bpanel rise d3" aria-label="Selected document's fee">
        @if (picked(); as s) {
          <span class="bnote">Fee for</span>
          <h2>{{ s.name }}</h2>
          <p class="bnote">{{ s.office }} · {{ s.handledBy === 'barangay' ? 'Barangay' : 'Municipal' }}</p>
          <dl class="kvs">
            <div><dt>Fee@if (!canEdit()) { <app-info about="Fee"><p>Requests already sent keep the fee they started with. A new fee applies to requests sent after the new version is published.</p></app-info> }</dt><dd>{{ fee(s) }}</dd></div>
            <div><dt>Processing time</dt><dd>{{ s.days || 'Not recorded' }}</dd></div>
          </dl>
          <h3 class="bsub">Residents can pay with</h3>
          @if (!s.payment.required) { <p class="bempty">No payment. The document is free.</p> }
          @else if (s.payment.methods.length) {
            <ul class="ways">@for (m of s.payment.methods; track m) { <li><span class="tag dot tone-green">{{ m }}</span><span class="bnote">{{ note(m) }}</span></li> }</ul>
          } @else { <p class="bempty">Not recorded.</p> }
          @if (canEdit()) {
            <div class="bfoot"><a class="btn primary" [routerLink]="['/services', s.key]">Change in Services</a><app-info about="Change in Services"><p>Requests already sent keep the fee they started with. A new fee applies to requests sent after the new version is published.</p></app-info></div>
          }
        } @else {
          <p class="bempty">Select a document to see its fee and how it is paid.</p>
        }
      </aside>
    </div>
  `,
  styles:
    BOARD_STYLES +
    `
    .fee { color: var(--ink); font-weight: 500; }
    .pills { display: inline-flex; flex-wrap: wrap; gap: var(--s-1); }
    .none { color: var(--muted); font-size: var(--fs-xs); }
    .ways { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .ways li { display: flex; align-items: center; gap: var(--s-2); }
  `,
})
export class DokyuFeesBoard {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('dokyu')!;
  protected readonly cat = dokyuCatalogue();
  protected readonly q = signal('');
  protected readonly page = signal(0);
  protected readonly canEdit = computed(() => canOpenSub(this.access.current(), 'dokyu', 'services-catalogue'));
  protected readonly canPayments = computed(() => canOpenSub(this.access.current(), 'payments', 'transactions'));
  protected readonly shown = computed(() => {
    const n = this.q().trim().toLowerCase();
    return n
      ? this.cat.items().filter((s) => [s.name, s.office, s.group].some((v) => (v ?? '').toLowerCase().includes(n)))
      : this.cat.items();
  });
  protected readonly slice = computed(() => pageOf(this.shown(), this.page()));
  protected readonly picked = computed<CatalogService | null>(
    () => this.cat.items().find((s) => s.key === this.cat.selected()) ?? this.shown()[0] ?? null,
  );
  protected readonly figures = computed<BannerFigure[]>(() => {
    const all = this.cat.items(),
      paid = all.filter((s) => s.payment?.required);
    const n = (v: number) => (all.length || (!this.cat.loading() && !this.cat.error()) ? String(v) : '–');
    return [
      { value: n(paid.length), label: 'with a fee' },
      { value: n(all.length - paid.length), label: 'free' },
      {
        value: n(paid.filter((s) => s.payment.methods.some((m) => m === 'GCash' || m === 'Maya')).length),
        label: 'can be paid in the app',
      },
      {
        value: n(paid.filter((s) => s.payment.methods.length > 0 && s.payment.methods.every((m) => m === 'Onsite')).length),
        label: 'onsite only',
      },
    ];
  });
  protected readonly fee = feeText;
  protected note(m: string) {
    return METHOD_NOTE[m] ?? '';
  }
}
