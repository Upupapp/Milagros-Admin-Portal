import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { describeError } from '../../core/api-client';
import { oldest, shownFrom } from '../../core/dates';
import { DidNote } from '../../core/did-note';
import { keepSearch } from '../../core/list-search';
import { num } from '../../core/money';
import { tabByKey } from '../../core/nav';
import {
  DOMAINS,
  domainSpec,
  officeAccessGate,
  type DomainSpec,
  type Holding,
  type OfficeDomain,
  type Ref,
  type StaffRow,
} from '../../core/office-access-api';
import type { RoleSetup } from '../../core/office-fill';
import {
  OfficeFill,
  OfficeNeedsApi,
  fillLine,
  listed,
  officeState,
  officesOfRole,
  type FillLine,
  type FillState,
  type OfficeState,
} from '../../core/office-needs';
import { isRefused } from '../../core/refused-read';
import { textHas } from '../../core/text-match';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { AsOf, ListState } from './live-bits';
import { officeShortName } from './relief-kit';

type View = 'people' | 'offices';
type Show = 'open' | 'needs' | 'has' | 'waiting' | 'role' | 'all';
type ShowOffices = 'all' | 'nobody' | 'someone';
interface Cell {
  d: DomainSpec;
  state: OfficeState;
  ids: string[];
  held?: Holding;
}
interface PersonRow {
  who: StaffRow;
  /** The person signed in, or the one whose view is open: nobody changes their own offices. */
  self: boolean;
  cells: Cell[];
}
/** One section's list as it was last read. */
interface SectionRead {
  /** Null while it was never read. */
  holdings: Map<string, Holding> | null;
  offices: Ref[];
  at: string;
  /** Why the last try didn't bring it, and whether that is a rule (nothing to try again). */
  why: string;
  denied: boolean;
}
/** Someone in the preview: what their role gives them, and the sections where an office is chosen by hand. */
interface ReviewPerson {
  who: StaffRow;
  on: boolean;
  given: FillLine[];
  hand: FillLine[];
  why: string;
  pick: string;
}

const PAGE = 20;
const SHOWS: readonly Show[] = ['open', 'needs', 'has', 'waiting', 'role', 'all'];
const STATE: Record<FillState, { words: string; tone: string }> = {
  waiting: { words: 'Not saved yet', tone: 'tone-slate' },
  saving: { words: 'Saving…', tone: 'tone-blue' },
  saved: { words: 'Saved', tone: 'tone-green' },
  had: { words: 'Has one already', tone: 'tone-slate' },
  refused: { words: 'Not saved', tone: 'tone-rose' },
  unknown: { words: "We don't know yet", tone: 'tone-gold' },
};
const peopleIn = (lines: readonly FillLine[]) => new Set(lines.map((l) => l.person_id)).size;

/**
 * Admin users › Who has which offices (26 Dec 2026): everybody's Sakuna offices on one page. Staff see only the records of
 * the offices set for them, so someone who can open a section but has no office there works in front of an empty list, and
 * says so to nobody. This page names them and gives each their role's office in one go, after a preview, with an answer per
 * person. The other view names the offices whose records nobody but the Super Admin sees.
 *
 * It opens at `/access/permissions/office-access` when no person is in the address; with `?person=` that is the page of one
 * person's offices.
 */
