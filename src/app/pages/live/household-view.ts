import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MONTHS, fmtDate, manilaDay } from '../../core/dates';
import type { PrintSheet } from '../../core/print';
import {
  EDUCATION,
  FOUR_PS_SECTOR,
  HOUSEHOLD_OPTIONS,
  HouseholdApplication,
  HouseholdMember,
  ageFrom,
  fourPsText,
} from '../../core/residents-api';
import type { AgeCard, AgeTotal } from '../age-cards';
import type { LegendItem, Part, Segment } from '../overview/charts';
import { statusText } from '../../core/status';
import { optionLabel } from '../../core/display-text';

/**
 * The household page's figures (owner-approved redesign, 7 Dec 2026), worked out from the household record the server
 * sends: who lives there, their ages, sexes, sectors, schooling and work, the home's details, and the members'
 * applications. Nothing here is invented: a value that is not recorded is counted as "not recorded", never guessed.
 */

/** A person counted on the charts: alive and not moved out (as the registry counts sectors). */
export const living = (m: HouseholdMember) => !m.deceased_on && !m.moved_out_on;
export const ageOf = (m: HouseholdMember) => m.age ?? ageFrom(m.birthdate);

/** About how much of the timeline's width, in percent, a label's character takes: two labels share a lane only when
 * they are further apart than half their lengths together, so they do not overlap. */
const LABEL_CHAR = 1.4;

/** The household's age groups: the name, the ages, how tall the figure stands, and from and to what age. */
const BANDS: [name: string, ages: string, tall: number, min: number, max: number][] = [
  ['Under 5', '0–4', 15, 0, 4],
  ['Children', '5–17', 22, 5, 17],
  ['Adults', '18–59', 28, 18, 59],
  ['Seniors', '60 and over', 28, 60, 200],
];

/** Who lives in the household by age and sex, as cards (Kim, 18 Dec 2026), with the ages from the youngest to the oldest. */
export function ageCardsOf(people: HouseholdMember[]) {
  const of = (list: HouseholdMember[], sex: string) => list.filter((m) => m.sex === sex).length;
  const card = (key: string, list: HouseholdMember[]) => {
    const male = of(list, 'Male'),
      female = of(list, 'Female'),
      quiet = of(list, 'Prefer not'),
      noSex = list.length - male - female - quiet;
    return {
      key,
      n: String(list.length),
      ...(male + female ? { male: String(male), female: String(female) } : {}),
      // Two different things: nobody has asked yet, and the person was asked and prefers not to say (2 Jan 2027).
      extra: [...(noSex ? [noSex + ' no sex'] : []), ...(quiet ? [quiet + (quiet === 1 ? ' prefers' : ' prefer') + ' not to say'] : [])],
    };
  };
  const cards: AgeCard[] = BANDS.map(([name, ages, tall, lo, hi]) => ({
    ...card(
      name,
      people.filter((m) => ageOf(m) !== null && ageOf(m)! >= lo && ageOf(m)! <= hi),
    ),
    name,
    ages,
    tall,
    senior: lo === 60,
  }));
  const noAge = people.filter((m) => ageOf(m) === null);
  if (noAge.length) cards.push({ ...card('out', noAge), name: 'No age', ages: 'No birth date', tall: 0, out: true });
  const ages = people
    .map(ageOf)
    .filter((a): a is number => a !== null)
    .sort((a, b) => a - b);
  const mid = ages.length / 2;
  const median = ages.length % 2 ? ages[Math.floor(mid)] : Math.round((ages[mid - 1] + ages[mid]) / 2);
  const women = of(people, 'Female'),
    men = of(people, 'Male');
  const total: AgeTotal = {
    n: String(people.length),
    words: [people.length === 1 ? 'member' : 'members'],
    male: String(men),
    female: String(women),
  };
  const range = !ages.length
    ? ''
    : ages.length === 1
      ? 'Age ' + ages[0]
      : 'Ages ' + ages[0] + ' to ' + ages[ages.length - 1] + ' · median ' + median;
  return { cards, total, range, women, men };
}

