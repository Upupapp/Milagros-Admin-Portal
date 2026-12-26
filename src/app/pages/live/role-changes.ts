import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PermissionCatalog } from '../../core/admin-permissions-api';
import { dateShort } from '../../core/dates';
import { people } from '../../core/role-rules';
import { type RoleChange, type RoleRecord, RolesApi, detailsOf } from '../../core/roles-api';
import { ConfirmDialog } from './live-bits';
import { roleLines } from './role-draft';

/**
 * What was changed on a built-in role in this town, when and by whom, and the way back to how it came (R18, 26 Dec 2026). A server
 * that can put it back sends what it came as; with an older one the first change in the Audit log says it, for someone who may
 * open that.
 */
@Component({
  selector: 'app-role-changes',
  imports: [ConfirmDialog, RouterLink],
  template: `
    <section class="card" aria-labelledby="ch-h">
      <div class="hd">
        <div>
          <h2 id="ch-h" tabindex="-1">What was changed here</h2>
          <p class="hint">{{ when() }}</p>
        </div>
        <button type="button" class="btn small" (click)="closed.emit()">Close</button>
      </div>
      @if (parts(); as list) {
        @if (list.length) {
          <div class="cols">
            @for (p of list; track p.title) {
              <div>
                <h3>{{ p.title }}</h3>
                <ul>@for (l of p.lines; track $index) { <li>{{ l }}</li> }</ul>
              </div>
            }
          </div>
        } @else { <p>It gives the same again as when it came.</p> }
      } @else if (reading()) { <p class="hint" role="status">Reading what was changed…</p> }
      @else { <p>{{ mayLog() ? 'What was changed is in its history.' : 'What was changed is in the Audit log. Ask the Super Admin.' }}</p> }
      <div class="acts">
        @if (role().shipped && mayReset()) { <button type="button" class="btn" [disabled]="busy() || unsaved()" (click)="asking.set(true)">Put back to how it came</button> }
        @if (mayLog()) { <a class="btn" routerLink="/access/audit-log/history" [queryParams]="{ entity: 'role', id: role().key }">See its history</a> }
        @if (role().shipped && mayReset() && unsaved()) { <span class="hint">Save or discard your changes first.</span> }
      </div>
    </section>
    @if (asking()) {
      <app-confirm-dialog [title]="'Put ' + role().title + ' back to how it came?'" confirmLabel="Put it back" [busy]="busy()" (confirm)="asking.set(false); putBack.emit()" (cancel)="asking.set(false)">
        <p>Its title, its details and what it can do are again as they came with the portal. Offices and emergency contacts chosen here for this role go too.</p>
        @if (role().holders.length) { <p>{{ keepText() }}</p> }
      </app-confirm-dialog>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .card { display: flex; flex-direction: column; gap: var(--s-3); }
    .hd { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-3); }
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    h3 { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    p { margin: 0; overflow-wrap: anywhere; }
    .hint { font-size: var(--fs-sm); color: var(--muted); }
    .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr)); gap: var(--s-3); }
    .cols > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); min-width: 0; }
    ul { margin: var(--s-1) 0 0; padding-left: var(--s-5); font-size: var(--fs-sm); }
    li { overflow-wrap: anywhere; }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  `,
})
export class RoleChanges {
  private readonly rolesApi = inject(RolesApi);
  private readonly abort = new AbortController();
  readonly role = input.required<RoleRecord>();
  readonly catalog = input<PermissionCatalog | null>(null);
  /** This person may open the Audit log, where the changes stand. */
  readonly mayLog = input(false);
  readonly mayReset = input(false);
  /** Something on the role isn't saved yet: putting it back would lose it. */
  readonly unsaved = input(false);
  readonly busy = input(false);
  readonly putBack = output<void>();
  readonly closed = output<void>();

  protected readonly asking = signal(false);
  protected readonly reading = signal(false);
  /** The changes the Audit log has, newest first, and whether it has more than were read; null while they aren't known. */
  private readonly log = signal<{ items: RoleChange[]; more: boolean } | null>(null);
  private turn = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    // Read once per state of the role: a save while this is open adds to it.
    const state = computed(() => (this.mayLog() ? this.role().key + '/' + this.role().version : ''));
    effect(() => {
      if (state()) untracked(() => void this.read());
    });
  }
  private async read() {
    const turn = ++this.turn;
    this.reading.set(true);
    const r = await this.rolesApi.changes(this.role().key, this.abort.signal).catch(() => null);
    if (turn !== this.turn) return;
    this.log.set(r && { items: r.items, more: !!r.next_cursor });
    this.reading.set(false);
  }

  protected readonly when = computed(() => {
    const last = this.log()?.items.find((c) => c.action === 'role.update'),
      at = last?.at ?? this.role().customized_at;
    return (at ? 'Last changed on ' + dateShort(at) : 'Changed') + (last?.actor_name ? ' by ' + last.actor_name : '') + '.';
  });
  /** The role as it came: from the server, or as it was before the first change here (since it was last put back). */
  private readonly came = computed<Partial<RoleRecord> | null>(() => {
    const shipped = this.role().shipped;
    if (shipped) return shipped;
    const log = this.log();
    if (!log) return null;
    const back = log.items.findIndex((c) => c.action === 'role.reset');
    if (back < 0 && log.more) return null;
    const since = back < 0 ? log.items : log.items.slice(0, back);
    return since.filter((c) => c.action === 'role.update').at(-1)?.before ?? null;
  });
  protected readonly parts = computed(() => {
    const was = this.came(),
      now = this.role();
    if (!was) return null;
    const l = roleLines(
      { details: detailsOf(was as RoleRecord), tabs: was.grant ?? {} },
      { details: detailsOf(now), tabs: now.grant ?? {} },
      this.catalog(),
    );
    // A built-in role comes without offices and contacts of its own: whatever stands there was chosen here.
    const chosen = [now.offices ? 'Offices: chosen here' : '', now.contacts ? 'Emergency contacts: chosen here' : ''].filter(Boolean);
    return [
      { title: 'Added', lines: l.added },
      { title: 'Taken away', lines: l.removed },
      { title: 'Details', lines: [...l.details, ...chosen] },
    ].filter((p) => p.lines.length);
  });
  protected readonly keepText = computed(() => {
    const n = this.role().holders.length;
    return n === 1 ? 'The person who holds it keeps what they have now.' : `The ${people(n)} who hold it keep what they have now.`;
  });
}
