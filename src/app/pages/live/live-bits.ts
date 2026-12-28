import { Component, computed, inject, input, output } from '@angular/core';
import { Icon } from '../../core/ui';
import { barangayName } from '../../core/barangays';
import type { ApiClient } from '../../core/api-client';
import { canOpenSub, type Person } from '../../core/access';
import { Clock } from '../../core/clock';
import { type When, dateTime, dayTime, manilaDay, timeOfDay } from '../../core/dates';
import { WhoCanRound } from '../../core/who-can';
import { DialogKeys } from '../dialog';

/** Shared styles of the live (API mode) list pages: the same toolbar, search and filters as the sample pages. */
export const LIST_STYLES = `
  :host { display: flex; flex-direction: column; gap: var(--s-3); }
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .search { position: relative; display: flex; align-items: center; flex: 0 1 280px; color: var(--muted); } .search app-icon { position: absolute; left: 12px; }
  .search input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-2) 0 var(--s-7); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
  .notice { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); }
  .link { padding: 0; border: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); font-weight: 500; text-decoration: none; cursor: pointer; text-align: left; } .link:hover { color: var(--brand); }
  td { color: var(--slate); font-size: var(--fs-sm); }
`;

/** Loading, error (with Retry) and empty states of a live list. Renders nothing once rows are in. */
@Component({
  selector: 'app-list-state',
  imports: [Icon],
  template: `
    @if (error()) {
      <div class="state bad" role="alert"><span>{{ error() }}</span><button type="button" class="btn small" (click)="retry.emit()">Try again</button></div>
    } @else if (loading() && !count()) {
      <p class="state" role="status" aria-live="polite">Loading {{ what() }}…</p>
    } @else if (!count()) {
      <div class="state none" role="status">
        <span class="ic"><app-icon [name]="icon()" [size]="22" /></span>
        <p><b>{{ empty() }}</b>@if (hint()) {<span>{{ hint() }}</span>}</p>
      </div>
    }
  `,
  styles: `
    .state { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--slate); font-size: var(--fs-sm); }
    .state.bad { border-color: var(--rose-50); background: var(--rose-50); color: var(--rose); }
    /* Owner, 15 Dec 2026: an empty list is a white card with an icon, never a grey box on the grey page. */
    .none { flex-direction: column; justify-content: center; gap: var(--s-2); padding: var(--s-5) var(--s-3); text-align: center; }
    .none .ic { display: grid; place-items: center; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); }
    .none p { display: flex; flex-direction: column; gap: var(--s-0); }
    .none b { color: var(--ink); font-weight: 500; font-size: var(--fs-md); }
  `,
})
export class ListState {
  readonly loading = input(false);
  readonly error = input('');
  readonly count = input(0);
  readonly what = input('records');
  readonly empty = input('Nothing here.');
  /** The icon beside the empty line: inbox by default, a page passes its own (building for centers, search when filtered). */
  readonly icon = input('inbox');
  /** A second, smaller line under the empty one: where entries come from. */
  readonly hint = input('');
  readonly retry = output<void>();
}

/**
 * "As of 3:42 PM" with the round button that reads the page again (P3-7, 26 Dec 2026): the one look on every page whose
 * list or figures change while it stays open, at the end of a row that is already there. Give it the time of the last
 * good read, so a refresh that fails leaves the old time; what the page shows stays too, and its reason ends with
 * `shownFrom()` (core/dates.ts). Until something was read there is nothing to refresh, so nothing shows: the page's own
 * "Loading…" or "Try again" stands there. What is between the tags (an info button) stands between the time and the button.
 *
 * The words give way first (26 Dec 2026): in a row with little room they wrap to a second line that is out of sight, and
 * only the button stays, so nothing beside it moves to a line of its own. A screen reader still reads the time, and
 * pointing at the button says it.
 */
