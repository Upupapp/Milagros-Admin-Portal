import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { isVersionConflict, type ContentItem } from '../../core/content-api';
import { searchAsYouType } from '../../core/search-as-you-type';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { ConfirmDialog, FIELD_STYLES } from './live-bits';

/** `GET /staff/privacy-settings`: who answers for residents' data, and whether the app takes their requests. */
interface PrivacySettings {
  officer_name: string | null;
  office_email: string | null;
  office_phone: string | null;
  in_app_requests: boolean;
  version: number;
  can_edit: boolean;
}
/** One resident with an app account (`GET /staff/privacy-requests/residents`). */
interface FoundResident {
  id: string;
  name: string;
  barangay: string | null;
  resident_no: string | null;
  mobile_masked: string | null;
}

const NEED_THREE = 'Fill in the name, e-mail and phone first.';

/**
 * Support › Privacy requests, above the list: the Data Protection Officer's details with the switch that lets residents
 * send requests from the app (Super Admin), and the form that records a request a resident made by e-mail or at the
 * counter (Reply). The board opens the form from its banner ({@link PrivacyTools.start}). An older server has no
 * settings (404): nothing shows and nothing can be recorded.
 */
@Component({
  selector: 'app-privacy-tools',
  imports: [ConfirmDialog, Icon],
  template: `
    @if (recording()) {
      <div class="card tools" role="region" [attr.aria-labelledby]="id + '-r'">
        <h2 [id]="id + '-r'" tabindex="-1" class="rh">Record a request</h2>
        <div class="cols">
          <div class="col">
            @if (resident(); as r) {
              <div class="field"><span>Resident</span>
                <div class="chosen"><span class="rt"><b>{{ r.name }}</b><span class="muted">{{ lineOf(r) }}</span></span><button type="button" class="btn small" [disabled]="busy()" (click)="unpick(); focus('input[type=search]')">Choose another</button></div>
              </div>
            } @else {
              <label class="field">Resident
                <input type="search" autocomplete="off" [value]="q()" [attr.aria-describedby]="id + '-q'" (input)="typed($any($event.target).value)" (keyup.enter)="search.now($any($event.target).value)" />
              </label>
              <span class="muted" [id]="id + '-q'">Type at least 3 letters of the name, or the resident number.</span>
              @if (searching()) { <p class="muted" role="status">Looking…</p> }
              @else if (searchProblem()) { <p class="note bad" role="alert">{{ searchProblem() }}</p> }
              @else if (found(); as rows) {
                @if (rows.length) {
                  <ul class="found" aria-label="Residents found">
                    @for (r of rows; track r.id) { <li><button type="button" (click)="resident.set(r); focus('.chosen button')"><b>{{ r.name }}</b><span class="muted">{{ lineOf(r) }}</span></button></li> }
                  </ul>
                } @else { <p class="muted" role="status">No resident with an app account matches. Someone without an app account cannot be recorded here.</p> }
              }
            }
          </div>
          <div class="col">
            <fieldset [disabled]="busy()"><legend>What they ask for</legend>
              @for (t of types; track t.value) { <label class="field check"><input type="radio" [name]="id + '-t'" [value]="t.value" [checked]="type() === t.value" (change)="type.set(t.value)" /><span>{{ t.label }}</span></label> }
            </fieldset>
            <fieldset [disabled]="busy()"><legend>How it was received</legend>
              @for (v of ways; track v.value) { <label class="field check"><input type="radio" [name]="id + '-v'" [value]="v.value" [checked]="via() === v.value" (change)="via.set(v.value)" /><span>{{ v.label }}</span></label> }
            </fieldset>
          </div>
        </div>
        <label class="field">{{ type() === 'correct' ? 'What is wrong, and what it should say (at least 10 characters)' : 'Details' }}
          <textarea rows="3" maxlength="2000" [disabled]="busy()" [attr.aria-required]="type() === 'correct' ? 'true' : null" [value]="details()" (input)="details.set($any($event.target).value)"></textarea>
        </label>
        @if (missing().length) { <p class="muted">Still needed: {{ missing().join(', ') }}.</p> }
        @if (recordProblem()) { <p class="note bad" role="alert">{{ recordProblem() }}</p> }
        <div class="wrap acts">
          <button type="button" class="btn primary" [disabled]="busy() || missing().length > 0" (click)="record()">{{ busy() ? 'Saving…' : 'Record request' }}</button>
          <button type="button" class="btn" [disabled]="busy()" (click)="closeRecord()">Cancel</button>
          @if (openId(); as open) { <button type="button" class="btn" [disabled]="busy()" (click)="show(open)">Open that request</button> }
        </div>
      </div>
    }
    @if (error()) {
      <div class="card tools" role="alert"><p class="note bad">The privacy settings could not be loaded. {{ error() }}</p><button type="button" class="btn small" (click)="load()">Try again</button></div>
    } @else if (settings(); as s) {
      <div class="card tools" role="region" [attr.aria-labelledby]="id + '-o'">
        <div class="head"><h2 [id]="id + '-o'">Data Protection Officer</h2>
          @if (s.can_edit && !editing()) { <button type="button" class="btn small" (click)="edit(s)"><app-icon name="edit" [size]="16" />Change</button> }
        </div>
        @if (editing()) {
          <div class="three">
            <label class="field">Officer's name<input type="text" maxlength="120" autocomplete="off" [disabled]="busy()" [value]="name()" (input)="name.set($any($event.target).value)" /></label>
            <label class="field">Office e-mail<input type="email" maxlength="200" autocomplete="off" [disabled]="busy()" [value]="email()" (input)="email.set($any($event.target).value)" /></label>
            <label class="field">Office phone<input type="tel" maxlength="30" autocomplete="off" [disabled]="busy()" [value]="phone()" (input)="phone.set($any($event.target).value)" /></label>
          </div>
          <label class="field check"><input type="checkbox" [checked]="on()" [disabled]="busy() || (!filled() && !on())" (change)="on.set($any($event.target).checked)" /><span>Let residents send privacy requests from the app</span></label>
          @if (!filled()) { <span class="muted">${NEED_THREE}</span> }
          @for (w of wrong(); track w) { <p class="note bad" role="status">{{ w }}</p> }
          @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
          <div class="wrap acts">
            <button type="button" class="btn primary" [disabled]="busy() || wrong().length > 0 || (on() && !filled())" (click)="save(s)">{{ busy() ? 'Saving…' : 'Save' }}</button>
            <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(false)">Cancel</button>
          </div>
        } @else {
          <dl class="three">
            <div><dt>Officer's name</dt><dd [class.unset]="!s.officer_name">{{ s.officer_name || 'Not set' }}</dd></div>
            <div><dt>Office e-mail</dt><dd [class.unset]="!s.office_email">{{ s.office_email || 'Not set' }}</dd></div>
            <div><dt>Office phone</dt><dd [class.unset]="!s.office_phone">{{ s.office_phone || 'Not set' }}</dd></div>
          </dl>
          <p class="state">{{ s.in_app_requests ? 'Residents can send privacy requests from the app.' : 'Residents cannot send privacy requests from the app yet. The app tells them to write by e-mail.' }}</p>
          @if (!s.can_edit) { <p class="muted">Only the Super Admin can change this.</p> }
        }
      </div>
      @if (asking()) {
        <app-confirm-dialog [title]="on() ? 'Turn on privacy requests' : 'Turn off privacy requests'" [confirmLabel]="on() ? 'Turn on' : 'Turn off'" [busy]="busy()" (confirm)="send(s)" (cancel)="asking.set(false)">
          @if (on()) { <p>Residents will see this officer's name, e-mail and phone, and can ask for a copy, a correction or deletion of their data.</p> }
          @else { <p>The app goes back to e-mail only. Requests already sent stay here.</p> }
        </app-confirm-dialog>
      }
    }
  `,
  styles:
    FIELD_STYLES +
    `
    :host { display: flex; flex-direction: column; gap: var(--s-3); } :host:empty { display: none; }
    .tools { display: flex; flex-direction: column; gap: var(--s-3); } .tools > .btn { align-self: flex-start; }
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .rh:focus { outline: none; }
    .three { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: var(--s-3); }
    dt { font-size: var(--fs-xs); color: var(--muted); } dd { margin: 0; color: var(--ink); overflow-wrap: anywhere; } dd.unset { color: var(--slate); }
    .state { font-size: var(--fs-sm); color: var(--text); }
    .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); gap: var(--s-4); }
    .col { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    fieldset { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    legend { padding: 0 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .acts { gap: var(--s-2); }
    .found { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .found button { width: 100%; min-height: var(--ctl); display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-sm); text-align: left; cursor: pointer; }
    .found button:hover { background: var(--brand-50); }
    .chosen { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--ink); }
    .rt { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; } b { font-weight: 500; }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }`,
})
export class PrivacyTools {
  private static n = 0;
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly id = 'privacy-tools-' + ++PrivacyTools.n;
  /** A request to open in the list: the one just recorded, or the open one that stopped it. */
  readonly opened = output<string>();

