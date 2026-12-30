import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import {
  CoordinationApi,
  CoordinationContact,
  CoordinationContext,
  CoordinationGroup,
  PublicCoordinationContact,
  choiceLabel,
  disasterChoices,
  disasterCounts,
  noDirectoryScope,
  notMarkedForDisaster,
} from '../../core/coordination-api';
import { tabByKey } from '../../core/nav';
import { isConflict } from '../../core/services-api';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { localPhone } from '../../core/phone';
import { printSheet } from '../../core/print';
import { ListState } from '../live/live-bits';
import { PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs } from './board-kit';
import { PhoneFrame } from './phone-frame';
import { SAKUNA_BOARD_STYLES, groupChips } from './sakuna-chips';
import { CONTACT_STATE } from '../../core/status';
import { InfoTip } from '../info-tip';

/** The app's Service names for a contact group (Milagros-Mobile connected_public_directory.dart `groups`). */
const GROUP_LABEL: Record<CoordinationGroup, string> = {
  MDRRMO: 'MDRRMO',
  Responder: 'Responders',
  PNP: 'PNP',
  BFP: 'BFP',
  Hospital: 'Hospitals',
  Agency: 'Agencies',
};
/** The app's Emergency contacts sections, in order (Milagros-Mobile contact_list_parts.dart, 7d3d868). */
const APP_SECTIONS = ['MDRRMO', 'Agencies', 'Hospitals', 'Responders'] as const;
const APP_SECTION: Record<CoordinationGroup, (typeof APP_SECTIONS)[number]> = {
  MDRRMO: 'MDRRMO',
  Agency: 'Agencies',
  PNP: 'Agencies',
  BFP: 'Agencies',
  Hospital: 'Hospitals',
  Responder: 'Responders',
};
/** The app's row icons (contactIcon), drawn with the portal's nearest icons; red for disaster and fire. */
const APP_ICON: Record<CoordinationGroup, { icon: string; red: boolean }> = {
  MDRRMO: { icon: 'alert', red: true },
  BFP: { icon: 'alert', red: true },
  PNP: { icon: 'shield', red: false },
  Agency: { icon: 'building', red: false },
  Hospital: { icon: 'plus-circle', red: false },
  Responder: { icon: 'heart', red: false },
};
/** The public list as the app groups it: its sections in order, empty ones left out (GroupedContactList). */
export function appContactSections<T extends { group: CoordinationGroup }>(list: readonly T[]) {
  const out = new Map<string, T[]>(APP_SECTIONS.map((s) => [s, []]));
  for (const p of list) out.get(APP_SECTION[p.group] ?? 'Agencies')!.push(p);
  return [...out].filter(([, rows]) => rows.length).map(([name, rows]) => ({ name, rows }));
}
/** The editor and verification page of one contact (the Coordination directory's own page). */
const CONTACT = '/sakuna/hotlines/verify/';

/**
 * Sakuna › Hotlines board (API builds), owner ruling (c), 12 Nov 2026: one list. The board shows the public
 * coordination contacts, the same list the app's Emergency contacts screen reads (`GET /coordination-contacts`).
 * "Shown in app" is that list: switching it on publishes a verified contact (`…/publish`), switching it off withdraws
 * it with a reason (`…/withdraw`). Adding and editing a contact, and verifying it, stay on the Coordination
 * directory's own contact page. There is no staff route to set the app's order, so the board has no arrows.
 */
