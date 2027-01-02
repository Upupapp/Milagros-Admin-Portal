import { Component, DestroyRef, ElementRef, Injector, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError, noSuchRecord } from '../../core/api-client';
import {
  CASUALTY_KINDS,
  CASUALTY_PAPERS,
  CASUALTY_SOURCES,
  CASUALTY_TONE,
  CASUALTY_WORD,
  Casualties,
  CasualtiesApi,
  Casualty,
  CasualtyEvent,
  CasualtyFields,
  CasualtyKind,
  CasualtyPaper,
  CasualtySource,
} from '../../core/casualties-api';
import { Clock } from '../../core/clock';
import { dayTime, fmtDate, shownFrom } from '../../core/dates';
import { Disaster, DisastersApi } from '../../core/disasters-api';
import { optionLabel } from '../../core/display-text';
import { noAnswer } from '../../core/lost-answer';
import { num } from '../../core/money';
import { tabByKey } from '../../core/nav';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { KpiCard } from '../kpi-card';
import { NotHere } from '../not-here';
import { BannerFigure, PageFrame } from '../page-frame';
import { revealAlert } from '../reveal-alert';
import { BASE, disasterViews, wholeMunicipality } from './disasters';
import { AsOf, ConfirmDialog, FIELD_STYLES, ListState } from './live-bits';
import { WhoCanNote } from './who-can';

/** The form as it is typed: everything a text, so an empty box stays empty. */
interface Draft {
  kind: CasualtyKind | '';
  last_name: string;
  first_name: string;
  middle_name: string;
  age: string;
  sex: '' | 'Male' | 'Female';
  barangay_id: string;
  happened_on: string;
  place: string;
  what_happened: string;
  care: string;
  source: CasualtySource | '';
  papers: CasualtyPaper[];
}
const BLANK: Draft = {
  kind: '',
  last_name: '',
  first_name: '',
  middle_name: '',
  age: '',
  sex: '',
  barangay_id: '',
  happened_on: '',
  place: '',
  what_happened: '',
  care: '',
  source: '',
  papers: [],
};
type Box = 'found_alive' | 'mistake' | 'approve';
const LABELS = {
  '/last_name': 'Last name',
  '/first_name': 'First name',
  '/middle_name': 'Middle name',
  '/age': 'Age',
  '/barangay_id': 'Barangay',
  '/happened_on': 'Day',
  '/place': 'Place',
  '/what_happened': 'What happened',
  '/care': 'Where they are treated',
  '/note': 'Note',
  '/reason': 'What to correct',
} as const;
const DID: Record<string, string> = {
  record: 'recorded this person',
  change: 'corrected the entry',
  confirm: 'checked it',
  return: 'returned it to be corrected',
  found_alive: 'marked this person as found alive',
  mistake: 'took it off the list',
};
const people = (n: number) => num(n) + (n === 1 ? ' person' : ' people');

/**
 * S15 (decided 26 Dec 2026): the dead, injured and missing people of a disaster (`/sakuna/disasters/:id/casualties`). The
 * MDRRMO records each person, the Municipal Health Officer checks the dead and the injured, the MSWDO head the missing, and
 * the MDRRMO head approves the checked list: the SitRep takes its numbers from there. Whoever opens the disaster sees the
 * counts; names only with a part in it.
 */
