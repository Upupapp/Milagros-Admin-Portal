import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { ContentApi, type ContentItem } from '../../core/content-api';
import { dateTime } from '../../core/dates';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { DialogKeys } from '../dialog';
import { LGU_SOURCE } from './balita-data';
import { postTime } from './balita-phone';
import { ContentThumb } from './content-thumb';
import { PostComments } from './post-comments';
import { PostMediaView, type PostAttachment } from './post-media';

const SORTS = ['Newest', 'Most comments', 'Most likes', 'Most shares'] as const;
const PAGE = 24;
const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

interface Tile {
  x: ContentItem;
  id: string;
  title: string;
  body: string;
  kind: string;
  source: string;
  at: string;
  media: PostAttachment[];
  photo: string | null;
  likes: number;
  comments: number;
  shares: number;
}

/**
 * Balita › All comments (`/balita/balita-posts/comments`), by post (Kim, 26 Dec 2026): a grid of the posts with how many
 * likes, comments and shares each has. A post opens in a box laid out like Facebook, with its comments under it
 * (`?post=<id>`, so the box can be linked to and Back closes it). Posts in the app are listed, and archived ones that
 * have comments. The comment count is the one residents see: visible comments and the LGU's replies.
 */
@Component({
  selector: 'app-balita-comments',
  imports: [BackLink, RouterLink, Icon, ContentThumb, DialogKeys, PostComments, PostMediaView],
  template: `
    <a class="back" appBackLink="/balita/balita-posts" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Balita posts') }}</a>
    <section class="card wrapc" aria-labelledby="ac-h">
      <div class="head">
        <h1 id="ac-h">All comments</h1>
        <label class="srch"><app-icon name="search" [size]="16" /><span class="sr-only">Search posts</span><input type="search" placeholder="Search posts" [value]="q()" (input)="find($any($event.target).value)" /></label>
        <label><span class="sr-only">Sort posts</span><select [value]="sort()" (change)="sort.set($any($event.target).value)">@for (s of sorts; track s) { <option [value]="s" [selected]="s === sort()">{{ s }}</option> }</select></label>
      </div>
      @switch (state()) {
        @case ('loading') { <p class="muted" role="status">Loading posts…</p> }
        @case ('denied') { <p class="say">Comments are not in your access.</p> }
        @case ('error') { <p class="note bad" role="alert">Could not load the posts. {{ error() }}</p><button type="button" class="btn small" (click)="load()">Try again</button> }
        @default {
          @if (!rows().length) { <p class="say">{{ q().trim() ? 'No posts match this search.' : 'No posts yet.' }}</p> }
          @else {
            <ul class="grid">
              @for (t of rows().slice(0, limit()); track t.id) {
                <li>
                  <button type="button" class="tile" (click)="open(t.id)">
                    <span class="pic">
                      @if (t.photo) { <app-content-thumb [fileId]="t.photo" ratio="4 / 3" /> }
                      @else { <span class="words" aria-hidden="true">{{ t.body || t.title }}</span> }
                    </span>
                    <span class="tt">{{ t.title }}</span>
                    <span class="muted sub">{{ t.kind }} · {{ ago(t.at) }}@if (t.x.status === 'Archived') { · Archived }</span>
                    <span class="nums">
                      <span><app-icon name="heart" [size]="15" />{{ t.likes }}<span class="sr-only"> {{ t.likes === 1 ? 'like' : 'likes' }}</span></span>
                      <span><app-icon name="chat" [size]="15" />{{ t.comments }}<span class="sr-only"> {{ t.comments === 1 ? 'comment' : 'comments' }}</span></span>
                      <span><app-icon name="share" [size]="15" />{{ t.shares }}<span class="sr-only"> {{ t.shares === 1 ? 'share' : 'shares' }}</span></span>
                    </span>
                  </button>
                </li>
              }
            </ul>
            @if (rows().length > limit()) { <button type="button" class="btn small more" (click)="limit.set(limit() + page)">Show more</button> }
          }
        }
      }
    </section>
    @if (opened(); as t) {
      <div class="veil" (mousedown)="$event.target === $event.currentTarget && close()">
        <div class="fbox" role="dialog" aria-modal="true" aria-labelledby="fb-h" appDialog (dismiss)="close()">
          <header><h2 id="fb-h">{{ t.source }}'s post</h2><button type="button" class="x" aria-label="Close" (click)="close()"><app-icon name="x" [size]="18" /></button></header>
          <div class="fbody">
            <div class="by"><span class="av" aria-hidden="true">M</span><span class="byt"><b>{{ t.source }}</b><span class="muted" [attr.title]="at(t.at)">{{ ago(t.at) }} · {{ t.kind }}@if (t.x.status === 'Archived') { · Archived }</span></span>
              <a class="btn small" [routerLink]="['/balita/balita-posts', t.id]">Open post</a></div>
            <h3>{{ t.title }}</h3>
            @if (t.body) { <p class="ptext">{{ t.body }}</p> }
            <app-post-media [media]="t.media" />
            <p class="fcount"><span><app-icon name="heart" [size]="15" />{{ t.likes }} {{ t.likes === 1 ? 'like' : 'likes' }}</span><span class="r">{{ t.comments }} {{ t.comments === 1 ? 'comment' : 'comments' }}</span><span>{{ t.shares }} {{ t.shares === 1 ? 'share' : 'shares' }}</span></p>
            <app-post-comments [postId]="t.id" [canModerate]="canPublish()" [canComment]="t.x.status === 'Published' && t.x['allow_comments'] !== false" [source]="t.source" (counted)="count(t.id, $event)" />
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .back { display: inline-flex; align-items: center; gap: var(--s-1); align-self: flex-start; color: var(--brand-700); font-size: var(--fs-sm); min-height: var(--ctl-sm); }
    .wrapc { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4) calc(var(--s-4) + var(--s-0)); }
    .head { display: flex; flex-wrap: wrap; gap: var(--s-2); align-items: center; } h1 { flex: 1; font-size: var(--fs-2xl); font-weight: 600; white-space: nowrap; }
    .srch { display: flex; align-items: center; gap: var(--s-2); flex: 0 1 16rem; min-width: 0; min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--muted); } .srch input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: var(--fs-sm); color: var(--ink); } .srch input:focus { outline: none; } .srch:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .head select { cursor: pointer; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(210px, 100%), 1fr)); gap: var(--s-3); }
    .grid li { display: flex; min-width: 0; }
    .tile { display: flex; flex-direction: column; gap: var(--s-1); width: 100%; min-width: 0; padding: 0 0 var(--s-3); overflow: hidden; text-align: left; font: inherit; color: var(--ink); background: var(--white); border: 1px solid var(--line); border-radius: var(--r-md); cursor: pointer; }
    .tile:hover { border-color: var(--brand); } .tile > :not(.pic) { padding: 0 var(--s-3); }
    .pic { display: block; margin-bottom: var(--s-1); } .pic app-content-thumb { border: 0; border-radius: 0; }
    .words { display: flex; align-items: center; aspect-ratio: 4 / 3; padding: var(--s-3); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); overflow: hidden; }
    .tt { font-weight: 600; font-size: var(--fs-sm); line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
    /* Ella (27 Dec 2026): with only a few posts each one is a wide row, its picture at the left, so the card has no blank side. */
    .grid:not(:has(> li:nth-child(4))) { grid-template-columns: repeat(auto-fit, minmax(min(24rem, 100%), 1fr)); }
    .grid:not(:has(> li:nth-child(4))) .tile { display: grid; grid-template-columns: minmax(8rem, 13rem) minmax(0, 1fr); align-content: center; padding: 0; } .grid:not(:has(> li:nth-child(4))) .pic { grid-row: 1 / span 4; margin: 0; } .grid:not(:has(> li:nth-child(4))) .tt { align-self: end; } .grid:not(:has(> li:nth-child(4))) .nums { margin-top: 0; }
    .sub { font-size: var(--fs-xs); }
    .nums { display: flex; gap: var(--s-4); margin-top: auto; padding-top: var(--s-1) !important; font-size: var(--fs-sm); color: var(--slate); } .nums > span { display: inline-flex; align-items: center; gap: var(--s-1); }
    .more { align-self: center; } .say { font-size: var(--fs-sm); color: var(--text); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .wrapc > .btn.small:not(.more) { align-self: flex-start; }
    .veil { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); background: rgb(15 23 42 / 0.45); }
    .fbox { display: flex; flex-direction: column; width: min(680px, 100%); max-height: 100%; border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); overflow: hidden; } .fbox:focus { outline: none; }
    header { flex: none; display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3) var(--s-2) var(--s-4); border-bottom: 1px solid var(--line); } h2 { flex: 1; min-width: 0; font-size: var(--fs-lg); font-weight: 600; }
    .x { flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); padding: 0; border: 0; border-radius: 50%; background: var(--slate-50); color: var(--ink); cursor: pointer; }
    .fbody { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); overflow-y: auto; }
    .by { display: flex; align-items: center; gap: var(--s-2); } .byt { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: var(--fs-sm); } .byt .muted { font-size: var(--fs-xs); }
    .av { flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: var(--brand); color: var(--white); box-shadow: 0 0 0 2px var(--gold-300); font-weight: 600; }
    .fbody h3 { font-size: var(--fs-md); font-weight: 600; overflow-wrap: anywhere; } .ptext { margin: 0; white-space: pre-line; overflow-wrap: anywhere; color: var(--ink); }
    .fcount { display: flex; gap: var(--s-3); margin: 0; padding: var(--s-2) 0; border-block: 1px solid var(--line); font-size: var(--fs-sm); color: var(--slate); } .fcount span { display: inline-flex; align-items: center; gap: var(--s-1); } .fcount .r { margin-left: auto; }
  `,
})
export class BalitaComments {
  private readonly access = inject(AccessService);
  private readonly api = inject(ContentApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly sorts = SORTS;
  protected readonly page = PAGE;
  protected readonly at = dateTime;
  protected readonly ago = (v: string) => postTime(v);
  protected readonly q = signal('');
  protected readonly sort = signal<(typeof SORTS)[number]>('Newest');
  protected readonly limit = signal(PAGE);
  protected readonly tiles = signal<Tile[]>([]);
  protected readonly state = signal<'loading' | 'ok' | 'error' | 'denied'>('loading');
  protected readonly error = signal('');
  protected readonly canPublish = computed(() => can(this.access.current(), 'balita', 'Balita posts', 'Publish'));
  private readonly params = toSignal(this.route.queryParamMap);
  protected readonly opened = computed(() => {
    const id = this.params()?.get('post');
    return id ? (this.tiles().find((t) => t.id === id) ?? null) : null;
  });
  protected readonly rows = computed(() => {
    const words = this.q().trim().toLowerCase(),
      sort = this.sort();
    const by = (t: Tile) =>
      sort === 'Most comments' ? t.comments : sort === 'Most likes' ? t.likes : sort === 'Most shares' ? t.shares : 0;
    return this.tiles()
      .filter((t) => !words || (t.title + '\n' + t.body).toLowerCase().includes(words))
      .sort((a, b) => by(b) - by(a) || b.at.localeCompare(a.at));
  });
  private seq = 0;

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    const n = ++this.seq;
    this.state.set('loading');
    try {
      const r = await this.api.list('/staff/posts', { sort: 'created' });
      if (n !== this.seq) return;
      this.tiles.set(
        r.items
          .filter((p) => p.status === 'Published' || (p.status === 'Archived' && num(p['comment_count']) > 0))
          .map((x) => {
            const media = (Array.isArray(x['media']) ? x['media'] : []) as PostAttachment[];
            return {
              x,
              id: x.id,
              title: str(x['title']) || 'Untitled',
              body: str(x['body']),
              kind: str(x['kind']) || 'Balita',
              source: str(x['official']).trim() || LGU_SOURCE,
              at: str(x['published_at']) || str(x['created_at']) || str(x.updated_at),
              media,
              photo: media.find((m) => (m.type ?? 'image') === 'image')?.file_id ?? null,
              likes: num(x['like_count']),
              comments: num(x['comment_count']),
              shares: num(x['share_count']),
            };
          }),
      );
      this.state.set('ok');
    } catch (e) {
      if (n !== this.seq) return;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) this.state.set('denied');
      else {
        this.error.set(describeError(e));
        this.state.set('error');
      }
    }
  }
  protected find(v: string) {
    this.q.set(v);
    this.limit.set(PAGE);
  }
  protected open(id: string) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { post: id } });
  }
  protected close() {
    void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }
  /** The post's comments were read or changed in the box: its tile follows. */
  protected count(id: string, comments: number) {
    this.tiles.update((all) => all.map((t) => (t.id === id && t.comments !== comments ? { ...t, comments } : t)));
  }
}