/** The four sector tiles; the other sectors are named in a line below them when anyone is in one. */
export const SECTOR_TILES = [
  { cls: 'Senior Citizen', label: 'Senior citizen', icon: 'senior' },
  { cls: 'Solo Parent', label: 'Solo parent', icon: 'parent' },
  { cls: '4Ps Beneficiary', label: '4Ps beneficiary', icon: 'home' },
  { cls: 'Person with Disability (PWD)', label: 'PWD', icon: 'access' },
] as const;
const OTHER_SECTORS = [
  { cls: 'Registered Voter', label: 'Registered voter' },
  { cls: 'Farmer', label: 'Farmer' },
  { cls: 'Fisherfolk', label: 'Fisherfolk' },
];
/** A member's sectors as short chips, in the server's order. Senior also by age 60+, as the registry counts it. */
const CHIP: Record<string, string> = {
  'Senior Citizen': 'Senior',
  'Person with Disability (PWD)': 'PWD',
  'Solo Parent': 'Solo parent',
  'Registered Voter': 'Voter',
  '4Ps Beneficiary': '4Ps',
  Farmer: 'Farmer',
  Fisherfolk: 'Fisherfolk',
};
export function sectorsOf(m: HouseholdMember): string[] {
  const own = m.classes ?? [];
  const senior = own.includes('Senior Citizen') || (ageOf(m) ?? 0) >= 60;
  return Object.keys(CHIP).filter((c) => (c === 'Senior Citizen' ? senior : own.includes(c)));
}
export const sectorChips = (m: HouseholdMember) => sectorsOf(m).map((c) => CHIP[c]);
export function sectorCounts(people: HouseholdMember[]) {
  const count = (cls: string) => people.filter((m) => sectorsOf(m).includes(cls)).length;
  return {
    tiles: SECTOR_TILES.map((t) => ({ ...t, n: count(t.cls) })),
    others: OTHER_SECTORS.map((t) => ({ ...t, n: count(t.cls) }))
      .filter((t) => t.n > 0)
      .map((t) => t.label + ' ' + t.n)
      .join(' · '),
  };
}

/** Highest education, in the app's order, light to dark; then the people with none recorded. */
const EDUCATION_TONE: Record<string, string> = {
  'No Formal Education': 'var(--gold-300)',
  Elementary: 'var(--brand-200)',
  'High School': 'var(--brand-300)',
  'Senior High School': 'var(--brand)',
  Vocational: 'var(--brand-600)',
  College: 'var(--brand-700)',
  'Post Graduate': 'var(--brand-900)',
};
export function educationOf(people: HouseholdMember[]): Segment[] {
  const known = [...EDUCATION, ...people.map((m) => m.educational_attainment ?? '').filter((e) => e && !EDUCATION.includes(e))];
  const parts = [...new Set(known)].map((e) => ({
    label: optionLabel(e),
    value: people.filter((m) => m.educational_attainment === e).length,
    tone: EDUCATION_TONE[e] ?? 'var(--slate)',
  }));
  return [...parts, { label: 'Not recorded', value: people.filter((m) => !m.educational_attainment).length, tone: 'var(--line)' }];
}
/** Work: whether an occupation is recorded (the record's own words are shown on each member's row). */
export function workOf(people: HouseholdMember[]): Segment[] {
  const given = people.filter((m) => !!m.occupation?.trim()).length;
  return [
    { label: 'Occupation recorded', value: given, tone: 'var(--brand)' },
    { label: 'Not recorded', value: people.length - given, tone: 'var(--line)' },
  ];
}
export const legendOf = (s: Segment[]): LegendItem[] =>
  s.filter((x) => x.value > 0).map((x) => ({ label: x.label, tone: x.tone, value: String(x.value) }));

/**
 * The Home strip: the household's details as icon tiles. The tile shows a short word for a long option ("Grid" for
 * "Grid-Connected (Meralco/Coop)"); its title and accessible name carry the full option as the app words it
 * ("Grid-connected (electric cooperative)", {@link optionLabel}). The short words are keyed by the stored value.
 */
