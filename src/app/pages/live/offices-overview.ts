import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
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
import { nameHas, textHas } from '../../core/text-match';
import { Icon } from '../../core/ui';
import { BOARD_STYLES } from '../board/board-kit';
import { TABLE_STYLES, TableFoot, TableSearch } from '../board/table-tools';
import { InfoTip } from '../info-tip';
import { PageFrame } from '../page-frame';
import { pageOf } from '../pager';
import { rowDoubleClickTarget } from '../row-open';
import { AsOf, ListState } from './live-bits';
import { officeShortName } from './relief-kit';

type View = 'people' | 'offices';
/** Which people are listed: one of the quick choices, or `open`, everyone who opens a section or has an office there. */
type Show = 'open' | 'needs' | 'has' | 'waiting' | 'role';
/** How words stand in the list: as an amber tag, in amber, or quiet. */
type Tone = '' | 'need' | 'late' | 'quiet';
interface Quick {
  key: Show | 'nobody';
  words: string;
  warn: boolean;
  on: boolean;
}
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
/** The same offices in one section or in several. */
interface OfficeLine {
  key: string;
  words: string;
  /** The offices by their full names, for pointing at the short ones. */
  full: string | null;
  where: string;
  tone: Tone;
}
/** The people who see an office's records, the same ones in one section or in several. */
interface PeopleLine {
  key: string;
  /** The first of them, and how many more there are. */
  who: StaffRow[];
  more: number;
  /** The section, when it is only one. */
  only: OfficeDomain | '';
  where: string;
  tone: Tone;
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

const PAGE = 10;
const SHOWN: Record<Show, readonly OfficeState[]> = {
  open: ['every', 'has', 'needs', 'by-role', 'waiting'],
  needs: ['needs'],
  has: ['has'],
  waiting: ['waiting'],
  role: ['by-role'],
};
/** What someone sees in one section. For `has` that is how many offices. */
const SEES: Record<OfficeState, { words: string; tone: Tone }> = {
  every: { words: 'Everything', tone: '' },
  has: { words: '', tone: '' },
  needs: { words: 'An empty list', tone: 'need' },
  'by-role': { words: 'An empty list', tone: 'quiet' },
  waiting: { words: "Can't open it", tone: 'late' },
  closed: { words: "Can't open it", tone: 'quiet' },
  off: { words: 'Nothing', tone: 'quiet' },
};
const BESIDE = { events: 'Disasters', centres: 'Receiving centers', warehouses: 'Warehouses' } as const;
const STATE: Record<FillState, { words: string; tone: string }> = {
  waiting: { words: 'Not saved yet', tone: 'tone-slate' },
  saving: { words: 'Saving…', tone: 'tone-blue' },
  saved: { words: 'Saved', tone: 'tone-green' },
  had: { words: 'Has one already', tone: 'tone-slate' },
  refused: { words: 'Not saved', tone: 'tone-rose' },
  unknown: { words: "We don't know yet", tone: 'tone-gold' },
};
const peopleIn = (lines: readonly FillLine[]) => new Set(lines.map((l) => l.person_id)).size;
const counted = (n: number, one: string, many: string) => num(n) + ' ' + (n === 1 ? one : many);
/** Whether someone belongs to a choice; with an office asked for, when they have that one there. */
const isShown = (p: PersonRow, show: Show, office = '') =>
  p.cells.some((c) => SHOWN[show].includes(c.state) && (!office || c.ids.includes(office)));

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
  imports: [AsOf, DidNote, Icon, InfoTip, ListState, PageFrame, RouterLink, TableFoot, TableSearch],
  templateUrl: './offices-overview.html',
  // The preview's look is in the file. The list's stands here, after the shared looks it builds on.
  styleUrl: './offices-overview.css',
  styles:
    BOARD_STYLES +
    TABLE_STYLES +
    `
    :host { gap: var(--s-3); min-width: 0; }
    .quick { display: flex; flex: 1 1 24rem; flex-wrap: wrap; align-items: center; gap: var(--s-2); min-width: 0; }
    .quick .warn:not([aria-pressed='true']) { border-color: var(--gold-300); background: var(--gold-50); color: var(--gold-800); }
    .fine { display: inline-flex; align-items: center; gap: var(--s-1); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; }
    .ttools { padding-inline: var(--s-4); }
    .vfield { max-width: 100%; }
    .vfield select { min-width: 0; max-width: 13rem; text-overflow: ellipsis; }
    .tnote { padding: var(--s-2) var(--s-4); border-bottom: 1px solid var(--line); color: var(--slate); }
    /* Words are read from the left and never broken in the middle. The rows stand close: eight of them fit the window. */
    .ov :is(th, td) { text-align: left; }
    .ov th:first-child { width: 28%; }
    .ov.one th:nth-child(2) { width: 38%; }
    .ov.offs th:first-child { width: 42%; }
    .ov td { line-height: 1.35; overflow-wrap: break-word; }
    .ov .t { display: inline; }
    .ov .pill { margin-left: var(--s-1); }
    .ov .act { width: 1%; white-space: nowrap; }
    .offs tbody tr { cursor: default; }
    /* A row that opens shows it at any time, not only under a pointer. */
    .ov .tgo span { visibility: visible; color: var(--muted); }
    .ol { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); align-items: baseline; column-gap: var(--s-3); }
    .offs .ol { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .ol + .ol { margin-top: var(--s-1); }
    .ol .words { justify-self: start; color: var(--ink); font-weight: 500; }
    .ol .where { color: var(--slate); }
    .ol :is(a, .link) { padding: 0; border: 0; background: transparent; color: var(--brand-700); font: inherit; text-decoration: none; cursor: pointer; }
    .ol :is(a, .link):hover { text-decoration: underline; }
    .quiet, .ol.quiet .words { color: var(--muted); font-weight: 400; }
    .ol.late .where, .sees .late { color: var(--gold-800); }
    .ol.need .words, .sees .need { display: inline-block; padding: var(--s-0) var(--s-2); border-radius: var(--r-sm); background: var(--gold-50); color: var(--gold-800); font-weight: 500; }
    .tend { display: flex; flex-wrap: wrap; align-items: center; }
    .tend app-table-foot { flex: 1 1 auto; padding-inline: var(--s-4); }
    /* Beside the pages, or on a line of its own below them: never against the edge of the card. */
    .tend p { padding: var(--s-2) var(--s-4) var(--s-3); color: var(--muted); }
    @media (min-width: 961px) {
      .ov :is(th, td):first-child { padding-left: var(--s-4); }
      .ov td { padding-block: var(--s-2); }
    }
    /* Below that a row is a card: the name with the arrow, then the offices, and the button at the right of them. */
    @media (max-width: 960px) {
      .ov:not(.offs) tbody tr { position: relative; padding-right: var(--s-8); }
      .ov td.tgo { display: block; position: absolute; top: var(--s-2); right: var(--s-2); width: auto; padding: 0; }
      .ov td.has { display: block; grid-column: 1 / -1; }
      .ov td.every { justify-content: flex-start; }
      /* The offices are named right beside it, so how many they are needs no line. */
      .ov td.nil, .ov td.same, .ov tr:not(.acts) td.act { display: none; }
      .ov tr.acts { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; }
      .ov tr.acts > td:first-child { grid-column: 1 / -1; }
      .ov tr.acts > :is(.has, .sees) { grid-column: 1; }
      .ov tr.acts > .act { grid-column: 2; }
    }
    /* A row with a button in it has less room: with one fixed width the sections still begin at the same place in every row. */
    @media (min-width: 640px) and (max-width: 960px) { .ov:not(.offs) .ol { grid-template-columns: 14rem minmax(0, 1fr); } }
    /* The search gives way, so that Clear stays beside the choices. */
    @media (min-width: 640px) { .ttools app-table-search { flex-basis: 12rem; } }
    /* Where the two choices don't fit beside the rest they share a line of their own, not one above the other in the middle. */
    @media (max-width: 900px), (min-width: 1001px) and (max-width: 1200px) {
      .quick { order: 1; flex-basis: 100%; }
      .quick ~ .segbar { margin-right: auto; }
    }
    @media (max-width: 639px) {
      .ttools > .vfield { flex: 1 1 9.5rem; }
      .vfield select { flex: 1; max-width: none; }
      .ol, .offs .ol { grid-template-columns: minmax(0, 1fr); }
    }
    @media (pointer: coarse) {
      .quick .filter, .ttools .btn, .ov .btn { min-height: var(--ctl); }
      /* Names in a row of words: room for a finger, without a gap of a whole button between two lines. */
      .ol :is(a, .link) { line-height: 2; }
      .ol a { padding-block: var(--s-1); }
    }
  `,
})
export class OfficesOverviewPage {
  protected readonly access = inject(AccessService);
  protected readonly api = inject(OfficeNeedsApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('access')!;
  protected readonly size = PAGE;
  protected readonly states = STATE;
  protected readonly num = num;
  protected readonly back = this.api.live ? { label: 'Admin users', link: '/access/admin-users' } : null;
  /**
   * One person's offices. In the live portal straight to their page: the old address is this list's own, so the way back
   * went past the list to Admin users (practice run, 26 Dec 2026).
   */
  protected readonly personPath = this.api.live ? '/access/permissions' : '/access/permissions/office-access';
  protected readonly personTab = this.api.live ? 'offices' : null;
  protected readonly gate = computed(() => officeAccessGate(this.access.current()));

  /** What is chosen on the page. Kept in the address, except the search: that is a person's name. */
  protected readonly view = signal<View>('people');
  protected readonly section = signal<OfficeDomain | ''>('');
  protected readonly office = signal('');
  protected readonly show = signal<Show>('open');
  /** Offices: only those whose records nobody but the Super Admin sees. */
  protected readonly onlyNobody = signal(false);
  /** From A to Z, instead of what needs something first. */
  protected readonly byName = signal(false);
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

  /** The chosen section. Never call it `here`: the leave guard asks a page's `here` about an address (`core/typed-work.ts`). */
  protected readonly chosen = computed(() => domainSpec(this.section()) ?? null);
  protected readonly ready = computed(() => this.staff() !== null);
  /** The list with its choices is on the page: not the preview, and not somebody who may not see it. */
  protected readonly lists = computed(() => this.gate() === 'ok' && this.ready() && !this.review());
  protected readonly heading = computed(
    () => (this.view() === 'people' ? 'Staff' : 'Offices') + (this.chosen() ? ' in ' + this.chosen()!.label : ''),
  );
  protected readonly offices = computed<Ref[]>(() => {
    const all = new Map<string, Ref>();
    for (const read of Object.values(this.reads())) for (const o of read.offices) all.set(o.id, o);
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  /** Each office as staff call it ("MDRRMO"). Two offices with the same first letters keep their full names. */
  private readonly shorts = computed(() => {
    const names = this.offices().map((o) => ({ ...o, short: officeShortName(o.name) }));
    return new Map(names.map((o) => [o.id, names.filter((n) => n.short === o.short).length > 1 ? o.name : o.short]));
  });
  /** The office chosen as a filter, once the list says it is one. */
  protected readonly officeOn = computed(() => this.offices().find((o) => o.id === this.office()) ?? null);
  /** The sections to choose from; one that isn't in this person's access, or couldn't be read, says so. */
  protected readonly choices = computed(() =>
    this.api.sections().map((d) => {
      const read = this.reads()[d.key];
      return {
        key: d.key,
        off: !!read?.denied,
        words: d.label + (read?.denied ? ' (not in your access)' : read && !read.holdings ? " (couldn't be read)" : ''),
      };
    }),
  );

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
  /** The sections in view whose list could be read: one cell each in a person's row. */
  protected readonly cols = computed(() =>
    this.api.sections().filter((d) => (!this.section() || d.key === this.section()) && !!this.reads()[d.key]?.holdings),
  );
  /** Sections in view that couldn't be read, so no number here includes them. */
  protected readonly unread = computed(() =>
    this.api.sections().filter((d) => {
      const read = this.reads()[d.key];
      return !!read && !read.holdings && !read.denied && (!this.section() || d.key === this.section());
    }),
  );
  /** Some of them: named above the list, with Try again. */
  protected readonly unreadWords = computed(() => {
    const all = this.unread();
    return this.cols().length && all.length
      ? `${listed(all.map((d) => d.label))} couldn't be read, so ${all.length === 1 ? "it isn't" : "they aren't"} counted here. ` +
          (this.reads()[all[0].key]?.why ?? '')
      : '';
  });
  /** All of them: said in place of the list, and why. */
  protected readonly cantRead = computed(() => {
    const all = this.unread();
    return all.length ? (this.chosen()?.label ?? 'The offices') + " couldn't be read. " + (this.reads()[all[0].key]?.why ?? '') : '';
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
    return { n: rows.length, fix: rows.filter((p) => !p.self), self: rows.some((p) => p.self) };
  });
  /** The one thing to do on this page, in the green top. */
  protected readonly giveWords = computed(() => {
    const n = this.need().fix.length;
    return this.lists() && this.api.mayChange() && n ? `Give ${counted(n, 'person', 'people')} an office` : '';
  });
  /** The quick choices with their numbers, the same ones in both views. Each lists exactly as many as it says. */
  protected readonly quick = computed<Quick[]>(() => {
    const here = this.chosen(),
      people = this.view() === 'people',
      office = this.officeOn(),
      count = (show: Show, of = '') => this.scoped().filter((p) => isShown(p, show, of)).length,
      choice = (key: Quick['key'], words: string, warn = false): Quick => ({
        key,
        words,
        warn,
        on: key === 'nobody' ? !people && this.onlyNobody() : people && this.show() === key,
      });
    const needs = this.need().n,
      nobody = this.nobodies(),
      waiting = count('waiting'),
      role = count('role');
    return [
      ...(needs
        ? [
            choice(
              'needs',
              counted(needs, 'person sees', 'people see') + ' an empty ' + (here ? 'list in ' + here.label : 'Sakuna list'),
              true,
            ),
          ]
        : []),
      ...(nobody ? [choice('nobody', counted(nobody, 'office has', 'offices have') + ' nobody' + (here ? ' there' : ''))] : []),
      ...(waiting ? [choice('waiting', counted(waiting, 'person', 'people') + ` can't open ${here ? 'it' : 'their section'} yet`)] : []),
      ...(role ? [choice('role', counted(role, 'person has', 'people have') + ' no office, as their role sets')] : []),
      // Only from an office: the people who see its records.
      ...(people && this.show() === 'has'
        ? [choice('has', counted(count('has', office?.id), 'person sees', 'people see') + (office ? ' its records' : ' records'))]
        : []),
    ];
  });
  /** In place of the first choice when nobody works in front of an empty list. Never said while a part couldn't be read. */
  protected readonly fine = computed(() => {
    if (!this.cols().length || this.unread().length || this.need().n) return '';
    const here = this.chosen()?.label;
    return this.scoped().some((p) => p.cells.some((c) => c.state === 'has' || c.state === 'by-role'))
      ? 'Nobody needs an office' + (here ? ' in ' + here : '')
      : `Only the Super Admin can open ${here ?? 'these sections'} now`;
  });
  /** What someone who can't do everything here has to know, in a line above the list. */
  protected readonly asides = computed(() => {
    const need = this.need(),
      hidden = DOMAINS.filter((d) => !this.api.sections().some((s) => s.key === d.key)).map((d) => d.label);
    return [
      need.self ? 'You need an office yourself: ask another administrator to set it.' : '',
      !need.fix.length || this.api.mayChange()
        ? ''
        : this.access.viewingAs()
          ? 'You are looking at the portal as someone else. Go back to your own view to change this.'
          : 'You can look only. Ask the Super Admin if you need to change this.',
      hidden.length ? `Only the Super Admin sees and sets the offices for ${listed(hidden)}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  });

  /** The people that match, first those who need an office. A typed name is looked for among all staff. */
  protected readonly list = computed(() => {
    const q = this.q().trim(),
      office = this.officeOn()?.id ?? '',
      show = this.show();
    const all = this.scoped().filter(
      (p) =>
        (q && show === 'open' ? !office || p.cells.some((c) => c.ids.includes(office)) : isShown(p, show, office)) &&
        nameHas(p.who.name + ' ' + p.who.role, q),
    );
    return this.byName() ? all : all.sort((a, b) => Number(this.needs(b)) - Number(this.needs(a)));
  });
  /** Staff who aren't in the list, because there is nothing to set for them here. Only said when every section was read. */
  protected readonly rest = computed(() => {
    const n = this.scoped().length - this.list().length;
    return n > 0 && !this.unread().length && this.show() === 'open' && !this.officeOn() && !this.q().trim()
      ? `${n === 1 ? 'One other person' : `The other ${num(n)}`} can't open ${this.chosen()?.label ?? 'any of these sections'}. Search finds them too.`
      : '';
  });
  /** The rows of this page, in the words they are shown with. */
  protected readonly rows = computed(() => {
    const here = this.chosen();
    return pageOf(this.list(), this.page(), PAGE).rows.map((p) => {
      const every = p.who.super_admin && !p.who.disabled_at;
      return {
        id: p.who.person_id,
        name: p.who.name,
        role: p.who.role,
        off: !!p.who.disabled_at,
        every,
        give: this.mayGive(p),
        me: p.self && this.needs(p),
        one: here && !every && p.cells[0] ? this.inSection(p.cells[0]) : null,
        lines: here || every ? [] : this.officeLines(p),
        none: p.who.disabled_at ? 'None: the account is turned off' : "Can't open any of these sections",
      };
    });
  });
  /** The column with the button is there only while someone on this page can be given an office. */
  protected readonly acts = computed(() => this.rows().some((r) => r.give || r.me));
  /** What is set beside the offices in the chosen section: disasters, receiving centers or warehouses. */
  protected readonly beside = computed(() => {
    const extra = this.chosen()?.extra;
    return extra ? BESIDE[extra] : '';
  });

  /** Each office with the people who see its records. The Super Admin sees every office and is not counted. */
  private readonly officeRows = computed(() => {
    const cols = this.cols(),
      people = this.scoped(),
      sure = !!cols.length && !this.unread().length;
    return this.offices().map((office) => {
      const by = new Map<string, { who: StaffRow[]; in: DomainSpec[] }>();
      cols.forEach((d, i) => {
        const who = people.filter((p) => p.cells[i].state === 'has' && p.cells[i].ids.includes(office.id)).map((p) => p.who),
          key = who.map((w) => w.person_id).join('|');
        by.set(key, { who, in: [...(by.get(key)?.in ?? []), d] });
      });
      const all = [...by].sort(([, a], [, b]) => Number(!a.who.length) - Number(!b.who.length)),
        nobody = sure && all.every(([, l]) => !l.who.length),
        short = this.shorts().get(office.id) ?? '';
      return {
        id: office.id,
        name: office.name,
        short: short === office.name ? '' : short,
        nobody,
        lines: all.map(([key, l]): PeopleLine => {
          const some = l.who.length > 4 ? l.who.slice(0, 3) : l.who;
          return {
            key,
            who: some,
            more: l.who.length - some.length,
            only: l.in.length === 1 ? l.in[0].key : '',
            where: this.chosen() ? '' : this.sectionWords(l.in),
            tone: l.who.length ? '' : nobody ? 'need' : 'quiet',
          };
        }),
      };
    });
  });
  protected readonly nobodies = computed(() => this.officeRows().filter((o) => o.nobody).length);
  protected readonly officeList = computed(() => {
    const only = this.onlyNobody() && !this.unread().length;
    const all = this.officeRows().filter((o) => textHas(o.name + ' ' + o.short, this.officeQ()) && (!only || o.nobody));
    return this.byName() ? all : all.sort((a, b) => Number(b.nobody) - Number(a.nobody));
  });
  protected readonly visibleOffices = computed(() => pageOf(this.officeList(), this.page(), PAGE).rows);

  protected readonly total = computed(() => (this.view() === 'people' ? this.list() : this.officeList()).length);
  protected readonly totalWords = computed(() =>
    this.view() === 'people' ? counted(this.total(), 'person', 'people') : counted(this.total(), 'office', 'offices'),
  );
  /** Anything that keeps rows out of the list: then there is a way to see all of it again. */
  protected readonly filtered = computed(
    () =>
      !!this.section() ||
      (this.view() === 'people'
        ? !!this.q().trim() || !!this.officeOn() || this.show() !== 'open'
        : !!this.officeQ().trim() || this.onlyNobody()),
  );
  /** What an empty list says, and what to do next. */
  protected readonly nothing = computed(() => {
    const here = this.chosen() ? ' in ' + this.chosen()!.label : '',
      office = this.officeOn();
    if (this.view() === 'offices')
      return !this.offices().length
        ? { empty: 'There are no offices in the list yet.', hint: '' }
        : this.officeQ().trim()
          ? { empty: 'No office matches.', hint: 'Try another word, or press Clear.' }
          : { empty: `Every office has someone${here}.`, hint: 'Press Clear to see all of them.' };
    if (this.q().trim()) return { empty: 'No staff member matches.', hint: 'Try another word, or press Clear.' };
    if (office) return { empty: `Nobody${here} has the ${office.name}.`, hint: 'The Super Admin sees the records of every office.' };
    return {
      empty: this.show() === 'needs' ? `Nobody needs an office${here}.` : 'Nobody is in this list.',
      hint: this.filtered() ? 'Press Clear to see everyone.' : '',
    };
  });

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
      here = this.chosen();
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
          show: offices ? (this.onlyNobody() ? 'nobody' : null) : this.show() === 'open' ? null : this.show(),
          order: this.byName() ? 'name' : null,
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
    this.show.set(Object.hasOwn(SHOWN, show) ? (show as Show) : 'open');
    this.onlyNobody.set(show === 'nobody');
    this.byName.set(q.get('order') === 'name');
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
  private mayGive(p: PersonRow) {
    return this.api.mayChange() && !p.self && this.needs(p);
  }
  private everyOffice(ids: readonly string[]) {
    const all = this.offices();
    return all.length > 1 && all.every((o) => ids.includes(o.id));
  }
  /** Offices by their full names. */
  protected officeWords(ids: readonly string[]): string {
    const all = this.offices();
    if (this.everyOffice(ids)) return `All ${num(all.length)} offices`;
    return ids
      .map((id) => all.find((o) => o.id === id)?.name ?? 'an office that is no longer listed')
      .sort((a, b) => a.localeCompare(b))
      .join(', ');
  }
  /** Offices as staff call them, from A to Z with the one that is asked for in front: up to three, of more the first two. */
  private shortWords(ids: readonly string[]): string {
    if (this.everyOffice(ids)) return this.officeWords(ids);
    const on = this.officeOn()?.id,
      words = ids
        .map((id) => ({ id, name: this.shorts().get(id) ?? 'an office no longer listed' }))
        .sort((a, b) => Number(b.id === on) - Number(a.id === on) || a.name.localeCompare(b.name))
        .map((o) => o.name);
    return words.length > 3 ? `${words.slice(0, 2).join(', ')} and ${num(words.length - 2)} more` : words.join(', ');
  }
  protected sectionWords(sections: readonly DomainSpec[]) {
    return sections.length > 1 && sections.length === this.api.sections().length
      ? `All ${num(sections.length)} sections`
      : listed(sections.map((d) => d.label));
  }
  /** One person over all sections: where the offices are the same they share a line, and what is missing comes first. */
  private officeLines(p: PersonRow): OfficeLine[] {
    const by = new Map<string, Cell[]>();
    for (const c of p.cells) {
      if (c.state === 'closed' || (c.state === 'off' && !c.ids.length)) continue;
      const key = [c.state, ...[...c.ids].sort()].join('|');
      by.set(key, [...(by.get(key) ?? []), c]);
    }
    return [...by]
      .map(([key, cells]): OfficeLine => {
        const { state, ids } = cells[0];
        return {
          key,
          words: state === 'needs' ? 'Needs an office' : state === 'by-role' ? 'None, as their role sets' : this.shortWords(ids),
          full: ids.length ? this.officeWords(ids) : null,
          where:
            this.sectionWords(cells.map((c) => c.d)) +
            (state === 'waiting' ? `: can't open ${cells.length === 1 ? 'it' : 'them'} yet` : ''),
          tone: SEES[state].tone,
        };
      })
      .sort((a, b) => Number(b.tone === 'need') - Number(a.tone === 'need'));
  }
  /** One person in the chosen section: their offices, what is set beside them, and what they see there. */
  private inSection(c: Cell) {
    const { words, tone } = SEES[c.state],
      n = c.ids.length,
      extra = c.held?.extra;
    return {
      offices: n ? this.shortWords(c.ids) : c.state === 'by-role' ? 'None, as their role sets' : 'None',
      full: n ? this.officeWords(c.ids) : null,
      none: !n && c.state !== 'by-role',
      // No list of disasters means all of them, but only beside an office.
      beside: extra?.length ? num(extra.length) : !n ? '–' : c.d.extra === 'events' && extra === null ? 'All' : 'None',
      sees: words || (this.everyOffice(c.ids) ? 'Everything' : counted(n, 'office', 'offices')),
      tone,
      same: c.state === 'has',
    };
  }

  protected setView(v: View) {
    this.view.set(v);
    this.page.set(0);
  }
  /** A quick choice lists exactly those it counts, so what else was chosen goes. Pressed again it is off. */
  protected pick(q: Quick) {
    this.q.set('');
    this.officeQ.set('');
    this.office.set('');
    this.page.set(0);
    if (q.key === 'nobody') {
      this.view.set('offices');
      this.onlyNobody.set(!q.on);
    } else {
      this.view.set('people');
      this.show.set(q.on ? 'open' : q.key);
    }
  }
  protected setSection(key: string) {
    this.section.set(domainSpec(key)?.key ?? '');
    this.page.set(0);
  }
  /** Who has no office can't be found by one, so that choice ends here. */
  protected setOffice(id: string) {
    this.office.set(id);
    if (id && (this.show() === 'needs' || this.show() === 'role')) this.show.set('open');
    this.page.set(0);
  }
  protected setOrder(key: string) {
    this.byName.set(key === 'name');
    this.page.set(0);
  }
  protected search(words: string) {
    (this.view() === 'people' ? this.q : this.officeQ).set(words);
    this.page.set(0);
  }
  protected clear() {
    this.q.set('');
    this.officeQ.set('');
    this.section.set('');
    this.office.set('');
    this.show.set('open');
    this.onlyNobody.set(false);
    this.page.set(0);
    this.focus('#ov-h');
  }
  /** From an office with many people to all of them. */
  protected peopleOf(office: string, only: OfficeDomain | '') {
    this.view.set('people');
    if (only) this.section.set(only);
    this.office.set(office);
    this.show.set('has');
    this.q.set('');
    this.page.set(0);
    this.focus('#ov-h');
  }
  /** A press anywhere on a person's row opens their own page, as their name does. */
  protected openRow(e: Event) {
    const to = rowDoubleClickTarget(e.target);
    if (to && !(window.getSelection?.()?.toString() ?? '').trim()) void this.router.navigateByUrl(to).catch(() => {});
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
  /** Back to the list: to everyone when the choice that led here has nobody left. */
  protected closeReview() {
    if (this.fill()?.running()) return;
    this.review.set(null);
    this.fill.set(null);
    if (this.show() === 'needs' && !this.need().n) this.show.set('open');
    this.focus('#ov-h');
  }

  private focus(selector: string) {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
const settled = <T>(read: Promise<T>): Promise<Settled<T>> =>
  read.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
