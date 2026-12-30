import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { Clock } from '../../core/clock';
import { isVersionConflict } from '../../core/content-api';
import { dateTime, fmtDate, instant, shownFrom } from '../../core/dates';
import { noAnswer } from '../../core/lost-answer';
import { num } from '../../core/money';
import { tabByKey } from '../../core/nav';
import {
  MAX_DAYS,
  PERIOD_UNITS,
  PeriodUnit,
  RetentionDue,
  RetentionList,
  RetentionRule,
  deletedText,
  neverDeleted,
  onlyOnRequest,
  periodDays,
  periodOf,
  periodText,
  retentionKind,
  ruleNote,
  ruleText,
  sameRule,
} from '../../core/retention';
import { Toasts } from '../../core/toast';
import { TypedKeep, typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { DialogKeys } from '../dialog';
import { PageFrame } from '../page-frame';
import { AsOf, FIELD_STYLES, ListState } from './live-bits';

const PATH = '/staff/settings/retention';
const HOUR = 3_600_000;
const MIN_BASIS = 5;
type Choice = '' | 'keep' | 'delete';
/** What is sent to the server, and compared with what it says afterwards. */
type Wanted = Pick<RetentionRule, 'action' | 'keep_days' | 'basis'>;

/**
 * System settings › Data retention (API mode): the seven kinds of records, how long each is kept, and one panel to change it.
 * It has a page of its own since 26 Dec 2026; on the shared board a typed period could be thrown away while the page said
 * "Changes saved.", and Delete was saved without a number, a warning or a way back.
 *
 * A Delete rule is asked about first, with how many records it would take (`GET …/{record}/due`), starts seven days later
 * and can be stopped until then. On a server that doesn't send `safe_delete` it can't be chosen at all.
 */
@Component({
  selector: 'app-live-retention',
  imports: [AsOf, DialogKeys, Icon, ListState, PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="data-retention" title="Data retention" desc="How long each kind of record is kept, and when it is deleted." [live]="true" />
    @if (note(); as n) { <div class="did-note" [class.info]="!n.done" role="status">{{ n.text }}</div> }
    @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
    @if (rules().length && error()) { <p class="note bad" role="alert">{{ error() + from() }}</p> }
    <section class="card rules" aria-labelledby="dr-h">
      <h2 id="dr-h" class="sr-only">How long each kind of record is kept</h2>
      @if (rules().length) {
        <div class="head">
          <p>{{ headText() }}</p>
          <app-as-of [at]="readAt()" [busy]="reading()" label="Refresh the rules" (again)="again()" />
        </div>
      }
      <app-list-state [loading]="reading()" [error]="rules().length ? '' : error()" [count]="rules().length" what="the rules" empty="No rules." (retry)="again()" />
      @if (rules().length) {
        <div class="scroll-x fit">
          <table class="as-cards">
            <caption class="sr-only">Each kind of record, how many there are, and how long they are kept</caption>
            <thead><tr><th>Records</th>@if (counted()) { <th>How many</th><th>Oldest from</th> }<th>Rule</th>@if (canEdit()) { <th><span class="sr-only">Change</span></th> }</tr></thead>
            <tbody>
              @for (r of rows(); track r.record) {
                <tr [id]="'rule-' + r.record" [class.at]="linked() === r.record" [class.press]="canEdit()" (click)="openRow(r, $any($event.currentTarget))">
                  <td class="what"><div><b>{{ r.kind.name }}</b><span>{{ r.kind.what }}</span></div></td>
                  @if (counted()) {
                    <td class="count" data-label="How many">{{ r.many }}</td>
                    <td class="count" data-label="Oldest from">{{ r.oldest }}</td>
                  }
                  <td class="rule" data-label="Rule"><div>
                    @if (r.status === 'Set') { <b>{{ r.text }}</b> } @else { {{ r.text }} }
                    @if (r.note) { <span>{{ r.note }}</span> }
                    @if (r.status === 'Set') { <span>{{ r.basis || 'No legal basis given' }}{{ r.by ? ' · ' + r.by : '' }}</span> }
                  </div></td>
                  @if (canEdit()) {
                    <td class="go">
                      @if (r.starts_at) { <button type="button" class="btn small danger" [disabled]="!!stopping()" (click)="stop(r); $event.stopPropagation()" [attr.aria-label]="'Stop the new rule for ' + r.kind.many">{{ stopping() === r.record ? 'Stopping…' : 'Stop it' }}</button> }
                      <button type="button" class="btn small" [disabled]="!!stopping()" aria-haspopup="dialog" (click)="open(r); $event.stopPropagation()" [attr.aria-label]="r.status === 'Set' ? 'Change how long to keep ' + r.kind.many : 'Set a rule for ' + r.kind.many">{{ r.status === 'Set' ? 'Change' : 'Set a rule' }}<app-icon name="chevron" [size]="14" /></button>
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
    @if (rules().length) {
      <div class="pair">
        <section class="card stack" aria-labelledby="dr-run">
          <h2 id="dr-run">The daily clean-up</h2>
          <p [class.late]="late()">{{ runText() }}</p>
          <p class="muted">Always deleted after a fixed time, whatever the list says:</p>
          <dl>
            <div><dt>Staff notices</dt><dd>90 days</dd></div>
            <div><dt>Files made for an export</dt><dd>7 days</dd></div>
            <div><dt>The copy of their data a resident asked for</dt><dd>30 days</dd></div>
          </dl>
        </section>
        <section class="card stack" aria-labelledby="dr-kept">
          <h2 id="dr-kept">Not on this list, always kept</h2>
          <p>Relief requests, evacuation records, advisories sent, payouts of assistance, and the emergency reports in Command &amp; response. Also families and households with the help they need, and problem reports.</p>
          <h3>When a resident asks to have the account deleted</h3>
          <p>The rules above also decide what may be deleted then. What has to stay is named on the request. The family, the household and the problem reports stay too.</p>
          @if (seesPrivacy()) { <a class="btn small" routerLink="/support/privacy-requests">Privacy requests</a> }
        </section>
      </div>
    }

    @if (editing(); as r) {
      <div class="scrim" (click)="close()"></div>
      <aside class="panel" role="dialog" aria-modal="true" aria-labelledby="dr-t" appDialog (dismiss)="close()">
        <div class="top">
          <h2 id="dr-t">{{ step() === 'form' ? 'How long to keep ' + kind().many : askTitle() }}</h2>
          <button type="button" class="x" aria-label="Close" [disabled]="saving()" (click)="close()"><app-icon name="x" [size]="16" /></button>
        </div>
        @if (formNote()) { <p class="note warn" role="alert">{{ formNote() }}</p> }
        @if (formProblem()) { <p class="note bad" role="alert">{{ formProblem() }}</p> }
        @if (step() === 'form') {
          <p class="lead">{{ kind().what }}</p>
          <fieldset class="picks" [disabled]="saving()">
            <legend>What happens to them<span class="req-mark" aria-hidden="true">*</span></legend>
            <label [class.on]="choice() === 'keep'"><input type="radio" name="dr-choice" value="keep" [attr.data-dialog-start]="choice() === 'delete' ? null : ''" [checked]="choice() === 'keep'" (change)="choice.set('keep')" [attr.aria-invalid]="bad('choice')" /><span><b>Keep for good</b><span>Nothing is deleted.</span></span></label>
            @if (never()) { <p class="why">Audit entries are never deleted. They show who did what.</p> }
            @else {
              <label [class.on]="choice() === 'delete'" [class.off]="!safe()"><input type="radio" name="dr-choice" value="delete" [attr.data-dialog-start]="choice() === 'delete' ? '' : null" [checked]="choice() === 'delete'" [disabled]="!safe()" (change)="choice.set('delete')" [attr.aria-describedby]="safe() ? null : 'dr-off'" /><span><b>Delete after a time</b>@if (safe()) { <span>{{ profiles() ? 'Only when the resident asks for it.' : 'By the daily clean-up, for good.' }}</span> } @else { <span id="dr-off">{{ offText() }}</span> }</span></label>
            }
            @if (errors().choice) { <p class="ferr">{{ errors().choice }}</p> }
          </fieldset>
          @if (choice() === 'delete' && safe()) {
            <fieldset class="period" [disabled]="saving()" aria-describedby="dr-counted">
              <legend>Delete them<span class="req-mark" aria-hidden="true">*</span></legend>
              <div class="line">
                <input type="text" inputmode="numeric" maxlength="6" autocomplete="off" aria-label="How many" aria-required="true" [value]="amount()" (input)="amount.set($any($event.target).value)" [attr.aria-invalid]="bad('period')" />
                <select aria-label="Years, months or days" (change)="unit.set($any($event.target).value)">@for (u of units; track u) { <option [value]="u" [selected]="u === unit()">{{ u }}</option> }</select>
                <span>{{ kind().after }}</span>
              </div>
              @if (errors().period) { <p class="ferr">{{ errors().period }}</p> }
              <p class="muted" id="dr-counted">@if (least()) { At least {{ least() }}. }{{ kind().counted }}</p>
            </fieldset>
          }
          <label class="field">Legal basis<span class="req-mark" aria-hidden="true">*</span>
            <textarea rows="2" maxlength="300" aria-required="true" [disabled]="saving()" [value]="basis()" (input)="basis.set($any($event.target).value)" [attr.aria-invalid]="bad('basis')" aria-describedby="dr-basis"></textarea>
            <span class="muted" id="dr-basis">The law, the council resolution or the records schedule that says so.</span>
            @if (errors().basis) { <span class="ferr">{{ errors().basis }}</span> }
          </label>
          <div class="end">
            <button type="button" class="btn" [disabled]="saving()" (click)="close()">Cancel</button>
            <button type="button" class="btn primary" [disabled]="saving()" (click)="next()">{{ saving() ? 'Saving…' : asks() ? 'Next' : 'Save' }}</button>
          </div>
        } @else {
          <div class="ask">
            @if (counting()) { <p role="status">Counting the records that are old enough…</p> }
            @else if (countProblem()) { <p class="note bad" role="alert">{{ countProblem() }}</p> }
            @else if (due()) {
              @for (line of askLines(); track line) { <p>{{ line }}</p> }
              <p><b>What is deleted can’t be brought back.</b></p>
            }
          </div>
          <div class="end">
            <button type="button" class="btn" [disabled]="saving()" (click)="back()" data-dialog-start>Back</button>
            @if (countProblem()) { <button type="button" class="btn primary" (click)="count()">Try again</button> }
            @else { <button type="button" class="btn danger solid" [disabled]="saving() || !due()" (click)="save()">{{ saving() ? 'Saving…' : saveLabel() }}</button> }
          </div>
        }
      </aside>
    }
  `,
  styles: [
    FIELD_STYLES,
    `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .card h2, .panel h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .card h3 { margin: var(--s-1) 0 0; font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .card p, .panel p { margin: 0; }
    .rules { display: flex; flex-direction: column; gap: var(--s-2); }
    .head { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); font-size: var(--fs-sm); color: var(--slate); }
    /* The head of the list, as in the other lists. */
    th { background: var(--paper); border-bottom: 1px solid var(--line); font-size: var(--fs-2xs); font-weight: 500; letter-spacing: .04em; text-transform: uppercase; line-height: 1.3; }
    td { vertical-align: middle; color: var(--slate); }
    td > div { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-0); min-width: 0; }
    td b { font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    td > div > span { font-size: var(--fs-xs); font-weight: 400; color: var(--muted); }
    .what { width: 38%; }
    .count { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .go { width: 1%; white-space: nowrap; text-align: right; }
    .go .btn { gap: var(--s-1); }
    .go .btn + .btn { margin-left: var(--s-2); }
    tr.press { cursor: pointer; }
    @media (hover: hover) and (pointer: fine) { tr.press:hover { background: var(--paper); } }
    tr.at { background: var(--brand-50); }
    .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
    .pair .card { gap: var(--s-2); font-size: var(--fs-sm); color: var(--slate); }
    .pair .btn { margin-top: auto; }
    .late { color: var(--gold-800); font-weight: 500; }
    /* The rows share the height of the card, which is as tall as the one beside it (30 Dec 2026). */
    dl { flex: 1 1 auto; margin: 0; display: flex; flex-direction: column; }
    dl > div { flex: 1 1 auto; display: flex; justify-content: space-between; align-items: center; gap: var(--s-3); padding: var(--s-1) 0; border-top: 1px solid var(--line); }
    dd { margin: 0; color: var(--ink); white-space: nowrap; }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .panel { position: fixed; z-index: 41; top: 0; right: 0; bottom: 0; box-sizing: border-box; width: min(27.5rem, 100%); overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-5) var(--s-5) 0; background: var(--white); box-shadow: var(--shadow-lift); color: var(--slate); font-size: var(--fs-sm); }
    .panel > * { flex-shrink: 0; }
    .top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-3); }
    .top h2 { color: var(--ink); }
    .x { flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--ink); cursor: pointer; }
    fieldset { min-width: 0; margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    legend { padding: 0 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .picks label { display: flex; align-items: flex-start; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); cursor: pointer; }
    .picks label.on { border-color: var(--brand); background: var(--brand-50); }
    .picks label.off { cursor: default; background: var(--slate-50); }
    .picks input { flex: none; margin: var(--s-0) 0 0; accent-color: var(--brand); }
    .picks label > span { display: flex; flex-direction: column; }
    .picks b { font-weight: 500; color: var(--ink); }
    .picks label.off b { color: var(--slate); }
    .line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); color: var(--ink); }
    .line input { width: 5rem; } .line select { width: auto; }
    .line input, .line select { box-sizing: border-box; min-height: var(--ctl); padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; }
    .ask { display: flex; flex-direction: column; gap: var(--s-2); }
    .ask b { font-weight: 500; color: var(--ink); }
    /* The buttons stay in view at the bottom of the panel, however long the form is. */
    .end { position: sticky; bottom: 0; margin-top: auto; padding: var(--s-3) 0 var(--s-5); border-top: 1px solid var(--line); background: var(--white); display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); }
    @media (max-width: 760px) { .pair { grid-template-columns: minmax(0, 1fr); } }
    /* As a card on a phone: what it is, then how many and from when on one line, then the rule with its button beside it. */
    @container fit (max-width: 520px) {
      .as-cards tbody tr { flex-flow: row wrap; align-items: center; gap: var(--s-1) var(--s-4); }
      .as-cards td.what { flex: 1 0 100%; }
      .as-cards td.count { flex: none; gap: var(--s-1); }
      .as-cards td.rule { flex: 1 1 10rem; justify-content: flex-start; } .as-cards td.rule::before, .as-cards td.go::before { content: none; }
      .as-cards td.go { flex: none; margin-left: auto; }
    }
  `,
  ],
})
export class LiveRetention {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly clock = inject(Clock);
  private readonly toasts = inject(Toasts);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly wanted = inject(ActivatedRoute).snapshot.queryParamMap.get('id') ?? '';
  protected readonly tab = tabByKey('settings')!;
  protected readonly units = PERIOD_UNITS;

  // ---------------------------------------------------------------- the list
  protected readonly list = signal<RetentionList | null>(null);
  protected readonly readAt = signal('');
  protected readonly reading = signal(false);
  protected readonly error = signal('');
  protected readonly from = computed(() => shownFrom(this.readAt()));
  protected readonly problem = signal('');
  protected readonly note = signal<{ text: string; done: boolean } | null>(null);
  protected readonly stopping = signal('');
  protected readonly rules = computed(() => this.list()?.items ?? []);
  protected readonly safe = computed(() => this.list()?.safe_delete === true);
  protected readonly rows = computed(() =>
    this.rules().map((r) => {
      const kind = retentionKind(r);
      const by = [r.set_by, r.set_at ? fmtDate(r.set_at) : ''].filter(Boolean).join(', ');
      const total = typeof r.total === 'number' ? r.total : null;
      return {
        ...r,
        kind,
        by,
        text: ruleText(r, r.record, kind, this.safe()),
        note: ruleNote(r, kind, this.safe()),
        many: total === null ? 'Not counted' : total ? num(total) : 'None yet',
        oldest: r.oldest_at ? fmtDate(r.oldest_at) : total ? 'Not known' : '–',
      };
    }),
  );
  /** How many there are and from when, on a server that counts them; without it the two columns are left out. */
  protected readonly counted = computed(() => this.rules().some((r) => typeof r.total === 'number'));
  protected readonly linked = computed(() => (this.rules().some((r) => r.record === this.wanted) ? this.wanted : ''));
  protected readonly canEdit = computed(() => can(this.access.current(), 'settings', 'Data retention', 'Edit'));
  protected readonly seesPrivacy = computed(() => canOpenSub(this.access.current(), 'support', 'privacy-requests'));
  protected readonly headText = computed(() => {
    const set = this.rules().filter((r) => r.status === 'Set').length;
    const said = !set
      ? 'None of these is deleted: each one is kept until a rule is set here.'
      : set < this.rules().length
        ? num(set) + ' of ' + num(this.rules().length) + (set === 1 ? ' has' : ' have') + ' a rule. The others are kept until one is set.'
        : 'Each of these has a rule.';
    return said + (this.canEdit() ? '' : ' You can look only. Ask the Super Admin if you need to change this.');
  });

  // ---------------------------------------------------------------- the daily clean-up
  /** It should run once a day; two days without one is worth saying (S10). */
  protected readonly late = computed(() => {
    const at = instant(this.list()?.last_sweep?.at);
    return at !== null && this.clock.now() - at > 48 * HOUR;
  });
  protected readonly runText = computed(() => {
    const last = this.list()?.last_sweep;
    // An older server starts its 24 hours again with every restart, so there "once a day" isn't promised.
    const daily = this.safe() ? 'It runs once a day. ' : '';
    if (!last) return daily + 'No clean-up has run yet.';
    const gone = deletedText(last);
    const open = last.finished === false;
    const said =
      'Last time: ' +
      dateTime(last.at) +
      '. ' +
      (gone ? 'Deleted: ' + gone + '.' : open ? 'Nothing was deleted so far.' : 'Nothing on this list was old enough to delete.') +
      (open ? ' It hasn’t finished: it is still running, or it stopped and the next one goes on from there.' : '');
    return this.late() ? said + ' It should run once a day: tell the system administrator.' : daily + said;
  });

  // ---------------------------------------------------------------- the form
  protected readonly editing = signal<RetentionRule | null>(null);
  protected readonly step = signal<'form' | 'ask'>('form');
  protected readonly choice = signal<Choice>('');
  protected readonly amount = signal('');
  protected readonly unit = signal<PeriodUnit>('years');
  protected readonly basis = signal('');
  protected readonly tried = signal(false);
  protected readonly saving = signal(false);
  protected readonly formNote = signal('');
  protected readonly formProblem = signal('');
  protected readonly due = signal<RetentionDue | null>(null);
  protected readonly counting = signal(false);
  protected readonly countProblem = signal('');
  protected readonly kind = computed(() => retentionKind(this.editing() ?? { record: '', label: '' }));
  protected readonly never = computed(() => neverDeleted(this.editing()?.record ?? ''));
  protected readonly profiles = computed(() => onlyOnRequest(this.editing()?.record ?? ''));
  /** The saved rule deletes: on a server that doesn't delete safely yet it does so today, and can only be stopped. */
  private readonly deletesNow = computed(() => {
    const r = this.editing();
    return r?.status === 'Set' && r.action === 'delete';
  });
  /** Why Delete can't be chosen there. */
  protected readonly offText = computed(() =>
    this.deletesNow()
      ? 'This rule counts already. To stop it, choose Keep for good.'
      : 'Deleting by itself comes with the next update of the server.',
  );
  /** The days that would be saved. The saved rule's own number while its period wasn't touched ("10 years" typed as 3,650 days). */
  private readonly days = computed(() => {
    const typed = this.amount().trim();
    if (!/^\d+$/.test(typed)) return null;
    const saved = this.editing()?.keep_days ?? null;
    const was = saved === null ? null : periodOf(saved);
    return was && was.n === Number(typed) && was.unit === this.unit() ? saved! : periodDays(Number(typed), this.unit());
  });
  protected readonly least = computed(() => {
    const min = this.editing()?.min_days;
    return min ? periodText(min) : '';
  });
  private readonly found = computed(() => {
    const out = { choice: '', period: '', basis: '' };
    if (!this.choice()) out.choice = 'Choose what happens to them.';
    else if (this.choice() === 'delete' && !this.safe())
      out.choice = this.deletesNow()
        ? 'This rule can’t be changed before the next update of the server. Choose Keep for good to stop it. Cancel leaves it as it is.'
        : 'Deleting by itself comes with the next update of the server. Choose Keep for good.';
    else if (this.choice() === 'delete') {
      const days = this.days();
      const min = this.editing()?.min_days ?? 1;
      if (!days) out.period = 'Write a whole number, for example 3.';
      else if (days < min) out.period = 'Keep ' + this.kind().many + ' for at least ' + periodText(min) + '.';
      else if (days > MAX_DAYS) out.period = 'The longest period is 99 years. Choose Keep for good if they should never be deleted.';
    }
    if (this.basis().trim().length < MIN_BASIS) out.basis = 'Write the legal basis or the LGU’s decision, in at least 5 characters.';
    return out;
  });
  /** What to fix, said once the button was pressed. */
  protected readonly errors = computed(() => (this.tried() ? this.found() : { choice: '', period: '', basis: '' }));
  protected bad(key: 'choice' | 'period' | 'basis') {
    return this.errors()[key] ? 'true' : null;
  }
  /** What is sent: the period only with Delete. */
  private readonly wantedRule = computed<Wanted>(() => ({
    action: this.choice() === 'delete' ? 'delete' : 'keep',
    keep_days: this.choice() === 'delete' ? this.days() : null,
    basis: this.basis().trim(),
  }));
  /** A question comes first when more would be deleted than under the rule as it is saved now. */
  protected readonly asks = computed(() => {
    const r = this.editing();
    const days = this.days();
    if (!r || this.choice() !== 'delete' || !days) return false;
    return !(r.status === 'Set' && r.action === 'delete' && r.keep_days !== null && days >= r.keep_days);
  });
  /** Leaving the page or closing the panel asks first when something was typed. */
  readonly typed = typedWork({
    read: () => ({ choice: this.choice(), amount: this.amount(), unit: this.unit(), basis: this.basis() }),
    ask: 'You changed how long records are kept and haven’t saved it. Go on without saving?',
    saved: () => !this.editing(),
    key: () => 'retention:' + (this.editing()?.record ?? ''),
    write: (all) => {
      this.choice.set(all.choice);
      this.amount.set(all.amount);
      this.unit.set(all.unit);
      this.basis.set(all.basis);
    },
  });
  private readonly kept = inject(TypedKeep);

  constructor() {
    // Another person (See as), not every quiet refresh of the same one's access: that would close an open form.
    const who = computed(() => this.access.current().id);
    effect(() => {
      who();
      untracked(() => {
        // Signed out, or another account: what was typed is held for whoever typed it.
        this.typed.keep();
        this.list.set(null);
        this.editing.set(null);
        void this.load().then(() => {
          this.showLinked();
          this.takeUp();
        });
      });
    });
  }

  // ---------------------------------------------------------------- reading
  private seq = 0;
  /** Reads the rules. A read that fails takes nothing away: the rows stay, with since when; only a refusal clears them. */
  async load(): Promise<boolean> {
    const mine = ++this.seq;
    this.reading.set(true);
    try {
      const list = await this.api.get<RetentionList>(PATH);
      if (mine !== this.seq) return false;
      this.list.set(list);
      this.readAt.set(new Date().toISOString());
      this.error.set('');
      return true;
    } catch (e) {
      if (mine !== this.seq) return false;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) this.list.set(null);
      this.error.set(describeError(e));
      return false;
    } finally {
      if (mine === this.seq) this.reading.set(false);
    }
  }
  /** Refresh and Try again: when the first read had failed, the rule in the link and what was typed before come back now. */
  protected async again() {
    const first = !this.list();
    if (!(await this.load()) || !first) return;
    this.showLinked();
    this.takeUp();
  }
  /** A link that names a rule opens on it; one that names a rule the list doesn't have says so. */
  private showLinked() {
    if (!this.wanted || !this.list()) return;
    if (!this.linked()) this.note.set({ text: 'The rule in this link isn’t on the list. These are all of them.', done: false });
    else setTimeout(() => this.host.querySelector('tr.at')?.scrollIntoView?.({ block: 'center' }));
  }
  /** What this person typed before the sign-in ended stands in its rule again (practice run, 26 Dec 2026). */
  private takeUp() {
    const record = this.canEdit() ? this.kept.record(this.access.current().id, 'retention') : '',
      r = record ? this.ruleNow(record) : null;
    if (!r) return;
    this.open(r);
    if (this.typed.bringBack()) this.formNote.set('What you typed before is back. It isn’t saved yet.');
  }
  private put(rule: RetentionRule) {
    this.list.update((l) => (l ? { ...l, items: l.items.map((r) => (r.record === rule.record ? { ...r, ...rule } : r)) } : l));
  }
  private ruleNow(record: string) {
    return this.rules().find((r) => r.record === record) ?? null;
  }

  // ---------------------------------------------------------------- the panel
  /** The whole row opens its rule; the keys come back to the button in it. */
  protected openRow(r: RetentionRule, row: HTMLElement) {
    if (!this.canEdit() || this.stopping()) return;
    row.querySelector<HTMLElement>('.go .btn:last-child')?.focus({ preventScroll: true });
    this.open(r);
  }
  protected open(r: RetentionRule) {
    this.clear();
    const period = r.keep_days === null ? null : periodOf(r.keep_days);
    // Nothing is chosen for them: a rule nobody made yet, and the old "Archive", which never did anything.
    this.choice.set(neverDeleted(r.record) ? 'keep' : r.status === 'Set' && r.action !== 'archive' ? r.action : '');
    this.amount.set(r.action === 'delete' && period ? String(period.n) : '');
    this.unit.set(r.action === 'delete' && period ? period.unit : 'years');
    this.basis.set(r.basis ?? '');
    this.editing.set(r);
    this.typed.settled();
  }
  private clear() {
    this.note.set(null);
    this.problem.set('');
    this.formNote.set('');
    this.formProblem.set('');
    this.tried.set(false);
    this.step.set('form');
    this.due.set(null);
    this.countProblem.set('');
  }
  protected close() {
    if (this.saving() || !this.typed.leave()) return;
    this.shut();
  }
  private shut() {
    this.countSeq++;
    this.editing.set(null);
    this.typed.settled();
  }
  protected back() {
    this.countSeq++;
    this.counting.set(false);
    this.toForm();
  }
  private toForm() {
    this.step.set('form');
    this.focusIn('[data-dialog-start]');
  }
  /** The panel changes under the person's hands: the focus goes where the next step starts, never out of the panel. */
  private focusIn(what: string) {
    setTimeout(() => this.host.querySelector<HTMLElement>('.panel ' + what)?.focus());
  }

  protected async next() {
    this.tried.set(true);
    this.formProblem.set('');
    const f = this.found();
    if (f.choice || f.period || f.basis) {
      this.focusIn('[aria-invalid="true"]');
      return;
    }
    const r = this.editing()!;
    if (r.status === 'Set' && sameRule(r, this.wantedRule())) {
      this.shut();
      this.note.set({ text: 'Nothing was changed.', done: false });
      return;
    }
    if (!this.asks()) return void this.save();
    this.step.set('ask');
    this.focusIn('[data-dialog-start]');
    await this.count();
  }

  // ---------------------------------------------------------------- the question
  private countSeq = 0;
  /** How many records the first clean-up would take. Without this number nothing is saved. */
  protected async count() {
    const mine = ++this.countSeq;
    this.due.set(null);
    this.countProblem.set('');
    this.counting.set(true);
    try {
      const d = await this.api.get<RetentionDue>(PATH + '/' + this.editing()!.record + '/due', { query: { keep_days: this.days() } });
      if (mine === this.countSeq) this.due.set(d);
    } catch (e) {
      if (mine === this.countSeq) this.countProblem.set('We couldn’t count how many records this would delete. ' + describeError(e));
    } finally {
      if (mine === this.countSeq) this.counting.set(false);
    }
  }
  protected readonly askTitle = computed(() => {
    const period = periodText(this.days() ?? 0);
    return this.profiles()
      ? 'Delete a resident’s profile when they ask for it?'
      : 'Delete ' + this.kind().many + ' ' + period + ' ' + this.kind().after + '?';
  });
  protected readonly askLines = computed(() => {
    const d = this.due();
    if (!d) return [];
    const kind = this.kind();
    const starts = d.starts_at ? fmtDate(d.starts_at) : '';
    const wait = starts ? 'This starts on ' + starts + '. Until then nothing changes, and you can stop it on this page.' : '';
    if (this.profiles())
      return [
        'Only from ' + periodText(d.keep_days) + ' ' + kind.after + ', and only once nothing else about them is kept.',
        ...(wait ? [wait] : []),
      ];
    const when = starts ? 'the first clean-up after ' + starts : 'the next clean-up';
    const lines = [
      d.count
        ? num(d.count) +
          ' ' +
          (d.count === 1 ? kind.one + ' is' : kind.many + ' are') +
          ' that old' +
          (starts ? ' by then' : '') +
          // The day its time began (finished, decided, closed), not the "Oldest from" of the list, which is when it was filed.
          (d.oldest_at ? ', the oldest counted from ' + fmtDate(d.oldest_at) : '') +
          '. ' +
          when[0].toUpperCase() +
          when.slice(1) +
          ' deletes ' +
          (d.count === 1 ? 'it' : 'them') +
          ', and later each one when its time is over.'
        : 'None is that old yet. From ' + when + ' on, each one is deleted when its time is over.',
    ];
    const paid = d.kept_for_payment ?? 0,
      held = d.kept_back - paid;
    if (held > 0)
      lines.push(
        num(held) +
          ' more ' +
          (held === 1 ? 'is' : 'are') +
          ' that old but ' +
          (held === 1 ? 'stays' : 'stay') +
          ' for now: an appeal is still possible, or money is still owed back or not matched yet.',
      );
    if (paid === 1) lines.push('1 more is that old but stays as long as its payment is kept.');
    else if (paid) lines.push(num(paid) + ' more are that old but stay as long as their payments are kept.');
    return [...lines, ...kind.gone, ...(wait ? [wait] : [])];
  });
  protected readonly saveLabel = computed(() => {
    const at = this.due()?.starts_at;
    return at ? 'Save, start on ' + fmtDate(at) : 'Save and delete';
  });

  // ---------------------------------------------------------------- saving
  protected async save() {
    const seen = this.editing()!;
    const sent = this.wantedRule();
    this.saving.set(true);
    this.formNote.set('');
    this.formProblem.set('');
    try {
      this.done(await this.api.put<RetentionRule>(PATH + '/' + seen.record, { ...sent, expected_version: seen.version }));
    } catch (e) {
      if (noAnswer(e)) await this.afterNoAnswer(seen, sent);
      else if (isVersionConflict(e)) await this.afterConflict(seen, sent);
      else {
        this.toForm();
        this.formProblem.set(describeError(e, { keep_days: 'Delete them', action: 'What happens to them', basis: 'Legal basis' }));
      }
    } finally {
      this.saving.set(false);
    }
  }
  /** Saved: the row changes, and the line above says what happens from now on. */
  private done(rule: RetentionRule) {
    this.put(rule);
    this.shut();
    const now = this.ruleNow(rule.record) ?? rule;
    const kind = retentionKind(now);
    const text =
      'Saved. ' + kind.name + ': ' + lower(ruleText(now, now.record, kind, this.safe())) + '. ' + ruleNote(now, kind, this.safe());
    this.say(text.trim());
    this.toasts.success('The rule for ' + lower(kind.name) + ' is saved.');
  }
  /** What the rule does now, in the line above the list, and brought into sight. The corner only says that it was saved. */
  private say(text: string) {
    this.note.set({ text, done: true });
    const look = () => {
      const line = this.host.querySelector('.did-note'),
        at = line?.getBoundingClientRect();
      if (at && (at.top < 0 || at.bottom > window.innerHeight)) line?.scrollIntoView?.({ block: 'center' });
    };
    afterNextRender(look, { injector: this.injector });
  }
  /** No answer came: the rule is read again, and what it says now decides what the person is told. */
  private async afterNoAnswer(seen: RetentionRule, sent: Wanted) {
    this.toForm();
    const now = (await this.load()) ? this.ruleNow(seen.record) : null;
    if (now && now.version !== seen.version && now.status === 'Set' && sameRule(now, sent)) return this.done(now);
    if (now && now.version === seen.version) {
      this.formProblem.set('The connection dropped before it was saved. Nothing was changed; press the button again.');
      return;
    }
    if (now) return this.changedBy(now);
    this.formProblem.set(
      'We don’t know if it was saved: the connection dropped. Press the button again when it is back. It is never saved twice.',
    );
  }
  /** Somebody saved this rule first; it may be this person's own first press, whose answer got lost. */
  private async afterConflict(seen: RetentionRule, sent: Wanted) {
    this.toForm();
    const now = (await this.load()) ? this.ruleNow(seen.record) : null;
    if (now && now.status === 'Set' && sameRule(now, sent)) return this.done(now);
    if (now) return this.changedBy(now);
    this.formProblem.set(
      'Somebody else changed this rule, and it couldn’t be read again. What you typed is still here; try again in a moment.',
    );
  }
  /** Their rule is named, what was typed stays, and saving again goes over their version on purpose. */
  private changedBy(now: RetentionRule) {
    this.editing.set(now);
    const kind = retentionKind(now);
    const theirs = ruleText(now, now.record, kind, this.safe());
    this.formNote.set(
      (now.set_by || 'Somebody else') +
        ' changed this rule while you had it open. It now says: ' +
        lower(theirs) +
        (now.basis ? ' (' + now.basis + ')' : '') +
        '. What you typed is still here. Save it to use yours, or cancel to keep theirs.',
    );
  }

  /** The rule before comes back in one press while the new one hasn't started. */
  protected async stop(r: RetentionRule) {
    const kind = retentionKind(r);
    this.clear();
    this.stopping.set(r.record);
    const said = (now: RetentionRule) =>
      'Stopped. ' +
      kind.name +
      ', as before: ' +
      (now.status === 'Set' ? lower(ruleText(now, now.record, kind, this.safe())) : 'nothing is deleted') +
      '.';
    try {
      this.put(await this.api.post<RetentionRule>(PATH + '/' + r.record + '/stop', { expected_version: r.version }));
      this.say(said(this.ruleNow(r.record) ?? r));
      this.toasts.success('The new rule for ' + lower(kind.name) + ' is stopped.');
    } catch (e) {
      const now = (await this.load()) ? this.ruleNow(r.record) : null;
      if (now && noAnswer(e) && now.version !== r.version && !now.starts_at) this.say(said(now));
      else if (noAnswer(e) && !now)
        this.problem.set('We don’t know if the new rule was stopped: the connection dropped. Refresh the rules when it is back.');
      else if (noAnswer(e)) this.problem.set('The connection dropped, and the new rule wasn’t stopped. Press “Stop it” again.');
      else if (isVersionConflict(e) && now) this.problem.set('Somebody else changed this rule. The list shows how it is now.');
      else if (e instanceof ApiError && e.code === 'RETENTION_ALREADY_STARTED')
        this.problem.set(
          'This rule has already started, so it can’t be stopped any more. Press “Change” to keep ' + kind.many + ' for good.',
        );
      else this.problem.set(describeError(e));
    } finally {
      this.stopping.set('');
    }
  }
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
