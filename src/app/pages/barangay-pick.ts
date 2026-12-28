import { Component, computed, inject } from '@angular/core';
import { AccessService, Person } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { Icon } from '../core/ui';

/** What a list says to somebody whose barangays nobody has set yet: "none in your barangays" sounds as if all was done. */
export const noBarangayYet = (p: Person) =>
  p.superAdmin || p.scope === 'lgu' || p.scope.length
    ? ''
    : 'No barangay is set for you yet, so this list is empty. Ask the Super Admin to give you your barangays.';

/**
 * A list's own Barangay filter (Kim, 20 Dec 2026). It is the same choice as the top bar's barangay selector
 * (`access.scopeFilter`): picking one here changes the top bar too, and the list reloads as it does for the top bar.
 * It offers only the person's own barangays; the server refuses any other.
 */
@Component({
  selector: 'app-barangay-pick',
  imports: [Icon],
  template: `
    <label class="bp" [class.on]="access.scopeFilter() !== 'ALL'">
      <span class="sr-only">Barangay</span>
      <app-icon class="pin" name="pin" [size]="14" />
      <select [value]="access.scopeFilter()" (change)="access.scopeFilter.set($any($event.target).value)">
        <option value="ALL">{{ allLabel() }}</option>
        @for (b of barangays(); track b) { <option [value]="b" [selected]="b === access.scopeFilter()">Brgy. {{ b }}</option> }
      </select>
      <app-icon class="chev" name="down" [size]="12" />
    </label>
  `,
  styles: `
    :host { display: inline-flex; }
    .bp { position: relative; flex: 1; display: inline-flex; align-items: center; min-width: 0; }
    .bp select { width: 100%; appearance: none; -webkit-appearance: none; min-height: var(--ctl-sm); padding: 0 var(--s-6) 0 var(--s-7); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--text); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
    .bp.on select { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); }
    .bp .pin { position: absolute; left: var(--s-3); pointer-events: none; display: inline-flex; color: var(--slate); }
    .bp.on .pin { color: var(--brand-700); }
    .bp .chev { position: absolute; right: var(--s-2); pointer-events: none; display: inline-flex; color: var(--slate); }
  `,
})
export class BarangayPick {
  protected readonly access = inject(AccessService);
  protected readonly barangays = computed(() => {
    const p = this.access.current();
    return p.scope === 'lgu' || p.superAdmin ? BARANGAYS.map((b) => b.name) : p.scope;
  });
  protected readonly allLabel = computed(() => {
    const n = this.barangays().length;
    if (!n) return 'No barangay set yet';
    if (n === BARANGAYS.length) return 'All barangays';
    return n === 1 ? 'My barangay' : 'All my ' + n + ' barangays';
  });
}