@Component({
  selector: 'app-as-of',
  imports: [Icon],
  host: { '[style.display]': "at() ? null : 'none'" },
  template: `@if (at()) { <span class="at" [title]="full()"><span class="of">As of </span>{{ clock() }}</span><span class="end"><ng-content /><button type="button" class="again" [attr.aria-label]="label()" [title]="label() + '. As of ' + clock()" [disabled]="busy()" (click)="again.emit(); round.next()"><app-icon name="rotate" [size]="16" /></button></span> }`,
  styles: `
    /* The host asks a row for the button's width only, and takes what is free up to its full words. The last line of its own
       (the button's) stands at the top; a line that doesn't fit is below it and cut off. */
    :host { display: inline-flex; flex: 999 0 var(--ctl-sm); flex-wrap: wrap-reverse; align-content: flex-end; align-items: center; justify-content: flex-end; gap: var(--s-2) var(--s-1); min-width: 0; max-width: max-content; height: var(--ctl-sm); overflow: clip; font-size: var(--fs-sm); font-weight: 400; color: var(--slate); }
    .at { white-space: nowrap; }
    .end { display: inline-flex; align-items: center; flex: none; gap: var(--s-1); }
    /* On a phone the time stands beside its button without the two words, so it doesn't need a line of its own. */
    @media (max-width: 500px) { .of { display: none; } }
    .again { display: inline-grid; place-items: center; flex: none; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--brand-700); cursor: pointer; }
    .again:hover { background: var(--brand-50); } .again:disabled { opacity: .5; cursor: default; }
    /* The ring stands inside the round button: what is outside the host is cut off. */
    .again:focus-visible { outline-offset: calc(-1 * var(--s-0)); }
  `,
})
export class AsOf {
  private readonly today = inject(Clock).today;
  protected readonly round = inject(WhoCanRound);
  /** When what is shown was last read; nothing while it never was. */
  readonly at = input<When>(null);
  /** The page is being read now: the button waits. */
  readonly busy = input(false);
  /** What the button says to a screen reader and when pointed at: "Refresh the reports". */
  readonly label = input('Refresh');
  readonly again = output<void>();
  protected readonly full = computed(() => dateTime(this.at()));
  /** The time alone while it is today's; a page left open since yesterday says the day too. */
  protected readonly clock = computed(() => (manilaDay(this.at()) === this.today() ? timeOfDay(this.at()) : dayTime(this.at())));
}

/** Previous and Next over the server's cursors, with the server's total. Hidden when everything fits on one page. */
@Component({
  selector: 'app-cursor-pager',
  imports: [Icon],
  host: { '[style.display]': "page() > 0 || hasNext() ? 'block' : 'none'", style: 'margin-left: auto' },
  template: `
    <nav class="pgr" [attr.aria-label]="label()">
      <span class="range">{{ range() }}</span>
      <button type="button" class="pg back" [disabled]="page() === 0 || busy()" (click)="prev.emit()" title="Previous page"><app-icon name="chevron" [size]="14" /><span class="sr-only">Previous</span></button>
      <button type="button" class="pg" [disabled]="!hasNext() || busy()" (click)="next.emit()" title="Next page"><app-icon name="chevron" [size]="14" /><span class="sr-only">Next</span></button>
    </nav>
  `,
})
export class CursorPager {
  readonly page = input(0);
  readonly hasNext = input(false);
  readonly total = input<number | null>(null);
  readonly size = input(20);
  readonly busy = input(false);
  readonly label = input('Pages of rows');
  readonly prev = output<void>();
  readonly next = output<void>();
  /** "21–40 of 45" when the server gives a total, else "Page 2". */
  protected range() {
    const total = this.total();
    if (total === null) return 'Page ' + (this.page() + 1);
    const start = this.page() * this.size() + 1;
    return `${Math.min(start, total)}–${Math.min(start + this.size() - 1, total)} of ${total}`;
  }
}

/**
 * A modal confirmation: a dimmed page, a titled box (role="alertdialog"), the first button focused, Escape cancels, Tab
 * stays inside and focus goes back to the button that opened it (`pages/dialog.ts`).
 * The content between the tags explains what will happen; the parent runs the change on `confirm`. While `busy` (the
 * change is being sent) it stays open: Escape, the dimmed page and Cancel do nothing, so it never closes on a request
 * that is still running.
 *
 * A box that is higher than the window (a role's preview on a phone, 26 Dec 2026) scrolls between its title and its
 * buttons, so both always stay in sight.
 */