@Component({
  selector: 'app-offices-overview',
  imports: [AsOf, DidNote, Icon, ListState, PageFrame, Pager, RouterLink],
  templateUrl: './offices-overview.html',
  styleUrl: './offices-overview.css',
})
export class OfficesOverviewPage {
  protected readonly access = inject(AccessService);
  protected readonly api = inject(OfficeNeedsApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly tab = tabByKey('access')!;
  protected readonly size = PAGE;
  protected readonly states = STATE;
  protected readonly num = num;
  protected readonly back = this.api.live ? { label: 'Admin users', link: '/access/admin-users' } : null;
  protected readonly gate = computed(() => officeAccessGate(this.access.current()));

  /** What is chosen on the page. Kept in the address, except the search: that is a person's name. */
  protected readonly view = signal<View>('people');
  protected readonly section = signal<OfficeDomain | ''>('');
  protected readonly office = signal('');
  protected readonly show = signal<Show>('open');
  protected readonly showOffices = signal<ShowOffices>('all');
  protected readonly q = signal('');
  protected readonly officeQ = signal('');
  protected readonly page = signal(0);

  private readonly staff = signal<StaffRow[] | null>(null);
  private readonly reads = signal<Partial<Record<OfficeDomain, SectionRead>>>({});
  private readonly roles = signal<Map<string, RoleSetup> | null>(null);
  /** The last time the staff list was read. */
  protected readonly at = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private epoch = 0;
  private controller: AbortController | null = null;

  protected readonly here = computed(() => domainSpec(this.section()) ?? null);
  protected readonly ready = computed(() => this.staff() !== null);
  /** The sections only the Super Admin sees, named for someone else who opens this page. */
  protected readonly notMine = computed(() =>
    listed(DOMAINS.filter((d) => !this.api.sections().some((s) => s.key === d.key)).map((d) => d.label)),
  );
  protected readonly offices = computed<Ref[]>(() => {
    const all = new Map<string, Ref>();
    for (const read of Object.values(this.reads())) for (const o of read.offices) all.set(o.id, o);
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  /** The office chosen as a filter, once the list says it is one. */
  protected readonly officeOn = computed(() => this.offices().find((o) => o.id === this.office()) ?? null);

  /** Everybody from A to Z, with what they have in each section that could be read. */
  private readonly people = computed<PersonRow[]>(() => {
    const read = this.api.sections().flatMap((d) => {
      const holdings = this.reads()[d.key]?.holdings;
      return holdings ? [{ d, holdings }] : [];
    });
    const own = [this.access.current().id, this.access.signedIn()?.id];
    return (this.staff() ?? [])
      .map((who) => ({
        who,
        self: own.includes(who.person_id),
        cells: read.map(({ d, holdings }): Cell => {
          const held = holdings.get(who.person_id),
            state = officeState(who, d, held, this.roleOf(who));
          return { d, held, state, ids: state === 'every' ? [] : (held?.office_ids ?? []) };
        }),
      }))
      .sort((a, b) => a.who.name.localeCompare(b.who.name));
  });
  /** The same, with only the chosen section. */
  private readonly scoped = computed(() => {
    const key = this.section();
    return key ? this.people().map((p) => ({ ...p, cells: p.cells.filter((c) => c.d.key === key) })) : this.people();
  });
  /** The sections that make the columns: those in view whose list could be read. */
  protected readonly cols = computed(() =>
    this.api.sections().filter((d) => (!this.section() || d.key === this.section()) && !!this.reads()[d.key]?.holdings),
  );

  /** One card per section: how many need an office there, or how many offices have nobody. */
  protected readonly cards = computed(() =>
    this.api.sections().map((d) => {
      const read = this.reads()[d.key];
      if (!this.ready() || !read) return { d, state: 'reading' as const, n: 0, all: 0 };
      if (!read.holdings) return { d, state: read.denied ? ('denied' as const) : ('failed' as const), n: 0, all: 0 };
      const cells = this.people().flatMap((p) => p.cells.filter((c) => c.d.key === d.key));
      if (this.view() === 'offices') {
        const seen = new Set(cells.filter((c) => c.state === 'has').flatMap((c) => c.ids));
        return { d, state: 'ok' as const, n: this.offices().filter((o) => !seen.has(o.id)).length, all: this.offices().length };
      }
      const opens = cells.filter((c) => ['has', 'needs', 'by-role'].includes(c.state));
      return { d, state: 'ok' as const, n: opens.filter((c) => c.state === 'needs').length, all: opens.length };
    }),
  );
  /** Sections in view that couldn't be read, so no number here includes them. */
  protected readonly unread = computed(() =>
    this.cards().filter((c) => c.state === 'failed' && (!this.section() || this.section() === c.d.key)),
  );
  /** Nothing in view could be read: which part, and why. */
  protected readonly cantRead = computed(() => {
    const all = this.unread();
    return all.length
      ? (this.here() ? this.here()!.label : 'The offices') + " couldn't be read. " + (this.reads()[all[0].d.key]?.why ?? '')
      : '';
  });
  /** What is on the page is older for these, because reading them again failed. */
  protected readonly old = computed(() => {
    const late = this.api.sections().flatMap((d) => {
      const r = this.reads()[d.key];
      return r?.holdings && r.why ? [{ label: d.label, ...r }] : [];
    });
    return late.length
      ? listed(late.map((l) => l.label)) + " couldn't be read again. " + late[0].why + shownFrom(oldest(late.map((l) => l.at)))
      : '';
  });

  /** Who needs an office in what is in view. */
  protected readonly need = computed(() => {
    const rows = this.scoped().filter((p) => this.needs(p));
    return {
      n: rows.length,
      fix: rows.filter((p) => !p.self),
      self: rows.some((p) => p.self),
      none: this.scoped().filter((p) => p.cells.some((c) => c.state === 'by-role')).length,
    };
  });
  /** Someone other than the Super Admin can open what is in view. */
  protected readonly anyone = computed(() => this.scoped().some((p) => p.cells.some((c) => ['has', 'needs', 'by-role'].includes(c.state))));

  private readonly found = computed(() => {
    const office = this.officeOn()?.id,
      q = this.q();
    return this.scoped().filter(
      (p) => (!office || p.cells.some((c) => c.ids.includes(office))) && textHas(p.who.name + ' ' + p.who.role, q),
    );
  });
  /** The choices of Show with how many each one lists now. */
  protected readonly shows = computed(() =>
    SHOWS.map((key) => ({ key, words: this.showWords(key), n: this.found().filter((p) => isShown(p, key)).length })).filter(
      (s) => s.key !== 'role' || s.n > 0 || this.show() === 'role',
    ),
  );
  /** Those who need an office first, then A to Z. */
  protected readonly list = computed(() => {
    return this.found()
      .filter((p) => isShown(p, this.show()))
      .sort((a, b) => Number(this.needs(b)) - Number(this.needs(a)));
  });
  protected readonly visible = computed(() => pageOf(this.list(), this.page(), PAGE).rows);
  /** The last column is there only while someone on this page can be given an office. */
  protected readonly acts = computed(() => this.visible().some((p) => this.mayGive(p) || (p.self && this.needs(p))));

  /** Each office with the people who see its records. The Super Admin sees every office and is not counted. */
  private readonly officeRows = computed(() => {
    const cols = this.cols(),
      people = this.scoped();
    return this.offices().map((office) => {
      const by = cols.map((d, i) => ({
        d,
        who: people.filter((p) => p.cells[i].state === 'has' && p.cells[i].ids.includes(office.id)).map((p) => p.who),
      }));
      return { office, by, nobody: by.every((b) => !b.who.length) };
    });
  });
  protected readonly nobodies = computed(() => this.officeRows().filter((o) => o.nobody).length);
  protected readonly officeList = computed(() => {
    const show = this.showOffices();
    return this.officeRows()
      .filter((o) => textHas(o.office.name + ' ' + officeShortName(o.office.name), this.officeQ()))
      .filter((o) => show === 'all' || o.nobody === (show === 'nobody'))
      .sort((a, b) => Number(b.nobody) - Number(a.nobody));
  });
  protected readonly visibleOffices = computed(() => pageOf(this.officeList(), this.page(), PAGE).rows);

  protected readonly filtered = computed(() =>
    this.view() === 'people'
      ? !!this.q().trim() || !!this.officeOn() || this.show() !== 'open'
      : !!this.officeQ().trim() || this.showOffices() !== 'all',
  );

  // ---- giving offices: the preview, the saves and their answers
  protected readonly review = signal<ReviewPerson[] | null>(null);
  protected readonly fill = signal<OfficeFill | null>(null);
  /** The one person the preview was opened for, or '' for everybody in view. */
  private only = '';
  protected readonly rolesUnread = computed(() => this.api.mayReadRoles() && !this.roles());
  protected readonly toSave = computed<FillLine[]>(() =>
    (this.review() ?? []).flatMap((p) => [
      ...(p.on ? p.given : []),
      ...(p.pick ? p.hand.map((l) => ({ ...l, office_ids: [p.pick] })) : []),
    ]),
  );
  protected readonly saveCount = computed(() => peopleIn(this.toSave()));
  protected readonly reviewTitle = computed(() => {
    const all = this.review() ?? [],
      here = this.here();
    return 'Give ' + (all.length === 1 ? all[0].who.name : num(all.length) + ' people') + ' an office' + (here ? ' in ' + here.label : '');
  });
  /** Where more than an office is chosen, on each person's own page. */
  protected readonly alsoChosen = computed(() => {
    const keys = new Set((this.review() ?? []).flatMap((p) => [...p.given, ...p.hand]).map((l) => l.d.key));
    return listed([...(keys.has('evacuation') ? ['receiving centers'] : []), ...(keys.has('relief') ? ['warehouses'] : [])]);
  });
  /** What the saves have come to, in one or two sentences. */
  protected readonly outcome = computed(() => {
    const f = this.fill();
    if (!f) return null;
    const lines = f.lines(),
      all = peopleIn(lines),
      open = lines.filter((l) => l.state !== 'saved' && l.state !== 'had');
    if (f.running())
      return {
        tone: 'run',
        text: `Saving… ${num(lines.filter((l) => l.state !== 'waiting' && l.state !== 'saving').length)} of ${num(lines.length)} done. Keep this page open.`,
      };
    if (!open.length)
      return {
        tone: 'good',
        text: `Saved for ${all === 1 ? lines[0].name : num(all) + ' people'}. They see the records the next time they open the section.`,
      };
    const done = all - peopleIn(open),
      unsure = lines.find((l) => l.state === 'unknown'),
      refused = peopleIn(open.filter((l) => l.state === 'refused'));
    return {
      tone: 'warn',
      text: [
        f.stopped(),
        all === 1 ? '' : `Saved for ${num(done)} of ${num(all)} people.`,
        unsure ? `We don't know yet if it was saved for ${unsure.name}.` : '',
        refused
          ? all === 1
            ? 'It was not saved. The reason is above.'
            : `Not saved for ${num(refused)}. The reason is with each name.`
          : '',
        !refused && !unsure && all === 1 ? 'It is not saved yet.' : '',
      ]
        .filter(Boolean)
        .join(' '),
    };
  });
  /** The way on after a stop: the saves that are left, or only a look at the one without an answer. */
  protected readonly goOn = computed(() => {
    const f = this.fill();
    if (!f || f.running() || !f.left()) return '';
    const left = f.lines().filter((l) => l.state === 'waiting' || l.state === 'unknown');
    if (left.every((l) => l.state === 'unknown')) return 'Check again';
    const n = peopleIn(left);
    return peopleIn(f.lines()) === 1 ? 'Try again' : n === 1 ? 'Go on with the last one' : `Go on with the other ${num(n)}`;
  });

  /** Leaving during the saves asks first; what was saved stays (`core/typed-work.ts`, the route's guard). */
  readonly typed = {
    leave: () => !this.fill()?.running() || confirm('Offices are still being saved. Leave now? What is saved stays, the rest is not done.'),
    keep: () => {},
  };

  constructor() {
    const route = inject(ActivatedRoute);
    this.fromAddress(route.snapshot.queryParamMap);
    keepInAddress(
      () => {
        const offices = this.view() === 'offices';
        return {
          view: offices ? 'offices' : null,
          domain: this.section() || null,
          office: offices || !this.office() || (this.ready() && !this.officeOn() && !this.unread().length) ? null : this.office(),
          show: offices ? (this.showOffices() === 'all' ? null : this.showOffices()) : this.show() === 'open' ? null : this.show(),
          page: this.page() ? String(this.page() + 1) : null,
        };
      },
      (q) => this.fromAddress(q),
    );
    keepSearch(
      'offices-overview',
      () => this.q(),
      (words) => this.q.set(words),
    );
    // Someone else's view, or other rights: everything is read afresh. The same person with the same rights changes nothing.
    const who = computed(() =>
      [this.access.signedIn()?.id, this.access.current().id, this.gate(), this.api.sections().length, this.api.mayReadRoles()].join('|'),
    );
    effect(() => {
      who();
      untracked(() => {
        this.fill()?.leave();
        this.fill.set(null);
        this.review.set(null);
        this.staff.set(null);
        this.reads.set({});
        this.roles.set(null);
        this.at.set('');
        void this.load();
      });
    });
    const unload = (e: BeforeUnloadEvent) => {
      if (this.fill()?.running()) e.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('beforeunload', unload);
      this.fill()?.leave();
      this.fill.set(null);
      this.epoch++;
      this.controller?.abort();
    });
  }

  private fromAddress(q: ParamMap) {
    const d = domainSpec(q.get('domain') ?? ''),
      show = q.get('show') ?? '';
    this.view.set(q.get('view') === 'offices' ? 'offices' : 'people');
    this.section.set(d && untracked(this.api.sections).includes(d) ? d.key : '');
    this.office.set(q.get('office') ?? '');
    this.show.set(SHOWS.find((s) => s === show) ?? 'open');
    this.showOffices.set(show === 'nobody' || show === 'someone' ? show : 'all');
    this.page.set(Math.max(0, Math.trunc(Number(q.get('page')) || 1) - 1));
  }

  /**
   * Reads the staff, the sections' lists and the roles, all at once. Each part stands on its own: one that fails is named
   * and never read as "nobody", and what it brought before stays on the page.
   */
  protected async load(): Promise<void> {
    const epoch = ++this.epoch;
    this.controller?.abort();
    this.busy.set(false);
    if (this.gate() !== 'ok') return;
    const signal = (this.controller = new AbortController()).signal,
      sections = this.api.sections();
    this.busy.set(true);
    const [staff, roles, lists] = await Promise.all([
      settled(this.api.staff(signal)),
      this.api.mayReadRoles() ? settled(this.api.roles(signal)) : null,
      Promise.all(sections.map((d) => settled(this.api.section(d, signal)))),
    ]);
    if (epoch !== this.epoch) return;
    this.busy.set(false);
    const at = new Date().toISOString();
    if (staff.ok) {
      this.staff.set(staff.value);
      this.error.set('');
    } else this.error.set("The list of staff couldn't be read. " + describeError(staff.error) + shownFrom(this.at()));
    if (roles?.ok) this.roles.set(roles.value);
    this.reads.update((was) => {
      const now = { ...was };
      sections.forEach((d, i) => {
        const read = lists[i];
        now[d.key] = read.ok
          ? { ...read.value, at, why: '', denied: false }
          : {
              holdings: isRefused(read.error) ? null : (was[d.key]?.holdings ?? null),
              offices: was[d.key]?.offices ?? [],
              at: was[d.key]?.at ?? '',
              why: describeError(read.error),
              denied: isRefused(read.error),
            };
      });
      return now;
    });
    if (staff.ok) this.at.set(at);
  }

  private roleOf(who: StaffRow): RoleSetup | null {
    return this.roles()?.get(who.role_key ?? '') ?? null;
  }
  private needs(p: PersonRow) {
    return p.cells.some((c) => c.state === 'needs');
  }
  protected mayGive(p: PersonRow) {
    return this.api.mayChange() && !p.self && this.needs(p);
  }
  protected officeWords(ids: readonly string[]): string {
    const all = this.offices();
    if (all.length > 1 && all.every((o) => ids.includes(o.id))) return 'Every office';
    return ids.map((id) => all.find((o) => o.id === id)?.name ?? 'an office that is no longer listed').join(', ');
  }
  /** Room for one or two offices in a narrow column; the full names are on pointing at it, and on their own page. */
  protected shortWords(ids: readonly string[]): string {
    const words = this.officeWords(ids);
    if (words === 'Every office') return words;
    if (ids.length > 2) return num(ids.length) + ' offices';
    return ids.map((id) => officeShortName(this.offices().find((o) => o.id === id)?.name ?? 'An office no longer listed')).join(', ');
  }
  /** What stands beside the offices in a section, in one line: how many disasters, centers or warehouses. */
  protected beside(c: Cell): string {
    const extra = c.held?.extra;
    if (c.d.extra === 'events')
      return extra == null ? 'Every disaster' : extra.length ? num(extra.length) + (extra.length === 1 ? ' disaster' : ' disasters') : '';
    if (!c.d.extra) return '';
    const [one, many] = c.d.extra === 'centres' ? ['receiving center', 'receiving centers'] : ['warehouse', 'warehouses'];
    return extra?.length ? num(extra.length) + ' ' + (extra.length === 1 ? one : many) : 'No ' + one;
  }
  private showWords(key: Show): string {
    const one = !!this.section();
    return {
      open: one ? 'Can open it or has an office' : 'Can open a section or has an office',
      needs: 'Needs an office',
      has: 'Has an office',
      waiting: one ? "Has an office, can't open it" : "Has an office, can't open the section",
      role: 'No office, as their role sets',
      all: 'All staff',
    }[key];
  }
  protected namesOf(who: StaffRow[]): string {
    return who.length > 4
      ? who
          .slice(0, 3)
          .map((w) => w.name)
          .join(', ') + ` and ${num(who.length - 3)} more`
      : listed(who.map((w) => w.name));
  }

  protected setView(v: View) {
    this.view.set(v);
    this.page.set(0);
  }
  /** A card chooses its section, and pressed again shows every section. One that couldn't be read is read again. */
  protected choose(card: { d: DomainSpec; state: string }) {
    if (card.state === 'failed') return void this.load();
    if (card.state !== 'ok') return;
    this.section.update((s) => (s === card.d.key ? '' : card.d.key));
    this.page.set(0);
  }
  protected setOffice(id: string) {
    this.office.set(id);
    this.page.set(0);
  }
  protected setShow(key: string) {
    if (this.view() === 'people') this.show.set(key as Show);
    else this.showOffices.set(key as ShowOffices);
    this.page.set(0);
  }
  protected search(words: string) {
    (this.view() === 'people' ? this.q : this.officeQ).set(words);
    this.page.set(0);
  }
  protected clear() {
    this.q.set('');
    this.officeQ.set('');
    this.office.set('');
    this.show.set('open');
    this.showOffices.set('all');
    this.page.set(0);
  }
  /** From an office to the people who see its records. */
  protected peopleOf(office: Ref, d: DomainSpec) {
    this.view.set('people');
    this.section.set(d.key);
    this.office.set(office.id);
    this.show.set('has');
    this.q.set('');
    this.page.set(0);
    this.focus('#ov-h');
  }

  /** The preview, for one person or for everybody in view who needs an office. */
  protected open(only = '') {
    this.only = only;
    const offices = this.offices();
    const all = this.need()
      .fix.filter((p) => !only || p.who.person_id === only)
      .map(({ who, cells }): ReviewPerson => {
        const role = this.roleOf(who),
          given: FillLine[] = [],
          hand: FillLine[] = [];
        let why = '';
        for (const c of cells.filter((x) => x.state === 'needs')) {
          const from = officesOfRole(c.d, role, offices);
          (from.ids.length ? given : hand).push(fillLine(who, c.d, from.ids, c.held));
          if (from.why === 'unlisted') why = `Their role's office, ${role!.office}, isn't in the list of offices.`;
          else if (from.why === 'none') why = 'Their role gives no office here.';
          else if (from.why === 'unknown' && this.roles()) why = "Their role isn't in the list of roles.";
        }
        return { who, on: given.length > 0, given, hand, why, pick: '' };
      });
    if (!all.length) return;
    this.fill.set(null);
    this.review.set(all);
    this.focus('#rv-h');
  }
  /** The roles couldn't be read when the preview opened: read them, and fill the preview in again. */
  protected async readRoles() {
    await this.load();
    if (this.review() && !this.fill()) this.open(this.only);
  }
  protected change(p: ReviewPerson, now: Partial<ReviewPerson>) {
    this.review.update((all) => all?.map((x) => (x === p ? { ...x, ...now } : x)) ?? null);
  }
  /** What is shown for a person: their answers once the saves began, before that what would be saved. */
  protected linesOf(p: ReviewPerson): readonly FillLine[] {
    const f = this.fill();
    return f ? f.lines().filter((l) => l.person_id === p.who.person_id) : p.given;
  }
  /** Sections with the same offices and the same answer share a line. */
  protected grouped(lines: readonly FillLine[]) {
    const by = new Map<string, FillLine[]>();
    for (const l of lines) {
      const key = [l.office_ids.join(), l.state, l.why].join('|');
      by.set(key, [...(by.get(key) ?? []), l]);
    }
    return [...by].map(([key, ls]) => ({ key, sections: this.sectionsOf(ls), offices: this.officeWords(ls[0].office_ids), line: ls[0] }));
  }
  protected sectionsOf(lines: readonly FillLine[]) {
    return listed(lines.map((l) => l.d.label));
  }

  /** Saves what the preview shows, or goes on after a stop. The lists are read again after it, without a word. */
  protected async save() {
    let f = this.fill();
    if (!f) {
      if (!this.toSave().length) return;
      this.fill.set((f = new OfficeFill(this.api, this.toSave())));
      this.focus('#rv-foot');
    }
    await f.go();
    if (this.fill() !== f) return;
    this.focus('#rv-foot');
    await this.load();
  }
  protected closeReview() {
    if (this.fill()?.running()) return;
    this.review.set(null);
    this.fill.set(null);
    this.focus('#ov-h');
  }

  private focus(selector: string) {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}

function isShown(p: PersonRow, show: Show): boolean {
  const any = (...states: OfficeState[]) => p.cells.some((c) => states.includes(c.state));
  switch (show) {
    case 'all':
      return true;
    case 'open':
      return any('every', 'has', 'needs', 'by-role', 'waiting');
    case 'needs':
      return any('needs');
    case 'has':
      return any('every', 'has');
    case 'waiting':
      return any('waiting');
    case 'role':
      return any('by-role');
  }
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
const settled = <T>(read: Promise<T>): Promise<Settled<T>> =>
  read.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
