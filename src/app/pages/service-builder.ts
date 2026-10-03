import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { TAB_ITEMS, tabByKey } from '../core/nav';
import { Detection, FIELD_TYPES, FieldType, FormField, ServiceDefinition, detectForm, readDocument, toKey } from '../core/service-def';
import { ServiceStore } from '../core/service-store';
import { WorkflowStore } from '../core/workflow';
import { Icon } from '../core/ui';
import { FormPreview } from './form-preview';

const OFFICES = ["Mayor's Office", 'Municipal Civil Registrar', 'MSWDO', 'MDRRMO', 'Municipal Health Office', "Treasurer's Office", 'Barangay hall'];
const STEPS = ['Basics', 'Form document', 'Form fields', 'Requirements & payment', 'Approval steps', 'Review & publish'];

/** Adds a Dokyu service or a Tulong program in six steps, building its form from an uploaded document. */
@Component({
  selector: 'app-service-builder',
  imports: [RouterLink, Icon, FormPreview],
  template: `
    <section class="banner rise">
      <span class="chip"><app-icon [name]="tab.icon" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
        <h1>{{ kind === 'dokyu' ? 'Add a Dokyu service' : 'Add a Tulong program' }}</h1>
        <p>Upload the form residents fill in today. The portal reads it and builds the form for the mobile app; you check it before it goes live.</p>
      </div>
      <a class="btn" [routerLink]="['/', kind, home]">Cancel</a>
    </section>

    <ol class="stepper" aria-label="Steps">
      @for (s of names; track s; let i = $index) {
        <li [class.done]="i < step()" [class.now]="i === step()" [attr.aria-current]="i === step() ? 'step' : null">
          <button type="button" [disabled]="i > reached()" (click)="step.set(i)"><span>{{ i + 1 }}</span>{{ s }}</button>
        </li>
      }
    </ol>

    @if (!canAdd()) {
      <p class="card muted">You can view this tab, but your access does not let you add to it.</p>
    } @else {
      <section class="card stack" style="gap: var(--s-4)" [attr.aria-label]="names[step()]">
        @switch (step()) {
          @case (0) {
            <h2>What is it?</h2>
            <div class="grid">
              <label class="field wide">Name residents will see
                <input type="text" [value]="def().name" (input)="set('name', $any($event.target).value)" [placeholder]="kind === 'dokyu' ? 'Certificate of Good Moral Character' : 'Municipal Scholarship Program'" />
              </label>
              <label class="field">{{ kind === 'dokyu' ? 'Section' : 'Group' }}
                <input type="text" list="groups" [value]="def().group" (input)="set('group', $any($event.target).value)" />
                <datalist id="groups">@for (g of groups; track g) { <option [value]="g"></option> }</datalist>
              </label>
              <label class="field">Office that handles it
                <select [value]="def().office" (change)="set('office', $any($event.target).value)">@for (o of offices; track o) { <option [value]="o" [selected]="o === def().office">{{ o }}</option> }</select>
              </label>
              <label class="field wide">Short description
                <textarea rows="2" [value]="def().description" (input)="set('description', $any($event.target).value)" placeholder="Who it is for and what the resident gets."></textarea>
              </label>
            </div>
            <fieldset class="choice">
              <legend>Who works on requests?</legend>
              <label><input type="radio" name="hb" [checked]="def().handledBy === 'lgu'" (change)="set('handledBy', 'lgu')" /> The municipal office, for the whole LGU</label>
              <label><input type="radio" name="hb" [checked]="def().handledBy === 'barangay'" (change)="set('handledBy', 'barangay')" /> The resident's own barangay</label>
            </fieldset>
          }
          @case (1) {
            <h2>Upload the form document</h2>
            <p class="muted lead">A Word file (.docx) or a text file is read automatically. A PDF or a photo is kept as the reference copy, and you add the fields by hand.</p>
            <label class="drop">
              <app-icon name="doc" [size]="24" />
              <span>{{ def().source ? def().source!.fileName : 'Choose the form file' }}</span>
              <input type="file" accept=".docx,.txt,.md,.pdf,.doc,image/*" (change)="upload($event)" aria-label="Upload the form document" />
            </label>
            @if (busy()) { <p class="muted" role="status">Reading the document…</p> }
            @if (problem()) { <p class="note warn" role="status">{{ problem() }}</p> }
            @if (found(); as d) {
              <div class="note ok" role="status">
                Read as a {{ def().source?.readAs }}: found <b>{{ fieldCount() }} fields</b> in <b>{{ def().formSpec.steps.length }} steps</b> and <b>{{ def().requirements.length }} requirements</b>.
              </div>
              @if (d.skipped.length) {
                <div class="stack" style="gap: var(--s-1)">
                  <span class="muted">Left out on purpose ({{ d.skipped.length }}):</span>
                  <div class="wrap" style="gap: var(--s-1)">
                    @for (s of d.skipped.slice(0, 12); track $index) { <span class="pill plain tone-slate" [title]="s.why">{{ s.label }} · {{ s.why }}</span> }
                  </div>
                </div>
              }
            }
            <p class="muted">No document? Go to the next step and add the fields yourself.</p>
          }
          @case (2) {
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
              <h2>Check the form fields</h2>
              <button type="button" class="btn small" (click)="addStep()">Add a step</button>
            </div>
            <p class="muted lead">Name, address, birthday and contact are not here: the app already takes them from the resident's profile.</p>
            <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Form steps">
              @for (s of def().formSpec.steps; track $index; let i = $index) {
                <button type="button" class="tag" [class.on]="i === at()" [attr.aria-pressed]="i === at()" (click)="at.set(i)">{{ i + 1 }}. {{ s.label }} ({{ s.fields.length }})</button>
              }
            </div>
            @if (current(); as s) {
              <div class="wrap" style="gap: var(--s-2); align-items: flex-end">
                <label class="field" style="flex: 1 1 240px">Step title<input type="text" [value]="s.label" (input)="renameStep($any($event.target).value)" /></label>
                <button type="button" class="btn small danger" (click)="removeStep()">Remove this step</button>
              </div>
              <div class="scroll-x">
                <table style="min-width: 720px">
                  <thead><tr><th>Question</th><th>Answer type</th><th>Choices (comma separated)</th><th>Required</th><th><span class="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    @for (f of s.fields; track f.key; let i = $index) {
                      <tr>
                        <td><input type="text" [value]="f.label" (change)="editField(i, 'label', $any($event.target).value)" [attr.aria-label]="'Question ' + (i + 1)" /></td>
                        <td><select [value]="f.type" (change)="editField(i, 'type', $any($event.target).value)" [attr.aria-label]="'Answer type for ' + f.label">@for (t of types; track t.type) { <option [value]="t.type" [selected]="t.type === f.type">{{ t.label }}</option> }</select></td>
                        <td>@if (f.type === 'select' || f.type === 'multiselect') { <input type="text" [value]="f.options?.join(', ') ?? ''" (change)="editField(i, 'options', $any($event.target).value)" [attr.aria-label]="'Choices for ' + f.label" /> } @else { <span class="muted">Not needed</span> }</td>
                        <td><input type="checkbox" [checked]="f.required" (change)="editField(i, 'required', $any($event.target).checked)" [attr.aria-label]="f.label + ' is required'" /></td>
                        <td style="text-align: right; white-space: nowrap"><button type="button" class="btn small" [disabled]="i === 0" (click)="moveField(i, -1)">Up</button> <button type="button" class="btn small danger" (click)="removeField(i)">Remove</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <button type="button" class="btn small" style="align-self: flex-start" (click)="addField()">Add a question</button>
            } @else {
              <p class="note">No steps yet. Add a step, then add its questions.</p>
            }
          }
          @case (3) {
            <h2>Requirements and payment</h2>
            <div class="grid">
              <label class="field wide">Documents the resident must attach, one per line
                <textarea rows="4" [value]="def().requirements.join('\\n')" (input)="setLines('requirements', $any($event.target).value)" placeholder="One (1) valid government-issued ID"></textarea>
              </label>
              <label class="field">Processing time<input type="text" [value]="def().days" (input)="set('days', $any($event.target).value)" placeholder="2-3 working days" /></label>
            </div>
            <fieldset class="choice">
              <legend>Does the resident pay?</legend>
              <label><input type="radio" name="fee" [checked]="feeKind() === 'free'" (change)="setFee('free')" /> Free</label>
              <label><input type="radio" name="fee" [checked]="feeKind() === 'fixed'" (change)="setFee('fixed')" /> A fixed amount</label>
              <label><input type="radio" name="fee" [checked]="feeKind() === 'assessed'" (change)="setFee('assessed')" /> Assessed by the office for each request</label>
            </fieldset>
            @if (def().payment.required) {
              <div class="grid">
                @if (feeKind() === 'fixed') {
                  <label class="field">Amount in pesos<input type="number" min="1" [value]="def().payment.amount ?? ''" (input)="setAmount($any($event.target).value)" /></label>
                }
                <fieldset class="choice">
                  <legend>How can they pay?</legend>
                  @for (m of methods; track m) { <label><input type="checkbox" [checked]="def().payment.methods.includes(m)" (change)="toggleMethod(m)" /> {{ m }}</label> }
                </fieldset>
              </div>
              <p class="muted">A Payment step is added to the form in the app, after the attachments.</p>
            }
          }
          @case (4) {
            <h2>How a request is approved</h2>
            <div class="grid">
              <label class="field wide">Steps the resident sees on their request, one per line
                <textarea rows="5" [value]="def().process.join('\\n')" (input)="setLines('process', $any($event.target).value)"></textarea>
              </label>
            </div>
            <div class="note">
              Staff move each request through the app's own statuses: Submitted, Pending review, Processing, Approved, Ready for release, Released, or Rejected with a reason.
              {{ def().handledBy === 'barangay' ? "Barangay staff see only their own barangay's requests." : 'The office sees requests from every barangay.' }}
            </div>
            <p class="muted">After publishing, give staff access to this {{ kind === 'dokyu' ? 'service' : 'program' }} under Access control › Permissions. Until then only the Super Admin can work on it.</p>
          }
          @case (5) {
            <h2>Review and publish</h2>
            <div class="wrap" style="gap: var(--s-5); align-items: flex-start">
              <dl class="facts" style="flex: 1 1 320px">
                <div><dt>Name</dt><dd>{{ def().name }}</dd></div>
                <div><dt>{{ kind === 'dokyu' ? 'Section' : 'Group' }} · Office</dt><dd>{{ def().group }} · {{ def().office }}</dd></div>
                <div><dt>Form</dt><dd>{{ fieldCount() }} questions in {{ def().formSpec.steps.length }} steps{{ def().source ? ', built from ' + def().source!.fileName : ', added by hand' }}</dd></div>
                <div><dt>Attachments</dt><dd>{{ def().requirements.length ? def().requirements.join('; ') : 'None' }}</dd></div>
                <div><dt>Payment</dt><dd>{{ def().fee }}{{ def().payment.required ? ' · ' + def().payment.methods.join(', ') : '' }}</dd></div>
                <div><dt>Processing time</dt><dd>{{ def().days || 'Not set' }}</dd></div>
                <div><dt>Approval steps</dt><dd>{{ def().process.join(' → ') }}</dd></div>
                <div><dt>Handled by</dt><dd>{{ def().handledBy === 'barangay' ? "The resident's barangay" : 'The municipal office' }}</dd></div>
              </dl>
              <app-form-preview [def]="def()" />
            </div>
            @if (issues().length) { <p class="note warn" role="status">Before publishing: {{ issues().join(' ') }}</p> }
          }
        }

        <div class="wrap nav">
          <button type="button" class="btn" [disabled]="step() === 0" (click)="step.set(step() - 1)">Back</button>
          <span style="flex: 1"></span>
          @if (step() < names.length - 1) {
            <button type="button" class="btn primary" [disabled]="!stepValid()" (click)="next()">Next: {{ names[step() + 1] }}</button>
          } @else {
            <button type="button" class="btn" (click)="finish('Draft')">Save as draft</button>
            <button type="button" class="btn primary" [disabled]="issues().length > 0" (click)="finish('Published')">Publish</button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .stepper { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .stepper button { min-height: var(--ctl); padding: 0 var(--s-3) 0 var(--s-1); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; display: flex; align-items: center; gap: var(--s-2); }
    .stepper button:disabled { cursor: default; opacity: .6; }
    .stepper span { width: 24px; height: 24px; border-radius: 50%; background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; }
    .stepper .now button { border-color: var(--navy); background: var(--navy); color: var(--white); font-weight: 500; } .stepper .now span { background: var(--gold); color: var(--navy); }
    .stepper .done span { background: var(--green-50); color: var(--green); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); } .field.wide { grid-column: 1 / -1; }
    input[type='text'], input[type='number'], select, textarea { min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-md); width: 100%; } textarea { resize: vertical; line-height: 1.5; }
    input[type='checkbox'], input[type='radio'] { width: 18px; height: 18px; accent-color: var(--blue); }
    .choice { margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid #e2e8f0; border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--s-1); } .choice legend { padding: 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .choice label { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); font-size: var(--fs-md); cursor: pointer; }
    .drop { position: relative; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-lg); border: 2px dashed var(--blue-200); background: var(--blue-50); color: var(--blue-800); font-size: var(--fs-md); cursor: pointer; }
    .drop input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .lead { font-size: var(--fs-sm); line-height: 1.5; }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--text); font-size: var(--fs-sm); line-height: 1.5; } .note.ok { background: var(--green-50); color: var(--green); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note b { font-weight: 600; }
    .tag { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; } .tag.on { border-color: var(--blue); background: var(--blue-50); color: var(--blue-800); font-weight: 500; }
    .facts { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); } .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); overflow-wrap: anywhere; }
    .nav { gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
  `,
})
export class ServiceBuilder {
  private readonly access = inject(AccessService);
  private readonly store = inject(ServiceStore);
  private readonly flow = inject(WorkflowStore);
  private readonly router = inject(Router);
  protected readonly kind = inject(ActivatedRoute).snapshot.data['tab'] as 'dokyu' | 'tulong';
  protected readonly home = this.kind === 'dokyu' ? 'services-catalogue' : 'programs';
  protected readonly tab = tabByKey(this.kind)!;
  protected readonly names = STEPS;
  protected readonly offices = OFFICES;
  protected readonly types = FIELD_TYPES;
  protected readonly methods = ['GCash', 'Maya', 'Onsite'];
  protected readonly groups = TAB_ITEMS[this.kind].map((g) => g.group);

