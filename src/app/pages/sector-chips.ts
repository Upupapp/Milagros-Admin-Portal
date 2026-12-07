import { Component, computed, input } from '@angular/core';
import { sectorChips } from '../core/sectors';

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
