import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { CentreReadinessApi, RTeam, RTeamCandidate } from '../../core/centre-readiness-api';
import { isRefused } from '../../core/refused-read';
import { actualSuperAdmin } from '../../core/super-admin-receiving';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { DialogKeys } from '../dialog';

/** "SO" for "Sample Staff One": first and last initials. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

/**
 * 26 Dec 2026: the two people chosen when the box was left for someone's Offices page, by center and by who chose them. The box
 * opens with them again on the way back; they were lost, and had to be looked up once more.
 */
const left = new Map<string, { manager: string | null; approver: string | null; at: number }>();
/** Someone who comes back later than this starts from the two saved now. */
const COMES_BACK_WITHIN = 30 * 60_000;

/**
 * Who sends a center for approval and who approves it, chosen together on the center's page (Kim, 16 Dec 2026). It was
 * one person at a time on Center readiness, by staff ID. The two must be different people; the server holds the same
 * rules (never oneself, only someone whose access already allows it).
 */
@Component({
  selector: 'app-centre-team',
  imports: [DialogKeys, Icon, RouterLink],
  template: `
    <div class="hd">
      <h2>Manager and approver</h2>
      @if (team()?.can_assign) { <button type="button" [class]="'btn small' + (assigned() ? '' : ' primary')" (click)="open()">{{ assigned() ? 'Change' : 'Choose' }}</button> }
    </div>
    @if (team(); as t) {
      <ul>
        @for (r of rows(); track r.does) {
          <li>
            <span class="avatar tone-brand-soft" aria-hidden="true">{{ r.initials || '?' }}</span>
            <span class="t"><b>{{ r.name || 'No one yet' }}</b><span>{{ r.does }}{{ r.role ? ' · ' + r.role : '' }}</span><span>{{ r.work }}</span>@if (r.blind) { <span class="blind">{{ r.blind }}</span> } @if (r.needs && t.can_assign) { <span class="blind">{{ r.needs }}</span> }</span>
          </li>
        }
      </ul>
      @if (contactNote(); as note) { <p class="fine">{{ note }}</p> }
      @if (!assigned() && !t.can_assign) { <p class="fine">The Super Admin chooses them, on this page. Readiness can’t be approved before that.</p> }
    } @else { <p class="fine" role="status">{{ error() || 'Loading…' }}</p> }
    @if (picking()) {
      <div class="scrim" (click)="close()"></div>
      <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="ct-t" appDialog (dismiss)="close()">
        <div class="hd top">
          <span class="t"><h2 id="ct-t">Manager and approver</h2><span>{{ name() }}</span></span>
          <button type="button" class="x" aria-label="Close" (click)="close()"><app-icon name="x" [size]="16" /></button>
        </div>
        @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
        <fieldset [disabled]="saving()">
          <legend>Manager · sends the setup for approval</legend>
          <div class="opts">
            @for (p of managers(); track p.person_id) {
              <label [class.on]="manager() === p.person_id" [class.off]="p.self || !p.sees_inside">
                <input type="radio" name="ct-manager" [checked]="manager() === p.person_id" [disabled]="p.self || !p.sees_inside" (change)="pickManager(p.person_id)" />
                <span class="t"><b>{{ p.name }}</b><span>{{ p.role }}</span></span>
                @if (p.self) { <span class="fine">You can’t choose yourself</span> } @else if (!p.sees_inside) { <span class="fine cant">Can’t see the families inside @if (setsOffices()) { <a [routerLink]="officesPath" [queryParams]="{ person: p.person_id, domain: 'evacuation' }" [attr.aria-label]="'Set their office: ' + p.name" (click)="leaving($event)">Set their office</a> }</span> }
              </label>
            } @empty { <p class="fine">No one can do this yet. Give someone Prepare and Submit on Center readiness in Access control.</p> }
          </div>
        </fieldset>
        <fieldset [disabled]="saving()">
          <legend>Approver · must be a different person</legend>
          <div class="opts">
            @for (p of approvers(); track p.person_id) {
              <label [class.on]="approver() === p.person_id" [class.off]="p.self || !p.sees_inside || manager() === p.person_id">
                <input type="radio" name="ct-approver" [checked]="approver() === p.person_id" [disabled]="p.self || !p.sees_inside || manager() === p.person_id" (change)="approver.set(p.person_id)" />
                <span class="t"><b>{{ p.name }}</b><span>{{ p.role }}</span></span>
                @if (p.self) { <span class="fine">You can’t choose yourself</span> } @else if (manager() === p.person_id) { <span class="fine">Already the manager</span> } @else if (!p.sees_inside) { <span class="fine cant">Can’t see the families inside @if (setsOffices()) { <a [routerLink]="officesPath" [queryParams]="{ person: p.person_id, domain: 'evacuation' }" [attr.aria-label]="'Set their office: ' + p.name" (click)="leaving($event)">Set their office</a> }</span> }
              </label>
            } @empty { <p class="fine">No one can do this yet. Give someone Approve on Center readiness in Access control.</p> }
          </div>
        </fieldset>
        @if (someBlind()) { <p class="fine">{{ blindText() }}</p> }
        <p class="fine">Saving also gives them what they need, if they don’t have it: the manager can view Center configuration, and the approver gets the notification bell (My work queue).</p>
        <p class="fine">Both get a notification. The approver gets another one when there is something to approve.</p>
        <div class="foot">
          <button type="button" class="btn" (click)="close()">Cancel</button>
          <button type="button" class="btn primary" [disabled]="saving() || !dirty()" (click)="save()">{{ saving() ? 'Saving…' : 'Save' }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .hd { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .hd.top { align-items: flex-start; }
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .dlg h2 { font-size: var(--fs-xl); color: var(--ink); }
    .fine { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; gap: var(--s-3); }
    /* No dead space: beside a taller card the manager and the approver share the card's height, each on its own tile. */
    :host > ul { flex: 1; display: flex; flex-direction: column; gap: var(--s-2); }
    :host > ul > li { flex: 1; padding: var(--s-3) var(--s-4); border-radius: var(--r-md); background: var(--brand-wash); }
    .t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); overflow-wrap: anywhere; }
    .t b { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .t > span { font-size: var(--fs-sm); color: var(--muted); }
    .t > .blind { color: var(--rose); }
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .dlg { position: fixed; z-index: 41; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(38rem, calc(100vw - var(--s-6))); max-height: calc(100vh - var(--s-7)); overflow: auto; display: flex; flex-direction: column; gap: var(--s-4); padding: var(--s-6); border-radius: var(--r-xl); background: var(--white); box-shadow: var(--shadow); }
    .x { flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); display: grid; place-items: center; cursor: pointer; color: var(--ink); }
    fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
    legend { padding: 0 0 var(--s-2); font-size: var(--fs-sm); font-weight: 500; color: var(--text); }
    .opts { display: flex; flex-direction: column; gap: var(--s-2); max-height: 15rem; overflow: auto; }
    .opts label { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); cursor: pointer; }
    .opts label.on { border-color: var(--brand); background: var(--brand-50); }
    .opts label.off { cursor: default; }
    .opts label.off .t { opacity: 0.6; }
    .cant { display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
    .cant a { color: var(--brand-700); font-weight: 500; }
    .opts input { flex: none; width: 1.2rem; height: 1.2rem; margin: 0; accent-color: var(--brand); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--rose-50); color: var(--rose); }
    .foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); }
  `,
})
export class CentreTeam {
  readonly centre = input.required<string>();
  readonly name = input('');
  /** The manager typed in the center's profile: a name on paper, not a staff account. */
  readonly contact = input('');
  /** Read again when this changes (the readiness record was read again). */
  readonly seen = input<unknown>(null);
  /** The two were saved: what this person may do here can have changed. */
  readonly changed = output<void>();
  /** P3-7 (26 Dec 2026): why the two could not be read again while the card still shows them; '' once they were. */
  readonly reread = output<string>();
  private readonly api = inject(CentreReadinessApi);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  /** Offices for Evacuees are set by the Super Admin alone; anyone else who chooses the two is told whom to ask. */
  protected readonly setsOffices = computed(() => actualSuperAdmin(this.access));
  protected readonly officesPath = '/access/permissions/office-access';
  protected readonly blindText = computed(
    () =>
      'Someone who can’t see the families inside can’t send or approve: they need the office that registered the families. ' +
      (this.setsOffices()
        ? 'Press Set their office beside their name. The two you chose here stay chosen.'
        : 'Ask the Super Admin to set it for them for Evacuees, in Admin users under Offices.'),
  );
  readonly team = signal<RTeam | null>(null);
  readonly error = signal('');
  readonly picking = signal(false);
  readonly saving = signal(false);
  readonly manager = signal<string | null>(null);
  readonly approver = signal<string | null>(null);
  private generation = 0;

