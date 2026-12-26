import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import { Icon } from '../core/ui';
import { textHas } from '../core/text-match';

/** A staff ID as words: a long one (a generated ID) by its last four characters, as staff would read it out. */
export const staffIdWords = (id: string) => (id.length > 12 ? 'Staff ID ending ' + id.slice(-4).toUpperCase() : 'Staff ID ' + id);

/** One staff member the picker can offer: their staff ID, their name and, when known, a short line under it. */
export interface PersonChoice {
  id: string;
  name: string;
  note?: string;
}

/**
 * Owner (17 Dec 2026): "cant you just have like a dropdown here instead of just entering staff id … or something to be
 * just searchable". One search box for choosing a staff member by name, used wherever a person is added: type a few
 * letters and the matching staff show under it; click one, or use the arrow keys and Enter. Someone not on the list can
 * still be added by typing their whole staff ID.
 */
@Component({
  selector: 'app-person-pick',
  imports: [Icon],
  host: { '(focusout)': 'leave($event)' },
  template: `
    <div class="pbox">
      <app-icon name="search" [size]="16" />
      <input
        type="text"
        role="combobox"
        autocomplete="off"
        aria-autocomplete="list"
        [attr.id]="inputId() || null"
        [attr.aria-label]="inputId() ? null : label()"
        [attr.aria-expanded]="open()"
        [attr.aria-controls]="listId"
        [attr.aria-activedescendant]="open() && rows().length ? listId + '-' + active() : null"
        [placeholder]="placeholder()"
        [value]="q()"
        (input)="typed($any($event.target).value)"
        (focus)="open.set(true)"
        (click)="open.set(true)"
        (keydown)="key($event)"
      />
    </div>
    @if (open()) {
      <ul class="plist" role="listbox" [id]="listId" [attr.aria-label]="label()">
        @for (r of rows(); track r.id; let i = $index) {
          <li
            role="option"
            [id]="listId + '-' + i"
            [attr.aria-selected]="i === active()"
            [class.on]="i === active()"
            (mousedown)="$event.preventDefault()"
            (mouseenter)="active.set(i)"
            (click)="pick(r.id)"
          >
            <span class="pn">{{ r.name }}</span>
            @if (r.note) {
              <span class="pnote">{{ r.note }}</span>
            }
          </li>
        } @empty {
          <li class="pempty">{{ emptyText() }}</li>
        }
      </ul>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      flex: 1 1 14rem;
      min-width: 0;
    }
    .pbox {
      display: flex;
      align-items: center;
      gap: var(--s-2);
      min-height: var(--ctl);
      padding: 0 var(--s-3);
      border: 1px solid var(--muted);
      border-radius: var(--r-md);
      background: var(--white);
      color: var(--muted);
    }
    .pbox:focus-within {
      border-color: var(--brand);
      box-shadow: var(--focus-ring);
    }
    .pbox input {
      flex: 1;
      min-width: 0;
      min-height: var(--ctl-sm);
      padding: 0;
      border: 0;
      outline: 0;
      box-shadow: none;
      background: transparent;
      font: inherit;
      font-size: var(--fs-sm);
      color: var(--ink);
    }
    .plist {
      position: absolute;
      z-index: 30;
      top: calc(100% + var(--s-1));
      left: 0;
      right: 0;
      max-height: 16rem;
      overflow-y: auto;
      margin: 0;
      padding: var(--s-1);
      list-style: none;
      border: 1px solid var(--line);
      border-radius: var(--r-md);
      background: var(--white);
      box-shadow: var(--shadow);
    }
    .plist li {
      display: flex;
      flex-direction: column;
      gap: var(--s-0);
      padding: var(--s-2) var(--s-3);
      border-radius: var(--r-sm);
      cursor: pointer;
    }
    .plist li.on {
      background: var(--brand-50);
    }
    .pn {
      font-size: var(--fs-sm);
      color: var(--ink);
    }
    .plist li.on .pn {
      color: var(--brand-700);
      font-weight: 500;
    }
    .pnote {
      font-size: var(--fs-xs);
      color: var(--muted);
    }
    .plist li.pempty {
      cursor: default;
      font-size: var(--fs-sm);
      color: var(--muted);
    }
  `,
})
export class PersonPick {
  /** Everyone who may be chosen. */
  readonly choices = input<readonly PersonChoice[]>([]);
  /** Staff IDs already chosen: not offered again. */
  readonly exclude = input<readonly (string | null | undefined)[]>([]);
  readonly placeholder = input('Search by name or enter a staff ID');
  /** What the box is for, read out by screen readers when there is no visible label (`inputId`). */
  readonly label = input('Find a staff member');
  readonly loading = input(false);
  /** The id of the text box, for a `<label for>` beside it. */
  readonly inputId = input('');
  /** The staff ID chosen. */
  readonly picked = output<string>();

  private static count = 0;
  protected readonly listId = 'ppick-' + ++PersonPick.count;
  protected readonly q = signal('');
  readonly open = signal(false);
  protected readonly active = signal(0);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The staff whose name (or ID) has every typed word, A to Z, not counting those already chosen. */
  readonly shown = computed(() => {
    const words = this.q().split(/\s+/).filter(Boolean),
      taken = new Set(this.exclude().filter(Boolean)),
      names = new Map<string, number>();
    for (const c of this.choices()) names.set(c.name, (names.get(c.name) ?? 0) + 1);
    // Two staff with the same name are told apart by their staff ID.
    return this.choices()
      .map((c) => ((names.get(c.name) ?? 0) > 1 ? { ...c, note: (c.note ? c.note + ' · ' : '') + staffIdWords(c.id) } : c))
      .filter((c) => !taken.has(c.id))
      .filter((c) => words.every((w) => textHas(c.name + ' ' + (c.note ?? '') + ' ' + c.id, w)))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 50);
  });
  /** A whole staff ID typed for someone not on the list: offered as its own line when no name matches. */
  readonly typedId = computed(() => {
    // While the names are still coming, a surname is not a staff ID (25 Dec 2026): "Loading staff…" shows instead.
    if (this.loading()) return '';
    const t = this.q().trim();
    return t && !/\s/.test(t) && !this.shown().length && !this.exclude().includes(t) ? t : '';
  });
  readonly rows = computed<PersonChoice[]>(() => [
    ...this.shown(),
    ...(this.typedId()
      ? [{ id: this.typedId(), name: 'Add staff ID “' + this.typedId() + '”', note: 'Not on the list: added by their ID' }]
      : []),
  ]);
  protected emptyText() {
    if (this.loading()) return 'Loading staff…';
    const t = this.q().trim();
    return t ? 'No staff match “' + t + '”.' : 'Type a name or a staff ID.';
  }
  protected typed(value: string) {
    this.q.set(value);
    this.active.set(0);
    this.open.set(true);
  }
  pick(id: string) {
    if (!id) return;
    this.picked.emit(id);
    this.q.set('');
    this.active.set(0);
    this.open.set(false);
  }
  protected key(e: KeyboardEvent) {
    const n = this.rows().length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.open()) return this.open.set(true);
      if (n) this.active.set((this.active() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = this.open() ? this.rows()[this.active()] : undefined;
      if (row) this.pick(row.id);
    } else if (e.key === 'Escape' && this.open()) {
      e.preventDefault();
      e.stopPropagation();
      this.open.set(false);
    }
  }
  protected leave(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (!to || !this.host.nativeElement.contains(to)) this.open.set(false);
  }
}
