import { signalsNamed } from '../../core/advisory-drafts';
import { CentresInside, listed, placesOf } from '../../core/centres-inside';
import { dayTime, fmtDate } from '../../core/dates';
import {
  DisasterItem,
  HAZARD_LABEL,
  LEVEL_LABEL,
  type Hazard,
  type Level,
  lateText,
  showsLevel,
  sitrepOverdue,
  untilText,
} from '../../core/disasters-api';
import { RegisterItem, typeLabel } from '../../core/incident-register-api';
import { num } from '../../core/money';
import type { PrintSection, PrintSheet } from '../../core/print';
import type { ReliefCycle } from '../../core/relief-api';
import { noAdvisoryLine } from '../../core/advisory-scope';
import { DISASTER_STATE_LABEL, phaseLabel } from '../../core/status';
import { isClosed } from './incident-map';
import { NOT_IN_ACCESS } from '../../core/refused-read';
import { operationStatus } from './relief-operations';

/** One relief operation of the disaster, with the families handed out to (null when it could not be counted). */
export interface ReliefNow {
  op: ReliefCycle;
  served: { n: number; more: boolean } | null;
}
export interface AdvisoryNow {
  title: string;
  level: string;
  area: string;
  published_at: string;
}
/**
 * FI-18 (24 Dec 2026): what the disaster page has read, for the Mayor's one page. Each part is null when the person
 * cannot see it or it could not be read; its `say` then names why on the sheet.
 */
export interface Situation {
  item: DisasterItem;
  /** When `item` was read, if it could not be read again for this sheet (E5): its own figures are as of then. */
  asOf?: number | null;
  incidents: RegisterItem[] | null;
  incMore: boolean;
  /** Centers now, for the person's barangays (the server does not split them by disaster). */
  centres: CentresInside | null;
  centresSay: string;
  relief: ReliefNow[] | null;
  reliefSay: string;
  advisories: AdvisoryNow[] | null;
  advSay: string;
  advLinked: boolean;
  /** The barangays a limited person's centers and advisories are for (core/advisory-scope.ts); '' for whole-town staff. */
  ownArea?: string;
  /** `relief` holds only the operations of the printing person's own relief office (everyone but the Super Admin). */
  ownRelief?: boolean;
}

/**
 * Matrix S S2.69 (25 Dec 2026): the Mayor's sheet listed "Typhoon Dante, Signal no. 2: … get ready to move" as in effect
 * while Dante was at Signal no. 3. Raising (or lifting) the signal does not replace an advisory, and the server keeps it in
 * effect until it is withdrawn, replaced or expires. It stays listed, since it is still published, and is pointed out to
 * replace. '' when it names no signal or the one the disaster is at, or when it is not about this disaster (advisories not
 * linked to a disaster count only when their title names it).
 */
export function outdatedSignal(a: { title: string }, d: { name: string; hazard: Hazard; level: Level }, linked: boolean): string {
  const named = signalsNamed(a.title);
  if (!named.length || !showsLevel(d)) return '';
  if (!linked && !a.title.toLowerCase().includes(d.name.trim().toLowerCase())) return '';
  const now = Number(/^signal_([1-5])$/.exec(d.level)?.[1] ?? 0);
  if (named.includes(now)) return '';
  const says = 'Names Signal no. ' + named.join(' or ') + '; ' + d.name;
  return now ? `${says} is at Signal no. ${now} now` : `${says} has no signal now`;
}

/** The order phases are read in, so the sheet lists them as the work moves. */
const PHASE_ORDER = ['received', 'validated', 'dispatched', 'responding', 'closure_review'].map((k) => phaseLabel(k));
const phaseKey = (x: RegisterItem) => (x.kind === 'command' ? x.phase : x.legacy_status) ?? '';
const NOT_MINE = NOT_IN_ACCESS + '.';

/** A relief operation is open until it is closed (the Relief operations page's own rule). */
export const reliefOpen = (c: Pick<ReliefCycle, 'active' | 'closed_at'>) => c.active && !c.closed_at;