@Component({
  selector: 'app-disaster-casualties',
  imports: [WhoCanNote, PageFrame, BoardTabs, KpiCard, Icon, ListState, AsOf, ConfirmDialog, FormsModule, NotHere],
  template: `
    @if (missing()) {
      <app-not-here what="disaster" why="There is no disaster record at this link." [to]="base" label="Back to disasters" />
    } @else {
    <app-page-frame [tab]="tab" active="disasters" title="Dead, injured, missing" [board]="true" [live]="true" icon="heart" [figures]="figures()" [desc]="desc()">
      @if (data()?.can?.record && !form()) { <button inBanner type="button" class="btn light" (click)="add()"><app-icon name="plus" [size]="16" />Add a person</button> }
    </app-page-frame>
    <app-board-tabs label="Disaster views" [tabs]="views()" selected="casualties" />
    <app-list-state [loading]="busy() && !data()" [error]="error()" [count]="data() ? 1 : 0" what="list" empty="" (retry)="load()" />
    @if (data(); as d) {
      @if (form(); as f) {
        <form class="bcard" aria-labelledby="cs-form-h" (ngSubmit)="save()">
          <div class="bhead"><div><h2 id="cs-form-h">{{ f.id ? 'Correct this entry' : 'Add a person' }}</h2><p class="bnote">{{ f.id ? 'After a correction the entry is checked again.' : 'One entry for each person. Somebody else checks it before it counts.' }}</p></div></div>
          @if (problem()) {
            <div class="note bad" role="alert" data-reveal>{{ problem() }}
              @if (sameName()) { <button type="button" class="btn small" [disabled]="sending()" (click)="save(true)">It is another person, save</button> }
            </div>
          }
          <fieldset class="kinds" [disabled]="sending()"><legend>What happened to this person?<span class="req-mark" aria-hidden="true">*</span></legend>
            @for (k of kinds; track k) { <label class="field check"><input type="radio" name="cs-kind" [value]="k" [ngModel]="f.fields.kind" (ngModelChange)="set({ kind: $event })" />{{ word[k] }}</label> }
          </fieldset>
          <fieldset [disabled]="sending()"><legend>Who</legend>
            <div class="g4">
              <label class="field">Last name<input name="cs-last" maxlength="100" autocomplete="off" [ngModel]="f.fields.last_name" (ngModelChange)="set({ last_name: $event })" /></label>
              <label class="field">First name<input name="cs-first" maxlength="100" autocomplete="off" [ngModel]="f.fields.first_name" (ngModelChange)="set({ first_name: $event })" /></label>
              <label class="field">Middle name<input name="cs-middle" maxlength="100" autocomplete="off" [ngModel]="f.fields.middle_name" (ngModelChange)="set({ middle_name: $event })" /></label>
              <label class="field">Age<input name="cs-age" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="About, if not sure" [ngModel]="f.fields.age" (ngModelChange)="set({ age: $event })" /></label>
              <label class="field">Sex<select name="cs-sex" [ngModel]="f.fields.sex" (ngModelChange)="set({ sex: $event })"><option value="">Not known</option><option value="Female">Female</option><option value="Male">Male</option></select></label>
              <label class="field">Barangay<span class="req-mark" aria-hidden="true">*</span><select name="cs-brgy" aria-required="true" [ngModel]="f.fields.barangay_id" (ngModelChange)="set({ barangay_id: $event })"><option value="">Choose barangay</option>@for (b of places(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }</select></label>
            </div>
            <p class="bnote">Leave the name empty when nobody knows it yet. Barangay is where the person lives, or was found when that isn’t known.</p>
            @if (placesFailed()) { <p class="note bad" role="status">The barangays could not be loaded. <button type="button" class="btn small" (click)="readPlaces()">Try again</button></p> }
          </fieldset>
          <fieldset [disabled]="sending()"><legend>What is known</legend>
            <div class="g3">
              <label class="field">{{ f.fields.kind === 'missing' ? 'Last seen on' : 'Day it happened' }}<span class="req-mark" aria-hidden="true">*</span><input name="cs-day" type="date" aria-required="true" [min]="disaster()?.started_on ?? ''" [max]="today()" [ngModel]="f.fields.happened_on" (ngModelChange)="set({ happened_on: $event })" /></label>
              <label class="field">{{ f.fields.kind === 'missing' ? 'Last seen at' : 'Place' }}<span class="req-mark" aria-hidden="true">*</span><input name="cs-place" aria-required="true" maxlength="300" autocomplete="off" placeholder="Purok, sitio or landmark" [ngModel]="f.fields.place" (ngModelChange)="set({ place: $event })" /></label>
              <label class="field">Who told you<span class="req-mark" aria-hidden="true">*</span><select name="cs-source" aria-required="true" [ngModel]="f.fields.source" (ngModelChange)="set({ source: $event })"><option value="">Choose</option>@for (s of sources; track s.value) { <option [value]="s.value">{{ s.label }}</option> }</select></label>
            </div>
            <label class="field full">What happened<span class="req-mark" aria-hidden="true">*</span><textarea name="cs-what" rows="2" aria-required="true" maxlength="1000" [ngModel]="f.fields.what_happened" (ngModelChange)="set({ what_happened: $event })"></textarea></label>
            @if (f.fields.kind === 'injured') { <label class="field full">Where they are treated<input name="cs-care" maxlength="1000" autocomplete="off" placeholder="Hospital, health unit or at home" [ngModel]="f.fields.care" (ngModelChange)="set({ care: $event })" /></label> }
          </fieldset>
          @if (f.fields.kind) { <fieldset [disabled]="sending()"><legend>Papers you saw</legend>
            <div class="papers">@for (p of papers(); track p.value) { <label class="field check"><input type="checkbox" [name]="'cs-paper-' + p.value" [ngModel]="f.fields.papers.includes(p.value)" (ngModelChange)="paper(p.value, $event)" />{{ p.label }}</label> }</div>
            @if (oddPapers(); as odd) { <p class="note warn" role="status">{{ odd }}</p> }
            <p class="bnote">Only tick them. The papers stay with the office that keeps them.</p>
          </fieldset> }
          <div class="bfoot"><button type="submit" class="btn primary" [disabled]="sending()">{{ sending() ? 'Saving…' : unsure() ? 'Send again' : f.id ? 'Save the correction' : 'Add to the list' }}</button><button type="button" class="btn" [disabled]="sending()" (click)="closeForm()">Cancel</button></div>
        </form>
      } @else {
        <section class="kpirow" aria-label="Dead, injured and missing people">
          @for (k of kinds; track k) { <app-kpi-card [label]="word[k]" [icon]="k === 'missing' ? 'search' : k === 'injured' ? 'plus' : 'heart'" [tone]="tone[k]" [value]="num(d.counts[k].checked)" note="checked and counted" [chart]="false" [side]="true">
            <span kpiSide class="kb"><span class="kr"><span>Still to check</span><b>{{ num(d.counts[k].waiting) }}</b></span>@if (whole()) {<span class="kr"><span>{{ d.list ? 'On approved list ' + d.list.number : 'Approved list' }}</span><b>{{ d.list ? num(onList(k)) : 'None yet' }}</b></span>}</span>
          </app-kpi-card> }
        </section>
        @if (done()) { <p class="note bad" role="alert" data-reveal>{{ done() }}</p> }
        @if (whole()) {
          <section class="bcard listbar" aria-labelledby="cs-list-h">
            <div><h2 id="cs-list-h">{{ d.list ? 'Approved list ' + d.list.number : 'No approved list yet' }}</h2>
              <p class="bnote">{{ listLine() }}</p></div>
            @if (d.can.approve) {
              @if (approveWhy()) { <p class="bnote why">{{ approveWhy() }}</p> }
              @else { <button type="button" class="btn primary" [disabled]="sending()" (click)="open('approve')">Approve list {{ (d.list?.number ?? 0) + 1 }}</button> }
            }
          </section>
        }
        @if (!d.can.names) {
          <p class="bempty">You see the numbers only. Names and details are for the MDRRMO, the Municipal Health Officer and the MSWDO head.</p>
        } @else if (!d.items.length) {
          <app-list-state [count]="0" what="people" icon="heart" empty="Nobody is on this list." [hint]="d.can.record ? 'Press Add a person for each dead, injured or missing person you hear of.' : 'The MDRRMO adds each dead, injured or missing person.'" />
        } @else {
          <div class="bsplit" [class.few]="shown().length < 5">
            <section class="bcard" aria-labelledby="cs-people-h">
              <div class="bhead"><h2 id="cs-people-h">People</h2><div class="hright"><span class="bnote">{{ num(shown().length) }} of {{ num(d.items.length) }}</span><app-as-of [at]="at()" [busy]="busy()" (again)="load()" /></div></div>
              <div class="frow" role="group" aria-label="Show">
                @for (s of shows; track s.key) { <button type="button" class="chip" [class.on]="show() === s.key" [attr.aria-pressed]="show() === s.key" (click)="show.set(s.key)">{{ s.label }} <span class="n">{{ num(countOf(s.key)) }}</span></button> }
              </div>
              @if (shown().length) {
                <ul class="plist">@for (r of paged(); track r.id) {
                  <li><button type="button" [class.on]="r.id === picked()?.id" [attr.aria-pressed]="r.id === picked()?.id" (click)="pick(r.id)">
                    <span class="pn">{{ nameOf(r) }}</span><span [class]="'tag ' + tone[r.kind]">{{ word[r.kind] }}</span>
                    <span class="ps">{{ about(r) }}</span><span [class]="'tag dot ' + statusTone(r)">{{ statusWord(r) }}</span>
                  </button></li>
                }</ul>
                @if (shown().length > paged().length) { <div class="bfoot"><button type="button" class="btn" (click)="more()">Show more</button></div> }
              } @else { <p class="bempty">Nobody here now.</p> }
            </section>
            <aside class="bcard bpanel" aria-labelledby="cs-one-h">
              @if (picked(); as r) {
                <div class="bhead"><div><h2 id="cs-one-h">{{ nameOf(r) }}</h2><p class="bnote">{{ about(r) }}</p></div><span [class]="'tag ' + tone[r.kind]">{{ word[r.kind] }}</span></div>
                @if (r.status === 'returned') { <p class="note" role="status"><b>To correct: </b>{{ r.return_reason }}</p> }
                <dl class="kvs">
                  <div><dt>{{ r.kind === 'missing' ? 'Last seen' : 'When' }}</dt><dd>{{ day(r.person?.happened_on) }}</dd></div>
                  <div><dt>Where</dt><dd>{{ r.person?.place }}</dd></div>
                  <div class="wide"><dt>What happened</dt><dd>{{ r.person?.what_happened }}</dd></div>
                  @if (r.person?.care) { <div class="wide"><dt>Treated at</dt><dd>{{ r.person?.care }}</dd></div> }
                  <div><dt>Told by</dt><dd>{{ sourceWord(r) }}</dd></div>
                  <div><dt>Papers seen</dt><dd>{{ paperWords(r) }}</dd></div>
                  <div><dt>Recorded by</dt><dd>{{ r.recorded_by }}, {{ when(r.recorded_at) }}</dd></div>
                  <div><dt>Checked by</dt><dd>{{ r.checked_by ? r.checked_by + ', ' + when(r.checked_at) : 'Nobody yet' }}</dd></div>
                </dl>
                @if (r.can_check) {
                  <div class="act"><div class="actw"><h3 class="bsub">Your check</h3>
                    <p class="bnote">{{ r.kind === 'missing' ? 'Ask the family and the police before you certify that this person is missing.' : 'Compare the name, the day and what happened with the medical record or certificate.' }}</p></div>
                    @if (returning()) {
                      <label class="field full">What has to be corrected?<textarea name="cs-reason" rows="2" maxlength="500" [ngModel]="reason()" (ngModelChange)="reason.set($event)"></textarea></label>
                      <div class="bfoot"><button type="button" class="btn primary" [disabled]="sending() || !reason().trim()" (click)="check(r, 'return')">Return it</button><button type="button" class="btn" [disabled]="sending()" (click)="stopReturn()">Cancel</button></div>
                    } @else {
                      <div class="bfoot"><button type="button" class="btn primary" [disabled]="sending()" (click)="check(r, 'confirm')">{{ r.kind === 'missing' ? 'Certify as missing' : 'It is correct' }}</button><button type="button" class="btn" [disabled]="sending()" (click)="returning.set(true)">Return to correct</button></div>
                    }
                  </div>
                } @else if (r.status === 'waiting') {
                  <app-who-can step="casualty" [record]="r.id" [version]="r.status" [lead]="whoChecks(r)" verb="check it" [orElse]="r.kind === 'missing' ? 'the MSWDO head or a Super Admin' : 'the Municipal Health Officer or a Super Admin'" />
                }
                @if (d.can.record && !returning()) {
                  <div class="bfoot">
                    <button type="button" class="btn" [disabled]="sending()" (click)="correct(r)">Correct</button>
                    @if (r.kind === 'missing') {
                      <button type="button" class="btn" [disabled]="sending()" (click)="open('found_alive')">Found alive</button>
                      <button type="button" class="btn" [disabled]="sending()" (click)="correct(r, 'dead')">Found dead</button>
                    }
                    <button type="button" class="btn" [disabled]="sending()" (click)="open('mistake')">Recorded by mistake</button>
                  </div>
                }
                @if (history().length) {
                  <ul class="hist" aria-label="History">@for (h of history(); track $index) { <li><span class="when">{{ when(h.at) }}</span><span>{{ h.by }} {{ did(h) }}</span></li> }</ul>
                } @else if (historyFailed()) { <p class="bnote">The history could not be loaded.</p> }
              } @else { <p class="bempty" id="cs-one-h">Choose a person to see the details.</p> }
            </aside>
          </div>
        }
      }
      @if (box(); as b) {
        @if (b === 'approve') {
          <app-confirm-dialog [title]="'Approve list ' + ((d.list?.number ?? 0) + 1) + '?'" confirmLabel="Approve" [busy]="sending()" (confirm)="approve()" (cancel)="box.set(null)">
            <p>{{ num(d.counts.dead.checked) }} dead, {{ num(d.counts.injured.checked) }} injured and {{ num(d.counts.missing.checked) }} missing. The next SitRep uses these numbers.</p>
            @if (waiting()) { <p>{{ people(waiting()) }} not checked yet {{ waiting() === 1 ? 'is' : 'are' }} left out.</p> }
          </app-confirm-dialog>
        } @else if (picked()) {
          <app-confirm-dialog [title]="b === 'mistake' ? 'Take ' + nameOf(picked()!) + ' off the list?' : 'Was ' + nameOf(picked()!) + ' found alive?'" [confirmLabel]="b === 'mistake' ? 'Take off the list' : 'Found alive'" [danger]="b === 'mistake'" [busy]="sending()" [disabled]="!note().trim()" (confirm)="takeOff(b)" (cancel)="box.set(null)">
            <p>{{ b === 'mistake' ? 'The history keeps who took it off and why.' : 'This person comes off the list of missing people. The history stays.' }}</p>
            <label class="field full">{{ b === 'mistake' ? 'Why?' : 'Where and how?' }}<textarea name="cs-note" rows="2" maxlength="500" [ngModel]="note()" (ngModelChange)="note.set($event)"></textarea></label>
          </app-confirm-dialog>
        }
      }
    }
    }
  `,
  styles:
    BOARD_STYLES +
    FIELD_STYLES +
    `
    form.bcard { gap: var(--s-4); }
    fieldset { border: 0; margin: 0; padding: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    legend { padding: 0; margin-bottom: var(--s-2); font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .kinds { flex-direction: row; flex-wrap: wrap; gap: var(--s-4); } .kinds legend { float: left; width: 100%; }
    .g3, .g4 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-3); }
    .papers { display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-4); }
    @media (max-width: 760px) { .g3, .g4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 480px) { .g3, .g4 { grid-template-columns: minmax(0, 1fr); } }
    .listbar { flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); }
    .listbar > div { flex: 1 1 18rem; min-width: 0; } .listbar .why { flex: 0 1 22rem; }
    /* The shared .chip is a round icon of one size; these are words, so they are as wide as their words. */
    .chip { width: auto; height: auto; display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--text); font: inherit; font-size: var(--fs-sm); white-space: nowrap; cursor: pointer; }
    .chip.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; } .chip .n { color: var(--muted); font-size: var(--fs-xs); }
    .plist, .hist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .plist button { width: 100%; text-align: left; border: 1px solid var(--line); background: var(--white); border-radius: var(--r-md); padding: var(--s-2) var(--s-3); display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1) var(--s-2); font: inherit; color: var(--ink); cursor: pointer; }
    .plist button.on { border-color: var(--brand); background: var(--brand-wash); }
    .plist .pn { font-weight: 500; overflow-wrap: anywhere; } .plist .ps { font-size: var(--fs-xs); color: var(--muted); } .plist .tag { justify-self: end; align-self: center; }
    .kvs .wide { grid-column: 1 / -1; }
    .few .plist { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); }
    .few .kvs { display: flex; flex-wrap: wrap; } .few .kvs > div { flex: 1 1 13rem; } .few .kvs > .wide { flex-basis: 100%; }
    /* 28 Dec 2026: on a phone the three cards stood squeezed beside each other with their words cut off. A narrow card puts the
       small numbers under its figure, and on a phone each card takes the whole row. */
    .kpirow > app-kpi-card { container: kpi / inline-size; }
    @media (max-width: 560px) { .kpirow { grid-template-columns: minmax(0, 1fr); } .kpirow > app-kpi-card { grid-column: auto; } }
    .kb { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .kr { display: flex; justify-content: space-between; gap: var(--s-2); } .kr b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
    .act { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); padding: var(--s-3); border: 1px solid var(--brand-300); border-radius: var(--r-md); background: var(--brand-50); }
    .actw { flex: 1 1 18rem; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); } .act > .field { flex: 1 1 100%; }
    .act h3 { margin: 0; } .act .bfoot { border-top: 0; padding-top: 0; }
    .hist li { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); gap: var(--s-2); font-size: var(--fs-xs); color: var(--text); } .hist .when { color: var(--muted); }
  `,
})
export class DisasterCasualtiesPage {
  private readonly access = inject(AccessService);
  private readonly api = inject(CasualtiesApi);
  private readonly disasters = inject(DisastersApi);
  private readonly toasts = inject(Toasts);
  private readonly clock = inject(Clock);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly kinds = CASUALTY_KINDS;
  protected readonly word = CASUALTY_WORD;
  protected readonly tone = CASUALTY_TONE;
  protected readonly sources = CASUALTY_SOURCES;
  protected readonly num = num;
  protected readonly people = people;
  protected readonly day = (v: string | null | undefined) => fmtDate(v);
  protected readonly when = (v: string | null) => dayTime(v, this.clock.now());
  protected readonly today = this.clock.today;

