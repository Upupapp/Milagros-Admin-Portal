import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, describeError } from '../../core/api-client';
import type { ContentItem } from '../../core/content-api';
import { menuSections } from '../../core/menu';
import { Icon } from '../../core/ui';
import { shortDate } from './balita-data';

interface PostList {
  items: ContentItem[];
  total?: number;
}
const FEW = 5;

/**
 * The Dashboard of someone with no figures and no queue (28 Dec 2026): a content editor saw one green strip and a closed
 * "All current totals" above a blank page. It shows what that role uses: drafts waiting, the latest posts and the pages
 * in their menu. Nothing is read that the Balita page doesn't already read for them.
 */
@Component({
  selector: 'app-dashboard-home',
  imports: [RouterLink, Icon],
  template: `
    @if (posts()) {
      <div class="pair">
        @for (b of boxes(); track b.key) {
          <section class="card box" [attr.aria-labelledby]="'home-' + b.key">
            <h2 [id]="'home-' + b.key">{{ b.title }}@if (b.total !== null) { <span class="n">{{ b.total }}</span> }</h2>
            @if (b.error) {
              <p class="note bad" role="alert">{{ b.error }}</p>
              <button type="button" class="btn small" (click)="load()">Try again</button>
            } @else if (b.rows === null) {
              <p class="muted" role="status">Loading…</p>
            } @else if (!b.rows.length) {
              <p class="muted">{{ b.empty }}</p>
            } @else {
              <ul>
                @for (p of b.rows; track p.id) {
                  <li><a [routerLink]="['/balita/balita-posts', p.id]">{{ p['title'] || 'Untitled' }}</a><span class="muted">{{ day(p[b.date]) }}</span></li>
                }
              </ul>
            }
            <a class="btn small go" [class.primary]="b.action.primary" [routerLink]="b.action.path" [queryParams]="b.action.query">{{ b.action.label }}</a>
          </section>
        }
      </div>
    }
    @if (pages().length) {
      <section class="card box" aria-labelledby="home-pages">
        <h2 id="home-pages">Your pages</h2>
        <ul class="tiles">
          @for (p of pages(); track p.path) {
            <li><a [routerLink]="p.path"><app-icon [name]="p.icon" [size]="20" /><span><b>{{ p.label }}</b><small>{{ p.section }}</small></span></a></li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: var(--s-3); }
    .box { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    h2 { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); margin: 0; font-size: var(--fs-md); font-weight: 600; }
    .n { padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-2xs); font-weight: 500; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; justify-content: space-between; align-items: baseline; gap: var(--s-2); padding: var(--s-2) 0; border-bottom: 1px solid var(--slate-50); font-size: var(--fs-sm); }
    li a { color: var(--ink); font-weight: 500; text-decoration: none; overflow-wrap: anywhere; } li a:hover { color: var(--brand-700); }
    li .muted { flex: none; }
    .go { align-self: flex-start; margin-top: auto; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--s-2); }
    .tiles li { padding: 0; border: 0; }
    .tiles a { display: flex; flex: 1; align-items: center; gap: var(--s-3); padding: var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--brand-700); }
    .tiles span { display: flex; flex-direction: column; } .tiles b { color: var(--ink); font-weight: 500; } .tiles small { color: var(--slate); }
  `,
})
export class DashboardHome {
  private readonly access = inject(AccessService);
  private readonly api = inject(ApiClient);
  protected readonly posts = computed(() => canOpenSub(this.access.current(), 'balita', 'balita-posts'));
  /** The side menu's own pages for this person, the Dashboard itself left out. */
  protected readonly pages = computed(() =>
    menuSections(this.access)
      .filter((s) => s.key !== 'dashboard')
      .flatMap((s) => s.links.map((l) => ({ path: l.path, label: l.label, section: s.label, icon: s.icon }))),
  );
  private readonly drafts = signal<PostList | null>(null);
  private readonly latest = signal<PostList | null>(null);
  private readonly draftsError = signal('');
  private readonly latestError = signal('');
  private reads = 0;

  protected readonly boxes = computed(() => {
    const write = can(this.access.current(), 'balita', 'Balita posts', 'Write');
    const box = (key: string, title: string, list: PostList | null, error: string) => ({
      key,
      title,
      error,
      rows: list ? list.items : null,
      total: typeof list?.total === 'number' ? list.total : null,
    });
    return [
      {
        ...box('drafts', 'Drafts waiting', this.drafts(), this.draftsError()),
        empty: 'No draft is waiting.',
        date: 'updated_at',
        action: write
          ? { label: 'Write a post', primary: true, path: '/balita/balita-posts/new', query: {} }
          : { label: 'See all drafts', primary: false, path: '/balita/balita-posts', query: { status: 'Draft' } },
      },
      {
        ...box('latest', 'Latest posts', this.latest(), this.latestError()),
        empty: 'Nothing is published yet.',
        date: 'published_at',
        action: { label: 'See all posts', primary: false, path: '/balita/balita-posts', query: {} },
      },
    ];
  });

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => {
        // Another person: nothing read for the one before stays on screen.
        this.drafts.set(null);
        this.latest.set(null);
        void this.load();
      });
    });
  }

  protected async load() {
    if (!this.posts()) return;
    const n = ++this.reads;
    const read = async (status: string, list: typeof this.drafts, error: typeof this.draftsError) => {
      error.set('');
      try {
        const r = await this.api.get<PostList>('/staff/posts', { query: { status, limit: FEW } });
        if (n === this.reads) list.set({ ...r, items: r.items.slice(0, FEW) });
      } catch (e) {
        if (n === this.reads) error.set(describeError(e));
      }
    };
    await Promise.all([read('Draft', this.drafts, this.draftsError), read('Published', this.latest, this.latestError)]);
  }

  protected day(v: unknown): string {
    return shortDate(typeof v === 'string' ? v : '');
  }
}
