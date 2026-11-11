import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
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

const PAGE = 8;

/**
 * FE-01 Dokyu › Requirements & forms board (API builds): the published catalogue (`GET /catalog?kind=dokyu`), read-only.
 * A searchable list of services, the selected service's requirements (`requirements_detail`, required or optional),
 * and the same list as residents see it in the app. A requirement changes with a new version of the service, published
 * in the Services catalogue, which the board links to for those who can open it. The catalogue has no downloadable
 * forms, so that block of the design is left out.
 */
@Component({
  selector: 'app-dokyu-requirements-board',
  imports: [PageFrame, RouterLink, Icon, ListState, Pager],
  template: `
    <app-page-frame [tab]="tab" active="requirements-and-forms" title="Requirements & forms" [board]="true" [live]="true" icon="check" [figures]="figures()"
      desc="What residents must send with each request. Residents see this list in the app before they apply, so they can prepare everything at once." />
    <div class="three">
      <section class="bcard rise d2" aria-labelledby="rf-list-h" [attr.aria-busy]="cat.loading()">
        <h2 id="rf-list-h" class="sr-only">Services</h2>
        <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search services</span>
          <input type="search" [value]="q()" (input)="q.set($any($event.target).value); page.set(0)" placeholder="Search services" /></label>
        <app-list-state [loading]="cat.loading()" [error]="cat.error()" [count]="shown().length" what="the catalogue" [empty]="q() ? 'Nothing matches this search.' : 'No Dokyu document is published yet.'" (retry)="cat.load()" />
        @if (shown().length) {
          <ul class="svc">@for (s of slice().rows; track s.key) {
            <li><button type="button" [class.on]="s.key === picked()?.key" [attr.aria-pressed]="s.key === picked()?.key" (click)="cat.selected.set(s.key)">
              <span class="t">{{ s.name }}</span><span class="n">{{ s.requirements_detail.length }} {{ s.requirements_detail.length === 1 ? 'item' : 'items' }}</span></button></li>
          }</ul>
          <app-pager [total]="shown().length" [size]="pageSize" [(page)]="page" label="Pages of services" />
        }
      </section>
      <section class="bcard rise d2" aria-labelledby="rf-h">
        @if (picked(); as s) {
          <div class="bhead"><h2 id="rf-h">{{ s.name }}</h2><span class="bnote">{{ count(s) }}</span></div>
          @if (s.status === 'Paused') { <p class="bnote">Paused: the app shows it as closed and takes no new requests.</p> }
          @if (s.requirements_detail.length) {
            <ul class="reqs">@for (r of s.requirements_detail; track r.label) {
              <li><span class="ic" aria-hidden="true"><app-icon name="doc" [size]="16" /></span>
                <span class="t">{{ r.label }}</span>
                <span [class]="'tag dot ' + (r.mandatory ? 'tone-green' : 'tone-slate')">{{ r.mandatory ? 'Required' : 'Optional' }}</span></li>
            }</ul>
          } @else { <p class="bempty">No requirements listed. Residents fill everything in the app.</p> }
          <p class="warn">Changing a requirement does not affect requests already sent. Only new requests follow the new list.</p>
          @if (canEdit()) {
            <div class="bfoot"><a class="btn" [routerLink]="['/services', s.key]">Change in Services catalogue</a>
              <span class="bnote">Publish a new version of the service to change its requirements.</span></div>
          }
        } @else {
          <h2 id="rf-h" class="sr-only">Requirements</h2>
          <p class="bempty">Select a service to see its requirements.</p>
        }
      </section>
      <aside class="bcard rise d3" aria-labelledby="rf-ph-h">
        <h2 id="rf-ph-h" class="bsub">What residents see</h2>
        @if (picked(); as s) {
          <div class="phone" role="img" [attr.aria-label]="'The ' + s.name + ' screen in the app, with its ' + count(s)">
            <div class="screen" aria-hidden="true">
              <div class="top"><span class="crumb">Dokyu · Request a document</span><b>{{ s.name }}</b>
                <span class="meta">{{ fee(s) }} · {{ s.days || 'Not recorded' }} · {{ s.requirements_detail.length }} {{ s.requirements_detail.length === 1 ? 'requirement' : 'requirements' }}</span></div>
              <div class="body">
                @if (s.requirements_detail.length) {
                  <span class="h">Requirements</span>
                  @for (r of s.requirements_detail; track r.label) {
                    <span class="item"><span class="box"></span><span><span class="l">{{ r.label }}</span><span class="d">{{ r.mandatory ? 'Required' : 'Optional' }}</span></span></span>
                  }
                }
                <span class="start">Start request</span>
              </div>
            </div>
          </div>
        } @else { <p class="bempty">Select a service to preview it.</p> }
      </aside>
    </div>
    <p class="bnote">From the published catalogue, the same one the app shows residents.</p>
  `,
  styles: BOARD_STYLES + `
    .three { display: grid; grid-template-columns: minmax(240px, 300px) minmax(0, 1fr) minmax(280px, 330px); gap: var(--s-4); align-items: start; }
    @media (max-width: 1240px) { .three { grid-template-columns: minmax(220px, 280px) minmax(0, 1fr); } .three > aside { grid-column: 1 / -1; } }
    @media (max-width: 760px) { .three { grid-template-columns: minmax(0, 1fr); } }
    .bsearch { flex: none; }
    .svc { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .svc button { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-2); border: 0; border-left: 3px solid transparent; border-top: 1px solid var(--line); background: transparent; text-align: left; cursor: pointer; font: inherit; }
    .svc button.on { background: var(--brand-50); border-left-color: var(--brand); }
    .svc .t { color: var(--ink); font-size: var(--fs-sm); font-weight: 500; }
    .svc .n { color: var(--muted); font-size: var(--fs-xs); white-space: nowrap; }
    .bhead h2 { font-size: var(--fs-lg); }
    .reqs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .reqs li { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); }
    .reqs .t { flex: 1 1 auto; min-width: 0; color: var(--ink); font-size: var(--fs-md); font-weight: 500; }
    .ic { flex: none; width: 32px; height: 32px; border-radius: var(--r-md); display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .warn { padding: var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .phone { align-self: center; width: min(100%, 270px); padding: var(--s-2); border-radius: var(--r-phone); background: var(--ink); }
    .screen { border-radius: var(--r-phone-in); overflow: hidden; background: var(--paper); display: flex; flex-direction: column; min-height: 440px; }
    .top { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-8) var(--s-4) var(--s-3); background: var(--brand); color: var(--white); }
    .top b { font-size: var(--fs-md); font-weight: 600; }
    .crumb, .meta { font-size: var(--fs-2xs); opacity: .9; }
    .body { flex: 1 1 auto; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-3) var(--s-6); }
    .h { font-size: var(--fs-xs); font-weight: 500; color: var(--ink); }
    .item { display: flex; gap: var(--s-2); align-items: flex-start; padding: var(--s-2); border-radius: var(--r-md); background: var(--white); }
    .box { flex: none; width: 14px; height: 14px; margin-top: var(--s-0); border-radius: var(--r-sm); border: 2px solid var(--brand-300); }
    .item .l { display: block; font-size: var(--fs-xs); font-weight: 500; color: var(--ink); }
    .item .d { display: block; font-size: var(--fs-2xs); color: var(--muted); }
    .start { margin-top: auto; padding: var(--s-2); border-radius: var(--r-pill); background: var(--brand); color: var(--white); font-size: var(--fs-xs); font-weight: 500; text-align: center; }
  `,
})
export class DokyuRequirementsBoard {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('dokyu')!;
  protected readonly cat = dokyuCatalogue();
  protected readonly pageSize = PAGE;
  protected readonly q = signal('');
  protected readonly page = signal(0);
  protected readonly canEdit = computed(() => canOpenSub(this.access.current(), 'dokyu', 'services-catalogue'));
  protected readonly shown = computed(() => {
    const n = this.q().trim().toLowerCase();
    return n ? this.cat.items().filter((s) => [s.name, s.office, s.group].some((v) => (v ?? '').toLowerCase().includes(n))) : this.cat.items();
  });
  protected readonly slice = computed(() => pageOf(this.shown(), this.page(), PAGE));
  protected readonly picked = computed<CatalogService | null>(() => this.cat.items().find((s) => s.key === this.cat.selected()) ?? this.shown()[0] ?? null);
  protected readonly figures = computed<BannerFigure[]>(() => {
    const all = this.cat.items(), reqs = all.flatMap((s) => s.requirements_detail ?? []);
    const n = (v: number) => (all.length || !this.cat.loading() && !this.cat.error() ? String(v) : '–');
    return [
      { value: n(all.length), label: 'services' },
      { value: n(reqs.length), label: 'requirements' },
      { value: n(reqs.filter((r) => r.mandatory).length), label: 'required' },
      { value: n(reqs.filter((r) => !r.mandatory).length), label: 'optional' },
    ];
  });

  constructor() {
    // The page of the list follows the picked service when it was named in the address.
    effect(() => {
      const key = this.cat.selected(), at = this.shown().findIndex((s) => s.key === key);
      if (at >= 0) untracked(() => this.page.set(Math.floor(at / PAGE)));
    });
  }

  protected count(s: CatalogService) {
    const all = s.requirements_detail.length, req = s.requirements_detail.filter((r) => r.mandatory).length;
    return all + (all === 1 ? ' requirement' : ' requirements') + ' · ' + req + ' required';
  }
  protected readonly fee = feeText;
}