  protected readonly id = signal('');
  protected readonly disaster = signal<Disaster | null>(null);
  protected readonly data = signal<Casualties | null>(null);
  protected readonly at = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly missing = signal(false);
  protected readonly pickedId = signal('');
  protected readonly history = signal<CasualtyEvent[]>([]);
  protected readonly historyFailed = signal(false);
  protected readonly show = signal<'all' | 'mine' | CasualtyKind>('all');
  private readonly limit = signal(20);
  /** What went wrong with the button just pressed (check, take off, approve). */
  protected readonly done = signal('');
  protected readonly sending = signal(false);
  protected readonly returning = signal(false);
  protected readonly reason = signal('');
  protected readonly box = signal<Box | null>(null);
  protected readonly note = signal('');
  /**
   * The open form: whose entry it corrects ('' for a new person), the version it was opened from, the request's own number,
   * and the papers the entry was saved with.
   */
  protected readonly form = signal<{ id: string; version: number; key: string; fields: Draft; saved: readonly CasualtyPaper[] } | null>(
    null,
  );
  protected readonly problem = signal('');
  protected readonly sameName = signal(false);
  /** The last save got no clear answer: the same details are sent again under the same number. */
  protected readonly unsure = signal(false);
  protected readonly places = signal<{ id: string; name: string }[]>([]);
  protected readonly placesFailed = signal(false);
  private approveKey = '';
  private epoch = 0;