  protected readonly step = signal(0);
  protected readonly reached = signal(0);
  protected readonly at = signal(0);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly found = signal<Detection | null>(null);
  protected readonly def = signal<ServiceDefinition>({
    key: '', kind: this.kind, name: '', group: this.groups[0], office: this.kind === 'tulong' ? 'MSWDO' : OFFICES[0], description: '', fee: 'Free',
    payment: { required: false, amount: null, methods: ['GCash', 'Maya', 'Onsite'] }, days: '', requirements: [], process: ['Submit Request', 'Review', 'Approval', 'Release'],
    handledBy: 'lgu', formSpec: { steps: [] }, source: null, status: 'Draft', createdBy: this.access.current().name,
  });

  protected readonly canAdd = computed(() => {
    const p = this.access.current();
    return p.superAdmin || Object.values(p.tabs[this.kind]?.items ?? {}).some((a) => a.some((x) => x !== 'View'));
  });
  protected readonly current = computed(() => this.def().formSpec.steps[Math.min(this.at(), this.def().formSpec.steps.length - 1)] ?? null);
  protected readonly fieldCount = computed(() => this.def().formSpec.steps.reduce((n, s) => n + s.fields.length, 0));
  protected readonly feeKind = computed(() => (!this.def().payment.required ? 'free' : this.def().payment.amount === null ? 'assessed' : 'fixed'));
  protected readonly nameTaken = computed(() => TAB_ITEMS[this.kind].some((g) => g.items.some((i) => i.toLowerCase() === this.def().name.trim().toLowerCase())));

