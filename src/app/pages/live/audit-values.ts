import { fieldLabel, fieldNames } from '../../core/audit-fields';
import { AuditEntry, AuditNames, changedKeys, isView, retentionRule, sentWhole } from '../../core/audit-labels';
import { dateTime, fmtDate } from '../../core/dates';
import { displayLabel } from '../../core/display-text';
import { peso } from '../../core/money';
import { TABS, tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { APP_SCREENS } from './content-areas';

/**
 * What an audit entry changed, in words, for a record's history (L6, 26 Dec 2026): statuses, dates and lists as staff
 * read them elsewhere; only the difference of a list or of what someone can do; the names of private details without their
 * values; never an id, a code or "2 details → 2 details".
 */
export interface Change {
  label: string;
  before: string;
  after: string;
  /** Said instead of before → after: a value that was only set, or what happened to a picture. */
  note?: string;
  /** Said instead of both, name by name, so a page can shorten a long list. */
  names?: string[];
  /** Added or taken away, for the sign before it. */
  sign?: '+' | '-';
}
/** A line with one thing to say. */
const say = (label: string, note: string, sign?: '+' | '-'): Change => ({ label, before: '', after: '', note, ...(sign ? { sign } : {}) });
const list = (label: string, names: string[], sign?: '+' | '-'): Change => ({
  label,
  before: '',
  after: '',
  names,
  ...(sign ? { sign } : {}),
});

/** What an empty value reads as. */
export const NONE = '—';

type Saved = Record<string, unknown>;
const obj = (v: unknown): Saved => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Saved) : {});
const any = (o: Saved) => Object.keys(o).length > 0;
const empty = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) ? !v.length : typeof v === 'object' && !any(v as Saved));

/** Bookkeeping: it changes with every save, or repeats what the entry says already. */
const QUIET = new Set([
  'id',
  'version',
  'revision',
  'etag',
  'schema',
  'contract',
  'key',
  'person_id',
  'profile_id',
  'customized_at',
  'created_at',
  'updated_at',
  // When a step inside the record was taken: the entry has its own time.
  'at',
  'set_at',
  'set_by',
  'seeded',
  'request_id',
  'actor_user_id',
  'entity',
  'entity_id',
  'attached_to',
  // Codes behind a name the entry already says in words ("Gave … the role MDRRMO staff").
  'role_key',
  // The server's own mark on a role: whether the LGU's list of offices has its office.
  'listed',
  // How the server came to it, for its own use.
  'changed',
  'fields',
  'diff',
  'ruling',
  // Why a request went back to the list: the sentence says it.
  'because',
  'route',
  'params',
  'filter',
]);
const plain = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
const quiet = (key: string) => QUIET.has(plain(key)) || /_(?:version|revision|hash|uuid|fingerprint|sha256|token|cursor)$/.test(plain(key));
/** The server's word for a private value: its name is in the log, never what it is. */
const WITHHELD = '[withheld]';
/** An id or a hash: long, without a space, with digits in it. */
const ID = /^(?=\S*\d)[A-Za-z0-9_-]{20,}$/;
const isId = (v: unknown) => typeof v === 'string' && ID.test(v);
/** Pictures are kept by an id that says nothing: the change says only that one was added, changed or taken off. */
const PICTURE = /(^|_)(photo|image)_file_id$/;
/** Who did it or whose turn it is: by name where the reader may see names, else left to the entry's own "by". */
const PERSON = /(?:^|_)(?:user|person|actor|account)_id$|_by$/;
const PLACE = /^(?:lat|lng|latitude|longitude)$/;
/** Fields that hold one of the server's own words ("needs_information", "walk-in"), never a sentence somebody typed. */
const CODED =
  /(?:^|_)(?:status|phase|stage|state|kind|type|decision|outcome|result|channel|priority|severity|urgency|method|source|mode|level|category|purpose|resolution|condition|audience|action|reason_code)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** A long text is cut: the history says that it changed, the record's page has all of it. */
