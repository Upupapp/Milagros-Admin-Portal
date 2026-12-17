import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { describeRole, roleByKey } from '../core/roles';
import { displayList } from '../core/display-text';
import { Icon } from '../core/ui';
import { NotHere } from './not-here';
import { SampleNotice } from './sample-notice';

/** One role: where the position comes from, what it opens, who holds it, and giving it to a person. */
@Component({
  selector: 'app-role-page',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, SampleNotice],
  template: `
    <app-sample-notice detail="This role is from the portal's built-in list, not the server's. Giving it here does not change anyone's access on the server." />
    @if (role(); as r) {
      <section class="banner rise">
        <span class="chip"><app-icon name="shield" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ r.title }}</h1>
          <p>{{ r.office }} · {{ r.basis }} · {{ r.scope === 'lgu' ? 'whole LGU' : 'own barangay only' }}</p>
        </div>
        <span class="pill tone-blue">{{ r.level === 'Elected' ? 'Elected' : r.level === 'Head' ? 'Head of office' : 'Staff' }}</span>
        <a class="btn" routerLink="/access/roles">Back to roles</a>
      </section>

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-2)">
          <h2>What this role opens</h2>
          @for (l of lines(); track l.tab) { <div class="line"><span><b>{{ l.tab }}</b><small>{{ l.text }}</small></span></div> }
          @if (r.note) { <p class="note">{{ r.note }}</p> }
          @if (!r.listed) { <p class="note warn">This office is not on the list of offices the Municipality of Milagros publishes. The role is here because the law provides for the position.</p> }
          <p class="muted" style="line-height: 1.5">The position and its office come from the sources named above. What it opens in this portal is a starting point: adjust it for a person under Permissions.</p>
        </section>

        <section class="card stack" style="flex: 1 1 300px; gap: var(--s-2)" aria-labelledby="g-h" aria-live="polite">
          <h2 id="g-h">Give this role</h2>
          @if (!canApply()) {
            <p class="muted">Giving a role replaces a person's access, so it needs both Grant and Revoke under Permissions.</p>
          } @else {
            <label class="field">Person<span class="req-mark" aria-hidden="true">*</span>
              <select aria-required="true" (change)="person.set($any($event.target).value); sure.set(false)">
                <option value="">Choose a person</option>
                @for (p of people(); track p.id) { <option [value]="p.id" [selected]="p.id === person()">{{ p.name }} · {{ p.role }}</option> }
              </select>
            </label>
            @if (person()) { <span class="muted" style="line-height: 1.5">This replaces everything {{ chosen()?.name }} can open now.{{ r.scope === 'barangay' && chosen()?.scope === 'lgu' ? ' Then choose their barangay under Permissions: a barangay role starts with none.' : '' }}</span> }
            <button type="button" class="btn" [class.primary]="!sure()" [class.danger]="sure()" [disabled]="!person()" (click)="apply()">{{ sure() ? 'Click again to replace their access' : 'Give this role' }}</button>
            @if (done()) { <p class="did-note" role="status">{{ done() }} <a [routerLink]="['/access/permissions']" [queryParams]="{ person: doneId() }">Adjust their access</a></p> }
          }
          <h2 style="padding-top: var(--s-2)">People with this role</h2>
          @for (p of holders(); track p.id) {
            @if (canOpenPermissions()) { <a class="line" [routerLink]="['/access/permissions']" [queryParams]="{ person: p.id }"><span><b>{{ p.name }}</b><small>{{ p.scope === 'lgu' ? 'Whole LGU' : 'Brgy. ' + p.scope.join(', ') }}</small></span><span class="btn small">Open</span></a> }
            @else { <div class="line"><span><b>{{ p.name }}</b><small>{{ p.scope === 'lgu' ? 'Whole LGU' : 'Brgy. ' + p.scope.join(', ') }}</small></span></div> }
          }
          @if (!holders().length) { <p class="muted">Nobody yet.</p> }
        </section>
      </div>
    } @else {
      <app-not-here what="role" why="The link may be wrong." to="/access/roles" label="Back to roles" />
    }
  `,
})
export class RolePage {
  private readonly access = inject(AccessService);
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });
  protected readonly person = signal('');
  protected readonly sure = signal(false);
  protected readonly done = signal('');
  protected readonly doneId = signal('');

  protected readonly role = computed(() => roleByKey(this.key()) ?? null);
  protected readonly lines = computed(() =>
    this.role() ? describeRole(this.role()!).map((l) => ({ ...l, text: displayList(l.text) })) : [],
  );
  protected readonly holders = computed(() => this.access.all().filter((p) => p.roleKey === this.key()));
  /** Nobody gives a role to the Super Admin, or to themselves. */
  protected readonly people = computed(() => this.access.all().filter((p) => !p.superAdmin && p.id !== this.access.current().id));
  protected readonly chosen = computed(() => this.people().find((p) => p.id === this.person()));
  protected readonly canApply = computed(
    () => can(this.access.current(), 'access', 'Permissions', 'Grant') && can(this.access.current(), 'access', 'Permissions', 'Revoke'),
  );
  protected readonly canOpenPermissions = computed(() => canOpenSub(this.access.current(), 'access', 'permissions'));

  protected apply() {
    const r = this.role();
    const p = this.chosen();
    if (!r || !p || !this.canApply()) return;
    if (!this.sure()) return this.sure.set(true);
    this.access.applyRole(p.id, r);
    this.sure.set(false);
    this.done.set(p.name + ' is now ' + r.title + '.');
    this.doneId.set(p.id);
    this.person.set('');
  }
}
