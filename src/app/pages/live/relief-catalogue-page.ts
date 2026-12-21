import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ReliefTabs } from './relief-kit';
import { ReliefReferencesPanel } from './relief-references';

/**
 * Inventory › Warehouses and Inventory › Items (Ella's redesign, 21 Dec 2026): each list on a page of its own, no longer a
 * panel beside the stock table. Adding an item does not add stock: goods go in through Receive stock.
 */
@Component({
  selector: 'app-relief-catalogue-page',
  imports: [ReliefTabs, ReliefReferencesPanel],
  template: `
    <app-relief-tabs active="stock" [part]="kind === 'warehouse' ? 'warehouses' : 'items'" [desc]="desc" />
    <app-relief-references [only]="kind" />
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  `,
})
export class ReliefCataloguePage {
  readonly kind: 'warehouse' | 'item' = inject(ActivatedRoute).snapshot.data['kind'] === 'item' ? 'item' : 'warehouse';
  readonly desc =
    this.kind === 'warehouse'
      ? 'Where relief goods are kept. Add a warehouse before stock can go into it.'
      : 'The kinds of goods you give out. Adding an item adds no stock: record goods with Receive stock.';
}