const LONG = 180;

/**
 * Records about residents: everybody with the Audit log reads their history, also staff without the Residents pages. The
 * server of 26 Dec 2026 withholds only the private details it knows by name, so a family's income, its health needs and who
 * collected a document still arrive with their values. The page tells what the server after it sends (audit/policy.ts
 * KEPT_ON_RESIDENT_RECORDS, change both): which record, how far it is, LGU names, its own numbers, days and amounts, and
 * what staff wrote when they decided. Of everything else it says the name only.
 */
const ABOUT_RESIDENTS = new Set(
  (
    'resident resident_account resident_user individual_photo household family family_vulnerability verification_submission ' +
    'duplicate_candidate resident_id id_scan verified_resident_qr wallet_id signature master_file privacy_request problem_report ' +
    'request request_chat payment incident incident_chat command_incident evacuation_family evacuation_assistance ' +
    'evacuation_planning_source relief_intake relief_request relief_operation relief_distribution_reference barangay_update ' +
    'alert_membership file import reconciliation'
  ).split(' '),
);
const about = (entity?: string) => !!entity && ABOUT_RESIDENTS.has(entity);
const TOLD = new Set(
  (
    'ref reference reference_no record_ref refund_ref or_number number request resident resident_no namespace ' +
    'status account_status legacy_status receiving_status queue stage state phase kind type purpose form method id_checked ' +
    'decision disposition resolution outcome result reason_code code blocked active from has_photo mobile_source removed_source ' +
    'received_via registration_channel barangay service_key program_key program_label item_label lot_label unit_code received ' +
    'claimed_by released_by decided_by by attempt generation fee on_hand reserved quarantined available stock_effect date ' +
    'valid_until eligible_from expires_on matched discrepancies selected_count rows row_no created linked duplicate failed ' +
    'skipped removed merged ' +
    // What staff wrote in their own words.
    'reason remarks note reply decision_reason correction_reason citizen_reason close_reason finish_note'
  ).split(' '),
);
const TOLD_ENDING = /(?:^|_)(?:ids?|version|revision|centavos|quantity)$/;
/** Private as a whole: what a resident reported, and whether a family member needs this help. */
const GROUPS = new Set(['intake', 'assessment', 'medical', 'mobility', 'assisted']);
/** A private value: its name may be said, never what it is. A group or a list of details is looked into, detail by detail. */
function isPrivate(k: string, v: unknown, entity?: string): boolean {
  if (v === WITHHELD) return true;
  const key = plain(k);
  if (!about(entity) || empty(v)) return false;
  if (GROUPS.has(key)) return true;
  if (typeof v === 'object' && !(Array.isArray(v) && v.some((x) => typeof x !== 'object'))) return false;
  // Whether somebody was born, died or moved is private as well.
  if (key === 'kind' && entity === 'barangay_update') return true;
  return !TOLD.has(key) && !TOLD_ENDING.test(key) && !(key.endsWith('_at') && typeof v === 'string' && STAMP.test(v));
}

