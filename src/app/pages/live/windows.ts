import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { manilaDate } from '../../core/residents-api';
import { Program, ServicesApi, WindowChange, isConflict, requestTone } from '../../core/services-api';
import { PageFrame } from '../page-frame';
import { LIST_STYLES, ListState } from './live-bits';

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
    @if (notice()) { <div class="notice ok" role="status">{{ notice() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="items().length" what="programs" empty="No published Tulong programs you can see." (retry)="load()" />
    <div class="cards">
      @for (p of items(); track p.key) {
        <section class="card stack rise" style="gap: var(--s-2)" [attr.aria-label]="p.name">
          <div class="title">
            <h2>{{ p.name }}</h2>
            <span [class]="'pill tone-' + tone(p.window_status)">{{ p.window_status }}</span>
          </div>
          <dl class="kv">
            <div><dt>Window</dt><dd>{{ windowText(p) }}</dd></div>
            <div><dt>Slots</dt><dd>{{ p.window.slots === null ? 'No limit' : p.slots_taken + ' of ' + p.window.slots + ' taken' }}</dd></div>
            <div><dt>Who can apply</dt><dd>{{ whoText(p) }}</dd></div>
            <div><dt>Assistance</dt><dd>{{ p.assistance.form }}@if (p.assistance.amount) { · {{ p.assistance.amount }} }</dd></div>
          </dl>
          @if (p.closed_reason) { <p class="muted">{{ p.closed_reason }}</p> }
          @if (p.overridden) { <p class="muted">Changed here from the published program.</p> }
          @if (editing()?.key === p.key) {
            @if (editing()!.kind === 'window') {
              <fieldset class="edit"><legend>When applications are open</legend>
                <label class="opt"><input type="radio" name="mode" [checked]="mode() === 'always'" (change)="mode.set('always')" /> Always open</label>
                <label class="opt"><input type="radio" name="mode" [checked]="mode() === 'dates'" (change)="mode.set('dates')" /> Between two dates</label>
                @if (mode() === 'dates') {
                  <div class="wrap" style="gap: var(--s-2)">
                    <label class="field">Opens<input type="date" [value]="from()" (input)="from.set($any($event.target).value)" /></label>
                    <label class="field">Closes<input type="date" [value]="to()" (input)="to.set($any($event.target).value)" /></label>
                  </div>
                }
                <label class="field">Slots (leave empty for no limit)<input type="number" min="0" step="1" [value]="slots()" (input)="slots.set($any($event.target).value)" /></label>
              </fieldset>
            } @else {
              <label class="field">Why are applications closed? Residents read this.<textarea rows="2" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Funds for this quarter are used up."></textarea></label>
            }
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn" [class.primary]="editing()!.kind === 'window'" [class.danger]="editing()!.kind === 'close'" [disabled]="busy() || !ready()" (click)="save(p)">{{ busy() ? 'Saving…' : editing()!.kind === 'window' ? 'Save the window' : 'Close applications' }}</button>
              <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
            </div>
          } @else if (canChange(p)) {
            <div class="wrap" style="gap: var(--s-2)">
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
  styles: LIST_STYLES + `
    .title { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-2); } .title h2 { min-width: 0; overflow-wrap: anywhere; } .title .pill { flex: none; }
    .kv { margin: 0; display: grid; grid-template-columns: minmax(96px, max-content) 1fr; column-gap: var(--s-3); row-gap: var(--s-2); } .kv > div { display: contents; }
    .kv dt { font-size: var(--fs-sm); color: var(--muted); } .kv dd { margin: 0; font-size: var(--fs-sm); color: var(--ink); overflow-wrap: anywhere; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: var(--s-3); }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .edit { display: flex; flex-direction: column; gap: var(--s-2); border: 0; padding: 0; margin: 0; } .edit legend { font-size: var(--fs-sm); font-weight: 500; margin-bottom: var(--s-1); }
    .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); } input[type='radio'] { width: 18px; height: 18px; accent-color: var(--blue); }
  `,
})
export class LiveWindows {
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  protected readonly tab = tabByKey('tulong')!;
  protected readonly desc = pageFor('tulong', 'windows-and-eligibility')?.desc ?? 'When each program takes applications, how many, and who can apply.';
  protected readonly items = signal<Program[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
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

  protected readonly ready = computed(() => {
    const e = this.editing();
    if (!e) return false;
    if (e.kind === 'close') return this.reason().trim().length >= 5;
    if (this.mode() === 'dates' && !(this.from() && this.to() && this.from() <= this.to())) return false;
    return this.slots() === '' || (Number.isInteger(+this.slots()) && +this.slots() >= 0);
  });

  protected save(p: Program) {
    const e = this.editing();
    if (!e) return;
    if (e.kind === 'close') return this.change(p, { open: false, reason: this.reason().trim(), version: p.version }, 'Applications closed. Residents see the reason in the app.');
    const window = { mode: this.mode(), from: this.mode() === 'dates' ? this.from() : '', to: this.mode() === 'dates' ? this.to() : '', slots: this.slots() === '' ? null : +this.slots() };
    return this.change(p, { window, version: p.version }, 'Window saved. It applies in the app straight away.');
  }

  protected async change(p: Program, body: WindowChange, done: string) {
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    try {
      const saved = await this.api.setWindow(p.key, body);
      this.items.update((all) => all.map((x) => (x.key === p.key ? saved : x)));
      this.editing.set(null);
      this.notice.set(p.name + ': ' + done);
    } catch (e) {
      if (isConflict(e)) {
        this.problem.set('Someone else changed ' + p.name + ' while you had it open. It has been reloaded; check it and try again.');
        this.editing.set(null);
        await this.load();
      } else this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected tone = requestTone;
  protected windowText(p: Program) {
    if (p.window.mode === 'always') return 'Always open';
    return manilaDate(p.window.from) + ' to ' + manilaDate(p.window.to);
  }
  protected whoText(p: Program) {
    const e = p.eligibility;
    const parts: string[] = [];
    if (e.minAge !== null || e.maxAge !== null) parts.push(e.minAge !== null && e.maxAge !== null ? `Ages ${e.minAge}–${e.maxAge}` : e.minAge !== null ? `Age ${e.minAge} and up` : `Up to age ${e.maxAge}`);
    parts.push(e.barangays.length ? 'Brgy. ' + e.barangays.join(', ') : 'Every barangay');
    if (e.oncePer !== 'none') parts.push(e.oncePer === 'year' ? 'once a year' : 'once only');
    return 'Verified residents · ' + parts.join(' · ');
  }
}
