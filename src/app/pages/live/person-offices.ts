import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { AccessService, type TabGrant } from '../../core/access';
import { describeError } from '../../core/api-client';
import { num } from '../../core/money';
import {
  AssignmentDraft,
  DOMAINS,
  DomainSpec,
  Holding,
  OfficeAccessApi,
  OfficeDomain,
  OfficeRefs,
  REF_LIMIT,
  Ref,
  domainSpec,
  hasFunction,
  noHolding,
} from '../../core/office-access-api';
import { RoleSetup, roleGives } from '../../core/office-fill';
import { OfficeNeedsApi, fillLine, listed } from '../../core/office-needs';
import { isRefused } from '../../core/refused-read';
import { SavePart, onTop, sameIds } from './person-save';
import { TickItem, TickList } from './tick-list';

type Tabs = Readonly<Record<string, TabGrant>>;

/** The staff member whose offices these are. */
export interface OfficePerson {
  person_id: string;
  name: string;
  super_admin: boolean;
  disabled_at: string | null;
}
/** What the page around it knows. Asked each time, so a tick there counts here at once. */
export interface PersonSource {
  who(): OfficePerson | null;
  /** What they can open as it is saved, and as it is ticked now. */
  saved(): Tabs;
  ticked(): Tabs;
  /** Their role's offices; null while it isn't known. */
  role(): RoleSetup | null;
  /** Someone may change this person at all: not their own page, not while seeing the portal as someone else. */
  mayChange(): boolean;
}

/** One section's offices as they were last read. */
interface SectionRead {
  state: 'reading' | 'ok' | 'failed' | 'denied';
  held: Holding | null;
  offices: readonly Ref[];
  error?: unknown;
}
const READING: SectionRead = { state: 'reading', held: null, offices: [] };

/** `role`: what their role gives here; `list`: offices chosen one by one. */
export type OfficeChoice = 'role' | 'all' | 'list' | 'none';

/** One Sakuna section as it stands now, with what isn't saved yet. */
export interface OfficeRow {
  d: DomainSpec;
  state: SectionRead['state'];
  offices: readonly Ref[];
  /** They can open the section, as it is ticked now. */
  opens: boolean;
  /** The offices here can be changed. */
  may: boolean;
  saved: AssignmentDraft;
  want: AssignmentDraft;
  /** The offices their role gives here; none when it isn't known. */
  role: readonly string[];
  /** Their role is set to "No office" here on purpose. */
  roleNone: boolean;
  choice: OfficeChoice;
  changed: boolean;
}

/** Sample mode (local build): the places beside the three sample offices of `core/office-needs.ts`. */
const SAMPLE_PLACES: OfficeRefs = {
  offices: [],
  events: [{ id: 'sample-event-1', name: 'Sample disaster event' }],
  centres: [{ id: 'sample-centre-1', name: 'Sample receiving center' }],
  warehouses: [{ id: 'sample-warehouse-1', name: 'Sample warehouse', office_id: 'sample-office-1' }],
  missing: [],
  partial: [],
};
/** What stands beside the offices in a section, and how the read of its list names it. */
const PLACES = {
  events: { list: 'events', one: 'disaster', many: 'disasters', title: 'Disasters' },
  centres: { list: 'receiving centers', one: 'receiving center', many: 'receiving centers', title: 'Receiving centers' },
  warehouses: { list: 'warehouses', one: 'warehouse', many: 'warehouses', title: 'Warehouses' },
} as const;

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Something for some of the sections. */
type BySection<V> = Partial<Record<OfficeDomain, V>>;
const withOne = <V>(all: BySection<V>, key: OfficeDomain, v: V): BySection<V> => ({ ...all, [key]: v });
function withoutOne<V>(all: BySection<V>, key: OfficeDomain): BySection<V> {
  const next = { ...all };
  delete next[key];
  return next;
}

/**
 * One person's Sakuna offices, all sections at once (owner's polish of Administration, 26 Dec 2026). An office comes along by
 * itself: with a page ticked anew comes the office of their role, with a page taken away goes the office that was there,
 * unless it is chosen otherwise. Nothing is sent before the page saves it. Use it in a field of the page (it injects).
 */