function textWords(key: string, v: string, names?: AuditNames): string {
  if (DAY.test(v)) return fmtDate(v);
  if (STAMP.test(v)) return dateTime(v);
  // Where a banner goes: the app screen's name, as the banner's own page says it.
  if (key === 'link' && APP_SCREENS[v]) return APP_SCREENS[v];
  const known = names?.people.get(v) ?? names?.barangays?.get(v);
  if (known) return known;
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(v)) return plainKey(v);
  if (CODED.test(key) && /^[a-z][a-z0-9]*(?:[- ][a-z0-9]+)*$/.test(v)) return plainKey(v.replace(/[- ]/g, '_'));
  return v.length > LONG ? v.slice(0, LONG).trimEnd() + '…' : v;
}
/** Whose requests somebody with a role sees, in the words of the role's own page (`role-parts.ts`). */
const ROLE_OFFICES: Readonly<Record<string, string>> = {
  own: 'Its own office',
  all: 'Every office',
  list: 'Offices that were chosen',
  none: 'No office',
};
/** A saved value in words: a list joined, yes or no, dates as dates, an amount in pesos. */
export function valueWords(key: string, v: unknown, names?: AuditNames, entity?: string): string {
  if (empty(v)) return key === 'tabs' || key === 'grant' ? 'Nothing' : NONE;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return key.endsWith('_centavos') ? peso(v) : String(v);
  if (key === 'scope' && v === 'lgu') return 'Whole LGU';
  // Only a role has this one: each person with it works for their own barangays.
  if (key === 'scope' && v === 'barangay') return 'Own barangays';
  if (key === 'mode' && entity === 'role' && typeof v === 'string' && ROLE_OFFICES[v]) return ROLE_OFFICES[v];
  if (typeof v === 'string') return textWords(key, v, names);
  if (Array.isArray(v)) {
    if (key === 'office_access' || key === 'officeAccess')
      return v.length === 1 ? 'Set in 1 Sakuna section' : `Set in ${v.length} Sakuna sections`;
    const said = v.map((x) => nameIn(key, x, names, entity));
    return said.every(Boolean) ? said.join(', ') : v.length === 1 ? '1 item' : v.length + ' items';
  }
  if (key === 'tabs' || key === 'grant') return sections(v).join(', ');
  const n = Object.keys(obj(v)).length;
  return n === 1 ? '1 detail' : n + ' details';
}

/** What an entry of a list is called: its words, or the name it carries; '' for an id and for one without a name. */
function nameIn(key: string, x: unknown, names?: AuditNames, entity?: string): string {
  if (typeof x === 'string') {
    const said = x === WITHHELD ? '' : textWords(key, x, names);
    return said === x && isId(x) ? '' : said;
  }
  if (typeof x === 'number' || typeof x === 'boolean') return valueWords(key, x, names);
  const o = obj(x);
  for (const k of ['name', 'label', 'title', 'question', 'reference', 'ref', 'item_name']) {
    const own = o[k];
    if (typeof own === 'string' && own && !isPrivate(k, own, entity) && !isId(own)) return own;
  }
  return (typeof o['person_id'] === 'string' && names?.people.get(o['person_id'])) || '';
}
/** Who could open a program that was deleted: the people by name, the roles counted. */
function whoCould(v: Saved, names?: AuditNames): string[] {
  const people = strings(v['people']),
    known = people.flatMap((p) => names?.people.get(p) ?? []),
    count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : []);
  return [...known, ...count(people.length - known.length, 'staff member'), ...count(strings(v['roles']).length, 'role')];
}

/** A value as JSON with every object's keys sorted, so the same value saved in another order is not a change. */
function canonical(v: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sort)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, sort((x as Saved)[k])]),
          )
        : x;
  return JSON.stringify(sort(v ?? null));
}

// ---- What someone or a role can do: sections → pages and items → actions ----

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const words = (key: string) => key.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** In the side menu's order, so the same sections never read as a change (owner, 19 Dec 2026). */
const menuOrder = (tree: unknown) => {
  const at = (t: string) => TABS.findIndex((x) => x.key === t);
  return Object.keys(obj(tree)).sort((x, y) => at(x) - at(y));
};
const sections = (tree: unknown) => menuOrder(tree).map((t) => tabByKey(t)?.label ?? words(t));
/** What the one can do and the other can't: whole sections by name, else "Sakuna › Incident reports (Approve)". */
function moreIn(one: unknown, other: unknown): string[] {
  return menuOrder(one).flatMap((t) => {
    const tab = tabByKey(t),
      section = tab?.label ?? words(t);
    if (!(t in obj(other))) return [section];
    const has = obj(obj(one)[t]),
      had = obj(obj(other)[t]);
    const pages = new Map<string, string[]>();
    for (const slug of strings(has['subs']))
      if (!strings(had['subs']).includes(slug)) pages.set(displayLabel(tab?.subs.find((s) => s.slug === slug)?.label ?? words(slug)), []);
    for (const [item, actions] of Object.entries(obj(has['items']))) {
      const before = strings(obj(had['items'])[item]),
        more = strings(actions).filter((x) => !before.includes(x));
      if (more.length) pages.set(displayLabel(item), more.map(displayLabel));
    }
    return [...pages].map(([page, actions]) => `${section} › ${page}` + (actions.length ? ` (${actions.join(', ')})` : ''));
  });
}