const SHORT: Record<string, string> = {
  'Rent-Free with Consent': 'Rent-free',
  'Informal Settler': 'Informal settler',
  'Semi-Concrete': 'Semi-concrete',
  'Mixed / Light Materials': 'Light materials',
  'Piped / Communal System': 'Piped',
  'Deep Well': 'Deep well',
  'Shallow Well': 'Shallow well',
  'Bottled / Refilled': 'Bottled',
  'Water-Sealed (Own Use)': 'Sealed, own',
  'Water-Sealed (Shared)': 'Sealed, shared',
  'Open Pit': 'Open pit',
  'Grid-Connected (Meralco/Coop)': 'Grid',
  'Shared / Informal Connection': 'Shared line',
};
export const HOME_FIELDS: [key: string, label: string, icon: string][] = [
  ['housing_ownership', 'Housing', 'home'],
  ['housing_type', 'House', 'wall'],
  ['number_of_rooms', 'Rooms', 'bed'],
  ['electricity_source', 'Power', 'bolt'],
  ['water_source', 'Water', 'drop'],
  ['toilet_facility', 'Toilet', 'toilet'],
  ['has_internet_access', 'Internet', 'wifi'],
  ['monthly_income', 'Income', 'peso'],
];
export function homeTiles(info: Record<string, string | number | boolean | null>) {
  return HOME_FIELDS.map(([key, label, icon]) => {
    const v = info[key];
    const stored = v === null || v === undefined || v === '' ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
    const full = key in HOUSEHOLD_OPTIONS ? optionLabel(stored) : stored;
    return { key, label, icon, full, short: stored ? (SHORT[stored] ?? full) : 'Not recorded' };
  });
}

/** Two facts on each line of the paper, read down the left side first, so the home takes half the height. */
const inPairs = (rows: string[][]): string[][] => {
  const half = Math.ceil(rows.length / 2);
  return rows.slice(0, half).map((r, i) => [...r, ...(rows[half + i] ?? ['', ''])]);
};

/**
 * "Print this household" (testers, 2 Jan 2027): one sheet with the home's details and everybody listed, each family in a
 * table of its own. It says what the page says; who died or moved out stays on it, with the day beside the name.
 */
export function householdSheet(s: {
  name: string;
  lines: string[];
  info: Record<string, string | number | boolean | null>;
  families: { name: string; rows: HouseholdMember[] }[];
  /** The role of whoever prints it. */
  by: string;
}): PrintSheet {
  const none = 'Not recorded';
  const nameOf = (m: HouseholdMember) =>
    m.full_name +
    (m.deceased_on
      ? ' (deceased ' + fmtDate(m.deceased_on) + ')'
      : m.moved_out_on
        ? ' (moved out ' + fmtDate(m.moved_out_on) + (m.moved_to ? ' to ' + m.moved_to : '') + ')'
        : '');
  const sectors = (m: HouseholdMember) => {
    const since = fourPsText(m.four_ps_since);
    return sectorsOf(m)
      .map((c) => optionLabel(c) + (c === FOUR_PS_SECTOR && since ? ' since ' + since : ''))
      .join(', ');
  };
  return {
    title: s.name + ' household',
    org: 'Milagros, Masbate · People & services',
    lines: s.lines,
    by: s.by,
    confidential: true,
    heads: [],
    rows: [],
    empty: '',
    sections: [
      {
        title: 'Home',
        heads: ['Detail', 'What is recorded', 'Detail', 'What is recorded'],
        rows: inPairs(homeTiles(s.info).map((t) => [t.label, t.full || none])),
        empty: 'No home details are recorded.',
      },
      ...s.families.map((f) => ({
        title: f.name + ' family',
        lines: [f.rows.length + (f.rows.length === 1 ? ' person' : ' people') + ' listed'],
        heads: ['Name', 'Relationship', 'Sex', 'Age', 'Work', 'Sectors'],
        rows: f.rows.map((m) => [
          nameOf(m),
          optionLabel(m.relationship_to_head),
          optionLabel(m.sex) || none,
          ageOf(m) ?? none,
          m.occupation?.trim() || none,
          sectors(m) || 'None recorded',
        ]),
        empty: 'Nobody is listed in this family.',
      })),
    ],
  };
}

