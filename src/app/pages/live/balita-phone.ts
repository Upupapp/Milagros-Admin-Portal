import { Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icon } from '../../core/ui';
import { ContentThumb } from './content-thumb';
import { sourceLine } from './balita-data';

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
  /** Every photo, in order (file ids); with more than one the app shows them as a grid. */
  gallery?: string[];
}
export interface EarlierPost {
  id: string;
  kind: string;
  category: string;
  title: string;
  body: string;
  photo: string | null;
  date: string;
  likes?: number | null;
  comments?: number | null;
  /** FE-41: every photo of that post, in order; with more than one the app's feed shows the grid. */
  gallery?: string[];
}
export type PreviewMode = 'feed' | 'opened' | 'notification';

/**
 * The phone preview (BL-21, Q-71): a close copy of the Milagros app's Balita feed card, opened post and system
 * notification, inside the board's phone frame, with the app's bottom bar (Home, Tulong, Balita, Events, Menu).
 * It is decorative for assistive technology (`aria-hidden`); the page carries a text summary beside it.
 */
@Component({
  selector: 'app-balita-phone',
  imports: [Icon, ContentThumb, NgTemplateOutlet],
  template: `
    <ng-template #grid let-g>
      <!-- Several photos, as the app lays them out (like a Facebook post): two side by side, or one large photo with up
           to three on the right and "+N" on the last. FE-41: the "Earlier" posts use it too, as the app's feed does. -->
      <span class="pgrid" [class.two]="g.length === 2" [style.grid-template-rows]="'repeat(' + gridRows(g) + ', 1fr)'">
        @for (id of g.slice(0, 4); track id; let i = $index) {
          <span class="pt" [class.lead]="i === 0 && g.length > 2"><app-content-thumb [fileId]="id" ratio="auto" />@if (i === 3 && g.length > 4) { <span class="pmore">+{{ g.length - 4 }}</span> }</span>
        }
      </span>
    </ng-template>
    <div class="stage" aria-hidden="true">
      <div class="phone"><div class="screen" [class.lock]="mode() === 'notification'">
        <span class="island"></span>
        @switch (mode()) {
          @case ('feed') {
            <div class="app">
              <!-- FE-02: the app's Balita header (Milagros-Mobile balita/balita_screen.dart): the menu button, "Balita · Municipal
                   news", the alerts bell, the Community advisories link, then the chips with "My barangay" after Abiso. -->
              <header class="ah"><span class="circ"><app-icon name="layout" [size]="14" /></span><span class="ht"><b>Balita</b><small>·  Municipal news</small></span><span class="circ"><app-icon name="bell" [size]="14" /></span></header>
              <span class="adv"><app-icon name="megaphone" [size]="14" />Community advisories</span>
              <div class="chips"><span class="on">Lahat</span><span>Abiso</span><span class="pin"><app-icon name="pin" [size]="12" />My barangay<app-icon name="down" [size]="12" /></span><span>Programa</span>@for (c of chips(); track c) { <span>{{ c }}</span> }</div>
              <span class="mark">Your post · preview</span>
              <article class="card mine">
                @if (gallery().length > 1) { <ng-container *ngTemplateOutlet="grid; context: { $implicit: gallery() }" /> }
                @else if (p().photo; as ph) { <span class="pic"><app-content-thumb [fileId]="ph" /></span> }
                <span class="eye"><b>{{ p().kind }}</b> · {{ eyebrow() }}</span>
                <b class="tt">{{ p().title || 'Your title' }}</b>
                @if (p().body) { <span class="tx">{{ clip(p().body, 180) }}</span> }
                <ng-container *ngTemplateOutlet="social; context: { likes: 0, comments: 0 }" />
              </article>
              @if (earlier().length) {
                <span class="earl">Earlier</span>
                @for (e of earlier(); track e.id) {
                  <article class="card">
                    @if ((e.gallery?.length ?? 0) > 1) { <ng-container *ngTemplateOutlet="grid; context: { $implicit: e.gallery }" /> }
                    @else if (e.photo; as ph) { <span class="pic"><app-content-thumb [fileId]="ph" /></span> }
                    <span class="eye"><b>{{ e.kind }}</b> · {{ e.date }}</span>
                    <b class="tt">{{ e.title }}</b>
                    @if (e.body) { <span class="tx">{{ clip(e.body, 90) }}</span> }
                  </article>
                }
              }
            </div>
          }
          @case ('opened') {
            <div class="app opened">
              <div class="hero" [class.gal]="gallery().length > 1">@if (gallery().length > 1) { <ng-container *ngTemplateOutlet="grid; context: { $implicit: gallery() }" /> } @else if (p().photo; as ph) { <app-content-thumb [fileId]="ph" /> } @else { <span class="noimg"><app-icon name="image" [size]="22" /></span> }<span class="backc"><app-icon name="chevron" [size]="14" /></span></div>
              <div class="pad">
                <span class="krow"><span class="kchip">{{ p().kind }}</span><span class="time">{{ eyebrow() }}</span></span>
                <b class="h">{{ p().title || 'Your title' }}</b>
                @for (para of paras(); track $index) { <span class="tx">{{ para }}</span> }
                <span class="src"><span><small>Source</small><b>{{ source() }}</b></span><span><small>Barangay</small><b>{{ p().barangay || 'Town-wide' }}</b></span></span>
                <ng-container *ngTemplateOutlet="social; context: { likes: 0, comments: 0 }" />
                @if (p().comments) { <span class="vc">View comments</span> } @else { <span class="off">Comments are turned off for this post.</span> }
              </div>
            </div>
          }
          @case ('notification') {
            <div class="lockscr">
              <span class="date">{{ lockDate() }}</span>
              <div class="note">
                <span class="nh"><span class="m sm">M</span><b>Milagros</b><small>{{ p().when ? p().when : 'now' }}</small></span>
                <b class="nt">{{ p().kind }}: {{ p().title || 'Your title' }}</b>
                @if (p().body) { <span class="nb">{{ clip(p().body, 90) }}</span> }
              </div>
              <span class="stack"></span>
              <svg class="hills" viewBox="0 0 300 120" preserveAspectRatio="none"><path d="M0 60 C 60 30, 120 80, 190 50 S 270 20, 300 40 L 300 120 L 0 120 Z" /></svg>
              <span class="hint">Tapping it opens the post in Balita</span>
            </div>
          }
        }
        @if (mode() !== 'notification') {
          <nav class="bar"><span><app-icon name="dash" [size]="16" />Home</span><span><app-icon name="heart" [size]="16" />Tulong</span><span class="disc"><i><app-icon name="news" [size]="18" /></i>Balita</span><span><app-icon name="calendar" [size]="16" />Events</span><span><app-icon name="layout" [size]="16" />Menu</span></nav>
        }
      </div></div>
    </div>
    <ng-template #social let-likes="likes" let-comments="comments">
      <span class="soc"><span><svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z" /></svg>{{ likes }}</span>
        <span [class.dim]="!p().comments"><svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>{{ p().comments ? comments : '' }}</span>
        <span><svg viewBox="0 0 24 24"><path d="M4 12v8h16v-8M16 6l-4-4-4 4M12 2v14" /></svg>Share</span><span class="bm"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z" /></svg></span></span>
    </ng-template>
  `,
  styles: `
    :host { display: block; }
    .stage { display: flex; justify-content: center; padding: var(--s-5) var(--s-3); border-radius: var(--r-lg); background: radial-gradient(60% 50% at 50% 30%, var(--brand-100) 0%, var(--brand-100-clear) 100%), linear-gradient(180deg, var(--brand-wash), var(--brand-50)); }
    .phone { width: min(100%, 340px); aspect-ratio: 340 / 700; border: 9px solid var(--ink); border-radius: var(--r-phone); box-shadow: var(--shadow-card-on-brand); background: var(--ink); }
    .screen { position: relative; height: 100%; border-radius: var(--r-phone-in); border: 1px solid var(--slate); background: var(--paper); overflow: hidden; display: flex; flex-direction: column; font-size: var(--fs-xs); color: var(--text); }
    .island { position: absolute; top: var(--s-2); left: 50%; transform: translateX(-50%); width: 92px; height: 22px; border-radius: var(--r-pill); background: var(--ink); z-index: 2; }
    .app { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: var(--s-2); padding: calc(var(--s-7) + var(--s-3)) var(--s-3) var(--s-2); }
    .app > * { flex-shrink: 0; }
    .ah { display: flex; align-items: center; gap: var(--s-2); color: var(--muted); } .ah .ht { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: var(--s-1); white-space: nowrap; overflow: hidden; } .ah b { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); } .ah small { font-size: var(--fs-2xs); color: var(--muted); }
    .circ { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; display: grid; place-items: center; background: var(--white); color: var(--ink); box-shadow: var(--shadow-sm); }
    .adv { display: inline-flex; align-items: center; gap: var(--s-1); color: var(--brand); font-weight: 500; }
    .chips .pin { display: inline-flex; align-items: center; gap: var(--s-1); }
    .m { flex: none; width: 30px; height: 30px; border-radius: 50%; background: var(--brand); color: var(--white); box-shadow: 0 0 0 2px var(--gold-300); display: inline-flex; align-items: center; justify-content: center; font-weight: 600; } .m.sm { width: 18px; height: 18px; font-size: var(--fs-3xs); }
    .chips { display: flex; gap: var(--s-1); overflow: hidden; white-space: nowrap; margin: 0 calc(-1 * var(--s-3)); padding: 0 var(--s-3); }
    .chips span { flex: none; padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--white); border: 1px solid var(--line); color: var(--ink); } .chips .on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 600; }
    .mark { align-self: flex-start; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-3xs); font-weight: 600; }
    .card { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); }
    .card.mine { box-shadow: var(--shadow); outline: 2px solid var(--gold-300); outline-offset: 3px; }
    .pic { position: relative; display: block; border-radius: var(--r-md); overflow: hidden; aspect-ratio: 16 / 9; }
    .pgrid { display: grid; gap: var(--s-0); grid-template-columns: 2fr 1fr; aspect-ratio: 1; border-radius: var(--r-md); overflow: hidden; background: var(--white); }
    .pgrid.two { grid-template-columns: 1fr 1fr; aspect-ratio: 2 / 1; }
    .pt { position: relative; display: block; min-height: 0; overflow: hidden; } .pt.lead { grid-row: 1 / -1; }
    .pt app-content-thumb { width: 100%; height: 100%; border: 0; border-radius: 0; }
    .pmore { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(15, 23, 42, .55); color: var(--white); font-size: var(--fs-xl); font-weight: 600; }
    .hero.gal { aspect-ratio: auto; } .hero.gal .pgrid { border-radius: 0; } .pic app-content-thumb { width: 100%; height: 100%; }
    .eye { color: var(--muted); } .eye b { color: var(--brand); font-weight: 600; }
    .tt { font-size: var(--fs-md); color: var(--ink); line-height: 1.3; overflow-wrap: anywhere; }
    .tx { color: var(--text); line-height: 1.45; overflow-wrap: anywhere; white-space: pre-line; }
    .soc { display: flex; align-items: center; gap: var(--s-3); color: var(--muted); padding-top: var(--s-1); } .soc span { display: inline-flex; align-items: center; gap: var(--s-1); } .soc .bm { margin-left: auto; } .soc .dim { opacity: .45; }
    .soc svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .earl { color: var(--muted); font-weight: 600; }
    .opened { padding: 0; gap: 0; }
    .hero { position: relative; aspect-ratio: 16 / 10; background: linear-gradient(145deg, var(--brand-200), var(--brand-300)); } .hero app-content-thumb { width: 100%; height: 100%; }
    .noimg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--brand-700); }
    .backc { position: absolute; top: calc(var(--s-7) + var(--s-2)); left: var(--s-3); width: 28px; height: 28px; border-radius: 50%; background: var(--white); color: var(--ink); display: flex; align-items: center; justify-content: center; transform: scaleX(-1); }
    .pad { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); overflow: hidden; }
    .krow { display: flex; align-items: center; gap: var(--s-2); } .kchip { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font-weight: 600; } .time { color: var(--muted); }
    .h { font-size: var(--fs-lg); color: var(--ink); line-height: 1.25; overflow-wrap: anywhere; }
    .src { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); border: 1px solid var(--line); } .src span { display: flex; flex-direction: column; } .src small { font-size: var(--fs-3xs); color: var(--muted); } .src b { color: var(--ink); font-weight: 500; }
    .vc { color: var(--brand-700); font-weight: 600; } .off { color: var(--muted); }
    .lock { background: linear-gradient(160deg, var(--brand-700) 0%, var(--brand) 60%, var(--brand-300) 100%); }
    .lockscr { flex: 1; display: flex; flex-direction: column; align-items: stretch; gap: var(--s-4); padding: calc(var(--s-8) + var(--s-5)) var(--s-3) var(--s-4); }
    .date { text-align: center; color: var(--white); font-size: var(--fs-lg); font-weight: 600; }
    .note { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-sm); color: var(--text); }
    .nh { display: flex; align-items: center; gap: var(--s-2); } .nh b { color: var(--ink); font-size: var(--fs-2xs); } .nh small { margin-left: auto; color: var(--muted); font-size: var(--fs-3xs); }
    .nt { color: var(--ink); line-height: 1.3; overflow-wrap: anywhere; } .nb { overflow-wrap: anywhere; }
    .lockscr { position: relative; } .lockscr > :not(.hills) { position: relative; z-index: 1; }
    .stack { align-self: center; width: 88%; height: 10px; margin-top: calc(-1 * var(--s-4)); border-radius: 0 0 var(--r-md) var(--r-md); background: var(--white); opacity: .45; }
    .hills { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 34%; } .hills path { fill: var(--brand-300); opacity: .35; }
    .hint { margin-top: auto; text-align: center; color: var(--brand-100); font-size: var(--fs-2xs); }
    .bar { flex: none; display: flex; justify-content: space-around; align-items: flex-end; padding: var(--s-2) var(--s-1) var(--s-3); background: var(--white); border-top: 1px solid var(--line); color: var(--muted); font-size: var(--fs-3xs); }
    .bar span { display: flex; flex-direction: column; align-items: center; gap: var(--s-0); }
    .bar .disc { color: var(--brand-700); font-weight: 600; } .bar .disc i { width: 40px; height: 40px; margin-top: calc(-1 * var(--s-6)); border-radius: 50%; background: var(--brand); color: var(--white); display: flex; align-items: center; justify-content: center; box-shadow: var(--shadow-brand); }
  `,
})
export class BalitaPhone {
  /** The photos of the post being written; one or none shows as a single picture. */
  protected readonly gallery = computed(() => this.p().gallery ?? []);
  /** Rows on the right of the large photo (up to three). */
  protected gridRows(g: readonly string[]) {
    return g.length === 2 ? 1 : Math.min(g.length - 1, 3);
  }
  readonly mode = input<PreviewMode>('feed');
  readonly p = input.required<PreviewPost>();
  readonly earlier = input<EarlierPost[]>([]);
  /** The first active categories, after Lahat, Abiso and Programa, clipped at the edge as on a phone. */
  readonly chips = input<string[]>([]);
  protected readonly eyebrow = computed(() => {
    const p = this.p();
    const t = p.when ? p.when : 'Just now';
    return p.kind === 'Barangay' && p.barangay ? 'Barangay · ' + p.barangay + ' · ' + t : t;
  });
  /** The opened post's "Source", worded as the app words it. */
  protected readonly source = computed(() => sourceLine(this.p().official, this.p().author));
  protected readonly paras = computed(() =>
    (this.p().body || '')
      .split(/\n+/)
      .filter((x) => x.trim())
      .slice(0, 4),
  );
  /** Today's Manila date on the lock screen: "Wednesday, 11 November". */
  protected readonly lockDate = computed(() => {
    const d = new Date();
    const w = d.toLocaleDateString('en-GB', { timeZone: 'Asia/Manila', weekday: 'long' });
    return w + ', ' + d.toLocaleDateString('en-GB', { timeZone: 'Asia/Manila', day: 'numeric', month: 'long' });
  });
  protected clip(t: string, n: number) {
    const s = t.replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n).trimEnd() + '…' : s;
  }
}
