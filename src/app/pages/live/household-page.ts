import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { NgTemplateOutlet } from '@angular/common';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels, describeError } from '../../core/api-client';
import {
  CIVIL_STATUS,
  CLASSES,
  CLASS_FLAGS,
  FOUR_PS_LABEL,
  FOUR_PS_SECTOR,
  HOUSEHOLD_OPTIONS,
  HouseholdApplications,
  HouseholdDetail,
  HouseholdMember,
  MemberWrite,
  REGISTRY_NUMBERS,
  RELATIONSHIPS,
  ResidentDetail,
  ResidentsApi,
  SEX,
  fourPsSince,
  fourPsText,
  registryNo,
} from '../../core/residents-api';
import { ConfirmDialog } from './live-bits';
import { typedWork } from '../../core/typed-work';
import { Icon, initials as avatar } from '../../core/ui';
import { NotHere } from '../not-here';
import { SPLIT_STYLES } from './split-styles';
import { Toasts } from '../../core/toast';
import { noAnswer } from '../../core/lost-answer';
import { revealAlert, revealPart } from '../reveal-alert';
import { fmtDate } from '../../core/dates';
import { optionLabel } from '../../core/display-text';
import { peso } from '../../core/money';
import { barangayName } from '../../core/barangays';
import { AgeCards } from '../age-cards';
import { DonutChart, Legend, type LegendItem, RingGauge, SegmentBar } from '../overview/charts';
import {
  HouseholdTimeline,
  ageOf,
  educationOf,
  homeTiles,
  kindWords,
  legendOf,
  living,
  ageCardsOf,
  householdSheet,
  sectorChips,
  sectorCounts,
  statusParts,
  workOf,
} from './household-view';
import { type CombineDone, HouseholdCombine, homeName } from './household-combine';
import { FamilyHead, type CountTile } from '../family-head';
import { MemberAvatar, MemberRow, NeedLegend, type NeedMark } from '../member-card';
import { ActionRail, type RailAction } from '../action-rail';
import { VulnerabilityApi, type VulnerabilityBundle } from '../../core/vulnerability-api';
import { nameHas } from '../../core/text-match';
import { BackLink } from '../back-link';
import { WhoCanNote } from './who-can';
import { printSheet } from '../../core/print';
import { FourPsSince } from '../../shared/four-ps-since';

/** The person may not see it, or there is no such record: not the same as a read that failed. */
const refused = (e: unknown) => e instanceof ApiError && (e.status === 403 || e.status === 404);
/** "Still needed: full name and relationship to the head." */
const stillNeeded = (list: string[]) =>
  'Still needed: ' + (list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list.join('')) + '.';

/**
 * One household from the server (API mode): its page, or (with `panel`) the side panel of the households list, which
 * puts Add a member, Edit the household and Open the head of household at its top, then the members.
 *
 * The page (Proposal A, owner, 10 Dec 2026): the head card with every member's photo beside it (one size for any count,
 * scrolling sideways past five), then the members and needs as a table beside the recommended actions, with two rows of
 * figures worked out from the record under it (age and sex, sectors, members on the app; the members' applications of the
 * last 12 months, read from GET /staff/households/{id}/applications, and their schooling and work), and the home's
 * details as a strip of tiles. Each chart carries a text alternative (an aria-label sentence and a hidden table, from the chart
 * kit). The edit forms are the panel's, shown in place.
 */
