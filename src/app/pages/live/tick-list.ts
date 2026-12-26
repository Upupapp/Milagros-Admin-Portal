import { Component, computed, input, linkedSignal, output, signal, untracked } from '@angular/core';

export interface TickItem {
  id: string;
  name: string;
}

/**
 * Names to tick: offices, warehouses, receiving centers, disasters, barangays (owner's polish of Administration, 26 Dec 2026).
 * What was ticked when the list opened stands first, so nobody has to look for it. The list never slides in a box of its own;
 * on a phone the long rest waits behind one button that says how many there are (W71).
 */
@Component({
  selector: 'app-tick-list',
  template: `
    <fieldset [disabled]="off()">
      <legend>{{ label() }}@if (hint()) { <small>{{ hint() }}</small> }</legend>
      @if (all().length) {
        <div class="ticks" [class.whole]="whole()" [class.narrow]="narrow()">
          @for (o of all(); track o.id) {
            <label class="tk"><input type="checkbox" [checked]="chosen().includes(o.id)" (change)="tick.emit(o.id)" /><span>{{ o.name }}</span></label>
          }
        </div>
        @if (all().length > few && !whole()) {
          <button type="button" class="rest" (click)="whole.set(true)">Show all {{ all().length }}</button>
        }
      } @else { <p class="none">{{ empty() }}</p> }
    </fieldset>
  `,
  styles: `
    :host { display: block; min-width: 0; container-type: inline-size; }
    fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: var(--s-1); font-size: var(--fs-sm); font-weight: 500; }
    small { margin-left: var(--s-2); font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    .ticks { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr)); gap: 0 var(--s-4); }
    .ticks.narrow { grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr)); }
    .tk { display: flex; align-items: flex-start; gap: var(--s-2); min-height: var(--ctl-sm); padding: var(--s-1) 0; font-size: var(--fs-md); cursor: pointer; }
    .tk:has(input:disabled) { cursor: default; }
    .tk span { min-width: 0; overflow-wrap: anywhere; }
    input { flex: none; width: 18px; height: 18px; min-height: 0; margin: var(--s-0) 0 0; accent-color: var(--brand); }
    .rest { display: none; min-height: var(--ctl); padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; cursor: pointer; }
    .none { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    @container (max-width: 40rem) {
      .ticks:not(.whole) .tk:nth-child(n + 9) { display: none; }
      .rest { display: inline-flex; align-items: center; }
    }
  `,
})
export class TickList {
  readonly label = input.required<string>();
  /** One short line beside the title: what a tick means here. */
  readonly hint = input('');
  readonly items = input.required<readonly TickItem[]>();
  readonly chosen = input.required<readonly string[]>();
  /** The name of something ticked that isn't in the list any more, so it can still be unticked. */
  readonly unlisted = input('One that is no longer listed');
  /** What stands here when there is nothing to tick. */
  readonly empty = input('Nothing to choose from yet.');
  /** Short names (barangays): more of them beside each other. */
  readonly narrow = input(false);
  readonly off = input(false);
  readonly tick = output<string>();

  /** On a phone this many are in sight at first (the style above counts to the same number). */
  protected readonly few = 8;
  protected readonly whole = signal(false);
  /** What was ticked when these names arrived: a tick doesn't make its name jump away under the finger. */
  private readonly first = linkedSignal({
    source: () =>
      this.items()
        .map((o) => o.id)
        .join(),
    computation: () => untracked(this.chosen),
  });
  protected readonly all = computed<TickItem[]>(() => {
    const items = this.items(),
      first = this.first(),
      lost = [...new Set([...first, ...this.chosen()])].filter((id) => !items.some((o) => o.id === id));
    return [
      ...items.filter((o) => first.includes(o.id)),
      ...lost.map((id) => ({ id, name: this.unlisted() })),
      ...items.filter((o) => !first.includes(o.id)),
    ];
  });
}
