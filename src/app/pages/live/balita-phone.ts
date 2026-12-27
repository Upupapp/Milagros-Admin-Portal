import { Component, ElementRef, afterRenderEffect, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icon } from '../../core/ui';
import { GridItem, MediaGrid } from './media-grid';
import { sourceLine } from './balita-data';
import { dateLong, dateShort, instant, manilaDay, weekday } from '../../core/dates';

export interface PreviewFile {
  name: string;
  type: 'video' | 'document';
}
/** What the phone preview shows: the post as it is being written (BALITA-SPEC §5). */
export interface PreviewPost {
  kind: string;
  title: string;
  body: string;
  official: string;
  author: string;
  barangay: string;
  category: string;
  photo: string | null;
  comments: boolean;
  when: string;
  /** Every photo, in order (file ids); the app shows them with the videos as one grid. */
  gallery?: string[];
  /** Its videos, shown after the photos, and its documents, listed under them. */
  files?: PreviewFile[];
}
export interface EarlierPost {
  id: string;
  kind: string;
  category: string;
  title: string;
  body: string;
  photo: string | null;
  /** The post's time as the app's feed words it ("3 h ago", "Yesterday", "24 Nov"): see postTime. */
  date: string;
  /** The barangay of a Barangay post, for the app's "Barangay · Tawad" eyebrow. */
  barangay?: string | null;
  /** Who posted it, as the app names it. */
  official?: string;
  likes?: number | null;
  comments?: number | null;
  /** FE-41: every photo of that post, in order; with more than one the app's feed shows the grid. */
  gallery?: string[];
  files?: PreviewFile[];
}
export type PreviewMode = 'feed' | 'opened' | 'notification';

/** The words the preview copies from the app (Milagros-Mobile 7d3d868); the tests hold them. */
export const BALITA_APP_WORDS = {
  chips: ['All', 'Advisories', 'My barangay', 'More'],
  saved: 'Saved posts',
  commentsOff: 'Comments are turned off for this post.',
  viewComments: 'View comments',
  seeMore: 'See more',
} as const;

/**
 * A post's time as the app words it (Milagros-Mobile utils/date_text.dart relativeTime): "just now", "5 min ago",
 * "3 h ago" for the last 24 hours, "Yesterday" for the Manila day before, then "24 Nov" (or "24 Nov 2025" in another
 * year).
 */
export function postTime(v: string | null | undefined, now: number = Date.now()): string {
  const t = instant(v ?? '');
  if (t === null) return v ?? '';
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  if (min < 24 * 60) return Math.floor(min / 60) + ' h ago';
  if (manilaDay(t) === manilaDay(now - 86_400_000)) return 'Yesterday';
  return dateShort(t, now);
}

/**
 * The phone preview (BL-21, Q-71): a copy of the Milagros app's Balita feed, opened post and system notification
 * (Milagros-Mobile balita_screen.dart, post_card.dart, balita_post_detail_screen.dart at 7d3d868). The feed keeps the
 * app's bottom bar; the opened post has the app's detail bar (back, "Balita", Share) and no bottom bar, as in the app.
 * It is decorative for assistive technology (`aria-hidden`); the page carries a text summary beside it.
 */
