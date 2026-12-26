import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { Program, ServicesApi, WindowChange, isConflict } from '../../core/services-api';
import { PageFrame } from '../page-frame';
import { FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { toneOf } from '../../core/status';

type Edit = { key: string; kind: 'window' | 'close' };

/**
 * Tulong › Windows & eligibility from the server (API mode). Changing a window applies to the live program
 * straight away (no new version); every change sends the version read, so a change by someone else is caught.
 */
@Component({
  selector: 'app-live-windows',
  imports: [PageFrame, ListState],
  template: `
    <app-page-frame [tab]="tab" active="windows-and-eligibility" title="Windows & eligibility" [desc]="desc" [live]="true" />
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="items().length" what="programs" empty="No published Tulong programs you can see." (retry)="load()" />
    <div class="cards">
      @for (p of items(); track p.key) {
        <section class="card stack rise" style="gap: var(--s-2)" [attr.aria-label]="p.name">
          <div class="title">
            <h2>{{ p.name }}</h2>
            <span><span [class]="'pill tone-' + tone(p.window_status)">{{ p.window_status }}</span>@if (upd(p, 'window_status')) { <span class="pill tone-gold upd">Updated</span> }</span>
          </div>
          <dl class="kv">
            <div><dt>Window</dt><dd>{{ windowText(p) }}@if (upd(p, 'window')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Slots</dt><dd>{{ p.window.slots === null ? 'No limit' : p.slots_taken + ' of ' + p.window.slots + ' taken' }}@if (upd(p, 'slots')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Who can apply</dt><dd>{{ whoText(p) }}@if (upd(p, 'eligibility')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Assistance</dt><dd>{{ p.assistance.form }}@if (p.assistance.amount) { · {{ p.assistance.amount }} }@if (upd(p, 'assistance')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
          </dl>
          @if (p.closed_reason) { <p class="muted">{{ p.closed_reason }}@if (upd(p, 'closed_reason')) { <span class="pill tone-gold upd">Updated</span> }</p> }
          @if (p.overridden) { <p class="muted">Changed here from the published program.</p> }
          @if (editing()?.key === p.key) {
            @if (editing()!.kind === 'window') {
              <fieldset class="edit"><legend>When applications are open</legend>
                <label class="opt"><input type="radio" name="mode" [checked]="mode() === 'always'" (change)="mode.set('always')" /> Always open</label>
                <label class="opt"><input type="radio" name="mode" [checked]="mode() === 'dates'" (change)="mode.set('dates')" /> Between two dates</label>
                @if (mode() === 'dates') {
                  <div class="wrap" style="gap: var(--s-2)">
                    <label class="field">Opens<span class="req-mark" aria-hidden="true">*</span><input type="date" aria-required="true" [value]="from()" (input)="from.set($any($event.target).value)" /></label>
                    <label class="field">Closes<span class="req-mark" aria-hidden="true">*</span><input type="date" aria-required="true" [value]="to()" (input)="to.set($any($event.target).value)" [attr.aria-invalid]="datesBad() ? 'true' : null" [attr.aria-describedby]="datesBad() ? 'dates-bad' : null" /></label>
                  </div>
                  @if (datesBad()) { <p class="notice bad" id="dates-bad" role="alert">The closing date must be on or after the opening date.</p> }
                  @else if (!from() || !to()) { <p class="muted">Choose both dates to save.</p> }
                }
                <label class="field">Slots (leave empty for no limit)<input type="number" min="1" step="1" [attr.aria-invalid]="slotsBad() ? 'true' : null" [attr.aria-describedby]="slotsBad() ? 'slots-bad' : null" [value]="slots()" (input)="slots.set($any($event.target).value)" /></label>
                @if (slotsBad()) { <p class="notice bad" id="slots-bad" role="alert">Enter 1 slot or more, or leave it empty for no limit. To stop new applications, use Close applications instead.</p> }
              </fieldset>
            } @else {
              <label class="field">Why are applications closed? Residents read this.<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Funds for this quarter are used up."></textarea></label>
            }
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn" [class.primary]="editing()!.kind === 'window'" [class.danger]="editing()!.kind === 'close'" [disabled]="busy() || !ready()" (click)="save(p)">{{ busy() ? 'Saving…' : editing()!.kind === 'window' ? 'Save the window' : 'Close applications' }}</button>
              <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
            </div>
          } @else if (canChange(p)) {
            <div class="wrap acts">
              <button type="button" class="btn small" [disabled]="busy()" (click)="openWindow(p)">Change the window</button>
              @if (p.closed_by_staff) { <button type="button" class="btn small" [disabled]="busy()" (click)="change(p, { open: true, version: p.version }, 'Applications reopened.')">Reopen applications</button> }
              @else if (p.window_status !== 'Closed') { <button type="button" class="btn small danger" [disabled]="busy()" (click)="reason.set(''); editing.set({ key: p.key, kind: 'close' })">Close applications</button> }
              @if (p.overridden) { <button type="button" class="btn small" [disabled]="busy()" (click)="change(p, { reset: true, version: p.version }, 'Back to the published window and eligibility.')">Use the published settings</button> }
            </div>
          } @else {
            <p class="muted">Changing it needs the Approve action on {{ p.item }}.</p>
          }
        </section>
      }
    </div>
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .title { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-2); } .title h2 { min-width: 0; overflow-wrap: anywhere; } .title .pill { flex: none; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); gap: var(--s-3); }
    /* Change the window and Reopen applications side by side in the narrowest card (Kim, 27 Dec 2026). */
    .acts { gap: var(--s-2); } .acts .btn { padding: 0 var(--s-2); }
    .upd { margin-left: var(--s-1); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .edit { display: flex; flex-direction: column; gap: var(--s-2); border: 0; padding: 0; margin: 0; } .edit legend { font-size: var(--fs-sm); font-weight: 500; margin-bottom: var(--s-1); }
    .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); } input[type='radio'] { width: 18px; height: 18px; accent-color: var(--brand); }
  `,
})
export class LiveWindows {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(ServicesApi);
  protected readonly tab = tabByKey('tulong')!;
  protected readonly desc =
    pageFor('tulong', 'windows-and-eligibility')?.desc ?? 'When each program takes applications, how many, and who can apply.';
  protected readonly items = signal<Program[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  /** Yellow warning after a 409 VERSION_CONFLICT (STALE before v1.1.4); `updated` holds "key:field" for the Updated tags. */
  protected readonly conflict = signal('');
  protected readonly updated = signal<ReadonlySet<string>>(new Set());
  protected readonly busy = signal(false);
  protected readonly editing = signal<Edit | null>(null);
  protected readonly mode = signal<'always' | 'dates'>('always');
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly slots = signal('');
  protected readonly reason = signal('');

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      this.items.set((await this.api.programs()).items);
    } catch (e) {
      this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected canChange(p: Program) {
    const me = this.access.current();
    return !!me && (me.superAdmin || can(me, 'tulong', p.item, 'Approve'));
  }

  protected openWindow(p: Program) {
    this.mode.set(p.window.mode);
    this.from.set(p.window.from);
    this.to.set(p.window.to);
    this.slots.set(p.window.slots === null ? '' : String(p.window.slots));
    this.notice.set('');
    this.problem.set('');
    this.editing.set({ key: p.key, kind: 'window' });
  }

  /** Said beside the field, so Save is never grey without a reason. */
  protected readonly datesBad = computed(() => this.mode() === 'dates' && !!this.from() && !!this.to() && this.from() > this.to());
  protected readonly slotsBad = computed(() => this.slots() !== '' && !(Number.isInteger(+this.slots()) && +this.slots() >= 1));
  protected readonly ready = computed(() => {
    const e = this.editing();
    if (!e) return false;
    if (e.kind === 'close') return this.reason().trim().length >= 5;
    if (this.mode() === 'dates' && (!this.from() || !this.to())) return false;
    return !this.datesBad() && !this.slotsBad();
  });

  protected save(p: Program) {
    const e = this.editing();
    if (!e) return;
    if (e.kind === 'close')
      return this.change(
        p,
        { open: false, reason: this.reason().trim(), version: p.version },
        'Applications closed. Residents see the reason in the app.',
      );
    const window = {
      mode: this.mode(),
      from: this.mode() === 'dates' ? this.from() : '',
      to: this.mode() === 'dates' ? this.to() : '',
      slots: this.slots() === '' ? null : +this.slots(),
    };
    return this.change(p, { window, version: p.version }, 'Window saved. It applies in the app straight away.');
  }

  protected async change(p: Program, body: WindowChange, done: string) {
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    this.updated.set(new Set());
    try {
      const saved = await this.api.setWindow(p.key, body);
      this.items.update((all) => all.map((x) => (x.key === p.key ? saved : x)));
      this.editing.set(null);
      this.notice.set(p.name + ': ' + done);
      this.toasts.success(this.notice());
    } catch (e) {
      if (isConflict(e)) {
        this.editing.set(null);
        await this.load();
        const fresh = this.items().find((x) => x.key === p.key);
        this.updated.set(new Set(fresh ? changedFields(p, fresh).map((f) => p.key + ':' + f) : []));
        this.conflict.set(
          'Someone else changed ' +
            p.name +
            ' while you had it open. Their version is shown' +
            (this.updated().size ? ' with the changes tagged Updated' : '') +
            '; check it and try again.',
        );
      } else
        this.problem.set(
          e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage.replace(/\.?$/, '.') : describeError(e),
        );
    } finally {
      this.busy.set(false);
    }
  }

  protected upd(p: Program, field: string) {
    return this.updated().has(p.key + ':' + field);
  }

  protected tone = toneOf;
  protected windowText(p: Program) {
    if (p.window.mode === 'always') return 'Always open';
    return fmtDate(p.window.from) + ' to ' + fmtDate(p.window.to);
  }
  protected whoText(p: Program) {
    const e = p.eligibility;
    const parts: string[] = [];
    if (e.minAge !== null || e.maxAge !== null)
      parts.push(
        e.minAge !== null && e.maxAge !== null
          ? `Ages ${e.minAge}–${e.maxAge}`
          : e.minAge !== null
            ? `Age ${e.minAge} and up`
            : `Up to age ${e.maxAge}`,
      );
    parts.push(e.barangays.length ? 'Brgy. ' + e.barangays.join(', ') : 'Every barangay');
    if (e.oncePer !== 'none') parts.push(e.oncePer === 'year' ? 'once a year' : 'once only');
    return 'Verified residents · ' + parts.join(' · ');
  }
}

const WATCHED = ['window', 'slots', 'eligibility', 'assistance', 'window_status', 'closed_reason'] as const;

/** The fields shown on a program card that differ between what the person saw and the reloaded program. */
function changedFields(before: Program, after: Program): string[] {
  const pick = (x: Program, f: (typeof WATCHED)[number]) =>
    JSON.stringify(f === 'window' ? { ...x.window, slots: undefined } : f === 'slots' ? [x.window.slots, x.slots_taken] : x[f]);
  return WATCHED.filter((f) => pick(before, f) !== pick(after, f));
}
