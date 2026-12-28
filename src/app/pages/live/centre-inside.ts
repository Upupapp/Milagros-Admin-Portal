import { Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RTotals, RView } from '../../core/centre-readiness-api';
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

/**
 * The server's reasons at a center that never took anyone in: not set up, or never approved. Any other reason without a
 * list or a saved count says nothing about who is inside.
 */
const NONE_YET = [
  'EXPLICIT_MDRRMO_APPROVAL_REQUIRED',
  'READINESS_CONFIGURATION_REQUIRED',
  'READINESS_MANAGED_REQUIRED',
  'READINESS_SOURCE_CHANGED',
];

/** Who is inside a center, one row per family with its room and Check out (Kim, 16 Dec 2026). */
@Component({
  selector: 'app-centre-inside',
  imports: [RouterLink],
  template: `
    <h2 id="ci-h">Who is inside @if (figures(); as k) { <span class="fine">· {{ plural(k.families, 'family', 'families') }}, {{ plural(k.people, 'person', 'people') }}</span> }</h2>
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
      <div class="foot">
        @if (families().length > limit && !all()) { <button type="button" class="more" (click)="all.set(true)">Show all {{ families().length }} families</button> }
        @if (canOpenList()) { <a class="btn small" routerLink="/sakuna/evacuee-monitoring" [queryParams]="{ center: centre(), status: 'inside' }">Open the list in Evacuees</a> }
      </div>
    } @else {
      <!-- Test matrix B2.17: a center not set up or approved yet has no list for anyone; only a missing read is about access. -->
      <div class="empty">
        <p>{{ emptyText() }}</p>
        <!-- EC-2 (25 Dec 2026): people are inside but their names can't be read here: the page that has them, and the fix. -->
        @if (savedInside() && (canOpenList() || (fixInSetup() && canOpenSetup()))) {
          <span class="acts">
            @if (canOpenList()) { <a class="btn small" routerLink="/sakuna/evacuee-monitoring" [queryParams]="{ center: centre(), status: 'inside' }">See them in Evacuees</a> }
            @if (fixInSetup() && canOpenSetup()) { <button type="button" class="btn small" (click)="openSetup.emit()">Open Setup</button> }
          </span>
        }
      </div>
    }
  `,
  styles: `
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .fine { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    /* 28 Dec 2026: each family is a tile, and the tiles share the height of the card beside this one. */
    ul { flex: 1; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    li { flex: 1 1 auto; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    .t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); overflow-wrap: anywhere; }
    .t b { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .t span { font-size: var(--fs-sm); color: var(--muted); }
    /* The room starts at the middle of the row, not against the button: one family alone left half of the card empty. */
    .room { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .btn { flex: none; }
    .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); }
    .foot:empty { display: none; }
    .foot > .btn { margin-left: auto; }
    .more { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-md); background: var(--brand-wash); font-size: var(--fs-sm); color: var(--muted); text-align: center; }
    .empty p { margin: 0; }
    .acts { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-2); }
    @media (max-width: 600px) { li { flex-wrap: wrap; } .t { flex-basis: 60%; } .room { flex: 1 1 60%; } }
  `,
})
export class CentreInside {
  readonly view = input<RView | null>(null);
  /** The center's id, for the way to its families in Evacuees. */
  readonly centre = input('');
  readonly canCheckOut = input(false);
  /** This person can open Evacuees, where the families inside are listed by name. */
  readonly canOpenList = input(false);
  /** This person can open the center's Setup, which brings the names back. */
  readonly canOpenSetup = input(false);
  readonly openSetup = output<void>();
  protected readonly plural = plural;
  protected readonly limit = SHOWN;
  protected readonly all = signal(false);
  readonly people = computed(() => this.view()?.basis?.present.length ?? 0);
  /**
   * EC-2 (25 Dec 2026): the count saved with the last check-in or check-out, when the list of names can't be read. After
   * a new phone number in the profile this card said "0 families, 0 people. No one is inside" with 60 people inside.
   */
  readonly saved = computed<RTotals | null>(() => {
    const v = this.view();
    return !v || v.basis ? null : (v.counter?.counts ?? null);
  });
  protected readonly savedInside = computed(() => (this.saved()?.present ?? 0) > 0);
  private readonly reasons = computed(() => {
    const v = this.view();
    return !v || v.basis ? [] : v.applicability.reasons;
  });
  private readonly withheld = computed(() => this.reasons().includes('READINESS_PRIVATE_REQUIRED'));
  /** The names come back once something is put right in Setup: the link to the profile, or a room taken out of use. */
  protected readonly fixInSetup = computed(() =>
    this.reasons().some((r) => r === 'READINESS_SOURCE_CHANGED' || r === 'READINESS_ROOM_UNAVAILABLE'),
  );
  /** Neither the list nor a count could be read, and the reason doesn't say that no one is inside. */
  private readonly unread = computed(() => !this.saved() && this.reasons().some((r) => !NONE_YET.includes(r)));
  /** The figures beside the heading, from the list or the saved count; none while they load or can't be known. */
  protected readonly figures = computed(() => {
    const v = this.view(),
      k = this.saved();
    if (v?.basis) return { families: this.families().length, people: this.people() };
    if (k) return { families: k.present_families, people: k.present };
    return !v || this.unread() ? null : { families: 0, people: 0 };
  });
  /** Why the list is empty: no one inside, a center not set up yet, no access to the private list, or a list that can't be read. */
  readonly emptyText = computed(() => {
    const v = this.view(),
      n = this.saved()?.present ?? 0;
    if (!v) return 'Loading…';
    if (v.basis) return 'No one is inside. Families show here once they are checked in.';
    if (this.withheld()) return 'The list of people inside needs center readiness access with private details.';
    if (n) return plural(n, 'person is', 'people are') + ' inside, by the saved count. ' + this.whyNoNames(n === 1);
    if (this.unread()) return 'Who is inside can’t be shown just now: some records of this center have to be checked first.';
    return 'No one is inside. Families can be checked in once its rooms are set up and its readiness is approved.';
  });
  private whyNoNames(one: boolean) {
    const names = one ? 'The name' : 'Their names';
    if (this.reasons().includes('READINESS_SOURCE_CHANGED'))
      return names + (one ? ' shows' : ' show') + ' here again once Setup is linked to the new profile.';
    if (this.reasons().includes('READINESS_ROOM_UNAVAILABLE'))
      return (
        names +
        ' can’t be shown just now: someone is in, or on the way to, a room that was taken out of use. Put that room back in use in Setup, or check them out in Evacuees.'
      );
    return names + ' can’t be shown just now: some records of this center have to be checked first.';
  }
  readonly families = computed(() => familiesInside(this.view()));
  protected readonly shown = computed(() => (this.all() ? this.families() : this.families().slice(0, SHOWN)));
}
