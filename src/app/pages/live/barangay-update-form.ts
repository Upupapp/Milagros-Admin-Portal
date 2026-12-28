import { Component, computed, inject, output, signal } from '@angular/core';
import { AccessService } from '../../core/access';
import { BARANGAYS } from '../../core/barangays';
import {
  BarangayUpdate,
  BarangayUpdatesApi,
  ChildRelationship,
  PickFamily,
  PickPerson,
  ProofKind,
  SUBMIT_LABELS,
  SupportingKind,
  UPDATE_KINDS,
  UpdateKind,
  UpdateSubmit,
  UploadedProof,
  updateProblem,
} from '../../core/barangay-updates-api';
import { fileSize } from '../../core/files-api';
import { BarangayIds } from '../../core/incident-register-api';
import { FIELD_STYLES } from './live-bits';
import { Clock } from '../../core/clock';
import { fmtDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';

const MAX_FILES = 5;
const RELATIONSHIPS: ChildRelationship[] = ['Son', 'Daughter', 'Grandchild', 'Other Relative', 'Non-Relative'];
const uuid = () => crypto.randomUUID();

/** "Send an update": one birth, death or move for one of the person's barangays, with its proof. */
@Component({
  selector: 'app-barangay-update-form',
  imports: [],
  template: `
    <form class="card stack" style="gap: var(--s-3)" (submit)="send($event)" aria-labelledby="buf-h">
      <h2 id="buf-h">Send an update</h2>
      <div class="grid">
        <label class="field">Update
          <select name="kind" (change)="setKind($any($event.target).value)">
            @for (k of kinds; track k.key) { <option [value]="k.key" [selected]="kind() === k.key">{{ k.label }}</option> }
          </select>
        </label>
        <label class="field">Barangay<span class="req-mark" aria-hidden="true">*</span>
          <select name="barangay" aria-required="true" (change)="setBarangay($any($event.target).value)">
            <option value="" [selected]="!barangay()">Choose a barangay</option>
            @for (b of barangays(); track b) { <option [value]="b" [selected]="barangay() === b">{{ b }}</option> }
          </select>
        </label>
        <label class="field">{{ dateLabel() }}<span class="req-mark" aria-hidden="true">*</span><input type="date" name="event_on" aria-required="true" [max]="max()" [value]="eventOn()" (input)="eventOn.set($any($event.target).value)" /></label>
      </div>

      @switch (kind()) {
        @case ('born') {
          <fieldset class="stack part">
            <legend>Family the child joins</legend>
            @if (family(); as f) {
              <p class="pick">{{ f.family_name }} family · head {{ f.head_name }} · {{ f.members }} {{ f.members === 1 ? 'member' : 'members' }} <button type="button" class="btn small" (click)="family.set(null)">Change</button></p>
            } @else {
              <label class="field">Search the barangay's families<input name="family-q" [disabled]="!barangay()" placeholder="Family name or head" [value]="q()" (input)="search($any($event.target).value)" /></label>
              @if (!barangay()) { <p class="muted">Choose the barangay first.</p> }
              @for (f of families(); track f.id) { <button type="button" class="btn small choice" (click)="family.set(f)">{{ f.family_name }} family · head {{ f.head_name }}</button> }
              @if (nobody(); as who) { <p class="muted" role="status">No family named “{{ who }}” is on {{ barangay() }}’s list. Check the spelling, or the barangay above.</p> }
              @else if (families().length >= mostFound) { <p class="muted" role="status">These are the first {{ mostFound }}. Type more of the name to find the others.</p> }
            }
          </fieldset>
          <div class="grid">
            <label class="field">Child's full name<span class="req-mark" aria-hidden="true">*</span><input name="child-name" aria-required="true" [value]="childName()" (input)="childName.set($any($event.target).value)" /></label>
            <label class="field">Sex<span class="req-mark" aria-hidden="true">*</span><select name="child-sex" aria-required="true" (change)="childSex.set($any($event.target).value)"><option value="" [selected]="!childSex()">Choose</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
            <label class="field">Place in the family (Optional)<select name="child-relationship" (change)="relationship.set($any($event.target).value)"><option value="">Son or daughter of the head</option>@for (r of relationships; track r) { <option [value]="r">{{ r }}</option> }</select></label>
          </div>
        }
        @case ('moved_in') {
          <div class="grid">
            <label class="field">Head of the family<span class="req-mark" aria-hidden="true">*</span><input name="arrival-head" aria-required="true" [value]="head()" (input)="head.set($any($event.target).value)" /></label>
            <label class="field">Number of people<span class="req-mark" aria-hidden="true">*</span><input type="number" name="arrival-people" aria-required="true" min="1" max="50" [value]="people()" (input)="people.set($any($event.target).value)" /></label>
            <label class="field">Came from<span class="req-mark" aria-hidden="true">*</span><input name="arrival-from" aria-required="true" placeholder="Town or barangay" [value]="cameFrom()" (input)="cameFrom.set($any($event.target).value)" /></label>
            <label class="field">Purok (Optional)<input name="arrival-purok" [value]="purok()" (input)="purok.set($any($event.target).value)" /></label>
          </div>
          <p class="muted">The arrival is recorded. The family then registers through the usual resident registration.</p>
        }
        @default {
          <fieldset class="stack part">
            <legend>Person</legend>
            @if (person(); as p) {
              <p class="pick">{{ p.name }}@if (p.family_name) { · {{ p.family_name }} family }@if (p.birthdate) { · born {{ date(p.birthdate) }} } <button type="button" class="btn small" (click)="person.set(null)">Change</button></p>
              @if (p.deceased_on) { <p class="note warn">Already recorded as deceased on {{ date(p.deceased_on) }}.</p> }
              @else if (p.moved_out_on) { <p class="note warn">Already recorded as moved out on {{ date(p.moved_out_on) }}.</p> }
            } @else {
              <label class="field">Search the barangay's residents<input name="person-q" [disabled]="!barangay()" placeholder="Name" [value]="q()" (input)="search($any($event.target).value)" /></label>
              @if (!barangay()) { <p class="muted">Choose the barangay first.</p> }
              @for (p of found(); track p.kind + p.id) { <button type="button" class="btn small choice" (click)="person.set(p)">{{ p.name }}@if (p.family_name) { · {{ p.family_name }} family }</button> }
              @if (nobody(); as who) { <p class="muted" role="status">No one named “{{ who }}” is on {{ barangay() }}’s resident list. Check the spelling, or the barangay above.</p> }
              @else if (found().length >= mostFound) { <p class="muted" role="status">These are the first {{ mostFound }}. Type more of the name to find the others.</p> }
            }
          </fieldset>
          @if (kind() === 'moved_out') {
            <label class="field">Moved to<span class="req-mark" aria-hidden="true">*</span><input name="moved-to" aria-required="true" placeholder="Town, province or barangay" [value]="movedTo()" (input)="movedTo.set($any($event.target).value)" /></label>
          }
        }
      }

      <fieldset class="stack part">
        <legend>Proof</legend>
        @if (kind() === 'died') {
          <p class="muted">A death needs proof: the registered death certificate, or a barangay certification of death with a medical certificate of death or a burial permit. With a barangay certification, attach both documents.</p>
          <label class="tick"><input type="radio" name="death-proof" [checked]="proofKind() === 'death_certificate'" (change)="proofKind.set('death_certificate')" /> Death certificate</label>
          <label class="tick"><input type="radio" name="death-proof" [checked]="proofKind() === 'barangay_certification'" (change)="proofKind.set('barangay_certification')" /> Barangay certification of death</label>
          @if (proofKind() === 'barangay_certification') {
            <label class="field">Supporting document<span class="req-mark" aria-hidden="true">*</span><select name="supporting" aria-required="true" (change)="supporting.set($any($event.target).value || null)"><option value="" [selected]="!supporting()">Choose</option><option value="medical_certificate">Medical certificate of death</option><option value="burial_permit">Burial permit</option></select></label>
          }
        } @else {
          <label class="field">Kind of proof (Optional)<select name="proof-kind" (change)="proofKind.set($any($event.target).value || null)">
            <option value="" [selected]="!proofKind()">None</option>
            @if (kind() === 'born') { <option value="birth_certificate">Birth certificate</option> } @else { <option value="barangay_certification">Barangay certification</option> }
            <option value="other">Other document</option>
          </select></label>
        }
        <label class="field">Files (pictures or PDF, up to {{ maxFiles }})@if (proofKind()) {<span class="req-mark" aria-hidden="true">*</span>}<input type="file" name="proof-files" [attr.aria-required]="proofKind() ? 'true' : null" multiple accept="image/*,application/pdf" [disabled]="uploading() || files().length >= maxFiles" (change)="add($event)" /></label>
        @if (uploading()) { <p class="muted" role="status">Uploading…</p> }
        @for (f of files(); track f.id) {
          <p class="pick">{{ f.original_name || 'Proof file' }} · {{ size(f.size) }} <button type="button" class="btn small" (click)="remove(f.id)">Remove</button></p>
        }
      </fieldset>

      <label class="field">Note (Optional)<textarea name="note" rows="2" maxlength="1000" [value]="note()" (input)="note.set($any($event.target).value)"></textarea></label>
      @if (missing()) { <p class="muted" role="status">{{ missing() }}</p> }
      @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
      <div class="wrap" style="gap: var(--s-2)">
        <button type="submit" class="btn primary" [disabled]="busy() || uploading() || !!missing()">{{ busy() ? 'Sending…' : 'Send for review' }}</button>
        <button type="button" class="btn" (click)="cancel.emit()">Cancel</button>
      </div>
    </form>
  `,
  styles:
    FIELD_STYLES +
    `
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); }
    .part { gap: var(--s-2); border: 0; padding: 0; margin: 0; }
    .part legend { font-size: var(--fs-sm); font-weight: 600; color: var(--ink); padding: 0; margin-bottom: var(--s-1); }
    .pick { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; font-size: var(--fs-sm); }
    .choice { align-self: flex-start; }
    .tick { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
  `,
})
export class BarangayUpdateForm {
  private readonly access = inject(AccessService);
  private readonly api = inject(BarangayUpdatesApi);
  private readonly ids = inject(BarangayIds);
  readonly sent = output<BarangayUpdate>();
  readonly cancel = output<void>();

  protected readonly kinds = UPDATE_KINDS;
  protected readonly relationships = RELATIONSHIPS;
  protected readonly maxFiles = MAX_FILES;
  private readonly clock = inject(Clock);
  private readonly serverClock = inject(ServerClock);
  /** Today in Manila, by the server's clock: the latest date an update can name. */
  protected readonly max = computed(() => this.serverClock.today(this.clock.now()));
  /** The person's own barangays (all 27 for the whole LGU). */
  protected readonly barangays = computed(() => {
    const me = this.access.current();
    return me.scope === 'lgu' || me.superAdmin ? BARANGAYS.map((b) => b.name) : me.scope;
  });

  readonly kind = signal<UpdateKind>('died');
  readonly barangay = signal('');
  readonly eventOn = signal('');
  readonly q = signal('');
  readonly found = signal<PickPerson[]>([]);
  readonly families = signal<PickFamily[]>([]);
  /** The name the list on screen was read for; '' before the first answer. */
  private readonly searched = signal('');
  /** 28 Dec 2026: a name nobody has said nothing at all, and the person kept waiting for a list. */
  protected readonly nobody = computed(() => {
    const name = this.searched(),
      list = this.kind() === 'born' ? this.families() : this.found();
    return name && name === this.q().trim() && !list.length ? name : '';
  });
  /** The server sends this many at most. */
  protected readonly mostFound = 20;
  readonly person = signal<PickPerson | null>(null);
  readonly family = signal<PickFamily | null>(null);
  readonly movedTo = signal('');
  readonly childName = signal('');
  readonly childSex = signal<'' | 'Male' | 'Female'>('');
  readonly relationship = signal<ChildRelationship | ''>('');
  readonly head = signal('');
  readonly people = signal<number | string>('');
  readonly cameFrom = signal('');
  readonly purok = signal('');
  readonly proofKind = signal<ProofKind | null>(null);
  readonly supporting = signal<SupportingKind | null>(null);
  readonly files = signal<UploadedProof[]>([]);
  readonly note = signal('');
  readonly uploading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  /** One per update, so sending again after a lost reply does not file it twice. */
  private clientUuid = uuid();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;

  constructor() {
    const scope = this.access.scopeFilter();
    const mine = this.barangays();
    this.barangay.set(scope !== 'ALL' && mine.includes(scope) ? scope : mine.length === 1 ? mine[0] : '');
  }

  protected readonly dateLabel = computed(
    () => ({ born: 'Date of birth', died: 'Date of death', moved_in: 'Date they arrived', moved_out: 'Date they left' })[this.kind()],
  );

  setKind(k: UpdateKind) {
    this.kind.set(k);
    this.proofKind.set(null);
    this.supporting.set(null);
    this.clearPick();
  }
  setBarangay(b: string) {
    this.barangay.set(b);
    this.clearPick();
  }
  private clearPick() {
    this.clientUuid = uuid();
    this.person.set(null);
    this.family.set(null);
    this.q.set('');
    this.found.set([]);
    this.families.set([]);
    this.searched.set('');
    this.error.set('');
  }

  /** Searches the barangay's residents (or families, for a birth) as the person types. */
  search(v: string) {
    this.q.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.find(), 300);
  }
  async find() {
    const name = this.barangay();
    if (!name) return;
    const mine = ++this.seq,
      q = this.q().trim();
    try {
      const id = await this.barangayId(name);
      if (this.kind() === 'born') {
        const r = await this.api.families(id, q);
        if (mine === this.seq) this.families.set(r.items);
      } else {
        const r = await this.api.people(id, q);
        if (mine === this.seq) this.found.set(r.items);
      }
      if (mine === this.seq) this.searched.set(q);
    } catch (e) {
      if (mine === this.seq) this.error.set(updateProblem(e));
    }
  }

  async add(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const picked = Array.from(input.files ?? []).slice(0, MAX_FILES - this.files().length);
    input.value = '';
    if (!picked.length) return;
    this.uploading.set(true);
    this.error.set('');
    try {
      for (const f of picked) {
        const up = await this.api.upload(f);
        this.files.update((list) => [...list, up]);
      }
    } catch (e) {
      this.error.set('The file was not uploaded. ' + updateProblem(e));
    } finally {
      this.uploading.set(false);
    }
  }
  remove(id: string) {
    this.files.update((list) => list.filter((f) => f.id !== id));
  }

  /** What is still needed before the update can be sent, in one sentence (empty when it is ready). */
  readonly missing = computed(() => {
    const need: string[] = [];
    if (!this.barangay()) need.push('the barangay');
    if (!this.eventOn()) need.push('the date');
    const k = this.kind();
    if ((k === 'died' || k === 'moved_out') && !this.person()) need.push('the person');
    if (k === 'moved_out' && !this.movedTo().trim()) need.push('where they moved to');
    if (k === 'born') {
      if (!this.family()) need.push('the family');
      if (!this.childName().trim()) need.push("the child's name");
      if (!this.childSex()) need.push("the child's sex");
    }
    if (k === 'moved_in') {
      if (!this.head().trim()) need.push('the head of the family');
      const n = Number(this.people());
      if (!Number.isInteger(n) || n < 1 || n > 50) need.push('the number of people (1 to 50)');
      if (!this.cameFrom().trim()) need.push('where they came from');
    }
    const files = this.files().length;
    if (k === 'died') {
      if (!this.proofKind()) need.push('the kind of proof');
      else if (this.proofKind() === 'death_certificate' && files < 1) need.push('the death certificate file');
      else if (this.proofKind() === 'barangay_certification') {
        if (!this.supporting()) need.push('the supporting document');
        if (files < 2) need.push('both files (the barangay certification and the supporting document)');
      }
    } else if (this.proofKind() && files < 1) need.push('the proof file');
    return need.length ? 'Still needed: ' + need.join(', ') + '.' : '';
  });

  async send(ev?: Event) {
    ev?.preventDefault();
    if (this.busy() || this.uploading() || this.missing()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const body = this.body(await this.barangayId(this.barangay()));
      const u = await this.api.submit(body);
      this.clientUuid = uuid();
      this.sent.emit(u);
    } catch (e) {
      this.error.set(updateProblem(e, SUBMIT_LABELS));
    } finally {
      this.busy.set(false);
    }
  }

  private body(barangay_id: string): UpdateSubmit {
    const k = this.kind();
    const b: UpdateSubmit = { client_uuid: this.clientUuid, kind: k, barangay_id, event_on: this.eventOn() };
    const p = this.person();
    if ((k === 'died' || k === 'moved_out') && p) b.person = { kind: p.kind, id: p.id };
    if (k === 'moved_out') b.moved_to = this.movedTo().trim();
    if (k === 'born') {
      b.family_id = this.family()!.id;
      b.child = {
        full_name: this.childName().trim(),
        sex: this.childSex() as 'Male' | 'Female',
        ...(this.relationship() ? { relationship_to_head: this.relationship() as ChildRelationship } : {}),
      };
    }
    if (k === 'moved_in')
      b.arrival = {
        head_name: this.head().trim(),
        people: Number(this.people()),
        came_from: this.cameFrom().trim(),
        ...(this.purok().trim() ? { purok: this.purok().trim() } : {}),
      };
    if (this.proofKind()) b.proof_kind = this.proofKind()!;
    if (k === 'died' && this.proofKind() === 'barangay_certification' && this.supporting()) b.supporting_kind = this.supporting()!;
    if (this.files().length) b.proof_file_ids = this.files().map((f) => f.id);
    if (this.note().trim()) b.note = this.note().trim();
    return b;
  }

  private async barangayId(name: string): Promise<string> {
    const id = (await this.ids.byName()).get(name);
    if (!id) throw new Error('Unknown barangay');
    return id;
  }

  protected date = fmtDate;
  protected size = fileSize;
}
