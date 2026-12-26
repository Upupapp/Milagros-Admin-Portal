import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Navigation, Router } from '@angular/router';
import { AccessService } from '../../core/access';
import { AlertCandidate, AlertCommunity, AlertCommunityData, AlertContext, AlertMember } from '../../core/alerts-api';
import { ApiError, describeError } from '../../core/api-client';
import { noAnswer } from '../../core/lost-answer';
import { AUDIENCE_LABELS, ComposeStash, audienceSource, canManageAudiences } from '../../core/audiences';
import { keepTyped } from '../../core/keep-typed';
import { tabByKey } from '../../core/nav';
import { typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { revealRefusals } from '../reveal-alert';
import { PageFrame } from '../page-frame';
import { ScopeNote } from '../scope-note';
import { Pager, pageOf } from '../pager';
import { ConfirmDialog, FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { fmtDate, manilaDay } from '../../core/dates';
import { BackLink } from '../back-link';

const BASE = '/sakuna/advisories-and-alerts';
/** Edge matrix N27 (24 Dec 2026): leaving Audiences for this address is the way back to the draft being composed. */
export const backToComposer = (url: string) =>
  url === BASE + '/compose' || url.startsWith(BASE + '/compose/') || url.startsWith(BASE + '/compose?');
const DAY = 86400000;
/** "2026-11-18" for a Manila calendar day, `days` from now. */
/** The end of a Manila calendar day as an instant: what "Valid until" means. */
const endOfDay = (day: string) => new Date(day + 'T23:59:59+08:00').toISOString();

/**
 * Sakuna › Advisories & alerts › Audiences (FE-24, owner 18 Nov 2026). An audience is a group of residents an advisory
 * can go to ("Tawad creekside households"): the backend's advisory community and its memberships. Staff list them with
 * their member counts, create one, edit its name and check, archive or restore it, and add or remove residents of its
 * barangay. A resident can be in several audiences (FE-28, owner 18 Nov 2026): adding or removing changes this audience
 * only, and a found resident's other audiences show as "Also in", for information. Removing asks first. Nothing is
 * deleted: a removed resident's membership turns inactive, and an archived
 * audience stays listed under Archived. API builds read and write the server (`AlertsApi`); the sample-data build
 * keeps sample audiences in this browser (`SampleAudiences`).
 */
@Component({
  selector: 'app-advisory-audiences',
  imports: [BackLink, PageFrame, ScopeNote, ListState, ConfirmDialog, Pager, Icon],
  template: `
    <a class="back" [appBackLink]="backLink()" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label(backLabel()) }}</a>
    <app-page-frame [tab]="tab" active="advisories-and-alerts" title="Advisory audiences" desc="Groups of residents an advisory can go to." [live]="live" [action]="canManage() ? 'New audience' : ''" (act)="startNew()"><app-scope-note inBanner /></app-page-frame>
    @if (!canManage()) {
      <section class="card stack"><h2>Audiences are not in your access</h2><p class="muted">Setting up audiences needs {{ live ? 'Manage advisory targeting' : 'Publish' }} on Advisories & alerts.</p></section>
    } @else {
      @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
      @if (problem()) { <div class="notice bad" role="alert" data-reveal>{{ problem() }}</div> }
      <div class="split">
        <section class="card" aria-labelledby="aud-h">
          <h2 id="aud-h" class="sr-only">Audiences</h2>
          <div class="toolbar">
            <div class="segbar" role="group" aria-label="Show">
            <button type="button" class="filter" [class.on]="show() === 'active'" [attr.aria-pressed]="show() === 'active'" (click)="show.set('active'); page.set(0)">Active · {{ counts().active }}</button>
            <button type="button" class="filter" [class.on]="show() === 'archived'" [attr.aria-pressed]="show() === 'archived'" (click)="show.set('archived'); page.set(0)">Archived · {{ counts().archived }}</button>
            </div>
            <app-pager [total]="shown().length" [(page)]="page" label="Pages of audiences" />
          </div>
          <app-list-state [loading]="loading()" [error]="error()" [count]="shown().length" what="audiences" [empty]="show() === 'active' ? 'No audiences yet. Use New audience to make one.' : 'No archived audiences.'" (retry)="load()" />
          @if (shown().length) {
            <div class="tablewrap"><table><caption class="sr-only">Audiences</caption>
              <thead><tr><th>Audience</th><th>Barangay</th><th class="num">Residents</th><th>Valid until</th></tr></thead>
              <tbody>
                @for (c of pageRows(); track c.id) {
                  <tr [class.on]="c.id === selectedId()">
                    <td><button type="button" class="link" [attr.aria-current]="c.id === selectedId() ? 'true' : null" (click)="typed.leave() && select(c.id)">{{ c.name }}</button>
                      @if (expired(c)) { <div><span class="pill tone-gold">Check ran out</span></div> }</td>
                    <td>{{ barangayName(c.barangay_id) }}</td>
                    <td class="num">{{ c.member_count ?? 0 }}</td>
                    <td class="nowrap">{{ day(c.provenance.expires_at) }}</td>
                  </tr>
                }
              </tbody>
            </table></div>
          }
          <!-- No dead space (test matrix B6.5): with a short list, the room beside the panel says how an audience is used. -->
          @if (!loading() && !error() && shown().length < 5) {
            <aside class="howto" aria-labelledby="aud-how">
              <h3 id="aud-how">How an audience reaches residents</h3>
              <ol>
                <li><b>Make it</b><span>New audience: its name, barangay, what you checked it against and how long it stays valid.</span></li>
                <li><b>Add residents</b><span>Choose it in this list, then Add a resident for each person in it.</span></li>
                <li><b>Use it in an advisory</b><span>In the advisory’s Audience, choose Selected communities and tick it.</span></li>
              </ol>
              <button type="button" class="btn small" (click)="startNew()"><app-icon name="plus" [size]="14" />New audience</button>
            </aside>
          }
        </section>

        <aside class="card side stack" aria-labelledby="side-h">
          @if (panel() === 'form') {
            <h2 id="side-h">{{ editing() ? 'Edit audience' : 'New audience' }}</h2>
            <label class="field">Name<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" maxlength="200" [value]="name()" [readonly]="unsure()" [attr.aria-invalid]="!!sameName() || null" [attr.aria-describedby]="sameName() ? 'aud-same' : null" (input)="name.set($any($event.target).value); sameName.set(null)" placeholder="e.g. Tawad creekside households" /></label>
            @if (sameName(); as same) { <p class="ferr" id="aud-same" role="alert">Brgy. {{ barangayName(same.barangay_id) }} already has an audience with this name{{ same.active ? '' : ' (archived)' }}. <button type="button" class="link" (click)="openSame(same)">Open it</button>, or give this one another name.</p> }
            @if (!editing()) {
              @if ((ctx()?.offices?.length ?? 0) > 1) {
                <label class="field">Office<select [disabled]="unsure()" (change)="office.set($any($event.target).value)">@for (o of ctx()!.offices; track o.id) { <option [value]="o.id" [selected]="o.id === office()">{{ o.name }}</option> }</select></label>
              }
              <label class="field">Barangay<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" [disabled]="unsure()" (change)="barangay.set($any($event.target).value); sameName.set(null)"><option value="" [selected]="!barangay()">Choose a barangay</option>@for (b of ctx()?.barangays ?? []; track b.id) { <option [value]="b.id" [selected]="b.id === barangay()">{{ b.name }}</option> }</select></label>
            } @else {
              <p class="muted small">Barangay {{ barangayName(editing()!.barangay_id) }}. The barangay cannot change; make a new audience for another one.</p>
            }
            <label class="field">Checked against<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" maxlength="1000" [value]="checked()" [readonly]="unsure()" (input)="checked.set($any($event.target).value)" placeholder="e.g. Barangay household list, 18 Nov 2026" /></label>
            <label class="field">Valid until<span class="req-mark" aria-hidden="true">*</span><input type="date" aria-required="true" [min]="today()" [max]="lastDay()" [value]="until()" [readonly]="unsure()" (input)="until.set($any($event.target).value)" /></label>
            <p class="muted small">After this date the audience no longer counts for an advisory until someone checks it again.@if (editing() && expired(editing()!)) { Its last check ran out on {{ day(editing()!.provenance.expires_at) }}, so a date 90 days from today is filled in; change it if you need to. }</p>
            @if (editing() && (editing()!.member_count ?? 0) > 0) { <p class="muted small">Advisories approved for this audience but not yet published need approving again after a change. Published advisories stay as they were sent.</p> }
            @if (unsure()) { <p class="notice bad" role="alert">No clear answer came back, so this audience may already be made. Press Check and create when the signal is back: it opens that one if it was made, and never makes a second.</p> }
            @else if (formProblem()) { <p class="muted small" role="status">{{ formProblem() }}</p> }
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn primary" [disabled]="busy() || (!unsure() && !!formProblem())" (click)="saveForm()">{{ busy() ? 'Saving…' : unsure() ? 'Check and create' : editing() ? 'Save changes' : 'Create audience' }}</button>
              <button type="button" class="btn" [disabled]="busy()" (click)="closeForm()">Cancel</button>
            </div>
          } @else if (selected(); as c) {
            <div class="stack" style="gap: var(--s-1)">
              <h2 id="side-h">{{ c.name }}</h2>
              <p class="muted small">Brgy. {{ barangayName(c.barangay_id) }} · {{ membersTotal() }} {{ membersTotal() === 1 ? 'resident' : 'residents' }} · valid until {{ day(c.provenance.expires_at) }}</p>
              <p class="muted small">Checked against: {{ c.provenance.source }}</p>
              @if (!c.active) { <p><span class="pill tone-slate">Archived</span> <span class="muted small">Advisories cannot be sent to it.</span></p> }
              @else if (expired(c)) { <p class="muted small">Its check ran out. Edit it and give a new Valid until before adding residents.</p> }
            </div>
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn small" [disabled]="busy()" (click)="startEdit(c)">Edit</button>
              <button type="button" class="btn small" [disabled]="busy()" (click)="archiving.set(true)">{{ c.active ? 'Archive' : 'Restore' }}</button>
            </div>

            <div class="mhead"><h3>Residents</h3><app-pager [total]="members().length" [size]="5" [(page)]="memberPage" label="Pages of residents" /></div>
            @if (membersError()) { <div class="notice bad" role="alert">{{ membersError() }} <button type="button" class="btn small" (click)="loadMembers()">Try again</button></div> }
            @else if (membersLoading() && !members().length) { <p class="muted small" role="status">Loading residents…</p> }
            @else if (!members().length) { <p class="muted small">No residents yet.{{ c.active ? ' Find them below.' : '' }}</p> }
            @if (c.active && !expired(c) && staleCount()) {
              <p class="muted small">{{ staleCount() === 1 ? 'A resident marked' : staleCount() + ' residents marked' }} Needs a new check {{ staleCount() === 1 ? 'gets' : 'get' }} no advisories sent to this audience. Once you have confirmed they still belong, press Check again; it keeps them until {{ day(c.provenance.expires_at) }}.</p>
            }
            <ul class="rows">
              @for (m of memberRows(); track m.user_id) {
                <li>
                  <div class="who"><span class="t">{{ m.display_name }}</span><span class="muted small">{{ detail(m.purok, m.resident_no) }}</span>
                    @if (!m.current) { <span class="pill tone-gold">Needs a new check</span> }</div>
                  <div class="acts">
                    @if (!m.current && c.active && !expired(c)) {
                      <button type="button" class="btn small" [disabled]="busy()" (click)="recheck(m)">Check again</button>
                    }
                    <button type="button" class="btn small danger" [disabled]="busy()" (click)="removing.set(m)">Remove</button>
                  </div>
                </li>
              }
            </ul>

            @if (c.active && !expired(c)) {
              <!-- FI-60 (24 Dec 2026): Add a resident fills the rest of the panel, its results showing in the room left. -->
              <section class="addbox" aria-labelledby="add-h">
              <h3 id="add-h">Add a resident</h3>
              <form class="find" (submit)="$event.preventDefault(); search()">
                <label class="field">Find a resident of Barangay {{ barangayName(c.barangay_id) }}<input type="search" maxlength="100" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Name or resident number" /></label>
                <button type="submit" class="btn small" [disabled]="searching() || q().trim().length < 2">{{ searching() ? 'Finding…' : 'Find' }}</button>
              </form>
              @if (searchError()) { <p class="muted small" role="alert">{{ searchError() }}</p> }
              @if (candidates(); as found) {
                @if (!found.length) { <p class="muted small" role="status">No resident of Barangay {{ barangayName(c.barangay_id) }} matches "{{ searched() }}".</p> }
                <ul class="rows">
                  @for (r of found.slice(0, 5); track r.user_id) {
                    <li>
                      <div class="who"><span class="t">{{ r.display_name }}</span><span class="muted small">{{ detail(r.purok, r.resident_no, r.account_status) }}</span>
                        @if (alsoIn(r, c); as other) { <span class="muted small">Also in: {{ other }}</span> }</div>
                      @if (r.membership?.active) { <span class="muted small nowrap">In this audience</span> }
                      @else { <button type="button" class="btn small" [disabled]="busy()" (click)="add(r)">Add</button> }
                    </li>
                  }
                </ul>
                @if (found.length > 5) { <p class="muted small">Showing 5 of {{ found.length }}{{ found.length === 20 ? ' or more' : '' }}. Type more of the name.</p> }
              } @else if (!searchError()) {
                <p class="muted small addhint">Type two or more letters of a name, or a resident number, then press Find. Matches show here, each with Add.</p>
              }
              </section>
            } @else {
              <section class="addbox shut" aria-labelledby="add-h">
                <h3 id="add-h">Add a resident</h3>
                <p class="muted small addhint">{{ c.active ? 'Residents can be added again once its check is renewed: Edit it and give a new Valid until.' : 'Residents can be added again once it is restored.' }}</p>
                <button type="button" class="btn small" [disabled]="busy()" (click)="c.active ? startEdit(c) : archiving.set(true)">{{ c.active ? 'Edit' : 'Restore' }}</button>
              </section>
            }
          } @else {
            <div class="pick">
              <app-icon name="users" [size]="28" />
              <h2 id="side-h">Residents</h2>
              <p class="muted">Choose an audience in the list to see and change its residents.</p>
            </div>
            <!-- FI-60 (24 Dec 2026): with none chosen, the audiences in three figures fill the panel. -->
            @if (!loading() && !error()) {
              <dl class="pfacts">
                <div><dt>Active audiences</dt><dd>{{ counts().active }}</dd></div>
                <div><dt>Residents in them</dt><dd>{{ activeResidents() }}</dd></div>
                <div [class.warn]="ranOut() > 0"><dt>Checks that ran out</dt><dd>{{ ranOut() }}</dd>@if (ranOut()) { <small>Edit each one marked Check ran out and give a new Valid until.</small> }</div>
              </dl>
            }
          }
        </aside>
      </div>
    }
    @if (removing(); as m) {
      <app-confirm-dialog [title]="'Remove ' + m.display_name + '?'" confirmLabel="Remove" [danger]="true" [busy]="busy()" (confirm)="remove(m)" (cancel)="removing.set(null)">
        <p>{{ m.display_name }} will no longer be in {{ selected()?.name }}. Any other audiences they are in stay as they are. Advisories already published to them stay in their app until they expire or are withdrawn; they are not texted for those again unless they are still in another audience the advisory targets. You can add them again later.</p>
      </app-confirm-dialog>
    }
    @if (archiving() && selected(); as c) {
      <app-confirm-dialog [title]="(c.active ? 'Archive ' : 'Restore ') + c.name + '?'" [confirmLabel]="c.active ? 'Archive' : 'Restore'" [busy]="busy()" (confirm)="toggleArchive(c)" (cancel)="archiving.set(false)">
        <p>{{ c.active ? 'New advisories cannot be sent to it while it is archived, and advisories approved for it but not yet published need approving again. Published advisories stay with the residents who got them. Its residents stay listed, and you can restore it.' : 'Advisories can be sent to it again. Advisories approved for it but not yet published need approving again.' }}</p>
      </app-confirm-dialog>
    }
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .split { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: var(--s-3); align-items: stretch; } @media (max-width: 1100px) { .split { grid-template-columns: minmax(0, 1fr); } }
    /* E2E (10 Dec 2026): the page scrolled sideways at 600 px. A one-column grid of "1fr" grows to its widest content (a
       long unbroken audience name or "Checked against" source, the table); each part now keeps to the page's width, long
       words break, and the table scrolls inside its own box if it still can't fit. */
    .split > * { min-width: 0; }
    .split > section.card { display: flex; flex-direction: column; }
    .side .pick { flex: none; padding: var(--s-3) 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-2); text-align: center; color: var(--muted); }
    .side .pick h2 { margin: 0; color: var(--ink); }
    .howto { flex: 1; display: flex; flex-direction: column; gap: var(--s-3); margin-top: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); border: 1px dashed var(--line); background: var(--paper); }
    .howto h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .howto ol { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; gap: var(--s-3); margin: 0; padding-left: var(--s-5); }
    .howto li span { display: block; font-size: var(--fs-sm); color: var(--muted); }
    .howto .btn { align-self: flex-start; }
    .pfacts { flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); grid-auto-rows: minmax(0, 1fr); gap: var(--s-2); margin: 0; }
    .pfacts > div { display: flex; flex-direction: column; justify-content: center; gap: var(--s-1); padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); background: var(--paper); }
    .pfacts dt { font-size: var(--fs-sm); color: var(--muted); }
    .pfacts dd { margin: 0; font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); }
    .pfacts small { font-size: var(--fs-xs); color: var(--muted); }
    .pfacts .warn dd { color: var(--gold-800); }
    .addbox { flex: 1; display: flex; flex-direction: column; gap: var(--s-2); margin-top: var(--s-2); padding: var(--s-3); border-radius: var(--r-xl); border: 1px dashed var(--line); background: var(--paper); }
    .side .addbox h3 { margin: 0; }
    .addbox .addhint { flex: 1; display: flex; align-items: center; justify-content: center; text-align: center; margin: 0; }
    .addbox .rows li { background: var(--white); }
    .addbox.shut .btn { align-self: flex-start; }
    .side, td { overflow-wrap: anywhere; }
    .tablewrap { max-width: 100%; overflow-x: auto; }
    .find { flex-wrap: wrap; }
    .toolbar { margin-bottom: var(--s-2); }
    .side { gap: var(--s-2); } .side h2 { font-size: var(--fs-lg); font-weight: 600; } .side h3 { font-size: var(--fs-md); font-weight: 600; margin-top: var(--s-2); }
    .mhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-top: var(--s-2); } .side .mhead h3 { margin: 0; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .t { font-weight: 500; color: var(--ink); } .small { font-size: var(--fs-xs); } .nowrap { white-space: nowrap; }
    tr.on td { background: var(--brand-50); }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .rows li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-2); border-radius: var(--r-md); background: var(--paper); }
    .who { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; flex: 1 1 12rem; font-size: var(--fs-sm); } .who .pill { align-self: flex-start; }
    .acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-1); flex: none; margin-left: auto; }
    .find { display: flex; align-items: flex-end; gap: var(--s-2); } .find .field { flex: 1 1 auto; }
  `,
})
export class AdvisoryAudiences {
  private readonly store = audienceSource();
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly route = inject(ActivatedRoute);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly live = this.access.mode === 'api';
  protected readonly ctx = signal<AlertContext | null>(null);
  protected readonly rows = signal<AlertCommunity[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly busy = signal(false);
  protected readonly show = signal<'active' | 'archived'>('active');
  protected readonly page = signal(0);
  protected readonly selectedId = signal('');
  protected readonly panel = signal<'view' | 'form'>('view');
  protected readonly editing = signal<AlertCommunity | null>(null);
  protected readonly name = signal('');
  protected readonly office = signal('');
  protected readonly barangay = signal('');
  protected readonly checked = signal('');
  protected readonly until = signal('');
  protected readonly members = signal<AlertMember[]>([]);
  protected readonly membersTotal = signal(0);
  protected readonly membersLoading = signal(false);
  protected readonly membersError = signal('');
  protected readonly memberPage = signal(0);
  protected readonly q = signal('');
  protected readonly searched = signal('');
  protected readonly searching = signal(false);
  protected readonly searchError = signal('');
  protected readonly candidates = signal<AlertCandidate[] | null>(null);
  protected readonly removing = signal<AlertMember | null>(null);
  protected readonly archiving = signal(false);
  /** Server time minus this browser's, from the context: a membership's check must not be later than the server's now. */
  private offset = 0;
  private epoch = 0;
  private controller: AbortController | null = null;

  protected readonly canManage = computed(() => canManageAudiences(this.access.current(), this.access.mode));
  protected readonly counts = computed(() => ({
    active: this.rows().filter((c) => c.active).length,
    archived: this.rows().filter((c) => !c.active).length,
  }));
  /** FI-60: residents across the active audiences, and active audiences whose check ran out. */
  protected readonly activeResidents = computed(() => this.rows().reduce((n, c) => n + (c.active ? (c.member_count ?? 0) : 0), 0));
  protected readonly ranOut = computed(() => this.rows().filter((c) => c.active && this.expired(c)).length);
  protected readonly shown = computed(() =>
    this.rows()
      .filter((c) => c.active === (this.show() === 'active'))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  protected readonly pageRows = computed(() => pageOf(this.shown(), this.page()).rows);
  protected readonly selected = computed(() => this.rows().find((c) => c.id === this.selectedId()) ?? null);
  protected readonly memberRows = computed(() => pageOf(this.members(), this.memberPage(), 5).rows);
  /** Members whose check no longer counts (it ran out, or their account changed since): they get no targeted advisory. */
  protected readonly staleCount = computed(() => this.members().filter((m) => !m.current).length);
  protected readonly today = computed(() => manilaDay(this.now()));
  protected readonly lastDay = computed(() => manilaDay(this.now() + 365 * DAY));
  protected readonly formProblem = computed(() => {
    if (!this.name().trim()) return 'Give the audience a name.';
    if (!this.editing() && !this.barangay()) return 'Choose its barangay.';
    if (!this.checked().trim()) return 'Say what you checked the list against.';
    if (!this.until() || this.until() < this.today() || this.until() > this.lastDay())
      return 'Choose a Valid until date from today to a year from now.';
    return '';
  });
  /** Where the back link goes: the advisory being composed when the composer sent us here, else the advisories board. */
  private readonly back = (() => {
    const b = this.route.snapshot.queryParamMap.get('back') ?? '';
    return /^compose(\/[\w-]+)?$/.test(b) ? b : '';
  })();
  protected readonly backLink = computed(() => (this.back ? BASE + '/' + this.back : BASE));
  protected readonly backLabel = computed(() => (this.back ? 'Back to the advisory' : 'Advisories & alerts'));

  private readonly router = inject(Router);
  private readonly stash = inject(ComposeStash);
  constructor() {
    revealRefusals(() => this.problem());
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
      // N27: the draft the composer kept is for the way back only; going anywhere else lets it go.
      const nav =
        (this.router as unknown as { currentNavigation?: () => Navigation | null }).currentNavigation?.() ??
        this.router.getCurrentNavigation?.();
      const to = nav ? this.router.serializeUrl(nav.finalUrl ?? nav.extractedUrl) : '';
      if (!backToComposer(to)) this.stash.drop();
    });
    effect(() => {
      this.access.current();
      untracked(() => {
        this.epoch++;
        this.controller?.abort();
        this.controller = new AbortController();
        this.rows.set([]);
        this.selectedId.set('');
        this.panel.set('view');
        this.sentNew = null;
        this.unsure.set(false);
        this.sameName.set(null);
        this.clearMembers();
        if (this.canManage()) void this.load();
      });
    });
  }

  protected now() {
    return Date.now() + this.offset;
  }
  protected day(iso: string) {
    return fmtDate(iso);
  }
  protected expired(c: AlertCommunity) {
    return Date.parse(c.provenance.expires_at) <= this.now();
  }
  protected barangayName(id: string) {
    return this.ctx()?.barangays.find((b) => b.id === id)?.name ?? id;
  }
  protected detail(...parts: (string | null)[]) {
    return parts.filter(Boolean).join(' · ');
  }
  /** The resident's other active audiences, by name ("another audience" outside your scope), or '' when none. */
  protected alsoIn(r: AlertCandidate, c: AlertCommunity) {
    return (r.memberships ?? [])
      .filter((m) => m.active && m.community_id !== c.id)
      .map((m) => m.community_name || 'another audience')
      .join(', ');
  }

  async load(): Promise<void> {
    const epoch = this.epoch,
      signal = this.controller?.signal;
    this.loading.set(true);
    this.error.set('');
    try {
      if (!this.ctx()) {
        const ctx = await this.store.context(signal);
        if (epoch !== this.epoch) return;
        this.ctx.set(ctx);
        this.offset = Date.parse(ctx.server_time) - Date.now();
        this.office.set(ctx.offices[0]?.id ?? '');
      }
      const all: AlertCommunity[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 20; i++) {
        const r = await this.store.communities(cursor, signal);
        all.push(...r.items);
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (epoch !== this.epoch) return;
      this.rows.set(all);
    } catch (e) {
      if (epoch === this.epoch) this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  protected select(id: string) {
    this.dropSent();
    this.problem.set('');
    this.notice.set('');
    this.panel.set('view');
    this.editing.set(null);
    if (id === this.selectedId()) return;
    this.selectedId.set(id);
    this.clearMembers();
    void this.loadMembers();
  }
  private clearMembers() {
    this.members.set([]);
    this.membersTotal.set(0);
    this.membersError.set('');
    this.memberPage.set(0);
    this.q.set('');
    this.searched.set('');
    this.candidates.set(null);
    this.searchError.set('');
  }

  async loadMembers(): Promise<void> {
    const id = this.selectedId(),
      epoch = this.epoch;
    if (!id) return;
    this.membersLoading.set(true);
    this.membersError.set('');
    try {
      const all: AlertMember[] = [];
      let cursor: string | undefined,
        total = 0;
      for (let i = 0; i < 20; i++) {
        const r = await this.store.members(id, cursor, this.controller?.signal);
        all.push(...r.items);
        total = r.total;
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (epoch !== this.epoch || id !== this.selectedId()) return;
      this.members.set(all.sort((a, b) => a.display_name.localeCompare(b.display_name)));
      this.membersTotal.set(total);
    } catch (e) {
      if (epoch === this.epoch && id === this.selectedId()) this.membersError.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.membersLoading.set(false);
    }
  }

  async search(): Promise<void> {
    const id = this.selectedId(),
      q = this.q().trim(),
      epoch = this.epoch;
    if (!id || q.length < 2) return;
    this.searching.set(true);
    this.searchError.set('');
    try {
      const r = await this.store.candidates(id, q, this.controller?.signal);
      if (epoch !== this.epoch || id !== this.selectedId()) return;
      this.candidates.set(r.items);
      this.searched.set(q);
    } catch (e) {
      if (epoch === this.epoch) this.searchError.set(describeError(e, AUDIENCE_LABELS));
    } finally {
      if (epoch === this.epoch) this.searching.set(false);
    }
  }

  /**
   * Desk check X4 (25 Dec 2026): a new audience still without an answer, kept as it was sent (its check time too). Sent
   * again it gives back the audience it made, so Create never makes a second one. The boxes wait until it is settled.
   */
  private sentNew: { client_uuid: string; data: AlertCommunityData } | null = null;
  protected readonly unsure = signal(false);
  /** An audience of this barangay with the name typed (the server takes two of the same name). */
  protected readonly sameName = signal<AlertCommunity | null>(null);
  protected openSame(c: AlertCommunity) {
    this.show.set(c.active ? 'active' : 'archived');
    this.page.set(Math.max(0, Math.floor(this.shown().findIndex((x) => x.id === c.id) / 10)));
    this.select(c.id);
  }
  /** The form is left while an audience may have been made: the list is read again, so it shows if it was. */
  private dropSent() {
    this.sameName.set(null);
    this.unsure.set(false);
    if (!this.sentNew) return;
    this.sentNew = null;
    void this.load();
  }
  /** An audience typed and not saved isn't lost unasked: to a link, Back, another audience, New audience or Cancel. */
  readonly typed = typedWork({
    read: () => ({ name: this.name().trim(), barangay: this.barangay(), checked: this.checked().trim(), until: this.until() }),
    saved: () => this.panel() !== 'form',
    ask: 'This audience isn’t saved. Discard what you typed?',
  });
  protected startNew() {
    if (!this.typed.leave()) return;
    this.dropSent();
    this.editing.set(null);
    this.name.set('');
    this.barangay.set(this.ctx()?.barangays.length === 1 ? this.ctx()!.barangays[0].id : '');
    this.checked.set('');
    this.until.set(manilaDay(this.now() + 90 * DAY));
    this.problem.set('');
    this.notice.set('');
    this.panel.set('form');
    this.typed.settled();
  }
  protected startEdit(c: AlertCommunity) {
    this.dropSent();
    this.editing.set(c);
    this.fill(this.boxes(c));
    this.problem.set('');
    this.notice.set('');
    this.panel.set('form');
    this.typed.settled();
  }
  /** What the form's boxes hold for a saved audience. */
  private boxes(c: AlertCommunity) {
    return {
      name: c.name,
      checked: c.provenance.source,
      until: this.expired(c) ? manilaDay(this.now() + 90 * DAY) : manilaDay(Date.parse(c.provenance.expires_at)),
    };
  }
  private fill(b: { name: string; checked: string; until: string }) {
    this.name.set(b.name);
    this.checked.set(b.checked);
    this.until.set(b.until);
  }
  protected closeForm() {
    if (!this.typed.leave()) return;
    this.dropSent();
    this.problem.set('');
    this.panel.set('view');
    this.editing.set(null);
  }

  /** The check behind a change: made now (by the server's clock), valid to the end of the chosen day. */
  private provenance(source: string, expiresAt: string) {
    return { source: source.trim(), checked_at: new Date(this.now()).toISOString(), expires_at: expiresAt };
  }

  async saveForm(): Promise<void> {
    if ((this.formProblem() && !this.unsure()) || this.busy()) return;
    const c = this.editing(),
      epoch = this.epoch,
      name = this.name().trim();
    if (!c && !this.sentNew) {
      const same = (x: AlertCommunity) => x.barangay_id === this.barangay() && x.name.trim().toLowerCase() === name.toLowerCase();
      this.sameName.set(this.rows().find((x) => same(x) && x.active) ?? this.rows().find(same) ?? null);
      if (this.sameName()) return;
    }
    this.busy.set(true);
    this.problem.set('');
    try {
      const prov = this.provenance(this.checked(), endOfDay(this.until()));
      let saved: AlertCommunity;
      if (c)
        saved = await this.store.editCommunity(c.id, {
          client_uuid: crypto.randomUUID(),
          expected_version: c.version,
          data: { office_id: c.office_id, barangay_id: c.barangay_id, name, provenance: prov, active: c.active },
        });
      else {
        this.sentNew ??= {
          client_uuid: crypto.randomUUID(),
          data: { office_id: this.office(), barangay_id: this.barangay(), name, provenance: prov, active: true },
        };
        saved = await this.store.createCommunity(this.sentNew);
      }
      if (epoch !== this.epoch) return;
      this.sentNew = null;
      this.unsure.set(false);
      this.panel.set('view');
      this.editing.set(null);
      this.notice.set(c ? 'Saved.' : `${saved.name} was created. Add its residents below.`);
      this.toasts.success(c ? saved.name + ' saved.' : saved.name + ' created.');
      await this.load();
      this.show.set(saved.active ? 'active' : 'archived');
      this.page.set(Math.floor(this.shown().findIndex((x) => x.id === saved.id) / 10));
      if (this.selectedId() !== saved.id) this.select(saved.id);
      this.notice.set(c ? 'Saved.' : `${saved.name} was created. Add its residents below.`);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (this.sentNew && noAnswer(e)) {
        this.unsure.set(true);
        return;
      }
      this.sentNew = null;
      this.unsure.set(false);
      this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  async toggleArchive(c: AlertCommunity): Promise<void> {
    if (this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.problem.set('');
    try {
      const saved = await this.store.editCommunity(c.id, {
        client_uuid: crypto.randomUUID(),
        expected_version: c.version,
        data: {
          office_id: c.office_id,
          barangay_id: c.barangay_id,
          name: c.name,
          provenance: this.provenance(c.provenance.source, c.provenance.expires_at),
          active: !c.active,
        },
      });
      if (epoch !== this.epoch) return;
      this.archiving.set(false);
      await this.load();
      this.show.set(saved.active ? 'active' : 'archived');
      this.notice.set(saved.active ? `${saved.name} was restored.` : `${saved.name} was archived. It is under Archived.`);
      this.toasts.success(saved.active ? `${saved.name} was restored.` : `${saved.name} was archived.`);
    } catch (e) {
      if (epoch === this.epoch) {
        this.archiving.set(false);
        this.fail(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  async add(r: AlertCandidate): Promise<void> {
    const c = this.selected();
    if (!c || this.busy()) return;
    await this.member(
      c,
      r.user_id,
      r.membership?.version ?? 0,
      true,
      `${r.display_name} was added to ${c.name}. They get the advisories published from now on.`,
    );
  }
  /** Checks a member again: the same membership, saved with a check made now and the audience's Valid until. */
  async recheck(m: AlertMember): Promise<void> {
    const c = this.selected();
    if (!c || this.busy()) return;
    await this.member(
      c,
      m.user_id,
      m.version,
      true,
      `${m.display_name} was checked again. They get ${c.name}'s advisories until ${this.day(c.provenance.expires_at)}.`,
    );
  }
  async remove(m: AlertMember): Promise<void> {
    const c = this.selected();
    if (!c || this.busy()) return;
    await this.member(c, m.user_id, m.version, false, `${m.display_name} was removed from ${c.name}.`);
    this.removing.set(null);
  }
  private async member(c: AlertCommunity, userId: string, version: number, active: boolean, done: string) {
    const epoch = this.epoch;
    this.busy.set(true);
    this.problem.set('');
    this.notice.set('');
    try {
      await this.store.setMember(c.id, userId, {
        client_uuid: crypto.randomUUID(),
        expected_version: version,
        provenance: this.provenance(c.provenance.source, c.provenance.expires_at),
        active,
      });
      if (epoch !== this.epoch) return;
      this.notice.set(done);
      this.toasts.success(done);
      await Promise.all([this.load(), this.loadMembers(), this.candidates() ? this.search() : Promise.resolve()]);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private fail(e: unknown) {
    this.problem.set(describeError(e, AUDIENCE_LABELS));
    // Someone else changed it: show what is there now.
    if (e instanceof ApiError && e.status === 409) {
      const open = this.editing();
      void this.load().then(() => {
        // Edge matrix I27 (24 Dec 2026): the open edit form now works from the version just read, so saving again
        // is the person's choice after seeing the message, not a refusal on every try until the form is reopened.
        const latest = open ? this.rows().find((x) => x.id === open.id) : undefined;
        if (!open || !latest || latest.version === open.version || this.editing()?.id !== open.id) return;
        // 25 Dec 2026: the boxes left alone take what the other person saved: the next Save put their old text back.
        const typed = { name: this.name(), checked: this.checked(), until: this.until() };
        this.fill(keepTyped(this.boxes(open), typed, this.boxes(latest)));
        this.editing.set(latest);
        this.problem.set(
          'Someone else saved this audience first, so yours isn’t saved yet. What you changed is kept, and the other boxes show what they saved. Check them, then press Save changes again.',
        );
      });
      void this.loadMembers();
    }
  }
}
