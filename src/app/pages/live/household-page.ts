import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels, describeError } from '../../core/api-client';
import {
  CIVIL_STATUS,
  CLASSES,
  CLASS_FLAGS,
  HOUSEHOLD_OPTIONS,
  HouseholdDetail,
  HouseholdMember,
  MemberWrite,
  REGISTRY_NUMBERS,
  RELATIONSHIPS,
  ResidentDetail,
  ResidentsApi,
  SEX,
  ageFrom,
  registryNo,
} from '../../core/residents-api';
import { ConfirmDialog } from './live-bits';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { SPLIT_STYLES } from './split-styles';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';

const INFO: [string, string][] = [
  ['housing_ownership', 'Housing'],
  ['housing_type', 'House type'],
  ['number_of_rooms', 'Rooms'],
  ['water_source', 'Water'],
  ['toilet_facility', 'Toilet'],
  ['electricity_source', 'Electricity'],
  ['has_internet_access', 'Internet'],
  ['monthly_income', 'Monthly income'],
];

/**
 * One household from the server (API mode): its page, or (with `panel`) the side panel of the households list, which
 * puts Add a member, Edit the household and Open the head of household at its top, then the members.
 */
@Component({
  selector: 'app-live-household-page',
  imports: [RouterLink, NotHere, Icon, ConfirmDialog],
  styles: [
    SPLIT_STYLES,
    `
    :host { display: block; min-width: 0; }
    .hchip { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-md); background: var(--brand); color: var(--white); }
    .ptitle { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .panel-head .link { margin-left: auto; color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; }
    .fam { display: flex; flex-direction: column; gap: var(--s-2); } .fam h3 { margin: 0; font-size: var(--fs-sm); font-weight: 600; }
    .dot { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ctl-sm); height: var(--ctl-sm); margin-right: var(--s-2); border-radius: var(--r-pill); background: var(--paper); color: var(--slate); font-size: var(--fs-3xs); font-weight: 600; vertical-align: middle; }
    .dot.head { background: var(--brand); color: var(--white); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-3); } .field.wide { grid-column: 1 / -1; }
    .mform { padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); } .mform h3 { font-size: var(--fs-md); font-weight: 600; }
    .tick { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .note.warn { background: var(--gold-50); color: var(--gold-800); } .upd { margin-left: var(--s-1); font-size: var(--fs-xs); vertical-align: middle; }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.ok { background: var(--green-50); color: var(--green); } .note.bad { background: var(--rose-50); color: var(--rose); }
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
    } @else {
      @let d = h()!;
      @if (panel()) {
        <div class="panel-head">
          <div class="row">
            <span class="hchip" aria-hidden="true"><app-icon name="home" [size]="18" /></span>
            <div class="ptitle"><h2>{{ d.families[0]?.family_name || d.head?.name }} household</h2><span class="muted" style="font-size: var(--fs-xs)">Brgy. {{ d.barangay }} · {{ d.counts.residents }} {{ d.counts.residents === 1 ? 'person' : 'people' }} · updated {{ date(d.updated_at) }}</span></div>
          </div>
          <div class="row">
            @if (canEdit() && d.families.length) { <button type="button" class="btn small primary" [disabled]="busy()" (click)="addMember()">Add a member</button> }
            @if (canEdit()) { <button type="button" class="btn small" [disabled]="busy()" (click)="editHome()">Edit the household</button> }
            @if (d.head && canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', d.head.account_id]">Open the head of household</a> }
            <a class="link" [routerLink]="['/residents/household', d.id]">Open the full household page</a>
          </div>
          @if (!canEdit()) { <p class="muted" style="margin: 0; font-size: var(--fs-xs)">Read-only. Correcting these details needs Edit on Households.</p> }
          @if (saved()) { <p class="note ok" role="status">{{ saved() }}</p> }
          @if (failed()) { <p class="note" [class.warn]="conflict()" [class.bad]="!conflict()" role="alert">{{ failed() }}</p> }
        </div>
      }
      <div class="detail" [class.rise]="!panel()" [class.panel-body]="panel()">
        @if (!panel()) {
        <a class="back" routerLink="/residents/households"><app-icon name="back" [size]="16" />Households</a>
        <section class="card stack" style="gap: var(--s-2)">
          <h1 style="font-size: var(--fs-2xl); font-weight: 600">{{ d.families[0]?.family_name || d.head?.name }} household</h1>
          <span class="muted">{{ d.address }} · {{ d.counts.families }} {{ d.counts.families === 1 ? 'family' : 'families' }} · {{ d.counts.residents }} people · updated {{ date(d.updated_at) }}</span>
          @if (d.head && canRegistry()) { <a class="btn small" style="align-self: flex-start" [routerLink]="['/residents/resident', d.head.account_id]">Open the head of household, {{ d.head.name }}</a> }
          @if (canEdit()) {
            <p class="muted">The head keeps these details in the app. Corrections you save here show in their profile history.</p>
          } @else {
            <p class="muted">Read-only. The head of household keeps these details in the app; correcting them needs Edit on Households.</p>
          }
          @if (saved()) { <p class="note ok" role="status">{{ saved() }}</p> }
          @if (failed()) { <p class="note" [class.warn]="conflict()" [class.bad]="!conflict()" role="alert">{{ failed() }}</p> }
        </section>
        }
        @if (editing() === 'home') {
          <form class="stack" [class.card]="!panel()" [class.mform]="panel()" style="gap: var(--s-3)" aria-labelledby="he-h" (submit)="saveHome($event)">
            <h2 id="he-h">Edit the household</h2>
            <div class="grid">
              <label class="field">Family name<input [value]="home()['family_name']" (input)="setHome('family_name', $any($event.target).value)" /></label>
              <label class="field">Purok or sitio<input [value]="home()['sitio_purok']" (input)="setHome('sitio_purok', $any($event.target).value)" /></label>
              <label class="field wide">Address<input [value]="home()['complete_address']" (input)="setHome('complete_address', $any($event.target).value)" /></label>
              @for (o of optionFields; track o[0]) {
                <label class="field">{{ o[1] }}<select (change)="setHome(o[0], $any($event.target).value)"><option value="">Not given</option>@for (x of options[o[0]]; track x) { <option [value]="x" [selected]="home()[o[0]] === x">{{ x }}</option> }</select></label>
              }
              <label class="field">Rooms<input type="number" min="0" max="100" [value]="home()['number_of_rooms']" (input)="setHome('number_of_rooms', $any($event.target).value)" /></label>
              <label class="field">Internet<select (change)="setHome('has_internet_access', $any($event.target).value)"><option value="">Not given</option><option value="yes" [selected]="home()['has_internet_access'] === 'yes'">Yes</option><option value="no" [selected]="home()['has_internet_access'] === 'no'">No</option></select></label>
              <label class="field">Monthly income<input [value]="home()['monthly_income']" (input)="setHome('monthly_income', $any($event.target).value)" placeholder="₱10,000 – ₱20,000" /></label>
            </div>
            <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !home()['family_name'].trim()">{{ busy() ? 'Saving…' : 'Save the household' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
          </form>
        } @else if (!panel()) {
          <section class="card stack" style="gap: var(--s-3)" aria-labelledby="hi-h">
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)"><h2 id="hi-h">Home</h2>@if (canEdit()) { <button type="button" class="btn small" (click)="editHome()">Edit the household</button> }</div>
            <dl class="facts">@for (i of info; track i[0]) { <div><dt>{{ i[1] }}</dt><dd>{{ show(d.info[i[0]]) }}@if (updated().has('info:' + i[0])) { <span class="pill tone-gold upd">Updated</span> }</dd></div> }</dl>
          </section>
        }
        @for (f of d.families.concat(d.other_families); track f.id; let first = $first) {
          <section class="stack" [class.card]="!panel()" [class.fam]="panel()" style="gap: var(--s-2)" [attr.aria-label]="f.family_name + ' family'">
            @if (panel()) { <h3>{{ f.family_name }} family <span class="muted" style="font-weight: 400">· head {{ f.head_name }}</span></h3> }
            @else { <h2>{{ f.family_name }} family <span class="muted" style="font-weight: 400">· head {{ f.head_name }}</span></h2> }
            @let rows = rowsOf(f);
            @if (rows.length) {
              <div class="scroll-x"><table style="min-width: 520px"><caption class="sr-only">{{ f.family_name }} family</caption>
                <thead><tr><th>{{ panel() ? 'Member' : 'Name' }}</th><th>Relationship</th>@if (hasAges()) { <th>Age</th> }<th>Occupation</th><th><span class="sr-only">Actions</span></th></tr></thead>
                <tbody>@for (m of rows; track m.id) {
                  <tr><td style="font-weight: 500">@if (panel()) { <span class="dot" [class.head]="m.relationship_to_head === 'Head'" aria-hidden="true">{{ initials(m.full_name) }}</span> }{{ m.full_name }}@if (updated().has(m.id + ':new')) { <span class="pill tone-gold upd">Updated</span> }@if (m.deceased_on) { <span class="pill tone-slate upd">Deceased · {{ date(m.deceased_on) }}</span> } @else if (m.moved_out_on) { <span class="pill tone-slate upd">Moved out · {{ date(m.moved_out_on) }}{{ m.moved_to ? ' · to ' + m.moved_to : '' }}</span> }@if (!m.linked_account_id && !m.id.startsWith('head-')) { <span class="muted chan"> · {{ channelWord(m.registration_channel) }}</span> }</td><td>{{ m.relationship_to_head }}@if (updated().has(m.id + ':relationship_to_head')) { <span class="pill tone-gold upd">Updated</span> }</td>@if (hasAges()) { <td>{{ ageOf(m) ?? 'Not given' }}@if (updated().has(m.id + ':birthdate')) { <span class="pill tone-gold upd">Updated</span> }</td> }<td>{{ m.occupation || 'Not given' }}@if (updated().has(m.id + ':occupation')) { <span class="pill tone-gold upd">Updated</span> }</td>
                    <td style="text-align: right; white-space: nowrap">@if (m.linked_account_id && canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', m.linked_account_id]">Open account</a> }
                      @if (canEdit() && m.relationship_to_head !== 'Head' && m.version) { <button type="button" class="btn small" (click)="editMember(m)">Edit</button> <button type="button" class="btn small danger" (click)="removing.set(m)">Remove</button> }</td></tr>
                }</tbody>
              </table></div>
            } @else { <p class="muted">No members listed besides the head.</p> }
            @if (canEdit() && first && d.families.length) {
              @if (editing() === 'member' || editing() === 'add') {
                <form class="stack mform" style="gap: var(--s-2)" [attr.aria-label]="editing() === 'add' ? 'Add a member' : 'Edit ' + member()?.full_name" (submit)="saveMember($event)">
                  <h3>{{ editing() === 'add' ? 'Add a member' : 'Edit ' + member()?.full_name }}</h3>
                  <div class="grid">
                    @if (editing() === 'add') {
                      <label class="field">Resident number to link (optional)<input [value]="mf().link" (input)="setM('link', $any($event.target).value)" placeholder="MM-RES-2024-9102" /></label>
                      <label class="field">Full name {{ mf().link ? '(from the linked resident)' : '' }}<input [value]="mf().full_name" (input)="setM('full_name', $any($event.target).value)" [disabled]="!!mf().link" /></label>
                      @if (!mf().link.trim()) {
                        <fieldset class="choice" aria-describedby="channel-hint"><legend>How did this resident register?</legend>
                          <label class="tick"><input type="radio" name="reg-channel" value="walk_in" [checked]="mf().channel === 'walk_in'" (change)="setM('channel', 'walk_in')" /> Walk-in</label>
                          <label class="tick"><input type="radio" name="reg-channel" value="outreach" [checked]="mf().channel === 'outreach'" (change)="setM('channel', 'outreach')" /> Outreach</label>
                          <span id="channel-hint" class="muted">Outreach: registered by staff away from the office, for example a barangay visit.</span>
                        </fieldset>
                      }
                    }
                    <label class="field">Relationship to the head<select (change)="setM('relationship_to_head', $any($event.target).value)"><option value="">Choose one</option>@for (x of relationships; track x) { <option [value]="x" [selected]="mf().relationship_to_head === x">{{ x }}</option> }</select></label>
                    <label class="field">Sex<select (change)="setM('sex', $any($event.target).value)"><option value="">Not given</option>@for (x of sexes; track x) { <option [value]="x" [selected]="mf().sex === x">{{ x }}</option> }</select></label>
                    <label class="field">Birth date<input type="date" [value]="mf().birthdate" (input)="setM('birthdate', $any($event.target).value)" /></label>
                    <label class="field">Civil status<select (change)="setM('civil_status', $any($event.target).value)"><option value="">Not given</option>@for (x of civil; track x) { <option [value]="x" [selected]="mf().civil_status === x">{{ x }}</option> }</select></label>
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
                    <div class="wrap" style="gap: var(--s-1) var(--s-3)">@for (c of classes; track c) { <label class="tick"><input type="checkbox" [checked]="mf().classes.includes(c)" (change)="toggleClass(c)" /> {{ c }}</label> }</div>
                    <!-- Sakuna step 5 (Kim, 19 Nov 2026): a Farmer's RSBSA number and a Fisherfolk's FishR number, while that sector is ticked. -->
                    @if (shownNumbers().length) {
                      <div class="grid">@for (n of shownNumbers(); track n.key) { <label class="field">{{ n.label }} (optional)<input [name]="'m-' + n.key" maxlength="40" autocomplete="off" [value]="mf()[n.key]" (input)="setM(n.key, $any($event.target).value)" /></label> }</div>
                    }
                  </fieldset>
                  <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !memberReady()">{{ busy() ? 'Saving…' : editing() === 'add' ? 'Add the member' : 'Save the member' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
                </form>
              } @else if (!panel()) {
                <button type="button" class="btn small" style="align-self: flex-start" (click)="addMember()">Add a member</button>
              }
            }
          </section>
        }
        @if (removing(); as m) {
          <app-confirm-dialog [title]="'Remove ' + m.full_name + '?'" confirmLabel="Remove from the household" [danger]="true" [busy]="busy()" (confirm)="remove(m)" (cancel)="removing.set(null)">
            <p>{{ m.full_name }} leaves this household.{{ m.linked_account_id ? ' Their resident account is not touched.' : '' }} The change shows in the head's profile history.</p>
          </app-confirm-dialog>
        }
      </div>
    }
  `,
})
export class LiveHouseholdPage {
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  /** Links to a resident's page only for someone who may open the registry (the server's rule for that page). */
  protected readonly canRegistry = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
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
  protected readonly info = INFO;

  constructor() {
    effect(() => {
      const id = this.id();
      this.access.current();
      untracked(() => {
        if (id !== this.shownId) this.switchTo(id);
        if (id) void this.load();
      });
    });
  }

  protected readonly canEdit = computed(() => can(this.access.current(), 'residents', 'Households', 'Edit'));
  protected readonly editing = signal<'' | 'home' | 'member' | 'add'>('');
  protected readonly busy = signal(false);
  protected readonly saved = signal('');
  protected readonly failed = signal('');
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
  protected readonly sexes = SEX;
  protected readonly civil = CIVIL_STATUS;
  protected readonly classes = CLASSES;

  protected cancel() {
    this.editing.set('');
    this.failed.set('');
  }
  protected editHome() {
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
    this.mf.set(blankMember());
    this.member.set(null);
    this.start('add');
  }
  protected editMember(m: HouseholdMember) {
    this.member.set(m);
    this.mf.set({
      ...blankMember(),
      classes: [...(m.classes ?? [])],
      rsbsa_no: m.rsbsa_no ?? '',
      fishr_no: m.fishr_no ?? '',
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
  /** Q-53: Walk-in, Outreach, or "Channel not recorded" for a person added before it was asked. */
  protected channelWord(c: string | null | undefined) {
    return c === 'walk_in' ? 'Walk-in' : c === 'outreach' ? 'Outreach' : 'Channel not recorded';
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

  private start(mode: 'home' | 'member' | 'add') {
    this.saved.set('');
    this.failed.set('');
    this.conflict.set(false);
    this.updated.set(new Set());
    this.editing.set(mode);
  }

  /** Runs a household write. Its reply is the whole household page; a conflict reloads it and says whose change won. */
  private async write(run: () => Promise<HouseholdDetail>, done: string, what: 'household' | 'member', name = '') {
    if (this.busy()) return;
    const at = this.shownId;
    this.busy.set(true);
    this.failed.set('');
    this.conflict.set(false);
    this.updated.set(new Set());
    this.saved.set('');
    try {
      const reply = await run();
      if (at !== this.shownId) return; // another household was chosen in the list meanwhile
      this.h.set(reply);
      this.editing.set('');
      this.removing.set(null);
      this.saved.set(done);
      this.toasts.success(done);
    } catch (e) {
      if (at !== this.shownId) return;
      this.removing.set(null);
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        this.editing.set('');
        const before = this.h();
        await this.load();
        this.updated.set(changedKeys(before, this.h()));
        this.conflict.set(true);
        this.failed.set(
          (what === 'member' ? 'Someone else changed ' + name : 'Someone else changed this household') +
            ' while you had it open. It has been reloaded with their changes; check it and make your change again.',
        );
      } else this.failed.set(householdError(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** The head's own record (age, occupation), when the person may open residents. */
  protected readonly headRecord = signal<ResidentDetail | null>(null);

  /** The head of household first ("Head"), then the members, so the rows add up to the people count. */
  protected rowsOf(f: HouseholdDetail['families'][number]): HouseholdMember[] {
    const d = this.h();
    const head = d?.head;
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
        occupation: r?.occupation ?? null,
        linked_account_id: head.account_id,
        deceased_on: r?.deceasedOn ?? null,
        moved_out_on: r?.movedOutOn ?? null,
        moved_to: r?.movedTo ?? null,
      },
      ...f.members,
    ];
  }
  protected ageOf(m: HouseholdMember) {
    return m.age ?? ageFrom(m.birthdate);
  }
  /** The Age column shows only when someone in the household has an age or a birth date. */
  protected readonly hasAges = computed(() => {
    const d = this.h();
    if (!d) return false;
    return d.families.concat(d.other_families).some((f) => this.rowsOf(f).some((m) => this.ageOf(m) !== null));
  });

  /** Another household chosen in the list's panel: nothing of the one before stays on screen. */
  private switchTo(id: string) {
    this.shownId = id;
    this.loads++;
    this.h.set(null);
    this.headRecord.set(null);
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
      const d = await this.api.household(this.id());
      if (mine !== this.loads) return;
      this.headRecord.set(null);
      this.h.set(d);
      if (d.head && this.canRegistry())
        this.api
          .resident(d.head.account_id)
          .then((r) => {
            if (mine === this.loads) this.headRecord.set(r);
          })
          .catch(() => {});
    } catch (e) {
      if (mine !== this.loads) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 403))
        this.missing.set(e.status === 404 ? 'There is no household with this link.' : describeError(e));
      else this.error.set(describeError(e));
    }
  }
  /** Up to two initials for a member's dot in the panel. */
  protected initials(name: string) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .filter((_, i, all) => i === 0 || i === all.length - 1)
      .join('')
      .toUpperCase();
  }
  protected show(v: string | number | boolean | null | undefined) {
    if (v === null || v === undefined || v === '') return 'Not given';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }
  protected date = fmtDate;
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
    for (const k of ['relationship_to_head', 'birthdate', 'occupation', 'full_name', 'sex', 'civil_status'] as const)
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
});

const HOUSEHOLD_COPY: Record<string, string> = {
  MEMBER_EXISTS: 'That person is already listed in this family (same name and birth date).',
  MEMBER_LIMIT: 'A family can list up to 30 members.',
  HEAD_CANNOT_BE_MEMBER: 'The head of the household is not listed as a member of it.',
  ALREADY_LINKED: 'That resident is already a member of a household. Remove them there first.',
  HEADS_HOUSEHOLD: 'That resident heads a household with members, so they cannot be linked here.',
  NOT_FOUND: 'That resident or member was not found. Check the resident number.',
};
/** What a person reads for a failed household write. */
function householdError(e: unknown): string {
  if (e instanceof ApiError && HOUSEHOLD_COPY[e.code]) return HOUSEHOLD_COPY[e.code];
  if (e instanceof ApiError && e.status === 400 && e.serverMessage && e.code !== 'VALIDATION_FAILED') return e.serverMessage + '.';
  return describeError(e, MEMBER_LABELS);
}
/** A refused registry number is named by its label. */
const MEMBER_LABELS: FieldLabels = { '/rsbsa_no': 'RSBSA number', '/fishr_no': 'FishR number' };
