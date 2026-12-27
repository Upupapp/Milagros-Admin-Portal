import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { SAMPLE_SUFFIX, ServiceDefinition, ServiceDetail, ServicesApi, isConflict, readFee, sampleOnce } from '../../core/services-api';
import { placeholderDate, fmtDate } from '../../core/dates';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { ConfirmDialog } from './live-bits';
import { ServiceTargets } from './service-targets';
import { Router } from '@angular/router';
import { dokyuAdmin, switchedOff } from '../../core/dokyu-scope';
import { Toasts } from '../../core/toast';
import { serviceStatus } from '../../core/status';
import { BackLink } from '../back-link';

/** D11: switching a Dokyu service back on is the Super Admin's, so whoever switches it off reads it first. */
const ON_AGAIN = 'Only a Super Admin can switch it on again.';
type Move = 'publish' | 'pause' | 'resume' | 'archive' | 'restore';
const MOVE_COPY: Record<Move, { label: string; title: string; body: string; done: string }> = {
  publish: {
    label: 'Publish the draft',
    title: 'Publish the draft?',
    body: 'Residents get the new version in the app straight away. Requests already filed keep the version they started with.',
    done: 'Published. Residents now see the new version.',
  },
  pause: {
    label: 'Pause new requests',
    title: 'Pause new requests?',
    body: "The app shows it as closed and takes no new requests. Requests already filed carry on as usual. If it gives relief packs, those can't be approved or handed out until it is resumed.",
    done: 'Paused. The app no longer takes new requests for it.',
  },
  resume: {
    label: 'Resume',
    title: 'Resume new requests?',
    body: 'Residents can request it in the app again.',
    done: 'Resumed. Residents can request it again.',
  },
  archive: {
    label: 'Archive',
    title: 'Archive it?',
    body: "It leaves the app. Requests already filed carry on and stay in the queue. If it gives relief packs, those can't be approved or handed out. It can be restored later.",
    done: 'Archived. It is no longer in the app.',
  },
  restore: { label: 'Restore', title: 'Restore it?', body: 'It comes back to the app as open.', done: 'Restored. It is back in the app.' },
};
const AVAILABLE: Record<string, Move[]> = {
  Published: ['pause', 'archive'],
  Paused: ['resume', 'archive'],
  Archived: ['restore'],
  Draft: [],
};

