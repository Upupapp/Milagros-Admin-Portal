import { Component, DestroyRef, computed, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, type TabGrant } from '../../core/access';
import { describeError } from '../../core/api-client';
import { contactActionWords, contactActions } from '../../core/contacts-access';
import {
  CoordinationApi,
  CoordinationAssignment,
  CoordinationChoice,
  CoordinationScope,
  emptyCoordinationScope,
} from '../../core/coordination-api';
import { OfficeAccessApi, readsDirectory } from '../../core/office-access-api';
import { listed } from '../../core/office-needs';
import { isRefused } from '../../core/refused-read';
import { SavePart, onTop, sameIds } from './person-save';
import { PERSON_PATH } from './person-tabs';
import { TickList } from './tick-list';

/** What the page around it knows, asked each time. */
export interface ContactsSource {
  who(): { person_id: string; super_admin: boolean } | null;
  /** What they can open, as it is ticked now. */
  ticked(): Readonly<Record<string, TabGrant>>;
}

const LISTS = ['office_ids', 'barangay_ids', 'event_ids', 'centre_ids'] as const;
type TickedList = 'office_ids' | 'barangay_ids' | 'event_ids';
const ticksIn = (s: CoordinationScope) => LISTS.reduce((n, k) => n + s[k].length, 0);
const sameArea = (a: CoordinationScope | null, b: CoordinationScope | null) =>
  a === b || (!!a && !!b && a.lgu === b.lgu && LISTS.every((k) => sameIds(a[k], b[k])));

/**
 * Which emergency contacts one person sees (P29, 26 Dec 2026). Only the Super Admin, signed in as themselves, changes it (the
 * server's rule); anyone else reads it. Every read of it stands in the audit log, so it is read when its tab opens, not
 * before. Use it in a field of the page (it injects).
 */
export class PersonContacts {
  private readonly api = inject(CoordinationApi);
  private readonly refsApi = inject(OfficeAccessApi);
  private readonly access = inject(AccessService);

  readonly state = signal<'none' | 'reading' | 'ok' | 'failed' | 'denied'>('none');
  readonly problem = signal('');
  readonly saved = signal<CoordinationAssignment | null>(null);
  /** What was chosen here; null while nothing was. */
  readonly mine = signal<CoordinationScope | null>(null);
  readonly offices = signal<readonly CoordinationChoice[]>([]);
  readonly barangays = signal<readonly CoordinationChoice[]>([]);
  readonly disasters = signal<readonly CoordinationChoice[]>([]);
  readonly names = signal<'none' | 'reading' | 'ok' | 'failed'>('none');
  /** The ticks there were when "All contacts" was pressed: pressed by mistake, they come back. */
  private before: CoordinationScope | null = null;
  private epoch = 0;
  private controller = new AbortController();