  protected readonly stepValid = computed(() => {
    const d = this.def();
    if (this.step() === 0) return d.name.trim().length > 2 && !!d.group.trim() && !this.nameTaken();
    if (this.step() === 3) return !d.payment.required || (d.payment.methods.length > 0 && (this.feeKind() === 'assessed' || (d.payment.amount ?? 0) > 0));
    if (this.step() === 4) return d.process.length > 0;
    return true;
  });

  protected readonly issues = computed(() => {
    const d = this.def();
    const out: string[] = [];
    if (d.name.trim().length < 3) out.push('Give it a name.');
    if (this.nameTaken()) out.push('That name is already in use.');
    if (!this.fieldCount() && !d.requirements.length) out.push('Add at least one question or one document to attach.');
    if (d.formSpec.steps.some((s) => s.fields.some((f) => (f.type === 'select' || f.type === 'multiselect') && (f.options?.length ?? 0) < 2))) out.push('Every "choose" question needs at least two choices.');
    if (!d.days.trim()) out.push('Say how long processing takes.');
    return out;
  });

  protected set<K extends keyof ServiceDefinition>(key: K, value: ServiceDefinition[K]) {
    this.def.update((d) => ({ ...d, [key]: value }));
  }
  protected setLines(key: 'requirements' | 'process', text: string) {
    this.set(key, text.split('\n').map((l) => l.trim()).filter(Boolean));
  }
  protected next() {
    if (!this.stepValid()) return;
    this.step.update((s) => s + 1);
    this.reached.update((r) => Math.max(r, this.step()));
  }

