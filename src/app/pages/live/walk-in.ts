import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub, canRecordPayment } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { dateTime } from '../../core/dates';
import { noAnswer } from '../../core/lost-answer';
import { ResidentRow, ResidentsApi } from '../../core/residents-api';
import { FormField, isVisible } from '../../core/service-def';
import {
  OR_HINT,
  OR_NUMBER,
  RequestDetail,
  RequestRow,
  ServiceDetail,
  ServicesApi,
  feeIsSet,
  orNumberOk,
  orUsedText,
} from '../../core/services-api';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { requirementKind } from '../request-requirements';
import { requestError } from './request-page';
import { Toasts } from '../../core/toast';
import { BackLink } from '../back-link';

/**
 * Files a request for a verified resident at the counter (API mode), with the service's own form from the server.
 * The server checks the form, window and eligibility exactly as for the app, and answers with the new request. It files
 * every press as a new request, so nothing here may send the same one twice (desk check B3, 25 Dec 2026).
 */
@Component({
  selector: 'app-live-walk-in',
  host: { class: 'detail' },
  imports: [BackLink, RouterLink, Icon, NotHere],
  template: `
    @if (missing() && !filed()) {
      <app-not-here what="service" [why]="missing()" to="/dokyu/services-catalogue" label="Back to the catalog" />
    } @else if (!s()) {
      @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
      @else { <p class="note" role="status" aria-live="polite">Loading the form…</p> }
    } @else {
      @let d = s()!;
      @let def = d.live!;
      <a class="back" [appBackLink]="backUrl()" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label(hasCatalogue() ? def.name : d.kind === 'tulong' ? 'Applications' : 'Request queue') }}</a>
      <section class="banner rise">
        <span class="chip"><app-icon [name]="d.kind === 'tulong' ? 'heart' : 'doc'" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>New walk-in request: {{ def.name }}</h1>
          <p>For a resident at the counter.</p>
        </div>
      </section>
      @if (filed(); as made) {
        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="wd-h">
          <h2 id="wd-h">{{ what(made) }} {{ made.reference_no }} is filed</h2>
          <p role="status">It is saved for {{ made.applicant_name }}{{ made.paid ? ', with the payment' : '' }}. {{ opening() ? 'Opening it…' : 'Open it to go on. Don’t file it again.' }}</p>
          <div class="wrap"><a class="btn primary" [routerLink]="['/requests', made.kind, made.id]">Open the {{ what(made).toLowerCase() }}</a></div>
        </section>
      } @else if (!canFile()) {
        <p class="card muted">{{ d.status !== 'Published' ? 'This service is not taking requests right now.' : 'You can view this service, but your access does not include: Process.' }}</p>
      } @else {
        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="wr-h">
          <h2 id="wr-h">Resident</h2>
          @if (resident(); as r) {
            <div class="wrap" style="gap: var(--s-2); align-items: center; justify-content: space-between">
              <span><b style="font-weight: 600">{{ r.name }}</b> · {{ r.residentNo }} · Brgy. {{ r.barangay }}</span>
              @if (!unsure()) { <button type="button" class="btn small" (click)="resident.set(null)">Change</button> }
            </div>
          } @else {
            <label class="field">Find a verified resident<input type="search" [value]="q()" (input)="find($any($event.target).value)" placeholder="Name or resident number" /></label>
            @if (searching()) { <p class="muted" role="status">Searching…</p> }
            @else if (q().trim().length >= 2 && !found().length) { <p class="muted" role="status">No verified resident in your barangays matches.</p> }
            <ul class="pick">@for (r of found(); track r.id) { <li><button type="button" class="btn small" (click)="resident.set(r)">{{ r.name }} · {{ r.residentNo }} · Brgy. {{ r.barangay }}</button></li> }</ul>
            <p class="muted">Only verified residents in your barangays can be filed for.</p>
          }
        </section>
        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="wf-h">
          <h2 id="wf-h">Request details</h2>
          @if (!formAsksPurpose() && asksRecord()) { <label class="field">Purpose, and whose record it is (full name, date and place)<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" maxlength="500" [value]="purpose()" (input)="setPurpose($any($event.target).value)" placeholder="For work. Record of: name, date, place" /></label> }
          @else if (!formAsksPurpose()) { <label class="field">Notes for this request (Optional)<input type="text" [value]="purpose()" (input)="purpose.set($any($event.target).value)" /></label> }
          @for (st of def.formSpec?.steps ?? []; track $index) {
            @if (st.label) { <h3 style="font-size: var(--fs-md); font-weight: 600">{{ st.label }}</h3> }
            <div class="grid">
              @for (f of shownFields(st.fields); track f.key) {
                <label class="field" [class.wide]="f.type === 'textarea'"><span>{{ f.label }}@if (f.required) {<span class="req-mark" aria-hidden="true">*</span>}</span>
                  @switch (f.type) {
                    @case ('textarea') { <textarea rows="3" [attr.aria-required]="f.required ? 'true' : null" [value]="text(f.key)" (input)="set(f.key, $any($event.target).value)"></textarea> }
                    @case ('select') { <select [attr.aria-required]="f.required ? 'true' : null" (change)="set(f.key, $any($event.target).value)"><option value="">Choose one</option>@for (o of f.options ?? []; track o) { <option [value]="o" [selected]="answers()[f.key] === o">{{ o }}</option> }</select> }
                    @case ('multiselect') { <span class="checks">@for (o of f.options ?? []; track o) { <label><input type="checkbox" [checked]="has(f.key, o)" (change)="toggle(f.key, o)" /> {{ o }}</label> }</span> }
                    @case ('checkbox') { <span class="checks"><label><input type="checkbox" [checked]="answers()[f.key] === true" (change)="set(f.key, $any($event.target).checked)" /> Yes</label></span> }
                    @default { <input [type]="f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'" [attr.aria-required]="f.required ? 'true' : null" [value]="text(f.key)" (input)="set(f.key, $any($event.target).value)" /> }
                  }
                  @if (fieldErrors()[f.key]) { <span class="err">{{ fieldErrors()[f.key] }}</span> }
                </label>
              }
            </div>
          }
        </section>
        <section class="card stack" style="gap: var(--s-2)" aria-labelledby="wq-h">
          <h2 id="wq-h">Requirements handed over</h2>
          @for (q of def.requirements; track q) { <label class="tick"><input type="checkbox" [checked]="received().includes(q)" [disabled]="recordMissing() && isRecord(q)" (change)="receive(q)" /> {{ q }}</label> }
          @if (!def.requirements.length) { <p class="muted">This service asks for no attachments.</p> }
          @if (def.payment?.required) {
            <h2 style="margin-top: var(--s-2)">Payment</h2>
            @if (!feeIsSet(def.fee)) {
              <p class="muted">The fee is set after the request is filed, so no payment is recorded here.</p>
            } @else if (!canTakeCash()) {
              <p class="muted">The fee is {{ def.fee }}. {{ def.handledBy === 'barangay' ? "The Barangay Treasurer, or the Municipal Treasurer's Office," : "The Municipal Treasurer's Office" }} records this payment at the counter.</p>
            } @else {
              <label class="tick"><input type="checkbox" [checked]="payNow()" (change)="payNow.set(!payNow())" /> The resident paid {{ def.fee }} at the counter now (cash)</label>
              @if (payNow()) {
                <label class="field">{{ OR_NUMBER.label }}<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [attr.maxlength]="OR_NUMBER.max" autocomplete="off" aria-describedby="or-hint or-used" [attr.aria-invalid]="orProblem() ? 'true' : null" [value]="orNumber()" (input)="orNumber.set($any($event.target).value); orProblem.set('')" /></label>
                @if (orProblem()) { <p class="note bad" id="or-used" role="alert">{{ orProblem() }}</p> }
                <p class="muted" id="or-hint">{{ OR_HINT }}</p>
              }
            }
          }
          <label class="field">Remarks (Optional)<textarea rows="2" [value]="remarks()" (input)="remarks.set($any($event.target).value)"></textarea></label>
          @if (unsure(); as u) {
            @if (maybe(); as rows) {
              <div class="note bad" role="alert">{{ rows.length === 1 ? u.name + ' has this request for this service. If it was filed just now, open it. If not, file it again.' : u.name + ' has these requests for this service. If one was filed just now, open it. If none was, file it again.' }}</div>
              <ul class="pick">@for (r of rows; track r.id) { <li><a class="btn small" [routerLink]="['/requests', r.kind, r.id]">{{ r.reference_no }} · filed {{ when(r.submitted_at) }} · {{ r.status }}</a></li> }</ul>
            } @else {
              <div class="note bad" role="alert">No clear answer came back, so the request for {{ u.name }} may already be filed. Check before you file it again, or there may be two{{ u.paid ? ', each with a payment' : '' }}.</div>
            }
          }
          @if (told()) { <div class="note" role="status">{{ told() }}</div> }
          @if (problem()) { <div class="note bad" role="alert">{{ problem() }}</div> }
          <div class="wrap" style="gap: var(--s-2)">
            @if (unsure() && !maybe()) { <button type="button" class="btn primary" [disabled]="busy()" (click)="check()">{{ busy() ? 'Checking…' : 'Check if it was filed' }}</button> }
            @else { <button type="button" class="btn" [class.primary]="!maybe()" [disabled]="busy() || !!needs()" [attr.aria-describedby]="needs() ? 'wi-needs' : null" (click)="file()">{{ busy() ? 'Filing…' : maybe() ? 'File it again' : 'File the request' }}</button> }
            <a class="btn" [routerLink]="backUrl()">Cancel</a>
          </div>
          @if (needs() && (!unsure() || maybe())) { <p class="fill" id="wi-needs">{{ needs() }}</p> }
        </section>
      }
    }
  `,
  styles: [
    `
    .fill { margin: 0; font-size: var(--fs-sm); color: var(--gold-800); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); } .field.wide { grid-column: 1 / -1; } .err { color: var(--rose); } .err { font-size: var(--fs-xs); }
    .checks { display: flex; flex-wrap: wrap; gap: var(--s-2); } .checks label, .tick { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--brand); }
    .pick { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; background: var(--brand-50); color: var(--brand-700); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
  ],
})
export class LiveWalkIn {
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly residents = inject(ResidentsApi);
  readonly key = toSignal(this.route.paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });
  protected readonly s = signal<ServiceDetail | null>(null);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  protected readonly problem = signal('');
  protected readonly busy = signal(false);
  protected readonly q = signal('');
  protected readonly found = signal<ResidentRow[]>([]);
  protected readonly searching = signal(false);
  protected readonly resident = signal<ResidentRow | null>(null);
  protected readonly purpose = signal('');
  protected readonly answers = signal<Record<string, unknown>>({});
  protected readonly received = signal<string[]>([]);
  protected readonly payNow = signal(false);
  /** The paper receipt's number for cash taken now (PAY-11, D07). */
  protected readonly orNumber = signal('');
  protected readonly orProblem = signal('');
  protected readonly OR_NUMBER = OR_NUMBER;
  protected readonly OR_HINT = OR_HINT;
  protected readonly feeIsSet = feeIsSet;
  protected readonly remarks = signal('');
  protected readonly fieldErrors = signal<Record<string, string>>({});
  /**
   * The request filed on this page, kept with its service: the form closes for good, so neither a second press nor the
   * quiet re-read of the service can file it, and take its payment, again.
   */
  private readonly done = signal<{ key: string; made: RequestDetail } | null>(null);
  protected readonly filed = computed(() => (this.done()?.key === this.key() ? this.done()!.made : null));
  protected readonly opening = signal(false);
  /** Filed, but no clear answer came back: who it was for. The filed requests are read before it can be sent again. */
  private readonly lost = signal<{ key: string; kind: 'dokyu' | 'tulong'; name: string; paid: boolean } | null>(null);
  protected readonly unsure = computed(() => (this.lost()?.key === this.key() ? this.lost() : null));
  /** What that list holds for the same resident and service, newest first; null until it has been read. */
  protected readonly maybe = signal<RequestRow[] | null>(null);
  protected readonly told = signal('');
  protected readonly when = dateTime;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      this.key();
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    this.error.set('');
    this.missing.set('');
    try {
      const d = await this.api.walkInService(this.key());
      if (!d.live) this.missing.set('It has not been published yet.');
      this.s.set(d);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404)
        this.missing.set('It may have been switched off or archived, or it is outside your access.');
      else this.error.set(describeError(e));
    }
  }

  /** People without the catalogue (counter staff) came from the queue and go back there. */
  protected readonly hasCatalogue = computed(() => {
    const d = this.s();
    const me = this.access.current();
    return !!d && !!me && canOpenSub(me, d.kind, d.kind === 'tulong' ? 'programs' : 'services-catalogue');
  });
  protected readonly backUrl = computed(() => {
    const d = this.s();
    if (this.hasCatalogue()) return ['/services', d!.key];
    return [d?.kind === 'tulong' ? '/tulong/applications' : '/dokyu/request-queue'];
  });

  /** The service form has its own Purpose question, so the free-text notes field is not shown. */
  protected readonly formAsksPurpose = computed(() =>
    (this.s()?.live?.formSpec?.steps ?? []).some((st) => st.fields.some((f) => f.key === 'purpose')),
  );

  /** Birth and death certificates need to know whose record it is; the app asks for it in Purpose too (D06). */
  protected isRecord = (requirement: string) => requirementKind(requirement) === 'details';
  protected readonly asksRecord = computed(() => (this.s()?.live?.requirements ?? []).some(this.isRecord));
  protected readonly recordMissing = computed(
    () => this.asksRecord() && !(this.formAsksPurpose() ? this.text('purpose') : this.purpose()).trim(),
  );
  protected setPurpose(v: string) {
    this.purpose.set(v);
    if (!v.trim()) this.received.update((r) => r.filter((q) => !this.isRecord(q)));
  }
  /** Cash is taken now only by someone who may record payments, for a fee that is set (PAY-22, X04). */
  protected readonly canTakeCash = computed(() => {
    const me = this.access.current(),
      def = this.s()?.live;
    return (
      !!me &&
      !!def &&
      !!def.payment?.required &&
      feeIsSet(def.fee) &&
      canRecordPayment(me, { handledBy: def.handledBy, barangay: this.resident()?.barangay })
    );
  });
  private readonly paysNow = computed(() => this.payNow() && this.canTakeCash());
  /** Under a grey File button: what is still missing. */
  protected readonly needs = computed(() => {
    const out = [
      ...(this.resident() ? [] : ['Resident']),
      ...(this.recordMissing() ? ['Purpose, and whose record it is'] : []),
      ...(this.paysNow() && !orNumberOk(this.orNumber()) ? [`${OR_NUMBER.label} (${OR_NUMBER.min} to ${OR_NUMBER.max} characters)`] : []),
    ];
    return out.length ? 'To file the request, fill in: ' + out.join('; ') : '';
  });

  protected readonly canFile = computed(() => {
    const d = this.s();
    const me = this.access.current();
    return !!d && !!me && d.status === 'Published' && can(me, d.kind, d.item, 'Process');
  });

  protected find(v: string) {
    this.q.set(v);
    clearTimeout(this.timer);
    const t = v.trim();
    if (t.length < 2) return this.found.set([]);
    this.timer = setTimeout(async () => {
      const mine = ++this.seq;
      this.searching.set(true);
      try {
        const p = await this.residents.residents({ q: t, status: 'Verified', limit: 10 });
        if (mine === this.seq) this.found.set(p.items.filter((r) => !r.blocked));
      } catch {
        if (mine === this.seq) this.found.set([]);
      } finally {
        if (mine === this.seq) this.searching.set(false);
      }
    }, 300);
  }

  /** derivedAge is worked out by the server from its date question, so it is not asked. */
  protected shownFields(fields: FormField[]) {
    const plain = Object.fromEntries(Object.entries(this.answers()).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v ?? '')]));
    return fields.filter((f) => f.type !== 'derivedAge' && isVisible(f, plain, fields));
  }
  protected text(k: string) {
    const v = this.answers()[k];
    return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  }
  protected set(k: string, v: unknown) {
    this.answers.update((a) => ({ ...a, [k]: v }));
    this.fieldErrors.update((e) => ({ ...e, [k]: '' }));
  }
  protected has(k: string, o: string) {
    const v = this.answers()[k];
    return Array.isArray(v) && v.includes(o);
  }
  protected toggle(k: string, o: string) {
    const v = (this.answers()[k] as string[] | undefined) ?? [];
    this.set(k, v.includes(o) ? v.filter((x) => x !== o) : [...v, o]);
  }
  protected receive(q: string) {
    this.received.update((r) => (r.includes(q) ? r.filter((x) => x !== q) : [...r, q]));
  }

  /** A Tulong request is called an application on its own page. */
  protected what(r: RequestRow) {
    return r.kind === 'tulong' ? 'Application' : 'Request';
  }

  protected async file() {
    const d = this.s();
    const r = this.resident();
    if (!d || !r || this.busy() || this.needs() || this.filed()) return;
    const key = this.key();
    const made = await this.send(d, r, key);
    if (!made) return;
    this.done.set({ key, made });
    this.toasts.success(this.what(made) + ' ' + made.reference_no + ' filed for ' + made.applicant_name + '.');
    // Left while it was being filed: the message above says so, and the page they are on now stays.
    if (this.destroyed) return;
    // Its own step: it is saved by now, so a page that can't be opened (weak line, new version) is not a failed save.
    this.opening.set(true);
    await this.router.navigate(['/requests', made.kind, made.id]).catch(() => false);
    this.opening.set(false);
  }

  /** Files the request; null when it was refused, or when no clear answer came back. */
  private async send(d: ServiceDetail, r: ResidentRow, key: string): Promise<RequestDetail | null> {
    this.busy.set(true);
    this.problem.set('');
    this.orProblem.set('');
    this.told.set('');
    this.lost.set(null);
    this.maybe.set(null);
    this.fieldErrors.set({});
    const form = Object.fromEntries(Object.entries(this.answers()).filter(([, v]) => v !== '' && v !== undefined));
    try {
      return await this.api.walkIn({
        resident_id: r.id,
        service_key: d.key,
        purpose: this.formAsksPurpose() ? String(form['purpose'] ?? '') : this.purpose().trim(),
        form_fields: form,
        received: this.received(),
        ...(this.paysNow() ? { pay_now: 'Onsite' as const, or_number: this.orNumber().trim() } : {}),
        ...(this.remarks().trim() ? { remarks: this.remarks().trim() } : {}),
      });
    } catch (e) {
      if (noAnswer(e)) this.lost.set({ key, kind: d.kind, name: r.name, paid: this.paysNow() });
      else if (e instanceof ApiError && e.code === 'FORM_INVALID') {
        const f = (e.details as { fields?: Record<string, string> } | undefined)?.fields ?? {};
        this.fieldErrors.set(f);
        this.problem.set('Some answers need attention.');
      } else if (orUsedText(e)) this.orProblem.set(orUsedText(e));
      else this.problem.set(requestError(e));
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  /** After a lost answer: reads what was filed at the counter for this resident and service. Nothing is sent again here. */
  protected async check() {
    const u = this.unsure();
    if (!u || this.busy()) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      const p = await this.api.requests({
        kind: u.kind,
        status: 'all',
        source: 'Barangay Encoder',
        q: u.name.slice(0, 100),
        limit: 200,
      });
      const rows = p.items.filter((x) => x.service_key === u.key && x.applicant_name === u.name);
      if (!rows.length) {
        this.lost.set(null);
        this.told.set('It was not filed. You can file it now.');
      }
      // The list is oldest first, and the last few are enough to see whether one is from just now.
      else this.maybe.set(rows.slice(-5).reverse());
    } catch (e) {
      this.problem.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
