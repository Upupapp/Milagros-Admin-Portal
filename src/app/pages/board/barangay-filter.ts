import { Component, ElementRef, Injectable, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AccessService } from '../../core/access';
import { textHas } from '../../core/text-match';

/** One barangay a filter can choose, with how many centers are listed in it. */
export interface BarangayOption {
  id: string;
  name: string;
  count: number;
}

/**
 * The barangays chosen on Sakuna › Evacuation centers (owner, 15 Dec 2026). Centers and Map share it, so a choice made
 * on one holds on the other. `null` is every barangay.
 */
@Injectable({ providedIn: 'root' })
export class BarangayFilterState {
  readonly picked = signal<ReadonlySet<string> | null>(null);
  constructor() {
    // D3 (25 Dec 2026): the computers are shared. The next person in this tab starts with every barangay, not with the
    // last one's choice, which left them an empty list of centers.
    const access = inject(AccessService),
      who = () => (access.signedIn?.()?.id ?? '') + '|' + access.current().id;
    let owner = untracked(who);
    effect(() => {
      const now = who();
      if (now === owner) return;
      owner = now;
      untracked(() => this.picked.set(null));
    });
  }
  has(id: string) {
    const p = this.picked();
    return !p || p.has(id);
  }
}

/**
 * A "Barangays" button on a view row that opens a card with a checklist of the barangays (owner, 15 Dec 2026): a
 * search box, Select all, With a center, Clear, each barangay with its count of centers, and Show N centers.
 */
@Component({
  selector: 'app-barangay-filter',
  host: { '(document:click)': 'outside($event)', '(keydown.escape)': 'escape($event)' },
  template: `
    <button type="button" class="vfield bfbtn" [class.on]="narrowed()" [attr.aria-expanded]="open()" aria-haspopup="dialog" (click)="toggle()">
      <!-- "All 27" is only read out: with nothing left out the word alone says it, and the row keeps its one line. -->
      <span>Barangays</span><b [class.sr-only]="!narrowed()">{{ label() }}</b><i class="cv" aria-hidden="true"></i>
    </button>
    @if (open()) {
      <div class="bfpop" [class.left]="left()" role="dialog" aria-label="Filter by barangay">
        <input type="search" class="bfq" placeholder="Search barangays" aria-label="Search barangays" [value]="query()" (input)="query.set($any($event.target).value)" />
        <div class="bfacts">
          <button type="button" class="lk" (click)="all()">Select all</button>
          <button type="button" class="lk" (click)="withCentre()">With a center ({{ withCount() }})</button>
          <button type="button" class="lk" (click)="clear()">Clear</button>
        </div>
        <div class="bflist">
          @for (o of matches(); track o.id) {
            <label class="bfi"><input type="checkbox" [checked]="state.has(o.id)" (change)="pick(o.id, $any($event.target).checked)" /><span>{{ o.name }}</span><small>{{ o.count ? o.count + (o.count === 1 ? ' center' : ' centers') : 'None' }}</small></label>
          } @empty {
            <p class="bfnote">No barangay matches.</p>
          }
        </div>
        <div class="bffoot"><span class="bfnote">{{ chosen() }} of {{ options().length }} chosen</span>
          <button type="button" class="btn primary small" (click)="close(true)">Show {{ shown() }} {{ shown() === 1 ? 'center' : 'centers' }}</button></div>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    .bfbtn { cursor: pointer; font: inherit; font-size: var(--fs-sm); padding-right: var(--s-3); }
    .bfbtn b { color: var(--ink); font-weight: 500; }
    .bfbtn.on { border-color: var(--brand); background: var(--brand-50); }
    .bfbtn.on b { color: var(--brand-700); }
    .cv { width: var(--s-2); height: var(--s-2); margin-top: calc(var(--s-1) * -1); border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(45deg); }
    .bfpop { position: absolute; right: 0; top: calc(100% + var(--s-1)); z-index: 30; width: min(calc(var(--ctl-xl) * 7), calc(100vw - var(--s-8))); display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-lift); }
    .bfpop.left { right: auto; left: 0; }
    .bfq { min-height: var(--ctl-lg); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-lg); }
    .bfacts { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); }
    .lk { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .bflist { max-height: calc(var(--ctl-xl) * 5.5); overflow: auto; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-0) var(--s-2); }
    @media (max-width: 480px) { .bflist { grid-template-columns: minmax(0, 1fr); } }
    .bfi { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-sm); cursor: pointer; font-size: var(--fs-sm); color: var(--ink); }
    .bfi:hover { background: var(--paper); }
    .bfi input { width: var(--s-4); height: var(--s-4); margin: 0; accent-color: var(--brand); flex: none; }
    .bfi span { flex: 1; min-width: 0; }
    .bfi small { color: var(--muted); font-size: var(--fs-xs); white-space: nowrap; }
    .bffoot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding-top: var(--s-2); border-top: 1px solid var(--line); }
    .bfnote { margin: 0; color: var(--muted); font-size: var(--fs-xs); }
  `,
})
export class BarangayFilter {
  readonly state = inject(BarangayFilterState);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The barangays this page lists, in order. */
  readonly options = input.required<BarangayOption[]>();
  /** How many centers the page shows with the current choice. */
  readonly shown = input(0);
  readonly open = signal(false);
  readonly left = signal(false);
  readonly query = signal('');