  protected async upload(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.busy.set(true);
    this.problem.set('');
    this.found.set(null);
    const read = await readDocument(file);
    this.busy.set(false);
    this.def.update((d) => ({ ...d, source: { fileName: file.name, readAs: read.readAs } }));
    if (read.problem) { this.problem.set(read.problem); return; }
    const found = detectForm(read.text);
    if (!found.steps.length && !found.requirements.length) { this.problem.set('The file was read, but no form fields were found in it. Add the fields by hand in the next step.'); return; }
    this.found.set(found);
    this.def.update((d) => ({ ...d, formSpec: { steps: found.steps }, requirements: found.requirements.length ? found.requirements : d.requirements, name: d.name || titleCase(found.title) }));
    this.at.set(0);
  }

  private steps(change: (steps: ServiceDefinition['formSpec']['steps']) => void) {
    this.def.update((d) => { const steps = structuredClone(d.formSpec.steps); change(steps); return { ...d, formSpec: { steps } }; });
  }
  protected addStep() {
    this.steps((s) => s.push({ label: 'Step ' + (s.length + 1), fields: [] }));
    this.at.set(this.def().formSpec.steps.length - 1);
  }
  protected renameStep(label: string) {
    this.steps((s) => { s[this.at()].label = label; });
  }
  protected removeStep() {
    this.steps((s) => s.splice(this.at(), 1));
    this.at.set(Math.max(0, this.at() - 1));
  }
  protected addField() {
    this.steps((s) => { const used = new Set(s.flatMap((x) => x.fields.map((f) => f.key))); let key = 'question_' + (s[this.at()].fields.length + 1); while (used.has(key)) key += '_2'; s[this.at()].fields.push({ key, label: 'New question', type: 'text', required: true }); });
  }
  protected removeField(i: number) {
    this.steps((s) => s[this.at()].fields.splice(i, 1));
  }
  protected moveField(i: number, by: number) {
    this.steps((s) => { const f = s[this.at()].fields; [f[i], f[i + by]] = [f[i + by], f[i]]; });
  }
  protected editField(i: number, key: 'label' | 'type' | 'options' | 'required', value: string | boolean) {
    this.steps((s) => {
      const f: FormField = s[this.at()].fields[i];
      if (key === 'label') f.label = String(value).trim() || f.label;
      else if (key === 'required') f.required = !!value;
      else if (key === 'options') f.options = String(value).split(',').map((o) => o.trim()).filter(Boolean);
      else { f.type = value as FieldType; if (f.type !== 'select' && f.type !== 'multiselect') delete f.options; else f.options ??= []; }
    });
  }