@Component({
  selector: 'app-sakuna-hotlines-board',
  imports: [PageFrame, BoardTabs, Icon, ListState, RouterLink, PhoneFrame, InfoTip, NgTemplateOutlet],
  template: `
    <app-page-frame [tab]="tab" active="hotlines" title="Hotlines" [board]="true" [live]="true" icon="phone" [desc]="desc">
      @if (canAdd()) { <a inBanner class="btn light" [routerLink]="contactLink('new')"><app-icon name="plus" [size]="16" />Add contact</a> }
      @if (!loading() && !error() && !publicLoading() && !contactsUnread()) { <button inBanner type="button" class="btn light" (click)="print()"><app-icon name="doc" [size]="16" />Print list</button> }
    </app-page-frame>
    <!-- Test matrix E6.1 (FI-55): the list narrowed to the contacts marked for a disaster, as in the Coordination directory. -->
    <div class="viewrow">
      <app-board-tabs label="Hotlines sections" [tabs]="chips()" [selected]="'/sakuna/hotlines'" />
      @if (!publicOnly() && disasterOptions().length) {
        <div class="vfields">
          <label class="vfield"><span>Disaster</span>
            <select name="disaster" aria-label="Disaster" (change)="disaster.set($any($event.target).value)">
              <option value="" [selected]="!disaster()">All disasters</option>
              @for (o of disasterOptions(); track o.id) { <option [value]="o.id" [selected]="o.id === disaster()">{{ label(o) }} ({{ taggedCounts().get(o.id) ?? 0 }})</option> }
            </select></label>
        </div>
      }
    </div>
    @if (notice()) { <p class="did-note" role="status">{{ notice() }}</p> }
    @if (problem()) { <p class="notice bad" role="alert">{{ problem() }}</p> }
    @if (conflict()) { <p class="notice warn" role="status">{{ conflict() }}</p> }
    <div class="hsplit">
      <section class="list" aria-labelledby="hl-h" [attr.aria-busy]="loading()">
        <h2 id="hl-h" class="sr-only">Public contacts</h2>
        @if (national(); as n) {
          <!-- FE-03 (owner): the protected national 911 (GET /hotlines) is a fixed first line. Staff cannot hide,
               edit or move it; the app always shows its own Life in danger? Call 911 button. -->
          <article class="hcard fixed">
            <span class="move"><span class="pos">1</span></span>
            <span class="ico" aria-hidden="true"><app-icon name="alert" [size]="20" /></span>
            <div class="body">
              <h3><span>{{ n.name }}</span><span class="tag tone-slate">Emergency</span><span class="tag tone-green">Always shown in the app</span></h3>
              <p class="num">{{ n.number }}</p>
            </div>
          </article>
        } @else if (nationalUnread()) {
          <article class="hcard fixed">
            <span class="move"><span class="pos">1</span></span>
            <span class="ico" aria-hidden="true"><app-icon name="alert" [size]="20" /></span>
            <div class="body">
              <h3><span>National emergency number</span></h3>
              <p class="bnote" role="status">{{ nationalReading() ? 'Reading it again…' : 'It couldn’t be read just now. The app still has its own 911 button.' }}@if (!nationalReading() && !contactsUnread()) { {{ ' ' }}<button type="button" class="btn small" (click)="load()">Try again</button> }</p>
            </div>
          </article>
        }
        @if (publicOnly()) {
          <!-- Without the Coordination directory sub function the staff list is refused (403). Show the same public
               list residents read instead of an error, read-only. -->
          <p class="note" role="status">You are seeing the contacts residents see in the app. {{ noScope() ? 'Editing, verifying and the order need a contacts area, which a Super Admin sets on your page in Access control › Admin users.' : 'The MDRRMO changes them, so tell them if a number is wrong.' }}</p>
          @if (contactsUnread()) { <p class="bnote" role="status">The contacts couldn’t be read just now. <button type="button" class="btn small" (click)="load()">Try again</button></p> }
          @else if (!publicLoading() && !publicList().length) { <p class="bnote">No contact is live in the app right now.</p> }
          @for (p of publicList(); track p.id; let i = $index) {
            <article class="hcard">
              <div class="move"><span class="pos">{{ i + firstNo() }}</span></div>
              <span class="ico" aria-hidden="true"><app-icon name="phone" [size]="20" /></span>
              <div class="body">
                <h3><span>{{ p.name }}</span><ng-container [ngTemplateOutlet]="about" [ngTemplateOutletContext]="{ name: p.name, office: p.organization, source: p.public_source_label }" /><span class="tag tone-slate">{{ groupLabel(p.group) }}</span><span class="tag tone-green">Live in the app</span></h3>
                @if (p.phone) { <p class="num">{{ phone(p.phone) }}</p> } @else if (p.website) { <p class="web">@for (piece of site(p.website); track $index) {{{ piece }}<wbr />}</p> }
              </div>
            </article>
          }
        } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="items().length" what="public contacts" empty="No public contact yet. Add one, verify it and publish it to show it in the app." (retry)="load()" />
        @if (disaster() && items().length) {
          @if (!shown().length) { <p class="bnote">{{ notMarked() }}</p> }
          @else if (canEdit() && !more()) { <p class="bnote">To change the order, choose All disasters.</p> }
        }
        @for (c of shown(); track c.id; let i = $index, first = $first, last = $last) {
          <article class="hcard" [class.off]="!isLive(c)">
            <div class="move">
              @if (canMove()) {
                <button type="button" class="arrow" [disabled]="busy() || first" (click)="move(i, -1)" [attr.aria-label]="'Move ' + c.state.data.name + ' up'"><app-icon name="down" [size]="14" class="up" /></button>
              }
              <span class="pos">{{ items().indexOf(c) + firstNo() }}</span>
              @if (canMove()) {
                <button type="button" class="arrow" [disabled]="busy() || last" (click)="move(i, 1)" [attr.aria-label]="'Move ' + c.state.data.name + ' down'"><app-icon name="down" [size]="14" /></button>
              }
            </div>
            <span class="ico" aria-hidden="true"><app-icon name="phone" [size]="20" /></span>
            <div class="body">
              <h3><span>{{ c.state.data.name }}</span><ng-container [ngTemplateOutlet]="about" [ngTemplateOutletContext]="{ name: c.state.data.name, office: c.state.data.organization, source: c.state.data.public_source_label }" /><span class="tag tone-slate">{{ groupLabel(c.state.data.group) }}</span>@if (!isLive(c)) { <span [class]="'tag ' + stateTone(c)">{{ stateWord(c) }}</span> }</h3>
              @if (c.state.data.phone) { <p class="num">{{ phone(c.state.data.phone) }}</p> } @else if (c.state.data.website) { <p class="web">@for (piece of site(c.state.data.website); track $index) {{{ piece }}<wbr />}</p> }
              @if (askingWhy() === c.id) {
                <form class="why" (submit)="$event.preventDefault(); hide(c)" [attr.aria-label]="'Hide ' + c.state.data.name + ' from the app'">
                  <label class="field"><span>Why is it hidden from the app?<span class="req-mark" aria-hidden="true">*</span></span>
                    <input type="text" maxlength="2000" [value]="reason()" (input)="reason.set($any($event.target).value)" required aria-required="true" /></label>
                  <div class="wrap" style="gap: var(--s-2)">
                    <button type="submit" class="btn small danger solid" [disabled]="busy() || !reason().trim()">Hide from the app</button>
                    <button type="button" class="btn small" [disabled]="busy()" (click)="askingWhy.set('')">Cancel</button>
                  </div>
                </form>
              }
            </div>
            <div class="acts">
              @if (canPublish() && (isLive(c) || c.verification_current)) {
                <label class="toggle">
                  <input type="checkbox" role="switch" [attr.aria-label]="(isLive(c) ? 'Shown in app: ' : 'Show in app: ') + c.state.data.name" [checked]="isLive(c)" [disabled]="busy()" (change)="flip(c, $any($event.target))" />
                  <span class="track" aria-hidden="true"></span><span>{{ isLive(c) ? 'Shown in app' : 'Show in app' }}</span><ng-container [ngTemplateOutlet]="shownTip" />
                </label>
              } @else if (!isLive(c) && !c.verification_current && canOpenContact()) {
                <a class="btn small" [routerLink]="contactLink(c.id)">Verify to show it</a>
              } @else {
                <span class="toggle locked"><span class="track" [class.on]="isLive(c)" aria-hidden="true"></span><span>{{ isLive(c) ? 'Shown in app' : 'Not shown' }}</span><ng-container [ngTemplateOutlet]="shownTip" /></span>
              }
              @if (canOpenContact()) { <a class="btn small" [routerLink]="contactLink(c.id)">{{ canEdit() ? 'Edit' : 'View' }}</a> }
            </div>
          </article>
        }
        }
        @if (more()) { <p class="bnote">More contacts are in the <a routerLink="/sakuna/hotlines/coordination">Coordination directory</a>.</p> }
        <!-- No dead space (test matrix A10): with a short list, the room beside the phone says how a contact gets into the app. -->
        @if (!publicOnly() && !loading() && items().length < 5 && (canAdd() || canPublish())) {
          <aside class="howto" aria-labelledby="hl-how">
            <h3 id="hl-how">How a contact gets into the app</h3>
            <ol>
              <li><b>Add it</b><span>Its name, phone or website, and the office in charge.</span></li>
              <li><b>Verify it</b><span>Check it against its source, for example the office’s posted number.</span></li>
              <li><b>Switch on Show in app</b><span>Residents see it in Emergency contacts, as in the phone beside this list.</span></li>
            </ol>
            @if (canAdd()) { <a class="btn small" [routerLink]="contactLink('new')"><app-icon name="plus" [size]="14" />Add contact</a> }
          </aside>
        }
      </section>
      <aside class="preview" aria-label="Preview in the resident app">
        <p class="bnote">Preview in the resident app</p>
        <!-- A copy of the app's Emergency contacts screen (Milagros-Mobile directory/connected_public_directory.dart),
             filled from the same public list the app reads, GET /coordination-contacts. -->
        <!-- Proposal section 2 (Kim, 19 Dec 2026): the owner's "Grouped" design (8 Dec), as contact_list_parts.dart
             draws it at 7d3d868: the 911 bar, the search, one card per group, one footnote. -->
        <app-phone-frame title="Emergency contacts" [refresh]="true" [fit]="true">
          <div class="sos">
            <div><b>Life in danger?</b><span>National emergency line</span></div>
            <span class="sosbtn"><app-icon name="phone" [size]="14" />Call 911</span>
          </div>
          <span class="pfield"><app-icon name="search" [size]="14" />Search office or service</span>
          @if (publicLoading()) {
            <span class="pmuted">Checking current public contacts</span>
          } @else if (!publicAvailable()) {
            <div class="pcard"><b class="ph3">Directory unavailable</b><span>Current local contact information cannot be confirmed. If life is in danger, use 911.</span></div>
          } @else if (!publicList().length) {
            <span>No current verified public contacts match. This does not mean no help is available.</span>
          } @else {
            @for (s of sections(); track s.name) {
              <b class="psec">{{ s.name }}</b>
              <div class="pcard plist">
                @for (p of s.rows; track p.id) {
                  <div class="prow">
                    <span class="pico" [class.red]="rowIcon(p.group).red"><app-icon [name]="rowIcon(p.group).icon" [size]="14" /></span>
                    <span class="pwho"><b>{{ p.name }}</b><small>{{ shortLine(p) }}</small></span>
                    <span class="pcall"><app-icon [name]="p.phone ? 'phone' : 'browser'" [size]="14" /></span>
                  </div>
                }
              </div>
            }
            <p class="pnote"><app-icon name="info" [size]="12" /><span>Availability is not confirmed. Tap a contact to check it before calling.</span></p>
          }
        </app-phone-frame>
      </aside>
    </div>
    <!-- Round 6 (owner, 9 Dec 2026): a contact's office and its source sit in an "i" beside its name; the printed list
         still prints the source. -->
    <ng-template #about let-name="name" let-office="office" let-source="source"
      ><app-info [about]="name"
        ><p>{{ office }}</p>
        @if (source) { <p>Source: {{ source }}</p> }</app-info
      ></ng-template
    >
    <ng-template #shownTip
      ><app-info about="Shown in app"><p>The public contacts residents see in the app's Emergency contacts. A contact shows once it is verified and published.</p></app-info></ng-template
    >
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .hsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 340px); gap: var(--s-4); align-items: stretch; }
    .hsplit > .preview { align-self: start; }
    .howto { flex: 1; display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); border: 1px dashed var(--line); background: var(--paper); }
    .howto h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .howto ol { flex: 1; display: flex; flex-wrap: wrap; gap: var(--s-3); margin: 0; padding: 0; list-style-position: inside; }
    .howto li { flex: 1 1 12rem; padding: var(--s-3); border-radius: var(--r-md); background: var(--white); }
    .howto li span { display: block; font-size: var(--fs-sm); color: var(--muted); }
    .howto .btn { align-self: flex-start; }
    .list { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .list h2.bnote { font-weight: 400; font-size: var(--fs-sm); }
    .hcard { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); }
    .hcard.off { background: var(--paper); box-shadow: none; }
    /* 911 has no buttons, so its words and number take the room of the column for them. */
    .hcard.fixed { border-color: var(--brand-200); grid-template-columns: auto auto minmax(0, 1fr); }
    /* 28 Dec 2026: nothing can be pressed on this one, so its number stands at the right, where the others have their buttons. */
    .hcard.fixed .body { flex-flow: row wrap; align-items: center; justify-content: space-between; gap: var(--s-1) var(--s-3); } .hcard.fixed .body h3 { flex: 0 1 auto; }
    .move { display: flex; flex-direction: column; align-items: center; gap: var(--s-0); min-width: var(--s-6); }
    .arrow { width: var(--s-6); height: var(--s-6); display: grid; place-items: center; padding: 0; border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); color: var(--slate); cursor: pointer; }
    .arrow:disabled { opacity: .4; cursor: default; }
    .arrow .up { transform: rotate(180deg); }
    .pos { font-size: var(--fs-sm); color: var(--slate); font-variant-numeric: tabular-nums; }
    .ico { width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-lg); display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .off .ico { background: var(--slate-50); color: var(--slate); }
    .body { min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    /* 30 Dec 2026: in a line of text, so the "i" stays behind the name's last word and never stands alone under it. */
    .body h3 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .body h3 > * { vertical-align: middle; } .body h3 > * + * { margin-inline-start: var(--s-2); }
    .body h3 > span:first-child { padding-inline-end: var(--s-7); } .body h3 > span:first-child + app-info { margin-inline-start: calc(-1 * var(--s-6)); } /* its last word brings the room for the "i" along */
    .num { font-size: var(--fs-xl); font-weight: 600; color: var(--brand-700); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .off .num { color: var(--ink); }
    .web { font-size: var(--fs-md); color: var(--brand-700); overflow-wrap: anywhere; }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); justify-content: flex-end; }
    .toggle { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); cursor: pointer; position: relative; }
    .toggle > span:not(.track) { white-space: nowrap; }
    .toggle input { position: absolute; opacity: 0; width: 1px; height: 1px; }
    .track { width: var(--s-8); height: var(--s-5); border-radius: var(--r-pill); background: var(--line); position: relative; transition: background-color .15s ease; flex: none; }
    .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: calc(var(--s-5) - 4px); height: calc(var(--s-5) - 4px); border-radius: 50%; background: var(--white); box-shadow: var(--shadow-sm); transition: transform .15s ease; }
    .toggle input:checked + .track, .track.on { background: var(--brand); }
    .toggle input:checked + .track::after, .track.on::after { transform: translateX(calc(var(--s-8) - var(--s-5))); }
    .toggle input:focus-visible + .track { box-shadow: var(--focus-ring); }
    .toggle.locked { cursor: default; opacity: .7; }
    .why { display: flex; flex-direction: column; gap: var(--s-2); margin-top: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); background: var(--paper); border: 1px solid var(--line); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field input { width: 100%; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; }
    .ph3 { font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
    /* The app's EmergencyCallBar, search field, section cards and rows (contact_list_parts.dart). */
    .sos { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); background: var(--app-danger); color: var(--white); box-shadow: var(--shadow-sm); }
    .sos div { display: grid; } .sos b { font-size: var(--fs-md); font-weight: 600; } .sos div span { font-size: var(--fs-2xs); }
    .sosbtn { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); background: var(--white); color: var(--app-danger); font-size: var(--fs-sm); font-weight: 600; }
    .pfield { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--muted); }
    .pcard { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); }
    .psec { margin-top: var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .pcard.plist { gap: 0; padding: 0 var(--s-3); align-items: stretch; box-shadow: var(--shadow-sm); }
    .prow { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) 0; }
    .prow + .prow { border-top: 1px solid var(--line); }
    .pico { flex: none; width: var(--s-7); height: var(--s-7); border-radius: var(--r-sm); display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .pico.red { background: var(--rose-50); color: var(--rose); }
    .pwho { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow-wrap: anywhere; }
    .pwho b { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .pwho small { font-size: var(--fs-2xs); color: var(--muted); }
    .pcall { flex: none; width: var(--s-7); height: var(--s-7); border-radius: 50%; display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .pnote { display: flex; gap: var(--s-1); margin: 0; font-size: var(--fs-2xs); color: var(--muted); }
    .pnote app-icon { flex: none; margin-top: 1px; }
    .pmuted { color: var(--muted); }
    .preview { display: flex; flex-direction: column; gap: var(--s-2); position: sticky; top: var(--s-4); }
    /* On a tablet the phone stays beside the list, so neither side of it is blank. A contact's buttons stay at its right, one under
       the other when they need to (28 Dec 2026: under the number they left the right half of every card blank). */
    @media (max-width: 1100px) {
      .hsplit { grid-template-columns: minmax(0, 1fr) minmax(240px, 280px); }
      .hcard { grid-template-columns: auto auto minmax(0, 1fr) minmax(min-content, 10rem); }
    }
    @media (max-width: 900px) {
      .hcard { grid-template-columns: auto minmax(0, 1fr) minmax(min-content, 9rem); }
      .hcard.fixed { grid-template-columns: auto minmax(0, 1fr); }
      .hcard .ico { display: none; }
    }
    @media (max-width: 700px) {
      .hsplit { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 640px) {
      .hcard { grid-template-columns: auto minmax(0, 1fr); }
      .hcard .ico { display: none; }
      .acts { grid-column: 1 / -1; justify-content: space-between; }
    }
  `,
})
export class SakunaHotlinesBoard {
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly api = inject(CoordinationApi);
  private readonly client = inject(ApiClient);
  protected readonly tab = tabByKey('sakuna')!;

