import { Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RView } from '../../core/centre-readiness-api';
import { plural } from '../../core/overview';

/** Families listed before "Show all": the center page stays about one scroll. */
export const SHOWN = 6;

/** "Liza" for "Liza Manalo" in the Manalo family: the family's name is already the row's heading. */
export function givenName(full: string, family: string): string {
  const last = family.replace(/\s+family$/i, '').trim();
  const name = full.trim();
  return last && name.toLowerCase().endsWith(' ' + last.toLowerCase()) ? name.slice(0, -last.length).trim() : name;
}
/** "Teodoro", "Teodoro and Liza", "Teodoro, Liza and Consolacion". */
export function nameList(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

/** The families inside a center by name, each with its people here, their rooms and who can still be checked in. */
export function familiesInside(v: RView | null) {
  const named = new Map((v?.families_inside ?? []).map((f) => [f.aggregate_id, f])),
    rooms = new Map((v?.basis?.rooms ?? []).map((r) => [r.room_id, r.name])),
    groups = new Map<string, { labels: string[]; rooms: Set<string> }>();
  for (const p of v?.basis?.present ?? []) {
    const g = groups.get(p.aggregate_id) ?? { labels: [], rooms: new Set<string>() };
    g.labels.push(p.label);
    g.rooms.add(rooms.get(p.room_id) ?? 'Room');
    groups.set(p.aggregate_id, g);
  }
  return [...groups]
    .map(([id, g]) => {
      const f = named.get(id),
        name = f?.family_name ?? g.labels[0],
        given = g.labels.map((l) => givenName(l, name));
      return {
        id,
        name,
        who: given.length > 4 ? given[0] + ' and ' + (given.length - 1) + ' others' : given.join(', '),
        rooms: [...g.rooms].join(', '),
        here: given.length,
        members: f?.members ?? null,
        missing: (f?.not_checked_in ?? []).map((n) => givenName(n, name)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Who is inside a center, one row per family with its room and Check out (Kim, 16 Dec 2026). */
@Component({
  selector: 'app-centre-inside',
  imports: [RouterLink],
  template: `
    <h2 id="ci-h">Who is inside <span class="fine">· {{ plural(families().length, 'family', 'families') }}, {{ plural(people(), 'person', 'people') }}</span></h2>
    @if (families().length) {
      <ul>
        @for (f of shown(); track f.id) {
          <li>
            <span class="avatar tone-brand-soft" aria-hidden="true">{{ f.name.charAt(0) }}</span>
            <span class="t"><b>{{ f.name }}</b><span>{{ f.who }}</span></span>
            <span class="fine room">{{ f.rooms }}</span>
            @if (canCheckOut()) { <a class="btn small" [routerLink]="['/sakuna/evacuee-monitoring/checkout', f.id]" [attr.aria-label]="'Check out ' + f.name">Check out</a> }
          </li>
        }
      </ul>
      @if (families().length > limit && !all()) { <button type="button" class="more" (click)="all.set(true)">Show all {{ families().length }} families</button> }
    } @else {
      <!-- Test matrix B2.17: a center not set up or approved yet has no list for anyone; only a missing read is about access. -->
      <p class="empty">{{ emptyText() }}</p>
    }
  `,
  styles: `
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .fine { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) 0; border-top: 1px solid var(--line); }
    li:first-child { border-top: 0; padding-top: 0; }
    .t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); overflow-wrap: anywhere; }
    .t b { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .t span { font-size: var(--fs-sm); color: var(--muted); }
    .btn { flex: none; }
    .more { align-self: flex-start; min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .empty { flex: 1; display: grid; place-items: center; margin: 0; padding: var(--s-4); border-radius: var(--r-md); background: var(--brand-wash); font-size: var(--fs-sm); color: var(--muted); text-align: center; }
    @media (max-width: 600px) { li { flex-wrap: wrap; } .t { flex-basis: 60%; } }
  `,
})
export class CentreInside {
  readonly view = input<RView | null>(null);
  readonly canCheckOut = input(false);
  protected readonly plural = plural;
  protected readonly limit = SHOWN;
  protected readonly all = signal(false);
  readonly people = computed(() => this.view()?.basis?.present.length ?? 0);
  /** Why the list is empty: no one inside, a center not set up yet, or no access to the private list. */
  readonly emptyText = computed(() => {
    const v = this.view();
    if (v?.basis) return 'No one is inside. Families show here once they are checked in.';
    if (!v || v.applicability.reasons.includes('READINESS_PRIVATE_REQUIRED'))
      return 'The list of people inside needs center readiness access with private details.';
    return 'No one is inside. Families can be checked in once its rooms are set up and its readiness is approved.';
  });
  readonly families = computed(() => familiesInside(this.view()));
  protected readonly shown = computed(() => (this.all() ? this.families() : this.families().slice(0, SHOWN)));
}