@Component({
  selector: 'app-balita-phone',
  imports: [Icon, MediaGrid, NgTemplateOutlet],
  template: `
    <ng-template #files let-g>
      @for (d of g; track $index) { <span class="pfile"><app-icon name="file" [size]="13" /><span>{{ d.name || 'Document' }}</span></span> }
    </ng-template>
    <!-- The feed card (post_card.dart): the seal with who posted it and "Kind · time", title, the first four lines of the
         text and "See more" on a longer one (as _CardBody there), its photos and videos in one grid, its documents, then
         like, comment, share, save. -->
    <ng-template #card let-c>
      <span class="by"><img class="seal" src="img/seal.png" alt="" /><span class="byt"><b>{{ c.by }}</b><span class="eye"><b>{{ c.kind }}</b> · {{ c.time }}</span></span></span>
      <b class="tt">{{ c.title }}</b>
      @if (c.body) { <span class="tx four" [attr.data-card]="c.id">{{ c.body }}</span>@if (long().has(c.id)) { <span class="smore">{{ words.seeMore }}</span> } }
      @if (c.visuals.length) { <app-media-grid class="pics" [items]="c.visuals" /> }
      <ng-container *ngTemplateOutlet="files; context: { $implicit: c.files }" />
      <span class="soc">
        <span><svg viewBox="0 0 24 24"><path [attr.d]="heart" /></svg><i class="n">{{ c.likes }}</i></span>
        <span><svg viewBox="0 0 24 24"><path [attr.d]="bubble" /></svg>{{ c.comments }}</span>
        <span><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.6" /><circle cx="6" cy="12" r="2.6" /><circle cx="18" cy="19" r="2.6" /><path d="M8.3 10.8l7.4-4.4M8.3 13.2l7.4 4.4" /></svg>Share</span>
        <span class="bm"><svg viewBox="0 0 24 24"><path [attr.d]="bookmark" /></svg></span>
      </span>
    </ng-template>
    <div class="stage" aria-hidden="true">
      <div class="phone"><div class="screen" [class.lock]="mode() === 'notification'">
        <span class="island"></span>
        @switch (mode()) {
          @case ('feed') {
            <div class="app">
              <!-- The app's Balita bar: the menu button, "Balita  Municipal news", the request chat and the alerts bell. -->
              <header class="ah"><span class="circ"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg></span><span class="ht"><b>Balita</b><small>Municipal news</small></span><span class="circ"><app-icon name="chat" [size]="14" /></span><span class="circ"><app-icon name="bell" [size]="14" /></span></header>
              <span class="adv"><app-icon name="megaphone" [size]="14" />Community advisories</span>
              <!-- All, Advisories and My barangay stay chips; the other filters sit under More, all on one line (Kim, 26 Dec 2026). -->
              <div class="chips"><span class="on">{{ words.chips[0] }}</span><span>{{ words.chips[1] }}</span><span class="pin"><app-icon name="pin" [size]="12" />{{ words.chips[2] }}<app-icon name="down" [size]="12" /></span><span class="pin">{{ words.chips[3] }}<app-icon name="down" [size]="12" /></span></div>
              <span class="saved"><svg viewBox="0 0 24 24"><path [attr.d]="bookmark" /></svg><b>{{ words.saved }}</b><small>0</small><app-icon name="chevron" [size]="12" /></span>
              <span class="mark">Your post · preview</span>
              <article class="card mine"><ng-container *ngTemplateOutlet="card; context: { $implicit: mine() }" /></article>
              @for (e of olderCards(); track e.id) {
                <article class="card"><ng-container *ngTemplateOutlet="card; context: { $implicit: e }" /></article>
              }
            </div>
          }
          @case ('opened') {
            <div class="app opened">
              <!-- DetailScaffold: back, "Balita" in the centre, Share. No bottom bar on this screen. -->
              <div class="dbar"><span class="circ"><app-icon name="back" [size]="14" /></span><b>Balita</b><span class="circ"><svg viewBox="0 0 24 24"><path [attr.d]="iosShare" /></svg></span></div>
              <span class="krow"><span class="kchip">{{ p().kind }}</span><span class="time">{{ when() }}</span></span>
              <b class="h">{{ p().title || 'Your title' }}</b>
              @for (para of paras(); track $index) { <span class="tx">{{ para }}</span> }
              @if (mine().visuals.length) { <app-media-grid class="pics" [items]="mine().visuals" /> }
              <ng-container *ngTemplateOutlet="files; context: { $implicit: mine().files }" />
              <span class="panel src"><span><small>Source</small><b>{{ source() }}</b></span><span><small>Barangay</small><b>{{ p().barangay || 'Town-wide' }}</b></span></span>
              <span class="panel acts"><span><svg viewBox="0 0 24 24"><path [attr.d]="heart" /></svg>0</span><span><svg viewBox="0 0 24 24"><path [attr.d]="bubble" /></svg>0</span><span><svg viewBox="0 0 24 24"><path [attr.d]="iosShare" /></svg>Share</span></span>
              <span class="panel cm"><span class="cmh"><b>Comments · 0</b><span class="vc">{{ words.viewComments }}</span></span>@if (!p().comments) { <span class="off">{{ words.commentsOff }}</span> }</span>
            </div>
          }
          @case ('notification') {
            <div class="lockscr">
              <span class="date">{{ lockDate() }}</span>
              <!-- The server's notice (BL-34): "{kind}: {title}" and the first 90 letters of the text, no "…"; Android
                   shows a folded notification with each on one line. -->
              <div class="note">
                <span class="nh"><span class="m sm">M</span><b>Milagros</b><small>{{ p().when ? p().when : 'now' }}</small></span>
                <b class="nt">{{ p().kind }}: {{ p().title || 'Your title' }}</b>
                @if (p().body) { <span class="nb">{{ first90(p().body) }}</span> }
              </div>
              <span class="stack"></span>
              <svg class="hills" viewBox="0 0 300 120" preserveAspectRatio="none"><path d="M0 60 C 60 30, 120 80, 190 50 S 270 20, 300 40 L 300 120 L 0 120 Z" /></svg>
              <span class="hint">Tapping it opens the post in Balita</span>
            </div>
          }
        }
        @if (mode() === 'feed') {
          <nav class="bar"><span><app-icon name="home" [size]="16" />Home</span><span><svg viewBox="0 0 24 24"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" /></svg>Tulong</span><span class="disc"><i><app-icon name="megaphone" [size]="18" /></i><em>Balita</em></span><span><app-icon name="calendar" [size]="16" />Events</span><span><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg>Menu</span></nav>
        }
      </div></div>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; }
    .stage { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; padding: var(--s-5) var(--s-3); border-radius: var(--r-lg); background: radial-gradient(60% 50% at 50% 30%, var(--brand-100) 0%, var(--brand-100-clear) 100%), linear-gradient(180deg, var(--brand-wash), var(--brand-50)); }
    /* min-height: 0 keeps the phone's proportions however long the post is; its page scrolls inside. */
    .phone { display: flex; flex-direction: column; width: min(100%, var(--phone-w)); min-height: 0; aspect-ratio: var(--phone-ratio); padding: var(--s-2); border-radius: var(--r-phone); box-shadow: var(--shadow-card-on-brand); background: var(--ink); }
    .screen { position: relative; flex: 1 1 0; min-height: 0; border-radius: var(--r-phone-in); background: var(--paper); overflow: hidden; display: flex; flex-direction: column; font-size: var(--fs-xs); color: var(--text); }
    .island { position: absolute; top: var(--s-2); left: 50%; transform: translateX(-50%); width: 84px; height: var(--s-5); border-radius: var(--r-pill); background: var(--ink); z-index: 2; }
    svg { width: 14px; height: 14px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .app { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; display: flex; flex-direction: column; gap: var(--s-2); padding: calc(var(--s-7) + var(--s-3)) var(--s-3) var(--s-2); }
    .app > * { flex-shrink: 0; }
    .ah { display: flex; align-items: center; gap: var(--s-2); color: var(--muted); } .ah .ht { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: var(--s-1); white-space: nowrap; overflow: hidden; } .ah b { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); } .ah small { font-size: var(--fs-2xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
    .circ { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; display: grid; place-items: center; background: var(--white); color: var(--ink); box-shadow: var(--shadow-sm); }
    .adv { display: inline-flex; align-items: center; gap: var(--s-1); color: var(--muted); font-weight: 500; }
    .chips { display: flex; gap: var(--s-1); }
    .chips span { flex: none; padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--white); border: 1px solid var(--line); color: var(--ink); white-space: nowrap; } .chips .on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 600; }
    .chips .pin { display: inline-flex; align-items: center; gap: var(--s-1); }
    .saved { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--white); color: var(--brand); } .saved b { flex: 1; min-width: 0; color: var(--ink); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .saved small { color: var(--muted); font-size: var(--fs-xs); } .saved app-icon { color: var(--muted); }
    .m { flex: none; width: 30px; height: 30px; border-radius: 50%; background: var(--brand); color: var(--white); box-shadow: 0 0 0 2px var(--gold-300); display: inline-flex; align-items: center; justify-content: center; font-weight: 600; } .m.sm { width: 18px; height: 18px; font-size: var(--fs-3xs); }
    .mark { align-self: flex-start; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-3xs); font-weight: 600; }
    .card { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3) var(--s-3) var(--s-1); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); }
    .card.mine { box-shadow: var(--shadow); outline: 2px solid var(--gold-300); outline-offset: 3px; }
    .pics { margin: var(--s-1) 0; }
    .seal { flex: none; width: 32px; height: 32px; border-radius: 50%; }
    .by { display: flex; align-items: center; gap: var(--s-2); margin-bottom: var(--s-1); } .byt { display: flex; flex-direction: column; min-width: 0; } .byt > b { color: var(--ink); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .eye { color: var(--muted); } .eye b { color: var(--brand); font-weight: 500; }
    .tt { font-size: var(--fs-md); font-weight: 600; color: var(--ink); line-height: 1.25; overflow-wrap: anywhere; }
    .tx { color: var(--text); line-height: 1.45; overflow-wrap: anywhere; white-space: pre-line; }
    .four { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; line-clamp: 4; overflow: hidden; }
    .pfile { display: flex; align-items: center; gap: var(--s-1); min-width: 0; margin: var(--s-1) 0; padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-xs); } .pfile span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .smore { color: var(--brand-700); font-weight: 500; }
    .soc { display: flex; align-items: center; gap: var(--s-4); color: var(--muted); padding: var(--s-1) 0; } .soc span { display: inline-flex; align-items: center; gap: var(--s-1); } .soc .n { font-style: normal; color: var(--ink); } .soc .bm { margin-left: auto; color: var(--ink); }
    .opened { padding-top: calc(var(--s-7) + var(--s-2)); padding-bottom: var(--s-4); gap: var(--s-2); }
    .dbar { display: flex; align-items: center; gap: var(--s-2); } .dbar b { flex: 1; min-width: 0; text-align: center; font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .krow { display: flex; align-items: center; gap: var(--s-2); } .kchip { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font-weight: 500; } .time { color: var(--muted); font-size: var(--fs-2xs); }
    .h { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); line-height: 1.25; overflow-wrap: anywhere; }
    .panel { display: flex; padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); }
    .src { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-2); } .src span { display: flex; flex-direction: column; min-width: 0; } .src small { font-size: var(--fs-3xs); color: var(--muted); } .src b { color: var(--ink); font-weight: 500; overflow-wrap: anywhere; }
    .acts { padding: var(--s-1) var(--s-2); } .acts span { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: var(--s-1); min-height: var(--ctl-sm); color: var(--ink); font-weight: 500; }
    .cm { flex-direction: column; gap: var(--s-1); } .cmh { display: flex; align-items: center; gap: var(--s-2); } .cmh b { flex: 1; min-width: 0; color: var(--ink); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vc { color: var(--brand-700); font-weight: 500; } .off { padding: var(--s-1) 0; color: var(--text); border-top: 1px solid var(--line); }
    .lock { background: linear-gradient(160deg, var(--brand-700) 0%, var(--brand) 60%, var(--brand-300) 100%); }
    .lockscr { position: relative; flex: 1; display: flex; flex-direction: column; align-items: stretch; gap: var(--s-4); padding: calc(var(--s-8) + var(--s-5)) var(--s-3) var(--s-4); } .lockscr > :not(.hills) { position: relative; z-index: 1; }
    .date { text-align: center; color: var(--white); font-size: var(--fs-lg); font-weight: 600; }
    .note { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); color: var(--text); }
    .nh { display: flex; align-items: center; gap: var(--s-2); } .nh b { color: var(--ink); font-size: var(--fs-2xs); } .nh small { margin-left: auto; color: var(--muted); font-size: var(--fs-3xs); }
    .nt, .nb { display: block; white-space: nowrap; overflow: hidden; } .nt { color: var(--ink); line-height: 1.3; }
    .stack { align-self: center; width: 88%; height: 10px; margin-top: calc(-1 * var(--s-4)); border-radius: 0 0 var(--r-md) var(--r-md); background: var(--white); opacity: .45; }
    .hills { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 34%; } .hills path { fill: var(--brand-300); stroke: none; opacity: .35; }
    .hint { margin-top: auto; text-align: center; color: var(--brand-100); font-size: var(--fs-2xs); }
    .bar { flex: none; display: flex; justify-content: space-around; align-items: flex-end; padding: var(--s-2) var(--s-1) var(--s-3); background: var(--white); border-top: 1px solid var(--line); color: var(--muted); font-size: var(--fs-3xs); }
    .bar span { display: flex; flex-direction: column; align-items: center; gap: var(--s-0); } .bar svg { width: 16px; height: 16px; }
    .bar .disc i { width: 40px; height: 40px; margin-top: calc(-1 * var(--s-6)); border-radius: 50%; background: var(--brand); color: var(--white); display: flex; align-items: center; justify-content: center; box-shadow: var(--shadow-brand); }
    .bar .disc em { font-style: normal; padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--brand); color: var(--white); font-weight: 600; }
  `,
})
export class BalitaPhone {
  protected readonly words = BALITA_APP_WORDS;
  protected readonly heart = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z';
  protected readonly bubble = 'M4 5h16v11H9l-5 4z';
  protected readonly bookmark = 'M6 3h12v18l-6-4-6 4z';
  protected readonly iosShare = 'M8 9H6v11h12V9h-2M16 6l-4-4-4 4M12 2v13';
  readonly mode = input<PreviewMode>('feed');
  readonly p = input.required<PreviewPost>();
  readonly earlier = input<EarlierPost[]>([]);
  /** The post's time: "just now" for a post not out yet, as the app words a post that has just come out. */
  protected readonly when = computed(() => this.p().when || 'just now');
  /** The app's eyebrow: "Barangay · Tawad" for a Barangay post with a barangay, otherwise the kind. */
  private kindLine(kind: string, barangay: string | null | undefined) {
    return kind === 'Barangay' && barangay ? 'Barangay · ' + barangay : kind;
  }
  /** Its photos, then its videos, in one grid; its documents under it (Kim, 27 Dec 2026). */
  private attached(x: { photo: string | null; gallery?: string[]; files?: PreviewFile[] }) {
    const files = x.files ?? [],
      photos = x.gallery?.length ? x.gallery : x.photo ? [x.photo] : [];
    return {
      visuals: [
        ...photos.map((id): GridItem => ({ id })),
        ...files.filter((f) => f.type === 'video').map((f, i): GridItem => ({ id: 'video-' + i, video: true, name: f.name })),
      ],
      files: files.filter((f) => f.type === 'document'),
    };
  }
  protected readonly mine = computed(() => {
    const p = this.p();
    return {
      id: 'mine',
      by: this.source(),
      ...this.attached(p),
      kind: this.kindLine(p.kind, p.barangay),
      time: this.when(),
      title: p.title || 'Your title',
      body: p.body,
      likes: 0,
      comments: 0,
    };
  });
  protected readonly olderCards = computed(() =>
    this.earlier().map((e) => ({
      id: e.id,
      by: e.official || this.source(),
      ...this.attached(e),
      kind: this.kindLine(e.kind, e.barangay),
      time: e.date,
      title: e.title,
      body: e.body.trim(),
      likes: e.likes ?? 0,
      comments: e.comments ?? 0,
    })),
  );
  /** The feed cards whose text is longer than the four lines shown. */
  protected readonly long = signal<ReadonlySet<string>>(new Set());
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  constructor() {
    afterRenderEffect({
      read: () => {
        this.mode();
        this.mine();
        this.olderCards();
        const cut = [...this.host.nativeElement.querySelectorAll<HTMLElement>('.four')].filter((t) => t.scrollHeight > t.clientHeight + 1);
        this.long.set(new Set(cut.map((t) => t.dataset['card']!)));
      },
    });
  }
  /** The opened post's "Source", worded as the app words it. */
  protected readonly source = computed(() => sourceLine(this.p().official, this.p().author));
  /** Every paragraph, split on blank lines as the app splits them (Announcement.paragraphs). */
  protected readonly paras = computed(() =>
    (this.p().body || '')
      .trim()
      .split(/\n\s*\n/)
      .map((x) => x.trim())
      .filter((x) => x),
  );
  /** Today's Manila date on the lock screen: "Wednesday, 11 November". */
  protected readonly lockDate = computed(() => {
    const d = Date.now();
    return weekday(d, true) + ', ' + dateLong(d).replace(/ \d{4}$/, '');
  });
  /** The notification's text: the first 90 letters with the spaces folded, as the server cuts it (no "…"). */
  protected first90(t: string) {
    return [...t.replace(/\s+/g, ' ').trim()].slice(0, 90).join('');
  }
}