export class PersonOffices {
  private readonly api = inject(OfficeNeedsApi);
  private readonly refsApi = inject(OfficeAccessApi);
  private readonly access = inject(AccessService);
  readonly live = this.api.live;

  private readonly reads = signal<BySection<SectionRead>>({});
  /** What was chosen for this person here, by section. The other sections follow the ticks. */
  readonly touched = signal<BySection<AssignmentDraft>>({});
  /** "Offices I choose" was chosen there, also while what is ticked is the same as what the role gives. */
  private readonly byList = signal<BySection<boolean>>({});
  /** The offices of a section they can no longer open go with it. */
  readonly takeAlong = signal(true);
  /** The disasters, receiving centers and warehouses there are; null until the Offices tab asks for them. */
  readonly places = signal<OfficeRefs | null>(null);
  readonly placesState = signal<'none' | 'reading' | 'ok' | 'failed'>('none');
  private readonly running = new Set<Promise<unknown>>();
  private epoch = 0;
  private controller = new AbortController();

  constructor(private readonly src: PersonSource) {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller.abort();
    });
  }

  /** Every section whose offices the signed-in person may see, as it stands now. None for the Super Admin, who sees every office. */
  readonly rows = computed<OfficeRow[]>(() => {
    const who = this.src.who();
    return who && !who.super_admin ? this.api.sections().map((d) => this.rowOf(d, who)) : [];
  });
  /** The sections only the Super Admin sees and sets, when someone else is signed in. */
  readonly hidden = computed(() => DOMAINS.filter((d) => !this.api.sections().includes(d)));
  /** Changing offices needs Grant and Revoke. */
  readonly may = computed(() => this.src.mayChange() && this.api.mayChange());
  readonly turnedOff = computed(() => !!this.src.who()?.disabled_at);
  readonly roleKnown = computed(() => !!this.src.role());

  private rowOf(d: DomainSpec, who: OfficePerson): OfficeRow {
    const read = this.reads()[d.key] ?? READING,
      held = read.held ?? noHolding(who.person_id, d),
      saved: AssignmentDraft = { office_ids: held.office_ids, extra: held.extra },
      opens = hasFunction({ superAdmin: false, tabs: this.src.ticked() }, d),
      opened = hasFunction({ superAdmin: false, tabs: this.src.saved() }, d),
      may = this.may(),
      role = this.src.role(),
      gives = (role ? (roleGives(role, d, read.offices) ?? []) : []).filter((id) => read.offices.some((o) => o.id === id)),
      ready = read.state === 'ok' && may,
      comes = ready && opens && !opened && !saved.office_ids.length && !who.disabled_at && gives.length > 0,
      goes = ready && opened && !opens && saved.office_ids.length > 0 && this.takeAlong(),
      want: AssignmentDraft =
        this.touched()[d.key] ??
        (comes
          ? { office_ids: gives, extra: saved.extra }
          : goes
            ? { office_ids: [], extra: d.extra === 'events' ? saved.extra : [] }
            : saved),
      all = read.offices.length > 1 && read.offices.every((o) => want.office_ids.includes(o.id));
    return {
      d,
      state: read.state,
      offices: read.offices,
      opens,
      may: may && read.state === 'ok',
      saved,
      want,
      role: gives,
      roleNone: !!role?.office?.trim() && role.offices?.[d.key]?.mode === 'none',
      choice: this.byList()[d.key]
        ? 'list'
        : gives.length && sameIds(want.office_ids, gives)
          ? 'role'
          : !want.office_ids.length
            ? 'none'
            : all
              ? 'all'
              : 'list',
      changed: !sameIds(want.office_ids, saved.office_ids) || !sameIds(want.extra, saved.extra),
    };
  }
  row(key: OfficeDomain): OfficeRow | undefined {
    return this.rows().find((r) => r.d.key === key);
  }

  readonly changed = computed(() => this.rows().filter((r) => r.changed));
  /** "offices for Reports", for the bar; '' when nothing is changed. */
  readonly waits = computed(() => {
    const r = this.changed();
    return !r.length ? '' : 'offices for ' + (r.length > 2 ? r.length + ' sections' : listed(r.map((x) => x.d.label)));
  });
  /** Each change in one line: "Reports: MSWDO (until now no office)". */
  readonly lines = computed(() =>
    this.changed().map((r) => {
      const moved = !sameIds(r.want.office_ids, r.saved.office_ids),
        beside = !sameIds(r.want.extra, r.saved.extra),
        say = (x: AssignmentDraft) =>
          [...(moved ? [this.officeWords(r, x.office_ids)] : []), ...(beside ? [this.placeWords(r.d, x.extra)] : [])].join('; ');
      return `${r.d.label}: ${say(r.want)} (until now ${say(r.saved)})`;
    }),
  );
  /** Sections they can open but see nothing in, as it stands now: no office there, and not on purpose. */
  readonly empty = computed(() => this.rows().filter((r) => r.state === 'ok' && r.opens && !r.want.office_ids.length && !r.roleNone));
  /** Sections they lose with these ticks, whose offices are still there. */
  readonly along = computed(() => {
    const saved = this.src.saved();
    return this.rows().filter(
      (r) =>
        r.may && !r.opens && r.saved.office_ids.length && hasFunction({ superAdmin: false, tabs: saved }, r.d) && !this.touched()[r.d.key],
    );
  });

  // In words.
  officeWords(r: Pick<OfficeRow, 'offices'>, ids: readonly string[]): string {
    if (!ids.length) return 'no office';
    if (r.offices.length > 1 && r.offices.every((o) => ids.includes(o.id))) return 'every office';
    const names = r.offices.filter((o) => ids.includes(o.id)).map((o) => o.name),
      lost = ids.length - names.length;
    if (lost) names.push(lost === 1 ? 'an office that is no longer listed' : lost + ' offices that are no longer listed');
    return listed(names);
  }
  /** The disasters, receiving centers or warehouses of a section; only how many while their names aren't known. */
  placeWords(d: DomainSpec, ids: readonly string[] | null): string {
    if (!d.extra) return '';
    const p = PLACES[d.extra],
      all = this.places()?.[d.extra] ?? [];
    if (d.extra === 'events' && ids === null) return 'every disaster';
    if (!ids?.length) return d.extra === 'events' ? 'only reports without a disaster' : 'no ' + p.one;
    const names = ids.flatMap((id) => all.find((x) => x.id === id)?.name ?? []);
    return names.length === ids.length ? listed(names) : num(ids.length) + ' ' + (ids.length === 1 ? p.one : p.many);
  }

  // Reading.
  /** The sections to read: those they open or opened until now, or every one while the Offices tab is open. */
  toRead(all: boolean): OfficeDomain[] {
    const who = this.src.who();
    if (!who || who.super_admin) return [];
    const opens = (tabs: Tabs, d: DomainSpec) => hasFunction({ superAdmin: false, tabs }, d);
    return this.api
      .sections()
      .filter((d) => all || opens(this.src.saved(), d) || opens(this.src.ticked(), d))
      .map((d) => d.key);
  }
  /** Reads what wasn't read yet. One that failed waits for Try again. */
  read(keys: readonly OfficeDomain[]) {
    for (const key of keys) if (!untracked(this.reads)[key]) void this.readOne(key);
  }
  /** One section again. `quiet`: what is shown stays until the answer is there, and when there is none. */
  async readOne(key: OfficeDomain, quiet = false): Promise<SectionRead> {
    const epoch = this.epoch,
      who = untracked(() => this.src.who()),
      d = domainSpec(key)!,
      was = untracked(this.reads)[key] ?? READING;
    if (!who) return was;
    const put = (r: SectionRead) => this.reads.update((all) => withOne(all, key, r));
    if (!quiet) put({ ...was, state: 'reading' });
    const run = this.api.section(d, this.controller.signal).then(
      ({ holdings, offices }): SectionRead => ({ state: 'ok', held: holdings.get(who.person_id) ?? noHolding(who.person_id, d), offices }),
      (error: unknown): SectionRead => ({ ...was, state: isRefused(error) ? 'denied' : 'failed', error }),
    );
    this.running.add(run);
    const got = await run;
    this.running.delete(run);
    if (epoch === this.epoch && (!quiet || got.state === 'ok')) put(got);
    return got;
  }
  /** Everything being read now has its answer. */
  async settled(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running]);
  }
  async readPlaces(again = false): Promise<void> {
    if (this.placesState() === 'reading' || (this.placesState() === 'ok' && !again)) return;
    if (!this.live) {
      this.places.set(SAMPLE_PLACES);
      this.placesState.set('ok');
      return;
    }
    this.placesState.set('reading');
    try {
      this.places.set(
        await this.refsApi.references(
          this.controller.signal,
          untracked(() => this.access.current()),
        ),
      );
      this.placesState.set('ok');
    } catch {
      this.placesState.set('failed');
    }
  }

  // Choosing.
  private set(r: OfficeRow, want: AssignmentDraft) {
    if (r.may) this.touched.update((t) => withOne(t, r.d.key, want));
  }
  /** The server gives an account that is turned off nothing more. */
  private adds(r: OfficeRow, ids: readonly string[]) {
    return this.turnedOff() && ids.some((id) => !r.saved.office_ids.includes(id));
  }
  private withOffices(r: OfficeRow, ids: readonly string[]): AssignmentDraft {
    const at = (id: string) => this.places()?.warehouses.find((w) => w.id === id)?.office_id,
      extra =
        r.d.extra === 'warehouses'
          ? // A warehouse goes with its office. One whose office isn't known goes only when there is no office left at all.
            (r.want.extra ?? []).filter((id) => ids.length && (at(id) === undefined || ids.includes(at(id)!)))
          : r.want.extra;
    return { office_ids: [...new Set(ids)].sort(), extra };
  }
  /** What the dropdown offers here: nothing the server would refuse. */
  choices(r: OfficeRow): { key: OfficeChoice; words: string }[] {
    const all = r.offices.map((o) => o.id);
    return [
      ...(r.role.length && !this.adds(r, r.role)
        ? [{ key: 'role' as const, words: r.role.length > 1 ? "Their role's offices" : "Their role's office" }]
        : []),
      ...(all.length > 1 && !this.adds(r, all) ? [{ key: 'all' as const, words: 'Every office' }] : []),
      { key: 'list', words: 'Offices I choose' },
      { key: 'none', words: 'No office' },
    ];
  }
  choose(r: OfficeRow, choice: OfficeChoice) {
    if (!r.may) return;
    this.byList.update((l) => withOne(l, r.d.key, choice === 'list'));
    if (choice === 'list') return this.set(r, r.want);
    const ids = choice === 'role' ? r.role : choice === 'all' ? r.offices.map((o) => o.id) : [];
    if (!this.adds(r, ids)) this.set(r, this.withOffices(r, ids));
  }
  tickOffice(r: OfficeRow, id: string) {
    const on = r.want.office_ids.includes(id),
      ids = on ? r.want.office_ids.filter((x) => x !== id) : [...r.want.office_ids, id];
    if (!r.may || this.adds(r, ids)) return;
    this.byList.update((l) => withOne(l, r.d.key, true));
    this.set(r, this.withOffices(r, ids));
  }
  tickPlace(r: OfficeRow, id: string) {
    const now = r.want.extra ?? [];
    this.set(r, { ...r.want, extra: now.includes(id) ? now.filter((x) => x !== id) : [...now, id].sort() });
  }
  everyDisaster(r: OfficeRow, all: boolean) {
    this.set(r, { ...r.want, extra: all ? null : (r.saved.extra ?? []) });
  }
  /** The offices that can be ticked: for an account that is turned off only those they have, to take them away. */
  officesFor(r: OfficeRow): readonly Ref[] {
    return this.turnedOff() ? r.offices.filter((o) => r.saved.office_ids.includes(o.id)) : r.offices;
  }
  /** The places that can be ticked beside the offices: warehouses only under the offices chosen. */
  placesFor(r: OfficeRow): TickItem[] {
    const all = this.places();
    if (!r.d.extra || !all) return [];
    if (r.d.extra !== 'warehouses') return all[r.d.extra];
    const many = r.want.office_ids.length > 1;
    return all.warehouses
      .filter((w) => r.want.office_ids.includes(w.office_id ?? ''))
      .map((w) => ({ id: w.id, name: many ? `${w.name}, ${r.offices.find((o) => o.id === w.office_id)?.name ?? ''}` : w.name }));
  }
  /** The list of this section's places couldn't be read, or goes on after the last one shown. */
  placesMissing(d: DomainSpec): boolean {
    return this.placesState() === 'failed' || (!!d.extra && !!this.places()?.missing.includes(PLACES[d.extra].list));
  }
  placesCut(d: DomainSpec): string {
    return d.extra && this.places()?.partial.includes(PLACES[d.extra].list)
      ? `There are more than ${num(REF_LIMIT)} ${PLACES[d.extra].many}; only the first ${num(REF_LIMIT)} stand here.`
      : '';
  }

  /** Someone else, or the same person read again: nothing is chosen any more, and everything is read afresh. */
  start() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    if (this.placesState() === 'reading') this.placesState.set('none');
    this.reads.set({});
    this.discard();
  }
  discard() {
    this.touched.set({});
    this.byList.set({});
    this.takeAlong.set(true);
  }

  // Saving.
  /** Holds on to what is still to be saved: once the ticks are saved, an office would no longer count as coming along with them. */
  hold(rows: readonly OfficeRow[] = this.changed()) {
    this.touched.update((t) => rows.reduce((all, r) => withOne(all, r.d.key, r.want), t));
  }
  private forget(key: OfficeDomain) {
    this.touched.update((t) => withoutOne(t, key));
    this.byList.update((l) => withoutOne(l, key));
  }
  /** One section, to save with `savePart`. */
  part(key: OfficeDomain): SavePart {
    const r = this.row(key)!,
      sent = r.want,
      base = r.saved,
      version = this.reads()[key]?.held?.version ?? 0,
      // "No office", "Every office" or their role's, in place of what was there: one choice for the whole section, which stays
      // as it was made. Only offices ticked one by one, or given where there were none, go on top of a colleague's.
      whole = !this.byList()[key] && base.office_ids.length > 0 && !sameIds(base.office_ids, sent.office_ids),
      is = () => {
        const { offices, saved } = this.row(key)!;
        return [this.officeWords({ offices }, saved.office_ids), ...(r.d.extra ? [this.placeWords(r.d, saved.extra)] : [])].join('; ');
      };
    return {
      send: async () => {
        const who = this.src.who()!,
          held = this.reads()[key]?.held ?? noHolding(who.person_id, r.d);
        await this.api.save({ ...fillLine(who, r.d, sent.office_ids, held), extra: sent.extra }, null);
        // Shown as saved at once; the read after it brings the version for the next change.
        const now: SectionRead = { state: 'ok', held: { ...held, ...sent, version: held.version + 1 }, offices: r.offices };
        this.reads.update((all) => withOne(all, key, now));
        this.forget(key);
        void this.readOne(key, true);
      },
      look: async () => {
        // Quietly: when it can't be read either, the page says so once, beside Check now, and not here with a second button.
        const now = await this.readOne(key, true);
        if (now.state !== 'ok' || !now.held) throw now.error;
        if (sameIds(now.held.office_ids, sent.office_ids) && sameIds(now.held.extra, sent.extra)) {
          this.forget(key);
          return 'saved';
        }
        if (now.held.version === version) return 'same';
        const place = now.held.extra,
          // "Every disaster" has no list to put something on top of: what was chosen here counts.
          extra = sameIds(base.extra, sent.extra)
            ? place
            : place === null || sent.extra === null || base.extra === null
              ? sent.extra
              : onTop(place, base.extra, sent.extra),
          mine: AssignmentDraft = whole
            ? this.withOffices({ ...r, want: { office_ids: sent.office_ids, extra } }, sent.office_ids)
            : { office_ids: onTop(now.held.office_ids, base.office_ids, sent.office_ids), extra };
        this.touched.update((t) => withOne(t, key, mine));
        return 'other';
      },
      others: () =>
        `Someone else changed the offices for ${r.d.label} meanwhile (now ${is()}). ${whole ? 'What you chose is still here.' : 'What you changed is on top of that.'} Look at it, then press Save again.`,
      now: () => `The offices for ${r.d.label} are now: ${is()}.`,
    };
  }
  /** Why a section couldn't be read, in one sentence. */
  problem(key: OfficeDomain): string {
    const e = this.reads()[key]?.error;
    return e === undefined ? '' : describeError(e);
  }
}

