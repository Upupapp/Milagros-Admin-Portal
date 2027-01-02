import { Component, ElementRef, HostListener, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { optionLabel } from '../../core/display-text';
import { ApiError, describeError, type FieldLabels } from '../../core/api-client';
import { BARANGAYS, barangayName, barangayShort, bareBarangay } from '../../core/barangays';
import { Clock } from '../../core/clock';
import { fmtDate } from '../../core/dates';
import { personName, personNameFull } from '../../core/names';
import { tabByKey } from '../../core/nav';
import { RegistryApi, canAddResident, type RegistryPerson } from '../../core/registry-api';
import {
  CIVIL_STATUS,
  CLASSES,
  EDUCATION,
  FOUR_PS_LABEL,
  FOUR_PS_SECTOR,
  SEX,
  ageFrom,
  fourPsSince,
  fourPsText,
} from '../../core/residents-api';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { FourPsSince } from '../../shared/four-ps-since';
import { PageFrame } from '../page-frame';

/** The four steps, in order (owner-approved design, Dec 2026). */
export const ADD_RESIDENT_STEPS = ['Name and date of birth', 'Address and contact', 'Sectors and work', 'Check and add'] as const;

const SENIOR = 'Senior Citizen';
const FARMER = 'Farmer';
const FISHERFOLK = 'Fisherfolk';

/** The visible label of each field the server can name in a VALIDATION_FAILED. */
export const ADD_RESIDENT_LABELS: FieldLabels = {
  '/firstName': 'First name',
  '/middleName': 'Middle name',
  '/lastName': 'Last name',
  '/suffix': 'Suffix',
  '/birthdate': 'Date of birth',
  '/sex': 'Sex',
  '/civilStatus': 'Civil status',
  '/barangay': 'Barangay',
  '/purok': 'Purok or sitio',
  '/address': 'Address',
  '/mobile': 'Mobile number',
  '/occupation': 'Occupation',
  '/education': 'Education',
  '/classes/*': 'Sectors',
  '/rsbsa_no': 'RSBSA no. (DA)',
  '/fishr_no': 'FishR no. (BFAR)',
  '/four_ps_since': FOUR_PS_LABEL,
};

/** A name as the server compares it: letters only, no accents, lower case ("Dela Cruz" and "dela cruz" agree). */
const nameKey = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
/** The mobile numbers the server takes: 09XXXXXXXXX, 9XXXXXXXXX or +639XXXXXXXXX, spaces and dashes allowed. */
const mobileOk = (s: string) => /^(?:\+?63|0)?9\d{9}$/.test(s.replace(/[\s\-().]/g, ''));

type Form = {
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  birthdate: string;
  sex: string;
  civilStatus: string;
  barangay: string;
  purok: string;
  address: string;
  mobile: string;
  occupation: string;
  education: string;
  rsbsa: string;
  fishr: string;
  /** "2019" or "2019-03"; '' when not given. */
  fourPs: string;
};

/**
 * Residents › Resident registry › Add resident (API mode): Esperanza's "New resident" (Kim, 24 Nov 2026), as the
 * owner-approved four-step stepper (Dec 2026). Makes one registry record by hand, with its household, for someone who has
 * not signed up (a walk-in at the barangay hall). Needs Edit on the Resident registry; the barangays are the person's own.
 *
 * Leaving step 2 looks for the same name and date of birth in that barangay with the registry's own search and warns (the
 * person may still go on). The server's 409 ALREADY_IN_REGISTRY stays the final check when the record is added.
 */
@Component({
  selector: 'app-add-resident',
  host: { class: 'detail' },
  imports: [PageFrame, RouterLink, Icon, FourPsSince],
  template: `
    <app-page-frame [tab]="tab" active="resident-registry" title="Add resident" desc="One resident entered by staff." [live]="true">
      <a inBanner class="btn light" routerLink="/residents/resident-registry">Back to the registry</a>
    </app-page-frame>
    @if (!allowed()) {
      <p class="card" role="status">Your access does not include adding residents. Ask the person who manages Access control for Edit on the Resident registry.</p>
    } @else if (added(); as r) {
      <section class="card stack" aria-labelledby="ar-added">
        <h2 id="ar-added">{{ displayName() }} is in the registry</h2>
        <p role="status">The record is saved{{ r.resident_no ? ' as ' + r.resident_no : '' }}, but its page didn’t open. Open it to go on. Don’t add this resident again.</p>
        <div class="wrap"><a class="btn primary" [routerLink]="['/residents/resident', r.id]">Open the record</a></div>
      </section>
    } @else {
      <ol class="stepper" aria-label="Steps">
        @for (s of steps; track s; let i = $index) {
          <li [class.done]="isDone(i)" [class.now]="i === step()" [attr.aria-current]="i === step() ? 'step' : null">
            @if (canGo(i)) {
              <button type="button" (click)="go(i)" [attr.aria-label]="s + (isDone(i) ? ', done' : '')"><span>@if (isDone(i)) { <app-icon name="tick" [size]="14" /> } @else { {{ i + 1 }} }</span>{{ s }}</button>
            } @else {
              <span>@if (isDone(i)) { <app-icon name="tick" [size]="14" /> } @else { {{ i + 1 }} }</span>{{ s }}
            }
          </li>
        }
      </ol>

      <div class="ar" [class.wide]="step() === 3">
        <form class="card stack main" novalidate (submit)="$event.preventDefault(); step() === 3 ? save() : next()" aria-labelledby="ar-h">
          @if (step() !== 3) {
            <div class="stack head">
              <span class="muted">Step {{ step() + 1 }} of 4</span>
              <h2 id="ar-h" tabindex="-1">{{ steps[step()] }}</h2>
            </div>
          }

          @switch (step()) {
            @case (0) {
              <div class="g g4">
                <label class="field">First name<span class="req-mark" aria-hidden="true">*</span><input required aria-required="true" maxlength="80" autocomplete="off" [attr.aria-invalid]="bad('firstName')" [value]="f().firstName" (input)="set('firstName', $any($event.target).value)" /></label>
                <label class="field">Middle name (Optional)<input maxlength="80" autocomplete="off" [value]="f().middleName" (input)="set('middleName', $any($event.target).value)" /></label>
                <label class="field">Last name<span class="req-mark" aria-hidden="true">*</span><input required aria-required="true" maxlength="80" autocomplete="off" [attr.aria-invalid]="bad('lastName')" [value]="f().lastName" (input)="set('lastName', $any($event.target).value)" /></label>
                <label class="field">Suffix (Optional)<input maxlength="10" list="ar-suffixes" autocomplete="off" [value]="f().suffix" (input)="set('suffix', $any($event.target).value)" placeholder="Jr., Sr., III" /></label>
                <datalist id="ar-suffixes">@for (s of suffixes; track s) { <option [value]="s"></option> }</datalist>
              </div>
              <div class="g g3">
                <label class="field">Date of birth<span class="req-mark" aria-hidden="true">*</span><input required aria-required="true" type="date" [max]="today()" [attr.aria-invalid]="bad('birthdate')" [value]="f().birthdate" (input)="set('birthdate', $any($event.target).value)" /></label>
                <label class="field">Sex (Optional)<select (change)="set('sex', $any($event.target).value)"><option value="">Choose</option>@for (s of sexes; track s) { <option [value]="s" [selected]="f().sex === s">{{ opt(s) }}</option> }</select></label>
                <label class="field">Civil status (Optional)<select (change)="set('civilStatus', $any($event.target).value)"><option value="">Choose</option>@for (s of civil; track s) { <option [value]="s" [selected]="f().civilStatus === s">{{ s }}</option> }</select></label>
              </div>
            }
            @case (1) {
              <div class="g g2">
                <label class="field">Barangay<span class="req-mark" aria-hidden="true">*</span><select required aria-required="true" [attr.aria-invalid]="bad('barangay')" (change)="set('barangay', $any($event.target).value)">
                  @if (barangays.length !== 1) { <option value="">Choose a barangay</option> }
                  @for (b of barangays; track b) { <option [value]="b" [selected]="f().barangay === b">{{ short(b) }}</option> }
                </select></label>
                <label class="field">Purok or sitio (Optional)<input maxlength="100" autocomplete="off" [value]="f().purok" (input)="set('purok', $any($event.target).value)" /></label>
              </div>
              <div class="g g21">
                <label class="field">Address (Optional)<input maxlength="200" autocomplete="off" [value]="f().address" (input)="set('address', $any($event.target).value)" placeholder="House no. / street" /></label>
                <label class="field">Mobile number (Optional)<input inputmode="tel" maxlength="20" autocomplete="off" [attr.aria-invalid]="bad('mobile')" [value]="f().mobile" (input)="set('mobile', $any($event.target).value)" placeholder="09XX XXX XXXX" /></label>
              </div>
              <p class="note row"><app-icon name="info" [size]="18" /><span>This resident gets a new household at this address. To put them in an existing household instead, @if (canOpenHouseholds()) { <a routerLink="/residents/households">open that household</a> } @else { open that household } and use Add a member.</span></p>
            }
            @case (2) {
              <p class="lead">Tick all that apply. Staff check them against the papers when the resident is verified.</p>
              <fieldset class="tiles">
                <legend class="sr-only">Sectors</legend>
                @for (c of classes; track c) {
                  @if (c === senior) {
                    <label class="tile auto" [class.on]="isSenior()"><input type="checkbox" disabled [checked]="isSenior()" /><span>{{ opt(c) }}<small>{{ isSenior() ? 'From the date of birth: 60 or older' : 'From the date of birth: not yet 60' }}</small></span></label>
                  } @else {
                    <label class="tile" [class.on]="picked().includes(c)"><input type="checkbox" [checked]="picked().includes(c)" (change)="toggle(c)" /><span>{{ opt(c) }}</span></label>
                  }
                }
              </fieldset>
              <div class="g work" [class.g2]="workBoxes() === 2 || workBoxes() === 4" [class.g3]="workBoxes() === 3 || workBoxes() > 4" [class.five]="workBoxes() === 5">
                @if (picked().includes(fourPs)) { <app-four-ps-since [value]="f().fourPs" (change)="set('fourPs', $event ?? '')" /> }
                @if (picked().includes(farmer)) { <label class="field">RSBSA no. (DA)<input maxlength="40" autocomplete="off" [value]="f().rsbsa" (input)="set('rsbsa', $any($event.target).value)" placeholder="Optional" /></label> }
                @if (picked().includes(fisherfolk)) { <label class="field">FishR no. (BFAR)<input maxlength="40" autocomplete="off" [value]="f().fishr" (input)="set('fishr', $any($event.target).value)" placeholder="Optional" /></label> }
                <label class="field">Occupation (Optional)<input maxlength="100" autocomplete="off" [value]="f().occupation" (input)="set('occupation', $any($event.target).value)" /></label>
                <label class="field">Education (Optional)<select (change)="set('education', $any($event.target).value)"><option value="">Choose</option>@for (s of education; track s) { <option [value]="s" [selected]="f().education === s">{{ opt(s) }}</option> }</select></label>
              </div>
            }
            @case (3) {
              <!-- Check and add B, record preview (owner's pick, 10 Dec 2026): how the record will look, beside the details by step. -->
              <div class="s4">
                <div class="stack pvcol">
                  <span class="cap" id="pv-h">How the record will look</span>
                  <div class="pv" aria-labelledby="pv-h">
                    <div class="cover" aria-hidden="true"></div>
                    <div class="stack pvb">
                      <span class="av big" aria-hidden="true">@if (initials()) { {{ initials() }} } @else { <app-icon name="users" [size]="22" /> }</span>
                      <div class="stack" style="gap: var(--s-0)">
                        <b class="nm">{{ displayName() }}</b>
                        @if (person()) { <span class="muted">{{ person() }}</span> }
                      </div>
                      <ul class="tags" aria-label="Barangay and sectors">
                        @if (f().barangay) { <li>{{ short(f().barangay) }}</li> }
                        @if (f().purok.trim()) { <li>{{ f().purok.trim() }}</li> }
                        @for (c of sentClasses(); track c) { <li class="sec">{{ opt(c) }}</li> }
                      </ul>
                      @if (f().mobile.trim() || f().occupation.trim()) {
                        <div class="stack pvl">
                          @if (f().mobile.trim()) { <span><app-icon name="phone" [size]="14" />{{ f().mobile.trim() }}</span> }
                          @if (f().occupation.trim()) { <span><app-icon name="building" [size]="14" />{{ f().occupation.trim() }}</span> }
                        </div>
                      }
                    </div>
                  </div>
                  <div class="stack filled">
                    <div class="fh"><span>Record complete</span><span class="muted">{{ filled().done }} of {{ filled().total }} fields</span></div>
                    <span class="track" aria-hidden="true"><span [style.width.%]="(filled().done / filled().total) * 100"></span></span>
                    <small class="muted">{{ filled().empty.length ? 'Not given: ' + filled().empty.join(', ') : 'Every field is filled' }}</small>
                  </div>
                </div>
                <div class="stack review">
                  <div class="head h4"><h2 id="ar-h" tabindex="-1">{{ steps[3] }}</h2><span class="muted">Step 4 of 4</span></div>
                  @for (r of review(); track r.title; let i = $index) {
                    <section class="rv" [attr.aria-label]="r.title">
                      <div class="rvh"><span class="rvt">{{ r.title }}</span><button type="button" class="chg" (click)="go(i)" [attr.aria-label]="'Edit ' + r.title.toLowerCase()"><app-icon name="edit" [size]="14" />Edit</button></div>
                      <dl>
                        @for (row of r.rows; track row.label) { <div><dt>{{ row.label }}</dt><dd [class.none]="row.none">{{ row.value }}</dd></div> }
                      </dl>
                    </section>
                  }
                </div>
              </div>
            }
          }

          @if ((step() === 1 || step() === 2) && match(); as m) {
            <p class="note warn row" role="status" data-match>
              <app-icon name="alert" [size]="18" />
              <span>Possible match already in the registry: <b>{{ m.name }}</b>{{ m.resident_no ? ' (' + m.resident_no + ')' : '' }}, {{ long(m.barangay) }}, born {{ date(m.birthdate) }}. You can still add this resident.</span>
              <a class="btn small" [routerLink]="['/residents/resident', m.account_id]">Open that record</a>
            </p>
          }

          @if (problem()) {
            <p class="note bad row" role="alert"><app-icon name="alert" [size]="18" /><span>{{ problem() }}</span>
              @if (step() === 3 && match(); as m) { <a class="btn small" [routerLink]="['/residents/resident', m.account_id]">Open that record</a> }
            </p>
          }

          <div class="wrap nav">
            @if (step() === 0) { <a class="btn" routerLink="/residents/resident-registry">Cancel</a> } @else { <button type="button" class="btn" (click)="go(step() - 1)">Back</button> }
            <span class="grow"></span>
            @if (step() < 3) {
              <button type="submit" class="btn primary" [disabled]="checking()">{{ checking() ? 'Checking the registry…' : 'Next: ' + steps[step() + 1] }}</button>
            } @else {
              <button type="submit" class="btn primary" [disabled]="busy()">@if (!busy()) { <app-icon name="plus" [size]="16" /> }{{ busy() ? 'Adding…' : 'Add to the registry' }}</button>
            }
          </div>
        </form>

        @if (step() !== 3) {
        <aside class="card stack sum" aria-labelledby="ar-sum">
          <h2 id="ar-sum" class="sumh">New record</h2>
          <div class="who">
            <span class="av" aria-hidden="true">@if (initials()) { {{ initials() }} } @else { <app-icon name="users" [size]="20" /> }</span>
            <div class="stack">
              <p class="nm">{{ displayName() || 'No name yet' }}</p>
              @if (facts()) { <p class="muted">{{ facts() }}</p> }
            </div>
          </div>
          <ol class="ssteps">
            @for (s of steps; track s; let i = $index) {
              <li [class.done]="isDone(i)" [class.now]="i === step()">
                <span class="dot" aria-hidden="true">@if (isDone(i)) { <app-icon name="tick" [size]="12" /> } @else if (i === step()) { {{ i + 1 }} }</span>
                <span>{{ s }}</span>
                <span class="st">{{ isDone(i) ? 'Done' : i === step() ? 'Now' : 'Not yet' }}</span>
              </li>
            }
          </ol>
          <ul class="chips" aria-label="What the record starts with">
            <li>Starts as Unverified</li>
            <li>No sign-in</li>
            <li>Gets its own household</li>
          </ul>
        </aside>
        }
      </div>
    }

  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .stepper li:has(> button) { padding: 0; }
    .stepper button { min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); display: flex; align-items: center; gap: var(--s-2); border: 0; border-radius: var(--r-pill);
      background: none; color: inherit; font: inherit; cursor: pointer; }
    .stepper li.done { border-color: var(--brand-200); color: var(--brand-700); }
    .stepper li.done:hover { background: var(--brand-wash); }
    .stepper li.now:hover { background: var(--brand); }
    .ar { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: var(--s-3); align-items: stretch; }
    @media (max-width: 960px) { .ar { grid-template-columns: minmax(0, 1fr); } }
    .main { gap: var(--s-4); }
    .head { gap: var(--s-0); }
    .head h2 { font-size: var(--fs-xl); }
    /* 30 Dec 2026: the boxes of a row stand on one line, also when one label needs two. */
    .g { display: grid; gap: var(--s-3); align-items: end; }
    .g4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .g3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .g2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .g21 { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
    /* Beside the summary the form is narrow up to 1340: its boxes stand two by two, and one left over takes the line. */
    @media (min-width: 961px) and (max-width: 1340px) {
      .g4, .g3, .g21 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .g3 > label:last-of-type:nth-of-type(odd) { grid-column: 1 / -1; }
    }
    /* Step 3 has two to six boxes, by the sectors ticked: two and four stand two by two, and with five the last one takes the room that is left. */
    @media (min-width: 481px) { .work.five > label:last-of-type { grid-column: span 2; } }
    app-four-ps-since { font-weight: 500; }
    app-four-ps-since ::ng-deep :is(select, .fps-line) { font-weight: 400; }
    @media (max-width: 720px) { .g4, .g3, .g2, .g21 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 480px) { .g4, .g3, .g2, .g21 { grid-template-columns: minmax(0, 1fr); } }
    .field { font-weight: 500; color: var(--slate); }
    .field input, .field select { font-weight: 400; }
    .field input[aria-invalid='true'], .field select[aria-invalid='true'] { border-color: var(--rose); }
    .note.row { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-2); margin: 0; }
    .note.row > span { flex: 1 1 240px; }
    .note.row > app-icon { flex: none; }
    .note.row .btn { margin-left: auto; background: var(--white); }
    .lead { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .tiles { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--s-2); }
    /* Seven sectors: four and three on a wide page, else two by two with the last one taking the line. */
    @media (min-width: 721px) { .tiles { grid-template-columns: repeat(12, minmax(0, 1fr)); } .tile { grid-column: span 3; } .tile:nth-of-type(n + 5) { grid-column: span 4; } }
    @media (min-width: 481px) and (max-width: 720px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } .tile:last-of-type:nth-of-type(odd) { grid-column: 1 / -1; } }
    .tile { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-lg); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md);
      background: var(--white); color: var(--ink); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .tile:hover { border-color: var(--brand-200); }
    .tile.on { border-color: var(--brand-300); background: var(--brand-50); }
    .tile input { flex: none; }
    .tile small { display: block; font-size: var(--fs-xs); font-weight: 400; color: var(--slate); }
    .tile.auto { background: var(--slate-50); color: var(--muted); cursor: default; }
    .tile.auto:hover { border-color: var(--line); }
    .ar.wide { grid-template-columns: minmax(0, 1fr); }
    .s4 { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: var(--s-6); align-items: start; }
    @media (max-width: 960px) { .s4 { grid-template-columns: minmax(0, 1fr); } }
    .pvcol { gap: var(--s-3); min-width: 0; }
    .cap { font-size: var(--fs-xs); font-weight: 500; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .pv { border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; background: var(--white); }
    .cover { height: calc(var(--ctl-xl) + var(--s-3)); background: linear-gradient(120deg, var(--brand-100), var(--brand-wash)); }
    .pvb { gap: var(--s-3); padding: 0 var(--s-5) var(--s-5); }
    .av.big { width: calc(var(--ctl-xl) + var(--s-3)); height: calc(var(--ctl-xl) + var(--s-3)); margin-top: calc((var(--ctl-xl) + var(--s-3)) / -2);
      border: 3px solid var(--white); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-xl); font-weight: 600; }
    .pvb .nm { margin: 0; overflow-wrap: anywhere; }
    .tags { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .tags:empty { display: none; }
    .tags li { padding: var(--s-0) var(--s-2); border-radius: var(--r-sm); background: var(--slate-50); color: var(--ink); font-size: var(--fs-xs); font-weight: 500; }
    .tags li.sec { background: var(--brand-50); color: var(--brand-700); }
    .pvl { gap: var(--s-1); padding-top: var(--s-2); border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); color: var(--ink); }
    .pvl span { display: flex; align-items: center; gap: var(--s-2); overflow-wrap: anywhere; }
    .pvl app-icon { color: var(--muted); }
    .filled { gap: var(--s-1); padding: var(--s-3); border: 1px solid var(--slate-50); border-radius: var(--r-md); background: var(--paper); }
    .fh { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); font-weight: 500; }
    .fh .muted { font-weight: 400; }
    .review { gap: var(--s-3); min-width: 0; }
    .h4 { flex-direction: row; align-items: baseline; justify-content: space-between; gap: var(--s-2); }
    .h4 h2 { font-size: var(--fs-2xl); }
    .rv { padding: var(--s-3) var(--s-4); border: 1px solid var(--line); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--s-2); }
    .rvh { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .rvt { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .rv dl { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2) var(--s-5); }
    @media (max-width: 480px) { .rv dl { grid-template-columns: minmax(0, 1fr); } }
    .rv dt { font-size: var(--fs-xs); color: var(--muted); }
    .rv dd { margin: 0; font-size: var(--fs-md); color: var(--ink); overflow-wrap: anywhere; }
    .rv dd.none { color: var(--muted); }
    .chg { display: inline-flex; align-items: center; gap: var(--s-1); border: 0; background: none; padding: 0; font: inherit; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); cursor: pointer; min-height: var(--ctl-sm); }
    .chg:hover { text-decoration: underline; }
    .nav { margin-top: auto; align-items: center; }
    .grow { flex: 1; }
    /* QA (10 Dec 2026): the summary keeps its own height, with no empty band above the chips. */
    .sum { gap: var(--s-3); border-color: var(--brand-200); align-self: start; }
    .sumh { font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
    .who { display: flex; align-items: center; gap: var(--s-3); }
    .who .stack { gap: var(--s-0); min-width: 0; }
    .who p { margin: 0; overflow-wrap: anywhere; }
    .av { flex: none; display: flex; align-items: center; justify-content: center; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: 50%; background: var(--brand); color: var(--white);
      font-size: var(--fs-md); font-weight: 500; }
    .nm { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .ssteps { list-style: none; margin: 0; padding: 0; }
    .ssteps li { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--slate-50); font-size: var(--fs-sm); color: var(--slate); }
    .ssteps .st { margin-left: auto; color: var(--muted); }
    .ssteps .done .st, .ssteps .now .st { color: var(--brand-700); }
    .dot { flex: none; display: flex; align-items: center; justify-content: center; width: var(--s-5); height: var(--s-5); border-radius: 50%; background: var(--slate-50); color: var(--muted);
      font-size: var(--fs-xs); font-weight: 500; }
    .done .dot { background: var(--brand-50); color: var(--brand-700); }
    .now .dot { background: var(--brand); color: var(--white); }
    .chips { list-style: none; margin: auto 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .chips li { padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 500; }
    /* 30 Dec 2026 (no dead space): under the form (a tablet) the summary is as wide as the page, so who it is stands at the left and the steps at the right. */
    @media (min-width: 600px) and (max-width: 960px) {
      .sum { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); column-gap: var(--s-6); }
      .sumh { grid-column: 1 / -1; }
      .ssteps { grid-area: 2 / 2 / span 2; }
      .ssteps li:first-child { border-top: 0; }
      .sum .chips { margin: 0; align-self: end; }
    }
  `,
})
export class AddResident {
  /** An option value as shown, in sentence case (the value kept stays as it is). */
  protected readonly opt = optionLabel;
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(RegistryApi);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  protected readonly tab = tabByKey('residents')!;
  protected readonly steps = ADD_RESIDENT_STEPS;
  protected readonly allowed = computed(() => !!this.access.signedIn() && canAddResident(this.access.current()));
  protected readonly canOpenHouseholds = computed(() => canOpenSub(this.access.current(), 'residents', 'households'));
  protected readonly sexes = SEX;
  protected readonly civil = CIVIL_STATUS;
  protected readonly education = EDUCATION;
  protected readonly classes = CLASSES;
  protected readonly senior = SENIOR;
  protected readonly farmer = FARMER;
  protected readonly fisherfolk = FISHERFOLK;
  protected readonly fourPs = FOUR_PS_SECTOR;
  protected readonly today = inject(Clock).today;
  protected readonly barangays = (() => {
    const scope = this.access.current().scope;
    const all = BARANGAYS.map((b) => b.name).sort((a, b) => a.localeCompare(b));
    return scope === 'lgu' ? all : all.filter((b) => (scope as string[]).includes(b));
  })();
  protected readonly suffixes = ['Jr.', 'Sr.', 'II', 'III', 'IV'];
  protected readonly short = barangayShort;
  protected readonly long = barangayName;
  protected readonly date = fmtDate;

  private readonly blank: Form = {
    firstName: '',
    middleName: '',
    lastName: '',
    suffix: '',
    birthdate: '',
    sex: '',
    civilStatus: '',
    barangay: this.access.scopeFilter() === 'ALL' ? (this.barangays.length === 1 ? this.barangays[0] : '') : this.access.scopeFilter(),
    purok: '',
    address: '',
    mobile: '',
    occupation: '',
    education: '',
    rsbsa: '',
    fishr: '',
    fourPs: '',
  };
  protected readonly f = signal<Form>({ ...this.blank });
  /** The sectors ticked by hand. Senior Citizen is never here: it follows the date of birth. */
  protected readonly picked = signal<string[]>([]);
  /** How many boxes stand under the sectors: occupation and education, two for 4Ps, one each for a farmer and a fisherman. */
  protected readonly workBoxes = computed(() => {
    const p = this.picked();
    return 2 + (p.includes(FOUR_PS_SECTOR) ? 2 : 0) + (p.includes(FARMER) ? 1 : 0) + (p.includes(FISHERFOLK) ? 1 : 0);
  });
  protected readonly step = signal(0);
  /** The furthest step the person has reached, so they can come back to it from the stepper. */
  private readonly reached = signal(0);
  /** The step's problem in words, naming the fields ("Fill in: First name, Date of birth."), or the server's answer. */
  protected readonly problem = signal('');
  private readonly invalid = signal<string[]>([]);
  protected readonly checking = signal(false);
  protected readonly busy = signal(false);
  private saved = false;
  /** Added, but the record's page didn't open (weak line, new version): said in place of the form, which could add it again. */
  protected readonly added = signal<{ id: string; resident_no: string } | null>(null);
  /** The last registry search, for the details it was made with. */
  private readonly checked = signal<{ key: string; match: RegistryPerson | null } | null>(null);

  protected readonly age = computed(() => {
    const a = ageFrom(this.f().birthdate);
    return a !== null && a >= 0 ? a : null;
  });
  protected readonly isSenior = computed(() => (this.age() ?? 0) >= 60);
  protected readonly displayName = computed(() => personName(this.f()));
  protected readonly initials = computed(() => {
    const v = this.f();
    return ((v.firstName.trim()[0] ?? '') + (v.lastName.trim()[0] ?? '')).toUpperCase();
  });
  /** "36 years old · Male · Single · Barangay Tawad": grows with what is entered. */
  protected readonly facts = computed(() => {
    const v = this.f(),
      a = this.age();
    return [
      a === null ? '' : a === 1 ? '1 year old' : a + ' years old',
      optionLabel(v.sex),
      v.civilStatus,
      v.barangay ? barangayName(v.barangay) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });
  /** Which steps' required fields are filled in (step 3 and 4 have none). */
  private readonly ok = computed(() => [this.missing(0).length === 0, this.missing(1).length === 0, true, true]);
  private readonly matchKey = computed(() => {
    const v = this.f();
    return [nameKey(v.firstName), nameKey(v.lastName), v.birthdate, v.barangay].join('|');
  });
  /** The possible match for the details as they are now (a change to the name, date of birth or barangay drops it). */
  protected readonly match = computed(() => {
    const c = this.checked();
    return c && c.key === this.matchKey() ? c.match : null;
  });
  /** The classes sent: the ticked ones, with Senior Citizen only when the date of birth makes the person 60 or older. */
  protected readonly sentClasses = computed(() => CLASSES.filter((c) => (c === SENIOR ? this.isSenior() : this.picked().includes(c))));
  /** Step 4's details, by step: each field with its value, or Not given. */
  protected readonly review = computed(() => {
    const v = this.f(),
      sectors = this.sentClasses();
    const row = (label: string, value: string) => ({ label, value: value || 'Not given', none: !value });
    const third = [
      row('Sectors', sectors.map(optionLabel).join(', ')),
      row('Occupation', v.occupation.trim()),
      row('Education', optionLabel(v.education)),
    ];
    if (sectors.includes(FOUR_PS_SECTOR)) third.push(row(FOUR_PS_LABEL, fourPsText(v.fourPs)));
    if (sectors.includes(FARMER)) third.push(row('RSBSA no. (DA)', v.rsbsa.trim()));
    if (sectors.includes(FISHERFOLK)) third.push(row('FishR no. (BFAR)', v.fishr.trim()));
    return [
      {
        title: ADD_RESIDENT_STEPS[0],
        rows: [
          row('Full name', personNameFull(v)),
          row('Born', fmtDate(v.birthdate)),
          row('Sex', optionLabel(v.sex)),
          row('Civil status', v.civilStatus),
        ],
      },
      {
        title: ADD_RESIDENT_STEPS[1],
        rows: [
          row('Address', [v.address.trim(), v.purok.trim(), v.barangay ? barangayName(v.barangay) : ''].filter(Boolean).join(', ')),
          row('Mobile', v.mobile.trim()),
        ],
      },
      { title: ADD_RESIDENT_STEPS[2], rows: third },
    ];
  });
  /** The preview's line under the name: "46 years old · Male · Married". */
  protected readonly person = computed(() => {
    const v = this.f(),
      a = this.age();
    return [a === null ? '' : a === 1 ? '1 year old' : a + ' years old', optionLabel(v.sex), v.civilStatus].filter(Boolean).join(' · ');
  });
  /** How much of the record is filled in, and the fields left empty (all optional by step 4). */
  protected readonly filled = computed(() => {
    const v = this.f(),
      sectors = this.sentClasses();
    const keys: (keyof Form)[] = [
      'firstName',
      'lastName',
      'birthdate',
      'sex',
      'civilStatus',
      'barangay',
      'purok',
      'address',
      'mobile',
      'occupation',
      'education',
    ];
    if (sectors.includes(FOUR_PS_SECTOR)) keys.push('fourPs');
    if (sectors.includes(FARMER)) keys.push('rsbsa');
    if (sectors.includes(FISHERFOLK)) keys.push('fishr');
    const sent: Partial<Record<keyof Form, string>> = { rsbsa: 'rsbsa_no', fishr: 'fishr_no', fourPs: 'four_ps_since' };
    const label = (k: keyof Form) => ADD_RESIDENT_LABELS['/' + (sent[k] ?? k)];
    const empty = keys.filter((k) => !v[k].trim()).map(label);
    return { done: keys.length - empty.length, total: keys.length, empty };
  });

  /** Unsaved input: anything typed or ticked since the page opened, until the record is added. */
  readonly dirty = () => !this.saved && (JSON.stringify(this.f()) !== JSON.stringify(this.blank) || this.picked().length > 0);
  /** Leaving with unsaved input asks first (the route's canDeactivate, as on Balita compose and Configuration). */
  leave(): boolean {
    return !this.dirty() || confirm('Leave Add resident and discard what you typed?');
  }
  @HostListener('window:beforeunload', ['$event'])
  protected unload(e: BeforeUnloadEvent) {
    if (this.dirty()) e.preventDefault();
  }

  protected set(k: keyof Form, v: string) {
    this.f.update((x) => ({ ...x, [k]: v }));
    if (this.invalid().includes(k)) this.invalid.update((xs) => xs.filter((x) => x !== k));
    // QA (10 Dec 2026): once every named field is filled in, the "Fill in: …" message goes too.
    if (this.problem() && !this.invalid().length && !this.missing(this.step()).length) this.problem.set('');
  }
  protected toggle(c: string) {
    this.picked.update((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
  }
  protected bad(k: string) {
    return this.invalid().includes(k) ? 'true' : null;
  }
  protected isDone(i: number) {
    return (
      i !== this.step() &&
      i < 3 &&
      i < this.reached() &&
      this.ok()
        .slice(0, i + 1)
        .every(Boolean)
    );
  }
  /** Earlier steps always; a later one the person has reached once, when every step before it is filled in. */
  protected canGo(i: number) {
    if (i === this.step()) return false;
    return i < this.step() || (i <= this.reached() && this.ok().slice(0, i).every(Boolean));
  }

  /** The required fields of a step that are empty or wrong, by their labels' keys. */
  private missing(i: number): string[] {
    const v = this.f();
    if (i === 0) {
      return [
        !v.firstName.trim() ? 'firstName' : '',
        !v.lastName.trim() ? 'lastName' : '',
        !v.birthdate || v.birthdate > this.today() ? 'birthdate' : '',
      ].filter(Boolean);
    }
    if (i === 1) return [!v.barangay ? 'barangay' : '', v.mobile.trim() && !mobileOk(v.mobile) ? 'mobile' : ''].filter(Boolean);
    return [];
  }
  /** Checks a step as Next is pressed; names what is missing. */
  private check(i: number): boolean {
    const bad = this.missing(i);
    this.invalid.set(bad);
    if (!bad.length) return true;
    const v = this.f();
    const words: string[] = [];
    const empty = bad.filter((k) => !(k === 'birthdate' && v.birthdate) && k !== 'mobile').map((k) => ADD_RESIDENT_LABELS['/' + k]);
    if (empty.length) words.push('Fill in: ' + empty.join(', ') + '.');
    if (bad.includes('birthdate') && v.birthdate) words.push('Date of birth: it cannot be after today.');
    if (bad.includes('mobile')) words.push('Mobile number: enter 11 digits starting with 09, or leave it empty.');
    this.problem.set(words.join(' '));
    return false;
  }

  protected next() {
    return this.go(this.step() + 1);
  }
  /** Moves to a step. Going on checks each step on the way and, leaving step 2, looks for a match in the registry. */
  protected async go(to: number) {
    if (this.checking() || this.busy() || to < 0 || to > 3) return;
    if (to <= this.step()) return this.show(to);
    for (let i = this.step(); i < to; i++) {
      if (!this.check(i)) return this.show(i, true);
      if (i === 1 && (await this.lookForMatch())) return this.show(1);
    }
    this.show(to);
  }
  private show(i: number, keepProblem = false) {
    if (!keepProblem) {
      this.problem.set('');
      this.invalid.set([]);
    }
    const moved = i !== this.step();
    this.step.set(i);
    this.reached.update((r) => Math.max(r, i));
    if (moved)
      afterNextRender(
        () => {
          const h = (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>('#ar-h');
          h?.focus({ preventScroll: true });
          h?.scrollIntoView?.({ block: 'nearest' });
        },
        { injector: this.injector },
      );
  }

  /**
   * The registry's own search (GET /staff/registry/people) for the last name in the chosen barangay; a record with the
   * same first and last name (letters only, any case) and the same date of birth is a possible match. Searched once per
   * set of details. Returns true when it found one that the person has not seen yet. A failed search warns of nothing:
   * the server still refuses a true duplicate when the record is added.
   */
  private async lookForMatch(force = false): Promise<boolean> {
    const key = this.matchKey();
    if (!force && this.checked()?.key === key) return false;
    const v = this.f();
    this.checking.set(true);
    try {
      const page = await this.api.people({
        q: v.lastName.trim(),
        barangay: v.barangay,
        kind: 'resident',
        life: 'all',
        page: 1,
        limit: 100,
      });
      const first = nameKey(v.firstName),
        last = nameKey(v.lastName),
        brgy = bareBarangay(v.barangay).toLowerCase();
      const found =
        page.items.find(
          (p) =>
            !!p.account_id &&
            p.birthdate === v.birthdate &&
            nameKey(p.first_name) === first &&
            nameKey(p.last_name) === last &&
            bareBarangay(p.barangay).toLowerCase() === brgy,
        ) ?? null;
      this.checked.set({ key, match: found });
      return !!found;
    } catch {
      this.checked.set({ key, match: null });
      return false;
    } finally {
      this.checking.set(false);
    }
  }

  protected async save() {
    if (this.busy() || this.checking()) return;
    for (let i = 0; i < 3; i++) if (!this.check(i)) return this.show(i, true);
    const v = this.f(),
      t = (s: string) => s.trim() || null,
      classes = this.sentClasses();
    this.busy.set(true);
    this.problem.set('');
    try {
      const r = await this.api.addResident({
        firstName: v.firstName.trim(),
        middleName: t(v.middleName),
        lastName: v.lastName.trim(),
        suffix: t(v.suffix),
        birthdate: v.birthdate,
        sex: t(v.sex),
        civilStatus: t(v.civilStatus),
        barangay: v.barangay,
        purok: t(v.purok),
        address: t(v.address),
        mobile: t(v.mobile),
        occupation: t(v.occupation),
        education: t(v.education),
        classes,
        rsbsa_no: classes.includes(FARMER) ? t(v.rsbsa) : null,
        fishr_no: classes.includes(FISHERFOLK) ? t(v.fishr) : null,
        // Sent only when there is one, so a server that doesn't know the field yet still takes the record.
        ...(fourPsSince(v.fourPs, classes.includes(FOUR_PS_SECTOR)) ? { four_ps_since: fourPsSince(v.fourPs, true) } : {}),
      });
      this.saved = true;
      // The toast stays across the move to the new record's page.
      this.toasts.success('Resident added' + (r.resident_no ? ' as ' + r.resident_no : '') + '.');
      // Its own step: the record is saved by now, so a page that doesn't open is not a failed save.
      if (!(await this.router.navigate(['/residents/resident', r.id]).catch(() => false))) this.added.set(r);
    } catch (e) {
      // The same name and date of birth in the barangay: the registry's search finds the record to link to.
      this.busy.set(false);
      if (e instanceof ApiError && e.code === 'ALREADY_IN_REGISTRY' && !this.match()) await this.lookForMatch(true);
      this.problem.set(describeError(e, ADD_RESIDENT_LABELS));
    } finally {
      this.busy.set(false);
    }
  }
}