  readonly typed = typedWork({
    read: () => ({ form: { ...BLANK, ...this.form()?.fields }, reason: this.reason(), note: this.note() }),
    ask: () =>
      this.form() ? 'This person isn’t saved yet. Leave and lose what you typed?' : 'What you typed isn’t sent yet. Leave and lose it?',
  });

  protected readonly whole = computed(() => wholeMunicipality(this.access.current()));
  protected readonly views = computed(() =>
    disasterViews(this.id(), (slug) => canOpenSub(this.access.current(), 'sakuna', slug), null, undefined, this.whole(), true),
  );
  protected readonly desc = computed(() =>
    this.disaster()
      ? `Every dead, injured or missing person of ${this.disaster()!.name}, checked before it counts.`
      : 'Every dead, injured or missing person, checked before it counts.',
  );
  protected readonly waiting = computed(() => {
    const c = this.data()?.counts;
    return c ? CASUALTY_KINDS.reduce((n, k) => n + c[k].waiting, 0) : 0;
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    const c = this.data()?.counts;
    if (!c) return [];
    return [
      { value: num(CASUALTY_KINDS.reduce((n, k) => n + c[k].checked, 0)), label: 'checked' },
      { value: num(this.waiting()), label: 'still to be checked', ...(this.waiting() ? { tone: 'warning' as const } : {}) },
    ];
  });
  protected readonly shows: { key: 'all' | 'mine' | CasualtyKind; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'mine', label: 'For you' },
    ...CASUALTY_KINDS.map((k) => ({ key: k, label: CASUALTY_WORD[k] })),
  ];
  private of(key: 'all' | 'mine' | CasualtyKind): Casualty[] {
    const all = this.data()?.items ?? [];
    if (key === 'all') return all;
    if (key === 'mine') return all.filter((r) => r.can_check || (r.status === 'returned' && this.data()!.can.record));
    return all.filter((r) => r.kind === key);
  }
  protected countOf(key: 'all' | 'mine' | CasualtyKind) {
    return this.of(key).length;
  }
  protected readonly shown = computed(() => this.of(this.show()));
  protected readonly paged = computed(() => this.shown().slice(0, this.limit()));
  protected readonly picked = computed(() => this.data()?.items.find((r) => r.id === this.pickedId()) ?? null);

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((p) => {
        this.id.set(p.get('id') ?? '');
        this.disaster.set(null);
        this.data.set(null);
        this.pickedId.set('');
        this.form.set(null);
        void this.load();
        void this.readDisaster();
      });
  }

  // ------------------------------------------------------------------------------------------------------------- words
  protected nameOf(r: Casualty) {
    return r.person?.name || 'Name not known yet';
  }
  protected about(r: Casualty) {
    const p = r.person;
    return [p?.age === null || p?.age === undefined ? '' : p.age + ' years old', optionLabel(p?.sex), r.barangay]
      .filter(Boolean)
      .join(' · ');
  }
  protected statusWord(r: Casualty) {
    return r.status === 'checked' ? (r.kind === 'missing' ? 'Certified' : 'Checked') : r.status === 'returned' ? 'To correct' : 'To check';
  }
  protected statusTone(r: Casualty) {
    return r.status === 'checked' ? 'tone-green' : r.status === 'returned' ? 'tone-rose' : 'tone-gold';
  }
  /** How many of them the approved list has: what a SitRep shows. */
  protected onList(k: CasualtyKind) {
    return this.data()?.list?.[k] ?? 0;
  }
  protected sourceWord(r: Casualty) {
    return CASUALTY_SOURCES.find((s) => s.value === r.person?.source)?.label ?? 'Not recorded';
  }
  protected paperWords(r: Casualty) {
    const seen = r.person?.papers ?? [];
    return (
      CASUALTY_PAPERS.filter((p) => seen.includes(p.value))
        .map((p) => p.label)
        .join(', ') || 'None yet'
    );
  }
  protected whoChecks(r: Casualty) {
    const mine = this.data()?.can.check.includes(r.kind);
    if (mine) return 'You recorded this person, so somebody else checks it.';
    return r.kind === 'missing' ? 'This person waits to be certified as missing.' : 'This person waits to be checked.';
  }
  protected did(h: CasualtyEvent) {
    return (DID[h.action] ?? h.action) + (h.note ? ': ' + h.note : '');
  }
  protected readonly listLine = computed(() => {
    const l = this.data()?.list;
    if (!l) return 'The MDRRMO head approves the checked people as one list. Until then a SitRep shows nobody.';
    return (
      `${num(l.dead)} dead, ${num(l.injured)} injured, ${num(l.missing)} missing. Approved by ${l.approved_by}, ${dayTime(l.approved_at, this.clock.now())}.` +
      (l.changed_since ? ' The checked people changed since, so a new list is needed.' : ' The next SitRep uses these numbers.')
    );
  });
  /** Why there is nothing to approve now; '' when the head can. */
  protected readonly approveWhy = computed(() => {
    const d = this.data();
    if (!d) return '';
    if (d.list) return d.list.changed_since ? '' : 'Nothing changed since this list.';
    return CASUALTY_KINDS.some((k) => d.counts[k].checked)
      ? ''
      : 'Nobody on this list is checked yet. The Municipal Health Officer checks the dead and the injured, the MSWDO head checks the missing, and a Super Admin can check both.';
  });

  // ------------------------------------------------------------------------------------------------------------ reading
  private async readDisaster() {
    const id = this.id();
    if (!id) return;
    try {
      const it = await this.disasters.get(id);
      if (this.id() === id) this.disaster.set(it.disaster);
    } catch {
      // The page works without the name; the list says when the disaster is not there.
    }
  }
  async load() {
    const epoch = ++this.epoch;
    if (!this.id()) return;
    this.busy.set(true);
    this.error.set('');
    this.missing.set(false);
    try {
      const d = await this.api.list(this.id());
      if (epoch === this.epoch) this.take(d);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (noSuchRecord(e)) {
        this.data.set(null);
        this.missing.set(true);
      } else this.error.set(describeError(e) + (this.data() ? shownFrom(this.at()) : ''));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** The list as the server has it now; the open person stays open while they are on it. */
  private take(d: Casualties, pick = this.pickedId()) {
    this.epoch++;
    this.busy.set(false);
    this.error.set('');
    this.data.set(d);
    this.at.set(new Date().toISOString());
    const to = d.items.find((r) => r.id === pick) ?? d.items.find((r) => r.can_check) ?? d.items[0];
    this.pickedId.set(to?.id ?? '');
    void this.readHistory();
  }
  private async readHistory() {
    const id = this.pickedId();
    this.historyFailed.set(false);
    if (!id || !this.data()?.can.names) return this.history.set([]);
    try {
      const r = await this.api.history(id);
      if (id === this.pickedId()) this.history.set(r.items);
    } catch {
      if (id !== this.pickedId()) return;
      this.history.set([]);
      this.historyFailed.set(true);
    }
  }
  async readPlaces() {
    if (this.places().length) return;
    this.placesFailed.set(false);
    try {
      const scope = this.access.current().scope,
        all = (await this.api.barangays()).items;
      this.places.set(
        (scope === 'lgu' || this.access.current().superAdmin ? all : all.filter((b) => (scope as string[]).includes(b.name))).sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      // Somebody who works for one barangay doesn't choose it.
      if (this.places().length === 1 && this.form() && !this.form()!.fields.barangay_id) this.set({ barangay_id: this.places()[0].id });
    } catch {
      this.placesFailed.set(true);
    }
  }
  protected pick(id: string) {
    if (id === this.pickedId() || this.sending() || !this.typed.leave()) return;
    this.pickedId.set(id);
    this.stopReturn();
    this.done.set('');
    this.history.set([]);
    void this.readHistory();
  }
  protected more() {
    this.limit.update((n) => n + 20);
  }
  protected stopReturn() {
    this.returning.set(false);
    this.reason.set('');
    this.typed.settled();
  }

  // ----------------------------------------------------------------------------------------------------------- the form
  protected add() {
    this.openForm('', 0, { ...BLANK, barangay_id: this.places().length === 1 ? this.places()[0].id : '' });
  }
  protected correct(r: Casualty, kind: CasualtyKind = r.kind) {
    const p = r.person;
    if (!p) return;
    this.openForm(r.id, r.version, {
      kind,
      last_name: p.last_name,
      first_name: p.first_name,
      middle_name: p.middle_name ?? '',
      age: p.age === null ? '' : String(p.age),
      sex: p.sex ?? '',
      barangay_id: r.barangay_id,
      // Found dead: the day and place the person was last seen are not the day and place of the death.
      happened_on: kind === r.kind ? p.happened_on : '',
      place: kind === r.kind ? p.place : '',
      what_happened: p.what_happened,
      care: p.care,
      source: p.source,
      papers: [...p.papers],
    });
  }
  private openForm(id: string, version: number, fields: Draft) {
    this.clock.tick();
    this.returning.set(false);
    this.reason.set('');
    this.done.set('');
    this.problem.set('');
    this.sameName.set(false);
    this.unsure.set(false);
    this.form.set({ id, version, key: crypto.randomUUID(), fields, saved: [...fields.papers] });
    this.typed.settled();
    void this.readPlaces();
  }
  protected closeForm() {
    if (!this.typed.leave()) return;
    this.form.set(null);
    this.typed.settled();
    // A save without an answer may be on the list all the same.
    if (this.unsure()) void this.load();
  }
  protected set(change: Partial<Draft>) {
    this.form.update((f) => (f ? { ...f, fields: { ...f.fields, ...change } } : f));
    this.sameName.set(false);
  }
  protected paper(p: CasualtyPaper, on: boolean) {
    const now = this.form()?.fields.papers ?? [];
    this.set({ papers: on ? [...now.filter((x) => x !== p), p] : now.filter((x) => x !== p) });
  }
  /** The papers that fit what happened, and those this entry was saved with, so none of them goes unseen. */
  protected readonly papers = computed(() => {
    const f = this.form();
    return f ? CASUALTY_PAPERS.filter((p) => p.fits.some((k) => k === f.fields.kind) || f.saved.includes(p.value)) : [];
  });
  /** A paper saved before that doesn't fit what happened now, still ticked; '' when all of them fit. */
  protected readonly oddPapers = computed(() => {
    const f = this.form(),
      kind = f?.fields.kind;
    if (!f || !kind) return '';
    const odd = this.papers().filter((p) => !p.fits.includes(kind) && f.fields.papers.includes(p.value));
    if (!odd.length) return '';
    return `Saved before, but not for someone who is ${CASUALTY_WORD[kind].toLowerCase()}: ${odd.map((p) => p.label).join(', ')}. Untick what isn’t right.`;
  });
  /** What is still missing on the form, in the order of the form; '' when it can be sent. */
  private lacks(f: Draft): string {
    if (!f.kind) return 'Choose dead, injured or missing.';
    if (f.age.trim() && !(/^\d{1,3}$/.test(f.age.trim()) && Number(f.age) <= 130)) return 'Age is a whole number up to 130, or empty.';
    if (!f.barangay_id) return 'Choose the barangay.';
    if (!f.happened_on) return f.kind === 'missing' ? 'Give the day this person was last seen.' : 'Give the day it happened.';
    if (f.happened_on > this.clock.tick()) return 'The day can’t be later than today.';
    const from = this.disaster()?.started_on;
    if (from && f.happened_on < from) return `The day can’t be before the disaster started (${fmtDate(from)}).`;
    if (!f.place.trim()) return f.kind === 'missing' ? 'Say where this person was last seen.' : 'Say where it happened.';
    if (!f.source) return 'Choose who told you.';
    if (!f.what_happened.trim()) return 'Say what happened.';
    return '';
  }
  private sent(f: Draft): CasualtyFields {
    return {
      kind: f.kind as CasualtyKind,
      last_name: f.last_name.trim(),
      first_name: f.first_name.trim(),
      middle_name: f.middle_name.trim() || null,
      age: f.age.trim() ? Number(f.age) : null,
      sex: f.sex || null,
      barangay_id: f.barangay_id,
      happened_on: f.happened_on,
      place: f.place.trim(),
      what_happened: f.what_happened.trim(),
      care: f.kind === 'injured' ? f.care.trim() : '',
      source: f.source as CasualtySource,
      // One ticked before "what happened" was changed is off the form, so it isn't sent either.
      papers: f.papers.filter((p) => this.papers().some((x) => x.value === p)),
    };
  }
  async save(sameNameOk = false) {
    const f = this.form();
    if (!f || this.sending()) return;
    const lacks = this.lacks(f.fields);
    this.problem.set(lacks);
    this.sameName.set(false);
    if (lacks) return this.reveal();
    const body = { ...this.sent(f.fields), ...(sameNameOk ? { same_name_ok: true } : {}) };
    // The press before this one got no answer, so its change may be on the list already.
    const again = this.unsure();
    this.sending.set(true);
    try {
      const before = new Set((this.data()?.items ?? []).map((r) => r.id));
      const d = f.id
        ? await this.api.correct(f.id, { ...body, expected_version: f.version })
        : await this.api.add(this.id(), { ...body, client_uuid: f.key });
      this.saved(d, f.id || (d.items.find((r) => !before.has(r.id))?.id ?? ''), f.id ? 'corrected' : 'added');
    } catch (e) {
      const changed = e instanceof ApiError && e.code === 'VERSION_CONFLICT',
        first = again && f.id && changed ? await this.firstPress(f.id, f.version, body) : 'other';
      if (first === 'saved') return;
      // The list couldn't be read again: still not known, so Send again stays.
      this.unsure.set(noAnswer(e) || first === 'unread');
      if (e instanceof ApiError && e.code === 'CASUALTY_ALREADY_LISTED') {
        this.sameName.set(true);
        // Said yes under the same number with other details would be refused, so the next try is a request of its own.
        this.form.update((x) => (x ? { ...x, key: crypto.randomUUID() } : x));
      }
      this.problem.set(
        this.unsure()
          ? 'No answer came back, so it isn’t sure this was saved. Press Send again: ' +
              (f.id ? 'your correction isn’t saved twice.' : 'the same person isn’t added twice.')
          : changed
            ? (again
                ? 'This entry was changed after you opened it, and it doesn’t say what you typed.'
                : 'A colleague changed this entry while your form was open. Nothing of yours is saved.') +
              ' Press Cancel to see what it says now, then correct it again.'
            : describeError(e, LABELS),
      );
      // Read again a moment ago when it was asked whether the first press had saved it.
      if (changed && !(again && f.id)) void this.load();
      this.reveal();
    } finally {
      this.sending.set(false);
    }
  }
  /** The form closes, and the corner says whether the entry has to be checked now. */
  private saved(d: Casualties, id: string, how: 'added' | 'corrected' | 'found') {
    this.form.set(null);
    this.unsure.set(false);
    this.problem.set('');
    this.show.set('all');
    this.typed.settled();
    this.take(d, id);
    const now = d.items.find((r) => r.id === id)?.status;
    this.toasts.success(
      how === 'added'
        ? 'Added to the list. It counts once it is checked.'
        : how === 'found' && now === 'checked'
          ? 'Saved, and a colleague checked it already. It counts now.'
          : how === 'found' && now === 'returned'
            ? 'Saved, and a colleague sent it back already. The entry says what to correct.'
            : now === 'checked'
              ? 'Nothing was different, so the entry stays checked.'
              : 'Saved. The entry counts once it is checked.',
    );
  }
  /**
   * 29 Dec 2026: a correction whose answer was lost and that is sent again is refused as changed meanwhile. When the
   * entry says exactly what was typed, it was this person's own first press that saved it. 'unread': the list couldn't be read
   * again, or still shows the entry as it was opened, so nothing is said about it.
   */
  private async firstPress(id: string, opened: number, body: Partial<CasualtyFields>): Promise<'saved' | 'other' | 'unread'> {
    await this.load();
    const d = this.data(),
      r = d?.items.find((x) => x.id === id);
    if (!d || this.error() || (r && r.version <= opened)) return 'unread';
    if (!r?.person) return 'other';
    const now: Record<string, unknown> = { ...r.person, kind: r.kind, barangay_id: r.barangay_id };
    // The server keeps the papers sorted; the form has them in the order they were ticked.
    const plain = (v: unknown) => JSON.stringify(Array.isArray(v) ? [...v].sort() : (v ?? null));
    if (!Object.entries(body).every(([k, v]) => k === 'same_name_ok' || plain(now[k]) === plain(v))) return 'other';
    this.saved(d, id, 'found');
    return 'saved';
  }
  private reveal() {
    revealAlert(this.host, this.injector);
  }

  // ------------------------------------------------------------------------------------------- check, take off, approve
  protected open(b: Box) {
    const kept = !!this.done();
    this.done.set('');
    // A refused press keeps what was typed for the next try.
    if (!kept) this.note.set('');
    if (b === 'approve') this.approveKey = crypto.randomUUID();
    this.box.set(b);
    this.typed.settled();
  }
  async check(r: Casualty, decision: 'confirm' | 'return') {
    const reason = this.reason().trim();
    if (decision === 'return' && !reason) return;
    await this.act(
      () => this.api.check(r.id, { expected_version: r.version, decision, ...(decision === 'return' ? { reason } : {}) }),
      decision === 'return'
        ? 'Returned. The one who recorded it hears what to correct.'
        : r.kind === 'missing'
          ? 'Certified as missing.'
          : 'Checked. This person counts now.',
    );
  }
  async takeOff(why: 'found_alive' | 'mistake') {
    const r = this.picked(),
      note = this.note().trim();
    if (!r || !note) return;
    await this.act(
      () => this.api.takeOff(r.id, { expected_version: r.version, why, note }),
      why === 'mistake' ? 'Taken off the list.' : 'Marked as found alive.',
    );
  }
  async approve() {
    const c = this.data()?.counts;
    if (!c) return;
    await this.act(
      () =>
        this.api.approve(this.id(), {
          client_uuid: this.approveKey,
          dead: c.dead.checked,
          injured: c.injured.checked,
          missing: c.missing.checked,
        }),
      'Approved. The next SitRep uses these numbers.',
    );
  }
  /** One press: sends it, shows the list as it is now, and reads it again when no clear answer came or somebody was first. */
  private async act(send: () => Promise<Casualties>, said: string) {
    if (this.sending()) return;
    this.sending.set(true);
    this.done.set('');
    try {
      const d = await send();
      this.box.set(null);
      this.note.set('');
      this.stopReturn();
      this.take(d);
      this.toasts.success(said);
    } catch (e) {
      this.box.set(null);
      this.done.set(
        noAnswer(e)
          ? 'No answer came back, so it isn’t sure this was saved. The list was read again: look at it before you press again.'
          : describeError(e, LABELS),
      );
      this.reveal();
      await this.load();
    } finally {
      this.sending.set(false);
    }
  }
}