/** The Offices tab of one staff member: every Sakuna section they can open, each with its offices, in one look. */
@Component({
  selector: 'app-person-offices',
  imports: [TickList],
  template: `
    <section class="card" aria-labelledby="po-h">
      <h2 id="po-h" class="sr-only">Offices</h2>
      <p class="lead">In Sakuna, {{ self() ? 'you see' : 'they see' }} only the records of the offices set here.@if (store().turnedOff()) { The account is turned off, so offices can only be taken away until it is turned on again.}</p>
      @for (g of groups(); track g.title) {
        @if (g.title) { <h3>{{ g.title }}</h3> }
        @for (r of g.rows; track r.d.key) {
          <div class="sec" role="group" [attr.aria-label]="r.d.label" [attr.data-section]="r.d.key">
            <div class="row">
              <span class="lbl">{{ r.d.label }}</span>
              @switch (r.state) {
                @case ('reading') { <span class="wide quiet" role="status">Reading…</span> }
                @case ('failed') { <span class="wide bad">These offices couldn't be read. {{ store().problem(r.d.key) }} <button type="button" class="btn small" (click)="store().readOne(r.d.key)">Try again</button></span> }
                @case ('denied') { <span class="wide quiet">You can't see the offices here.</span> }
                @default {
                  @if (r.may) {
                    <select [attr.aria-label]="'Offices for ' + r.d.label" [disabled]="busy()" (change)="choose(r, $any($event.target).value)">
                      @for (c of store().choices(r); track c.key) { <option [value]="c.key" [selected]="c.key === r.choice">{{ c.words }}</option> }
                    </select>
                  }
                  <span class="is" [class.wide]="!r.may">
                    @if (r.want.office_ids.length) {
                      @if (!r.may || r.choice !== 'all') { <span>{{ words(r) }}</span> }
                      @if (!r.opens) { <span class="pill plain tone-slate">Set, but they can't open it</span> }
                    } @else {
                      @if (!r.may) { <span>No office</span> }
                      @if (r.opens) { <span class="pill plain" [class.tone-gold]="!r.roleNone" [class.tone-slate]="r.roleNone">{{ r.roleNone ? 'As their role sets' : 'Needs an office: the list is empty' }}</span> }
                    }
                    @if (r.may && r.choice === 'list') {
                      <button type="button" class="see" [attr.aria-expanded]="shows(r, 'offices')" (click)="flip(r, 'offices')">{{ shows(r, 'offices') ? 'Close the list' : 'Choose offices' }}</button>
                    }
                  </span>
                }
              }
            </div>
            @if (r.may && r.choice === 'list' && shows(r, 'offices')) {
              <app-tick-list class="under" [label]="'Offices for ' + r.d.label" [items]="store().officesFor(r)" [chosen]="r.want.office_ids" unlisted="An office that is no longer listed" empty="No offices to choose from yet." [off]="busy()" (tick)="store().tickOffice(r, $event)" />
            }
            @if (r.d.extra && r.state === 'ok' && (r.opens || r.want.office_ids.length || r.want.extra?.length)) {
              <div class="row sub">
                <span class="lbl">{{ title(r) }}</span>
                @if (r.may && r.d.extra === 'events') {
                  <select [attr.aria-label]="'Disasters for ' + r.d.label" [disabled]="busy()" (change)="disasters(r, $any($event.target).value)">
                    <option value="all" [selected]="r.want.extra === null">Every disaster</option>
                    <option value="list" [selected]="r.want.extra !== null">Disasters I choose</option>
                  </select>
                }
                <span class="is" [class.wide]="!r.may || r.d.extra !== 'events'">
                  @if (!r.may || r.want.extra !== null) { <span>{{ places(r) }}</span> }
                  @if (r.may && r.want.extra !== null) {
                    @if (r.d.extra === 'warehouses' && !r.want.office_ids.length) { <span class="quiet">Choose an office first.</span> }
                    @else { <button type="button" class="see" [attr.aria-expanded]="shows(r, 'places')" (click)="flip(r, 'places')">{{ shows(r, 'places') ? 'Close the list' : choosePlaces(r) }}</button> }
                  }
                </span>
              </div>
              @if (r.may && r.want.extra !== null && shows(r, 'places')) {
                <div class="under">
                  @if (store().placesState() === 'reading') { <p class="quiet" role="status">Reading…</p> }
                  @else if (store().placesMissing(r.d)) { <p class="bad">This list couldn't be read. <button type="button" class="btn small" (click)="store().readPlaces(true)">Try again</button></p> }
                  @else {
                    <app-tick-list [label]="title(r)" [hint]="placeHint(r)" [items]="store().placesFor(r)" [chosen]="r.want.extra ?? []" [unlisted]="'A ' + one(r) + ' that is no longer listed'" [empty]="noPlaces(r)" [off]="busy()" (tick)="store().tickPlace(r, $event)" />
                    @if (store().placesCut(r.d); as cut) { <p class="quiet">{{ cut }}</p> }
                  }
                </div>
              }
            }
          </div>
        } @empty {
          @if (!g.title) { <p class="none">{{ self() ? "You can't open a Sakuna section, so you need no office." : "They can't open a Sakuna section, so they need no office." }}</p> }
        }
      }
      @if (rest(); as names) { <p class="foot"><b>{{ names }}:</b> no office is set, and none is needed yet.@if (store().may()) { Tick one of these under What they can do{{ store().roleKnown() ? ", and their role's office comes along by itself." : ' first.' }} }</p> }
      @if (store().hidden().length) { <p class="foot">Only the Super Admin sees and sets the offices for {{ hiddenNames() }}.</p> }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; container-type: inline-size; }
    .card { display: flex; flex-direction: column; }
    p { margin: 0; }
    .lead { padding-bottom: var(--s-3); }
    .none { padding: var(--s-3) 0; border-top: 1px solid var(--line); }
    h3 { margin: 0; padding: var(--s-3) 0 var(--s-1); border-top: 1px solid var(--line); font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    .sec { padding: var(--s-2) 0; border-top: 1px solid var(--line); scroll-margin: calc(var(--ctl-xl) + var(--s-6)) 0; }
    h3 + .sec { border-top: 0; }
    .row { display: grid; grid-template-columns: minmax(9rem, 13rem) minmax(0, 15rem) minmax(0, 1fr); align-items: center; gap: var(--s-1) var(--s-3); min-height: var(--ctl); }
    .lbl { font-weight: 500; }
    .sub .lbl { padding-left: var(--s-4); font-size: var(--fs-sm); font-weight: 400; color: var(--slate); }
    select { min-height: var(--ctl); font-size: var(--fs-md); }
    .wide { grid-column: 2 / -1; }
    .is { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-3); min-width: 0; font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .quiet { font-size: var(--fs-sm); color: var(--muted); }
    .bad { font-size: var(--fs-sm); color: var(--rose); }
    .see { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; cursor: pointer; }
    .see:hover { text-decoration: underline; }
    .under { display: block; margin: var(--s-1) 0 var(--s-2); padding: var(--s-3); border-radius: var(--r-md); background: var(--slate-50); }
    .foot { padding-top: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .foot b { font-weight: 500; color: var(--ink); }
    .sec + .foot { padding-top: var(--s-3); border-top: 1px solid var(--line); }
    @container (max-width: 44rem) {
      .row { grid-template-columns: minmax(0, 1fr); padding: var(--s-1) 0; }
      .wide { grid-column: 1; }
      .sub .lbl { padding-left: 0; }
      .see { min-height: var(--ctl); }
    }
  `,
})
export class PersonOfficesView {
  readonly store = input.required<PersonOffices>();
  /** It is being saved. */
  readonly busy = input(false);
  /** One's own page: shown, never changed here. */
  readonly self = input(false);
  /** The section to show first, when someone came for it (`&domain=relief`). */
  readonly focus = input<OfficeDomain | ''>('');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** The sections they can open, then those with offices though they can't open them, so these can be taken away. */
  protected readonly groups = computed(() => {
    const rows = this.store().rows();
    return [
      { title: '', rows: rows.filter((r) => r.opens) },
      { title: "Sections they can't open yet", rows: this.closed() },
    ].filter((g) => !g.title || g.rows.length);
  });
  private readonly closed = computed(() =>
    this.store()
      .rows()
      .filter(
        (r) => !r.opens && (r.state === 'failed' || !!(r.saved.office_ids.length || r.want.office_ids.length || r.want.extra?.length)),
      ),
  );
  /** The others, in one line: nothing is set there, and nothing has to be. */
  protected readonly rest = computed(() =>
    listed(
      this.store()
        .rows()
        .filter((r) => !r.opens && r.state === 'ok' && !this.closed().includes(r))
        .map((r) => r.d.label),
    ),
  );
  protected readonly hiddenNames = computed(() =>
    listed(
      this.store()
        .hidden()
        .map((d) => d.label),
    ),
  );