  constructor(private readonly src: ContactsSource) {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller.abort();
    });
  }

  readonly may = computed(() => {
    const who = this.src.who();
    return !!who && !who.super_admin && !!this.access.signedIn()?.superAdmin && !this.access.viewingAs();
  });
  /** What they can do in the directory, as it is ticked now. */
  readonly actions = computed(() => contactActions(this.src.ticked()));
  readonly want = computed(() => this.mine() ?? this.saved()?.scope ?? null);
  /** Only some contacts, not all of them. */
  readonly limited = computed(() => {
    const s = this.want();
    return !!s && (!s.lgu || ticksIn(s) > 0);
  });
  readonly changed = computed(() => {
    const m = this.mine(),
      was = this.saved()?.scope ?? null;
    // "Only the ones I tick" with nothing ticked is still nothing, for someone who has none yet.
    return this.state() === 'ok' && !!m && !sameArea(m, was) && (!!was || m.lgu || ticksIn(m) > 0);
  });
  readonly waits = computed(() => (this.changed() ? 'emergency contacts' : ''));
  readonly lines = computed(() =>
    this.changed() ? [`They see ${this.words(this.want())} (until now ${this.words(this.saved()?.scope ?? null)})`] : [],
  );
  /** Why it can't be saved like this: the server takes a limited choice only with an office. */
  readonly off = computed(() => {
    const s = this.want();
    return this.changed() && s && !s.lgu && !s.office_ids.length ? 'Emergency contacts: tick at least one office first.' : '';
  });
  /** They open the directory and see nobody in it. Known only once this was read. */
  readonly empty = computed(() => this.state() === 'ok' && !this.want() && this.actions().includes('View'));

  /** "contacts of MDRRMO, in Tawad": a name that isn't known is counted, never shown as a code. */
  words(s: CoordinationScope | null): string {
    if (!s) return 'no contacts yet';
    if (s.lgu && !ticksIn(s)) return 'all contacts in the LGU';
    const say = (ids: readonly string[], from: readonly CoordinationChoice[], one: string, many: string) => {
      if (ids.length > 1 && from.length && from.every((x) => ids.includes(x.id))) return 'every ' + one;
      const names = ids.flatMap((id) => from.find((x) => x.id === id)?.name || []);
      return names.length === ids.length && names.length < 5 ? listed(names) : `${ids.length} ${ids.length === 1 ? one : many}`;
    };
    return [
      'contacts' + (s.office_ids.length ? ' of ' + say(s.office_ids, this.offices(), 'office', 'offices') : ''),
      s.barangay_ids.length
        ? 'in ' + say(s.barangay_ids, this.barangays(), 'barangay', 'barangays')
        : s.lgu
          ? ''
          : 'for the whole municipality only',
      s.event_ids.length ? 'for ' + say(s.event_ids, this.disasters(), 'disaster', 'disasters') : '',
    ]
      .filter(Boolean)
      .join(', ');
  }

  // Reading.
  async read(): Promise<void> {
    const who = untracked(() => this.src.who());
    if (!who || who.super_admin || ['reading', 'ok'].includes(untracked(this.state))) return;
    const epoch = this.epoch;
    this.state.set('reading');
    void this.readNames();
    try {
      const a = await this.api.assignment(who.person_id, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.saved.set(a);
      this.state.set('ok');
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.problem.set(describeError(e));
      this.state.set(isRefused(e) ? 'denied' : 'failed');
    }
  }
  /** The offices, barangays and disasters by name. */
  async readNames(): Promise<void> {
    if (['reading', 'ok'].includes(untracked(this.names))) return;
    const epoch = this.epoch,
      signal = this.controller.signal;
    this.names.set('reading');
    const [refs, places] = await Promise.all([
      this.choices(signal),
      this.api.barangays(signal).then(
        (r) => r.items,
        () => null,
      ),
    ]);
    if (epoch !== this.epoch) return;
    if (refs) {
      this.offices.set(refs.offices);
      this.disasters.set(refs.events);
    }
    if (places) this.barangays.set([...places].sort((a, b) => a.name.localeCompare(b.name)));
    this.names.set(refs?.whole && places ? 'ok' : 'failed');
  }
  /** From the directory itself, else from the lists the Offices tab reads. */
  private async choices(signal: AbortSignal) {
    const me = untracked(() => this.access.current()),
      own = readsDirectory(me) ? await this.api.context(signal).catch(() => null) : null;
    if (own?.choices) return { ...own.choices, whole: true };
    const refs = await this.refsApi.references(signal, me).catch(() => null);
    return refs && { ...refs, whole: !refs.missing.includes('offices') && !refs.missing.includes('events') };
  }

  // Choosing.
  private put(s: CoordinationScope) {
    if (this.may()) this.mine.set(sameArea(s, this.saved()?.scope ?? null) ? null : s);
  }
  choose(all: boolean) {
    const now = this.want() ?? emptyCoordinationScope();
    if (!all) return this.put(this.before ?? { ...now, lgu: false });
    if (this.limited()) this.before = now;
    this.put({ ...emptyCoordinationScope(), lgu: true });
  }
  tick(list: TickedList, id: string) {
    const s = this.want() ?? emptyCoordinationScope();
    this.put({ ...s, [list]: s[list].includes(id) ? s[list].filter((x) => x !== id) : [...s[list], id].sort() });
  }

  /** Someone else, or the same person read again. */
  start() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    if (this.names() !== 'ok') this.names.set('none');
    this.state.set('none');
    this.saved.set(null);
    this.discard();
  }
  discard() {
    this.mine.set(null);
    this.before = null;
  }

  /** To save with `savePart`. */
  part(): SavePart {
    const who = this.src.who()!,
      base = this.saved()!,
      sent = this.want()!;
    const done = (a: CoordinationAssignment) => {
      this.saved.set(a);
      this.discard();
    };
    return {
      send: async () => done(await this.api.assign(who.person_id, { ...sent, expected_version: base.version })),
      look: async () => {
        const now = await this.api.assignment(who.person_id, this.controller.signal);
        if (sameArea(now.scope, sent)) {
          done(now);
          return 'saved';
        }
        this.saved.set(now);
        if (now.version === base.version) return 'same';
        const was = base.scope ?? emptyCoordinationScope(),
          is = now.scope ?? emptyCoordinationScope();
        // All contacts against some of them: nothing to put on top of each other, so what was chosen here counts.
        if (sent.lgu === was.lgu && is.lgu === was.lgu)
          this.mine.set({
            lgu: sent.lgu,
            office_ids: onTop(is.office_ids, was.office_ids, sent.office_ids),
            barangay_ids: onTop(is.barangay_ids, was.barangay_ids, sent.barangay_ids),
            event_ids: onTop(is.event_ids, was.event_ids, sent.event_ids),
            centre_ids: is.centre_ids,
          });
        return 'other';
      },
      others: () =>
        `Someone else changed their emergency contacts meanwhile (now ${this.words(this.saved()?.scope ?? null)}). What you chose is still here. Look at it, then press Save again.`,
    };
  }
}