  /** The staff list of public contacts (internal ones never show in the app). */
  protected readonly items = signal<CoordinationContact[]>([]);
  protected readonly more = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  private readonly context = signal<CoordinationContext | null>(null);
  /** What the app shows: the public list, read like the app reads it. */
  protected readonly publicList = signal<PublicCoordinationContact[]>([]);
  protected readonly publicAvailable = signal(false);
  protected readonly publicLoading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly askingWhy = signal('');
  /** The protected national 911 from the public hotlines (GET /hotlines, kind emergency, number 911). */
  protected readonly national = signal<{ name: string; number: string } | null>(null);
  /** 30 Dec 2026: when it could not be read its line stood missing without a word, as if the app had no 911. */
  protected readonly nationalUnread = signal(false);
  protected readonly nationalReading = signal(false);
  /** Someone who sees only the residents' list, while that could not be read: its line has the one "Try again". */
  protected readonly contactsUnread = computed(() => this.publicOnly() && !this.publicLoading() && !this.publicAvailable());
  /** The number of the first contact under it. */
  protected readonly firstNo = computed(() => (this.national() || this.nationalUnread() ? 2 : 1));
  protected readonly reason = signal('');
  private epoch = 0;
  /** True when the staff list is refused (no Coordination directory access): the board shows the public list read-only. */
  protected readonly publicOnly = signal(false);
  /**
   * FE-40: Coordination directory actions but no directory scope (since 21 Nov 2026 the MDRRMO roles come with one; anyone
   * else given the actions waits for a Super Admin to assign one):
   * the staff list comes back empty, so the board shows the public list read-only instead of "No public contact yet".
   */
  protected readonly noScope = computed(() => noDirectoryScope(this.context()));

