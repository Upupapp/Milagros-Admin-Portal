import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can } from '../core/access';
import { tabByKey } from '../core/nav';
import { ResidentStore } from '../core/resident-store';
import { RequestStore } from '../core/request-store';
import { FormField, closedReason, ineligibleReason, isVisible, todayIso } from '../core/service-def';
import { ServiceStore } from '../core/service-store';
import { Icon } from '../core/ui';

/**
 * Files a request for a resident at the counter, using the service's own form.
 * This is the same form the mobile app shows: resident, each form step, requirements, payment, review.
 */
@Component({
  selector: 'app-walk-in',
  imports: [RouterLink, Icon],
  template: `
    @if (def(); as d) {
      <section class="banner rise">
        <span class="chip"><app-icon [name]="tab()!.icon" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>New walk-in request: {{ d.name }}</h1>
          <p>For a resident at the counter. It joins the queue like a request from the app.</p>
        </div>
        <a class="btn" [routerLink]="['/services', d.key]">Cancel</a>
      </section>

      @if (closed()) {
        <p class="card note warn" role="status">{{ closed() }}</p>
      } @else if (!canFile()) {
        <p class="card muted">You can view this service, but your access does not include: Process.</p>
      } @else {
        <ol class="stepper" aria-label="Steps">
          @for (s of names(); track $index; let i = $index) { <li [class.done]="i < step()" [class.now]="i === step()"><span>{{ i + 1 }}</span>{{ s }}</li> }
        </ol>

        <section class="card stack" style="gap: var(--s-3)" [attr.aria-label]="names()[step()]">
          <h2>{{ names()[step()] }}</h2>
          @if (step() === 0) {
            <label class="field">Resident
              <select (change)="resident.set($any($event.target).value)">
                <option value="">Choose a verified resident</option>
                @for (r of residents(); track r.name) { <option [value]="r.name" [selected]="r.name === resident()">{{ r.name }} · Brgy. {{ r.barangay }}</option> }
              </select>
            </label>
            @if (blocked()) { <p class="note warn" role="status">{{ blocked() }}</p> }
            <p class="muted">Only verified residents in your barangays are listed. Name, address and contact come from their profile.</p>
          } @else if (formStep(); as fs) {
            @if (fs.description) { <p class="muted">{{ fs.description }}</p> }
            <div class="grid">
              @for (f of visible(fs.fields); track f.key) {
                <label class="field" [class.wide]="f.type === 'textarea'">{{ f.label }}@if (f.required) { <span class="must" aria-hidden="true"> *</span> }
                  @switch (f.type) {
                    @case ('textarea') { <textarea rows="3" [value]="answers()[f.key] ?? ''" (input)="set(f.key, $any($event.target).value)"></textarea> }
                    @case ('select') {
                      <select (change)="set(f.key, $any($event.target).value)"><option value="">Choose one</option>@for (o of f.options ?? []; track o) { <option [value]="o" [selected]="answers()[f.key] === o">{{ o }}</option> }</select>
                    }
                    @case ('multiselect') {
                      <span class="checks">@for (o of f.options ?? []; track o) { <label><input type="checkbox" [checked]="has(f.key, o)" (change)="toggle(f.key, o)" /> {{ o }}</label> }</span>
                    }
                    @case ('checkbox') { <span class="checks"><label><input type="checkbox" [checked]="answers()[f.key] === 'Yes'" (change)="set(f.key, $any($event.target).checked ? 'Yes' : '')" /> Yes</label></span> }
                    @case ('derivedAge') { <input type="text" [value]="age(f)" readonly /> }
                    @default { <input [type]="f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'" [value]="answers()[f.key] ?? ''" (input)="set(f.key, $any($event.target).value)" /> }
                  }
                </label>
              }
            </div>
          } @else if (isReq()) {
            @for (q of d.requirements; track q; let i = $index) {
              <label class="tick"><input type="checkbox" [checked]="received()[i]" (change)="receive(i)" /> {{ q }}</label>
            }
            @if (!d.requirements.length) { <p class="muted">This service asks for no documents.</p> }
            <p class="muted">Tick what the resident handed over. Anything missing can be flagged later, and the request waits under review.</p>
          } @else if (isPay()) {
            <p style="font-size: var(--fs-md)">Fee: <b style="font-weight: 600">{{ d.fee }}</b></p>
            <fieldset class="checks col"><legend class="muted">Paid now?</legend>
              <label><input type="radio" name="pay" [checked]="payNow() === ''" (change)="payNow.set('')" /> Not yet: the resident will pay later</label>
              @if (d.fee !== 'Assessed by the office') { @for (m of d.payment.methods; track m) { <label><input type="radio" name="pay" [checked]="payNow() === m" (change)="payNow.set(m)" /> Paid by {{ m }}</label> } }
            </fieldset>
            @if (d.fee === 'Assessed by the office') { <p class="muted">The office sets the amount while verifying the request, so it cannot be paid yet.</p> }
          } @else {
            <dl class="facts">
              <div><dt>Resident</dt><dd>{{ resident() }}</dd></div>
              @for (a of answerList(); track a[0]) { <div><dt>{{ a[0] }}</dt><dd>{{ a[1] || 'Not answered' }}</dd></div> }
              <div><dt>Documents received</dt><dd>{{ receivedCount() }} of {{ d.requirements.length }}</dd></div>
              @if (d.payment.required) { <div><dt>Payment</dt><dd>{{ payNow() ? d.fee + ' paid by ' + payNow() : d.fee + ', not yet paid' }}</dd></div> }
            </dl>
          }
          @if (error()) { <p class="note warn" role="alert">{{ error() }}</p> }
          <div class="wrap nav">
            <button type="button" class="btn" [disabled]="step() === 0" (click)="back()">Back</button>
            <span style="flex: 1"></span>
            @if (step() < names().length - 1) { <button type="button" class="btn primary" (click)="next()">Next</button> } @else { <button type="button" class="btn primary" (click)="submit()">Submit the request</button> }
          </div>
        </section>
      }
    } @else {
      <p class="card muted">That service is not here, or you cannot open it.</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .stepper { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .stepper li { min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--muted); font-size: var(--fs-sm); display: flex; align-items: center; gap: var(--s-2); }
    .stepper span { width: 22px; height: 22px; border-radius: 50%; background: var(--slate-50); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; }
    .stepper .now { border-color: var(--navy); background: var(--navy); color: var(--white); font-weight: 500; } .stepper .now span { background: var(--gold); color: var(--navy); } .stepper .done span { background: var(--green-50); color: var(--green); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); } .field.wide { grid-column: 1 / -1; } .must { color: var(--rose); }
    .field input, .field select, .field textarea { min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-md); width: 100%; }
    .checks { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); border: 0; margin: 0; padding: 0; } .checks.col { flex-direction: column; } .checks label, .tick { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); font-size: var(--fs-md); color: var(--ink); cursor: pointer; }
    input[type='checkbox'], input[type='radio'] { width: 18px; height: 18px; min-height: 0; accent-color: var(--blue); }
    .facts { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-3); } .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .nav { gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
  `,
})
export class WalkIn {
  private readonly access = inject(AccessService);
  private readonly services = inject(ServiceStore);
  private readonly requests = inject(RequestStore);
  private readonly people = inject(ResidentStore);
  private readonly router = inject(Router);
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });

  protected readonly step = signal(0);
  protected readonly resident = signal('');
  protected readonly answers = signal<Record<string, string>>({});
  protected readonly received = signal<boolean[]>([]);
  protected readonly payNow = signal('');
  protected readonly error = signal('');

  protected readonly def = computed(() => {
    const d = this.services.byKey(this.key());
    return d && can(this.access.current(), d.kind, d.name, 'View') ? d : null;
  });
  protected readonly tab = computed(() => tabByKey(this.def()?.kind ?? 'dokyu'));
  protected readonly canFile = computed(() => !!this.def() && can(this.access.current(), this.def()!.kind, this.def()!.name, 'Process'));
  /** Slots are counted for the current window only, so a new round does not open already full. */
  protected readonly closed = computed(() => { const d = this.def(); return d ? closedReason(d, todayIso(), this.requests.countFor(d.key, undefined, d.window.mode === 'dates' ? d.window.from : '')) : ''; });

  /** Verified residents the person may see. */
  protected readonly residents = computed(() => this.people.forResidents().filter((r) => r.status === 'Verified').map((r) => ({ name: r.name, barangay: r.barangay, age: r.age })));
  private readonly chosen = computed(() => this.residents().find((r) => r.name === this.resident()));
  protected readonly blocked = computed(() => {
    const d = this.def();
    const r = this.chosen();
    if (!d || !r) return '';
    // Once a year counts from 1 January; once only counts every request ever filed.
    const since = d.eligibility.oncePer === 'year' ? todayIso().slice(0, 4) + '-01-01' : '';
    return ineligibleReason(d, { barangay: r.barangay, age: r.age, verified: true, already: this.requests.countFor(d.key, r.name, since) > 0 });
  });

  protected readonly names = computed(() => {
    const d = this.def();
    return d ? ['Resident', ...d.formSpec.steps.map((s) => s.label), 'Requirements', ...(d.payment.required ? ['Payment'] : []), 'Review'] : [];
  });
  protected readonly formStep = computed(() => this.def()?.formSpec.steps[this.step() - 1] ?? null);
  protected readonly isReq = computed(() => this.names()[this.step()] === 'Requirements');
  protected readonly isPay = computed(() => this.names()[this.step()] === 'Payment');
  protected readonly receivedCount = computed(() => (this.def()?.requirements ?? []).filter((_, i) => this.received()[i]).length);
  protected readonly answerList = computed<[string, string][]>(() => (this.def()?.formSpec.steps ?? []).flatMap((s) => this.visible(s.fields).map((f): [string, string] => [f.label, f.type === 'derivedAge' ? this.age(f) : (this.answers()[f.key] ?? '')])));

  protected visible(fields: FormField[]) {
    const all = (this.def()?.formSpec.steps ?? []).flatMap((s) => s.fields);
    return fields.filter((f) => isVisible(f, this.answers(), all));
  }
  protected set(key: string, value: string) {
    this.answers.update((a) => ({ ...a, [key]: value }));
    this.error.set('');
  }
  protected has(key: string, option: string) {
    return (this.answers()[key] ?? '').split(', ').includes(option);
  }
  protected toggle(key: string, option: string) {
    const cur = (this.answers()[key] ?? '').split(', ').filter(Boolean);
    this.set(key, (cur.includes(option) ? cur.filter((o) => o !== option) : [...cur, option]).join(', '));
  }
  protected receive(i: number) {
    this.received.update((r) => { const next = [...r]; next[i] = !next[i]; return next; });
  }
  /** Age worked out from the date question it points to. */
  protected age(f: FormField) {
    const iso = this.answers()[f.derivedFromKey ?? ''];
    if (!iso) return '';
    const born = new Date(iso);
    const now = new Date();
    let years = now.getFullYear() - born.getFullYear();
    if (now < new Date(now.getFullYear(), born.getMonth(), born.getDate())) years--;
    return isNaN(years) ? '' : years + ' years old';
  }

  protected back() {
    this.error.set('');
    this.step.update((s) => s - 1);
  }
  protected next() {
    if (this.step() === 0) {
      if (!this.resident()) return this.error.set('Choose the resident first.');
      if (this.blocked()) return this.error.set(this.blocked());
    }
    const fs = this.formStep();
    if (fs) {
      const missing = this.visible(fs.fields).filter((f) => f.required && f.type !== 'derivedAge' && !(this.answers()[f.key] ?? '').trim());
      if (missing.length) return this.error.set('Please answer: ' + missing.map((f) => f.label).join(', ') + '.');
    }
    this.error.set('');
    this.step.update((s) => s + 1);
  }

  private sent = false;
  protected submit() {
    // Checked again at the moment of filing, and only once.
    if (this.sent || !this.canFile() || this.closed() || this.blocked() || !this.chosen()) return;
    this.sent = true;
    const d = this.def()!;
    const r = this.chosen()!;
    const actor = this.access.actor();
    let rec = this.requests.create({
      tab: d.kind, item: d.name, resident: r.name, barangay: r.barangay, serviceKey: d.key, version: d.version, answers: this.answerList(),
      requirements: d.requirements.map((label, i) => ({ label, received: !!this.received()[i], flag: '' })),
      payment: { required: d.payment.required, fee: d.fee, method: '', reference: '' },
    }, actor);
    if (this.payNow() && d.fee !== 'Assessed by the office' && d.payment.methods.includes(this.payNow())) rec = this.requests.recordPayment(rec, this.payNow(), actor);
    void this.router.navigate(['/requests', rec.tab, rec.id]);
  }
}
