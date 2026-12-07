import { Component, computed, input, output } from '@angular/core';
import { sectorChips, sectorLabel } from '../core/sectors';
import { Icon } from '../core/ui';

/**
 * A resident's sectors as chips on the verification review (owner, 7 Dec 2026), so staff check them against the ID and
 * papers: "Solo parent", "Person with disability" …, in the overview dropdown's order, or "No sector recorded".
 */
@Component({
  selector: 'app-sector-chips',
  template: `
    @if (chips().length) {
      <span class="chips" role="list" aria-label="Sectors">@for (c of chips(); track c) { <span role="listitem" class="pill plain tone-brand-soft">{{ c }}</span> }</span>
    } @else {
      <span class="muted">No sector recorded</span>
    }
  `,
  styles: `
    :host { display: block; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--s-1); }
  `,
})
export class SectorChips {
  /** The sector keys (`core/sectors.ts`). */
  readonly sectors = input<readonly string[] | null | undefined>([]);
  protected readonly chips = computed(() => sectorChips(this.sectors()));
}

/**
 * The sector a list was opened with from the Residents overview ("Solo parents ×"), in its filter bar; pressing it shows
 * every sector again. The Verification queue and Households.
 */
@Component({
  selector: 'app-sector-clear',
  imports: [Icon],
  template: `<button type="button" class="pill plain tone-brand-soft" (click)="cleared.emit()" [attr.aria-label]="word() + ' only. Show every sector'">{{ word() }}<app-icon name="x" [size]="12" /></button>`,
  styles: `
    :host { display: inline-flex; }
    button { gap: var(--s-1); min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 1px solid var(--brand-200); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
  `,
})
export class SectorClear {
  /** The sector key. */
  readonly sector = input.required<string>();
  readonly cleared = output<void>();
  protected readonly word = computed(() => sectorLabel(this.sector()));
}
