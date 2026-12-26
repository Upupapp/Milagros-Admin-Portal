import { Component, computed, inject, input } from '@angular/core';
import { AccessService } from '../core/access';
import { barangayName } from '../core/barangays';
import { Icon } from '../core/ui';

/** What a page does with the barangay chosen at the top: `whole` ignores it, `applied` shows that barangay only. */
export type ScopeMode = 'whole' | 'applied';

/** The words for the top barangay filter on a page, or '' when the filter shows every barangay the person has. */
export function scopeWords(filter: string, mode: ScopeMode, partial = '', limited = false): string {
  if (!filter || filter === 'ALL') return '';
  if (partial) return barangayName(filter) + ': ' + partial;
  return mode === 'applied'
    ? barangayName(filter) + ' only'
    : (limited ? 'All your barangays' : 'Whole town') + ': this page doesn’t filter by barangay';
}

/**
 * Matrix G M11 (24 Dec 2026): a page never ignores the barangay chosen at the top without saying so. Put beside the
 * page's title (in its banner): with a barangay chosen it reads "Barangay Tawad only" where the page applies it, "Whole
 * town: this page doesn't filter by barangay" where it can't, or "Barangay Tawad: <partial>" where only part follows it.
 * Nothing shows while the filter is on every barangay.
 */
@Component({
  selector: 'app-scope-note',
  imports: [Icon],
  template: `@if (text()) {
    <span class="pill plain on-brand snote" role="note"><app-icon name="pin" [size]="14" />{{ text() }}</span>
  }`,
  styles: `
    :host { display: contents; }
    .snote { display: inline-flex; align-items: center; gap: var(--s-1); }
  `,
})
export class ScopeNote {
  readonly mode = input<ScopeMode>('whole');
  /** What follows the barangay when only part of the page does ("requests only; stock is the whole town"). */
  readonly partial = input('');
  private readonly access = inject(AccessService);
  // A page's test may stand in a person without the filter: that reads as every barangay.
  protected readonly text = computed(() =>
    scopeWords(this.access.scopeFilter?.() ?? 'ALL', this.mode(), this.partial(), Array.isArray(this.access.current?.()?.scope)),
  );
}
