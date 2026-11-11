import { Injectable, signal } from '@angular/core';

/**
 * The last step of the shell's breadcrumb for a page below a sub function, such as "Create post" or a post's title on
 * the Balita compose page (BALITA-SPEC §4). The page that sets it clears it when it closes; a page that closes after
 * the next one opened leaves the newer value alone.
 */
@Injectable({ providedIn: 'root' })
export class PageCrumb {
  private owner: object | null = null;
  readonly leaf = signal('');
  set(owner: object, text: string) {
    this.owner = owner;
    this.leaf.set(text);
  }
  clear(owner: object) {
    if (this.owner !== owner) return;
    this.owner = null;
    this.leaf.set('');
  }
}
