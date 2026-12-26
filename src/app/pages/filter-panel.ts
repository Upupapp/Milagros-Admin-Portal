import { Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { Icon } from '../core/ui';
import { listHasKey } from './dialog';

let next = 0;

/**
 * Picker B (owner, 11 Dec 2026): the less-used filters of a list, behind one "Filters" button with a count of those
 * that are on. The panel holds the page's own controls (labelled dropdowns, `.filter` toggles, checkboxes), with
 * "Clear all" and a button that closes it and says how many rows are shown. The controls stay in the page while the
 * panel is shut, so a filter that is on keeps working.
 *
 * Inside the panel a `.filter` toggle reads as a checkbox row, and a `.fl` / `.pick` dropdown as a labelled field.
 */
@Component({
  selector: 'app-filter-panel',
  imports: [Icon],
  host: { class: 'fpanel', '(document:click)': 'outside($event)', '(document:keydown.escape)': 'escape($event)' },
  template: `
    <button type="button" class="fbtn" [class.on]="active() > 0" [attr.aria-expanded]="open()" [attr.aria-controls]="id" (click)="toggle()">
      <app-icon name="sliders" [size]="16" /><span>{{ label() }}</span>@if (active() > 0) {
        <b class="fcount" [attr.aria-label]="active() + ' on'">{{ active() }}</b>
      }
    </button>
    <div class="fpop" [id]="id" role="group" [attr.aria-label]="label()" [hidden]="!open()" [class.right]="align() === 'right' || flip()">
      <div class="fbody"><ng-content /></div>
      <div class="ffoot">
        <button type="button" class="fclear" [disabled]="active() === 0" (click)="clear.emit()">Clear all</button>
        <button type="button" class="btn primary small" (click)="close(true)">{{ showLabel() }}</button>
      </div>
    </div>
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    .fbtn { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-sm); font-weight: 500; white-space: nowrap; cursor: pointer; }
    .fbtn:hover { border-color: var(--brand-200); background: var(--brand-wash); }
    .fbtn.on { border-color: var(--brand); color: var(--brand-700); }
    .fbtn:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .fcount { display: inline-flex; align-items: center; justify-content: center; min-width: var(--s-5); height: var(--s-5); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--brand); color: var(--white); font-size: var(--fs-2xs); font-weight: 500; }
    .fpop { position: absolute; z-index: 40; top: calc(100% + var(--s-2)); left: 0; display: flex; flex-direction: column; gap: var(--s-3); width: max-content; min-width: calc(var(--ctl-xl) * 5); max-width: min(calc(100vw - var(--s-6)), calc(var(--ctl-xl) * 8)); padding: var(--s-4); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-lift); }
    .fpop.right { left: auto; right: 0; }
    .fpop[hidden] { display: none; }
    .fbody { display: flex; flex-direction: column; align-items: stretch; gap: var(--s-3); }
    .ffoot { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .fclear { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .fclear[disabled] { color: var(--muted); cursor: default; }
    /* The page's controls, laid out as a form inside the panel. */
    :host ::ng-deep .fbody > * { max-width: 100%; }
    :host ::ng-deep .fbody label, :host ::ng-deep .fbody .fl, :host ::ng-deep .fbody .pick { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); font-size: var(--fs-sm); color: var(--slate); }
    :host ::ng-deep .fbody .chk, :host ::ng-deep .fbody label:has(> input[type='checkbox']) { justify-content: flex-start; color: var(--ink); }
    :host ::ng-deep .fbody select { min-height: var(--ctl-sm); min-width: calc(var(--ctl-xl) * 3.5); border-radius: var(--r-md); }
    :host ::ng-deep .fbody .filter { display: flex; align-items: center; gap: var(--s-2); width: 100%; min-height: var(--ctl-sm); padding: 0; border: 0; border-radius: 0; background: none; color: var(--ink); font-size: var(--fs-sm); font-weight: 400; text-align: left; cursor: pointer; box-shadow: none; }
    :host ::ng-deep .fbody .filter::before { content: ''; flex: none; width: var(--s-5); height: var(--s-5); border: 1.5px solid var(--slate); border-radius: var(--r-sm); background: var(--white) center / 70% no-repeat; }
    :host ::ng-deep .fbody .filter.on, :host ::ng-deep .fbody .filter[aria-pressed='true'] { background: none; color: var(--ink); font-weight: 400; }
    :host ::ng-deep .fbody .filter.on::before, :host ::ng-deep .fbody .filter[aria-pressed='true']::before { border-color: var(--brand); background-color: var(--brand); background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 12 5 5 9-10'/%3E%3C/svg%3E"); }
    :host ::ng-deep .fbody .filter:active { transform: none; }
    :host ::ng-deep .fbody h3 { margin: 0; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    @media (max-width: 600px) { :host { position: static; } .fpop { left: var(--s-3); right: var(--s-3); width: auto; min-width: 0; max-width: none; } }
  `,
})
export class FilterPanel {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly id = `fpanel-${++next}`;
  /** How many of the panel's filters are on (the badge, and whether Clear all can be pressed). */
  readonly active = input(0);
  readonly label = input('Filters');
  /** Rows the list shows now, for the close button ("Show 7 requests"); null says "Done". */
  readonly results = input<number | null>(null);
  /** What a row is, singular and plural: ['request', 'requests']. */
  readonly noun = input<[string, string]>(['result', 'results']);
  /** Which edge of the button the panel lines up with. */
  readonly align = input<'left' | 'right'>('left');
  readonly clear = output<void>();
  readonly open = signal(false);
  protected readonly showLabel = computed(() => {
    const n = this.results();
    if (n === null) return 'Done';
    return `Show ${n} ${n === 1 ? this.noun()[0] : this.noun()[1]}`;
  });

  /** The panel opens toward the left when it would run past the window's right edge (Kim, 20 Dec 2026). */
  protected readonly flip = signal(false);

  protected toggle() {
    if (this.open()) {
      this.open.set(false);
      return;
    }
    const pop = this.host.querySelector<HTMLElement>('.fpop');
    const left = this.host.getBoundingClientRect().left;
    this.flip.set(false);
    this.open.set(true);
    if (!pop || typeof window === 'undefined') return;
    requestAnimationFrame(() => {
      if (this.open() && left + pop.offsetWidth > window.innerWidth - 16) this.flip.set(true);
    });
  }

  protected outside(e: Event) {
    if (this.open() && e.target instanceof Node && !this.host.contains(e.target)) this.open.set(false);
  }
  /** Escape closes a list that is open in the panel, or the side menu open over the page, first; then the panel. */
  protected escape(e: Event) {
    if (!e.defaultPrevented && !listHasKey(e)) this.close(true);
  }
  protected close(focus: boolean) {
    if (!this.open()) return;
    this.open.set(false);
    if (focus) this.host.querySelector<HTMLElement>('.fbtn')?.focus();
  }
}
