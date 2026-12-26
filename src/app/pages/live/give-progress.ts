import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RoleGiving } from '../../core/role-give';
import { people, someNames } from '../../core/role-rules';

/**
 * How far giving a role to several people has got, and afterwards who has it, who doesn't and why, and what is left to do by
 * hand (R4, R5, R15, 26 Dec 2026). It shows the `RoleGiving` of the page or the box around it.
 */
@Component({
  selector: 'app-give-progress',
  imports: [RouterLink],
  template: `
    @if (g.rows().length) {
      <div class="prog" [attr.aria-busy]="g.busy()">
        <p class="now" role="status">{{ line() }}</p>
        @if (g.busy()) {
          <span class="track" aria-hidden="true"><span [style.width.%]="share()"></span></span>
          @if (g.pause()) { <p>Only so many changes go out in a minute. It goes on by itself in {{ g.pause() }} {{ g.pause() === 1 ? 'second' : 'seconds' }}.</p> }
          <div class="acts"><button type="button" class="btn small" (click)="g.stop()">Stop after this one</button></div>
        } @else {
          @if (g.stopped()) { <p class="warn">{{ g.stopped() }}</p> }
          @if (open().length) {
            <ul aria-label="What is left to do">
              @for (r of open(); track r.id) { <li><a [routerLink]="['/access/admin-users']" [queryParams]="{ person: r.id }">{{ r.name }}</a><span>{{ r.words }}</span></li> }
            </ul>
          }
          @if (!bare()) {
            <div class="acts">
              @if (g.left().length) { <button type="button" class="btn primary" (click)="g.goOn()">{{ goOnText() }}</button> }
              <button type="button" class="btn" (click)="done.emit()">Close</button>
            </div>
          }
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .prog { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border: 1px solid var(--brand-200); border-radius: var(--r-md); background: var(--brand-wash); font-size: var(--fs-sm); }
    p { margin: 0; overflow-wrap: anywhere; }
    .now { font-weight: 500; color: var(--ink); font-size: var(--fs-md); }
    .warn { color: var(--gold-800); }
    .track { display: block; height: var(--s-2); border-radius: var(--r-pill); background: var(--white); overflow: hidden; }
    .track > span { display: block; height: 100%; border-radius: inherit; background: var(--brand); transition: width 200ms ease; }
    @media (prefers-reduced-motion: reduce) { .track > span { transition: none; } }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    li { display: flex; flex-wrap: wrap; gap: 0 var(--s-3); padding-top: var(--s-2); border-top: 1px solid var(--line); }
    li a { flex: 0 1 12rem; color: var(--brand-700); font-weight: 500; }
    li span { flex: 1 1 16rem; color: var(--slate); overflow-wrap: anywhere; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    /* Everybody has it: Close stands at the end of that line, not under it in an empty box (26 Dec 2026). */
    .prog:has(> .now + .acts) { flex-flow: row wrap; align-items: center; } .now:has(+ .acts) { flex: 1 1 12rem; }
  `,
})
export class GiveProgress {
  protected readonly g = inject(RoleGiving);
  /** The role they get, by its name. */
  readonly role = input.required<string>();
  /** "Giving it to" or "Moving": with the person's name behind it. */
  readonly doing = input('Giving it to');
  /** Inside a box that has buttons of its own. */
  readonly bare = input(false);
  /** Read and done: the page puts it away. */
  readonly done = output<void>();

  protected readonly share = computed(() => (this.g.done() / Math.max(1, this.g.rows().length)) * 100);
  /** Everyone something has to be said about: not given, not sure, or something left to do for them. */
  protected readonly open = computed(() => this.g.rows().filter((r) => r.words && r.state !== 'waiting' && r.state !== 'now'));
  protected readonly line = computed(() => {
    const rows = this.g.rows(),
      n = rows.length,
      now = rows[this.g.at() - 1];
    if (this.g.busy()) return now ? `${this.doing()} ${now.name} (${this.g.at()} of ${n})` : `${this.g.done()} of ${n} done`;
    const have = rows.filter((r) => r.state === 'done').map((r) => r.name);
    if (!have.length)
      return n === 1 ? `${rows[0].name} doesn't have the role ${this.role()} yet.` : `None of the ${n} has the role ${this.role()} yet.`;
    return `${someNames(have)} ${have.length === 1 ? 'has' : 'have'} the role ${this.role()} now.${have.length < n ? ` ${people(n - have.length)} of the ${n} ${n - have.length === 1 ? "doesn't" : "don't"}.` : ''}`;
  });
  protected readonly goOnText = computed(() => {
    const left = this.g.left(),
      n = left.length;
    return left.some((r) => r.state === 'waiting')
      ? `Go on with the other ${n === 1 ? 'one' : n}`
      : n === 1
        ? `Try ${left[0].name} again`
        : `Try those ${n} again`;
  });
}