  protected readonly types = [
    { value: 'access', label: 'Copy of their data' },
    { value: 'correct', label: 'Correct their data' },
    { value: 'delete', label: 'Delete their account and data' },
  ] as const;
  protected readonly ways = [
    { value: 'email', label: 'By e-mail' },
    { value: 'counter', label: 'At the counter' },
  ] as const;

  protected readonly settings = signal<PrivacySettings | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  // The officer's details.
  protected readonly editing = signal(false);
  protected readonly asking = signal(false);
  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly phone = signal('');
  protected readonly on = signal(false);
  protected readonly problem = signal('');
  protected readonly filled = computed(() => [this.name(), this.email(), this.phone()].every((v) => !!v.trim()));
  protected readonly wrong = computed(() => {
    const name = this.name().trim(),
      email = this.email().trim(),
      phone = this.phone().trim();
    return [
      name.length === 1 ? "Officer's name: write at least 2 letters." : '',
      email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Office e-mail: write the whole address, with the @.' : '',
      phone && !/^[\d\s+()-]{7,30}$/.test(phone) ? 'Office phone: use 7 to 30 digits, spaces, +, - or ().' : '',
    ].filter(Boolean);
  });

  // Recording a request.
  readonly canRecord = computed(() => !!this.settings() && can(this.access.current(), 'support', 'Privacy requests', 'Reply'));
  protected readonly recording = signal(false);
  protected readonly q = signal('');
  protected readonly found = signal<FoundResident[] | null>(null);
  protected readonly searching = signal(false);
  protected readonly searchProblem = signal('');
  protected readonly resident = signal<FoundResident | null>(null);
  protected readonly type = signal<'access' | 'correct' | 'delete' | null>(null);
  protected readonly via = signal<'email' | 'counter' | null>(null);
  protected readonly details = signal('');
  protected readonly recordProblem = signal('');
  /** The open request of the same kind the server named when it refused a second one. */
  protected readonly openId = signal('');
  protected readonly search = searchAsYouType((v) => void this.find(v));
  protected readonly missing = computed(() =>
    [
      this.resident() ? '' : 'Resident',
      this.type() ? '' : 'What they ask for',
      this.type() === 'correct' && this.details().trim().length < 10 ? 'What is wrong' : '',
      this.via() ? '' : 'How it was received',
    ].filter(Boolean),
  );
  /** Reads are numbered, so an older answer never replaces a newer one. */
  private reads = 0;
  private finds = 0;

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => {
        // Another person (View as): nothing typed or found for the one before stays on screen.
        this.settings.set(null);
        this.recording.set(false);
        void this.load();
      });
    });
  }

  async load() {
    const n = ++this.reads;
    this.error.set('');
    this.editing.set(false);
    try {
      const s = await this.api.get<PrivacySettings>('/staff/privacy-settings');
      if (n === this.reads) this.settings.set(s);
    } catch (e) {
      if (n !== this.reads) return;
      this.settings.set(null);
      // 404: an older server without these settings.
      if (!(e instanceof ApiError && e.status === 404)) this.error.set(describeError(e));
    }
  }

  protected edit(s: PrivacySettings) {
    this.name.set(s.officer_name ?? '');
    this.email.set(s.office_email ?? '');
    this.phone.set(s.office_phone ?? '');
    this.on.set(s.in_app_requests);
    this.problem.set('');
    this.editing.set(true);
  }
  /** Turning the switch on or off is asked first; the officer's details alone are saved at once. */
  protected save(s: PrivacySettings) {
    this.problem.set('');
    if (this.on() !== s.in_app_requests) this.asking.set(true);
    else void this.send(s);
  }
  protected async send(s: PrivacySettings) {
    if (this.busy()) return;
    const n = this.reads;
    this.busy.set(true);
    try {
      const saved = await this.api.put<PrivacySettings>('/staff/privacy-settings', {
        officer_name: this.name().trim() || null,
        office_email: this.email().trim() || null,
        office_phone: this.phone().trim() || null,
        in_app_requests: this.on(),
        expected_version: s.version,
      });
      if (n !== this.reads) return;
      this.settings.set(saved);
      this.editing.set(false);
      this.toasts.success('Privacy settings saved.');
    } catch (e) {
      if (n !== this.reads) return;
      if (isVersionConflict(e)) await this.showTheirs();
      else
        this.problem.set(
          describeError(e, { '/officer_name': "Officer's name", '/office_email': 'Office e-mail', '/office_phone': 'Office phone' }),
        );
    } finally {
      this.asking.set(false);
      this.busy.set(false);
    }
  }
  /** Someone else saved first: what they saved is said, and what was typed stays in the boxes. */
  private async showTheirs() {
    try {
      const now = await this.api.get<PrivacySettings>('/staff/privacy-settings');
      this.settings.set(now);
      const said = [now.officer_name, now.office_email, now.office_phone].map((v) => v || 'Not set').join(', ');
      this.problem.set(
        `Someone else changed these settings. They now say: ${said}, and requests from the app are ${now.in_app_requests ? 'on' : 'off'}. Check what you typed, then save again.`,
      );
    } catch (e) {
      this.problem.set('Someone else changed these settings, and they could not be read again. ' + describeError(e));
    }
  }

  /** Cancel: typed details are not thrown away without asking. */
  protected closeRecord() {
    if (!this.details().trim() || confirm('Close and discard what you typed?')) this.recording.set(false);
  }
  /** Opens the form empty, with the focus on its title. */
  start() {
    if (!this.canRecord()) return;
    // Pressed again while the form is open: what was typed stays, and the focus goes back to it.
    if (!this.recording()) {
      this.unpick();
      this.type.set(null);
      this.via.set(null);
      this.details.set('');
      this.recordProblem.set('');
      this.openId.set('');
      this.recording.set(true);
    }
    this.focus('.rh');
  }
  /** What was pressed goes away with the change, so the keyboard goes on from what took its place. */
  protected focus(sel: string) {
    afterNextRender(() => this.host.querySelector<HTMLElement>(sel)?.focus(), { injector: this.injector });
  }
  protected unpick() {
    this.resident.set(null);
    this.typed('');
    this.search.now('');
  }
  protected typed(v: string) {
    this.q.set(v);
    this.searchProblem.set('');
    this.found.set(null);
    this.search.typed(v);
  }
  private async find(v: string) {
    const n = ++this.finds;
    const q = v.trim();
    this.found.set(null);
    this.searchProblem.set('');
    this.searching.set(q.length >= 3);
    if (q.length < 3) return;
    try {
      const r = await this.api.get<{ items: FoundResident[] }>('/staff/privacy-requests/residents', { query: { q } });
      if (n === this.finds) this.found.set(r.items);
    } catch (e) {
      if (n === this.finds) this.searchProblem.set(describeError(e));
    } finally {
      if (n === this.finds) this.searching.set(false);
    }
  }
  protected lineOf(r: FoundResident) {
    return [r.barangay, r.resident_no, r.mobile_masked].filter(Boolean).join(' · ');
  }

  protected async record() {
    const r = this.resident();
    if (!r || this.busy() || this.missing().length) return;
    const n = this.reads;
    this.busy.set(true);
    this.recordProblem.set('');
    this.openId.set('');
    try {
      const saved = await this.api.post<ContentItem>('/staff/privacy-requests', {
        resident_id: r.id,
        type: this.type(),
        details: this.details().trim(),
        received_via: this.via(),
      });
      if (n !== this.reads) return;
      this.toasts.success(`${saved['ref']} is recorded. The resident is told in the app.`);
      this.show(saved.id);
    } catch (e) {
      if (n !== this.reads) return;
      const d = e instanceof ApiError && e.code === 'PRIVACY_REQUEST_OPEN' ? ((e.details ?? {}) as { ref?: string; id?: string }) : null;
      this.recordProblem.set(
        d?.ref ? `This resident already has an open request of this kind (${d.ref}).` : describeError(e, { '/details': 'Details' }),
      );
      this.openId.set(d?.id ?? '');
    } finally {
      this.busy.set(false);
    }
  }
  protected show(id: string) {
    this.recording.set(false);
    this.opened.emit(id);
  }
}
