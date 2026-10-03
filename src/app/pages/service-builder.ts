import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { TAB_ITEMS, tabByKey } from '../core/nav';
import { Detection, FIELD_TYPES, FieldType, FormField, ServiceDefinition, blankService, detectForm, linkProblems, readDocument } from '../core/service-def';
import { ServiceStore } from '../core/service-store';
import { WorkflowStore } from '../core/workflow';
import { Icon } from '../core/ui';
import { FormPreview } from './form-preview';

const OFFICES = ['Barangay hall', "Mayor's Office", 'Municipal Civil Registrar', 'MSWDO', 'MDRRMO', 'Municipal Health Office', "Treasurer's Office"];
const STEPS = ['Start', 'Basics', 'Form questions', 'Requirements', 'What they get', 'Who and when', 'Staff and decisions', 'Review and publish'];
type Start = '' | 'document' | 'copy' | 'blank';

/**
 * Adds or changes a Dokyu service or Tulong program in eight short steps.
 * A new service can start from its form document, from a copy of another service, or blank.
 */
@Component({
  selector: 'app-service-builder',
  imports: [RouterLink, Icon, FormPreview],
  template: `
    <section class="banner rise">
      <span class="chip"><app-icon [name]="tab.icon" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
        <h1>{{ editing ? 'Change ' + original!.name : kind === 'dokyu' ? 'Add a Dokyu service' : 'Add a Tulong program' }}</h1>
        <p>{{ editing && original!.status !== 'Draft' ? 'Publishing makes version ' + (original!.version + 1) + '. Requests already filed keep the form they started with.' : 'Eight short steps. Nothing reaches residents until you publish.' }}</p>
      </div>
      @if (dirty() && !sureCancel()) { <button type="button" class="btn" (click)="sureCancel.set(true)">Cancel</button> }
      @else { <a class="btn" [class.danger]="sureCancel()" [routerLink]="editing ? ['/services', original!.key] : ['/', kind, home]">{{ sureCancel() ? 'Discard what I entered' : 'Cancel' }}</a> }
    </section>

    <ol class="stepper" aria-label="Steps">
      @for (s of names; track s; let i = $index) {
        <li [class.done]="i < step()" [class.now]="i === step()" [attr.aria-current]="i === step() ? 'step' : null">
          <button type="button" [disabled]="i > reached()" (click)="step.set(i)"><span>{{ i + 1 }}</span>{{ s }}</button>
        </li>
      }
    </ol>

    @if (missing) {
      <p class="card muted">That service is not here. It may have been removed. Go back and open it from the catalogue.</p>
    } @else if (!canAdd()) {
      <p class="card muted">{{ editing ? 'You can view this, but changing it needs the Approve action on it.' : 'You can view this tab, but your access does not let you add to it. Adding needs the Approve action on a service here.' }}</p>
    } @else {
      <section class="card stack" style="gap: var(--s-4)" [attr.aria-label]="names[step()]">
        @switch (step()) {
          @case (0) {
            <h2>How do you want to start?</h2>
            <div class="ways">
              <button type="button" class="way" [class.on]="start() === 'document'" [attr.aria-pressed]="start() === 'document'" (click)="pick('document')"><app-icon name="doc" [size]="24" /><b>From the form document</b><span>Upload the form residents fill in today. The portal builds the questions from it.</span></button>
              <button type="button" class="way" [class.on]="start() === 'copy'" [attr.aria-pressed]="start() === 'copy'" [disabled]="!copies().length" (click)="pick('copy')"><app-icon name="copy" [size]="24" /><b>Copy another one</b><span>{{ copies().length ? 'Start from a service already made in the portal and change what differs.' : 'Nothing made in the portal yet to copy.' }}</span></button>
              <button type="button" class="way" [class.on]="start() === 'blank'" [attr.aria-pressed]="start() === 'blank'" (click)="pick('blank')"><app-icon name="layout" [size]="24" /><b>Start blank</b><span>Type the questions yourself. Use this when there is no document, or only a scan.</span></button>
            </div>
            @if (start() === 'document') {
              <label class="drop">
                <app-icon name="doc" [size]="24" />
                <span>{{ def().source ? def().source!.fileName : 'Choose the form file (Word .docx, PDF or text is read automatically)' }}</span>
                <input type="file" accept=".docx,.txt,.md,.pdf,.doc,image/*" (change)="upload($event)" aria-label="Upload the form document" />
              </label>
              @if (busy()) { <p class="muted" role="status">Reading the document…</p> }
              @if (problem()) { <p class="note warn" role="status">{{ problem() }}</p> }
              @if (found(); as d) {
                <div class="note ok" role="status">Read as a {{ def().source?.readAs }}: found <b>{{ fieldCount() }} questions</b> in <b>{{ def().formSpec.steps.length }} steps</b> and <b>{{ def().requirements.length }} requirements</b>.</div>
                @if (d.skipped.length) {
                  <div class="wrap" style="gap: var(--s-1)"><span class="muted">Left out on purpose:</span>
                    @for (s of d.skipped.slice(0, 10); track $index) { <span class="pill plain tone-slate">{{ s.label }} · {{ s.why }}</span> }
                  </div>
                }
              }
            }
            @if (start() === 'copy') {
              <label class="field" style="max-width: 420px">Copy from
                <select (change)="copy($any($event.target).value)"><option value="">Choose one</option>@for (c of copies(); track c.key) { <option [value]="c.key" [selected]="c.key === copiedFrom()">{{ c.name }} ({{ c.status }})</option> }</select>
              </label>
            }
          }
          @case (1) {
            <h2>What is it?</h2>
            <div class="grid">
              <label class="field wide">Name residents will see
                <input type="text" [value]="def().name" (input)="set('name', $any($event.target).value)" [placeholder]="kind === 'dokyu' ? 'Certificate of Good Moral Character' : 'Municipal Scholarship Program'" />
                @if (nameTaken()) { <span class="err">That name is already used in {{ tab.label }}.</span> }
              </label>
              <label class="field">{{ kind === 'dokyu' ? 'Section' : 'Group' }}
                <input type="text" list="groups" [value]="def().group" (input)="set('group', $any($event.target).value)" />
                <datalist id="groups">@for (g of groups; track g) { <option [value]="g"></option> }</datalist>
              </label>
              <label class="field">Office that handles it
                <select (change)="set('office', $any($event.target).value)">@for (o of offices; track o) { <option [value]="o" [selected]="o === def().office">{{ o }}</option> }</select>
              </label>
              <label class="field wide">Short description
                <textarea rows="2" [value]="def().description" (input)="set('description', $any($event.target).value)" placeholder="Who it is for and what the resident gets."></textarea>
              </label>
            </div>
          }
          @case (2) {
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)"><h2>Check the form questions</h2><button type="button" class="btn small" (click)="addStep()">Add a step</button></div>
            <p class="muted lead">Name, address, birthday and contact are not asked here: the app takes them from the resident's profile.</p>
            <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Form steps">
              @for (s of def().formSpec.steps; track $index; let i = $index) { <button type="button" class="tag" [class.on]="i === at()" [attr.aria-pressed]="i === at()" (click)="at.set(i)">{{ i + 1 }}. {{ s.label }} ({{ s.fields.length }})</button> }
            </div>
            @if (current(); as s) {
              <div class="wrap" style="gap: var(--s-2); align-items: flex-end">
                <label class="field" style="flex: 1 1 240px">Step title<input type="text" [value]="s.label" (input)="renameStep($any($event.target).value)" /></label>
                <button type="button" class="btn small" [disabled]="at() === 0" (click)="moveStep(-1)">Move earlier</button>
                <button type="button" class="btn small danger" (click)="removeStep()">Remove this step</button>
              </div>
              <div class="scroll-x">
                <table style="min-width: 860px">
                  <thead><tr><th>Question</th><th>Answer type</th><th>Choices, or the date it is worked out from</th><th>Show only when</th><th>Required</th><th><span class="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    @for (f of s.fields; track f.key; let i = $index) {
                      <tr>
                        <td><input type="text" [value]="f.label" (change)="editField(i, 'label', $any($event.target).value)" [attr.aria-label]="'Question ' + (i + 1)" /></td>
                        <td><select (change)="editField(i, 'type', $any($event.target).value)" [attr.aria-label]="'Answer type for ' + f.label">@for (t of types; track t.type) { <option [value]="t.type" [selected]="t.type === f.type">{{ t.label }}</option> }</select></td>
                        <td>
                          @if (f.type === 'select' || f.type === 'multiselect') { <input type="text" [value]="f.options?.join(', ') ?? ''" (change)="editField(i, 'options', $any($event.target).value)" placeholder="Public, Private" [attr.aria-label]="'Choices for ' + f.label" /> }
                          @else if (f.type === 'derivedAge') { <select (change)="editField(i, 'derivedFromKey', $any($event.target).value)" [attr.aria-label]="'Date for ' + f.label"><option value="">Choose a date question</option>@for (d of dates(); track d.key) { <option [value]="d.key" [selected]="d.key === f.derivedFromKey">{{ d.label }}</option> }</select> }
                          @else { <span class="muted">Not needed</span> }
                        </td>
                        <td>
                          <select (change)="editField(i, 'when', $any($event.target).value)" [attr.aria-label]="'Show ' + f.label + ' only when'">
                            <option value="">Always</option>
                            @for (c of conditions(f.key); track c.value) { <option [value]="c.value" [selected]="c.value === whenOf(f)">{{ c.label }}</option> }
                          </select>
                        </td>
                        <td><input type="checkbox" [checked]="f.required" (change)="editField(i, 'required', $any($event.target).checked)" [attr.aria-label]="f.label + ' is required'" /></td>
                        <td style="text-align: right; white-space: nowrap"><button type="button" class="btn small" [disabled]="i === 0" (click)="moveField(i, -1)">Up</button> <button type="button" class="btn small danger" (click)="removeField(i)">Remove</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <button type="button" class="btn small" style="align-self: flex-start" (click)="addField()">Add a question</button>
            } @else {
              <p class="note">No questions yet. Add a step, then its questions. A service can also have no questions and only ask for documents.</p>
            }
          }
          @case (3) {
            <h2>Documents the resident must attach</h2>
            <label class="field">One per line
              <textarea rows="6" [value]="def().requirements.join('\\n')" (input)="setLines('requirements', $any($event.target).value)" placeholder="One (1) valid government-issued ID"></textarea>
            </label>
            <p class="muted">In the app, a document the resident already uploaded before can be reused. Staff can flag one that is unclear, and the request waits under review until the resident fixes it.</p>
          }
          @case (4) {
            @if (kind === 'dokyu') {
              <h2>What the resident gets, and what it costs</h2>
              <div class="grid">
                <label class="field">The document they receive<input type="text" [value]="def().output.what" (input)="setOutput('what', $any($event.target).value)" [placeholder]="def().name || 'Certificate'" /></label>
                <label class="field">How long it stays valid<input type="text" [value]="def().output.validity" (input)="setOutput('validity', $any($event.target).value)" placeholder="6 months, or No expiry" /></label>
                <label class="field">Where they pick it up
                  <select (change)="setOutput('pickup', $any($event.target).value)">@for (p of pickups; track p) { <option [selected]="p === def().output.pickup">{{ p }}</option> }</select>
                </label>
                <label class="field">Processing time<input type="text" [value]="def().days" (input)="set('days', $any($event.target).value)" placeholder="Same day" /></label>
              </div>
              <fieldset class="choice">
                <legend>Does the resident pay?</legend>
                <label><input type="radio" name="fee" [checked]="feeKind() === 'free'" (change)="setFee('free')" /> Free</label>
                <label><input type="radio" name="fee" [checked]="feeKind() === 'fixed'" (change)="setFee('fixed')" /> A fixed amount</label>
                <label><input type="radio" name="fee" [checked]="feeKind() === 'assessed'" (change)="setFee('assessed')" /> Assessed by the office for each request</label>
              </fieldset>
              @if (def().payment.required) {
                <div class="grid">
                  @if (feeKind() === 'fixed') { <label class="field">Amount in pesos<input type="number" min="1" [value]="def().payment.amount ?? ''" (input)="setAmount($any($event.target).value)" /></label> }
                  <fieldset class="choice"><legend>How can they pay?</legend>
                    @for (m of methods; track m) { <label><input type="checkbox" [checked]="def().payment.methods.includes(m)" (change)="toggleMethod(m)" /> {{ m }}</label> }
                  </fieldset>
                </div>
                <p class="muted">A Payment step is added to the form, and the document cannot be marked for release until the payment is recorded.</p>
              }
            } @else {
              <h2>What help the resident gets</h2>
              <fieldset class="choice">
                <legend>Kind of help</legend>
                @for (f of forms; track f) { <label><input type="radio" name="form" [checked]="def().assistance.form === f" (change)="setAssist('form', f)" /> {{ f === 'Cash' ? 'Cash assistance' : f === 'Goods' ? 'Goods, such as food packs or medicine' : 'A service, such as training or a referral' }}</label> }
              </fieldset>
              <div class="grid">
                <label class="field">{{ def().assistance.form === 'Cash' ? 'Amount, or how it is decided' : 'What is given' }}<input type="text" [value]="def().assistance.amount" (input)="setAssist('amount', $any($event.target).value)" [placeholder]="def().assistance.form === 'Cash' ? 'Up to ₱5,000, based on assessment' : 'One food pack per family'" /></label>
                <label class="field">Processing time<input type="text" [value]="def().days" (input)="set('days', $any($event.target).value)" placeholder="3-5 working days" /></label>
              </div>
              <p class="note">Residents never pay for Tulong, so there is no Payment step.</p>
            }
          }
          @case (5) {
            <h2>Who can apply, and when</h2>
            <fieldset class="choice">
              <legend>Who works on requests?</legend>
              <label><input type="radio" name="hb" [checked]="def().handledBy === 'barangay'" (change)="set('handledBy', 'barangay')" /> The resident's own barangay</label>
              <label><input type="radio" name="hb" [checked]="def().handledBy === 'lgu'" (change)="set('handledBy', 'lgu')" /> The municipal office, for the whole LGU</label>
            </fieldset>
            <div class="grid">
              <label class="field">Youngest age allowed<input type="number" min="0" [value]="def().eligibility.minAge ?? ''" (input)="setElig('minAge', $any($event.target).value)" placeholder="No limit" /></label>
              <label class="field">Oldest age allowed<input type="number" min="0" [value]="def().eligibility.maxAge ?? ''" (input)="setElig('maxAge', $any($event.target).value)" placeholder="No limit" /></label>
              <label class="field">How often one resident may apply
                <select (change)="setElig('oncePer', $any($event.target).value)"><option value="none" [selected]="def().eligibility.oncePer === 'none'">Any time</option><option value="year" [selected]="def().eligibility.oncePer === 'year'">Once a year</option><option value="ever" [selected]="def().eligibility.oncePer === 'ever'">Once only</option></select>
              </label>
            </div>
            <fieldset class="choice">
              <legend>Which barangays? {{ def().eligibility.barangays.length ? def().eligibility.barangays.length + ' chosen' : 'All 27' }}</legend>
              <div class="wrap" style="gap: var(--s-1)">
                @for (b of barangays; track b) { <button type="button" class="tag" [class.on]="def().eligibility.barangays.includes(b)" [attr.aria-pressed]="def().eligibility.barangays.includes(b)" (click)="toggleBarangay(b)">{{ b }}</button> }
              </div>
            </fieldset>
            <fieldset class="choice">
              <legend>When are requests accepted?</legend>
              <label><input type="radio" name="win" [checked]="def().window.mode === 'always'" (change)="setWindow('mode', 'always')" /> Always open</label>
              <label><input type="radio" name="win" [checked]="def().window.mode === 'dates'" (change)="setWindow('mode', 'dates')" /> Only between two dates</label>
            </fieldset>
            <div class="grid">
              @if (def().window.mode === 'dates') {
                <label class="field">Opens<input type="date" [value]="def().window.from" (input)="setWindow('from', $any($event.target).value)" /></label>
                <label class="field">Closes<input type="date" [value]="def().window.to" (input)="setWindow('to', $any($event.target).value)" /></label>
              }
              <label class="field">Limit on how many can apply<input type="number" min="1" [value]="def().window.slots ?? ''" (input)="setWindow('slots', $any($event.target).value)" placeholder="No limit" /></label>
            </div>
            <p class="muted">Only verified residents can apply to anything; that rule is the app's and cannot be turned off.</p>
          }
          @case (6) {
            <h2>Who decides, and how</h2>
            <label class="field">Steps the resident sees on their request, one per line
              <textarea rows="4" [value]="def().process.join('\\n')" (input)="setLines('process', $any($event.target).value)"></textarea>
            </label>
            @if (!canGrant()) {
              <p class="note">Choosing who works on it is done by someone with Grant under Access control. {{ editing ? 'The staff it has now are kept.' : 'Until then only you and the Super Admin can work on it.' }}</p>
            } @else {
            <div class="scroll-x">
              <table style="min-width: 620px">
                <thead><tr><th>Staff who will work on it</th>@for (a of actions; track a) { <th style="text-align: center">{{ a }}</th> }</tr></thead>
                <tbody>
                  @for (p of people(); track p.id) {
                    <tr><td><span style="font-weight: 500">{{ p.name }}</span><br /><span class="muted">{{ p.role }} · {{ p.scope }}</span></td>
                      @for (a of actions; track a) { <td style="text-align: center"><input type="checkbox" [checked]="staffHas(p.id, a)" (change)="toggleStaff(p.id, a)" [attr.aria-label]="a + ' for ' + p.name" /></td> }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="muted">Process starts verification and marks for release; Approve approves or rejects; Release hands it over. On publish, access to it is set to exactly what is ticked here: unticking someone takes it away. Leave everyone unticked and only the Super Admin can work on it.</p>
            }
            <label class="field">Reasons staff can pick when rejecting, one per line. The resident reads the reason.
              <textarea rows="4" [value]="def().rejectionReasons.join('\\n')" (input)="setLines('rejectionReasons', $any($event.target).value)"></textarea>
            </label>
          }
          @case (7) {
            <h2>Review and publish</h2>
            <div class="wrap" style="gap: var(--s-5); align-items: flex-start">
              <dl class="facts" style="flex: 1 1 320px">
                <div><dt>Name</dt><dd>{{ def().name }}</dd></div>
                <div><dt>{{ kind === 'dokyu' ? 'Section' : 'Group' }} · Office</dt><dd>{{ def().group }} · {{ def().office }}</dd></div>
                <div><dt>Form</dt><dd>{{ fieldCount() }} questions in {{ def().formSpec.steps.length }} steps{{ def().source ? ', built from ' + def().source!.fileName : '' }}</dd></div>
                <div><dt>Documents to attach</dt><dd>{{ def().requirements.length ? def().requirements.join('; ') : 'None' }}</dd></div>
                <div><dt>{{ kind === 'dokyu' ? 'They receive' : 'Help given' }}</dt><dd>{{ gets() }}</dd></div>
                <div><dt>Who can apply</dt><dd>{{ whoText() }}</dd></div>
                <div><dt>When</dt><dd>{{ whenText() }}</dd></div>
                <div><dt>Handled by</dt><dd>{{ def().handledBy === 'barangay' ? "The resident's barangay" : 'The municipal office' }} · {{ staffText() }}</dd></div>
              </dl>
              <app-form-preview [def]="def()" />
            </div>
            @if (issues().length) { <p class="note warn" role="status">Before publishing: {{ issues().join(' ') }}</p> }
          }
        }

        <div class="wrap nav">
          <button type="button" class="btn" [disabled]="step() === 0" (click)="step.set(step() - 1)">Back</button>
          <span style="flex: 1"></span>
          <!-- A draft can be saved from any step once it has a name. A live service is never half-saved. -->
          @if (!live && step() > 0) { <button type="button" class="btn" [disabled]="!canDraft()" (click)="finish('Draft')">Save as draft</button> }
          @if (step() < names.length - 1) {
            <button type="button" class="btn primary" [disabled]="!stepValid()" (click)="next()">Next: {{ names[step() + 1] }}</button>
          } @else {
            <button type="button" class="btn primary" [disabled]="issues().length > 0" (click)="finish('Published')">{{ live ? 'Publish version ' + (original!.version + 1) + (original!.status !== 'Published' ? ' (stays ' + original!.status.toLowerCase() + ')' : '') : 'Publish' }}</button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .stepper { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .stepper button { min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; display: flex; align-items: center; gap: var(--s-2); }
    .stepper button:disabled { cursor: default; opacity: .6; }
    .stepper span { width: 22px; height: 22px; border-radius: 50%; background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; }
    .stepper .now button { border-color: var(--navy); background: var(--navy); color: var(--white); font-weight: 500; } .stepper .now span { background: var(--gold); color: var(--navy); } .stepper .done span { background: var(--green-50); color: var(--green); }
    .ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); }
    .way { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-4); border-radius: var(--r-lg); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); text-align: left; cursor: pointer; } .way b { font-size: var(--fs-lg); font-weight: 600; } .way span { font-size: var(--fs-sm); color: var(--muted); line-height: 1.5; } .way app-icon { color: var(--blue); }
    .way.on { border: 2px solid var(--blue); background: var(--blue-50); } .way:disabled { opacity: .55; cursor: not-allowed; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); } .field.wide { grid-column: 1 / -1; } .err { color: var(--rose); font-size: var(--fs-xs); }
    input[type='text'], input[type='number'], input[type='date'], select, textarea { min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-md); width: 100%; } textarea { resize: vertical; line-height: 1.5; }
    input[type='checkbox'], input[type='radio'] { width: 18px; height: 18px; accent-color: var(--blue); }
    .choice { margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid #e2e8f0; border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--s-1); } .choice legend { padding: 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .choice label { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); font-size: var(--fs-md); cursor: pointer; }
    .drop { position: relative; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-lg); border: 2px dashed var(--blue-200); background: var(--blue-50); color: var(--blue-800); font-size: var(--fs-md); cursor: pointer; } .drop input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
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
  private readonly route = inject(ActivatedRoute);
  protected readonly kind = this.route.snapshot.data['tab'] as 'dokyu' | 'tulong';
  protected readonly home = this.kind === 'dokyu' ? 'services-catalogue' : 'programs';
  protected readonly tab = tabByKey(this.kind)!;
  protected readonly names = STEPS;
  protected readonly offices = OFFICES;
  protected readonly types = FIELD_TYPES;
  protected readonly methods = ['GCash', 'Maya', 'Onsite'];
  protected readonly actions = ['Process', 'Approve', 'Release'];
  protected readonly pickups = ['Barangay hall', 'Municipal office', 'Either one'];
  protected readonly forms: ('Cash' | 'Goods' | 'Service')[] = ['Cash', 'Goods', 'Service'];
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly groups = TAB_ITEMS[this.kind].map((g) => g.group);

  private readonly asked = this.route.snapshot.queryParamMap;
  /** Set when changing an existing service (`?edit=key`). */
  protected readonly original = this.store.byKey(this.asked.get('edit') ?? '') ?? null;
  protected readonly editing = !!this.original && this.original.kind === this.kind;
  /** `?edit=` named something that is not there: say so, rather than quietly starting a new one. */
  protected readonly missing = !!this.asked.get('edit') && !this.editing;
  /** Changing something residents can already see. */
  protected readonly live = this.editing && this.original!.status !== 'Draft';
  /** `?copy=key` opens on an unsaved copy of another service of this tab. */
  private readonly copied = !this.editing && this.store.byKey(this.asked.get('copy') ?? '')?.kind === this.kind ? this.store.copyOf(this.asked.get('copy')!, this.access.actor()) : null;
  protected readonly copiedFrom = signal(this.copied ? this.asked.get('copy')! : '');

  protected readonly step = signal(this.editing || this.copied ? 1 : 0);
  protected readonly reached = signal(this.editing ? STEPS.length - 1 : this.copied ? 1 : 0);
  protected readonly start = signal<Start>(this.editing ? 'blank' : this.copied ? 'copy' : '');
  protected readonly at = signal(0);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly found = signal<Detection | null>(null);
  protected readonly def = signal<ServiceDefinition>(this.editing ? structuredClone(this.original!) : (this.copied ?? blankService(this.kind, this.access.actor(), this.groups[0])));

  /** Adding needs Approve on something in the tab; changing needs Approve on that very service. */
  protected readonly canAdd = computed(() => {
    const p = this.access.current();
    if (p.superAdmin) return true;
    if (this.editing) return can(p, this.kind, this.original!.name, 'Approve');
    return Object.values(p.tabs[this.kind]?.items ?? {}).some((a) => a.includes('Approve'));
  });
  /** Giving people access is Access control's job; the staff step is theirs to fill. */
  protected readonly canGrant = computed(() => can(this.access.current(), 'access', 'Permissions', 'Grant'));
  private readonly first = JSON.stringify(this.def());
  /** Something was entered that leaving would lose. */
  protected readonly dirty = computed(() => JSON.stringify(this.def()) !== this.first);
  protected readonly sureCancel = signal(false);
  protected readonly canDraft = computed(() => this.def().name.trim().length > 2 && !!this.def().group.trim() && !this.nameTaken());
  protected readonly copies = computed(() => this.store.all().filter((s) => s.kind === this.kind));
  protected readonly people = computed(() => this.access.all().filter((p) => !p.superAdmin && p.id !== this.access.current().id).map((p) => ({ id: p.id, name: p.name, role: p.role, scope: p.scope === 'lgu' ? 'Whole LGU' : 'Brgy. ' + p.scope.join(', ') })));
  protected readonly current = computed(() => this.def().formSpec.steps[Math.min(this.at(), this.def().formSpec.steps.length - 1)] ?? null);
  protected readonly fieldCount = computed(() => this.def().formSpec.steps.reduce((n, s) => n + s.fields.length, 0));
  protected readonly dates = computed(() => this.def().formSpec.steps.flatMap((s) => s.fields).filter((f) => f.type === 'date'));
  protected readonly feeKind = computed(() => (!this.def().payment.required ? 'free' : this.def().payment.amount === null ? 'assessed' : 'fixed'));
  protected readonly nameTaken = computed(() => {
    const name = this.def().name.trim().toLowerCase();
    if (this.editing && name === this.original!.name.toLowerCase()) return false;
    // Another service or a draft of the same name, published or not.
    return TAB_ITEMS[this.kind].some((g) => g.items.some((i) => i.toLowerCase() === name)) || this.store.all().some((s) => s.kind === this.kind && s.key !== this.original?.key && s.name.toLowerCase() === name);
  });

  protected readonly stepValid = computed(() => {
    const d = this.def();
    switch (this.step()) {
      case 0: return this.start() === 'blank' || (this.start() === 'document' && !!d.source && !this.busy()) || (this.start() === 'copy' && !!d.name);
      case 1: return d.name.trim().length > 2 && !!d.group.trim() && !this.nameTaken();
      case 4: return !!d.days.trim() && (!d.payment.required || (d.payment.methods.length > 0 && (this.feeKind() === 'assessed' || (d.payment.amount ?? 0) > 0)));
      case 5: return d.window.mode === 'always' || (!!d.window.from && !!d.window.to && d.window.from <= d.window.to);
      case 6: return d.process.length > 0 && d.rejectionReasons.length > 0;
      default: return true;
    }
  });

  protected readonly issues = computed(() => {
    const d = this.def();
    const out: string[] = [];
    if (d.name.trim().length < 3) out.push('Give it a name.');
    if (this.nameTaken()) out.push('That name is already in use.');
    if (!this.fieldCount() && !d.requirements.length) out.push('Add at least one question or one document to attach.');
    const fields = d.formSpec.steps.flatMap((s) => s.fields);
    if (fields.some((f) => (f.type === 'select' || f.type === 'multiselect') && (f.options?.length ?? 0) < 2)) out.push('Every "choose" question needs at least two choices.');
    if (fields.some((f) => f.type === 'derivedAge' && !f.derivedFromKey)) out.push('Every age question needs the date it is worked out from.');
    if (!d.days.trim()) out.push('Say how long processing takes.');
    if (!d.group.trim()) out.push('Choose its section or group.');
    if (this.kind === 'dokyu' && d.payment.required) {
      if (!d.payment.methods.length) out.push('Choose at least one way to pay.');
      if (this.feeKind() === 'fixed' && !((d.payment.amount ?? 0) > 0)) out.push('Set the fee amount.');
    }
    if (!d.process.length) out.push('List the steps the resident sees.');
    if (!d.rejectionReasons.length) out.push('Give at least one reason staff can pick when rejecting.');
    const labels = fields.map((f) => f.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) out.push('Two questions have the same wording. Give each its own.');
    if (new Set(d.requirements.map((r) => r.toLowerCase())).size !== d.requirements.length) out.push('A document is listed twice.');
    out.push(...linkProblems(d.formSpec.steps));
    if (d.eligibility.minAge !== null && d.eligibility.maxAge !== null && d.eligibility.minAge > d.eligibility.maxAge) out.push('The youngest age is above the oldest age.');
    if (d.window.mode === 'dates' && !(d.window.from && d.window.to && d.window.from <= d.window.to)) out.push('Set the opening and closing dates.');
    return out;
  });

  protected readonly gets = computed(() => {
    const d = this.def();
    if (this.kind === 'tulong') return (d.assistance.form === 'Cash' ? 'Cash' : d.assistance.form === 'Goods' ? 'Goods' : 'A service') + (d.assistance.amount ? ': ' + d.assistance.amount : '') + ' · ' + (d.days || 'time not set');
    return (d.output.what || d.name) + (d.output.validity ? ', valid ' + d.output.validity : '') + ' · pick up at ' + d.output.pickup.toLowerCase() + ' · ' + d.fee + (d.payment.required ? ' by ' + d.payment.methods.join(', ') : '') + ' · ' + (d.days || 'time not set');
  });
  protected readonly whoText = computed(() => {
    const e = this.def().eligibility;
    const parts = ['Verified residents'];
    if (e.barangays.length) parts.push('of ' + e.barangays.join(', '));
    if (e.minAge !== null || e.maxAge !== null) parts.push('aged ' + (e.minAge ?? 0) + (e.maxAge !== null ? ' to ' + e.maxAge : ' and above'));
    if (e.oncePer !== 'none') parts.push(e.oncePer === 'year' ? 'once a year' : 'once only');
    return parts.join(', ');
  });
  protected readonly whenText = computed(() => {
    const w = this.def().window;
    return (w.mode === 'always' ? 'Always open' : w.from + ' to ' + w.to) + (w.slots !== null ? ' · up to ' + w.slots + ' applicants' : '');
  });
  protected readonly staffText = computed(() => {
    const names = this.def().staff.filter((s) => s.actions.length).map((s) => this.access.person(s.personId)?.name).filter(Boolean);
    return names.length ? names.join(', ') : 'Super Admin only, until staff are added';
  });

  protected set<K extends keyof ServiceDefinition>(key: K, value: ServiceDefinition[K]) {
    this.def.update((d) => ({ ...d, [key]: value }));
  }
  protected setLines(key: 'requirements' | 'process' | 'rejectionReasons', text: string) {
    this.set(key, text.split('\n').map((l) => l.trim()).filter(Boolean));
  }
  protected setOutput(key: 'what' | 'validity' | 'pickup', value: string) {
    this.def.update((d) => ({ ...d, output: { ...d.output, [key]: value } }));
  }
  protected setAssist(key: 'form' | 'amount', value: string) {
    this.def.update((d) => ({ ...d, assistance: { ...d.assistance, [key]: value } }));
  }
  protected setElig(key: 'minAge' | 'maxAge' | 'oncePer', value: string) {
    this.def.update((d) => ({ ...d, eligibility: { ...d.eligibility, [key]: key === 'oncePer' ? value : value === '' ? null : Math.max(0, Math.round(Number(value))) } }));
  }
  protected toggleBarangay(b: string) {
    this.def.update((d) => ({ ...d, eligibility: { ...d.eligibility, barangays: d.eligibility.barangays.includes(b) ? d.eligibility.barangays.filter((x) => x !== b) : [...d.eligibility.barangays, b] } }));
  }
  protected setWindow(key: 'mode' | 'from' | 'to' | 'slots', value: string) {
    this.def.update((d) => ({ ...d, window: { ...d.window, [key]: key === 'slots' ? (value === '' ? null : Math.max(1, Math.round(Number(value)))) : value } }));
  }
  protected staffHas(id: string, action: string) {
    return this.def().staff.find((s) => s.personId === id)?.actions.includes(action) ?? false;
  }
  protected toggleStaff(id: string, action: string) {
    this.def.update((d) => {
      const staff = structuredClone(d.staff);
      let s = staff.find((x) => x.personId === id);
      if (!s) { s = { personId: id, actions: [] }; staff.push(s); }
      s.actions = s.actions.includes(action) ? s.actions.filter((a) => a !== action) : [...s.actions, action];
      return { ...d, staff: staff.filter((x) => x.actions.length) };
    });
  }
  protected next() {
    if (!this.stepValid()) return;
    this.step.update((s) => s + 1);
    this.reached.update((r) => Math.max(r, this.step()));
  }

  /** Choosing another way to start begins again from nothing, so one way's content never leaks into another. */
  protected pick(mode: Start) {
    if (mode === this.start()) return;
    this.start.set(mode);
    this.def.set(blankService(this.kind, this.access.actor(), this.groups[0]));
    this.copiedFrom.set('');
    this.found.set(null);
    this.problem.set('');
    this.at.set(0);
    this.reached.set(0);
  }

  protected copy(key: string) {
    const c = this.store.copyOf(key, this.access.actor());
    if (!c) return;
    this.def.set(c);
    this.copiedFrom.set(key);
    this.at.set(0);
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
    if (read.note) this.problem.set(read.note);
    const found = detectForm(read.text);
    if (!found.steps.length && !found.requirements.length) { this.problem.set('The file was read, but no questions were found in it. Add them yourself in the Form questions step.'); return; }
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
  protected moveStep(by: number) {
    this.steps((s) => { [s[this.at()], s[this.at() + by]] = [s[this.at() + by], s[this.at()]]; });
    this.at.update((a) => a + by);
  }
  protected removeStep() {
    this.steps((s) => {
      const gone = new Set(s.splice(this.at(), 1)[0].fields.map((f) => f.key));
      // Questions that depended on the removed ones are shown always, and ages lose their date.
      for (const st of s) for (const f of st.fields) {
        if (f.visibleWhenKey && gone.has(f.visibleWhenKey)) { delete f.visibleWhenKey; delete f.visibleWhenValueIn; }
        if (f.derivedFromKey && gone.has(f.derivedFromKey)) delete f.derivedFromKey;
      }
    });
    this.at.set(Math.max(0, this.at() - 1));
  }
  protected addField() {
    this.steps((s) => { const used = new Set(s.flatMap((x) => x.fields.map((f) => f.key))); let key = 'question_' + (s[this.at()].fields.length + 1); while (used.has(key)) key += '_2'; s[this.at()].fields.push({ key, label: 'New question', type: 'text', required: true }); });
  }
  protected removeField(i: number) {
    this.steps((s) => {
      const gone = s[this.at()].fields.splice(i, 1)[0];
      // A question shown only for an answer to the removed one becomes always shown.
      for (const st of s) for (const f of st.fields) if (f.visibleWhenKey === gone.key) { delete f.visibleWhenKey; delete f.visibleWhenValueIn; }
    });
  }
  protected moveField(i: number, by: number) {
    this.steps((s) => { const f = s[this.at()].fields; [f[i], f[i + by]] = [f[i + by], f[i]]; });
  }

  /** "Show only when": each choice of every earlier "choose one" question. */
  protected conditions(ownKey: string) {
    const order = this.def().formSpec.steps.flatMap((s) => s.fields);
    const own = order.findIndex((f) => f.key === ownKey);
    return order.slice(0, Math.max(0, own)).filter((f) => f.type === 'select' && (f.options?.length ?? 0) > 0)
      .flatMap((f) => f.options!.map((o) => ({ value: f.key + '=' + o, label: f.label + ' is ' + o })));
  }
  protected whenOf(f: FormField) {
    return f.visibleWhenKey ? f.visibleWhenKey + '=' + (f.visibleWhenValueIn?.[0] ?? '') : '';
  }
  protected editField(i: number, key: 'label' | 'type' | 'options' | 'required' | 'derivedFromKey' | 'when', value: string | boolean) {
    this.steps((s) => {
      const f: FormField = s[this.at()].fields[i];
      if (key === 'label') f.label = String(value).trim() || f.label;
      else if (key === 'required') f.required = !!value;
      else if (key === 'options') f.options = String(value).split(',').map((o) => o.trim()).filter(Boolean);
      else if (key === 'derivedFromKey') f.derivedFromKey = String(value) || undefined;
      else if (key === 'when') {
        // Keys never hold '=', choices may: split at the first one only.
        const at = String(value).indexOf('=');
        const [k, v] = at < 0 ? ['', ''] : [String(value).slice(0, at), String(value).slice(at + 1)];
        if (k && v) { f.visibleWhenKey = k; f.visibleWhenValueIn = [v]; } else { delete f.visibleWhenKey; delete f.visibleWhenValueIn; }
      } else {
        f.type = value as FieldType;
        if (f.type !== 'select' && f.type !== 'multiselect') delete f.options; else f.options ??= [];
        if (f.type !== 'derivedAge') delete f.derivedFromKey; else f.required = false;
      }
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
    if (!this.canAdd() || this.missing) return;
    if (status === 'Published' && this.issues().length) return;
    // A live service is changed only by publishing a checked new version.
    if (status === 'Draft' && (this.live || !this.canDraft())) return;
    const d = this.def();
    const by = this.access.actor();
    const version = this.live ? this.original!.version + 1 : this.editing ? this.original!.version : 1;
    const tulong = this.kind === 'tulong';
    const def: ServiceDefinition = {
      ...d, name: d.name.trim(), group: d.group.trim(), version,
      // Publishing a change keeps a paused or archived service as it was; reopening it is its own step.
      status: this.live ? this.original!.status : status,
      key: this.editing ? this.original!.key : this.store.uniqueKey(this.kind, d.name),
      // Only someone who may grant access changes who works on it.
      staff: this.canGrant() ? d.staff : (this.original?.staff ?? []),
      // Residents never pay for Tulong.
      fee: tulong ? 'Free' : d.fee, payment: tulong ? { ...d.payment, required: false, amount: null } : d.payment,
      history: [...d.history, { version, by, note: status === 'Published' ? (this.live ? 'Published version ' + version : 'Published') : 'Saved as a draft' }],
    };
    this.store.save(def, { grant: status === 'Published' && this.canGrant(), author: this.editing ? undefined : this.access.current().id });
    this.flow.note(by, (status === 'Published' ? 'published ' : 'saved a draft of ') + def.name + (this.live ? ' (version ' + version + ')' : '') + ' in ' + this.tab.label + '.');
    void this.router.navigate(['/services', def.key]);
  }
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