/** The Emergency contacts tab of one staff member. */
@Component({
  selector: 'app-person-contacts',
  imports: [RouterLink, TickList],
  template: `
    <section class="card" aria-labelledby="pc-h">
      <h2 id="pc-h" class="sr-only">Emergency contacts</h2>
      @if (store().actions().includes('View')) {
        <p><b>What {{ self() ? 'you' : 'they' }} can do there:</b> {{ can() }}.</p>
      } @else {
        <p>{{ self() ? "You can't" : "They can't" }} open Emergency contacts yet, so what is set here doesn't count until then.@if (store().may()) { Tick it first under <a [routerLink]="path" [queryParams]="{ person: person() }" [replaceUrl]="true">What they can do</a>.}</p>
      }
      @switch (store().state()) {
        @case ('ok') {
          @if (store().may()) {
            @if (!store().want() && store().actions().includes('View')) { <p class="none">They see no contacts yet. Choose which ones.</p> }
            <div class="mode" role="radiogroup" aria-label="Which contacts they see">
              <label class="opt">
                <input type="radio" name="pc-which" [checked]="!!store().want() && !store().limited()" [disabled]="busy()" (change)="store().choose(true)" />
                <span><b>All contacts</b><small>Every office and barangay in the LGU.</small></span>
              </label>
              <label class="opt">
                <input type="radio" name="pc-which" [checked]="store().limited()" [disabled]="busy()" (change)="store().choose(false)" />
                <span><b>Only the offices and barangays I tick</b><small>Tick at least one office.</small></span>
              </label>
            </div>
            @if (store().limited()) {
              @if (store().names() === 'reading') { <p class="quiet" role="status">Reading the offices and barangays…</p> }
              @else {
                @if (store().names() === 'failed') { <p class="bad">Some of these names couldn't be read. <button type="button" class="btn small" (click)="store().readNames()">Try again</button></p> }
                <app-tick-list label="Offices" hint="Only contacts of the ticked offices." [items]="store().offices()" [chosen]="area().office_ids" [unlisted]="lost('An office')" empty="No offices to choose from yet." [off]="busy()" (tick)="store().tick('office_ids', $event)" />
                <app-tick-list label="Barangays" [hint]="area().lgu ? 'None ticked: any barangay.' : 'None ticked: only contacts for the whole municipality.'" [items]="store().barangays()" [chosen]="area().barangay_ids" [unlisted]="lost('A barangay')" empty="No barangays to choose from." [narrow]="true" [off]="busy()" (tick)="store().tick('barangay_ids', $event)" />
                @if (store().disasters().length || area().event_ids.length) {
                  <app-tick-list label="Disasters" [hint]="area().lgu ? 'None ticked: any disaster.' : 'None ticked: only contacts that are not for one disaster.'" [items]="store().disasters()" [chosen]="area().event_ids" [unlisted]="lost('A disaster')" [off]="busy()" (tick)="store().tick('event_ids', $event)" />
                }
              }
            }
          } @else {
            <p><b>Which contacts {{ self() ? 'you' : 'they' }} see:</b> {{ store().words(store().want()) }}.</p>
            <p class="quiet">Only the Super Admin, signed in as themselves, can change which contacts someone sees.</p>
          }
        }
        @case ('denied') { <p class="quiet">You can't see here which contacts they see. Ask the Super Admin.</p> }
        @case ('failed') { <p class="bad">Which contacts they see couldn't be read. {{ store().problem() }} <button type="button" class="btn small" (click)="store().read()">Try again</button></p> }
        @default { <p class="quiet" role="status">Reading which contacts they see…</p> }
      }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; container-type: inline-size; }
    .card { display: flex; flex-direction: column; gap: var(--s-3); }
    p { margin: 0; }
    b { font-weight: 500; }
    a { color: var(--brand-700); font-weight: 500; }
    .none { color: var(--gold-800); }
    .quiet { font-size: var(--fs-sm); color: var(--muted); }
    .bad { font-size: var(--fs-sm); color: var(--rose); }
    .mode { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
    .opt { display: flex; align-items: flex-start; gap: var(--s-2); min-height: var(--ctl); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); cursor: pointer; }
    .opt:has(input:checked) { border-color: var(--brand); background: var(--brand-wash); }
    .opt input { flex: none; width: 18px; height: 18px; min-height: 0; margin: var(--s-0) 0 0; accent-color: var(--brand); }
    .opt span { display: flex; flex-direction: column; min-width: 0; }
    small { font-size: var(--fs-sm); color: var(--muted); }
    @container (max-width: 40rem) {
      .mode { grid-template-columns: minmax(0, 1fr); }
    }
  `,
})
export class PersonContactsView {
  readonly store = input.required<PersonContacts>();
  /** The staff member's own id, for the way to What they can do. */
  readonly person = input('');
  readonly busy = input(false);
  readonly self = input(false);
  protected readonly path = PERSON_PATH;
  protected readonly can = computed(() => contactActionWords(this.store().actions()));
  protected readonly area = computed(() => this.store().want() ?? emptyCoordinationScope());
  protected lost = (what: string) =>
    what + (this.store().names() === 'failed' ? " whose name couldn't be read" : ' that is no longer listed');
}
