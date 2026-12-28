import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { IncidentRegisterApi, LegacyIncident, typeLabel } from '../../core/incident-register-api';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { ConfirmDialog } from './live-bits';
import { exactDateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { noAnswer } from '../../core/lost-answer';
import { phaseTone } from '../../core/status';
import { BackLink } from '../back-link';
import { revealAlert } from '../reveal-alert';
import { WhoCanNote } from './who-can';

/**
 * One older-app (legacy) incident report, at `/sakuna/incident-reports/<id or ref>` (Sakuna v2 §2). Reads
 * `GET /staff/incidents/:id`; the photo comes from the record's own authenticated read, never a public link.
 * Acknowledge and Close are the page's existing actions. A report already handled under Command & response opens
 * there instead (the server answers 409 COMMAND_ENDPOINT_REQUIRED; the id is the same).
 */
@Component({
  selector: 'app-live-incident-legacy',
  host: { class: 'detail' },
  imports: [WhoCanNote, BackLink, RouterLink, Icon, NotHere, ConfirmDialog],
  template: `
    <a class="back" appBackLink="/sakuna/incident-reports" #bk="back"><app-icon name="chevron" [size]="14" style="transform: rotate(180deg)" />{{ bk.label('Incident reports') }}</a>
    @if (missing()) {
      <app-not-here what="report" [why]="missing()" to="/sakuna/incident-reports" label="Back to Incident reports" />
    } @else if (loading() && !x()) {
      <p class="note" role="status">Loading the report…</p>
    } @else if (error() && !x()) {
      <p class="note bad" role="alert">{{ error() }}</p>
      <button type="button" class="btn" style="align-self: flex-start" (click)="load()">Try again</button>
    } @else if (x(); as r) {
      <section class="card stack" style="gap: var(--s-3)" aria-labelledby="leg-h">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h1 id="leg-h" class="title">{{ r.ref }} · {{ r.title || typeLabel(r.type_key) }}</h1>
          <div class="wrap" style="gap: var(--s-1)">
            <span class="pill plain tone-gold">Resident (older app)</span>
            <span [class]="'pill tone-' + phaseTone(r.status)">{{ r.status }}</span>
          </div>
        </div>
        @if (notice()) { <p class="did-note" role="status">{{ notice() }}</p> }
        @if (error() && !closing()) { <p class="note bad" role="alert" data-reveal tabindex="-1">{{ error() }}</p> }
        <dl class="facts">
          <div><dt>Type</dt><dd>{{ r.type || typeLabel(r.type_key) }}</dd></div>
          <div><dt>Reported by</dt><dd>{{ r.reporter_name || 'Not recorded' }}</dd></div>
          <div><dt>Where</dt><dd>{{ r.barangay }}{{ r.sitio ? ' · ' + r.sitio : '' }}</dd></div>
          <div><dt>Map point</dt><dd>{{ r.lat !== null && r.lng !== null ? r.lat + ', ' + r.lng + ' (as reported)' : 'Not recorded' }}</dd></div>
          <div><dt>Severity (as reported)</dt><dd>{{ r.severity ? cap(r.severity) : 'Not recorded' }}</dd></div>
          <div><dt>Office</dt><dd>{{ r.office || 'Not recorded' }}</dd></div>
          <div><dt>Received</dt><dd>{{ time(r.submitted_at) }}</dd></div>
          <div><dt>Last change</dt><dd>{{ time(r.updated_at) }}</dd></div>
        </dl>
        <div class="stack" style="gap: var(--s-1)"><span class="muted">What they said</span><p class="said">{{ r.description || 'Not recorded' }}</p></div>
      </section>

      <section class="card stack" style="gap: var(--s-2)" aria-labelledby="leg-photo">
        <h2 id="leg-photo">Photo</h2>
        @if (!r.photo_file_id) {
          <p class="muted">No photo was sent with this report.</p>
        } @else if (photoUrl(); as src) {
          <img class="photo" [src]="src" [alt]="'Photo sent with report ' + r.ref" />
        } @else if (photoError()) {
          <p class="note warn" role="status">{{ photoError() }}</p>
        } @else {
          <p class="muted" role="status">Loading the photo…</p>
        }
      </section>

      <section class="card stack" style="gap: var(--s-2)" aria-labelledby="leg-hist">
        <h2 id="leg-hist">History</h2>
        <ol class="hist">
          @for (h of r.history; track $index) {
            <li><b>{{ h.status }}</b> <span class="muted">{{ h.by }} · {{ time(h.at) }}</span>@if (h.remarks) { <span class="said">{{ h.remarks }}</span> }</li>
          }
        </ol>
      </section>

      <section class="card stack" style="gap: var(--s-2)" aria-labelledby="leg-act">
        <h2 id="leg-act">Actions</h2>
        @if (canRespond()) {
          <div class="wrap" style="gap: var(--s-2)">
            @if (r.status === 'New') { <button type="button" class="btn primary" [disabled]="busy()" (click)="acknowledge()">{{ busy() ? 'Saving…' : 'Acknowledge' }}</button> }
            @if (r.status !== 'Closed') { <button type="button" class="btn" [disabled]="busy()" (click)="ask(true)">Close</button> }
            @if (r.status === 'Closed') { <p class="muted">This report is closed.</p> }
          </div>
        } @else if (r.status === 'Closed') {
          <p class="muted">This report is closed.</p>
        } @else {
          <app-who-can tab="sakuna" item="Incident reports" action="Respond" [barangay]="r.barangay" lead="You can read this report, but not answer it." verb="acknowledge it and close it" orElse="the MDRRMO" />
        }
        @if (canCommand() && r.status !== 'Closed') {
          <p class="muted">To validate, dispatch and track a response, adopt this report into Command & response from its queue.
            <a routerLink="/sakuna/command-and-response/queue">Open the Command & response queue</a></p>
        }
      </section>

      @if (closing()) {
        <app-confirm-dialog title="Close this report?" confirmLabel="Close" [busy]="busy()" [disabled]="remarks().trim().length < 5" (confirm)="close()" (cancel)="ask(false)">
          <p>Say what was done, so the resident and the next shift can see it.</p>
          <label class="field">What was done<span class="req-mark" aria-hidden="true">*</span><textarea aria-required="true" rows="3" maxlength="1000" [value]="remarks()" (input)="remarks.set($any($event.target).value)"></textarea></label>
          @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
        </app-confirm-dialog>
      }
    }
  `,
  styles: `
    :host { min-width: 0; }
    .title { font-size: var(--fs-xl); font-weight: 600; overflow-wrap: anywhere; }
    .said { margin: 0; font-size: var(--fs-md); white-space: pre-line; overflow-wrap: anywhere; }
    .photo { max-width: 100%; max-height: 420px; border-radius: var(--r-md); border: 1px solid var(--line); object-fit: contain; align-self: flex-start; }
    .hist { margin: 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); }
    .hist li { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-1) var(--s-2); }
    .hist .said { flex-basis: 100%; font-size: var(--fs-sm); }
  `,
})
export class LiveIncidentLegacy {
  private readonly api = inject(IncidentRegisterApi);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  readonly typeLabel = typeLabel;
  readonly phaseTone = phaseTone;
  readonly time = exactDateTime;
  readonly cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  readonly x = signal<LegacyIncident | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly missing = signal('');
  readonly photoUrl = signal<string | null>(null);
  readonly photoError = signal('');
  readonly closing = signal(false);
  readonly remarks = signal('');
  readonly canRespond = computed(() => can(this.access.current(), 'sakuna', 'Incident reports', 'Respond'));
  readonly canCommand = computed(() => canOpenSub(this.access.current(), 'sakuna', 'command-and-response'));
  private epoch = 0;
  private gone = false;
  private abort: AbortController | null = null;

  constructor() {
    effect(() => {
      this.id();
      this.access.current();
      this.access.signedIn();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      this.epoch++;
      this.abort?.abort();
      this.dropPhoto();
    });
  }

  private dropPhoto() {
    const u = this.photoUrl();
    if (u) URL.revokeObjectURL(u);
    this.photoUrl.set(null);
    this.photoError.set('');
  }

  async load(keepNotice = false) {
    const id = this.id();
    this.epoch++;
    this.abort?.abort();
    const epoch = this.epoch,
      owner = this.access.current();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && owner === this.access.current();
    this.error.set('');
    this.missing.set('');
    if (!keepNotice) this.notice.set('');
    this.loading.set(true);
    try {
      const r = await this.api.legacy(id, abort.signal);
      if (!current()) return;
      const photoChanged = r.photo_file_id !== this.x()?.photo_file_id || r.id !== this.x()?.id;
      this.x.set(r);
      if (photoChanged) {
        this.dropPhoto();
        if (r.photo_file_id) void this.loadPhoto(r.id, epoch, abort.signal);
      }
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      if (e instanceof ApiError && e.code === 'COMMAND_ENDPOINT_REQUIRED') {
        // Handled under Command & response: open the case there (same id). A ref (from a work-queue `?open=<ref>` link) is
        // looked up in the register first, so the person lands on the case, not on a message (QA F-a).
        const target = this.x()?.id ?? id;
        if (/^[0-9a-f-]{36}$/i.test(target)) {
          void this.router.navigate(['/sakuna/command-and-response/incident', target], { replaceUrl: true });
          return;
        }
        const caseId = await this.caseForRef(target, abort.signal);
        if (!current()) return;
        if (caseId) {
          void this.router.navigate(['/sakuna/command-and-response/incident', caseId], { replaceUrl: true });
          return;
        }
        this.x.set(null);
        this.missing.set(
          'This report is handled under Command & response, and your access does not include it there. Open it from the Incident reports list.',
        );
      } else if (e instanceof ApiError && e.status === 404) {
        this.x.set(null);
        this.missing.set('There is no such report, or it was removed.');
      } else if (e instanceof ApiError && e.status === 403) {
        this.x.set(null);
        this.dropPhoto();
        this.missing.set('It is outside your barangays, or your access does not include Incident reports.');
      } else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  /** The command case id of a ref, from the register (searched by ref over all dates); null when the person cannot see it. */
  private async caseForRef(ref: string, signal: AbortSignal): Promise<string | null> {
    // The server's last 90 days first; an older ref is then looked for over all dates.
    for (const range of [{}, { from: '2000-01-01' }]) {
      try {
        const page = await this.api.list({ q: ref, ...range }, null, 5, signal);
        const hit = page.items.find((i) => i.kind === 'command' && i.ref === ref);
        if (hit && /^[0-9a-f-]{36}$/i.test(hit.id)) return hit.id;
      } catch {
        if (signal.aborted) return null;
      }
    }
    return null;
  }

  private async loadPhoto(id: string, epoch: number, signal: AbortSignal) {
    try {
      const blob = await this.api.legacyPhoto(id, signal);
      if (epoch !== this.epoch) return;
      if (!/^image\//.test(blob.type)) {
        this.photoError.set('The photo file is not a picture the portal can show.');
        return;
      }
      this.photoUrl.set(URL.createObjectURL(blob));
    } catch (e) {
      if (epoch !== this.epoch || signal.aborted) return;
      const code = e instanceof ApiError ? e.code : '';
      this.photoError.set(
        code === 'NO_PHOTO'
          ? 'No photo was sent with this report.'
          : code === 'EVIDENCE_UNAVAILABLE'
            ? 'The photo file is not available on the server.'
            : 'The photo could not be loaded. ' + describeError(e),
      );
    }
  }

  /** Opens the "Close this report?" window, or leaves it. A refusal belongs to the try before. */
  ask(open: boolean) {
    this.error.set('');
    this.closing.set(open);
  }
  async acknowledge() {
    await this.move({ to: 'Acknowledged' }, 'Acknowledged. The resident sees that the LGU is on it.');
  }
  async close() {
    const remarks = this.remarks().trim();
    if (remarks.length < 5) return;
    await this.move({ to: 'Closed', remarks }, 'The report is closed.');
  }
  private async move(body: { to: 'Acknowledged' | 'Closed'; remarks?: string }, done: string) {
    const r = this.x();
    if (!r || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const next = await this.api.transition(r.id, { ...body, version: r.version });
      this.x.set(next);
      this.notice.set(done);
      this.toasts.success('Incident report ' + next.ref + ' moved to ' + next.status + '.');
      this.closing.set(false);
      this.remarks.set('');
    } catch (e) {
      if (this.gone) {
        // The page was left before the answer came: a toast says it.
        this.toasts.error(
          'Incident report ' +
            r.ref +
            (noAnswer(e)
              ? ': we don’t know if the change was saved. Open it again and check.'
              : ': the change was not saved. ' + describeError(e)),
        );
        return;
      }
      if (e instanceof ApiError && e.status === 409) {
        this.closing.set(false);
        await this.load(true);
        this.error.set('Someone else changed this report while you were looking. It has been reloaded; check it and try again.');
      } else this.error.set(describeError(e));
      // Said in the window while it is open; else at the top of the page, far above the buttons.
      if (!this.closing()) revealAlert(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }
}