  protected readonly chips = computed(() =>
    // Sakuna review (23 Dec 2026): the count matches the numbered list, the fixed 911 line included.
    groupChips('hotlines', this.access.current(), {
      // Not read, not counted (30 Dec 2026).
      '/sakuna/hotlines': this.publicAvailable() && !this.nationalUnread() ? this.publicList().length + (this.national() ? 1 : 0) : null,
    }),
  );
  private can(action: string) {
    return this.context()?.actions.includes(action) ?? false;
  }
  /** The contact page lives under the Coordination directory sub function (app.routes.ts, sakuna/hotlines/verify/:id). */
  protected readonly canOpenContact = computed(() => canOpenSub(this.access.current(), 'sakuna', 'coordination-directory'));
  protected readonly canEdit = computed(() => this.can('Edit coordination contacts'));
  protected readonly canAdd = computed(() => this.canEdit() && this.canOpenContact() && !this.noScope());
  /**
   * Reordering renumbers the whole public list, so it needs all of it on this page (no further page of contacts) and no
   * disaster chosen.
   */
  protected readonly canMove = computed(() => this.canEdit() && !this.more() && !this.disaster());
  /**
   * Test matrix E6.1 (FI-55): the disaster the list is narrowed to, '' for every contact. The same list as "Also for a
   * disaster" on the contact page and the Coordination directory's Disaster box; a link with `?event=` opens it narrowed.
   * Only the staff list carries the disasters (the public list residents read does not), so the read-only view has no box.
   */
  protected readonly disaster = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('event') ?? '');
  protected readonly taggedCounts = computed(() => disasterCounts(this.items()));
  protected readonly disasterOptions = computed(() =>
    disasterChoices(this.context(), this.context()?.choices?.events ?? [], [
      ...this.taggedCounts().keys(),
      ...(this.disaster() ? [this.disaster()] : []),
    ]),
  );
  protected readonly label = choiceLabel;
  protected readonly shown = computed(() => {
    const e = this.disaster();
    return e ? this.items().filter((c) => (c.state.data.event_ids ?? []).includes(e)) : this.items();
  });
  /** A disaster no listed contact is marked for: how to mark one (the same words as in the Coordination directory). */
  protected readonly notMarked = computed(() => {
    const id = this.disaster();
    return notMarkedForDisaster(this.label(this.disasterOptions().find((o) => o.id === id) ?? { id, name: '' }));
  });
  protected readonly canPublish = computed(() => this.can('Publish coordination contacts'));
  protected contactLink(id: string) {
    return CONTACT + encodeURIComponent(id);
  }

  /** Live in the app: in the public list the app reads (the server decides: verified, published, current). */
  private readonly liveIds = computed(() => new Set(this.publicList().map((p) => p.id)));
  protected isLive(c: CoordinationContact) {
    return this.liveIds().has(c.id);
  }
  private stateOf(c: CoordinationContact) {
    return CONTACT_STATE[this.isLive(c) ? 'live' : c.state.revoked_at ? 'revoked' : c.verification_current ? 'verified' : 'unverified'];
  }
  protected stateWord(c: CoordinationContact) {
    return this.stateOf(c).label;
  }
  protected stateTone(c: CoordinationContact) {
    return 'tone-' + this.stateOf(c).tone;
  }
  /** FE-05: the local form for reading; storage and edits keep E.164. */
  protected readonly phone = localPhone;
  /** 30 Dec 2026: without "https://" and in pieces that end at a "/", so a long address breaks there and not inside a word. */
  protected site(url: string) {
    return (
      url
        .replace(/^https?:\/\//i, '')
        .replace(/\/$/, '')
        .match(/[^/]*\/|[^/]+/g) ?? []
    );
  }
  protected groupLabel(g: CoordinationGroup) {
    return GROUP_LABEL[g] ?? g;
  }
  /** The app's words (public_contacts_api.dart): a report counts only inside its checked-to-expiry window. */
  protected availabilityWords(p: PublicCoordinationContact) {
    const at = Date.parse(p.server_time),
      from = Date.parse(p.availability_checked_at ?? ''),
      to = Date.parse(p.availability_expires_at ?? '');
    const current = Number.isFinite(from) && Number.isFinite(to) && from <= at && to > at;
    return !current
      ? 'Availability not confirmed'
      : p.availability === 'reported_available'
        ? 'Reported available'
        : p.availability === 'reported_unavailable'
          ? 'Reported unavailable'
          : 'Availability not confirmed';
  }

  /** The app's sections in its order (contact_list_parts.dart contactSection): PNP and BFP sit under Agencies. */
  protected readonly sections = computed(() => appContactSections(this.publicList()));
  /** The row's icon tile, red for MDRRMO and fire (contactIcon in the app). */
  protected rowIcon(g: CoordinationGroup) {
    return APP_ICON[g] ?? { icon: 'phone', red: false };
  }
  /** The line under the name: the short office name (contactShortName), then a reported availability, if any. */
  protected shortLine(p: PublicCoordinationContact) {
    const office = p.organization.trim();
    const short = ['MDRRMO', 'PNP', 'BFP'].includes(p.group)
      ? p.group
      : /^[A-Z]{2,8}$/.test(office)
        ? office
        : (APP_SECTION[p.group] ?? p.group);
    const said = this.availabilityWords(p);
    return said === 'Availability not confirmed' ? short : `${short} · ${said}`;
  }

  protected readonly desc = 'The emergency contacts residents see in the app.';

  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => this.epoch++);
  }

  async load() {
    const epoch = ++this.epoch;
    this.loading.set(true);
    this.error.set('');
    this.publicOnly.set(false);
    void this.loadPublic(epoch);
    void this.loadNational(epoch);
    // QA-04 L1: the staff list needs the Coordination directory; without it the board is the public list, read-only,
    // and the refused calls are not made.
    if (!this.canOpenContact()) {
      this.items.set([]);
      this.more.set(false);
      this.publicOnly.set(true);
      this.loading.set(false);
      return;
    }
    try {
      const [context, page] = await Promise.all([this.api.context(), this.api.list({ limit: 50 })]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.items.set(page.items.filter((c) => c.state.data.visibility === 'public'));
      this.more.set(!!page.next_cursor);
      if (noDirectoryScope(context)) this.publicOnly.set(true);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.items.set([]);
      this.more.set(false);
      if (e instanceof ApiError && e.status === 403) this.publicOnly.set(true);
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  private async loadNational(epoch: number) {
    this.nationalReading.set(true);
    try {
      const r = await this.client.get<{ items?: { name: string; number: string | null; kind: string }[] }>('/hotlines', {
        anonymous: true,
      });
      if (epoch !== this.epoch) return;
      const n = (r?.items ?? []).find((h) => h.kind === 'emergency' && h.number === '911');
      this.national.set(n ? { name: n.name, number: '911' } : null);
      this.nationalUnread.set(false);
    } catch {
      if (epoch !== this.epoch) return;
      this.national.set(null);
      this.nationalUnread.set(true);
    } finally {
      if (epoch === this.epoch) this.nationalReading.set(false);
    }
  }

  private async loadPublic(epoch: number) {
    this.publicLoading.set(true);
    try {
      const r = await this.api.publicList({ limit: 50 });
      if (epoch !== this.epoch) return;
      this.publicAvailable.set(r?.availability === 'available');
      this.publicList.set(r?.items ?? []);
    } catch {
      // The app shows "Directory unavailable" when it cannot read the list; so does the preview.
      if (epoch !== this.epoch) return;
      this.publicAvailable.set(false);
      this.publicList.set([]);
    } finally {
      if (epoch === this.epoch) this.publicLoading.set(false);
    }
  }

  /** FE-27: the contacts on this board, in the app's order (911 first), as an A4 list. */
  protected print() {
    // 911 stands on every printed list, also while its own line could not be read: the app always shows it.
    const n = this.national() ?? (this.nationalUnread() ? { name: 'National emergency number', number: '911' } : null);
    const rows: (string | number)[][] = n ? [[1, n.name, 'Emergency', n.number, '', '', 'Always shown in the app']] : [];
    const at = rows.length + 1;
    // The staff list with each contact's state, then any contact live in the app that the staff list did not include
    // (a directory scope can be narrower than the public list).
    const staff = this.publicOnly() ? [] : this.items();
    const listed = new Set(staff.map((c) => c.id));
    const all: (string | number)[][] = [
      ...staff.map((c) => {
        const d = c.state.data;
        return [
          d.name,
          this.groupLabel(d.group),
          d.phone ? this.phone(d.phone) : (d.website ?? ''),
          d.organization,
          d.public_source_label,
          this.stateWord(c),
        ];
      }),
      ...this.publicList()
        .filter((p) => !listed.has(p.id))
        .map((p) => [
          p.name,
          this.groupLabel(p.group),
          p.phone ? this.phone(p.phone) : (p.website ?? ''),
          p.organization,
          p.public_source_label,
          'Live in the app',
        ]),
    ];
    all.forEach((r, i) => rows.push([at + i, ...r]));
    printSheet({
      title: 'Hotlines',
      by: this.access.current().role,
      empty: 'No public contact yet.',
      lines: [
        rows.length +
          (rows.length === 1 ? ' contact' : ' contacts') +
          (this.more() ? '. More contacts are in the Coordination directory.' : ''),
      ],
      heads: ['#', 'Contact', 'Service', 'Number or website', 'Office', 'Source', 'In the app'],
      rows,
    });
  }

  /**
   * BE-03: moves a contact one place (POST .../order, version-guarded). When both neighbours already have their own
   * order, the two swap; otherwise the shown list is numbered 1..n, writing only the contacts whose number changes.
   */
  protected async move(i: number, dir: -1 | 1) {
    const list = [...this.items()],
      a = list[i],
      b = list[i + dir];
    if (!a || !b) return;
    const oa = a.state.order,
      ob = b.state.order;
    let writes: { c: CoordinationContact; order: number }[];
    if (typeof oa === 'number' && typeof ob === 'number' && oa !== ob)
      writes = [
        { c: a, order: ob },
        { c: b, order: oa },
      ];
    else {
      [list[i], list[i + dir]] = [b, a];
      writes = list.map((c, k) => ({ c, order: k + 1 })).filter((w) => w.c.state.order !== w.order);
    }
    await this.write('The list changed while you were moving it. It has been reloaded; try again.', async () => {
      for (const w of writes)
        await this.api.order(w.c.id, { client_uuid: crypto.randomUUID(), expected_version: w.c.version, order: w.order });
      return a.state.data.name + ' moved ' + (dir < 0 ? 'up.' : 'down.');
    });
  }

  /** On publishes a verified contact; off asks why first (withdrawing needs a reason). */
  protected flip(c: CoordinationContact, box: HTMLInputElement) {
    const on = box.checked;
    // The switch shows what is saved, so it turns only once that is done. After a refused "Show in app" it stayed on, and
    // the next press asked why to hide a contact that was never shown (26 Dec 2026).
    box.checked = !on;
    if (on) {
      void this.show(c);
      return;
    }
    this.reason.set('');
    this.askingWhy.set(c.id);
  }

  private async show(c: CoordinationContact) {
    await this.write(async () => {
      await this.api.publish(c.id, { client_uuid: crypto.randomUUID(), expected_version: c.version });
      return c.state.data.name + ' is shown in the app.';
    });
  }

  protected async hide(c: CoordinationContact) {
    const reason = this.reason().trim();
    if (!reason) return;
    await this.write(async () => {
      await this.api.suppress(c.id, 'withdraw', { client_uuid: crypto.randomUUID(), expected_version: c.version, reason });
      this.askingWhy.set('');
      return c.state.data.name + ' is hidden from the app.';
    });
  }

  private async write(conflictText: string | (() => Promise<string>), maybeRun?: () => Promise<string>) {
    const run = typeof conflictText === 'function' ? conflictText : maybeRun!;
    const changed =
      typeof conflictText === 'string'
        ? conflictText
        : 'Someone else changed this contact while you had it open. It has been reloaded; check it and try again.';
    if (this.busy()) return;
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    try {
      const done = await run();
      await this.load();
      this.notice.set(done);
      this.toasts.success(done);
    } catch (e) {
      if (isConflict(e)) {
        this.askingWhy.set('');
        await this.load();
        this.conflict.set(changed);
      } else {
        await this.load();
        this.problem.set(describeError(e, { reason: 'Why it is hidden', order: 'Order' }));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