  /** The one list that is open: "command/offices". */
  private readonly list = signal('');
  protected shows = (r: OfficeRow, what: 'offices' | 'places') => this.list() === r.d.key + '/' + what;
  protected flip(r: OfficeRow, what: 'offices' | 'places') {
    this.list.set(this.shows(r, what) ? '' : r.d.key + '/' + what);
  }
  protected choose(r: OfficeRow, choice: OfficeChoice) {
    this.store().choose(r, choice);
    this.list.set(choice === 'list' ? r.d.key + '/offices' : '');
  }
  protected disasters(r: OfficeRow, choice: string) {
    this.store().everyDisaster(r, choice === 'all');
    this.list.set(choice === 'list' ? r.d.key + '/places' : '');
  }

  protected words = (r: OfficeRow) => capital(this.store().officeWords(r, r.want.office_ids));
  protected places = (r: OfficeRow) => capital(this.store().placeWords(r.d, r.want.extra));
  protected title = (r: OfficeRow) => (r.d.extra ? PLACES[r.d.extra].title : '');
  protected one = (r: OfficeRow) => (r.d.extra ? PLACES[r.d.extra].one : '');
  protected choosePlaces = (r: OfficeRow) => (r.d.extra ? 'Choose ' + PLACES[r.d.extra].many : '');
  protected placeHint(r: OfficeRow) {
    if (r.d.extra === 'events') return 'Reports without a disaster always show.';
    return r.d.extra === 'centres' ? 'Families sent there arrive in their list.' : 'Stock and hand-outs only from these.';
  }
  protected noPlaces(r: OfficeRow) {
    if (r.d.extra === 'warehouses')
      return 'No warehouse belongs to these offices yet. Warehouses are made under Relief & logistics › Inventory.';
    return r.d.extra === 'centres' ? 'There are no evacuation centers yet.' : 'There are no disasters yet.';
  }

  /** The section it went to already: a change there never moves the page again. */
  private went = '';
  constructor() {
    effect(() => {
      const key = this.focus(),
        row = key ? this.store().row(key) : undefined;
      if (!key) this.went = '';
      if (!row || row.state === 'reading' || this.went === key) return;
      this.went = key;
      untracked(() => {
        afterNextRender(
          () => {
            const at = this.host.nativeElement.querySelector<HTMLElement>(`[data-section="${key}"]`);
            at?.scrollIntoView?.({ block: 'nearest' });
            at?.querySelector<HTMLElement>('select, .see, button')?.focus({ preventScroll: true });
          },
          { injector: this.injector },
        );
      });
    });
  }
}
