import {
  AfterViewInit,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  DECISION_COPY,
  decisionCopy,
  DecisionContext,
  DecisionKind,
  Suggestion,
  fillRemark,
  placeholderAt,
  remarkProblem,
} from '../core/action-remarks';
import { ApiError, FieldLabels, describeError, fieldProblems, plainProblem } from '../core/api-client';
import { listHasKey } from './dialog';
import { typedCentavos } from '../core/services-api';

export type DecisionField = 'text' | 'guidance' | 'requirement' | 'amount';
export type FieldErrors = Partial<Record<DecisionField, string>>;
/** What the staff member confirmed: the main text (remarks or reason), the guidance (reject) and the requirement (flag). */
export interface DecisionValues {
  text: string;
  guidance: string;
  requirement: string;
  /** Approve, when the dialog asks for it (`askAmount`): the amount approved in centavos, null when left blank. */
  amountCentavos?: number | null;
}

/** The requirement picker's label, also used to name a server field error. */
const REQUIREMENT_LABEL = 'Requirement to flag';
/** The amount a Tulong approval may carry. */
const AMOUNT_LABEL = 'Amount approved';

/** The form's visible labels by the transition body's JSON pointer, for {@link describeError}. */
function decisionLabels(kind: DecisionKind): FieldLabels {
  const c = DECISION_COPY[kind];
  return {
    [kind === 'approve' ? '/remarks' : '/reason']: c.text.label,
    '/guidance': c.guidance?.label ?? 'What they can do next',
    '/requirement': REQUIREMENT_LABEL,
    '/amount_approved_centavos': AMOUNT_LABEL,
  };
}

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/\.?$/, '.') : s);

/**
 * A failed transition said in the dialog: the message on top and, when the server named a field, the error under that
 * field. Reads `error.code` only. `other` words every error that is not about a field (the page's own request copy).
 */