  readonly assigned = computed(() => !!this.team()?.managers.length && !!this.team()?.approvers.length);
  /** 28 Dec 2026: "No one yet" stood here right after a manager was typed in the profile, as if it had not been saved. */
  protected readonly contactNote = computed(() => {
    const typed = this.contact().trim(),
      t = this.team();
    if (!typed || !t || t.managers.length) return '';
    return typed + ' is the contact person written in the profile. Who sends for approval is a staff account, chosen here.';
  });
  protected readonly rows = computed(() => {
    const t = this.team(),
      // The server's name for someone whose account is turned off or deleted: saving them again gives nothing.
      gone = (list: RTeam['managers']) => list.length > 0 && list.every((p) => p.name === 'Account turned off'),
      row = (does: string, work: string, list: RTeam['managers'], lacks: string) => ({
        does,
        work,
        name: list.map((p) => p.name).join(', '),
        role: list.length === 1 ? list[0].role : '',
        initials: list.length ? initialsOf(list[0].name) : '',
        blind: list.length && !gone(list) && !list.some((p) => p.sees_inside) ? 'Can’t see the families inside, so can’t do this yet' : '',
        needs: gone(list)
          ? 'Nobody can do this until somebody else is chosen. Click Change.'
          : list.some((p) => !p.has_access)
            ? lacks + ' Click Change, then Save to give it.'
            : '',
      });
    return [
      row(
        'Sends for approval',
        'Sends the rooms and what people need, and again after a change.',
        t?.managers ?? [],
        'Has no Center configuration access.',
      ),
      row('Approves', 'Checks what was sent, then approves it or asks for changes.', t?.approvers ?? [], 'Has no notification bell.'),
    ];
  });
  protected readonly managers = computed(() => this.choices('can_manage'));
  protected readonly approvers = computed(() => this.choices('can_approve'));
  protected readonly someBlind = computed(() => (this.team()?.candidates ?? []).some((c) => !c.self && !c.sees_inside));
  protected readonly dirty = computed(
    () =>
      !!(this.manager() || this.approver()) &&
      (this.chose() || this.lacking().some((p) => p.person_id === this.manager() || p.person_id === this.approver())),
  );
  /** Someone else is chosen than the people saved now. */
  private readonly chose = computed(
    () => this.manager() !== this.only(this.team()?.managers) || this.approver() !== this.only(this.team()?.approvers),
  );
  /** Named already, without the access saving gives: Save works for them though nobody changes. */
  private readonly lacking = computed(() =>
    [...(this.team()?.managers ?? []), ...(this.team()?.approvers ?? [])].filter((p) => !p.has_access),
  );
  constructor() {
    effect(() => {
      const id = this.centre();
      this.seen();
      untracked(() => void this.load(id));
    });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }
  private choices(may: 'can_manage' | 'can_approve'): RTeamCandidate[] {
    return (this.team()?.candidates ?? []).filter((c) => c[may]);
  }
  /** The one person in a role; null for none, or when several hold it from before and one must now be chosen. */
  private only(list: RTeam['managers'] | undefined): string | null {
    return list?.length === 1 ? list[0].person_id : null;
  }
  /**
   * The two of this center; when they can't be read again they stay. `box`: read for the open box, after someone else
   * changed them; any other answer is not put under it, or it would be saved over people nobody was shown.
   */
  private async load(id: string, box = false) {
    const g = ++this.generation;
    if (id !== this.teamOf) this.team.set(null);
    this.teamOf = id;
    try {
      const t = await this.api.team(id);
      if (g !== this.generation || (this.picking() && !box)) return;
      this.team.set(t);
      this.error.set('');
      this.reread.emit('');
      if (!box) this.comeBack();
    } catch (e) {
      if (g !== this.generation) return;
      if (this.team() && !isRefused(e)) {
        this.reread.emit(describeError(e));
        return;
      }
      this.team.set(null);
      this.error.set(describeError(e));
      this.reread.emit('');
    }
  }
  private teamOf = '';
  private leftKey() {
    return this.centre() + ' ' + this.access.current().id;
  }
  /** Off to someone's Offices page: the two chosen so far are kept. A link opened in another tab leaves the box as it is. */
  protected leaving(event: MouseEvent) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    left.set(this.leftKey(), { manager: this.manager(), approver: this.approver(), at: Date.now() });
  }
  /** Back from there: the box opens with the two again, except someone who can't be chosen any more. */
  private comeBack() {
    const key = this.leftKey(),
      kept = left.get(key);
    left.delete(key);
    if (!kept || Date.now() - kept.at > COMES_BACK_WITHIN) return;
    this.open();
    if (!this.picking()) return;
    const free = (list: RTeamCandidate[], id: string | null) => list.some((p) => p.person_id === id && !p.self && p.sees_inside);
    if (free(this.managers(), kept.manager)) this.pickManager(kept.manager!);
    if (free(this.approvers(), kept.approver) && kept.approver !== this.manager()) this.approver.set(kept.approver);
  }
  open() {
    const t = this.team();
    if (!t?.can_assign) return;
    this.manager.set(this.only(t.managers));
    this.approver.set(this.only(t.approvers));
    this.error.set('');
    this.picking.set(true);
  }
  close() {
    if (this.saving()) return;
    // Escape, Close, Cancel and a press beside the box all come here.
    if (this.chose() && !confirm('Close and discard the people you chose?')) return;
    this.picking.set(false);
    this.error.set('');
  }
  pickManager(id: string) {
    this.manager.set(id);
    if (this.approver() === id) this.approver.set(null);
  }
  async save() {
    const t = this.team(),
      id = this.centre();
    if (!t || this.saving() || !this.dirty()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const saved = await this.api.setTeam(id, {
        client_uuid: crypto.randomUUID(),
        expected_revision: t.revision,
        manager_person_id: this.manager(),
        approver_person_id: this.approver(),
      });
      // A read asked for before this answer may still bring the two from before the save.
      this.generation++;
      this.team.set(saved);
      this.reread.emit('');
      this.picking.set(false);
      this.toasts.success('Manager and approver saved.');
      this.changed.emit();
    } catch (e) {
      // Someone else changed the two since they were read: show who they are now, with the reason.
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') await this.load(id, true);
      this.error.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
}