  readonly chosen = computed(() => this.options().filter((o) => this.state.has(o.id)).length);
  readonly narrowed = computed(() => this.chosen() < this.options().length);
  readonly label = computed(() => {
    const n = this.chosen(),
      all = this.options().length;
    if (n === all) return 'All ' + all;
    if (!n) return 'None';
    return n === 1 ? (this.options().find((o) => this.state.has(o.id))?.name ?? '1') : n + ' of ' + all;
  });
  readonly withCount = computed(() => this.options().filter((o) => o.count > 0).length);
  readonly matches = computed(() => this.options().filter((o) => textHas(o.name, this.query())));

  toggle() {
    if (this.open()) return this.close(false);
    const r = this.host.nativeElement.getBoundingClientRect();
    // It opens toward whichever side has room, so it stays on screen when the row wraps.
    this.left.set(r.left + r.width / 2 < (globalThis.innerWidth ?? 0) / 2);
    this.open.set(true);
  }
  /** Escape closes the list, and only it when the button is in a box. */
  escape(e: Event) {
    if (this.open()) e.preventDefault();
    this.close(true);
  }
  close(focus: boolean) {
    if (!this.open()) return;
    this.open.set(false);
    this.query.set('');
    if (focus) this.host.nativeElement.querySelector<HTMLButtonElement>('.bfbtn')?.focus();
  }
  outside(e: Event) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close(false);
  }
  all() {
    this.state.picked.set(null);
  }
  clear() {
    this.state.picked.set(new Set());
  }
  withCentre() {
    this.state.picked.set(
      new Set(
        this.options()
          .filter((o) => o.count > 0)
          .map((o) => o.id),
      ),
    );
  }
  pick(id: string, on: boolean) {
    const next = new Set(this.state.picked() ?? this.options().map((o) => o.id));
    if (on) next.add(id);
    else next.delete(id);
    this.state.picked.set(this.options().every((o) => next.has(o.id)) ? null : next);
  }
}

/** The chosen barangays as chips under the row; × takes one off. A chosen barangay with no center says so. */
@Component({
  selector: 'app-barangay-chips',
  template: `
    @if (chips().length) {
      <div class="bfchips" role="group" aria-label="Chosen barangays">
        @for (o of chips(); track o.id) {
          <button type="button" class="bfchip" [attr.aria-label]="'Remove ' + o.name" (click)="remove(o.id)">{{ o.name }} <span aria-hidden="true">×</span></button>
        }
        @if (empty().length) { <span class="bfnote">No center on record in {{ empty().join(', ') }}.</span> }
      </div>
    }
  `,
  styles: `
    .bfchips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .bfchip { min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 0; border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font: inherit; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .bfchip:hover { background: var(--rose-50); color: var(--rose); }
    .bfnote { color: var(--muted); font-size: var(--fs-xs); }
  `,
})
export class BarangayChips {
  private readonly state = inject(BarangayFilterState);
  readonly options = input.required<BarangayOption[]>();
  readonly chips = computed(() => {
    const opts = this.options();
    const on = opts.filter((o) => this.state.has(o.id));
    return on.length && on.length < opts.length ? on : [];
  });
  readonly empty = computed(() =>
    this.chips()
      .filter((o) => !o.count)
      .map((o) => o.name),
  );
  remove(id: string) {
    const next = new Set(this.state.picked() ?? this.options().map((o) => o.id));
    next.delete(id);
    this.state.picked.set(next);
  }
}
