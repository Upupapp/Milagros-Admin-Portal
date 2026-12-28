import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AccessService, can } from '../core/access';
import { pageRights } from '../core/page-actions';
import { Icon } from '../core/ui';
import { ApiError } from '../core/api-client';
import { RightHolders, WhoCanApi, staffArea } from '../core/who-can';
import { DialogKeys } from './dialog';

let nextId = 0;
/** The page's rights under the rows this person can open: the server names nobody to anyone else. */
const mine = (access: AccessService, tab: string, page: string) =>
  pageRights(tab, page).filter((r) => can(access.current(), tab, r.item, 'View'));

/** What can be done on a page and who may do it, from the server; in the words Access control uses. */
@Component({
  selector: 'app-who-does-list',
  template: `
    <div class="list" [class.short]="short()" [attr.aria-busy]="loading()">
      @if (loading()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (old()) {
        <p class="muted" role="status">The names show here after the next update of the server. Until then, ask the Super Admin.</p>
      } @else if (failed()) {
        <p class="muted" role="status">The names couldn’t be read just now. <button type="button" class="link" (click)="read()">Try again</button></p>
      } @else {
        @for (r of rows(); track r.key) {
          <div class="right">
            <b>{{ r.what }}</b>
            @if (r.people.length && short()) {
              <p>{{ r.people.join(', ') }}{{ r.more ? ' and ' + r.more + ' more' : '' }}</p>
            } @else if (r.people.length) {
              <ul>
                @for (p of r.people; track $index) {
                  <li>{{ p }}</li>
                }
                @if (r.more) {
                  <li>and {{ r.more }} more</li>
                }
              </ul>
            } @else {
              <p class="none">Nobody yet. The Super Admin can give this right, in Admin users.</p>
            }
          </div>
        }
        <p class="muted">Some steps need two people: whoever sent it can’t approve it too.</p>
      }
    </div>
  `,
  styles: `
    :host { display: contents; }
    .list { display: flex; flex-direction: column; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
    .right { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: var(--s-1) var(--s-4); padding: var(--s-2) 0; border-bottom: 1px solid var(--line); font-size: var(--fs-sm); }
    .right b { font-weight: 500; }
    ul { display: flex; flex-direction: column; gap: var(--s-0); margin: 0; padding: 0; list-style: none; }
    p { margin: 0; font-size: var(--fs-sm); }
    .list > p { padding-top: var(--s-3); }
    .none { color: var(--gold-800); }
    .link { padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; text-decoration: underline; cursor: pointer; }
    /* Beside other cards: as many columns as fit, the names in one line. The last line's rights share its whole width. */
    .short { flex-flow: row wrap; gap: 0 var(--s-4); overflow: visible; }
    .short .right { display: block; flex: 1 1 15rem; }
    .short .right p { color: var(--muted); }
    .short .right .none { color: var(--gold-800); }
    .short > p { flex: 1 1 100%; padding-top: var(--s-2); }
    @media (max-width: 600px) { .right { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class WhoDoesList {
  private readonly api = inject(WhoCanApi);
  readonly tab = input.required<string>();
  /** The page's slug. */
  readonly page = input.required<string>();
  /** Also who can open the page. */
  readonly opening = input(true);
  /** Only these rights, for a card about one part of the page; empty: all of the page's. */
  readonly only = input<readonly string[]>([]);
  /** In a card of the page itself: the names of a right in one line, the rights beside each other where there is room. */
  readonly short = input(false);
  private readonly access = inject(AccessService);
  private readonly rights = computed(() =>
    mine(this.access, this.tab(), this.page())
      .map((g) => ({
        ...g,
        actions: g.actions.filter((a) => (this.opening() || a.key !== 'View') && (!this.only().length || this.only().includes(a.key))),
      }))
      .filter((g) => g.actions.length),
  );
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  /** A server from before 28 Dec 2026 can't say it: trying again doesn't help. */
  protected readonly old = signal(false);
  private readonly holders = signal<{ item: string; by: RightHolders[] }[]>([]);
  private seq = 0;

  constructor() {
    effect(() => {
      this.rights();
      untracked(() => void this.read());
    });
  }
  async read() {
    const mine = ++this.seq;
    this.failed.set(false);
    this.old.set(false);
    this.loading.set(true);
    try {
      const read = await Promise.all(
        this.rights().map(async (g) => ({
          item: g.item,
          by: await this.api.rights(
            this.tab(),
            g.item,
            g.actions.map((a) => a.key),
          ),
        })),
      );
      if (mine === this.seq) this.holders.set(read);
    } catch (e) {
      if (mine === this.seq) (e instanceof ApiError && e.status === 404 ? this.old : this.failed).set(true);
    } finally {
      if (mine === this.seq) this.loading.set(false);
    }
  }
  protected readonly rows = computed(() =>
    this.rights().flatMap((g) => {
      const by = this.holders().find((h) => h.item === g.item)?.by ?? [];
      return g.actions.flatMap((a) => {
        const h = by.find((x) => x.action === a.key);
        return h ? [{ key: g.item + a.key, what: a.what || a.name, people: h.people.map(staffArea), more: h.total - h.people.length }] : [];
      });
    }),
  );
}

/**
 * "Who can do what here" (28 Dec 2026): the two people beside a page's title open a list of what can be done on this page and
 * who may do it. Testers and new staff looked for buttons that only somebody else has, and nothing said so.
 *
 * In the shared banner the button is the banner's own (`[button]="false"`) and this stands at the end of the page's head: the
 * banner cuts off what sticks out of it.
 */
@Component({
  selector: 'app-who-does',
  imports: [DialogKeys, Icon, WhoDoesList],
  template: `
    @if (button() && any()) {
      <button type="button" class="ask" (click)="show()" [attr.aria-label]="'Who can do what on ' + title()" title="Who can do what here"><app-icon name="users" [size]="20" /></button>
    }
    @if (open()) {
      <div class="over">
        <div class="scrim" (click)="open.set(false)"></div>
        <div class="box" role="dialog" aria-modal="true" appDialog (dismiss)="open.set(false)" [attr.aria-labelledby]="id">
          <h2 [id]="id">Who can do what here</h2>
          <app-who-does-list [tab]="tab()" [page]="page()" />
          <div class="end"><button type="button" class="btn primary" (click)="open.set(false)" data-dialog-start>Close</button></div>
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .ask { flex: none; display: inline-grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 0; border-radius: 50%; background: none; color: var(--brand-700); cursor: pointer; }
    .ask:hover { background: var(--brand-50); }
    .over { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); color: var(--ink); }
    .scrim { position: absolute; inset: 0; background: rgb(15 23 42 / 0.45); }
    .box { position: relative; display: flex; flex-direction: column; gap: var(--s-3); width: min(640px, 100%); max-height: 100%; padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); }
    h2 { flex: none; margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .end { flex: none; display: flex; justify-content: flex-end; }
  `,
})
export class WhoDoes {
  private readonly api = inject(WhoCanApi);
  private readonly access = inject(AccessService);
  protected readonly id = 'who-does-' + ++nextId;
  readonly tab = input.required<string>();
  /** The page's slug. */
  readonly page = input.required<string>();
  readonly title = input.required<string>();
  /** Its own button; without it, the page's own button calls `show()`. */
  readonly button = input(true);
  /** Whether there is something to name: a page that only shows has nobody to look for. */
  readonly any = computed(() => this.api.enabled && !!this.access.current().id && mine(this.access, this.tab(), this.page()).length > 0);
  readonly open = signal(false);
  show() {
    this.open.set(this.any());
  }
}
