import { AfterViewInit, Component, DestroyRef, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';

interface Part {
  el: HTMLElement;
  label: string;
}

/**
 * Owner's page rules 2 and 3 (docs/STYLE.md): a page that would run past two scrolls shows its parts one at a time, as
 * steps with Back and Next. Wrap the parts:
 *
 *   <app-page-parts label="Assessment steps"> <section class="card">…<h2>…</h2>…</section> … </app-page-parts>
 *
 * Every direct child with a heading (`h2`, a fieldset's `legend`, or a `details`' `summary`) is a step, named by that
 * heading; children without one (notes, errors) always show. Nothing is taken out of the page: a step that is not shown
 * is only hidden, so its fields, drafts and buttons keep working, and parts that appear or go (`@if`) are picked up as
 * they change. When a hidden step shows an alert (`role="alert"`), the page moves to that step so it is seen.
 * With fewer than two steps the wrapper shows everything and draws nothing. The step controls are links acting as
 * buttons, so a locked form (a disabled fieldset) can still be read step by step.
 */
/** A heading's own words, without the words of an "i" (pages/info-tip.ts) inside it. */
function ownText(head: Element): string {
  const copy = head.cloneNode(true) as Element;
  copy.querySelectorAll('app-info').forEach((n) => n.remove());
  return copy.textContent ?? '';
}

/** The heading that names a step. */
const headOf = (el: HTMLElement) =>
  el.querySelector<HTMLElement>(':scope > h2, :scope > legend, :scope > summary, :scope > .bhead > h2, :scope > .named > h2');

@Component({
  selector: 'app-page-parts',
  imports: [RouterLink, Icon],
  host: { '(keydown.space)': 'space($event)' },
  template: `
    @if (wide() && parts().length > 1) {
      <nav class="steps full" [attr.aria-label]="label()">
        @for (p of parts(); track p.el; let i = $index) {
          <a href="#" role="button" [class.on]="i === at()" [class.done]="ticked(i)" [attr.aria-current]="i === at() ? 'step' : null" (click)="go(i, $event)"><span class="n">@if (ticked(i)) { <app-icon name="tick" [size]="14" /> } @else { {{ i + 1 }} }</span><span class="lbl">{{ p.label }}</span></a>
        }
      </nav>
    } @else if (parts().length > 1) {
      <nav class="steps" [attr.aria-label]="label()">
        @for (p of parts(); track p.el; let i = $index) {
          <a href="#" role="button" [class.on]="i === at()" [attr.aria-current]="i === at() ? 'step' : null" (click)="go(i, $event)"><span class="n">{{ i + 1 }}</span>{{ p.label }}</a>
        }
      </nav>
    }
    <div class="parts"><ng-content /></div>
    @if (wide() && parts().length > 1) {
      <div class="pager">
        @if (at() > 0) { <a href="#" role="button" class="btn" (click)="go(at() - 1, $event)">Back</a> } @else { <ng-content select="[pagerFirst]" /> }
        <span class="said"><ng-content select="[pagerNote]" /></span>
        @if (at() < parts().length - 1) { <a href="#" role="button" class="btn primary" (click)="go(at() + 1, $event)">Next: {{ parts()[at() + 1].label }}</a> } @else { <ng-content select="[pagerLast]" /> }
      </div>
    } @else if (parts().length > 1) {
      <div class="pager">
        @if (at() > 0) { <a href="#" role="button" class="btn" (click)="go(at() - 1, $event)">Back: {{ parts()[at() - 1].label }}</a> }
        <span class="where">Step {{ at() + 1 }} of {{ parts().length }}</span>
        @if (at() < parts().length - 1) { <a href="#" role="button" class="btn primary" (click)="go(at() + 1, $event)">Next: {{ parts()[at() + 1].label }}</a> }
        @else if (done(); as d) { <a class="btn primary" [routerLink]="d.link">Done: {{ d.label }}</a> }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .parts { display: contents; }
    .steps { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .steps a { text-decoration: none; min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); color: var(--ink);
      font: inherit; font-size: var(--fs-sm); display: inline-flex; align-items: center; gap: var(--s-2); cursor: pointer; max-width: 100%; }
    /* The current step keeps its colours under the pointer, so its white name never sits on the pale hover (designer, 9 Dec 2026). */
    .steps a:not(.on):hover { background: var(--brand-wash); }
    .steps .n { min-width: var(--s-6); height: var(--s-6); border-radius: var(--r-pill); display: inline-grid; place-items: center; background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 500; }
    .steps .on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 500; }
    .steps .on .n { background: var(--on-brand-soft); color: var(--white); }
    .pager a { text-decoration: none; }
    .pager { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); justify-content: space-between; }
    .where { font-size: var(--fs-xs); color: var(--muted); }
    .full { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
    /* End-to-end run (22 Dec 2026): each step sits in the middle of its equal tile, so short and long names read evenly. */
    .full a { justify-content: center; text-align: center; min-height: var(--ctl-lg); padding: 0 var(--s-3); border-color: transparent; border-radius: var(--r-md); background: var(--slate-50); color: var(--slate); font-size: var(--fs-md); font-weight: 500; }
    .full .n { flex: none; background: var(--white); color: var(--slate); }
    /* A name on two lines breaks evenly: "What this role can / do" stood in New role at 1000 (26 Dec 2026). */
    .full .lbl { text-wrap: balance; }
    .full .done { background: var(--brand-50); color: var(--brand-700); } .full .done .n { background: var(--brand); color: var(--white); }
    .full .on { background: var(--brand); color: var(--white); } .full .on .n { background: var(--white); color: var(--brand-700); }
    .said { flex: 1; text-align: right; font-size: var(--fs-sm); color: var(--slate); }
    /* On a phone the steps stay on one line that scrolls sideways, and the current step is kept in view (designer, 9 Dec 2026). */
    @media (max-width: 760px) {
      .steps { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding: var(--s-1) var(--s-0); }
      .steps::-webkit-scrollbar { display: none; }
      .steps a { flex: none; }
      /* Full-width steps fit instead: only the current one shows its name; the others keep it for a screen reader. */
      .full { grid-auto-columns: auto; overflow: visible; padding: 0; } .full a { justify-content: center; padding: 0 var(--s-2); }
      .full a:not(.on) .lbl { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .full ~ .pager .primary { flex: 1 1 auto; justify-content: center; } .full ~ .pager .said { order: -1; flex: 1 1 100%; text-align: left; } .full ~ .pager .said:not(:has(*)) { display: none; }
    }
  `,
})
export class PageParts implements AfterViewInit {
  readonly label = input('Steps');
  /** The step shown first, by the start of its heading (the page's main task); otherwise the first step. */
  readonly open = input('');
  /** Optional: on the last step, a "Done:" link that leaves the steps (an advisory's steps end back at the advisories). */
  readonly done = input<{ label: string; link: string } | null>(null);
  /**
   * Optional (owner, 17 Dec 2026): the steps share the full width with a tick on the finished ones, and the row below has
   * Back, a note and Next only. The page adds its own pieces to that row: `pagerFirst` in Back's place on the first step
   * (Save draft), `pagerNote` in the middle, `pagerLast` in Next's place on the last step (Send).
   */
  readonly wide = input(false);
  /** Optional, with `wide`: only a step that was opened gets the tick (New role can go straight to its review, 26 Dec 2026). */
  readonly seenOnly = input(false);
  private readonly seen = signal<ReadonlySet<string>>(new Set());
  /** The heading of the step now shown, each time it changes (a page can read a step's records when it opens). */
  readonly shown = output<string>();
  /**
   * Optional: asked when the person moves to another step, with whether that is forward (a form saves its draft here).
   * A false answer keeps them on the step when they go forward; going back is never held up.
   */
  /** Asked before moving to another part; `from` is the heading of the part being left. */
  readonly leave = input<((forward: boolean, from: string) => Promise<boolean>) | null>(null);
  private asking = false;
  private told = '';
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly parts = signal<Part[]>([]);
  /** The step shown: kept by its element, and by its heading when the element is drawn again. */
  private readonly chosen = signal<{ el: HTMLElement | null; label: string }>({ el: null, label: '' });
  protected readonly at = computed(() => this.indexOf(this.parts(), this.chosen()));
  private alerts = new WeakSet<Element>();
  private observer: MutationObserver | null = null;
  private queued = false;
  private picked = false;
  private opened: HTMLElement | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.observer?.disconnect());
  }

  ngAfterViewInit() {
    const box = this.box();
    if (!box) return;
    this.observer = new MutationObserver(() => this.queue());
    this.observer.observe(box, { childList: true, subtree: true, characterData: true });
    this.scan();
    this.later(() => this.keepStepInView());
  }

  /** Shows the step whose heading starts with `label` (a button elsewhere on the page can open a step). */
  show(label: string) {
    const i = this.parts().findIndex((p) => p.label.startsWith(label));
    if (i >= 0) this.go(i);
  }

  /** A step before this one, and with `seenOnly` one that was really looked at. */
  protected ticked(i: number) {
    return i < this.at() && (!this.seenOnly() || this.seen().has(this.parts()[i].label));
  }

  protected go(i: number, e?: Event) {
    e?.preventDefault();
    const p = this.parts()[i],
      from = this.at(),
      leave = e && i !== from ? this.leave() : null;
    if (!p) return;
    if (!leave) return this.move(p, !!e);
    if (this.asking) return;
    this.asking = true;
    void leave(i > from, this.parts()[from]?.label ?? '')
      .catch(() => false)
      .then((ok) => {
        this.asking = false;
        if (ok || i < from) this.move(p, true);
      });
  }

  private move(p: Part, focus = false) {
    this.picked = true;
    this.chosen.set({ el: p.el, label: p.label });
    this.apply();
    p.el.scrollIntoView?.({ block: 'nearest' });
    if (focus) this.focusHead(p.el);
    // Two frames: after an asked-for leave the step row is drawn one frame later.
    this.later(() => this.later(() => this.keepStepInView()));
  }

  /**
   * S7 (25 Dec 2026): Next, Back and a step's own button take the focus to the heading of the step they open, so a screen
   * reader reads it and Tab goes on from there.
   */
  private focusHead(el: HTMLElement) {
    const head = headOf(el);
    if (head && head.tagName !== 'SUMMARY') head.tabIndex = -1;
    head?.focus({ preventScroll: true });
  }

  /** The step controls are links acting as buttons, so Space works them as it does a button (Enter already does). */
  protected space(e: Event) {
    const a = (e.target as HTMLElement).closest<HTMLElement>('a[role="button"]');
    if (!a || e.defaultPrevented) return;
    e.preventDefault();
    a.click();
  }

  /** On a phone the step row scrolls sideways: bring the current step into the row's view, without moving the page. */
  private keepStepInView() {
    const nav = (this.host.nativeElement as HTMLElement).querySelector(':scope > .steps') as HTMLElement | null;
    const on = nav?.querySelector('.on') as HTMLElement | null;
    if (!nav || !on || nav.scrollWidth <= nav.clientWidth) return;
    const n = nav.getBoundingClientRect(),
      r = on.getBoundingClientRect();
    if (r.left < n.left) nav.scrollLeft += r.left - n.left - 8;
    else if (r.right > n.right) nav.scrollLeft += r.right - n.right + 8;
  }
  private later(f: () => void) {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(f);
    else setTimeout(f);
  }

  private box(): HTMLElement | null {
    return (this.host.nativeElement as HTMLElement).querySelector(':scope > .parts');
  }

  private queue() {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.scan();
    });
  }

  private scan() {
    const box = this.box();
    if (!box) return;
    const parts: Part[] = [];
    for (const el of Array.from(box.children) as HTMLElement[]) {
      const head = headOf(el);
      const label = (head ? ownText(head) : '').replace(/\s+/g, ' ').trim();
      if (label) parts.push({ el, label: label.length > 48 ? label.slice(0, 46).trimEnd() + '…' : label });
      else el.style.removeProperty('display');
    }
    // The page's main step opens first once it is drawn, unless the person has already picked a step.
    if (!this.picked && this.open()) {
      const first = parts.find((p) => p.label.startsWith(this.open()));
      if (first && first.el !== this.opened) {
        this.opened = first.el;
        this.chosen.set({ el: first.el, label: first.label });
      }
    }
    // A new alert inside a step that is not shown brings that step forward.
    const current = parts[this.indexOf(parts, this.chosen())];
    for (const p of parts) {
      for (const a of Array.from(p.el.querySelectorAll('[role=alert]'))) {
        if (this.alerts.has(a) || !(a.textContent ?? '').trim()) continue;
        this.alerts.add(a);
        if (p !== current && parts.length > 1) this.chosen.set({ el: p.el, label: p.label });
      }
    }
    const same =
      parts.length === this.parts().length && parts.every((p, i) => p.el === this.parts()[i].el && p.label === this.parts()[i].label);
    if (!same) this.parts.set(parts);
    const keep = parts[this.indexOf(parts, this.chosen())];
    if (keep && keep.el !== this.chosen().el) this.chosen.set({ el: keep.el, label: keep.label });
    this.apply();
  }

  private indexOf(parts: Part[], c: { el: HTMLElement | null; label: string }) {
    const byEl = parts.findIndex((p) => p.el === c.el);
    if (byEl >= 0) return byEl;
    return Math.max(
      0,
      parts.findIndex((p) => p.label === c.label),
    );
  }

  private apply() {
    const parts = this.parts(),
      at = this.at();
    parts.forEach((p, i) => {
      if (parts.length < 2 || i === at) p.el.style.removeProperty('display');
      else p.el.style.setProperty('display', 'none');
    });
    const label = parts.length > 1 ? (parts[at]?.label ?? '') : '';
    if (label !== this.told) {
      this.told = label;
      if (label) this.seen.update((s) => new Set(s).add(label));
      if (label) this.shown.emit(label);
    }
  }
}