/** "Next SitRep (no. 5) due 24 Dec 2026, 3:00 PM, in 2 h; then every 6 hours", or overdue, or none due. */
export function nextSitrepLine(item: DisasterItem, now = Date.now()): string {
  const sr = item.sitrep;
  if (!sr) return '';
  if (!sr.next_due_at) return item.disaster.state === 'completed' ? 'No SitRep is due: this disaster is completed.' : '';
  const no = 'Next SitRep (no. ' + (sr.count + 1) + ') ';
  const every = sr.every_hours ? '; then every ' + (sr.every_hours === 1 ? 'hour' : sr.every_hours + ' hours') : '';
  return sitrepOverdue(sr, now)
    ? no + 'is overdue: ' + lateText(sr.next_due_at, now) + ' (' + dayTime(sr.next_due_at, now) + ')' + every
    : no + 'due ' + dayTime(sr.next_due_at, now) + ', ' + untilText(sr.next_due_at, now) + every;
}

/** "25 Dec, 2:10 PM": when the disaster's own figures were read, on a sheet they could not be read again for; else ''. */
const readOn = (s: Situation, now: number) => (s.asOf ? dayTime(s.asOf, now) : '');
/**
 * E5 (25 Dec 2026): on a weak signal the disaster itself could not be read again, and a sheet printed at 9 PM gave the
 * signal level, incidents, damage and next SitRep of 2 PM as those of now. It says from when they are; the parts that
 * hold such a figure say it too.
 */
function oldLine(s: Situation, now: number): string {
  const was = readOn(s, now),
    f = s.item.figures;
  if (!was) return '';
  return (
    'This disaster could not be read again when this was printed. From ' +
    was +
    ', and perhaps changed since: ' +
    listed(
      [
        showsLevel(s.item.disaster) ? 'the signal level and state' : 'the state',
        f.incidents ? 'the number of incidents' : '',
        f.evacuees_recorded?.families || f.evacuees_recorded?.people ? 'the imported evacuee lists' : '',
        f.casualties ? 'the dead, injured and missing' : '',
        f.damage ? 'the damage figures' : '',
        s.item.sitrep ? 'the next SitRep' : '',
      ].filter(Boolean),
      5,
    ) +
    '.'
  );
}

function incidentParts(s: Situation, now: number): PrintSection[] {
  const inc = s.item.figures.incidents,
    rows = s.incidents,
    was = readOn(s, now);
  if (!inc && !rows) {
    return [{ title: 'Incidents', heads: ['Phase', 'Reports'], rows: [], empty: NOT_MINE }];
  }
  const all = rows ?? [],
    open = all.filter((x) => !isClosed(phaseKey(x))),
    by = new Map<string, number>();
  for (const x of open) {
    const p = phaseLabel(phaseKey(x));
    by.set(p, (by.get(p) ?? 0) + 1);
  }
  const rank = (p: string) => (PHASE_ORDER.includes(p) ? PHASE_ORDER.indexOf(p) : PHASE_ORDER.length);
  const phases: (string | number)[][] = [...by]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([p, n]) => [p, num(n)]);
  const closed = all.length - open.length;
  if (rows && closed) phases.push(['Closed', num(closed)]);
  const oldest = [...open]
    .sort((a, b) => a.received_at.localeCompare(b.received_at))
    .slice(0, 5)
    .map((x) => [x.ref, typeLabel(x.type), x.barangay || 'Not recorded', phaseLabel(phaseKey(x)), dayTime(x.received_at, now)]);
  // 25 Dec 2026: only the newest 100 linked reports are read, so an open one older than those was missing without a word.
  const newest = rows && s.incMore && (!inc || inc.open > open.length) ? 'the newest ' + num(all.length) + ' linked reports' : '';
  return [
    {
      title: 'Incidents by phase',
      lines: [
        inc ? num(inc.open) + ' open of ' + num(inc.total) + ' linked to this disaster' + (was ? ', as read on ' + was : '') : '',
        rows && s.incMore ? 'Phases counted from the newest ' + num(all.length) + ' linked reports' : '',
      ],
      heads: ['Phase', 'Reports'],
      rows: phases,
      empty: rows ? 'No incident report is linked to this disaster.' : 'The reports could not be read.',
    },
    {
      title: 'Oldest open incidents',
      lines: newest ? ['Only among ' + newest + '; older ones may still be open'] : [],
      heads: ['Reference', 'Type', 'Barangay', 'Phase', 'Received'],
      rows: oldest,
      empty: !rows ? 'The reports could not be read.' : newest ? 'None of ' + newest + ' is open.' : 'No incident is open.',
    },
  ];
}

