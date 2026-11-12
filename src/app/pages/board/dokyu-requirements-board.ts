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
import { PhoneFrame } from './phone-frame';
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
  imports: [PageFrame, RouterLink, Icon, ListState, Pager, PhoneFrame],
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
          <!-- FE-02: a copy of the app's request form (Milagros-Mobile shared/new_request_screen.dart): the service name in
               the app bar, the Process card, Purpose, Requirements with one upload box each, and the app's own button. -->
          <app-phone-frame [title]="s.name" [label]="'The ' + s.name + ' request form in the app, with its ' + count(s)">
            @if (process(s).length) {
              <div class="pcard"><span class="ph"><app-icon name="clock" [size]="14" />Process</span>
                <span class="steps">@for (p of process(s); track $index) { <span class="step"><i>{{ $index + 1 }}</i>{{ p }}</span> }</span></div>
            }
            <span class="flabel">Purpose</span>
            <span class="finput">e.g. Employment requirement, medical assistance for hospital bill...</span>
            <b class="rh">Requirements</b>
            <span class="rsub">Attach a document for each requirement below.</span>
            @for (r of s.requirements_detail; track r.label) {
              <span class="rl">{{ r.label }}@if (!r.mandatory || optionalWording(r.label)) { <em>Optional</em> }</span>
              @if (staffHandled(r.label)) {
                <span class="staff"><app-icon name="info" [size]="14" />Handled by our staff during processing — no document to upload here.</span>
              } @else {
                <span class="up"><app-icon name="doc" [size]="18" />Upload {{ r.label }}</span>
              }
            }
            <span class="go">{{ s.fee !== 'Free' ? 'Continue to Payment' : 'Submit Request' }}<app-icon [name]="s.fee !== 'Free' ? 'arrow' : 'send'" [size]="14" /></span>
          </app-phone-frame>
          <p class="cap">The app's request form. Services the app gives their own form questions open its step-by-step form instead, with the same Requirements step.</p>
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
    .pcard { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); }
    .ph { display: inline-flex; align-items: center; gap: var(--s-1); font-weight: 600; color: var(--ink); } .ph app-icon { color: var(--brand); }
    .steps { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .step { display: inline-flex; align-items: center; gap: var(--s-1); padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-2xs); font-weight: 500; }
    .step i { width: var(--s-4); height: var(--s-4); border-radius: 50%; display: grid; place-items: center; background: var(--brand); color: var(--white); font-style: normal; font-size: var(--fs-3xs); font-weight: 600; }
    .flabel { margin-top: var(--s-1); font-weight: 500; color: var(--ink); }
    .finput { min-height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--muted); }
    .rh { margin-top: var(--s-2); font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
    .rsub { color: var(--muted); }
    .rl { display: flex; align-items: center; gap: var(--s-1); font-weight: 600; color: var(--ink); }
    .rl em { padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--slate-50); color: var(--muted); font-style: normal; font-size: var(--fs-3xs); font-weight: 600; }
    .up { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); padding: var(--s-4) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--brand-200); background: var(--brand-50); color: var(--brand); font-weight: 600; text-align: center; }
    .staff { display: flex; align-items: flex-start; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--paper); color: var(--muted); line-height: 1.35; }
    .staff app-icon { flex: none; }
    .go { margin-top: var(--s-3); min-height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand); color: var(--white); font-weight: 500; display: flex; align-items: center; justify-content: center; gap: var(--s-2); }
    .cap { font-size: var(--fs-xs); color: var(--muted); text-align: center; }
  `,
})
export class DokyuRequirementsBoard {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('dokyu')!;
  protected readonly cat = dokyuCatalogue();
  /** The app's rule for a requirement residents never upload a file for (requirement_document_type.dart). */
  protected staffHandled(label: string) {
    return /brief interview|case study|case assessment|details of the record being requested/i.test(label);
  }
  /** The app's rule for a requirement it marks Optional by its wording, on top of the catalogue's flag. */
  protected optionalWording(label: string) {
    return /if applicable|if available|if any/i.test(label);
  }
  /** The service's process steps, as the catalogue sends them to the app (`process`). */
  protected process(s: CatalogService): string[] {
    const p = (s as CatalogService & { process?: unknown }).process;
    return Array.isArray(p) ? p.map(String) : [];
  }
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