// ---- Field by field ----

interface Telling {
  names?: AuditNames;
  /** The kind of record, for a name that depends on it ("Payment no."). */
  entity?: string;
  /** The sentence above the lines. */
  says?: string;
  /** When the entry was made: a time saved with it ("Closed: today, 3:42 PM") says nothing new. */
  at?: string;
  /** Something new or deleted: its private details are left out, not named one by one. */
  whole?: boolean;
  /** Fields that changed and are private. */
  hidden: string[];
  /** Fields that were told, or left out on purpose. */
  told: Set<string>;
}
const telling = (more: Omit<Telling, 'hidden' | 'told'>): Telling => ({ ...more, hidden: [], told: new Set() });
/** What the sentence may say already. */
const NAMING = /^(?:name|title|label|ref|reference|reference_no|alt|question|hall_name|post_title|role)$/;
const FIRST = ['status', 'phase', 'stage', 'state', 'decision', 'outcome'];
/** How it ended comes first; the rest in the order it was saved. */
const inOrder = (keys: string[]) => [...FIRST.filter((k) => keys.includes(k)), ...keys.filter((k) => !FIRST.includes(k))];
const sameTime = (v: unknown, at?: string) =>
  !!at && typeof v === 'string' && STAMP.test(v) && Math.abs(Date.parse(v) - Date.parse(at)) < 120_000;

/** The entries of a list: which came, which went, which changed. */
function listChanges(key: string, label: string, was: unknown[], now: unknown[], t: Telling): Change[] {
  const same = (x: unknown): string => {
    const o = obj(x),
      own = ['id', 'key', 'code', 'item_id', 'individual_id', 'family_id', 'name', 'label', 'title'].find(
        (k) => typeof o[k] === 'string' || typeof o[k] === 'number',
      );
    return own ? own + ':' + String(o[own]) : canonical(x);
  };
  const before = new Map(was.map((x) => [same(x), x] as const)),
    after = new Map(now.map((x) => [same(x), x] as const));
  const line = (what: string, xs: unknown[], sign?: '+' | '-') => {
    const said = xs.map((x) => nameIn(key, x, t.names, t.entity));
    return !xs.length
      ? []
      : [said.every(Boolean) ? list(`${label} ${what}`, said, sign) : say(`${label} ${what}`, String(xs.length), sign)];
  };
  const out = [
    ...line(
      'added',
      now.filter((x) => !before.has(same(x))),
      '+',
    ),
    ...line(
      'taken away',
      was.filter((x) => !after.has(same(x))),
      '-',
    ),
    ...line(
      'changed',
      now.filter((x) => before.has(same(x)) && canonical(before.get(same(x))) !== canonical(x)),
    ),
  ];
  return out.length ? out : [say(label, 'Put in another order')];
}

/**
 * App content keeps its words in `live` and `draft` copies: a change to one is told field by field (content-21). Where
 * the entry did not keep the copy before it, each field says only what it became.
 */
function copyChanges(k: 'live' | 'draft', was: unknown, now: unknown, t: Telling): Change[] {
  const a = obj(now),
    b = obj(was);
  if (!any(a)) return k === 'draft' && any(b) ? [say('Unpublished changes', 'Discarded')] : [];
  if (any(b)) return differences(b, a, 1, t);
  return differences(Object.fromEntries(Object.keys(a).map((x) => [x, null])), a, 1, t).map((c) =>
    c.names || c.note ? c : say(c.label, c.after),
  );
}

