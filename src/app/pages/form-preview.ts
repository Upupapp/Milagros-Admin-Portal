import { Component, computed, input, signal } from '@angular/core';
import { ServiceDefinition } from '../core/service-def';

/** The request as a resident would walk through it in the mobile app. */
@Component({
  selector: 'app-form-preview',
  template: `
    <div class="phone" role="group" aria-label="How the form looks in the mobile app">
      <div class="head"><small>{{ def().kind === 'dokyu' ? 'Dokyu' : 'Tulong' }}</small><b>{{ def().name || 'New service' }}</b></div>
      <!-- Picker B (owner, 11 Dec 2026): the steps are one segmented bar, one line that scrolls sideways. -->
      <div class="chips">
        <div class="segbar">
          @for (s of steps(); track $index; let i = $index) {
            <button type="button" [class.on]="i === at()" [attr.aria-pressed]="i === at()" (click)="at.set(i)">{{ i + 1 }}. {{ s.label }}</button>
          }
        </div>
      </div>
      <div class="body">
        @for (f of current().fields; track f.label) {
          <label>{{ f.label }}@if (f.required) { <span aria-hidden="true"> *</span> }
            @switch (f.type) {
              @case ('textarea') { <span class="box tall"></span> }
              @case ('select') { <span class="box pick">{{ f.options?.join(' · ') }}</span> }
              @case ('multiselect') { <span class="box pick">{{ f.options?.join(' · ') }}</span> }
              @case ('checkbox') { <span class="tickbox"></span> }
              @default { <span class="box">{{ f.hint }}</span> }
            }
          </label>
        }
        @if (!current().fields.length) { <p>{{ current().note }}</p> }
      </div>
      <div class="foot">{{ at() === steps().length - 1 ? 'Submit Request' : 'Continue' }}</div>
    </div>
  `,
  styles: `
    .phone { width: min(100%, var(--phone-w)); aspect-ratio: var(--phone-ratio); border-radius: var(--r-phone); border: var(--s-2) solid var(--ink); background: var(--white); overflow: hidden; display: flex; flex-direction: column; }
    .head, .chips, .foot { flex: none; }
    .head { padding: var(--s-6) var(--s-5) var(--s-3); background: var(--banner); color: var(--white); display: flex; flex-direction: column; } .head small { font-size: var(--fs-xs); color: var(--brand-200); } .head b { font-size: var(--fs-md); font-weight: 600; }
    .chips { padding: var(--s-2); border-bottom: 1px solid var(--line); }
    .chips .segbar { display: flex; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
    .chips .segbar > button { flex: none; font-size: var(--fs-xs); }
    .body { padding: var(--s-3) var(--s-4); display: flex; flex-direction: column; gap: var(--s-2); flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
    label { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-xs); color: var(--slate); } label span[aria-hidden] { color: var(--rose); }
    .box { min-height: var(--ctl-sm); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--paper); color: var(--muted); font-size: var(--fs-xs); display: flex; align-items: center; } .box.tall { min-height: var(--ctl-xl); }
    .tickbox { width: 18px; height: 18px; border-radius: 3px; border: 1px solid #cbd5e1; }
    .body p { font-size: var(--fs-sm); color: var(--muted); line-height: 1.5; }
    .foot { margin: var(--s-2) var(--s-4) var(--s-5); min-height: var(--ctl); border-radius: var(--r-md); background: var(--brand); color: var(--white); font-size: var(--fs-md); font-weight: 500; display: flex; align-items: center; justify-content: center; }
  `,
})
export class FormPreview {
  readonly def = input.required<ServiceDefinition>();
  protected readonly at = signal(0);

  /** The app's wizard order: Applicant Info, each form step, Requirements, Payment if any, Review. */
  protected readonly steps = computed(() => {
    const d = this.def();
    const none = (label: string, note: string) => ({ label, note, fields: [] as ServiceDefinition['formSpec']['steps'][0]['fields'] });
    return [
      none('Applicant Info', "Filled in from the resident's profile: name, address, date of birth and contact."),
      ...d.formSpec.steps.map((s) => ({ label: s.label, note: 'No fields in this step yet.', fields: s.fields })),
      none(
        'Requirements & Attachments',
        d.requirements.length ? 'The resident attaches: ' + d.requirements.join('; ') + '.' : 'No documents to attach.',
      ),
      ...(d.payment.required ? [none('Payment', 'Pays ' + d.fee + ' by ' + d.payment.methods.join(', ') + '.')] : []),
      none('Review & Submit', 'The resident checks every answer, then submits. The request starts as Submitted.'),
    ];
  });
  protected readonly current = computed(() => this.steps()[Math.min(this.at(), this.steps().length - 1)]);
}