/** The status order on the Applications donut (the app's labels), and a colour for each from the tokens. */
const STATUS_ORDER = [
  'Draft',
  'Submitted',
  'Pending Review',
  'Under Verification',
  'Under Review',
  'Resubmitted',
  'Assigned',
  'Processing',
  'Approved',
  'Mark to Release',
  'Released',
  'Completed',
  'Rejected',
  'Cancelled',
  'Archived',
];
const STATUS_FILL: Record<string, string> = {
  Draft: 'var(--line)',
  Submitted: 'var(--slate)',
  'Pending Review': 'var(--gold-600)',
  'Under Verification': 'var(--processing-700)',
  'Under Review': 'var(--gold-300)',
  Resubmitted: 'var(--processing-700)',
  Assigned: 'var(--processing-700)',
  Processing: 'var(--processing)',
  Approved: 'var(--brand-300)',
  'Mark to Release': 'var(--brand-600)',
  Released: 'var(--brand)',
  Completed: 'var(--green)',
  Rejected: 'var(--rose)',
  Cancelled: 'var(--muted)',
  Archived: 'var(--muted)',
};
export const statusFill = (s: string) => STATUS_FILL[s] ?? 'var(--slate)';
export function statusParts(counts: { dokyu: Record<string, number> | null; tulong: Record<string, number> | null }): Part[] {
  const all = new Map<string, number>();
  for (const c of [counts.dokyu, counts.tulong]) for (const [s, n] of Object.entries(c ?? {})) all.set(s, (all.get(s) ?? 0) + n);
  const order = (s: string) => (STATUS_ORDER.indexOf(s) + 1 || STATUS_ORDER.length + 1) * 1000;
  return [...all.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([s, n]) => ({ key: s, label: statusText(s), value: n, tone: statusFill(s) }));
}

/** "Dokyu requests" / "Tulong applications", for the sentences about a withheld kind. */
export const kindWords = (w: string[]) => w.map((k) => (k === 'dokyu' ? 'Dokyu requests' : 'Tulong applications')).join(' and ');

/**
 * The 12 months on a line: each application is a mark in its month (Dokyu a ring, Tulong a square, in its status
 * colour) that opens the request. "See all" lists them; a hidden table carries the same rows for screen readers.
 */