@Component({
  selector: 'app-live-household-page',
  imports: [
    BackLink,
    RouterLink,
    NgTemplateOutlet,
    NotHere,
    Icon,
    ConfirmDialog,
    AgeCards,
    RingGauge,
    DonutChart,
    SegmentBar,
    Legend,
    HouseholdTimeline,
    FamilyHead,
    MemberAvatar,
    MemberRow,
    NeedLegend,
    ActionRail,
    WhoCanNote,
    HouseholdCombine,
    FourPsSince,
  ],
  styles: [
    SPLIT_STYLES,
    `
    :host { display: block; min-width: 0; }
    .hchip { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-md); background: var(--brand); color: var(--white); }
    .ptitle { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .panel-head .link { color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; }
    /* The two links move to the next line together. */
    .plinks { display: inline-flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); margin-left: auto; }
    .fam { display: flex; flex-direction: column; gap: var(--s-2); } .fam h3 { margin: 0; font-size: var(--fs-sm); font-weight: 600; }
    .dot { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ctl-sm); height: var(--ctl-sm); margin-right: var(--s-2); border-radius: var(--r-pill); background: var(--paper); color: var(--slate); font-size: var(--fs-3xs); font-weight: 600; vertical-align: middle; }
    .dot.head { background: var(--brand); color: var(--white); }
    .mem td.act { text-align: right; }
    /* Live check (26 Dec 2026): it slid sideways, with the buttons out of sight, on a phone and also beside the side cards of
       a small laptop. It goes by the width of its own box: in a narrow one each member is the shared phone card (styles.css),
       the name first, then each value with its label, the buttons last. */
    .mem { container: fit / inline-size; }
    @container fit (min-width: 640px) { .mem td.act { white-space: nowrap; } }
    @container fit (max-width: 520px) { .mem td:first-child { display: block; } .mem td.act { flex-wrap: wrap; } .mem td.act:empty { display: none; } }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-3); } .field.wide { grid-column: 1 / -1; }
    .mform { padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); } .mform h3 { font-size: var(--fs-md); font-weight: 600; }
    .tick { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .note.warn { background: var(--gold-50); color: var(--gold-800); } .upd { margin-left: var(--s-1); font-size: var(--fs-xs); vertical-align: middle; }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .note > .there { margin-left: var(--s-2); font-size: inherit; }
    /* The page (owner-approved redesign, 7 Dec 2026). */
    .link { color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; text-decoration: none; }
    button.link { display: inline-flex; align-items: center; min-height: var(--ctl-sm); padding: 0; border: 0; background: none; font-family: inherit; cursor: pointer; }
    .link:hover { text-decoration: underline; }
    .row3 { display: grid; gap: var(--s-3); }
    .r1 { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    /* 31 Dec 2026: two boxes that share the card's height; as loose lines they left blank bands between them on a small laptop. */
    .spread { display: flex; flex: 1; flex-direction: column; gap: var(--s-2); }
    .spread > .stk { flex: 1; justify-content: center; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    /* Applications and their months in one card (owner, 11 Dec 2026: no dead space); none in 12 months is one line. */
    .apbody { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--s-4); align-items: center; }
    .apsum { display: flex; flex-direction: column; align-items: center; gap: var(--s-2); }
    .aptl { display: flex; flex-direction: column; min-width: 0; }
    .oa { display: flex; flex: 1; align-items: center; justify-content: center; gap: var(--s-4); }
    .oa .chips { flex-direction: column; align-items: flex-start; margin: 0; }
    .oa .rt b { font-size: var(--fs-xl); }
    .side { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .box { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    .box h2, .members h2, .homes h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; }
    .box.center { align-items: center; } .box.center h2 { align-self: flex-start; }
    .box p { margin: 0; }
    .bar-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-2); }
    .bar-h > :nth-child(2) { margin-left: auto; } .bar-h.left > :nth-child(2) { margin-left: 0; }
    .foot { margin-top: auto !important; text-align: center; }
    .ashead { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--s-1) var(--s-2); } .ashead h2 { margin: 0; } .ashead .muted { font-size: var(--fs-sm); }
    .amt { color: var(--ink); font-weight: 600; font-size: var(--fs-sm); }
    .tiles { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); }
    .tiles li { display: flex; align-items: center; gap: var(--s-2); min-width: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); }
    .tiles li.zero { background: var(--paper); color: var(--muted); }
    .ti { display: flex; align-items: center; justify-content: center; flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); background: var(--white); }
    .tv { display: flex; flex-direction: column; min-width: 0; } .tv b { font-size: var(--fs-xl); font-weight: 600; line-height: 1.1; } .tv span { font-size: var(--fs-xs); color: var(--muted); }
    .ring { position: relative; display: inline-flex; }
    .rt { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .rt b { font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); line-height: 1.1; } .rt span { font-size: var(--fs-xs); color: var(--muted); }
    .chips { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-1); }
    .end { align-self: flex-end; margin-top: auto; }
    .stk { display: flex; flex-direction: column; gap: var(--s-1); }
    /* Proposal A (owner, 10 Dec 2026): the head card with the members' photos, then the members and needs beside the actions. */
    .hcard { display: grid; grid-template-columns: fit-content(calc(var(--ctl-xl) * 10)) minmax(calc(var(--ctl-xl) * 4), 1fr) auto; gap: var(--s-4); align-items: center; }
    /* The counts fill the space between the head and the photos, each with a short breakdown beside its figure (owner, 11 Dec 2026). */
    .counts { list-style: none; margin: 0; padding: 0; display: grid; grid-auto-rows: 1fr; grid-template-columns: repeat(2, minmax(0, 1fr)); align-self: stretch; gap: var(--s-2); container-type: inline-size; }
    .counts li { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); min-width: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    .counts .kv { display: flex; flex-direction: column; min-width: 0; }
    .counts .ks { display: flex; flex-direction: column; text-align: right; white-space: nowrap; }
    .counts .ks span { color: var(--slate); }
    @container (max-width: 340px) { .counts .ks { display: none; } }
    /* 29 Dec 2026: three stand side by side, each breakdown under its figure. The third one alone took a whole, mostly empty line. */
    .counts.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .counts.three li { flex-direction: column; align-items: flex-start; justify-content: center; gap: var(--s-0); }
    .counts.three .ks { text-align: left; }
    .counts b { font-size: var(--fs-2xl); font-weight: 600; line-height: 1.1; color: var(--ink); font-variant-numeric: tabular-nums; }
    .counts span { font-size: var(--fs-xs); color: var(--muted); }
    .counts li.alert { background: var(--gold-50); } .counts li.alert b { color: var(--gold-800); }
    .hcard > app-family-head { padding: 0; border: 0; box-shadow: none; background: none; min-width: 0; }
    /* 31 Dec 2026: wide enough for a full name on two lines. */
    .pbanner { --ptw: calc(var(--ctl-xl) * 1.9); display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; max-width: calc((var(--ptw) + var(--s-3)) * 4 - var(--s-3)); }
    .pb-h { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-xs); }
    .pb-arrows { display: inline-flex; gap: var(--s-1); margin-left: auto; }
    .arw { display: inline-flex; align-items: center; justify-content: center; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--slate); cursor: pointer; }
    .arw:hover { color: var(--brand-700); border-color: var(--brand-700); }
    .ptiles { list-style: none; margin: 0; padding: var(--s-1) 0; display: flex; gap: var(--s-3); overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: thin; }
    .pt { flex: none; width: var(--ptw); scroll-snap-align: start; }
    .pt-in { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); width: 100%; padding: var(--s-1) 0; border: 0; background: none; color: var(--ink); font-family: inherit; text-align: center; text-decoration: none; }
    a.pt-in:hover b { color: var(--brand-700); text-decoration: underline; }
    .pt-in app-member-avatar { --mav: calc(var(--s-8) * 1.3); font-size: var(--fs-lg); }
    /* 31 Dec 2026: a full name takes a second line; it ended in "…" under the picture. */
    .pt-in b { max-width: 100%; overflow-wrap: anywhere; font-size: var(--fs-xs); font-weight: 500; line-height: 1.3; }
    .pt-in > span:last-child { max-width: 100%; overflow-wrap: anywhere; font-size: var(--fs-3xs); color: var(--muted); line-height: 1.3; }
    .pt-in.add { cursor: pointer; color: var(--brand-700); }
    .addc { display: inline-flex; align-items: center; justify-content: center; width: calc(var(--s-8) * 1.3); height: calc(var(--s-8) * 1.3); border: 1px dashed var(--brand-700); border-radius: 50%; background: var(--brand-50); }
    .pt-in.add:hover .addc { background: var(--white); }
    .top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 300px); gap: var(--s-3); align-items: stretch; }
    /* Both columns end on one line: the last card of the shorter one takes the rest (owner, 11 Dec 2026: no dead space). */
    .main > :last-child, .side > :last-child { flex-grow: 1; }
    .apnone { display: flex; flex: 1; align-items: center; justify-content: center; gap: var(--s-2); }
    .main { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); flex-basis: 100%; }
    /* 31 Dec 2026, and since 2 Jan 2027 up to six of them: the buttons stand in even rows, so none is left alone on its line.
       With an odd number the last one takes the whole row. */
    .hhead .acts:has(> :nth-child(4)) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 1fr; }
    .hhead .acts:has(> :nth-child(4)) > :last-child:nth-child(odd) { grid-column: 1 / -1; }
    .hhead .acts .btn { justify-content: center; padding-block: var(--s-1); text-align: center; line-height: 1.3; }
    @media (min-width: 901px) { .hhead .acts:has(> :nth-child(4)) { max-width: 30rem; } }
    @media (min-width: 701px) and (max-width: 900px) {
      .hhead .acts:has(> :nth-child(4)) { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .hhead .acts:has(> :nth-child(5)) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .hhead .acts:has(> :nth-child(5)) > :last-child:nth-child(odd) { grid-column: span 2; }
    }
    @media (max-width: 700px) {
      .hhead .acts:has(> :nth-child(2)) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .hhead .acts:has(> :nth-child(2)) > :last-child:nth-child(odd) { grid-column: 1 / -1; }
    }
    .hhead .wide { flex-basis: 100%; margin: 0; }
    .hnotes { display: flex; flex-direction: column; gap: var(--s-2); grid-column: 1 / -1; order: 2; } .hnotes p { margin: 0; } .hnotes:not(:has(> *)) { display: none; }
    .members { display: flex; flex-direction: column; gap: var(--s-2); }
    .mtools { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .mfind { height: var(--ctl-sm); padding: 0 var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); font: inherit; font-size: var(--fs-xs); }
    .mtable { --mcols: var(--ctl-lg) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.3fr) calc(var(--ctl-xl) * 1.2) calc(var(--ctl-xl) * 2.8); }
    .mtable.withneeds { --mcols: var(--ctl-lg) minmax(0, 2fr) minmax(0, 1fr) calc(var(--ctl-sm) * 3 + var(--s-1) * 2) minmax(0, 1.3fr) calc(var(--ctl-xl) * 1.2) calc(var(--ctl-xl) * 2.8); }
    .mtable.many { position: relative; max-height: calc(var(--s-8) * 14); overflow-y: auto; }
    .mhead { display: grid; grid-template-columns: var(--mcols); gap: var(--s-3); padding: 0 var(--s-1) var(--s-1); font-size: var(--fs-3xs); color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .mtable.many .mhead { position: sticky; top: 0; z-index: 1; background: var(--white); }
    .mlist { list-style: none; margin: 0; padding: 0; }
    .mrow { min-width: 0; }
    .pl { display: contents; }
    .addbar { display: flex; align-items: center; justify-content: center; gap: var(--s-2); min-height: var(--ctl-lg); border: 1px dashed var(--brand-700); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); font-family: inherit; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .addbar:hover { background: var(--white); }
    .mfoot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-2); padding-top: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-xs); }
    @media (max-width: 1100px) { .top { grid-template-columns: minmax(0, 1fr); } }
    /* 29 Dec 2026: up to three pictures stay beside the counts; more take a line of their own and share its whole width. */
    @media (max-width: 1440px) { .hcard:not(.fewpics) { grid-template-columns: fit-content(calc(var(--ctl-xl) * 10)) minmax(calc(var(--ctl-xl) * 4), 1fr); } .hcard:not(.fewpics) .pbanner { grid-column: 1 / -1; max-width: none; } .hcard:not(.fewpics) .pt { flex: 1 0 var(--ptw); } }
    /* On a tablet three parts side by side are too narrow: the counts take a line of their own under the head and the pictures. */
    @media (min-width: 901px) and (max-width: 1100px) { .hcard.fewpics { grid-template-columns: minmax(0, 1fr) auto; } .hcard.fewpics > .counts { order: 1; grid-column: 1 / -1; } .hcard.fewpics > .counts:not(.three) { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @media (max-width: 900px) { .hcard, .hcard:not(.fewpics) { grid-template-columns: minmax(0, 1fr); } .pbanner { max-width: none; } .hcard .pt { flex: 1 0 var(--ptw); } }
    @media (max-width: 760px) { .mhead { display: none; } }
    .fam-h { margin: var(--s-2) 0 0; font-size: var(--fs-sm); font-weight: 600; }
    .homes { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
    .htiles { list-style: none; margin: 0; padding: 0; flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: var(--s-2); }
    .htiles li { display: flex; flex-direction: column; align-items: center; gap: var(--s-0); min-width: 0; padding: var(--s-2) var(--s-1); border-radius: var(--r-tile); background: var(--brand-50); color: var(--brand-700); text-align: center; }
    .htiles li.blank { background: var(--paper); color: var(--muted); }
    .htiles b { max-width: 100%; overflow-wrap: anywhere; font-size: var(--fs-xs); font-weight: 500; line-height: 1.3; }
    .htiles .k { font-size: var(--fs-3xs); color: var(--muted); }
    .htiles .upd { margin: 0; }
    .grid > .choice { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-4); } .grid > .choice .muted { flex: 1 1 18rem; font-size: var(--fs-xs); }
    .panel-body .htiles { grid-template-columns: repeat(4, minmax(0, 1fr)); } .panel-body > .grow, .panel-body > .grow > .htiles { flex: 1 0 auto; }
    @media (max-width: 1100px) {
      .side { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); }
      .side .tiles { flex: 1; }
      .htiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    }
    @media (max-width: 720px) {
      .r1, .apbody { grid-template-columns: minmax(0, 1fr); }
      /* 28 Dec 2026: beside the word "Home" the tiles were so narrow that "Not recorded" was cut off. */
      .homes h2 { flex: 1; } .htiles { order: 1; flex: 1 1 100%; } .htiles b { overflow: visible; white-space: normal; }
    }
    @media (max-width: 480px) { .htiles, .panel-body .htiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
  ],
  template: `
    @if (missing()) {
      @if (panel()) { <p class="panel-empty" role="status">{{ missing() }}</p> }
      @else { <app-not-here what="household" [why]="missing()" to="/residents/households" label="Back to households" /> }
    } @else if (!h()) {
      <div class="detail" [class.panel-body]="panel()">
        @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
        @else { <p class="note" role="status" aria-live="polite">Loading the household…</p> }
      </div>
    } @else if (panel()) {
      @let d = h()!;
      <div class="panel-head">
        <div class="row">
          <span class="hchip" aria-hidden="true"><app-icon name="home" [size]="18" /></span>
          <div class="ptitle"><h2>{{ d.families[0]?.family_name || d.head?.name }} household</h2><span class="muted" style="font-size: var(--fs-xs)">Brgy. {{ d.barangay }} · {{ d.counts.residents }} {{ d.counts.residents === 1 ? 'person' : 'people' }} · updated {{ date(d.updated_at) }}</span></div>
        </div>
        <div class="row">
          @if (canEdit() && d.families.length) { <button type="button" class="btn small primary" [disabled]="busy()" (click)="addMember()">Add a member</button> }
          @if (canEdit()) { <button type="button" class="btn small" [disabled]="busy()" (click)="editHome()">Edit the household</button> }
          @if (d.head && canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', d.head.account_id]">Open the head of household</a> }
          <span class="plinks"><a class="link" [routerLink]="['/residents/household', d.id]">Open the full household page</a>@if (canEdit() && d.families.length) { <a class="link" [routerLink]="['/residents/household', d.id]" [queryParams]="{ combine: 1 }">Combine with another household</a> }</span>
        </div>
        @if (!canEdit()) { <ng-container [ngTemplateOutlet]="readOnly" /> }
        @if (saved()) { <p class="did-note" role="status">{{ saved() }}</p> }
        @if (failed()) { <p class="note" [class.warn]="conflict()" [class.bad]="!conflict()" role="alert" data-reveal tabindex="-1">{{ failed() }}@if (goneTo()) { <a class="link there" [routerLink]="['/residents/household', goneTo()]">Open that household</a> }</p> }
        @if (missingParts()) { <p class="note" role="status">{{ missingParts() }} <button type="button" class="btn small" (click)="readParts()">Try again</button></p> }
      </div>
      <div class="detail panel-body">
        @if (editing() === 'home') { <ng-container [ngTemplateOutlet]="homeForm" /> }
        @for (f of d.families.concat(d.other_families); track $index; let first = $first) {
          <section class="stack fam" style="gap: var(--s-2)" [attr.aria-label]="f.family_name + ' family'">
            <h3>{{ f.family_name }} family</h3>
            @let rows = rowsOf(f);
            @if (rows.length) {
              <div class="scroll-x mem"><table class="as-cards"><caption class="sr-only">{{ f.family_name }} family</caption>
                <thead><tr><th>Member</th><th>Relationship</th>@if (hasAges()) { <th>Age</th> }<th>Occupation</th><th><span class="sr-only">Actions</span></th></tr></thead>
                <tbody>@for (m of rows; track m.id) {
                  <tr><td data-label="Member" style="font-weight: 500"><span class="dot" [class.head]="m.relationship_to_head === 'Head'" aria-hidden="true">{{ initials(m.full_name) }}</span>{{ m.full_name }}@if (updated().has(m.id + ':new')) { <span class="pill tone-gold upd">Updated</span> }@if (m.deceased_on) { <span class="pill tone-slate upd">Deceased · {{ date(m.deceased_on) }}</span> } @else if (m.moved_out_on) { <span class="pill tone-slate upd">Moved out · {{ date(m.moved_out_on) }}{{ m.moved_to ? ' · to ' + m.moved_to : '' }}</span> }</td><td data-label="Relationship">{{ optionLabel(m.relationship_to_head) }}</td>@if (hasAges()) { <td data-label="Age">{{ ageOf(m) ?? 'Not recorded' }}</td> }<td data-label="Occupation">{{ m.occupation || 'Not recorded' }}</td>
                    <td class="act" data-label="">@if (m.linked_account_id && canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', m.linked_account_id]">Open account</a> }
                      @if (canEdit() && m.relationship_to_head !== 'Head' && m.version) { <button type="button" class="btn small" (click)="editMember(m)">Edit</button> <button type="button" class="btn small danger" (click)="askRemove(m)">Remove</button> }</td></tr>
                }</tbody>
              </table></div>
            } @else { <p class="muted">No members listed besides the head.</p> }
            @if (canEdit() && first && d.families.length && (editing() === 'member' || editing() === 'add')) { <ng-container [ngTemplateOutlet]="memberForm" /> }
          </section>
        }
        <!-- 29 Dec 2026: the home itself (its walls, water and power count on a disaster day); the panel ended in a blank corner here. -->
        @if (editing() !== 'home') {
          <section class="stack fam grow" style="gap: var(--s-2)" aria-label="Home"><h3>Home</h3><ng-container [ngTemplateOutlet]="homeList" /></section>
        }
        <ng-container [ngTemplateOutlet]="removeDialog" />
      </div>
    } @else {
      @let d = h()!;
      <div class="detail rise hh">
        <a class="back" appBackLink="/residents/households" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Households') }}</a>
        <!-- Proposal A (owner, 10 Dec 2026): the head card with every member's photo beside it, one size and spacing for any
             count, the Add slot last; past five slots the strip scrolls sideways. -->
        <div class="card hcard" [class.fewpics]="portraits().length + (canEdit() && d.families.length > 0 ? 1 : 0) <= 3">
          <app-family-head class="hhead" [level]="1" headingId="hh-h" [title]="(d.families[0]?.family_name || d.head?.name) + ' household'" [pill]="headPill()" [sub]="subline()">
            <div acts class="acts">
              @if (d.head && canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', d.head.account_id]">Open the head of household</a> }
              @if (canHistory()) { <a class="btn small" routerLink="/access/audit-log/history" [queryParams]="{ entity: 'household', id: d.id }">History</a> }
              @if (canEdit()) { <button type="button" class="btn small" [disabled]="busy()" (click)="editHome()">Edit the household</button> }
              @if (canEdit() && d.families.length) { <button type="button" class="btn small primary" [disabled]="busy()" (click)="addMember()">Add a member</button> }
              @if (canEdit() && d.families.length) { <button type="button" class="btn small" [disabled]="busy() || editing() === 'combine'" (click)="combine()">Combine with another household</button> }
              <button type="button" class="btn small" [disabled]="headReading()" (click)="print()"><app-icon name="print" [size]="16" />Print this household</button>
            </div>
            @if (!canEdit()) { <div class="wide"><ng-container [ngTemplateOutlet]="readOnly" /></div> }
          </app-family-head>
          <ul class="counts" [class.three]="counts().length === 3" aria-label="Counts">
            @for (t of counts(); track t.label) { <li [class.alert]="t.alert && t.n !== 0"><span class="kv"><b>{{ t.n + ' ' }}</b><span>{{ t.label }}</span></span>@if (t.side) {
                  <span class="ks">
                    @for (l of t.side.split(' · '); track $index) { <span>{{ l }}</span> }
                  </span>
                }</li> }
          </ul>
          @let pics = portraits();
          @let addSlot = canEdit() && d.families.length > 0;
          @let slide = stripRuns() ?? pics.length + (addSlot ? 1 : 0) > 5;
          <section class="pbanner" aria-label="Members' photos">
            <div class="pb-h">
              <span class="muted">{{ pics.length }} {{ pics.length === 1 ? 'member' : 'members' }}{{ slide ? ' · scroll sideways' : '' }}</span>
              @if (slide) {
                <span class="pb-arrows">
                  <button type="button" class="arw" aria-label="Earlier members" (click)="slideStrip(strip, -1)"><app-icon name="back" [size]="16" /></button>
                  <button type="button" class="arw" aria-label="More members" (click)="slideStrip(strip, 1)"><app-icon name="chevron" [size]="16" /></button>
                </span>
              }
            </div>
            <ul class="ptiles" #strip>
              @for (m of pics; track m.id) {
                <li class="pt">
                  @if (m.linked_account_id && canRegistry()) {
                    <a class="pt-in" [routerLink]="['/residents/resident', m.linked_account_id]"><app-member-avatar [name]="m.full_name" [accountId]="m.linked_account_id" [head]="m.relationship_to_head === 'Head'" /><b [attr.title]="m.full_name">{{ m.full_name }}</b><span>{{ shortLine(m) }}</span></a>
                  } @else {
                    <span class="pt-in"><app-member-avatar [name]="m.full_name" [accountId]="m.linked_account_id" [head]="m.relationship_to_head === 'Head'" /><b [attr.title]="m.full_name">{{ m.full_name }}</b><span>{{ shortLine(m) }}</span></span>
                  }
                </li>
              }
              @if (addSlot) {
                <li class="pt"><button type="button" class="pt-in add" [disabled]="busy()" (click)="addMember()"><span class="addc" aria-hidden="true"><app-icon name="plus" [size]="24" /></span><b>Add</b><span>a member</span></button></li>
              }
            </ul>
          </section>
          <!-- 2 Jan 2027: what was saved, or went wrong, stands under the whole card; beside the figures it left half of the card blank. -->
          <div class="hnotes">
            @if (saved()) { <p class="did-note" role="status">{{ saved() }}</p> } @else { @for (line of combinedLines(); track $index) { <p class="muted">{{ line }}</p> } }
            @if (failed()) { <p class="note" [class.warn]="conflict()" [class.bad]="!conflict()" role="alert" data-reveal tabindex="-1">{{ failed() }}@if (goneTo()) { <a class="link there" [routerLink]="['/residents/household', goneTo()]">Open that household</a> }</p> }
            @if (missingParts()) { <p class="note" role="status">{{ missingParts() }} <button type="button" class="btn small" (click)="readParts()">Try again</button></p> }
          </div>
        </div>
        @if (editing() === 'home') { <ng-container [ngTemplateOutlet]="homeForm" /> }
        @if (editing() === 'combine') { <app-household-combine [home]="d" (done)="combined($event)" (closed)="closeCombine($event)" /> }
        <div class="top">
          <div class="main">
            @let total = allRows().length;
            @let many = total > 8;
            <section class="card members" aria-labelledby="mb-h">
              <div class="bar-h">
                <h2 id="mb-h">{{ needCol() ? 'Members and needs' : 'Members' }} · {{ total }}</h2>
                @if (many) {
                  <span class="mtools">
                    <span class="seg" role="group" aria-label="Show">
                      @for (s of memberShows; track s[0]) { <button type="button" [attr.aria-pressed]="mshow() === s[0]" (click)="mshow.set(s[0])">{{ s[1] }}</button> }
                    </span>
                    <input class="mfind" type="search" aria-label="Find a member" placeholder="Find a member" [value]="mfind()" (input)="mfind.set($any($event.target).value)" />
                  </span>
                } @else if (needCol()) { <app-need-legend /> }
              </div>
              <div class="mtable" [class.withneeds]="needCol()" [class.many]="many">
                <div class="mhead" aria-hidden="true"><span></span><span>Member</span><span>Work</span>@if (needCol()) { <span>Needs</span> }<span>Flags</span><span>App</span><span></span></div>
                @for (f of d.families.concat(d.other_families); track $index; let first = $first) {
                  @let rows = shownRows(f);
                  @if (!first && rows.length) { <h3 class="fam-h">{{ f.family_name }} family</h3> }
                  @if (rows.length) {
                    <ul class="mlist" [attr.aria-label]="f.family_name + ' family'">
                      @for (m of rows; track m.id) {
                        <li class="mrow">
                          <app-member-row [name]="m.full_name" [meta]="lineOf(m)" [note]="m.occupation ?? ''" [flags]="flagsOf(m)" [needCol]="needCol()" [needs]="first ? needsOf(m) : null" [usesApp]="m.uses_app" [accountId]="m.linked_account_id" [head]="m.relationship_to_head === 'Head'" [link]="m.linked_account_id && canRegistry() ? ['/residents/resident', m.linked_account_id] : null">
                            <span pills class="pl">@if (updated().has(m.id + ':new') || changedMember(m)) { <span class="pill tone-gold upd">Updated</span> }@if (m.deceased_on) { <span class="pill tone-slate upd">Deceased · {{ date(m.deceased_on) }}</span> } @else if (m.moved_out_on) { <span class="pill tone-slate upd">Moved out · {{ date(m.moved_out_on) }}{{ m.moved_to ? ' · to ' + m.moved_to : '' }}</span> }</span>
                            @if (canEdit() && m.relationship_to_head !== 'Head' && m.version) { <button type="button" class="btn small" (click)="editMember(m)">Edit</button><button type="button" class="btn small danger" (click)="askRemove(m)">Remove</button> }
                          </app-member-row>
                        </li>
                      }
                    </ul>
                  } @else if (first && !rowsOf(f).length) { <p class="muted">No members listed besides the head.</p> }
                }
                @if (many && !shownCount()) { <p class="muted" role="status">No member matches. <button type="button" class="link" (click)="clearMemberFilter()">Show everyone</button></p> }
              </div>
              @if (canEdit() && d.families.length && total <= 2) { <button type="button" class="addbar" [disabled]="busy()" (click)="addMember()"><app-icon name="plus" [size]="16" />Add a member</button> }
              <div class="mfoot muted"><span>{{ familyLine() }}</span><span>{{ many ? shownCount() + ' of ' + total + ' · scroll the list for the rest' : total + ' of ' + total }}</span></div>
              @if (many && needCol()) { <app-need-legend /> }
              @if (canEdit() && d.families.length && (editing() === 'member' || editing() === 'add')) { <ng-container [ngTemplateOutlet]="memberForm" /> }
            </section>
          <!-- Owner (11 Dec 2026, 2B): Sectors and On the app sit in the side column under the next action, so it has no empty strip. -->
          <div class="row3 r1">
            <section class="card box" aria-labelledby="as-h">
              @let a = ages();
              <div class="ashead"><h2 id="as-h">Age and sex</h2>@if (a.range) { <span class="muted">{{ a.range }}</span> }</div>
              <app-age-cards [compact]="true" name="Living members by age and sex" [cards]="a.cards" [total]="a.total" />
            </section>
            <section class="card box" aria-labelledby="ew-h">
              <h2 id="ew-h">Education and work</h2>
              <div class="spread"><div class="stk"><span class="muted">Highest education</span><app-segment-bar name="Highest education of living members" [segments]="education()" [height]="16" /><app-legend [items]="educationLegend()" /></div>
              <div class="stk"><span class="muted">Work</span><app-segment-bar name="Living members with an occupation recorded" [segments]="work()" [height]="16" /><app-legend [items]="workLegend()" /></div></div>
            </section>
          </div>

          @if (apps()?.withheld?.length === 2) {
            <section class="card box" aria-labelledby="apl-h">
              <h2 id="apl-h">Applications</h2>
              <p class="muted">{{ kindWords(apps()!.withheld) }} are not in your access.</p>
            </section>
          } @else {
            <section class="card box apps" aria-labelledby="apl-h" [attr.aria-busy]="!apps() && !appsError()">
              <div class="bar-h"><h2 id="apl-h">Applications · last 12 months</h2>@if (apps()?.items?.length) { <app-legend [items]="timelineLegend" /> }</div>
              @if (appsError()) { <p class="note bad" role="alert">{{ appsError() }} <button type="button" class="btn small" (click)="loadApps()">Try again</button></p> }
              @else if (apps(); as a) {
                @if (a.items.length) {
                  <div class="apbody">
                    <div class="apsum">
                      <app-donut-chart name="Applications in the last 12 months by status" unit="applications" [parts]="statusParts()" [size]="96" [ring]="12" />
                      @if (a.released_centavos !== null) { <p class="muted">Tulong received <b class="amt">{{ peso(a.released_centavos) }}</b></p> }
                    </div>
                    <div class="aptl">
                      <app-household-timeline [items]="a.items" [from]="a.from" [listing]="listing()" />
                      <button type="button" class="link end" [attr.aria-expanded]="listing()" (click)="listing.set(!listing())">{{ listing() ? 'Show the timeline' : 'See all ' + a.items.length + (a.items.length === 1 ? ' application' : ' applications') }}</button>
                    </div>
                  </div>
                } @else { <p class="muted apnone"><app-icon name="doc" [size]="16" />No Dokyu requests or Tulong applications in the last 12 months.</p> }
                @if (a.withheld.length) { <p class="muted">{{ kindWords(a.withheld) }} are not in your access.</p> }
              } @else { <p class="muted" role="status">Loading the applications…</p> }
            </section>
          }
          </div>
          <div class="side">
          <app-action-rail [actions]="railActions()" calm="Nothing on this household needs your action." />
            <section class="card box" aria-labelledby="sc-h">
              <div class="bar-h"><h2 id="sc-h">Sectors</h2>@if (canVulnerability() && d.families[0]) { <a class="link" [routerLink]="['/residents/household-vulnerability/profile', d.families[0].id]">Vulnerability record</a> }</div>
              @let sc = sectors();
              <ul class="tiles" aria-label="Living members by sector">
                @for (t of sc.tiles; track t.cls) {
                  <li [class.zero]="!t.n"><span class="ti" aria-hidden="true"><app-icon [name]="t.icon" [size]="16" /></span><span class="tv"><b>{{ t.n }}</b><span> {{ t.label }}</span></span></li>
                }
              </ul>
              @if (sc.others) { <p class="muted foot">Also {{ sc.others }}</p> }
            </section>
            <section class="card box onapp" aria-labelledby="ap-h">
              <h2 id="ap-h">On the app</h2>
              @let o = onApp();
              <div class="oa">
              <div class="ring"><app-ring-gauge [share]="o.total ? o.linked / o.total : 0" [size]="104" [showText]="false" [label]="o.sentence" /><span class="rt" aria-hidden="true"><b>{{ o.linked }}/{{ o.total }}</b><span>{{ o.total === 1 ? 'member' : 'members' }}</span></span></div>
              <p class="chips">@if (o.headVerified) { <span class="pill plain tone-green">Head verified</span> }<span class="pill plain tone-slate">{{ o.total - o.linked }} without the app</span></p>
              </div>
            </section>
          </div>
        </div>

        <section class="card homes" aria-labelledby="hm-h">
          <h2 id="hm-h">Home</h2>
          <ng-container [ngTemplateOutlet]="homeList" />
          @if (canEdit()) { <button type="button" class="link" (click)="editHome()" aria-label="Edit the household's home details">Edit</button> }
        </section>
        <ng-container [ngTemplateOutlet]="removeDialog" />
      </div>
    }

    <ng-template #homeList>
      <ul class="htiles">
        @for (t of homeStrip(); track t.key) {
          <li [class.blank]="!t.full" [title]="t.label + ': ' + (t.full || 'Not recorded')">
            <app-icon [name]="t.icon" [size]="16" />
            <b aria-hidden="true">{{ t.short }}</b><span class="k" aria-hidden="true">{{ t.label }}</span>
            <span class="sr-only">{{ t.label }}: {{ t.full || 'Not recorded' }}</span>
            @if (updated().has('info:' + t.key)) { <span class="pill tone-gold upd">Updated</span> }
          </li>
        }
      </ul>
    </ng-template>

    <!-- Somebody without the right to change it reads why there is no button, and who can (28 Dec 2026). -->
    <ng-template #readOnly>
      <app-who-can tab="residents" item="Households" action="Edit" [barangay]="h()!.barangay" lead="You can read this household, but not change it." verb="correct it" orElse="the Super Admin" />
    </ng-template>

    <ng-template #homeForm>
      <form class="stack" [class.card]="!panel()" [class.mform]="panel()" style="gap: var(--s-3)" aria-labelledby="he-h" (submit)="saveHome($event)">
        <h2 id="he-h">Edit the household</h2>
        <div class="grid">
          <label class="field">Family name<span class="req-mark" aria-hidden="true">*</span><input aria-required="true" [value]="home()['family_name']" (input)="setHome('family_name', $any($event.target).value)" /></label>
          <label class="field">Purok or sitio<input [value]="home()['sitio_purok']" (input)="setHome('sitio_purok', $any($event.target).value)" /></label>
          <label class="field wide">Address<input [value]="home()['complete_address']" (input)="setHome('complete_address', $any($event.target).value)" /></label>
          @for (o of optionFields; track o[0]) {
            <label class="field">{{ o[1] }}<select (change)="setHome(o[0], $any($event.target).value)"><option value="">Not known</option>@for (x of options[o[0]]; track x) { <option [value]="x" [selected]="home()[o[0]] === x">{{ optionLabel(x) }}</option> }</select></label>
          }
          <label class="field">Rooms<input type="number" min="0" max="100" [value]="home()['number_of_rooms']" (input)="setHome('number_of_rooms', $any($event.target).value)" /></label>
          <label class="field">Internet<select (change)="setHome('has_internet_access', $any($event.target).value)"><option value="">Not known</option><option value="yes" [selected]="home()['has_internet_access'] === 'yes'">Yes</option><option value="no" [selected]="home()['has_internet_access'] === 'no'">No</option></select></label>
          <label class="field">Monthly income<input [value]="home()['monthly_income']" (input)="setHome('monthly_income', $any($event.target).value)" placeholder="₱10,000 – ₱20,000" /></label>
        </div>
        <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !home()['family_name'].trim()">{{ busy() ? 'Saving…' : 'Save the household' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
        @if (!busy() && !home()['family_name'].trim()) { <p class="muted" role="status">Still needed: family name.</p> }
      </form>
    </ng-template>

    <ng-template #memberForm>
      <form class="stack mform" style="gap: var(--s-2)" [attr.aria-label]="editing() === 'add' ? 'Add a member' : 'Edit ' + member()?.full_name" (submit)="saveMember($event)">
        <h3 id="mf-h">{{ editing() === 'add' ? 'Add a member' : 'Edit ' + member()?.full_name }}</h3>
        <!-- A tester's question (28 Dec 2026): two households of one import that belong together. -->
        @if (editing() === 'add') { <p class="muted">Two households that belong together? Use Combine with another household instead.</p> }
        <div class="grid">
          @if (editing() === 'add') {
            <label class="field">Resident number to link (Optional)<input [value]="mf().link" (input)="setM('link', $any($event.target).value)" placeholder="MM-RES-2024-9102" /></label>
            <label class="field">Full name {{ mf().link ? '(from the linked resident)' : '' }}@if (!mf().link.trim()) {<span class="req-mark" aria-hidden="true">*</span>}<input [attr.aria-required]="!mf().link.trim() ? 'true' : null" [value]="mf().full_name" (input)="setM('full_name', $any($event.target).value)" [disabled]="!!mf().link" /></label>
            @if (!mf().link.trim()) {
              <fieldset class="choice" aria-describedby="channel-hint"><legend>How did this resident register?<span class="req-mark" aria-hidden="true">*</span></legend>
                <label class="tick"><input type="radio" name="reg-channel" value="walk_in" [checked]="mf().channel === 'walk_in'" (change)="setM('channel', 'walk_in')" /> Walk-in</label>
                <label class="tick"><input type="radio" name="reg-channel" value="outreach" [checked]="mf().channel === 'outreach'" (change)="setM('channel', 'outreach')" /> Outreach</label>
                <span id="channel-hint" class="muted">Outreach: registered by staff away from the office, for example a barangay visit.</span>
              </fieldset>
            }
          }
          <label class="field">Relationship to the head<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" (change)="setM('relationship_to_head', $any($event.target).value)"><option value="">Choose one</option>@for (x of relationships; track x) { <option [value]="x" [selected]="mf().relationship_to_head === x">{{ optionLabel(x) }}</option> }</select></label>
          <label class="field">Sex<select (change)="setM('sex', $any($event.target).value)">@if (!member()?.sex) { <option value="" [selected]="!mf().sex">Choose</option> }@for (x of sexes; track x) { <option [value]="x" [selected]="mf().sex === x">{{ optionLabel(x) }}</option> }</select></label>
          <label class="field">Date of birth<input type="date" [value]="mf().birthdate" (input)="setM('birthdate', $any($event.target).value)" /></label>
          <label class="field">Civil status<select (change)="setM('civil_status', $any($event.target).value)">@if (!member()?.civil_status) { <option value="" [selected]="!mf().civil_status">Choose</option> }@for (x of civil; track x) { <option [value]="x" [selected]="mf().civil_status === x">{{ optionLabel(x) }}</option> }</select></label>
          <label class="field">Occupation<input [value]="mf().occupation" (input)="setM('occupation', $any($event.target).value)" /></label>
          @if (editing() === 'member') {
            @if (member()?.linked_account_id) {
              <label class="tick"><input type="checkbox" [checked]="mf().unlink" (change)="setM('unlink', $any($event.target).checked)" /> Unlink the resident account (the member stays listed)</label>
            } @else {
              <label class="field">Link a resident account (resident number)<input [value]="mf().link" (input)="setM('link', $any($event.target).value)" placeholder="MM-RES-2024-9102" /></label>
              <fieldset class="choice" aria-describedby="channel-hint-edit"><legend>How did this resident register?</legend>
                <label class="tick"><input type="radio" name="reg-channel-edit" value="walk_in" [checked]="mf().channel === 'walk_in'" (change)="setM('channel', 'walk_in')" /> Walk-in</label>
                <label class="tick"><input type="radio" name="reg-channel-edit" value="outreach" [checked]="mf().channel === 'outreach'" (change)="setM('channel', 'outreach')" /> Outreach</label>
                <span id="channel-hint-edit" class="muted">Outreach: registered by staff away from the office, for example a barangay visit. A correction is kept in the record's history.</span>
              </fieldset>
            }
          }
        </div>
        <fieldset class="stack" style="gap: var(--s-1); border: 0; padding: 0; margin: 0"><legend class="muted">Sectors</legend>
          <div class="wrap" style="gap: var(--s-1) var(--s-3)">@for (c of classes; track c) { <label class="tick"><input type="checkbox" [checked]="mf().classes.includes(c)" (change)="toggleClass(c)" /> {{ optionLabel(c) }}</label> }</div>
          <!-- Sakuna step 5 (Kim, 19 Nov 2026): a Farmer's RSBSA number and a Fisherfolk's FishR number, while that sector is ticked. -->
          @if (shownNumbers().length || mf().classes.includes(fourPs)) {
            <div class="grid">@if (mf().classes.includes(fourPs)) { <app-four-ps-since [value]="mf().four_ps_since" (change)="setM('four_ps_since', $event ?? '')" /> }@for (n of shownNumbers(); track n.key) { <label class="field">{{ n.label }} (Optional)<input [name]="'m-' + n.key" maxlength="40" autocomplete="off" [value]="mf()[n.key]" (input)="setM(n.key, $any($event.target).value)" /></label> }</div>
          }
        </fieldset>
        <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !memberReady()">{{ busy() ? 'Saving…' : editing() === 'add' ? 'Add the member' : 'Save the member' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
        @if (!busy() && !memberReady()) { <p class="muted" role="status">{{ memberNeeds() }}</p> }
      </form>
    </ng-template>

    <ng-template #removeDialog>
      @if (removing(); as m) {
        <app-confirm-dialog [title]="'Remove ' + m.full_name + '?'" confirmLabel="Remove from the household" [danger]="true" [busy]="busy()" (confirm)="remove(m)" (cancel)="removing.set(null)">
          <p>{{ m.full_name }} leaves this household.{{ m.linked_account_id ? ' Their resident account is not touched.' : '' }} The change shows in the head's profile history.</p>
        </app-confirm-dialog>
      }
    </ng-template>
  `,
})
export class LiveHouseholdPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  /** Links to a resident's page only for someone who may open the registry (the server's rule for that page). */
  protected readonly canRegistry = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  /** Who changed this family's address, and when: its history, for someone who may read the Audit log (L24). */
  protected readonly canHistory = computed(() => canOpenSub(this.access.current(), 'access', 'audit-log'));
  private readonly api = inject(ResidentsApi);
  private readonly routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  /** The household to show when this is the households list's panel (the page itself takes it from the route). */
  readonly householdId = input('');
  /** Shown as the households list's side panel: its actions at the top, then the members. */
  readonly panel = input(false);
  readonly id = computed(() => this.householdId() || this.routeId());
  private shownId = '';
  private loads = 0;
  protected readonly h = signal<HouseholdDetail | null>(null);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The Sectors card links to the family's vulnerability record for someone who may open it. */
  protected readonly canVulnerability = computed(() => canOpenSub(this.access.current(), 'residents', 'household-vulnerability'));
  /** The first family's vulnerability record (the page only), for the need marks on the member cards and the rail. */
  protected readonly support = signal<VulnerabilityBundle | null>(null);
  private readonly vulnerability = inject(VulnerabilityApi);
  /** Reading a family's vulnerability record needs that sub function and View on it (the family page's own rule). */
  protected readonly canSupport = computed(
    () => this.canVulnerability() && can(this.access.current(), 'residents', 'Household vulnerability', 'View'),
  );
  /** The members' applications of the last 12 months (the page only; the panel does not show them). */
  protected readonly apps = signal<HouseholdApplications | null>(null);
  protected readonly appsError = signal('');
  /** The timeline card lists the applications instead ("See all"). */
  protected readonly listing = signal(false);
  protected readonly timelineLegend: LegendItem[] = [
    { label: 'Dokyu', tone: 'var(--slate)', kind: 'ring' },
    { label: 'Tulong', tone: 'var(--slate)', kind: 'square' },
  ];
  protected readonly kindWords = kindWords;
  protected readonly peso = peso;
  protected readonly chips = sectorChips;

  constructor() {
    effect(() => {
      const id = this.id();
      this.access.current();
      untracked(() => {
        if (id !== this.shownId) this.switchTo(id);
        if (id) void this.load();
      });
    });
    // Leaving the page is like choosing another household: what a save answers after that is said in a toast.
    inject(DestroyRef).onDestroy(() => (this.shownId = ''));
    // A lost answer comes by itself, not by a press, but from then on there is something to lose: leaving asks.
    effect(() => {
      if (this.card()?.unsure()) untracked(() => this.typed.touch());
    });
  }

  protected readonly canEdit = computed(() => can(this.access.current(), 'residents', 'Households', 'Edit'));
  protected readonly editing = signal<'' | 'home' | 'member' | 'add' | 'combine'>('');
  /** The card "Combine two households into one", while it is open. */
  private readonly card = viewChild(HouseholdCombine);
  /** The list's link asks for that card (?combine=1). */
  private openCombine = this.route.snapshot?.queryParamMap?.get('combine') === '1';
  protected readonly busy = signal(false);
  protected readonly saved = signal('');
  protected readonly failed = signal('');
  /** The last failure was "already combined with another one": the household that has these people now, for a link beside it. */
  protected readonly goneTo = signal('');
  /** The last failure was a version conflict: shown as a warning, with the values the other person changed tagged. */
  protected readonly conflict = signal(false);
  /** `info:<field>`, `<memberId>:<field>` or `<memberId>:new` for what changed in the reload after a conflict. */
  protected readonly updated = signal<Set<string>>(new Set());
  protected readonly removing = signal<HouseholdMember | null>(null);
  protected readonly member = signal<HouseholdMember | null>(null);
  protected readonly home = signal<Record<string, string>>({ family_name: '' });
  protected readonly mf = signal<MemberForm>(blankMember());
  protected readonly options = HOUSEHOLD_OPTIONS as unknown as Record<string, readonly string[]>;
  protected readonly optionFields: [string, string][] = [
    ['housing_ownership', 'Housing'],
    ['housing_type', 'House type'],
    ['water_source', 'Water'],
    ['toilet_facility', 'Toilet'],
    ['electricity_source', 'Electricity'],
  ];
  protected readonly relationships = RELATIONSHIPS;
  protected readonly optionLabel = optionLabel;
  protected readonly sexes = SEX;
  protected readonly fourPs = FOUR_PS_SECTOR;
  protected readonly civil = CIVIL_STATUS;
  protected readonly classes = CLASSES;

  /** The form as it was opened: only what the person changed since then counts as typed. */
  private openedAs = '';
  private formNow() {
    const mode = this.editing();
    if (mode === 'combine') return this.card()?.work() ?? '';
    return mode ? JSON.stringify(mode === 'home' ? this.home() : this.mf()) : '';
  }
  /** Back, a link, another form or another household asks before a changed form goes. */
  readonly typed = typedWork({
    read: () => ({ form: this.formNow() === this.openedAs ? '' : this.formNow() }),
    ask: () =>
      this.card()?.unsure()
        ? 'We don’t know if the households were combined. Leave anyway? Open the household again to check.'
        : 'This isn’t saved yet. Leave it and discard what you entered?',
    saved: () => !this.editing() || this.busy() || !!this.card()?.busy(),
  });
  /** Why the member's Save button is grey. */
  protected memberNeeds() {
    const f = this.mf();
    const list: string[] = [];
    if (this.editing() === 'add' && !f.link.trim()) {
      if (!f.full_name.trim()) list.push('full name');
      if (!f.channel) list.push('how they registered');
    }
    if (!f.relationship_to_head) list.push('relationship to the head');
    return stillNeeded(list);
  }

  protected cancel() {
    if (!this.typed.leave()) return;
    this.editing.set('');
    this.failed.set('');
  }
  protected editHome() {
    if (!this.typed.leave()) return;
    const d = this.h()!;
    const i = d.info;
    const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
    this.home.set({
      family_name: d.families[0]?.family_name ?? '',
      sitio_purok: d.purok ?? '',
      complete_address: d.address ?? '',
      housing_ownership: str(i['housing_ownership']),
      housing_type: str(i['housing_type']),
      water_source: str(i['water_source']),
      toilet_facility: str(i['toilet_facility']),
      electricity_source: str(i['electricity_source']),
      number_of_rooms: str(i['number_of_rooms']),
      monthly_income: str(i['monthly_income']),
      has_internet_access: i['has_internet_access'] === true ? 'yes' : i['has_internet_access'] === false ? 'no' : '',
    });
    this.start('home');
  }
  protected setHome(k: string, v: string) {
    this.home.update((h) => ({ ...h, [k]: v }));
  }
  protected saveHome(e: Event) {
    e.preventDefault();
    const d = this.h()!;
    const h = this.home();
    const orNull = (v: string) => (v.trim() === '' ? null : v.trim());
    const household: Record<string, string | number | boolean | null> = {
      sitio_purok: orNull(h['sitio_purok']),
      complete_address: orNull(h['complete_address']),
      monthly_income: orNull(h['monthly_income']),
      number_of_rooms: h['number_of_rooms'] === '' ? null : Number(h['number_of_rooms']),
      has_internet_access: h['has_internet_access'] === '' ? null : h['has_internet_access'] === 'yes',
    };
    for (const [k] of this.optionFields) household[k] = orNull(h[k]);
    void this.write(
      () => this.api.editHousehold(d.id, { family_name: h['family_name'].trim(), household, expected_version: d.version }),
      'Household saved.',
      'household',
    );
  }

  protected addMember() {
    if (!this.typed.leave()) return;
    this.mf.set(blankMember());
    this.member.set(null);
    this.start('add');
  }
  /** A removal ends what else is open on the page, such as the choices for combining: asked first, as for every other button. */
  protected askRemove(m: HouseholdMember) {
    if (!this.typed.leave()) return;
    this.removing.set(m);
  }
  protected editMember(m: HouseholdMember) {
    if (!this.typed.leave()) return;
    this.member.set(m);
    this.mf.set({
      ...blankMember(),
      classes: [...(m.classes ?? [])],
      rsbsa_no: m.rsbsa_no ?? '',
      fishr_no: m.fishr_no ?? '',
      four_ps_since: m.four_ps_since ?? '',
      full_name: m.full_name,
      relationship_to_head: m.relationship_to_head,
      sex: m.sex ?? '',
      birthdate: m.birthdate ?? '',
      civil_status: m.civil_status ?? '',
      occupation: m.occupation ?? '',
      channel: m.registration_channel ?? '',
    });
    this.start('member');
  }
  protected setM<K extends keyof MemberForm>(k: K, v: MemberForm[K]) {
    this.mf.update((f) => ({ ...f, [k]: v }));
  }
  protected toggleClass(c: string) {
    this.mf.update((f) => ({ ...f, classes: f.classes.includes(c) ? f.classes.filter((x) => x !== c) : [...f.classes, c] }));
  }
  /** The registry number fields whose sector is ticked in the member form. */
  protected readonly shownNumbers = computed(() => REGISTRY_NUMBERS.filter((n) => this.mf().classes.includes(n.sector)));
  /** Sector flags and registry numbers for a member write: all ticked ones on an add, only the changed ones on an edit. */
  private sectorFields(f: MemberForm, was: HouseholdMember | null): MemberWrite {
    const out: MemberWrite = {};
    const before = was?.classes ?? [];
    for (const c of CLASSES) {
      const on = f.classes.includes(c);
      if (was ? on !== before.includes(c) : on) out[CLASS_FLAGS[c]] = on;
    }
    for (const n of REGISTRY_NUMBERS) {
      const v = registryNo(f[n.key], f.classes.includes(n.sector));
      if (was ? v !== (was[n.key] ?? null) : v !== null) out[n.key] = v;
    }
    const since = fourPsSince(f.four_ps_since, f.classes.includes(FOUR_PS_SECTOR));
    if (was ? since !== (was.four_ps_since ?? null) : since !== null) out.four_ps_since = since;
    return out;
  }
  protected memberReady() {
    const f = this.mf();
    // Q-53: a person added without an account needs Walk-in or Outreach; a linked account registered in the app.
    return !!f.relationship_to_head && (this.editing() === 'member' || !!f.link.trim() || (!!f.full_name.trim() && !!f.channel));
  }
  protected saveMember(e: Event) {
    e.preventDefault();
    const d = this.h()!;
    const f = this.mf();
    const orNull = (v: string) => (v.trim() === '' ? null : v.trim());
    if (this.editing() === 'add') {
      const body: MemberWrite = { relationship_to_head: f.relationship_to_head, expected_version: d.version };
      if (f.link.trim()) body.linked_account_id = f.link.trim();
      else {
        body.full_name = f.full_name.trim();
        if (f.channel) body.registration_channel = f.channel;
      }
      if (f.sex) body.sex = f.sex;
      if (f.birthdate) body.birthdate = f.birthdate;
      if (f.civil_status) body.civil_status = f.civil_status;
      if (f.occupation.trim()) body.occupation = f.occupation.trim();
      Object.assign(body, this.sectorFields(f, null));
      void this.write(() => this.api.addMember(d.id, body), 'Member added.', 'household');
      return;
    }
    const m = this.member()!;
    const body: MemberWrite = { expected_version: m.version };
    if (f.relationship_to_head !== m.relationship_to_head) body.relationship_to_head = f.relationship_to_head;
    if (orNull(f.sex) !== (m.sex ?? null)) body.sex = orNull(f.sex);
    if (orNull(f.birthdate) !== (m.birthdate ?? null)) body.birthdate = orNull(f.birthdate);
    if (orNull(f.civil_status) !== (m.civil_status ?? null)) body.civil_status = orNull(f.civil_status);
    if (orNull(f.occupation) !== (m.occupation ?? null)) body.occupation = orNull(f.occupation);
    Object.assign(body, this.sectorFields(f, m));
    if (f.unlink) body.linked_account_id = null;
    else if (f.link.trim()) body.linked_account_id = f.link.trim();
    // A staff-entered person's channel may be corrected; the server audits it.
    if (!m.linked_account_id && !f.link.trim() && f.channel && f.channel !== (m.registration_channel ?? ''))
      body.registration_channel = f.channel;
    void this.write(() => this.api.editMember(d.id, m.id, body), m.full_name + ' saved.', 'member', m.full_name);
  }
  protected remove(m: HouseholdMember) {
    const d = this.h()!;
    void this.write(
      () => this.api.removeMember(d.id, m.id, m.version),
      m.full_name + ' was removed from the household.',
      'member',
      m.full_name,
    );
  }

  /** "Combine with another household": its own card (household-combine.ts), on the full page only. */
  protected combine() {
    if (!this.typed.leave()) return;
    this.start('combine');
  }
  /** Cancelled, or nothing more can be done there. `again`: the household may have changed, so it is read once more. */
  protected closeCombine(again: boolean) {
    if (!this.typed.leave()) return;
    this.editing.set('');
    this.failed.set('');
    if (again) void this.load();
  }
  /** Combined. Everything is read again, and when the other household is the one that stays, the page moves over to it. */
  protected combined(x: CombineDone) {
    const moved = x.home.id !== this.h()?.id;
    if (moved) this.switchTo(x.home.id);
    this.editing.set('');
    this.h.set(x.home);
    this.saved.set(x.said);
    this.toasts.success(x.said);
    // The new address reads the household by itself.
    if (moved) void this.router.navigate(['/residents/household', x.home.id], { replaceUrl: true });
    else void this.load();
    afterNextRender(() => document.getElementById('hh-h')?.scrollIntoView?.({ block: 'nearest' }), { injector: this.injector });
  }

  private start(mode: 'home' | 'member' | 'add' | 'combine') {
    this.saved.set('');
    this.failed.set('');
    this.conflict.set(false);
    this.updated.set(new Set());
    this.editing.set(mode);
    this.openedAs = this.formNow();
    // The form opens where the person may not be looking (in the list's panel under the members): bring it into view.
    if (mode === 'combine') return revealPart(this.host, this.injector, '#hcb-h');
    // The form itself, not its title: on a phone the title alone came to the lower edge, and the first box stayed below it.
    const heading = mode === 'home' ? 'he-h' : 'mf-h';
    afterNextRender(() => document.getElementById(heading)?.closest('form')?.scrollIntoView?.({ block: 'nearest' }), {
      injector: this.injector,
    });
  }

  /** Another household was chosen, or the page was left, before the answer came: the form is gone, so a toast says it. */
  private notSaved(whose: string, e: unknown) {
    this.toasts.error(
      whose +
        (noAnswer(e)
          ? ': we don’t know if your change was saved. Open it again and check.'
          : e instanceof ApiError && e.code === 'VERSION_CONFLICT'
            ? ': your change was not saved, because someone else changed it first. Open it again and make your change there.'
            : ': your change was not saved. ' + householdError(e)),
    );
  }

  /** Runs a household write. Its reply is the whole household page; a conflict reloads it and says whose change won. */
  private async write(run: () => Promise<HouseholdDetail>, done: string, what: 'household' | 'member', name = '') {
    if (this.busy()) return;
    const at = this.shownId,
      whose = (this.h()?.families[0]?.family_name || this.h()?.head?.name || 'This') + ' household';
    this.busy.set(true);
    this.failed.set('');
    this.goneTo.set('');
    this.conflict.set(false);
    this.updated.set(new Set());
    this.saved.set('');
    try {
      const reply = await run();
      if (at !== this.shownId) {
        this.toasts.success(whose + ': ' + done); // another household was chosen, or the page was left, meanwhile
        return;
      }
      this.h.set(reply);
      this.editing.set('');
      this.removing.set(null);
      this.saved.set(done);
      this.toasts.success(done);
    } catch (e) {
      if (at !== this.shownId) return this.notSaved(whose, e);
      this.removing.set(null);
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        this.editing.set('');
        const before = this.h();
        await this.load();
        if (at !== this.shownId) return this.notSaved(whose, e);
        this.updated.set(changedKeys(before, this.h()));
        this.conflict.set(true);
        this.failed.set(
          (what === 'member' ? 'Someone else changed ' + name : 'Someone else changed this household') +
            ' while you had it open. It has been reloaded with their changes; check it and make your change again.',
        );
      } else {
        this.failed.set(householdError(e));
        // "Open that household to make the change there.": the form stays open, so what was typed can be copied.
        if (e instanceof ApiError && e.code === 'HOUSEHOLD_COMBINED')
          this.goneTo.set((e.details as { household_id?: string } | null | undefined)?.household_id ?? '');
      }
      // It is said at the top, and the form or the member's row is often far below it.
      revealAlert(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }

  /** The head's own record (age, occupation), when the person may open residents. */
  protected readonly headRecord = signal<ResidentDetail | null>(null);
  /** 30 Dec 2026: parts of the page that could not be read just now; without a word the head counted as "Not recorded". */
  private readonly headUnread = signal(false);
  /** The head's own record is on its way: nothing is printed yet, or the paper would say "Not recorded" for them. */
  protected readonly headReading = signal(false);
  private readonly supportUnread = signal(false);
  protected readonly missingParts = computed(() => {
    const head = this.headUnread(),
      help = this.supportUnread();
    if (!head && !help) return '';
    if (!head) return 'Who needs help in this family couldn’t be read just now.';
    return `The age, sex and work of the head of household couldn’t be read just now, so they show as not recorded${help ? '. Who needs help couldn’t be read either' : ''}.`;
  });
  /** Reads only the parts that failed: a form that is open keeps the household it was opened from. */
  protected readParts() {
    const d = this.h();
    if (!d) return;
    if (this.headUnread()) void this.loadHead(d, this.loads);
    if (this.supportUnread()) void this.loadSupport(d, this.loads);
  }

  /** The head of household first ("Head"), then the members, so the rows add up to the people count. */
  protected rowsOf(f: HouseholdDetail['families'][number]): HouseholdMember[] {
    const d = this.h();
    const head = d?.head;
    if (!f.id) return otherFamilyRows(f);
    if (!head || f.head_name !== head.name || f.members.some((m) => m.linked_account_id === head.account_id)) return f.members;
    const r = this.headRecord();
    return [
      {
        id: 'head-' + head.account_id,
        full_name: head.name,
        relationship_to_head: 'Head',
        sex: r?.sex ?? null,
        age: r?.age ?? null,
        birthdate: r?.birthdate ?? null,
        civil_status: r?.civilStatus ?? null,
        occupation: r?.occupation ?? null,
        educational_attainment: r?.education ?? null,
        classes: r?.classes ?? [],
        four_ps_since: r?.fourPsSince ?? null,
        linked_account_id: head.account_id,
        uses_app: head.uses_app,
        deceased_on: r?.deceasedOn ?? null,
        moved_out_on: r?.movedOutOn ?? null,
        moved_to: r?.movedTo ?? null,
      },
      ...f.members,
    ];
  }
  protected ageOf(m: HouseholdMember) {
    return ageOf(m);
  }
  /** The Age column shows only when someone in the household has an age or a birth date. */
  protected readonly hasAges = computed(() => {
    const d = this.h();
    if (!d) return false;
    return d.families.concat(d.other_families).some((f) => this.rowsOf(f).some((m) => this.ageOf(m) !== null));
  });

  /** Everyone listed in the household who is alive and has not moved out, the head first: the figures count them. */
  protected readonly people = computed(() => {
    const d = this.h();
    return d
      ? d.families
          .concat(d.other_families)
          .flatMap((f) => this.rowsOf(f))
          .filter(living)
      : [];
  });
  protected readonly ages = computed(() => ageCardsOf(this.people()));
  protected readonly sectors = computed(() => sectorCounts(this.people()));
  protected readonly education = computed(() => educationOf(this.people()));
  protected readonly work = computed(() => workOf(this.people()));
  protected readonly educationLegend = computed(() => legendOf(this.education()));
  protected readonly workLegend = computed(() => legendOf(this.work()));
  protected readonly homeStrip = computed(() => homeTiles(this.h()?.info ?? {}));
  protected readonly statusParts = computed(() => statusParts(this.apps()?.counts ?? { dokyu: null, tulong: null }));
  /** Members who can sign in to the app, of everyone counted. */
  protected readonly onApp = computed(() => {
    const all = this.people();
    // QA (10 Dec 2026): a head added by staff or imported from a file has a record but no sign-in, so is not "on the app".
    const headSource = this.headRecord()?.source;
    const headOff = headSource === 'Barangay Encoder' || headSource === 'Imported';
    // The same fact as the mark in each row; an older server doesn't send it (2 Jan 2027).
    const linked = all.filter(
      (m) => m.uses_app ?? (!!m.linked_account_id && !(headOff && m.relationship_to_head === 'Head' && m.id.startsWith('head-'))),
    ).length;
    return {
      total: all.length,
      linked,
      headVerified: this.headRecord()?.status === 'Verified',
      sentence: linked + ' of ' + all.length + (all.length === 1 ? ' member has' : ' members have') + ' an account in the app',
    };
  });
  /** "Barangay Tawad · Purok 3 · 1 family · 4 people · updated 20 Nov 2026" (without the date when there is none). */
  protected readonly subline = computed(() => {
    const d = this.h();
    if (!d) return '';
    const n = d.counts.families,
      p = d.counts.residents;
    return [
      barangayName(d.barangay),
      d.purok?.trim(),
      n + (n === 1 ? ' family' : ' families'),
      p + (p === 1 ? ' person' : ' people'),
      d.updated_at ? 'updated ' + fmtDate(d.updated_at) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });
  /** "Head · 71 · Female · 4Ps member since March 2019": what is recorded of relationship, age, sex and 4Ps. */
  protected lineOf(m: HouseholdMember) {
    const age = ageOf(m),
      since = fourPsText(m.four_ps_since);
    return [
      optionLabel(m.relationship_to_head),
      age === null ? '' : String(age),
      optionLabel(m.sex),
      since ? FOUR_PS_LABEL + ' ' + since : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  /** "The Cruz household (Maria Cruz) was combined with this one on 2 Jan 2027.", under the household's name. */
  protected readonly combinedLines = computed(() =>
    (this.h()?.combined ?? []).map(
      (c) =>
        `The ${homeName(c.family_name, c.head_name)} household (${c.head_name}) was combined with this one${c.at ? ' on ' + fmtDate(c.at) : ''}.`,
    ),
  );
  /** One clean sheet with the household, its home and everybody in it (testers, 2 Jan 2027). Built from what the page shows. */
  protected print() {
    const d = this.h();
    if (!d) return;
    const head = d.head,
      address = d.address?.trim(),
      listed = !!head && this.allRows().some((m) => m.id === 'head-' + head.account_id);
    printSheet(
      householdSheet({
        name: d.families[0]?.family_name || d.head?.name || '',
        lines: [
          this.subline(),
          address ? 'Address: ' + address : 'No address is recorded',
          !listed || this.headRecord()
            ? ''
            : this.headUnread()
              ? 'The age, sex, work and sectors of the head of household couldn’t be read when this was printed. Print it again later.'
              : 'The age, sex, work and sectors of the head of household are not on this sheet: they stand in the Resident registry, which the person who printed it can’t open.',
        ],
        info: d.info,
        families: d.families.concat(d.other_families).map((f) => ({ name: f.family_name, rows: this.rowsOf(f) })),
        by: this.access.current().role,
      }),
    );
  }
  /** After a conflict reload: something of this member changed. */
  protected changedMember(m: HouseholdMember) {
    return [...this.updated()].some((k) => k.startsWith(m.id + ':') && k !== m.id + ':new');
  }

  /** Another household chosen in the list's panel: nothing of the one before stays on screen. */
  private switchTo(id: string) {
    this.shownId = id;
    this.loads++;
    this.h.set(null);
    this.headRecord.set(null);
    this.headUnread.set(false);
    this.support.set(null);
    this.supportUnread.set(false);
    this.apps.set(null);
    this.appsError.set('');
    this.listing.set(false);
    this.editing.set('');
    this.removing.set(null);
    this.member.set(null);
    this.saved.set('');
    this.failed.set('');
    this.conflict.set(false);
    this.updated.set(new Set());
  }

  async load() {
    const mine = ++this.loads;
    this.error.set('');
    this.missing.set('');
    try {
      const asked = this.id(),
        d = await this.api.household(asked);
      if (mine !== this.loads) return;
      // It became part of another household while the card was open: what was chosen there belongs to neither now.
      if (this.editing() === 'combine' && this.h() && this.h()!.id !== d.id) this.editing.set('');
      this.headRecord.set(null);
      this.h.set(d);
      if (!this.panel()) {
        void this.loadApps();
        void this.loadSupport(d, mine);
        this.arrived(d, asked);
      }
      void this.loadHead(d, mine);
    } catch (e) {
      if (mine !== this.loads) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 403))
        this.missing.set(e.status === 404 ? 'There is no household with this link.' : describeError(e));
      else this.error.set(describeError(e));
    }
  }
  /**
   * An old link to a household that was combined into this one: the server answers with the household that stays, so the
   * address is corrected (the line under the name says what happened). The list's link "Combine with another household"
   * opens the card, once.
   */
  private arrived(d: HouseholdDetail, asked: string) {
    const start = this.openCombine;
    this.openCombine = false;
    if (asked !== d.id && d.combined?.some((c) => c.household_id === asked || c.head_account_id === asked)) {
      this.shownId = d.id;
      void this.router.navigate(['/residents/household', d.id], { replaceUrl: true });
    } else if (start) {
      // Without it in the address, a page that is loaded again after the save doesn't start over.
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { combine: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      if (this.canEdit() && d.families.length) this.start('combine');
    }
  }
  /** The head's own record, when the person may open residents. A refusal is not a failed read: they may not see it. */
  private async loadHead(d: HouseholdDetail, mine: number) {
    this.headReading.set(!!d.head && this.canRegistry());
    if (!d.head || !this.canRegistry()) return this.headUnread.set(false);
    try {
      const r = await this.api.resident(d.head.account_id);
      if (mine !== this.loads) return;
      this.headRecord.set(r);
      this.headUnread.set(false);
    } catch (e) {
      if (mine === this.loads) this.headUnread.set(!refused(e));
    } finally {
      if (mine === this.loads) this.headReading.set(false);
    }
  }
  /** The first family's vulnerability record, when the person may read it; without it the cards have no need row. */
  private async loadSupport(d: HouseholdDetail, mine: number) {
    const f = d.families[0];
    if (!f || !this.canSupport()) return this.supportUnread.set(false);
    try {
      const b = await this.vulnerability.family(f.id);
      if (mine !== this.loads) return;
      this.support.set(b);
      this.supportUnread.set(false);
    } catch (e) {
      if (mine !== this.loads) return;
      this.support.set(null);
      this.supportUnread.set(!refused(e));
    }
  }
  /** The members' Dokyu requests and Tulong applications for the charts; the server leaves out a kind the person cannot open. */
  async loadApps() {
    const mine = this.loads;
    const id = this.h()?.id ?? this.id();
    this.appsError.set('');
    try {
      const a = await this.api.householdApplications(id);
      if (mine === this.loads) this.apps.set(a);
    } catch (e) {
      if (mine === this.loads) this.appsError.set(describeError(e));
    }
  }
  /** Up to two initials for a member's dot. */
  protected initials(name: string) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .filter((_, i, all) => i === 0 || i === all.length - 1)
      .join('')
      .toUpperCase();
  }
  /** A member's flags on their card: the sector chips, and Infant under one year old. */
  protected flagsOf(m: HouseholdMember) {
    return [...sectorChips(m), ...(ageOf(m) === 0 ? ['Infant'] : [])];
  }
  /** The member's three need marks from the family's vulnerability record; null when the record has no such member. */
  protected needsOf(m: HouseholdMember): NeedMark[] | null {
    const b = this.support();
    if (!b) return null;
    const id = m.id.startsWith('head-') ? b.identity.head_individual_id : m.id;
    const s = b.state.members.find((x) => x.individual_id === id);
    return s ? (['medical', 'mobility', 'assisted'] as const).map((domain) => ({ domain, status: s[domain].status })) : null;
  }
  /** Members of the first family whose vulnerability record marks any need as help needed. */
  private readonly needHelp = computed(() => {
    const b = this.support();
    return b
      ? b.state.members.filter(
          (m) => m.medical.status === 'required' || m.mobility.status === 'required' || m.assisted.status === 'required',
        ).length
      : null;
  });
  protected readonly headPill = computed(() =>
    this.headRecord()?.status === 'Verified' ? { label: 'Head verified', tone: 'green' } : null,
  );
  /** The head card's tiles: the household's own people and applications, counted from its records. */
  protected readonly counts = computed((): CountTile[] => {
    const people = this.people().length;
    const a = this.apps();
    const fourPs = this.sectors().tiles.find((t) => t.cls === '4Ps Beneficiary')?.n ?? 0;
    const help = this.needHelp();
    const { women: w, men: m } = this.ages();
    const sexes = [w ? `${w} ${w === 1 ? 'woman' : 'women'}` : '', m ? `${m} ${m === 1 ? 'man' : 'men'}` : ''].filter(Boolean).join(' · ');
    const kinds = (['dokyu', 'tulong'] as const)
      .filter((k) => a && !a.withheld.includes(k))
      .map((k) => `${k === 'dokyu' ? 'Dokyu' : 'Tulong'} ${a!.items.filter((i) => i.kind === k).length}`)
      .join(' · ');
    const of = people ? `of ${people}` : '';
    return [
      { n: people, label: people === 1 ? 'Member' : 'Members', side: sexes },
      ...(a && a.withheld.length < 2 ? [{ n: a.items.length, label: 'Applications', side: kinds }] : []),
      ...(help === null ? [] : [{ n: help, label: 'Need help', alert: true, side: of }]),
      { n: fourPs, label: '4Ps', side: of },
    ];
  });
  /**
   * What the household asks for next, each only for someone who may open where it leads: the family's support needs
   * (its vulnerability profile), the head's open verification, applications still open, and blank home details.
   */
  protected readonly railActions = computed((): RailAction[] => {
    const d = this.h();
    if (!d) return [];
    const out: RailAction[] = [];
    const b = this.support();
    const f = d.families[0];
    if (b && f && this.canSupport()) {
      const unknown = b.state.members.filter((m) => [m.medical, m.mobility, m.assisted].some((x) => x.status === 'unknown')).length;
      const state = b.state.validation.state;
      const why =
        state === 'needs_validation'
          ? 'Vulnerability profile awaits validation'
          : state === 'needs_correction'
            ? 'Vulnerability profile needs correction'
            : unknown
              ? unknown + (unknown === 1 ? ' member is' : ' members are') + ' not assessed yet'
              : '';
      if (why)
        out.push({
          key: 'support',
          title: 'Review support needs',
          why,
          label: 'Open profile',
          short: 'Review support needs',
          badge: '!',
          tone: 'gold',
          link: ['/residents/household-vulnerability/profile', f.id],
        });
    }
    const r = this.headRecord();
    if (
      r?.latest_verification_id &&
      ['Pending Review', 'Resubmitted'].includes(r.queue) &&
      canOpenSub(this.access.current(), 'residents', 'verification-queue')
    ) {
      // Somebody who only reads the queue gets no "Review": it opened a page without a button (28 Dec 2026).
      const mine = can(this.access.current(), 'residents', 'Verification queue', 'Verify');
      out.push({
        key: 'verify',
        title: mine ? 'Review the head’s verification' : 'The head’s ID waits to be checked',
        why: mine ? 'Waiting in the verification queue' : 'Its page says who can check it',
        label: mine ? 'Review' : 'Open',
        short: mine ? 'Review the head’s verification' : 'See the head’s verification',
        badge: '✓',
        link: ['/residents/verification', r.latest_verification_id],
      });
    }
    const open = (this.apps()?.items ?? []).filter((a) => !a.closed_at);
    if (open.length) {
      const one = open.length === 1 ? open[0] : null;
      out.push({
        key: 'apps',
        title: 'Follow up ' + open.length + (open.length === 1 ? ' application' : ' applications'),
        why: 'Still open in Dokyu or Tulong',
        label: 'View',
        short: 'Follow up ' + open.length + (open.length === 1 ? ' application' : ' applications'),
        badge: String(open.length),
        tone: 'gold',
        ...(one ? { link: ['/requests', one.kind, one.id] } : { run: () => this.showApplications() }),
      });
    }
    const blank = this.homeStrip().filter((t) => !t.full).length;
    if (blank && this.canEdit())
      out.push({
        key: 'home',
        title: 'Update home details',
        why: blank + (blank === 1 ? ' detail is' : ' details are') + ' not recorded',
        label: 'Edit',
        short: 'Update home details',
        badge: '+',
        run: () => this.editHome(),
      });
    return out;
  });
  /** Proposal A: everyone listed (the head first, then each family), for the list's count and filters. */
  protected readonly allRows = computed(() => {
    const d = this.h();
    return d ? d.families.concat(d.other_families).flatMap((f) => this.rowsOf(f)) : [];
  });
  /** The photo banner: the living members, one fixed size each, so any count lines up. */
  protected readonly portraits = computed(() => this.people());
  /** "Father · 68": relationship and age under a photo. */
  protected shortLine(m: HouseholdMember) {
    const age = ageOf(m);
    return [optionLabel(m.relationship_to_head), age === null ? '' : String(age)].filter(Boolean).join(' · ');
  }
  private readonly strip = viewChild<ElementRef<HTMLElement>>('strip');
  /** Whether the photos really run past their row; null where that can't be measured (then their number decides). */
  protected readonly stripRuns = signal<boolean | null>(null);
  private readonly watchStrip = effect((onCleanup) => {
    const el = this.strip()?.nativeElement;
    this.portraits();
    if (!el || typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(() => this.stripRuns.set(el.scrollWidth > el.clientWidth + 1));
    seen.observe(el);
    onCleanup(() => seen.disconnect());
  });
  protected slideStrip(el: HTMLElement, dir: number) {
    el.scrollBy?.({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' });
  }
  /** The needs column shows when the family has a vulnerability record. */
  protected readonly needCol = computed(() => !!this.support());
  /** Past eight members the list scrolls, with these filters and a search. */
  protected readonly memberShows = [
    ['all', 'All'],
    ['need', 'Need help'],
    ['senior', 'Seniors'],
    ['child', 'Children'],
  ] as const;
  protected readonly mshow = signal<'all' | 'need' | 'senior' | 'child'>('all');
  protected readonly mfind = signal('');
  protected shownRows(f: HouseholdDetail['families'][number]): HouseholdMember[] {
    const first = f === this.h()?.families[0];
    const q = this.mfind();
    const show = this.mshow();
    return this.rowsOf(f).filter((m) => {
      if (!nameHas(m.full_name, q)) return false;
      const age = ageOf(m);
      if (show === 'need') return first && !!this.needsOf(m)?.some((n) => n.status === 'required');
      if (show === 'senior') return age !== null && age >= 60;
      if (show === 'child') return age !== null && age < 18;
      return true;
    });
  }
  protected readonly shownCount = computed(() => {
    const d = this.h();
    return d ? d.families.concat(d.other_families).reduce((n, f) => n + this.shownRows(f).length, 0) : 0;
  });
  protected clearMemberFilter() {
    this.mshow.set('all');
    this.mfind.set('');
  }
  /** "Abanilla family 4 · Cruz family 3". */
  protected readonly familyLine = computed(() => {
    const d = this.h();
    return d
      ? d.families
          .concat(d.other_families)
          .map((f) => f.family_name + ' family ' + this.rowsOf(f).length)
          .join(' · ')
      : '';
  });
  /** "Follow up" with several applications: the timeline card lists them all. */
  protected showApplications() {
    this.listing.set(true);
    afterNextRender(() => document.getElementById('apl-h')?.scrollIntoView?.({ block: 'start' }), { injector: this.injector });
  }
  /** Initials from the name's words, so "Sample Member 41-1" reads SM. */
  protected avatar = avatar;
  protected date = fmtDate;
}

/**
 * Another family the head listed (name and relationship only, as the app keeps them): its head and members as rows
 * with nothing to edit here.
 */
function otherFamilyRows(f: { family_name: string; head_name: string; members: unknown[] } & { family_id?: string }): HouseholdMember[] {
  const key = f.family_id ?? f.family_name;
  const row = (id: string, name: string, relationship: string): HouseholdMember => ({
    id,
    full_name: name,
    relationship_to_head: relationship,
    sex: null,
    age: null,
    occupation: null,
    linked_account_id: null,
  });
  const members = (f.members as { name?: string; full_name?: string; relationship?: string; relationship_to_head?: string }[]).map((m, i) =>
    row('of-' + key + '-' + i, m.full_name ?? m.name ?? '', optionLabel(m.relationship_to_head ?? m.relationship ?? '')),
  );
  return f.head_name ? [row('of-' + key + '-head', f.head_name, 'Family head'), ...members] : members;
}

/** What differs between the household the person had open and the one reloaded after a conflict. */
function changedKeys(before: HouseholdDetail | null, after: HouseholdDetail | null): Set<string> {
  const out = new Set<string>();
  if (!before || !after) return out;
  for (const k of Object.keys(after.info))
    if (JSON.stringify(after.info[k] ?? null) !== JSON.stringify(before.info[k] ?? null)) out.add('info:' + k);
  const old = new Map(
    before.families
      .concat(before.other_families)
      .flatMap((f) => f.members)
      .map((m) => [m.id, m]),
  );
  for (const m of after.families.concat(after.other_families).flatMap((f) => f.members)) {
    const o = old.get(m.id);
    if (!o) {
      out.add(m.id + ':new');
      continue;
    }
    for (const k of ['relationship_to_head', 'birthdate', 'occupation', 'full_name', 'sex', 'civil_status', 'four_ps_since'] as const)
      if ((o[k] ?? null) !== (m[k] ?? null)) out.add(m.id + ':' + k);
  }
  return out;
}

interface MemberForm {
  /** Q-53: how a person added by staff (no account of their own) registered. Required when adding one. */
  channel: '' | 'walk_in' | 'outreach';
  full_name: string;
  relationship_to_head: string;
  sex: string;
  birthdate: string;
  civil_status: string;
  occupation: string;
  link: string;
  unlink: boolean;
  /** Sector labels ticked (CLASSES), and the optional registry numbers kept while Farmer or Fisherfolk is ticked. */
  classes: string[];
  rsbsa_no: string;
  fishr_no: string;
  /** "2019", "2019-03" or '', kept while 4Ps beneficiary is ticked. */
  four_ps_since: string;
}
const blankMember = (): MemberForm => ({
  full_name: '',
  relationship_to_head: '',
  sex: '',
  birthdate: '',
  civil_status: '',
  occupation: '',
  link: '',
  unlink: false,
  channel: '',
  classes: [],
  rsbsa_no: '',
  fishr_no: '',
  four_ps_since: '',
});

const HOUSEHOLD_COPY: Record<string, string> = {
  MEMBER_EXISTS: 'That person is already listed in this family (same name and date of birth).',
  MEMBER_LIMIT: 'A family can list up to 30 members.',
  HEAD_CANNOT_BE_MEMBER: 'The head of the household is not listed as a member of it.',
  ALREADY_LINKED: 'That resident is already a member of a household. Remove them there first.',
  HEADS_HOUSEHOLD: 'This person is the head of a household with other people. Open that household and use Combine with another household.',
  NOT_FOUND: 'That resident or member was not found. Check the resident number.',
};
/** What a person reads for a failed household write. */
function householdError(e: unknown): string {
  if (e instanceof ApiError && HOUSEHOLD_COPY[e.code]) return HOUSEHOLD_COPY[e.code];
  if (e instanceof ApiError && e.status === 400 && e.serverMessage && e.code !== 'VALIDATION_FAILED') return e.serverMessage + '.';
  return describeError(e, MEMBER_LABELS);
}
/** A refused registry number is named by its label. */
const MEMBER_LABELS: FieldLabels = { '/rsbsa_no': 'RSBSA number', '/fishr_no': 'FishR number', '/four_ps_since': FOUR_PS_LABEL };
