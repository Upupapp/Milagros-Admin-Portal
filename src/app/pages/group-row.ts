import { Component, OnDestroy, OnInit, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GroupBar } from '../core/group-bar';
import { MENU_LINK } from '../core/menu-link';
import { ChipRow } from '../core/ui';

/**
 * The open Sakuna or Residents group's row of tabs, for a page that draws its own header instead of the shared banner
 * (PageFrame). Put it right under that header (UI audit, Kim, 21 Dec 2026: "one place for tabs on every page"): it claims
 * the row as the banner does, so the shell no longer draws it above the header.
 */
@Component({
  selector: 'app-group-row',
  imports: [ChipRow, RouterLink],
  template: `
    @if (row(); as row) {
      <nav class="grouptabs segbar" appChipRow [attr.aria-label]="row.label + ' sections'">
        @for (t of row.tabs; track t.path) {
          <a [routerLink]="t.path" [info]="menuLink" [attr.aria-current]="t === row.current ? 'page' : null">{{ t.label }}</a>
        }
      </nav>
    }
  `,
  styles: `
    :host { display: block; }
    :host:empty { display: none; }
  `,
})
export class GroupRow implements OnInit, OnDestroy {
  private readonly bar = inject(GroupBar);
  protected readonly menuLink = MENU_LINK;
  protected readonly row = computed(() => (this.bar.owner() === this ? this.bar.row() : null));
  ngOnInit() {
    this.bar.claim(this);
  }
  ngOnDestroy() {
    this.bar.release(this);
  }
}
