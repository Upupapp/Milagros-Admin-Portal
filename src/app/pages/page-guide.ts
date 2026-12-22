import { Component, DestroyRef, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { GuideStep, PAGE_GUIDES } from '../core/page-guides';
import { Icon } from '../core/ui';

let nextId = 0;

type Side = 'below' | 'above' | 'right' | 'left' | 'none';
interface Spot {
  /** The pop-up's corner, in the window. */
  left: number;
  top: number;
  /** Where the pop-up sits next to what it points at; `none` when nothing fits beside it (no arrow). */
  side: Side;
  /** The arrow's offset along the pop-up's edge. */
  arrow: number;
  /** The lit-up area around what the step talks about. */
  hole: { x: number; y: number; w: number; h: number };
  /** A white edge round the lit-up area; left off round the "i", which is a circle already (Kim, 23 Dec 2026). */
  ring: boolean;
}

/** Room kept clear at the window's edges, the gap for the arrow, and the space around the lit-up area. */
const EDGE = 16;
const GAP = 14;
const PAD = 6;

/**
 * The short tutorial the "i" beside a banner title opens (Kim, 23 Dec 2026): one step at a time, with Back and Next.
 * A step about one part of the page points at it: the page dims around that part and the pop-up sits next to it with an
 * arrow. A general step opens beside the "i". A modal dialog: focus moves into it, Tab stays inside, Escape, Close or a
 * click outside shuts it, and focus goes back to the "i".
 */
@Component({
  selector: 'app-page-guide',
  imports: [Icon],
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    @if (open() && steps().length) {
      <div class="catch" (click)="close()"></div>
      @if (spot(); as s) {
        <div class="hole" [class.moving]="ready()" [class.ring]="s.ring" aria-hidden="true" [style.left.px]="s.hole.x" [style.top.px]="s.hole.y" [style.width.px]="s.hole.w" [style.height.px]="s.hole.h"></div>
      }
      <div #box class="box" role="dialog" aria-modal="true" [attr.aria-labelledby]="id + '-t'" [attr.aria-describedby]="id + '-d'"
        [class.moving]="ready()" [class.placed]="!!spot()" [attr.data-side]="spot()?.side ?? 'none'"
        [style.left.px]="spot()?.left ?? 0" [style.top.px]="spot()?.top ?? 0" [style.--arrow]="(spot()?.arrow ?? 0) + 'px'">
        <span class="arrow" aria-hidden="true"></span>
        <div class="head">
          <span class="eyebrow">{{ title() }} · Step {{ at() + 1 }} of {{ steps().length }}</span>
          <button type="button" class="x" (click)="close()" aria-label="Close"><app-icon name="close" [size]="18" /></button>
        </div>
        <h2 [id]="id + '-t'" tabindex="-1">{{ step().title }}</h2>
        <p [id]="id + '-d'" aria-live="polite">{{ step().body }}</p>
        <div class="foot">
          <div class="dots" aria-hidden="true">
            @for (s of steps(); track $index) { <span [class.on]="$index === at()"></span> }
          </div>
          @if (at() > 0) { <button type="button" class="btn" (click)="go(-1)">Back</button> }
          @if (last()) {
            <button type="button" class="btn primary" (click)="close()">Done</button>
          } @else {
            <button type="button" class="btn primary" (click)="go(1)">Next</button>
          }
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .catch { position: fixed; inset: 0; z-index: 50; }
    /* The page dims everywhere but the lit-up area: one wide shadow around it. */
    .hole { position: fixed; z-index: 51; border-radius: var(--r-lg); pointer-events: none; box-shadow: 0 0 0 200vmax var(--brand-veil); animation: fade 200ms ease-out; }
    .hole:not(.ring) { border-radius: 50%; }
    .hole.ring { box-shadow: 0 0 0 2px var(--white), 0 0 0 200vmax var(--brand-veil); }
    .box { position: fixed; z-index: 52; width: min(360px, calc(100vw - 32px)); display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-4) var(--s-5) var(--s-4); border-radius: var(--r-lg); background: var(--white); color: var(--ink); box-shadow: var(--shadow-card-on-brand); text-align: left; visibility: hidden; }
    .box.placed { visibility: visible; animation: pop 200ms cubic-bezier(.23, 1, .32, 1); }
    /* From one step to the next the pop-up and the lit-up area glide to the new place. */
    .box.moving, .hole.moving { transition: left 260ms cubic-bezier(.65, 0, .35, 1), top 260ms cubic-bezier(.65, 0, .35, 1), width 260ms cubic-bezier(.65, 0, .35, 1), height 260ms cubic-bezier(.65, 0, .35, 1); }
    .arrow { position: absolute; width: 14px; height: 14px; background: var(--white); rotate: 45deg; border-radius: 2px; }
    .box[data-side='below'] .arrow { top: -6px; left: calc(var(--arrow) - 7px); }
    .box[data-side='above'] .arrow { bottom: -6px; left: calc(var(--arrow) - 7px); }
    .box[data-side='right'] .arrow { left: -6px; top: calc(var(--arrow) - 7px); }
    .box[data-side='left'] .arrow { right: -6px; top: calc(var(--arrow) - 7px); }
    .box[data-side='none'] .arrow { display: none; }
    .head { position: relative; display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .eyebrow { font-size: var(--fs-xs); color: var(--muted); }
    .x { display: inline-grid; place-items: center; width: 32px; height: 32px; margin: calc(-1 * var(--s-1)) calc(-1 * var(--s-2)) 0 0; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; }
    .x:hover { background: var(--slate-50); color: var(--ink); }
    h2 { position: relative; margin: 0; font-size: var(--fs-lg); font-weight: 600; letter-spacing: -.2px; outline: none; }
    p { position: relative; margin: 0; font-size: var(--fs-md); line-height: 1.55; color: var(--ink); }
    .foot { position: relative; display: flex; align-items: center; gap: var(--s-2); margin-top: var(--s-1); }
    .dots { display: flex; gap: var(--s-1); margin-right: auto; }
    .dots span { width: 6px; height: 6px; border-radius: 50%; background: var(--line); transition: background-color 200ms ease, width 200ms cubic-bezier(.23, 1, .32, 1); }
    .dots span.on { width: 18px; border-radius: 3px; background: var(--brand); }
    @keyframes fade { from { opacity: 0; } }
    @keyframes pop { from { opacity: 0; scale: .96; } }
    @media (prefers-reduced-motion: reduce) { .hole, .box.placed { animation: none; } .box.moving, .hole.moving { transition: none; } }
  `,
})
export class PageGuide {
  /** The page's address ('dokyu/request-queue'), the key of its tutorial. */
  readonly page = input.required<string>();
  readonly title = input.required<string>();
  protected readonly id = 'pg' + nextId++;
  protected readonly steps = computed<GuideStep[]>(() => PAGE_GUIDES[this.page()] ?? []);
  protected readonly open = signal(false);
  protected readonly at = signal(0);
  protected readonly step = computed(() => this.steps()[this.at()]);
  protected readonly last = computed(() => this.at() === this.steps().length - 1);
  protected readonly spot = signal<Spot | null>(null);
  /** False until the first step is placed, so the pop-up does not glide in from the corner. */
  protected readonly ready = signal(false);
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  /** The "i" that opened the tutorial; general steps sit beside it, and focus goes back to it on close. */
  private opener: HTMLElement | null = null;
  private frame = 0;

  constructor() {
    const follow = () => {
      if (!this.open()) return;
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.place(false));
    };
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
      cancelAnimationFrame(this.frame);
    });
  }

  /** Opens the tutorial at its first step. The "i" itself sits in the banner (app-page-frame), which clips what is inside it. */
  show(from: EventTarget | null) {
    this.opener = from instanceof HTMLElement ? from : null;
    this.at.set(0);
    this.spot.set(null);
    this.ready.set(false);
    this.open.set(true);
    setTimeout(() => {
      this.place(true);
      this.focusHeading();
      requestAnimationFrame(() => this.ready.set(true));
    });
  }
  protected go(by: number) {
    this.at.update((i) => Math.min(Math.max(i + by, 0), this.steps().length - 1));
    setTimeout(() => {
      this.place(true);
      this.focusHeading();
    });
  }
  protected close() {
    this.open.set(false);
    this.spot.set(null);
    this.opener?.focus();
  }

  /** What the step points at: its target when the page shows it, otherwise the "i". */
  private anchor(): HTMLElement | null {
    const sel = this.step()?.target;
    const t = sel ? document.querySelector<HTMLElement>(sel) : null;
    return t && t.getClientRects().length ? t : this.opener;
  }

  /** Puts the step's subject on screen (with room for the pop-up when it fits), lights it up and sets the pop-up beside it. */
  private place(scroll: boolean) {
    const box = this.box()?.nativeElement;
    const a = this.anchor();
    if (!box) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    if (!a) {
      this.spot.set({
        left: (vw - w) / 2,
        top: (vh - h) / 2,
        side: 'none',
        arrow: 0,
        hole: { x: vw / 2, y: vh / 2, w: 0, h: 0 },
        ring: false,
      });
      return;
    }
    const general = a === this.opener;
    if (scroll) this.bringIntoView(a, general ? 0 : h + GAP);
    // The "i" lights up only its own drawn circle (24-unit icon, 20-unit circle), so no second ring shows round it.
    const icon = general ? a.querySelector('svg') : null;
    const r = (icon ?? a).getBoundingClientRect();
    const pad = icon ? -r.width / 12 : PAD;
    const full = { x: r.left - pad, y: r.top - pad, w: r.width + 2 * pad, h: r.height + 2 * pad };
    const fitsFor = (o: Spot['hole']) => ({
      right: o.x + o.w + GAP + w <= vw - EDGE && o.y >= 0 && o.y + o.h <= vh,
      left: o.x - GAP - w >= EDGE && o.y >= 0 && o.y + o.h <= vh,
      below: o.y + o.h + GAP + h <= vh - EDGE,
      above: o.y - GAP - h >= EDGE,
    });
    // A general step sits beside the "i"; a step about a part of the page sits under or over it, then beside it.
    const order: Side[] = general ? ['right', 'below', 'left', 'above'] : ['below', 'above', 'right', 'left'];
    let hole = full;
    let side: Side = order.find((s) => fitsFor(full)[s as keyof ReturnType<typeof fitsFor>]) ?? 'none';
    if (side === 'none' && !general) {
      // A part taller than the window (the lanes of a board) is lit from its top down, with the pop-up under it.
      hole = { ...full, h: Math.max(48, vh - EDGE - h - GAP - full.y) };
      if (fitsFor(hole).below) side = 'below';
    }
    const cx = hole.x + hole.w / 2;
    const cy = hole.y + hole.h / 2;
    const across = (left: number) => Math.min(Math.max(cx - left, 20), w - 20);
    const down = (top: number) => Math.min(Math.max(cy - top, 20), h - 20);
    const clampX = (x: number) => Math.min(Math.max(x, EDGE), vw - EDGE - w);
    const clampY = (y: number) => Math.min(Math.max(y, EDGE), vh - EDGE - h);
    let spot: Spot;
    if (side === 'below' || side === 'above') {
      const left = clampX(cx - w / 2);
      spot = { left, top: side === 'below' ? hole.y + hole.h + GAP : hole.y - GAP - h, side, arrow: across(left), hole, ring: !general };
    } else if (side === 'right' || side === 'left') {
      const top = clampY(cy - h / 2);
      spot = { left: side === 'right' ? hole.x + hole.w + GAP : hole.x - GAP - w, top, side, arrow: down(top), hole, ring: !general };
    } else {
      spot = { left: clampX((vw - w) / 2), top: vh - EDGE - h, side, arrow: 0, hole, ring: !general };
    }
    this.spot.set(spot);
  }

  /** Scrolls the nearest scrolling area so the element shows, with `room` above or below it for the pop-up. */
  private bringIntoView(el: HTMLElement, room: number) {
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const top = EDGE + PAD;
    const bottom = vh - EDGE - PAD;
    const shows = r.top >= top && r.bottom <= bottom;
    if (shows && (r.bottom + room <= bottom || r.top - room >= top)) return;
    // Room under it when everything fits; a taller part goes to the top of the window, lit from its top down.
    const want = r.height + room <= bottom - top ? (vh - r.height - room) / 2 : top;
    scrollParent(el).scrollBy({ top: r.top - want, behavior: 'instant' });
  }

  private focusHeading() {
    this.box()?.nativeElement.querySelector<HTMLElement>('h2')?.focus();
  }
  protected onKey(e: KeyboardEvent) {
    if (!this.open()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.key === 'ArrowRight' && !this.last()) this.go(1);
    else if (e.key === 'ArrowLeft' && this.at() > 0) this.go(-1);
    else if (e.key === 'Tab') {
      const all = Array.from(this.box()?.nativeElement.querySelectorAll<HTMLElement>('button') ?? []);
      if (!all.length) return;
      const first = all[0];
      const end = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || !all.includes(document.activeElement as HTMLElement))) {
        e.preventDefault();
        end.focus();
      } else if (!e.shiftKey && document.activeElement === end) {
        e.preventDefault();
        first.focus();
      }
    }
  }
}

/** The element's nearest scrolling ancestor, or the window. */
function scrollParent(el: HTMLElement): { scrollBy(o: ScrollToOptions): void } {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return window;
}