  protected setFee(kind: 'free' | 'fixed' | 'assessed') {
    this.def.update((d) => ({ ...d, fee: kind === 'free' ? 'Free' : kind === 'assessed' ? 'Assessed by the office' : d.payment.amount ? '₱' + d.payment.amount : '', payment: { ...d.payment, required: kind !== 'free', amount: kind === 'fixed' ? (d.payment.amount ?? 0) : null } }));
  }
  protected setAmount(v: string) {
    const amount = Math.max(0, Math.round(Number(v) || 0));
    this.def.update((d) => ({ ...d, fee: amount ? '₱' + amount.toLocaleString('en-PH') : '', payment: { ...d.payment, amount } }));
  }
  protected toggleMethod(m: string) {
    this.def.update((d) => ({ ...d, payment: { ...d.payment, methods: d.payment.methods.includes(m) ? d.payment.methods.filter((x) => x !== m) : [...d.payment.methods, m] } }));
  }

  protected finish(status: 'Draft' | 'Published') {
    if (status === 'Published' && this.issues().length) return;
    const d = this.def();
    const def: ServiceDefinition = { ...d, name: d.name.trim(), group: d.group.trim(), key: this.kind + '_' + toKey(d.name), status };
    this.store.save(def);
    this.flow.log.update((l) => [{ who: this.access.current().name, text: (status === 'Published' ? 'published ' : 'saved a draft of ') + def.name + ' in ' + this.tab.label + '.' }, ...l].slice(0, 20));
    void this.router.navigate(['/services', def.key]);
  }
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