@Component({
  selector: 'app-confirm-dialog',
  imports: [DialogKeys],
  // Focus starts on Cancel, so Enter does not confirm by accident.
  template: `
    <div class="scrim" (click)="close()"></div>
    <div class="box" role="alertdialog" aria-modal="true" appDialog (dismiss)="close()" [attr.aria-labelledby]="id + '-t'" [attr.aria-describedby]="id + '-d'" [attr.aria-busy]="busy()">
      <h2 [id]="id + '-t'">{{ title() }}</h2>
      <div class="what"><div [id]="id + '-d'" class="stack" style="gap: var(--s-2)"><ng-content /></div></div>
      <div class="wrap" style="gap: var(--s-2); justify-content: flex-end">
        <button type="button" class="btn" [class.primary]="!confirmLabel()" [disabled]="busy()" (click)="close()" data-dialog-start>{{ cancelLabel() }}</button>
        @if (confirmLabel()) { <button type="button" class="btn" [class.primary]="!danger()" [class.danger]="danger()" [class.solid]="danger()" [disabled]="busy() || disabled()" [attr.aria-describedby]="hintId() || null" (click)="confirm.emit()">{{ busy() ? 'Saving…' : confirmLabel() }}</button> }
      </div>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); }
    .scrim { position: absolute; inset: 0; background: rgb(15 23 42 / 0.45); }
    .box { position: relative; display: flex; flex-direction: column; gap: var(--s-3); width: min(480px, 100%); max-height: 100%; padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); font-size: var(--fs-md); }
    .box h2 { font-size: var(--fs-lg); font-weight: 600; }
    .box h2, .box > .wrap { flex: none; }
    /* Only this part scrolls. The room around it is for the ring of a field at its edge, which would be cut off. */
    .what { min-height: 0; margin: calc(-1 * var(--s-1)); padding: var(--s-1); overflow-y: auto; overscroll-behavior: contain; }
  `,
})
export class ConfirmDialog {
  private static n = 0;
  protected readonly id = 'confirm-' + ++ConfirmDialog.n;
  readonly title = input.required<string>();
  /** Empty when there is nothing to confirm: the box only tells, and Cancel (named by `cancelLabel`) is its one button. */
  readonly confirmLabel = input('Confirm');
  readonly cancelLabel = input('Cancel');
  readonly busy = input(false);
  /** Not ready yet (a reason still missing): the confirm button is off but keeps its label. */
  readonly disabled = input(false);
  /** The id of the line in the box that says what is still missing, read with the confirm button. */
  readonly hintId = input('');
  /** A destructive change (remove, delete): the confirm button takes the solid danger style. */
  readonly danger = input(false);
  readonly confirm = output<void>();
  readonly cancel = output<void>();
  /** Cancel, Escape or the dimmed page: closes, unless the change is being sent. */
  protected close() {
    if (!this.busy()) this.cancel.emit();
  }
}

/**
 * What a list says when the server answers 403 OUT_OF_SCOPE for the top bar's barangay (payments; pickup from
 * v1.1.4): a plain no-access line instead of an error with "Try again".
 */
type StaffPage = { items: { person_id: string; name: string }[]; next_cursor?: string | null };
/**
 * Every staff member's name by person id, for the audit log's names and Who filter. Reads `GET /staff/users` in its
 * largest pages (500, Milagros-Backend access/admin-routes.ts UsersQuery) and follows the cursor, a few pages at most.
 * `complete` is true only when the whole list was read. Null when it cannot be read.
 */
export async function readStaffNames(
  api: ApiClient,
  signal?: AbortSignal,
): Promise<{ people: Map<string, string>; complete: boolean } | null> {
  const people = new Map<string, string>();
  let cursor: string | null = null;
  try {
    for (let i = 0; i < 5; i++) {
      const r: StaffPage = await api.get<StaffPage>('/staff/users', { query: { limit: 500, cursor: cursor ?? undefined }, signal });
      for (const p of r.items) people.set(p.person_id, p.name);
      cursor = r.next_cursor ?? null;
      if (!cursor) return { people, complete: true };
    }
    return { people, complete: false };
  } catch {
    return people.size ? { people, complete: false } : null;
  }
}

/**
 * The key of every role there is now (`GET /staff/roles`, all of them in one read, deleted ones left out), so the audit
 * log links only roles that still have a page. Read only by someone who may open Roles (the server's guard); undefined
 * otherwise or when it cannot be read, and then nothing is assumed deleted.
 */
export async function readRoleKeys(api: ApiClient, me: Person, signal?: AbortSignal): Promise<ReadonlySet<string> | undefined> {
  if (!canOpenSub(me, 'access', 'roles')) return undefined;
  try {
    const r = await api.get<{ items: { key: string }[] }>('/staff/roles', { signal });
    return new Set(r.items.map((x) => x.key));
  } catch {
    return undefined;
  }
}

export function noAccessText(barangay: string, what: string): string {
  return `You don't have access to ${barangay ? barangayName(barangay) : 'that barangay'}, so there are no ${what} to show. Choose one of your barangays in the top bar.`;
}

/** Labelled inputs on the A5 pages (the same look as the content board editor). */
export const FIELD_STYLES = `
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field.check { flex-direction: row; align-items: center; gap: var(--s-2); color: var(--ink); }
    .field.check input[type=radio], .field.check input[type=checkbox] { flex-shrink: 0; margin: 0; accent-color: var(--brand); }
    .field input:not([type=checkbox]):not([type=radio]), .field select, .field textarea { width: 100%; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; }
    .field textarea { resize: vertical; }
    .field.full { width: 100%; }
`;