/** The centers named on the sheet, so it stays about one page. */
const FULLEST = 5;
/**
 * E1 and EC-1 (25 Dec 2026): the Mayor read "No one is in a center now" while a center whose approval had ended held 60
 * people. Everyone checked in is counted, and what the count leaves out is said (core/centres-inside.ts). The families on
 * the disaster's imported evacuee list stand beside it, as on the Evacuation tab and in a SitRep.
 */
function centresPart(s: Situation, now: number): PrintSection {
  const c = s.centres,
    lists = s.item.figures.evacuees_recorded,
    was = readOn(s, now),
    inside = (c?.centres ?? []).filter((x) => (x.present ?? 0) > 0),
    fig = (v: number | null, one: string, many: string) => (v === null ? 'Not counted ' + many : num(v) + ' ' + (v === 1 ? one : many)),
    lines: string[] = [];
  if (c)
    lines.push(
      (c.floor && c.people !== null ? 'At least ' : '') +
        fig(c.people, 'person', 'people') +
        ' · ' +
        fig(c.families, 'family', 'families') +
        (c.open === null ? '' : ' · ' + num(c.open) + (c.open === 1 ? ' open center' : ' open centers')) +
        (c.left === null ? '' : ' · ' + fig(c.left, 'place', 'places') + ' left'),
      ...c.printNotes,
    );
  if (lists && (lists.families > 0 || lists.people > 0))
    lines.push(
      'Evacuees on record (imported lists): ' +
        fig(lists.families, 'family', 'families') +
        ' · ' +
        fig(lists.people, 'person', 'people') +
        (was ? ', as read on ' + was : '') +
        (c ? ', kept apart from the count above' : ''),
    );
  if (c)
    lines.push(
      (s.ownArea
        ? 'Only the centers in ' + s.ownArea + ', not the whole municipality, and not only for this disaster.'
        : c.complete
          ? 'All centers in the municipality, not only for this disaster.'
          : 'Not only for this disaster.') +
        (inside.length > FULLEST
          ? ' The ' + FULLEST + ' fullest of the ' + num(inside.length) + ' centers with people inside:'
          : inside.length
            ? ' Fullest first:'
            : ''),
    );
  return {
    title: 'People in evacuation centers',
    lines,
    heads: ['Center', 'People inside', 'Capacity'],
    rows: inside.slice(0, FULLEST).map((x) => [x.name, num(x.present ?? 0), placesOf(x)]),
    empty: !c
      ? s.centresSay || NOT_MINE
      : c.people
        ? 'The centers could not be listed.'
        : c.complete
          ? 'No one is in a center' + (s.ownArea ? ' in ' + s.ownArea : '') + ' now.'
          : c.people === null
            ? 'The people in the centers could not be counted.'
            : 'No one is in the centers counted here.',
  };
}

/** S15: the approved numbers of dead, injured and missing; nothing while nobody was recorded, or for whoever doesn't get them. */
function casualtyPart(s: Situation, now: number): PrintSection[] {
  const c = s.item.figures.casualties,
    was = readOn(s, now);
  if (!c) return [];
  return [
    {
      title: 'Dead, injured and missing',
      lines: [
        was ? 'As read on ' + was : '',
        c.list_number ? 'From approved list ' + num(c.list_number) : 'No list is approved yet, so nobody is counted here.',
        c.waiting ? num(c.waiting) + (c.waiting === 1 ? ' entry is' : ' entries are') + ' still to be checked or approved' : '',
      ],
      heads: ['', 'People'],
      rows: c.list_number
        ? [
            ['Dead', num(c.dead)],
            ['Injured', num(c.injured)],
            ['Missing', num(c.missing)],
          ]
        : [],
      empty: '',
    },
  ];
}