@Component({
  selector: 'app-household-timeline',
  imports: [RouterLink],
  template: `
    @if (listing()) {
      <ul class="all" aria-label="Applications in the last 12 months">
        @for (a of items(); track a.id) {
          <li>
            <span [class]="'k ' + a.kind" [style.border-color]="fill(a.status)" [style.background]="a.kind === 'tulong' ? fill(a.status) : null" aria-hidden="true"></span>
            <a class="link" [routerLink]="['/requests', a.kind, a.id]">{{ a.kind === 'dokyu' ? 'Dokyu' : 'Tulong' }} · {{ a.service }}</a>
            <span class="muted">{{ statusText(a.status) }} · {{ day(a.submitted_at) }} · {{ a.member.name }}</span>
          </li>
        }
      </ul>
    } @else {
      <div class="line"><span class="rule" aria-hidden="true"></span>
        @for (m of marks(); track m.a.id) {
          <a [class]="'mk ' + m.a.kind" [style.left.%]="m.x" [style.border-color]="fill(m.a.status)" [style.background]="m.a.kind === 'tulong' ? fill(m.a.status) : null" [routerLink]="['/requests', m.a.kind, m.a.id]" [title]="m.title" [attr.aria-label]="m.title"></a>
          @if (m.label) { <span class="lb" [class.low]="m.low" [style.left.%]="m.x" aria-hidden="true">{{ m.label }}</span> }
        }
      </div>
      <div class="months" aria-hidden="true">@for (m of months(); track $index) { <span>{{ m }}</span> }</div>
      <div class="sr-only"><table>
        <caption>Applications in the last 12 months, oldest first</caption>
        <thead><tr><th scope="col">Filed</th><th scope="col">Kind</th><th scope="col">Service</th><th scope="col">Status</th><th scope="col">Member</th></tr></thead>
        <tbody>
          @for (m of marks(); track m.a.id) {
            <tr><th scope="row">{{ day(m.a.submitted_at) }}</th><td>{{ m.a.kind === 'dokyu' ? 'Dokyu' : 'Tulong' }}</td><td>{{ m.a.service }}</td><td>{{ statusText(m.a.status) }}</td><td>{{ m.a.member.name }}</td></tr>
          } @empty { <tr><td colspan="5">None</td></tr> }
        </tbody>
      </table></div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .line { position: relative; height: var(--s-8); margin: var(--s-5) 0; }
    .rule { position: absolute; left: 0; right: 0; top: 50%; height: var(--s-0); background: var(--line); }
    .mk:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .mk { position: absolute; top: 50%; width: 16px; height: 16px; box-sizing: border-box; transform: translate(-50%, -50%); border: 3px solid; background: var(--white); }
    .mk.dokyu, .k.dokyu { border-radius: 50%; } .mk.tulong, .k.tulong { border-radius: 3px; }
    .lb { position: absolute; top: calc(-1 * var(--s-4)); transform: translateX(-50%); font-size: var(--fs-3xs); color: var(--text); white-space: nowrap; max-width: 7rem; overflow: hidden; text-overflow: ellipsis; }
    .lb.low { top: auto; bottom: calc(-1 * var(--s-4)); }
    .months { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); font-size: var(--fs-3xs); color: var(--muted); text-align: center; }
    .all { position: relative; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); max-height: 9rem; overflow-y: auto; }
    .all li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); font-size: var(--fs-sm); }
    .k { flex: none; width: 10px; height: 10px; box-sizing: border-box; border: 2px solid; background: var(--white); }
  `,
})
export class HouseholdTimeline {
  protected readonly statusText = statusText;
  readonly items = input<HouseholdApplication[]>([]);
  /** The first day counted (YYYY-MM-DD, the 1st of the first month). */
  readonly from = input('');
  readonly listing = input(false);
  protected readonly fill = statusFill;
  protected readonly day = (iso: string) => fmtDate(iso);
  private readonly start = computed(() => {
    const [y, m] = (this.from() || manilaDay()).split('-').map(Number);
    return { y, m: m - 1 };
  });
  protected readonly months = computed(() => Array.from({ length: 12 }, (_, i) => MONTHS[(this.start().m + i) % 12]));
  protected readonly marks = computed(() => {
    const s = this.start();
    const sorted = [...this.items()].sort((a, b) => a.submitted_at.localeCompare(b.submitted_at));
    const labelled = sorted.length <= 8;
    // A label takes the lane (above, then below) whose last label is far enough away, or is left out: the mark's
    // title and accessible name still carry it.
    const last = [
      { x: -100, n: 0 },
      { x: -100, n: 0 },
    ];
    return sorted.map((a, i) => {
      const d = manilaDay(a.submitted_at);
      const [y, m, day] = d.split('-').map(Number);
      const month = (y - s.y) * 12 + (m - 1 - s.m);
      const x = Math.min(99, Math.max(1, ((Math.max(0, Math.min(11, month)) + (day - 1) / 31) / 12) * 100));
      const kind = a.kind === 'dokyu' ? 'Dokyu' : 'Tulong';
      const n = a.service.length;
      const lane = [i % 2, 1 - (i % 2)].find((l) => x - last[l].x >= ((last[l].n + n) / 2) * LABEL_CHAR);
      if (labelled && lane !== undefined) last[lane] = { x, n };
      return {
        a,
        x: +x.toFixed(2),
        low: lane === 1,
        label: labelled && lane !== undefined ? a.service : '',
        title: kind + ' · ' + a.service + ' · ' + statusText(a.status) + ' · ' + fmtDate(a.submitted_at) + ' · ' + a.member.name,
      };
    });
  });
}