export function decisionErrors(e: unknown, kind: DecisionKind, other: (e: unknown) => string): { message: string; fields: FieldErrors } {
  if (!(e instanceof ApiError)) return { message: other(e), fields: {} };
  const c = DECISION_COPY[kind];
  const labels = decisionLabels(kind);
  const fieldOf = (path: string): DecisionField | null => {
    const p = '/' + path.replace(/^\//, '').replace(/\./g, '/').split('/').pop();
    if (p === '/amount_approved_centavos') return 'amount';
    return p === '/remarks' || p === '/reason' ? 'text' : p === '/guidance' ? 'guidance' : p === '/requirement' ? 'requirement' : null;
  };
  if (e.code === 'VALIDATION_FAILED') {
    const fields: FieldErrors = {};
    for (const p of fieldProblems(e)) {
      const f = fieldOf(p.path);
      if (f && !fields[f]) fields[f] = sentence(plainProblem(p.message));
    }
    return { message: describeError(e, labels), fields };
  }
  if (e.code === 'REASON_REQUIRED') {
    const say = 'write at least ' + c.text.min + ' characters';
    return { message: 'Some details need fixing. ' + c.text.label + ': ' + say + '.', fields: { text: sentence(say) } };
  }
  if (e.code === 'UNKNOWN_REQUIREMENT')
    return {
      message: 'Some details need fixing. ' + REQUIREMENT_LABEL + ': choose one of the requirements of this service.',
      fields: { requirement: 'Choose one of the requirements of this service.' },
    };
  if (e.code === 'ALREADY_FLAGGED')
    return {
      message: 'That requirement was flagged in the meantime. Choose another one.',
      fields: { requirement: 'This requirement is already flagged. Choose another one.' },
    };
  return { message: other(e), fields: {} };
}

/**
 * FE-13: the confirmation of a request decision (Approve, Reject, Flag a requirement, Grant or Deny an appeal).
 * Shows the decision, the application and what will happen, with a large remarks field filled with a suggestion the
 * staff member can change or clear. Nothing is saved here: the page runs the decision on `confirm` and closes the
 * dialog when it worked, or passes the error back (`error`, `fieldErrors`) and the dialog stays open.
 *
 * A modal dialog: focus moves into it, Tab stays inside, Escape and Cancel close it without doing anything, and focus
 * goes back to the button that opened it (or to `fallbackFocus` when that button is gone).
 */
@Component({
  selector: 'app-action-dialog',
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="scrim"></div>
    <div #box class="box" role="dialog" aria-modal="true" [attr.aria-labelledby]="id + '-t'" [attr.aria-describedby]="id + '-d'" [attr.aria-busy]="busy()">
      <div class="head">
        <span class="eyebrow">Check before you confirm</span>
        <h2 [id]="id + '-t'" [class.danger]="copy().danger">{{ say(copy().title) }}</h2>
        <p class="what">{{ ctx().program }} · {{ ctx().reference }} · {{ resident() }}</p>
      </div>
      <p class="happens" [id]="id + '-d'">{{ say(copy().happens) }}</p>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }

      @if (kind() === 'flag') {
        <div class="field">
          <label [for]="id + '-req'">{{ requirementLabel }}<span class="req-mark" aria-hidden="true">*</span></label>
          <select [id]="id + '-req'" #reqBox aria-required="true" [disabled]="busy()" (change)="pick($any($event.target).value)" [attr.aria-invalid]="!!shown('requirement')" [attr.aria-describedby]="shown('requirement') ? id + '-req-e' : null">
            @for (q of requirements(); track q.label) { <option [value]="q.label" [selected]="q.label === requirement()" [disabled]="q.flagged">{{ q.label }}{{ q.flagged ? ' (already flagged)' : '' }}</option> }
          </select>
          @if (shown('requirement'); as m) { <span class="ferr" [id]="id + '-req-e'">{{ m }}</span> }
        </div>
      }

      @if (askAmount()) {
        <div class="field">
          <label [for]="id + '-amt'">Amount approved, ₱ (Optional)</label>
          <!-- [attr.value] only fills a new box; [value] wrote into it at every key, which dropped the decimal point (review, 25 Dec 2026). -->
          <input #amountBox type="number" [id]="id + '-amt'" min="0.01" max="1000000" step="0.01" inputmode="decimal" placeholder="5000.00" [attr.value]="amount()" [disabled]="busy()" (input)="typeAmount($any($event.target))" [attr.aria-invalid]="!!shown('amount')" [attr.aria-describedby]="id + '-amt-h' + (shown('amount') ? ' ' + id + '-amt-e' : '')" />
          <div class="under"><span [id]="id + '-amt-h'">The resident sees this amount. Release can still record what was actually given.</span></div>
          @if (shown('amount'); as m) { <span class="ferr" [id]="id + '-amt-e'">{{ m }}</span> }
        </div>
      }

      <div class="field">
        <label [for]="id + '-text'">{{ copy().text.label }}@if (copy().text.min > 0) {<span class="req-mark" aria-hidden="true">*</span>}</label>
        <div class="sugs" role="group" [attr.aria-label]="'Suggested text for ' + copy().text.label">
          <span class="muted">Suggestions</span>
          @for (s of textSuggestions(); track s.name; let i = $index) { <button type="button" class="sug" [class.on]="text() === s.text" [attr.aria-pressed]="text() === s.text" [disabled]="busy()" [attr.title]="s.text" (click)="use('text', s.text)">{{ s.name }}</button> }
        </div>
        <textarea #textBox [id]="id + '-text'" class="remarks" rows="6" [value]="text()" [disabled]="busy()" (input)="edit('text', $any($event.target).value)" [attr.aria-invalid]="!!shown('text')" [attr.aria-required]="copy().text.min > 0" [attr.aria-describedby]="id + '-text-h' + (shown('text') ? ' ' + id + '-text-e' : '')"></textarea>
        <div class="under"><span [id]="id + '-text-h'">{{ say(copy().text.hint) }}</span><span class="count" [class.over]="text().trim().length > copy().text.max">{{ text().trim().length }} / {{ copy().text.max }}</span></div>
        @if (shown('text'); as m) { <span class="ferr" [id]="id + '-text-e'">{{ m }}</span> }
      </div>

      @if (copy().guidance; as g) {
        <div class="field">
          <label [for]="id + '-guide'">{{ g.label }}</label>
          <div class="sugs" role="group" [attr.aria-label]="'Suggested text for ' + g.label">
            <span class="muted">Suggestions</span>
            @for (s of guidanceSuggestions(); track s.name) { <button type="button" class="sug" [class.on]="guidance() === s.text" [attr.aria-pressed]="guidance() === s.text" [disabled]="busy()" [attr.title]="s.text" (click)="use('guidance', s.text)">{{ s.name }}</button> }
          </div>
          <textarea #guideBox [id]="id + '-guide'" class="remarks" rows="4" [value]="guidance()" [disabled]="busy()" (input)="edit('guidance', $any($event.target).value)" [attr.aria-invalid]="!!shown('guidance')" [attr.aria-describedby]="id + '-guide-h' + (shown('guidance') ? ' ' + id + '-guide-e' : '')"></textarea>
          <div class="under"><span [id]="id + '-guide-h'">{{ say(g.hint) }}</span><span class="count" [class.over]="guidance().trim().length > g.max">{{ guidance().trim().length }} / {{ g.max }}</span></div>
          @if (shown('guidance'); as m) { <span class="ferr" [id]="id + '-guide-e'">{{ m }}</span> }
        </div>
      }

      <div class="actions">
        <button type="button" class="btn" [disabled]="busy()" (click)="close()">Cancel</button>
        <button type="button" class="btn go" [class.primary]="!copy().danger" [class.danger]="copy().danger" [class.solid]="copy().danger" [disabled]="busy()" (click)="submit()">{{ busy() ? 'Saving…' : copy().confirm }}</button>
      </div>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-4); }
    .scrim { position: absolute; inset: 0; background: var(--brand-veil); }
    .box { position: relative; display: flex; flex-direction: column; gap: var(--s-3); width: min(680px, 100%); max-height: 100%; overflow-y: auto; padding: var(--s-5); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-card-on-brand); font-size: var(--fs-md); color: var(--ink); }
    .head { display: flex; flex-direction: column; gap: var(--s-1); }
    .eyebrow { font-size: var(--fs-xs); color: var(--muted); }
    h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--brand-700); } h2.danger { color: var(--rose); }
    .what { margin: 0; font-size: var(--fs-sm); color: var(--slate); overflow-wrap: anywhere; }
    .happens { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--text); font-size: var(--fs-sm); line-height: 1.5; }
    .err { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--rose-50); color: var(--rose); font-size: var(--fs-sm); line-height: 1.5; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); }
    .field > label { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    select { width: 100%; min-height: var(--ctl); font-size: var(--fs-md); }
    input[type='number'] { width: min(240px, 100%); min-height: var(--ctl); font-size: var(--fs-md); }
    input[aria-invalid='true'] { border-color: var(--rose); }
    textarea.remarks { width: 100%; min-height: calc(var(--ctl) * 3); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); line-height: 1.5; resize: vertical; }
    textarea.remarks:focus-visible, select:focus-visible { border-color: var(--brand); }
    textarea[aria-invalid='true'], select[aria-invalid='true'] { border-color: var(--rose); }
    .sugs { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); }
    .sugs .muted { font-size: var(--fs-xs); color: var(--muted); margin-right: var(--s-1); }
    .sug { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-xs); cursor: pointer; }
    .sug:hover { border-color: var(--brand-200); background: var(--brand-wash); color: var(--ink); }
    .sug.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
    .under { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-xs); color: var(--muted); }
    .count { flex: none; } .count.over { color: var(--rose); font-weight: 500; }
    .ferr { font-size: var(--fs-sm); color: var(--rose); }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); padding-top: var(--s-1); }
  `,
})
export class ActionDialog implements OnInit, AfterViewInit, OnDestroy {
  private static n = 0;
  protected readonly id = 'decide-' + ++ActionDialog.n;
  protected readonly requirementLabel = REQUIREMENT_LABEL;
  private readonly injector = inject(Injector);

  readonly kind = input.required<DecisionKind>();
  /** The application: its program, reference and how many days an appeal has. */
  readonly ctx = input.required<DecisionContext>();
  /** How the resident is named on the page (the applicant's name, or a role label). */
  readonly resident = input('');
  /** Flag: the requirements, which already wait for the resident, and which are typed details rather than a file. */
  readonly requirements = input<{ label: string; flagged: boolean; typed?: boolean }[]>([]);
  /** Flag: the requirement it was opened from; otherwise the first one not yet flagged. */
  readonly preselect = input('');
  /** More suggestions for the main text, after the standard ones (a sample service's own rejection reasons). */
  readonly extra = input<Suggestion[]>([]);
  /** Approve on a Tulong application: also ask for the amount approved (optional). */
  readonly askAmount = input(false);
  readonly busy = input(false);
  /** The server's answer to the last confirm, said in the dialog. */
  readonly error = input('');
  readonly fieldErrors = input<FieldErrors>({});
  /** Where focus goes on close when the button that opened the dialog is gone (an element id). */
  readonly fallbackFocus = input('');
  readonly confirm = output<DecisionValues>();
  readonly cancel = output<void>();

  protected readonly requirement = signal('');
  protected readonly copy = computed(() =>
    decisionCopy(this.kind(), {
      appealUsed: this.ctx().appealUsed,
      typed: this.requirements().some((q) => q.typed && q.label === this.requirement()),
    }),
  );
  protected readonly text = signal('');
  protected readonly guidance = signal('');
  protected readonly amount = signal('');
  /** The browser reads a number it can't parse as blank, so the box is told apart from one left empty. */
  private readonly amountUnread = signal(false);
  /** Confirm was pressed: the rules are checked from now on. */
  private readonly tried = signal(false);
  /** The server's field errors, each until that field is edited. */
  private readonly serverErrors = signal<FieldErrors>({});
  /** Which suggestion each field holds, so a new requirement can be put into an unedited suggestion. -1: typed. */
  private readonly chosen: Record<'text' | 'guidance', number> = { text: 0, guidance: 0 };
  private readonly opener = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly textBox = viewChild<ElementRef<HTMLTextAreaElement>>('textBox');
  private readonly guideBox = viewChild<ElementRef<HTMLTextAreaElement>>('guideBox');
  private readonly amountBox = viewChild<ElementRef<HTMLInputElement>>('amountBox');
  private readonly reqBox = viewChild<ElementRef<HTMLSelectElement>>('reqBox');

  private readonly filled = computed<DecisionContext>(() => ({
    ...this.ctx(),
    requirement: this.kind() === 'flag' ? this.requirement() : '',
  }));
  protected readonly textSuggestions = computed(() => [
    ...this.copy().text.suggestions.map((s) => ({ name: s.name, text: fillRemark(s.text, this.filled()) })),
    ...this.extra(),
  ]);
  protected readonly guidanceSuggestions = computed(() =>
    (this.copy().guidance?.suggestions ?? []).map((s) => ({ name: s.name, text: fillRemark(s.text, this.filled()) })),
  );

  constructor() {
    effect(() => {
      const f = this.fieldErrors();
      untracked(() => {
        this.serverErrors.set({ ...f });
        const first = (['requirement', 'amount', 'text', 'guidance'] as const).find((k) => f[k]);
        if (first) afterNextRender(() => this.focusField(first), { injector: this.injector });
      });
    });
  }

  ngOnInit() {
    const open = this.requirements()
      .filter((q) => !q.flagged)
      .map((q) => q.label);
    this.requirement.set(open.includes(this.preselect()) ? this.preselect() : (open[0] ?? ''));
    this.text.set(this.textSuggestions()[0]?.text ?? '');
    this.guidance.set(this.guidanceSuggestions()[0]?.text ?? '');
  }

  ngAfterViewInit() {
    this.focusField('text');
  }

  ngOnDestroy() {
    const back = this.opener && this.opener.isConnected && this.opener !== document.body ? this.opener : null;
    back?.focus();
    if (document.activeElement !== back) document.getElementById(this.fallbackFocus())?.focus();
  }

  /** A template line with this request's words put in. */
  protected say(t: string) {
    return fillRemark(t, this.filled());
  }

  /** The error shown under a field: the server's until the field is edited, then the rules once Confirm was pressed. */
  protected shown(f: DecisionField): string {
    const server = this.serverErrors()[f];
    if (server) return server;
    if (!this.tried()) return '';
    return this.problem(f);
  }

  private problem(f: DecisionField): string {
    const c = this.copy();
    if (f === 'requirement') {
      if (this.kind() !== 'flag') return '';
      if (!this.requirement()) return 'Choose the requirement that has a problem.';
      // The list can change under an open dialog (another person flagged it): never send a choice that is now closed.
      return this.requirements().some((q) => q.label === this.requirement() && q.flagged)
        ? 'This requirement is already flagged. Choose another one.'
        : '';
    }
    if (f === 'amount')
      return this.askAmount() && (this.amountUnread() || Number.isNaN(typedCentavos(this.amount())))
        ? 'Enter the amount in pesos, more than zero and up to 1,000,000 (for example 5000 or 5000.50), or leave it blank.'
        : '';
    if (f === 'guidance') return c.guidance ? remarkProblem(this.guidance(), { min: 0, max: c.guidance.max }) : '';
    return remarkProblem(this.text(), c.text);
  }

  protected pick(label: string) {
    this.requirement.set(label);
    this.clearServer('requirement');
    // A suggestion that was not typed over follows the requirement.
    if (this.chosen.text >= 0) {
      // Typed details have fewer suggestions than a file: fall back to the first one.
      if (!this.textSuggestions()[this.chosen.text]) this.chosen.text = 0;
      this.text.set(this.textSuggestions()[this.chosen.text]?.text ?? this.text());
    }
  }

  protected use(f: 'text' | 'guidance', value: string) {
    const list = f === 'text' ? this.textSuggestions() : this.guidanceSuggestions();
    this.chosen[f] = list.findIndex((s) => s.text === value);
    (f === 'text' ? this.text : this.guidance).set(value);
    this.clearServer(f);
    this.focusField(f);
  }

  protected edit(f: 'text' | 'guidance', value: string) {
    this.chosen[f] = -1;
    (f === 'text' ? this.text : this.guidance).set(value);
    this.clearServer(f);
  }

  protected typeAmount(el: HTMLInputElement) {
    this.amount.set(el.value);
    this.amountUnread.set(!!el.validity?.badInput);
    this.clearServer('amount');
  }

  private clearServer(f: DecisionField) {
    if (this.serverErrors()[f]) this.serverErrors.update((e) => ({ ...e, [f]: '' }));
  }

  protected submit() {
    if (this.busy()) return;
    this.tried.set(true);
    const bad = (['requirement', 'amount', 'text', 'guidance'] as const).find((f) => this.problem(f));
    if (bad) {
      this.focusField(bad);
      return;
    }
    this.confirm.emit({
      text: this.text().trim(),
      guidance: this.guidance().trim(),
      requirement: this.kind() === 'flag' ? this.requirement() : '',
      ...(this.askAmount() ? { amountCentavos: typedCentavos(this.amount()) } : {}),
    });
  }

  protected close() {
    if (!this.busy()) this.cancel.emit();
  }

  /** Puts focus in a field; in a text field, the first [placeholder] is selected so typing replaces it. */
  private focusField(f: DecisionField) {
    if (f === 'requirement') return this.reqBox()?.nativeElement.focus();
    if (f === 'amount') return this.amountBox()?.nativeElement.focus();
    const el = (f === 'text' ? this.textBox() : this.guideBox())?.nativeElement;
    if (!el) return;
    el.focus();
    const at = placeholderAt(el.value);
    if (at) el.setSelectionRange(at[0], at[1]);
    else el.setSelectionRange(el.value.length, el.value.length);
  }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (listHasKey(e)) return;
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key !== 'Tab') return;
    const box = this.box().nativeElement;
    const items = Array.from(
      box.querySelectorAll<HTMLElement>(
        'button:not([disabled]), textarea:not([disabled]), select:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (!active || !box.contains(active)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }
}