function damagePart(s: Situation, now: number): PrintSection {
  const d = s.item.figures.damage,
    was = readOn(s, now),
    known = (v: number | null) => (v === null ? 'Not counted' : num(v));
  return {
    title: 'Damage by barangay (validated reports)',
    lines: d
      ? [
          was ? 'As read on ' + was : '',
          num(d.validated) +
            ' of ' +
            num(d.assessments) +
            ' reports validated · ' +
            known(d.families) +
            ' families · ' +
            known(d.people) +
            ' people affected',
          // Matrix S S2.69: the houses damaged were asked first and were not on the sheet; the disaster read carries them.
          'Houses damaged: ' + known(d.houses_total) + ' totally · ' + known(d.houses_partial) + ' partly',
        ]
      : [],
    heads: ['Barangay', 'Families', 'People'],
    rows: (d?.by_barangay ?? []).map((b) => [b.barangay, known(b.families), known(b.people)]),
    empty: d ? 'No damage report is validated yet.' : NOT_MINE,
  };
}

/**
 * D2 (25 Dec 2026): the MDRRMO's sheet told the Mayor "No relief operation is recorded for this disaster" while the MSWDO's
 * was handing out. The Mayor reads it, not the person who printed it, so it says whose operations these are, not "yours".
 */
function reliefPart(s: Situation): PrintSection {
  const r = s.relief;
  return {
    title: 'Relief operations',
    lines: r?.length
      ? [
          ...(s.ownRelief
            ? [
                'Families served: families whose relief was handed out, in the relief programs and barangays open to the person who printed this page',
                'Only the relief operations of the office that printed this page are listed; another office may have one',
              ]
            : ['Families served: families whose relief was handed out']),
        ]
      : [],
    heads: ['Operation', 'State', 'Families served'],
    rows: (r ?? []).map((x) => [
      x.op.name,
      operationStatus(x.op).label,
      x.served ? num(x.served.n) + (x.served.more ? '+' : '') : 'Not counted',
    ]),
    empty: !r
      ? s.reliefSay || NOT_MINE
      : s.ownRelief
        ? 'No relief operation of the office that printed this page is recorded for this disaster. Another office may have one.'
        : 'No relief operation is recorded for this disaster.',
  };
}

function advisoryPart(s: Situation, now: number): PrintSection {
  const a = s.advisories,
    old = (x: AdvisoryNow) => outdatedSignal(x, s.item.disaster, s.advLinked);
  return {
    title: s.advLinked ? 'Advisories for this disaster' : 'Advisories in effect',
    lines: [
      ...(a && !s.advLinked && a.length ? ['Every advisory in effect now: advisories are not linked to a disaster yet'] : []),
      ...(a?.length && s.ownArea
        ? ['Only those that go to ' + s.ownArea + ' and nowhere else; ones for the whole municipality are not listed']
        : []),
      // Matrix S S2.69: an advisory naming another signal is said, so the Mayor does not read it as today's.
      ...(a ?? []).filter(old).map((x) => `Out of date: “${x.title}”. ${old(x)}; a new advisory is needed.`),
    ],
    heads: ['Advisory', 'Level', 'Area', 'Published'],
    rows: (a ?? []).map((x) => [
      x.title,
      x.level + (old(x) ? ' · out of date' : ''),
      x.area || 'Not recorded',
      dayTime(x.published_at, now),
    ]),
    empty: a ? noAdvisoryLine(s.ownArea ?? '') : s.advSay || NOT_MINE,
  };
}

/**
 * FI-18: the Mayor's one page for a disaster, from what the disaster page reads: incidents by phase and the oldest open
 * ones, people in centers and the fullest centers, validated damage by barangay, relief operations with the families
 * served, the advisories in effect, and when the next SitRep is due.
 */
export function situationSheet(s: Situation, by: string, now = Date.now()): PrintSheet {
  const d = s.item.disaster;
  const head = [
    HAZARD_LABEL[d.hazard],
    ...(showsLevel(d) ? [LEVEL_LABEL[d.level]] : []),
    DISASTER_STATE_LABEL[d.state],
    'started ' + fmtDate(d.started_on) + (d.ended_on ? ', ended ' + fmtDate(d.ended_on) : ''),
  ].join(' · ');
  return {
    title: d.name + ': situation now',
    lines: [head, nextSitrepLine(s.item, now), oldLine(s, now)],
    heads: [],
    rows: [],
    empty: '',
    by,
    sections: [
      ...incidentParts(s, now),
      centresPart(s, now),
      ...casualtyPart(s, now),
      damagePart(s, now),
      reliefPart(s),
      advisoryPart(s, now),
    ],
  };
}