/** One field that is not the same any more. `place` is what the portal adds to a saved number to show it. */
function oneChange(k: string, was: unknown, now: unknown, depth: number, t: Telling, place = 0): Change[] {
  const key = plain(k),
    label = fieldLabel(k, t.entity);
  if (isPrivate(k, was, t.entity) || isPrivate(k, now, t.entity)) {
    t.hidden.push(k);
    return [];
  }
  if (PICTURE.test(key)) return [say('Picture', empty(now) ? 'Taken off' : empty(was) ? 'Added' : 'Changed')];
  if (PLACE.test(key)) return [say('Place on the map', empty(now) ? 'Taken off' : 'Changed')];
  if (key === 'tabs' || key === 'grant') {
    const more = moreIn(now, was),
      less = moreIn(was, now);
    const lines = [...(more.length ? [list('Added', more, '+')] : []), ...(less.length ? [list('Taken away', less, '-')] : [])];
    return lines.length ? lines : [say(label, 'Changed')];
  }
  if (Array.isArray(was) && Array.isArray(now) && key !== 'office_access') return listChanges(key, label, was, now, t);
  if (any(obj(was)) || any(obj(now))) {
    // One group of details inside the record: its own fields, not "2 details → 2 details".
    if (depth > 1) return [say(label, 'Changed')];
    return any(obj(was)) && any(obj(now))
      ? differences(obj(was), obj(now), depth + 1, t)
      : saved(any(obj(now)) ? obj(now) : obj(was), depth + 1, t);
  }
  const words = (v: unknown) => valueWords(key, place && typeof v === 'number' ? v + place : v, t.names, t.entity);
  if (isId(was) || isId(now)) {
    const known = (v: unknown) => empty(v) || !isId(v) || words(v) !== v;
    if (!known(was) || !known(now))
      return PERSON.test(key) ? [] : [say(label, empty(now) ? 'Taken off' : empty(was) ? 'Added' : 'Changed')];
  }
  const before = words(was),
    after = words(now);
  return before === after ? [say(label, 'Changed')] : [{ label, before, after }];
}

function differences(b: Saved, a: Saved, depth: number, t: Telling): Change[] {
  const out: Change[] = [];
  for (const k of inOrder([...new Set([...Object.keys(b), ...Object.keys(a)])])) {
    if (quiet(k) || canonical(b[k]) === canonical(a[k])) continue;
    // Left out of what was saved after the change: nothing is known about it, so nothing is said.
    if (!(k in a) && !depth) continue;
    t.told.add(plain(k));
    if (k === 'live' || k === 'draft') {
      out.push(...copyChanges(k, b[k], a[k], t));
      continue;
    }
    if (sameTime(a[k], t.at)) continue;
    // The name beside an id says it ("Barangay: Tawad → Bara").
    if (/_ids?$/.test(k) && [k.replace(/_ids?$/, ''), k.replace(/_ids?$/, '_name'), k.replace(/_ids?$/, '_label')].some((x) => x in a))
      continue;
    // Only saved with this entry, not before it: what it is now, or its name when it is private.
    if (!(k in b)) {
      out.push(...saved({ [k]: a[k] }, depth, t));
      continue;
    }
    // The server counts a banner's place from 0; the portal's Order starts at 1.
    out.push(...oneChange(k, b[k], a[k], depth, t, k === 'sort' && ('live' in a || 'alt' in a) ? 1 : 0));
  }
  return once(out);
}

