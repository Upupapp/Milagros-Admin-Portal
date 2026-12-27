import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { switchedOff } from '../../core/dokyu-scope';
import { displayLabel } from '../../core/display-text';
import { tabByKey } from '../../core/nav';
import { CatalogItem, ServiceRow, ServicesApi, isConflict, sampleOnce } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { ConfirmDialog, ListState } from '../live/live-bits';
import { publishProblem } from '../live/service-page';
import { BannerFigure, PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { PhoneFrame } from './phone-frame';
import { serviceStatus } from '../../core/status';
import { textHas } from '../../core/text-match';
import { RowOpen } from '../row-open';

/** The words of the app's request form (Milagros-Mobile 7d3d868, lib/l10n/app_en.arb and requirement_uploader.dart). */
export const DOKYU_FORM_WORDS = {
  purpose: 'Purpose (required)',
  hintRecord: 'e.g. For school enrollment. Record of: full name, date and place of birth',
  hintDokyu: 'e.g. For employment',
  requirements: 'Requirements',
  optional: 'Optional',
  staffHandled: 'Handled by our staff during processing — no document to upload here.',
  submitRequest: 'Submit request',
  continueToPayment: 'Continue to payment',
} as const;

/**
 * The app's Dokyu services, by the key it knows them by (lib/services/mock_catalog.dart at 7d3d868). The app lays the
 * server's catalogue over its own list (matching the key or the server's mobile_key), so a service it does not list has
 * no request screen in the app. One with a formSpec opens the step-by-step form (service_request_wizard_screen.dart);
 * the rest open the one-page request form this page draws. Update with the app.
 */
const APP_DOKYU_FORM = new Set(['dokyu_cedula', 'dokyu_business_new', 'dokyu_rpt', 'mcro_live_birth', 'mcro_death_certificate']);
const APP_DOKYU_WIZARD = new Set([
  'dokyu_barangay_clearance',
  'dokyu_residency',
  'dokyu_indigency',
  'dokyu_barangay_business_clearance',
  'dokyu_barangay_certification',
  'dokyu_first_time_jobseeker',
  'dokyu_senior_citizen_id',
  'dokyu_marriage_license',
  'dokyu_marriage_certificate_copy',
  'dokyu_delayed_birth_registration',
  'dokyu_delayed_death_registration',
  'dokyu_fetal_death',
  'dokyu_barangay_cert_late_birth',
  'dokyu_barangay_cert_death',
  'dokyu_pet_registration',
  'dokyu_locational_clearance',
]);
/** Which screen the app opens for a Dokyu service: the one-page form, the step-by-step form, or none. */
export function appScreenFor(key: string, mobileKey?: string | null): 'form' | 'wizard' | 'none' {
  const keys = [key, mobileKey].filter((k): k is string => !!k);
  if (keys.some((k) => APP_DOKYU_WIZARD.has(k))) return 'wizard';
  if (keys.some((k) => APP_DOKYU_FORM.has(k))) return 'form';
  return 'none';
}

/** A row of `GET /staff/services`; the server also sends the row's `version` (sent back with a pause or resume). */
type Row = ServiceRow & { version?: number };
/** The public catalogue's copy of a published or paused service (what residents see). */
type Public = CatalogItem & {
  description?: string;
  office?: string;
  handledBy?: 'barangay' | 'lgu';
  fee?: string;
  process?: unknown;
  payment?: { required: boolean; amount: number | null; methods: string[] };
  output?: { pickup?: string };
};
/** The panel's tabs; the address names all but the first (`?tab=requirements`, `?tab=preview`). */
type View = 'details' | 'requirements' | 'preview';
const VIEWS: View[] = ['details', 'requirements', 'preview'];
const asView = (v: string | null | undefined): View => (VIEWS.includes(v as View) ? (v as View) : 'details');
type Move = 'pause' | 'resume';
/** The service page's words for the same two moves (live/service-page.ts), so both places ask the same question. */
const MOVES: Record<Move, { label: string; title: string; body: string; done: string }> = {
  pause: {
    label: 'Pause new requests',
    title: 'Pause new requests?',
    body: 'The app shows it as closed and takes no new requests. Requests already filed carry on as usual.',
    done: 'Paused. The app no longer takes new requests for it.',
  },
  resume: {
    label: 'Resume',
    title: 'Resume new requests?',
    body: 'Residents can request it in the app again.',
    done: 'Resumed. Residents can request it again.',
  },
};
const STATUSES = ['Any status', 'Open', 'Paused', 'Draft'];

/**
 * FE-01 Dokyu › Services (the Services catalogue sub function, API builds). Owner, 7 Dec 2026: Services catalogue and
 * Requirements & forms are one page. The services are the server's (`GET /staff/services?kind=dokyu`), with what
 * residents see from the public catalogue (`GET /catalog`) and, for someone with the Request queue, each service's open
 * requests (`GET /staff/requests?status=open&item=…`, the server's total). The panel has three tabs: Details, the
 * Requirements residents send, and What residents see (the app's request screen). The service and the tab are in the
 * address (`?service=<key>&tab=requirements|preview`). Pausing and resuming ask first and send the version read; every
 * other change (edit, publish, switch off or back on, copy) stays on the service's own page, which the panel opens.
 * There is no Add a service here: the service builder has no server version yet, so an API build does not show it
 * (owner, 23 Nov 2026; PENDING.md items 1 and 10).
 */
@Component({
  selector: 'app-dokyu-catalogue-board',
  imports: [RowOpen, PageFrame, BoardTabs, RouterLink, Icon, ListState, ConfirmDialog, Pager, PhoneFrame],
  template: `
    <app-page-frame [tab]="tab" active="services-catalogue" [title]="title" [board]="true" [live]="true" icon="layout" [figures]="figures()"
      desc="The documents residents can request in the app.">
    </app-page-frame>
    @if (groups().length > 1) { <app-board-tabs label="Filter by office group" [tabs]="groups()" [(selected)]="group" /> }
    @if (notice()) { <p class="did-note" role="status">{{ notice() }}</p> }
    @if (problem()) { <p class="bnote bad" role="alert">{{ problem() }}</p> }
    <div class="bsplit">
      <section class="bcard rise d2 list" aria-labelledby="sc-h" [attr.aria-busy]="loading()">
        <h2 id="sc-h" class="sr-only">Services in the app</h2>
        <div class="bhead">
          <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search services</span>
            <input type="search" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Name, group or office" /></label>
          <label class="pick"><span class="sr-only">Filter by status</span>
            <select (change)="status.set($any($event.target).value)">@for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ s }}</option> }</select></label>
        </div>
        <app-list-state [loading]="loading()" [error]="error()" [count]="inApp().length" what="services" [empty]="items().length ? 'Nothing matches these filters.' : 'Nothing in the catalog yet.'" (retry)="load()" />
        @if (inApp().length) {
          <div class="scroll-x"><table class="blist" style="min-width: 480px"><caption class="sr-only">Services in the app</caption>
            <thead><tr><th>Service</th><th>Processing</th><th>Fee</th>@if (counting()) { <th>Open now</th> }<th>Status</th></tr></thead>
            <tbody>@for (s of inApp(); track s.key) {
              <tr [class.on]="s.key === picked()?.key" (click)="pick(s.key)" [appRowOpen]="['/services', s.key]">
                <td><button type="button" class="rowpick" [attr.aria-pressed]="s.key === picked()?.key" (click)="pick(s.key); $event.stopPropagation()"><span class="t">{{ s.name }}</span><span class="s">{{ s.office }}</span></button></td>
                <td>{{ once(s.days) || 'Not recorded' }}</td>
                <td>{{ once(s.fee) || 'Not recorded' }}</td>
                @if (counting()) { <td><span class="meter"><span class="bar" aria-hidden="true"><span [style.width.%]="share(s)"></span></span>{{ open(s) }}</span></td> }
                <td><span [class]="'tag dot tone-' + label(s)[1]">{{ label(s)[0] }}</span>@if (s.has_draft && s.status !== 'Draft') { <span class="tag tone-slate">Draft changes</span> }</td>
              </tr>
            }</tbody>
          </table></div>
          <p class="bnote">{{ inApp().length }} of {{ inAppTotal() }} in the app@if (counting()) { · most open first }</p>
        }
      </section>
      <aside class="bcard bpanel rise d3" aria-label="Selected service">
        @if (picked(); as s) {
          <div class="wrap" style="gap: var(--s-2)"><span [class]="'tag dot tone-' + label(s)[1]">{{ label(s)[0] }}</span></div>
          <div class="ptitle"><h2>{{ s.name }}</h2><p class="bnote">{{ s.group }} · {{ s.office }}</p></div>
          <div class="ptabs" role="tablist" aria-label="About this service" (keydown)="arrow($event)">
            @for (v of views; track v) {
              <button type="button" role="tab" [id]="'sc-tab-' + v" [attr.aria-selected]="view() === v" [attr.aria-controls]="'sc-pane-' + v"
                [attr.tabindex]="view() === v ? 0 : -1" (click)="show(v)">{{ tabLabel(v) }}</button>
            }
          </div>
          <div class="pane" role="tabpanel" [id]="'sc-pane-' + view()" [attr.aria-labelledby]="'sc-tab-' + view()">
            @switch (view()) {
              @case ('details') {
                <dl class="kvs">
                  <div><dt>Processing time</dt><dd>{{ once(s.days) || 'Not recorded' }}</dd></div>
                  <div><dt>Fee</dt><dd>{{ once(s.fee) || 'Not recorded' }}</dd></div>
                  @if (paidWith(); as w) { <div><dt>Paid with</dt><dd>{{ w }}</dd></div> }
                  <div><dt>Claim at</dt><dd>{{ claimAt() }}</dd></div>
                  @if (counting()) { <div><dt>Open requests</dt><dd>{{ open(s) }}</dd></div> }
                </dl>
                @if (shortcuts().length) {
                  <ul class="cuts">@for (c of shortcuts(); track c.label) {
                    <li><a [routerLink]="c.link" [queryParams]="c.query"><span>{{ c.label }}</span><span class="v">{{ c.value }}<app-icon name="chevron" [size]="14" /></span></a></li>
                  }</ul>
                }
              }
              @case ('requirements') {
                @if (pub()) {
                  <p class="lead">What residents must send with this request. The app shows this list before they start, so they can prepare everything at once.</p>
                  @if (reqs().length) {
                    <ul class="reqs">@for (r of reqs(); track r.label) {
                      <li><span class="ic" aria-hidden="true"><app-icon name="doc" [size]="14" /></span>
                        <span class="t">{{ r.label }}</span>
                        <span [class]="'tag dot ' + (r.mandatory ? 'tone-green' : 'tone-slate')">{{ r.mandatory ? 'Required' : 'Optional' }}</span></li>
                    }</ul>
                  } @else { <p class="bempty">No requirements listed. Residents fill everything in the app.</p> }
                  <p class="warn">Changing a requirement does not affect requests already sent. Only new requests follow the new list.</p>
                } @else {
                  <p class="bempty">Not in the app, so residents see no requirements for it. The service's own page has what it was given.</p>
                }
              }
              @case ('preview') {
                @if (pub(); as p) {
                  <div class="seen">
                    <!-- A copy of the app's request form (Milagros-Mobile shared/new_request_screen.dart and
                         widgets/requirement_uploader.dart at 7d3d868): the service name in the app bar, the Process card,
                         "Purpose (required)", Requirements with one white card each, and the app's own button. A service the app
                         opens as a step-by-step form, or has no request screen for, is said in words instead. -->
                    @if (appScreen() === 'form') {
                    <div class="pview" tabindex="0" role="region" aria-label="The app's request form, scrolls">
                      <app-phone-frame [title]="s.name" [label]="'The ' + s.name + ' request form in the app, with ' + reqs().length + (reqs().length === 1 ? ' requirement' : ' requirements')">
                        @if (process().length) {
                          <div class="pcard"><span class="ph"><app-icon name="clock" [size]="14" />Process</span>
                            <span class="steps">@for (x of process(); track $index) { <span class="step"><i>{{ $index + 1 }}</i>{{ x }}</span> }</span></div>
                        }
                        <span class="flabel">{{ words.purpose }}</span>
                        <span class="finput">{{ purposeHint() }}</span>
                        <b class="rh">{{ words.requirements }}</b>
                        @for (r of reqs(); track r.label) {
                          <span class="rcard">
                            <span class="rl"><span class="rn">{{ r.label }}@if (recordDetails(r.label)) { <app-icon name="info" [size]="12" /> }</span>@if (!r.mandatory || optionalWording(r.label)) { <em>{{ words.optional }}</em> }</span>
                            @if (recordDetails(r.label)) {
                            } @else if (staffHandled(r.label)) {
                              <span class="staff"><app-icon name="info" [size]="14" />{{ words.staffHandled }}</span>
                            } @else {
                              <span class="up"><app-icon name="upload" [size]="18" />Upload {{ withoutSampleNote(r.label) }}</span>
                            }
                          </span>
                        }
                        @if (paid()) {
                          <span class="go">{{ words.continueToPayment }}<app-icon name="arrow" [size]="14" /></span>
                        } @else {
                          <span class="go"><app-icon name="send" [size]="14" />{{ words.submitRequest }}</span>
                        }
                      </app-phone-frame>
                    </div>
                    } @else if (appScreen() === 'wizard') {
                      <p class="bempty">In the app, {{ s.name }} opens as a step-by-step form, not the one-page request form. This page can't draw that form yet, so no phone is shown.</p>
                    } @else {
                      <p class="bempty">The app has no request screen for {{ s.name }}, so residents can't request it in the app. No phone is shown.</p>
                    }
                    @if (appScreen() === 'form') {
                      <div class="about">
                        <p>This is the app's request screen for the selected service, drawn from the same record the app reads.</p>
                        <p>It follows the service as published.@if (s.can_manage) { A change shows here once you publish it with Edit service. }</p>
                      </div>
                    }
                  </div>
                } @else {
                  <p class="bempty">Not in the app, so residents have no request screen for it.</p>
                }
              }
            }
          </div>
          @if (s.status === 'Paused') { <p class="bnote">Paused: the app shows it as closed and takes no new requests. Requests already sent keep moving.</p> }
          @if (off(s)) { <p class="bnote">Switched off: not in the app and closed to new requests. Its history is kept, and requests already filed stay in the queue.</p> }
          <div class="bfoot pair">
            <a class="btn primary" [routerLink]="['/services', s.key]">{{ s.can_manage ? 'Edit service' : 'View service' }}</a>
            @if (move(s); as m) { <button type="button" class="btn" [disabled]="busy()" (click)="ask.set(m)">{{ moves[m].label }}</button> }
          </div>
        } @else {
          <p class="bempty">Select a service to see its details, requirements and how residents see it.</p>
        }
      </aside>
    </div>
    <!-- No dead space (Ella, 27 Dec 2026): under the two halves, so opening it never makes the list taller than the service beside it. -->
    @if (switchedOffRows().length) {
      <section class="bcard offs" aria-labelledby="sc-off-h">
        <details [open]="offOpen()" (toggle)="offOpen.set($any($event.target).open)">
          <summary><h2 id="sc-off-h">Switched off</h2><span class="bnote">{{ switchedOffRows().length }} {{ switchedOffRows().length === 1 ? 'service' : 'services' }} residents cannot see</span>
            <span class="show" aria-hidden="true">{{ offOpen() ? 'Hide' : 'Show' }}<app-icon name="down" [size]="14" /></span></summary>
          <div class="offbar"><p class="bnote">Not in the app and closed to new requests. Each keeps its history, and requests already filed stay in the queue.</p>
            <app-pager [total]="switchedOffRows().length" [size]="5" [(page)]="offAt" label="Pages of switched-off services" /></div>
          <div class="scroll-x"><table class="blist plain" style="min-width: 480px"><caption class="sr-only">Switched off</caption>
            <thead><tr><th>Service</th><th>Group</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>@for (s of offPage().rows; track s.key) {
              <tr>
                <td><span class="t">{{ s.name }}</span><span class="s">{{ s.office }}</span></td>
                <td>{{ s.group }}</td>
                <td><span class="tag tone-slate">Switched off</span></td>
                <td style="text-align: right"><a class="btn small" [routerLink]="['/services', s.key]">View</a></td>
              </tr>
            }</tbody>
          </table></div>
        </details>
      </section>
    }
    @if (ask(); as m) {
      <app-confirm-dialog [title]="moves[m].title" [confirmLabel]="moves[m].label" [busy]="busy()" (confirm)="run(m)" (cancel)="ask.set(null)"><p>{{ moves[m].body }}</p></app-confirm-dialog>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    /* Side by side only from 1101px, as on the other boards: at 800 the list had 225px left beside the panel. */
    @media (min-width: 1101px) { .bsplit { grid-template-columns: minmax(0, 1fr) minmax(320px, 470px); } } .bsplit { align-items: stretch; }
    .bpanel { align-self: start; border-color: var(--brand-200); }
    .pick select { min-height: var(--ctl-lg); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .bhead h2 { font-size: var(--fs-lg); }
    .blist.plain tbody tr { cursor: default; }
    td .tag + .tag { margin-left: var(--s-1); }
    .meter { display: inline-flex; align-items: center; gap: var(--s-2); font-variant-numeric: tabular-nums; }
    .bar { width: 48px; height: 6px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; display: inline-block; }
    .bar > span { display: block; height: 100%; min-width: 2px; border-radius: var(--r-pill); background: var(--brand-300); }
    .bcard.offs { padding: 0; }
    .offs details { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-2) var(--s-4); }
    .offs summary { display: flex; align-items: center; gap: var(--s-3); min-height: var(--ctl); cursor: pointer; list-style: none; }
    .offs summary::-webkit-details-marker { display: none; }
    .offs summary h2 { font-size: var(--fs-md); font-weight: 500; }
    .offs .show { margin-left: auto; display: inline-flex; align-items: center; gap: var(--s-1); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; }
    .offs details[open] .show app-icon { transform: rotate(180deg); }
    .offs details[open] > :not(summary) { margin-top: var(--s-2); }
    /* The note above the switched-off table, with its pager at the right end. */
    .offbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .offbar p { flex: 1 1 16rem; }
    .ptitle { display: flex; flex-direction: column; gap: var(--s-0); }
    .ptabs { display: flex; flex-wrap: wrap; gap: var(--s-4); border-bottom: 1px solid var(--line); }
    .ptabs button { min-height: var(--ctl); padding: 0 var(--s-0); margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted); font: inherit; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .ptabs button:hover { color: var(--ink); }
    .ptabs button[aria-selected='true'] { color: var(--brand-700); border-bottom-color: var(--brand); }
    .pane { display: flex; flex-direction: column; gap: var(--s-3); }
    .cuts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .cuts a { display: flex; justify-content: space-between; gap: var(--s-2); align-items: center; min-height: var(--ctl-lg); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); color: var(--ink); font-size: var(--fs-sm); text-decoration: none; }
    .cuts a:hover { border-color: var(--brand-200); background: var(--brand-wash); }
    .cuts a > span:first-child { flex: none; }
    .cuts .v { min-width: 0; display: inline-flex; align-items: center; gap: var(--s-1); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .lead { font-size: var(--fs-xs); color: var(--muted); }
    .reqs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .reqs li { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .reqs .t { flex: 1 1 auto; min-width: 0; color: var(--ink); font-size: var(--fs-sm); }
    .ic { flex: none; width: var(--s-7); height: var(--s-7); border-radius: var(--r-sm); display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-xs); }
    .seen { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-4); align-items: flex-start; }
    .pview { flex: 0 1 var(--phone-w); min-width: 0; border-radius: var(--r-phone); }
    .about { flex: 1 1 160px; align-self: center; display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); }
    .pcard { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); }
    .ph { display: inline-flex; align-items: center; gap: var(--s-1); font-weight: 600; color: var(--ink); } .ph app-icon { color: var(--brand); }
    .steps { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .step { display: inline-flex; align-items: center; gap: var(--s-1); padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-2xs); font-weight: 500; }
    .step i { width: var(--s-4); height: var(--s-4); border-radius: 50%; display: grid; place-items: center; background: var(--brand); color: var(--white); font-style: normal; font-size: var(--fs-3xs); font-weight: 600; }
    .flabel { margin-top: var(--s-1); font-weight: 500; color: var(--ink); }
    .finput { min-height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--muted); }
    .rh { margin-top: var(--s-2); font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
    .rcard { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); }
    .rl { display: flex; align-items: flex-start; gap: var(--s-1); font-weight: 600; color: var(--ink); }
    .rn { flex: 1; min-width: 0; overflow-wrap: anywhere; } .rn app-icon { margin-left: var(--s-1); vertical-align: -2px; color: var(--brand); }
    .rl em { padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--slate-50); color: var(--muted); font-style: normal; font-size: var(--fs-3xs); font-weight: 600; }
    .up { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); padding: var(--s-4) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--brand-200); background: var(--brand-50); color: var(--brand); font-weight: 600; text-align: center; }
    .staff { display: flex; align-items: flex-start; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--paper); color: var(--muted); line-height: 1.35; }
    .staff app-icon { flex: none; }
    .go { margin-top: var(--s-3); min-height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand); color: var(--white); font-weight: 500; display: flex; align-items: center; justify-content: center; gap: var(--s-2); }
    .bnote.bad { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--rose-50); color: var(--rose); }
  `,
})
export class DokyuCatalogueBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('dokyu')!;
  /** The sub function's shown name ("Services"); its access key stays Services catalogue. */
  protected readonly title = displayLabel('Services catalogue');
  protected readonly statuses = STATUSES;
  protected readonly views = VIEWS;
  protected readonly once = sampleOnce;
  protected readonly moves = MOVES;
  protected readonly items = signal<Row[]>([]);
  private readonly catalogue = signal<Public[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly q = signal('');
  protected readonly status = signal('Any status');
  protected readonly group = signal('All');
  protected readonly selected = signal(this.route.snapshot?.queryParamMap?.get('service') ?? '');
  protected readonly view = signal<View>(asView(this.route.snapshot?.queryParamMap?.get('tab')));
  protected readonly offAt = signal(0);
  /** The switched-off group is folded away unless the address names one of its services. */
  protected readonly offOpen = signal(false);
  protected readonly ask = signal<Move | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  /** Open requests per service key (the server's total), read only for someone with the Request queue. */
  private readonly counts = signal<Record<string, number | null>>({});
  private epoch = 0;

  constructor() {
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => this.epoch++);
    // The address keeps the service and the tab, so a reload or a shared link opens the same; a link to it here updates them.
    this.route.queryParamMap?.pipe(takeUntilDestroyed()).subscribe((m) => {
      const key = m.get('service');
      if (key) this.selected.set(key);
      this.view.set(asView(m.get('tab')));
    });
    // A switched-off service named in the address shows its group unfolded.
    effect(() => {
      const s = this.items().find((x) => x.key === this.selected());
      if (s && switchedOff(s)) untracked(() => this.offOpen.set(true));
    });
  }

  protected pick(key: string) {
    this.selected.set(key);
    this.remember();
  }
  protected show(v: View) {
    this.view.set(v);
    this.remember();
  }
  /** Arrow keys move between the panel's tabs, as in any tab list. */
  protected arrow(e: KeyboardEvent) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = VIEWS[(VIEWS.indexOf(this.view()) + by + VIEWS.length) % VIEWS.length];
    this.show(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>('#sc-tab-' + next)?.focus();
  }
  /** Puts the service and the tab in the address, in place (no new history entry for each click). */
  private remember() {
    const url = this.router.parseUrl(this.router.url),
      q: Record<string, string> = { ...url.queryParams, service: this.picked()?.key ?? this.selected() };
    if (this.view() === 'details') delete q['tab'];
    else q['tab'] = this.view();
    url.queryParams = q;
    void this.router.navigateByUrl(url, { replaceUrl: true });
  }
  protected tabLabel(v: View) {
    if (v === 'details') return 'Details';
    if (v === 'preview') return 'What residents see';
    return this.pub() ? 'Requirements · ' + this.reqs().length : 'Requirements';
  }

  async load() {
    const epoch = ++this.epoch;
    this.loading.set(true);
    this.error.set('');
    this.api.catalogue().then(
      (c) => {
        if (epoch === this.epoch) this.catalogue.set((c?.dokyu ?? []) as Public[]);
      },
      () => undefined,
    );
    try {
      const r = await this.api.services('dokyu');
      if (epoch !== this.epoch) return;
      this.items.set(r.items);
      void this.loadCounts(epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  /** One small read per service in the app (`limit=1`, the total only), in the top bar's barangay. */
  private async loadCounts(epoch: number) {
    if (!this.counting()) return this.counts.set({});
    const f = this.access.scopeFilter(),
      out: Record<string, number | null> = {};
    await Promise.all(
      this.items()
        .filter((s) => !switchedOff(s))
        .map(async (s) => {
          try {
            const p = await this.api.requests({
              kind: 'dokyu',
              status: 'open',
              item: s.item,
              barangay: f === 'ALL' ? undefined : f,
              limit: 1,
            });
            out[s.key] = typeof p.total === 'number' ? p.total : null;
          } catch {
            out[s.key] = null;
          }
        }),
    );
    if (epoch === this.epoch) this.counts.set(out);
  }

  protected readonly counting = computed(() => canOpenSub(this.access.current(), 'dokyu', 'request-queue'));
  protected label(s: Row): [string, string] {
    return serviceStatus(s.status, switchedOff(s));
  }
  protected readonly off = switchedOff;
  protected open(s: Row) {
    const n = this.counts()[s.key];
    return typeof n === 'number' ? String(n) : '–';
  }
  protected share(s: Row) {
    const max = Math.max(0, ...Object.values(this.counts()).map((n) => n ?? 0));
    return max ? Math.round(((this.counts()[s.key] ?? 0) / max) * 100) : 0;
  }

  private readonly live = computed(() => this.items().filter((s) => !switchedOff(s)));
  protected readonly inAppTotal = computed(() => this.live().length);
  /** The office groups of the services in the app, as chips with their counts. */
  protected readonly groups = computed<BoardTab[]>(() => {
    const by = new Map<string, number>();
    for (const s of this.live()) by.set(s.group, (by.get(s.group) ?? 0) + 1);
    return [
      { label: 'All', value: 'All', count: this.live().length },
      ...[...by].sort((a, b) => a[0].localeCompare(b[0])).map(([g, n]) => ({ label: g, value: g, count: n })),
    ];
  });
  private matches(s: Row) {
    return textHas(s.name + ' ' + s.group + ' ' + s.office, this.q());
  }
  /** The services in the app after the chips, search and status; most open requests first when they are counted. */
  protected readonly inApp = computed(() => {
    const c = this.counts();
    return this.live()
      .filter(
        (s) =>
          (this.group() === 'All' || s.group === this.group()) &&
          (this.status() === 'Any status' || this.label(s)[0] === this.status()) &&
          this.matches(s),
      )
      .sort((a, b) => (c[b.key] ?? -1) - (c[a.key] ?? -1) || a.name.localeCompare(b.name));
  });
  /** DOKYU-TWO-SERVICES: switched-off services stay readable in their own group. */
  protected readonly switchedOffRows = computed(() => this.items().filter((s) => switchedOff(s) && this.matches(s)));
  protected readonly offPage = computed(() => pageOf(this.switchedOffRows(), this.offAt(), 5));

  protected readonly picked = computed(() => {
    // A service opened by address (?service=) shows even when switched off; otherwise the pick follows the filters.
    const rows = this.inApp(),
      hit = this.items().find((s) => s.key === this.selected());
    return hit && (rows.includes(hit) || switchedOff(hit)) ? hit : (rows[0] ?? null);
  });
  protected readonly pub = computed(() => this.catalogue().find((c) => c.key === this.picked()?.key) ?? null);
  protected readonly claimAt = computed(() => {
    const p = this.pub(),
      s = this.picked();
    return p?.output?.pickup || (p?.handledBy === 'barangay' ? 'Barangay hall' : s?.office) || 'Not recorded';
  });
  /** How residents pay the fee, from the published service ('' when it takes none or is not in the app). */
  protected readonly paidWith = computed(() => {
    const p = this.pub()?.payment;
    return p?.required ? (p.methods ?? []).join(', ') : '';
  });
  /** The links to the boards that show this service, each only when the person can open it. */
  protected readonly shortcuts = computed(() => {
    const me = this.access.current(),
      s = this.picked();
    if (!s) return [];
    const out: { label: string; value: string; link: string; query: Record<string, string> }[] = [];
    if (canOpenSub(me, 'dokyu', 'request-queue'))
      out.push({
        label: 'Open requests for this service',
        value: this.open(s) + ' open',
        link: '/dokyu/request-queue',
        query: { service: s.key },
      });
    return out;
  });
  /** What residents must send: the published list, each required or optional. */
  protected readonly reqs = computed<{ label: string; mandatory: boolean }[]>(() => {
    const p = this.pub();
    return p ? (p.requirements_detail ?? (p.requirements ?? []).map((label) => ({ label, mandatory: true }))) : [];
  });
  /** The service's process steps, as the catalogue sends them to the app (`process`). */
  protected readonly process = computed(() => {
    const p = this.pub()?.process;
    return Array.isArray(p) ? p.map(String) : [];
  });
  protected readonly words = DOKYU_FORM_WORDS;
  /** The app's rule for a requirement residents never upload a file for (requirement_document_type.dart). */
  protected staffHandled(label: string) {
    return /brief interview|case study|case assessment|details of the record being requested/i.test(label);
  }
  /** "Details of the record being requested": the app shows only its name and the (i) tip, no box (requirement_uploader.dart). */
  protected recordDetails(label: string) {
    return /details of the record/i.test(label);
  }
  /** The upload button drops the catalogue's sample note, as the app does (withoutSampleNote). */
  protected withoutSampleNote(label: string) {
    return label
      .replace(/\s*\(sample: confirm with the office\)/gi, '')
      .replace(/\s*·\s*sample: confirm with the office/gi, '')
      .trim();
  }
  /** The app's Purpose example: a record service asks whose record it is; another Dokyu service gives a reason. */
  protected readonly purposeHint = computed(() =>
    this.reqs().some((r) => this.recordDetails(r.label)) ? DOKYU_FORM_WORDS.hintRecord : DOKYU_FORM_WORDS.hintDokyu,
  );
  /**
   * A paid service ends the form with "Continue to payment" (the app's _isPaidDokyu): payment required and a fee that
   * is not zero (catalog_service.dart resolve, isZeroFee).
   */
  protected readonly paid = computed(() => {
    const p = this.pub();
    if (!p) return false;
    const pay = p['payment'] as { required?: boolean } | undefined;
    const fee = String(p['fee'] ?? '')
      .trim()
      .toLowerCase();
    const zero = fee === 'free' || /^₱?0+(\.0{1,2})?$/.test(fee);
    return pay?.required !== false && !zero;
  });
  /** Which screen the app opens for this service: this form, its step-by-step form, or none (see appScreenFor). */
  protected readonly appScreen = computed(() => {
    const p = this.pub();
    return p ? appScreenFor(p.key, p['mobile_key'] as string | null | undefined) : 'none';
  });
  /** The app's rule for a requirement it marks Optional by its wording, on top of the catalogue's flag. */
  protected optionalWording(label: string) {
    return /if applicable|if available|if any/i.test(label);
  }

  protected readonly figures = computed<BannerFigure[]>(() => {
    const loaded = this.items().length > 0 || (!this.loading() && !this.error());
    const n = (v: number) => (loaded ? String(v) : '–');
    const live = this.live();
    return [
      { value: n(live.length), label: 'in the app' },
      { value: n(live.filter((s) => s.status === 'Published').length), label: 'taking requests' },
      {
        value: n(live.filter((s) => s.status === 'Paused').length),
        label: 'paused',
        tone: live.some((s) => s.status === 'Paused') ? 'warning' : undefined,
      },
      { value: n(this.items().length - live.length), label: 'switched off' },
    ];
  });

  /** Pause or resume, for someone who manages the service (the same moves as the service page). */
  protected move(s: Row): Move | null {
    if (!s.can_manage || switchedOff(s)) return null;
    return s.status === 'Published' ? 'pause' : s.status === 'Paused' ? 'resume' : null;
  }
  protected async run(m: Move) {
    const s = this.picked();
    if (!s || this.move(s) !== m) return;
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    try {
      await this.api.move(s.key, m, s.version);
      this.ask.set(null);
      this.notice.set(s.name + ': ' + MOVES[m].done);
    } catch (e) {
      this.ask.set(null);
      this.problem.set(
        isConflict(e)
          ? 'Someone else changed this service while you had it open. It has been reloaded with their changes; check it and try again.'
          : publishProblem(e),
      );
    } finally {
      this.busy.set(false);
      void this.load();
    }
  }
}