/** One service or program from the server (API mode): what residents see, the pending draft, versions, and status moves. */
@Component({
  selector: 'app-live-service-page',
  host: { class: 'detail' },
  imports: [BackLink, RouterLink, Icon, NotHere, ConfirmDialog, ServiceTargets],
  template: `
    @if (missing()) {
      <app-not-here what="service" [why]="missing()" [to]="listUrl()" label="Back to the catalog" />
    } @else if (!s()) {
      @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
      @else { <p class="note" role="status" aria-live="polite">Loading the service…</p> }
    } @else {
      @let d = s()!;
      @let def = shown()!;
      <a class="back" [appBackLink]="listUrl()" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label(d.kind === 'tulong' ? 'Programs' : 'Services') }}</a>
      <section class="banner rise">
        <span class="chip"><app-icon [name]="d.kind === 'tulong' ? 'heart' : 'doc'" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ def.name }}</h1>
          <p>{{ def.group }} · {{ def.office }} · {{ d.published_version ? 'published' : 'not published yet' }}{{ d.draft_version ? ' · draft saved' : '' }}</p>
        </div>
        <span [class]="'pill tone-' + status()[1]">{{ status()[0] }}</span>
      </section>
      @if (d.kind === 'dokyu' && off()) { <div class="note" role="status">Switched off: not in the app and closed to new requests. Its history is kept, and requests already filed stay in the queue.@if (!mayMove('restore')) { {{ ON_AGAIN }} }</div> }
      @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
      @if (problem()) { <div class="note bad" role="alert">{{ problem() }}</div> }
      @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }

      <div class="wrap" style="gap: var(--s-3); align-items: stretch">
        @if (editing()) {
          <section class="card stack" style="flex: 999 1 480px; min-width: 0; gap: var(--s-3)" aria-labelledby="ed-h">
            <h2 id="ed-h">Edit the draft</h2>
            <p class="muted">Residents keep the live version until you publish the draft.</p>
            <label class="field">Description<textarea rows="3" [value]="f.description()" (input)="f.description.set($any($event.target).value)" [attr.aria-describedby]="f.description().trim() ? null : 'desc-h'"></textarea></label>
            @if (!f.description().trim()) { <p class="muted" id="desc-h">There is no description. Residents see none in the app until you publish one.</p> }
            @if (d.kind === 'dokyu') {
              <label class="field">Fee shown to residents<input type="text" [value]="f.fee()" (input)="f.fee.set($any($event.target).value)" placeholder="₱50.00" [attr.aria-invalid]="fee() === null ? 'true' : null" aria-describedby="fee-h" /></label>
              @if (fee() === null) { <p class="note bad" id="fee-h" role="alert">{{ FEE_HELP }}</p> }
              @else { <p class="muted" id="fee-h">{{ FEE_HELP }}@if (fee() !== f.fee().trim()) { Residents will see: {{ fee() }}. }</p> }
            }
            <label class="field">Processing time<input type="text" [value]="f.days()" (input)="f.days.set($any($event.target).value)" placeholder="1-2 working days" /></label>
            <label class="field">Requirements, one per line<textarea rows="5" [value]="f.requirements()" (input)="f.requirements.set($any($event.target).value)"></textarea></label>
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn primary" [disabled]="busy() || (d.kind === 'dokyu' && fee() === null)" (click)="saveDraft()">{{ busy() ? 'Saving…' : 'Save the draft' }}</button>
              <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(false)">Cancel</button>
            </div>
          </section>
        } @else {
          <section class="card stack" style="flex: 999 1 480px; min-width: 0; gap: var(--s-3)" aria-labelledby="sv-h">
            <h2 id="sv-h">{{ d.draft && !d.live ? 'The draft' : 'What residents see' }}</h2>
            @if (def.description?.trim()) { <p>{{ def.description }}</p> } @else { <p class="muted">No description.</p> }
            <dl class="facts">
              <div><dt>Fee</dt><dd>{{ asSample(def.fee) }}</dd></div>
              <div><dt>Processing time</dt><dd>{{ asSample(def.days) }}</dd></div>
              <div><dt>Handled by</dt><dd>{{ def.handledBy === 'barangay' ? 'Barangay hall' : def.office }}</dd></div>
              @if (def.payment?.required) { <div><dt>Payment</dt><dd>{{ def.payment?.methods?.join(', ') }}</dd></div> }
            </dl>
            <h3 style="font-size: var(--fs-md); font-weight: 600">Requirements</h3>
            @if (def.requirements.length) {
              <ul class="plain reqs">@for (q of def.requirements; track q) { <li>{{ q }}{{ d.optional_requirements.includes(q) ? ' (Optional)' : '' }}</li> }</ul>
            } @else { <p class="muted">No attachments needed.</p> }
            @if (def.process?.length) {
              <h3 style="font-size: var(--fs-md); font-weight: 600">Steps</h3>
              <ol class="plain reqs">@for (p of def.process; track $index) { <li>{{ p }}</li> }</ol>
            }
            @if (d.draft && d.live) { <p class="note">A draft is saved and not yet published.</p> }
          </section>
        }
        <!-- No dead space (Ella, 27 Dec 2026): over the whole width, the buttons in one row and the history beside its heading. -->
        <section class="card stack" style="flex: 1 1 100%; gap: var(--s-3)" aria-labelledby="act-h">
          <h2 id="act-h">Actions</h2>
          <div class="wrap acts">
          @if (canFile()) { <a class="btn primary" [routerLink]="['/services', d.key, 'new-request']">New walk-in request</a> }
          @if (d.can_manage) {
            @if (d.status !== 'Archived' && !editing()) { <button type="button" class="btn" [disabled]="busy()" (click)="edit()">{{ d.draft ? 'Edit the draft' : 'Edit as a new draft' }}</button> }
            @if (d.draft_version && mayMove('publish')) { <button type="button" class="btn" [disabled]="busy()" (click)="ask.set('publish')">{{ moves.publish.label }}</button> }
            @for (m of available(); track m) { @if (mayMove(m)) { <button type="button" class="btn" [class.danger]="m === 'archive'" [disabled]="busy()" (click)="ask.set(m)">{{ moveCopy(m).label }}</button> } }
            @if (mayCopy()) { <button type="button" class="btn" [disabled]="busy()" (click)="copy()">Copy</button> }
          } @else {
            <p class="muted">Changing it needs the Approve action on {{ d.item }}.</p>
          }
          </div>
          <h3 style="font-size: var(--fs-md); font-weight: 600">Publishing history</h3>
          <ul class="plain reqs">
            @for (v of d.versions; track v.version) { <li>{{ versionLine(v) }}</li> }
            @if (!d.versions.length) { <li class="muted">Not published yet.</li> }
          </ul>
        </section>
      </div>
      <!-- Dashboard redesign (Q-58, Q-49): the targets the overviews read, for this item's managers only. -->
      @if (d.can_manage) { <app-service-targets [key]="d.key" [kind]="d.kind" /> }
      @if (ask(); as m) {
        <app-confirm-dialog [title]="moveCopy(m).title" [confirmLabel]="moveCopy(m).label" [busy]="busy()" (confirm)="move(m)" (cancel)="ask.set(null)"><p>{{ moveCopy(m).body }}</p></app-confirm-dialog>
      }
    }
  `,
  styles: [
    `
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; background: var(--brand-50); color: var(--brand-700); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .acts { gap: var(--s-2); align-items: center; } .acts .btn { flex: 1 1 12rem; justify-content: center; }
    .plain.reqs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--s-1) var(--s-6); }
    .plain { margin: 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
  `,
  ],
})
export class LiveServicePage {
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  readonly key = toSignal(this.route.paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });
  protected readonly s = signal<ServiceDetail | null>(null);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected readonly ask = signal<Move | null>(null);
  protected readonly moves = MOVE_COPY;
  protected readonly ON_AGAIN = ON_AGAIN;
  protected readonly f = { description: signal(''), fee: signal(''), days: signal(''), requirements: signal('') };

  protected readonly FEE_HELP = 'Type an amount such as 155 or ₱155.00, Free, or Assessed by the office.';
  /** The fee as residents will read it, null when it cannot be read (D01). Text left as it was is never changed. */
  protected readonly fee = computed(() => {
    const typed = this.f.fee().trim(),
      d = this.s();
    return typed === ((d?.draft ?? d?.live)?.fee ?? '').trim() ? typed : readFee(typed);
  });

  constructor() {
    effect(() => {
      this.key();
      this.access.current();
      untracked(() => {
        this.s.set(null);
        this.editing.set(false);
        void this.load();
      });
    });
  }

  async load() {
    this.error.set('');
    this.missing.set('');
    try {
      this.s.set(await this.api.service(this.key()));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) this.missing.set('It may have been deleted, or it is outside your access.');
      else this.error.set(describeError(e));
    }
  }

  protected readonly listUrl = computed(() =>
    this.key().startsWith('tulong') || this.s()?.kind === 'tulong' ? '/tulong/programs' : '/dokyu/services-catalogue',
  );
  protected readonly shown = computed<ServiceDefinition | null>(() => this.s()?.live ?? this.s()?.draft ?? null);
  protected readonly status = computed(() => serviceStatus(this.s()?.status ?? '', this.s()?.kind === 'dokyu' && this.off()));
  protected readonly off = computed(() => switchedOff(this.s()));
  protected readonly isAdmin = computed(() => dokyuAdmin(this.access.current()));
  /** DOKYU-TWO-SERVICES and QA6-02: publishing follows the server's can_publish; switching back on is the Super Admin's. */
  protected mayMove(m: Move): boolean {
    const d = this.s();
    // The server's own answer wins when it sends one (BE 741d71e); otherwise the Super Admin rule.
    if (m === 'publish' && typeof d?.can_publish === 'boolean') return d.can_publish;
    if (m === 'restore' && typeof d?.can_restore === 'boolean') return d.can_restore;
    return d?.kind !== 'dokyu' || this.isAdmin() || (m !== 'publish' && m !== 'restore');
  }
  protected mayCopy(): boolean {
    const d = this.s();
    return d?.kind === 'dokyu' && (typeof d.can_copy === 'boolean' ? d.can_copy : this.isAdmin());
  }
  /** Dokyu calls archiving "switching off" (Kim's words). */
  protected moveCopy(m: Move) {
    if (this.s()?.kind !== 'dokyu') return MOVE_COPY[m];
    if (m === 'pause')
      return {
        ...MOVE_COPY.pause,
        body: 'The app shows it as closed and takes no new requests. Requests already filed carry on as usual.',
      };
    if (m === 'archive')
      return {
        label: 'Switch off',
        title: 'Switch it off?',
        body: 'It leaves the app and takes no new requests. Its history is kept, and requests already filed stay in the queue. ' + ON_AGAIN,
        done: 'Switched off. It is no longer in the app.',
      };
    if (m === 'restore')
      return {
        label: 'Switch back on',
        title: 'Switch it back on?',
        body: 'It comes back to the app as open.',
        done: 'Switched back on. It is back in the app.',
      };
    return MOVE_COPY[m];
  }
  private readonly router = inject(Router);
  /** A draft copy to start a new Dokyu service from (Super Admin only; the server checks again). */
  protected async copy() {
    const d = this.s();
    if (!d || !this.mayCopy()) return;
    this.busy.set(true);
    this.problem.set('');
    this.notice.set('');
    try {
      const c = await this.api.copy(d.key);
      void this.router.navigate(['/services', c.key]);
    } catch (e) {
      this.problem.set(publishProblem(e));
    } finally {
      this.busy.set(false);
    }
  }
  protected readonly available = computed(() => AVAILABLE[this.s()?.status ?? ''] ?? []);
  /** A walk-in needs an open service and Process on its item (the server checks again). */
  protected readonly canFile = computed(() => {
    const d = this.s();
    const me = this.access.current();
    return !!d && !!me && d.status === 'Published' && can(me, d.kind, d.item, 'Process');
  });

  protected edit() {
    const base = this.s()?.draft ?? this.s()?.live;
    if (!base) return;
    this.f.description.set(base.description ?? '');
    this.f.fee.set(base.fee ?? '');
    this.f.days.set(base.days ?? '');
    this.f.requirements.set((base.requirements ?? []).join('\n'));
    this.notice.set('');
    this.problem.set('');
    this.editing.set(true);
  }

  protected async saveDraft() {
    const d = this.s();
    const base = d?.draft ?? d?.live;
    const fee = this.fee();
    if (!d || !base || (d.kind === 'dokyu' && fee === null)) return;
    const requirements = this.f
      .requirements()
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    const def: ServiceDefinition = {
      ...base,
      description: this.f.description().trim(),
      // The server keeps the amount to pay (`payment.amount`) equal to this fee; it refuses other changes from a manager.
      fee: d.kind === 'dokyu' ? fee! : base.fee,
      days: this.f.days().trim(),
      requirements,
    };
    await this.run(
      () =>
        this.api.saveDraft(
          d.key,
          def,
          d.optional_requirements.filter((q) => requirements.includes(q)),
          d.version,
        ),
      'Draft saved. Residents keep the live version until you publish it.',
      () => this.editing.set(false),
    );
  }

  protected async move(m: Move) {
    const d = this.s();
    if (d && this.mayMove(m))
      await this.run(
        () => this.api.move(d.key, m, d.version),
        this.moveCopy(m).done,
        () => this.ask.set(null),
      );
  }

  private async run(write: () => Promise<ServiceDetail>, done: string, after: () => void) {
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    try {
      this.s.set(await write());
      after();
      this.notice.set(done);
      this.toasts.success(done);
    } catch (e) {
      this.ask.set(null);
      if (isConflict(e)) {
        // Someone else saved first: show their version and the yellow warning; the editor stays closed.
        this.editing.set(false);
        await this.load();
        this.conflict.set(
          'Someone else changed this service while you had it open. It has been reloaded with their changes; check it and make your change again.',
        );
      } else this.problem.set(publishProblem(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected date = fmtDate;
  /**
   * A switched-back-on Dokyu service (`sample_values`) shows its fee and processing time as samples until it is published
   * again, as the app does ("₱50.00 · Sample: confirm with the office"). Text already marked is shown as it is.
   */
  protected asSample(text: string) {
    const d = this.s();
    return d?.kind === 'dokyu' && d.sample_values && text && !/sample/i.test(text) ? text + SAMPLE_SUFFIX : sampleOnce(text);
  }
  /** "Published 12 Nov 2026 by …"; a version from the starting catalogue has no real date, so it reads "In the starting list". */
  protected versionLine(v: ServiceDetail['versions'][number]) {
    if (!v.published_at) return 'Not published';
    if (placeholderDate(v.published_at))
      return v.published_by && v.published_by !== 'Seed' ? 'Published by ' + v.published_by : 'In the starting list';
    return 'Published ' + this.date(v.published_at) + (v.published_by ? ' by ' + v.published_by : '');
  }
}

/** A failed catalogue write, with the server's list of what to fix before publishing. */
export function publishProblem(e: unknown): string {
  if (e instanceof ApiError && (e.code === 'PUBLISH_ISSUES' || e.code === 'INVALID_DEFINITION')) {
    const d = e.details as { issues?: unknown[] } | undefined;
    const issues = (d?.issues ?? []).map((x) => (typeof x === 'string' ? x : ((x as { message?: string })?.message ?? ''))).filter(Boolean);
    return 'Fix these first: ' + (issues.length ? issues.join('; ') : e.serverMessage) + '.';
  }
  // QA6-02: a manager publishing a change only the Super Admin may publish; the server's message names the fields.
  if (e instanceof ApiError && e.code === 'SUPER_ADMIN_ONLY' && e.serverMessage) return e.serverMessage.replace(/\.?$/, '.');
  if (
    e instanceof ApiError &&
    ['NAME_TAKEN', 'INVALID_SERVICE_STATUS', 'NOTHING_TO_PUBLISH', 'TULONG_NO_FEE', 'UNKNOWN_REQUIREMENT'].includes(e.code)
  )
    return e.serverMessage.replace(/\.?$/, '.');
  return describeError(e);
}