/** What was saved, or what a deleted record was: each detail that has something to say. */
function saved(o: Saved, depth: number, t: Telling): Change[] {
  const out: Change[] = [];
  for (const k of inOrder(Object.keys(o))) {
    const v = o[k],
      key = plain(k);
    if (quiet(k)) continue;
    if (isPrivate(k, v, t.entity) && !sameTime(v, t.at)) {
      if (!t.whole && v !== false && v !== 0) t.hidden.push(k);
      continue;
    }
    t.told.add(key);
    if (empty(v) || v === false || v === 0 || sameTime(v, t.at) || PLACE.test(key)) continue;
    const label = fieldLabel(k, t.entity);
    if (PICTURE.test(key)) out.push(say('Picture', 'Added'));
    else if (key === 'tabs' || key === 'grant') out.push(list(label, sections(v)));
    else if (Array.isArray(v) && key !== 'office_access') {
      const said = v.map((x) => nameIn(key, x, t.names, t.entity));
      out.push(said.every(Boolean) ? list(label, said) : say(label, String(v.length)));
    } else if (key === 'access' && whoCould(obj(v)).length) {
      out.push(list('Could open it', whoCould(obj(v), t.names)));
    } else if (any(obj(v))) {
      if (depth < 2) out.push(...saved(obj(v), depth + 1, t));
    } else {
      const said = valueWords(key, v, t.names, t.entity);
      if ((said !== v || !isId(v)) && !(NAMING.test(key) && t.says?.includes(said))) out.push(say(label, said));
    }
  }
  return once(out);
}
/** The same line once: a place on the map has two numbers, an item its name in two copies. */
function once(lines: Change[]): Change[] {
  const seen = new Set<string>();
  return lines.filter((c) => {
    const key = JSON.stringify(c);
    return seen.has(key) ? false : !!seen.add(key);
  });
}

/** What a change did, field by field: only the fields whose value differs before and after. */
export function changedFields(e: Pick<AuditEntry, 'before' | 'after'> & { entity?: string }, names?: AuditNames): Change[] {
  const b = obj(e.before),
    a = obj(e.after);
  return any(b) && any(a) ? differences(b, a, 0, telling({ names, entity: e.entity })) : [];
}

/**
 * Everything an entry can say under its sentence `says`: what changed; for something new or deleted, what it was; and
 * which private details changed, by their names. A look says nothing more than its sentence.
 */
export function entryLines(e: AuditEntry, names?: AuditNames, says = ''): Change[] {
  if (isView(e.action)) return [];
  if (sentWhole(e)) return [say('What changed', 'Not known: the app sends the whole form each time')];
  const rule = retentionRule(e),
    b = obj(rule ? rule.before : e.before),
    a = obj(rule ? rule.after : e.after);
  const both = any(b) && any(a),
    t = telling({ names, entity: e.entity, says, at: e.at, whole: !both });
  // "Changed a request from Submitted to Under Review" needs no second line with the same two words.
  const said = (v: string) => v === NONE || says.includes(v);
  const lines = (both ? differences(b, a, 0, t) : saved(any(a) ? a : b, 0, t)).filter((c) => !(c.after && said(c.before) && said(c.after)));
  // The names of what changed without its values: private details, and what the server didn't save with the entry.
  const others = changedKeys(e)
    .map((k) => k.split('.').at(-1) ?? k)
    .filter((k) => !quiet(k) && !t.told.has(plain(k)));
  const unsaid = fieldNames([...t.hidden, ...others]);
  const secret = !!t.hidden.length || about(e.entity) || !!e.resident || [...Object.values(a), ...Object.values(b)].includes(WITHHELD);
  if (unsaid.length) lines.push(list(secret ? 'Private, not shown here' : 'Also changed', unsaid));
  // An older server hides a private detail before and after alike: nothing differs, though a family's address was changed.
  else if (both && !t.told.size && (about(e.entity) ? hides(a) : Object.values(a).includes(WITHHELD)))
    lines.push(say('Private', 'What changed is not shown here'));
  return lines;
}
/** A private value anywhere in what was saved: a household keeps its details in a group of their own. */
const hides = (v: unknown): boolean => v === WITHHELD || (!!v && typeof v === 'object' && Object.values(v).some((x) => hides(x)));
