import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AccessService } from '../core/access';
import { ApiClient } from '../core/api-client';
import { PageData } from '../core/page-data';
import { Icon } from '../core/ui';
import { workDestination, type StaffWorkQueue } from '../pages/live/work-queue';

/** One line in the bell's panel: a record waiting for an action from the person signed in. */
export interface BellItem {
  key: string;
  kind: string;
  title: string;
  detail: string;
  since: string | null;
  commands: (string | number)[];
  query?: Record<string, string>;
}

const KIND: Record<string, { label: string; icon: string }> = {
  verification: { label: 'Verification', icon: 'shield' },
  duplicate: { label: 'Possible duplicate', icon: 'users' },
  dokyu: { label: 'Dokyu', icon: 'doc' },
  tulong: { label: 'Tulong', icon: 'heart' },
  incident: { label: 'Sakuna', icon: 'alert' },
  command_incident: { label: 'Sakuna', icon: 'alert' },
  problem_report: { label: 'Support', icon: 'help' },
  privacy_request: { label: 'Privacy request', icon: 'lock' },
};
export const kindOf = (k: string) => KIND[k] ?? { label: 'Work', icon: 'bell' };

export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} d ago` : new Date(iso).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', timeZone: 'Asia/Manila' });
}

const seenKey = (personId: string) => `milagros.bell.seen.${personId}`;
function readSeen(personId: string): Set<string> {
  try {
    const raw = localStorage.getItem(seenKey(personId));
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function writeSeen(personId: string, keys: string[]) {
  try {
    localStorage.setItem(seenKey(personId), JSON.stringify(keys));
  } catch {
    // The count then stays as it is; nothing else depends on it.
  }
}

/**
 * The top bar's bell (Kim, 25 Nov 2026): a panel under the bell with the records waiting for an action from me
 * (verification, possible duplicates, Dokyu, Tulong, Sakuna incident reports, support), newest first, and a red count
 * of the ones I have not seen yet, as in the app. Opening the panel marks them seen (in this browser).
 */
@Component({
  selector: 'app-notification-bell',
  imports: [Icon],
  host: { '(document:click)': 'outside($event)', '(document:keydown.escape)': 'close()' },
  template: `
    <button type="button" class="bell" (click)="toggle()" [attr.aria-expanded]="open()" aria-controls="bell-panel"
      [attr.aria-label]="fresh() ? fresh() + ' new notifications' : 'Notifications'" [title]="fresh() ? fresh() + ' new' : 'Notifications'">
      <app-icon name="bell" />@if (fresh()) { <span class="count">{{ fresh() > 99 ? '99+' : fresh() }}</span> }
    </button>
    @if (open()) {
      <section class="panel" id="bell-panel" aria-label="Notifications">
        <header><h2>Notifications</h2>@if (newAtOpen().size) { <span class="muted">{{ newAtOpen().size }} new</span> }</header>
        @if (error()) { <p class="note err" role="alert">{{ error() }}</p> }
        @if (items().length) {
          <ul>
            @for (n of items(); track n.key) {
              <li><button type="button" class="row" [class.new]="newAtOpen().has(n.key)" (click)="go(n)">
                <span class="ic"><app-icon [name]="kind(n.kind).icon" [size]="16" /></span>
                <span class="txt"><small>{{ kind(n.kind).label }}@if (n.since) { · {{ ago(n.since) }} }</small><b>{{ n.title }}</b>@if (n.detail) { <small>{{ n.detail }}</small> }</span>
                @if (newAtOpen().has(n.key)) { <i class="dot" aria-label="New"></i> }
              </button></li>
            }
          </ul>
        } @else if (!error()) { <p class="note muted">{{ loaded() ? 'Nothing is waiting for you.' : 'Loading…' }}</p> }
        <footer><button type="button" class="btn small" (click)="all()">Open my work queue</button></footer>
      </section>
    }
  `,
  styles: `
    :host { position: relative; display: block; }
    .bell { position: relative; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); color: var(--ink); display: flex; align-items: center; justify-content: center; cursor: pointer; }
    .count { position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px; padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--rose); color: var(--white); font-size: var(--fs-xs); font-weight: 700; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 2px var(--white); }
    .panel { position: absolute; top: calc(100% + 8px); right: 0; z-index: 40; width: 380px; max-width: calc(100vw - 32px); max-height: min(70vh, 560px); display: flex; flex-direction: column; background: var(--white); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow); overflow: hidden; }
    header { display: flex; justify-content: space-between; align-items: baseline; padding: var(--s-3) var(--s-4) var(--s-2); }
    h2 { margin: 0; font-size: var(--fs-md); }
    ul { list-style: none; margin: 0; padding: 0 var(--s-2); overflow-y: auto; }
    .row { width: 100%; display: flex; gap: var(--s-3); align-items: flex-start; text-align: left; padding: var(--s-2); border: 0; border-radius: var(--r-md); background: none; color: var(--ink); cursor: pointer; font: inherit; }
    .row:hover, .row:focus-visible { background: var(--brand-50); }
    .row.new { background: var(--brand-wash); }
    .ic { flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--brand-50); color: var(--brand); display: flex; align-items: center; justify-content: center; }
    .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .txt small { color: var(--muted); font-size: var(--fs-xs); }
    .txt b { font-weight: 600; }
    .dot { flex: none; width: 8px; height: 8px; margin-top: var(--s-2); border-radius: 50%; background: var(--rose); }
    .note { margin: 0; padding: var(--s-3) var(--s-4); }
    .err { color: var(--rose); }
    footer { padding: var(--s-2) var(--s-4) var(--s-3); border-top: 1px solid var(--line); display: flex; justify-content: flex-end; }
  `,
})
export class NotificationBell {
  private readonly access = inject(AccessService);
  private readonly api = inject(ApiClient);
  private readonly data = inject(PageData);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
  );

  protected readonly open = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');
  private readonly serverItems = signal<BellItem[]>([]);
  private readonly seen = signal<Set<string>>(new Set());
  protected readonly newAtOpen = signal<Set<string>>(new Set());
  private asked = 0;
  private gone = false;
  private readonly timer =
    this.access.mode === 'api' && typeof window !== 'undefined' ? setInterval(() => void this.load(true), 60_000) : null;

  protected readonly items = computed<BellItem[]>(() => {
    if (this.access.mode === 'api') return this.serverItems();
    return this.data
      .workQueue()
      .filter((w) => w.canAct)
      .map((w) => ({
        key: `${w.tab}:${w.id}`,
        kind: w.tab,
        title: w.what,
        detail: [w.id, w.barangay, w.status].filter(Boolean).join(' · '),
        since: null,
        commands: w.page,
        query: w.query,
      }));
  });
  /** Records I have not seen yet (never opened the panel in this browser: everything waiting is new). */
  protected readonly fresh = computed(() => {
    const seen = this.seen();
    return this.items().filter((n) => !seen.has(n.key)).length;
  });

  constructor() {
    effect(() => {
      const id = this.access.current().id;
      untracked(() => this.seen.set(readSeen(id)));
    });
    effect(() => {
      this.url();
      this.access.current();
      untracked(() => void this.load(false));
    });
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      if (this.timer) clearInterval(this.timer);
    });
  }

  private async load(force: boolean) {
    if (this.access.mode !== 'api' || !this.access.signedIn()) return;
    if (!force && Date.now() - this.asked < 15_000) return;
    this.asked = Date.now();
    try {
      const q = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: 50 } });
      if (this.gone) return;
      const items = q.items
        .map((w): BellItem | null => {
          const to = workDestination(w);
          if (!to) return null;
          return {
            key: `${w.kind}:${w.id}`,
            kind: w.kind,
            title: w.who ? `${w.title}: ${w.who}` : w.title,
            detail: [w.ref, w.barangay, w.status].filter(Boolean).join(' · '),
            since: w.since,
            commands: to.commands,
            query: to.query,
          };
        })
        .filter((x): x is BellItem => x !== null)
        .sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''));
      this.serverItems.set(items);
      this.error.set('');
    } catch {
      if (!this.gone && this.open()) this.error.set('The notifications could not be loaded. Try again in a moment.');
    } finally {
      if (!this.gone) this.loaded.set(true);
    }
  }

  private markSeen(items: BellItem[]) {
    const keys = items.map((n) => n.key);
    writeSeen(this.access.current().id, keys);
    this.seen.set(new Set(keys));
  }

  protected toggle() {
    if (this.open()) return this.close();
    const seen = this.seen();
    this.newAtOpen.set(
      new Set(
        this.items()
          .filter((n) => !seen.has(n.key))
          .map((n) => n.key),
      ),
    );
    this.open.set(true);
    this.markSeen(this.items());
    void this.load(true);
  }
  close() {
    this.open.set(false);
  }
  protected outside(e: Event) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close();
  }
  protected go(n: BellItem) {
    this.close();
    void this.router.navigate(n.commands, n.query ? { queryParams: n.query } : {});
  }
  protected all() {
    this.close();
    void this.router.navigate(['/dashboard/my-work-queue']);
  }
  protected kind = kindOf;
  protected ago = ago;
}
