import { Component, inject, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { ReliefReferenceKind } from '../../core/relief-api';
import { ReliefTabs } from './relief-kit';
import { ReliefReferencesPanel, type ReferenceOpen } from './relief-references';

/**
 * All warehouses and All items (Ella's redesign, 21 Dec 2026): each list on a page of its own, reached from the head of
 * Inventory's table (master table, 22 Dec 2026), so a warehouse or item that holds no stock can still be changed.
 * Adding an item does not add stock: goods go in through Receive stock. Opened as New warehouse or New item
 * (`?new=1`), the form is open already and saving returns to the table, a new warehouse filtered to its own
 * "No stock yet" row; opened to edit one (`?edit=<id>`, from its page), saving returns to that page.
 */
@Component({
  selector: 'app-relief-catalogue-page',
  imports: [ReliefTabs, ReliefReferencesPanel],
  template: `
    <app-relief-tabs active="stock" [desc]="desc" />
    <app-relief-references [only]="kind" [open]="open" (changed)="saved($event)" />
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  `,
})
export class ReliefCataloguePage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly kind: 'warehouse' | 'item' = this.route.snapshot.data['kind'] === 'item' ? 'item' : 'warehouse';
  readonly desc = this.kind === 'warehouse' ? 'Where relief goods are kept.' : 'The kinds of goods you give out.';
  readonly open: ReferenceOpen | null = this.opened();
  private readonly panel = viewChild(ReliefReferencesPanel);
  /** The form is in the panel, which knows what was typed; the page's address asks it before it is left. */
  readonly typed = {
    dirty: () => this.panel()?.typed.dirty() ?? false,
    leave: () => this.panel()?.typed.leave() ?? true,
    keep: () => this.panel()?.typed.keep(),
  };
  private opened(): ReferenceOpen | null {
    const q = this.route.snapshot.queryParamMap,
      edit = q?.get('edit');
    if (edit) return { op: 'edit', id: edit };
    return q?.get('new') ? { op: 'new' } : null;
  }
  /** After a save the person goes back to where they started: the table for a new one, the record's page for an edit. */
  saved(e: { kind: ReliefReferenceKind; id: string; needsAssignment?: boolean }) {
    const o = this.open,
      base = '/sakuna/relief-and-logistics';
    // A warehouse the person cannot use yet (it waits for their relief access) keeps them here, where that is said.
    if (!o || e.kind !== this.kind || e.needsAssignment) return;
    const to =
      o.op === 'edit'
        ? this.router.createUrlTree([base, this.kind === 'warehouse' ? 'warehouses' : 'items', e.id])
        : this.router.createUrlTree([base, 'inventory'], { queryParams: this.kind === 'warehouse' ? { warehouse: e.id } : {} });
    void this.router.navigateByUrl(to).catch(() => undefined);
  }
}
