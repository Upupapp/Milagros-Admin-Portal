import { BARANGAYS, barangaysText } from '../../core/barangays';
import { ContentItem } from '../../core/content-api';
import { ImageSpec } from '../../core/content-image';
import { LGU_SOURCE } from './balita-data';
import { fmtDate, manilaDay } from '../../core/dates';
import { num } from '../../core/money';
import { anyOf } from '../../core/who-can';

/**
 * The A4 content pages (API mode) as data: what each list shows, what the editor asks, and which actions it offers,
 * each with the access the server checks. One board component renders them all (content-board.ts).
 */
export interface Field {
  key: string;
  label: string;
  /** 'time' is kept in words, as residents read it ("8:00 AM"), and picked with the clock. */
  type: 'text' | 'textarea' | 'select' | 'number' | 'date' | 'time' | 'check' | 'lines';
  options?: readonly string[];
  /** Friendly text for a raw option value (the value itself is what is sent). */
  optionLabel?: (value: string) => string;
  /** Label of the empty option of a select ('' value). */
  blank?: string;
  /** Options come from the server: the Balita categories (`GET /staff/categories`), or the sections of the loaded questions. */
  optionsFrom?: 'categories' | 'sections';
  required?: boolean;
  min?: number;
  max?: number;
  hint?: string;
  /** In a box form: half a row, beside the next half; or in the left column under the picture (Kim, 27 Dec 2026). */
  place?: 'half' | 'left';
  /** Shows "12 of 25" under a text. */
  count?: boolean;
  /** Each choice is for one record only (a pop-up's app tab): gives the choice a record has. New offers the free ones. */
  oneEach?: (x: ContentItem) => string;
  /** Set once: locked when editing a saved record, with this reason under it. */
  fixed?: string;
  /** Locked on the records whose value is kept on another page: "{text} {link}." under the field names that page. */
  keptIn?: { when: (x: ContentItem) => boolean; text: string; label: string; tab: string; sub: string };
  /** Left out of the form (and never asked for) while this is false. */
  showWhen?: (vals: Record<string, unknown>) => boolean;
  /** What is wrong with a filled-in value, checked before saving (null: nothing). */
  check?: (value: string, c: FieldContext) => string | null;
}

/** What a field's check can look at: the whole form, the loaded records and the saved one being edited (null: new). */
export interface FieldContext {
  vals: Record<string, unknown>;
  items: ContentItem[];
  item: ContentItem | null;
}

export interface Action {
  /** Path after the id (`publish`), or `delete` / `patch` for those methods. */
  verb: string;
  label: string;
  need: string;
  when: (x: ContentItem) => boolean;
  done: string | ((x: ContentItem) => string);
  /** What pressing it does, in one line beside the button (testers, 2 Jan 2027: Reissue was hard to find). */
  about?: string;
  /** Shown in a dialog first ('' for a record that needs no question). Destructive ones get the solid danger button. */
  confirm?: string | ((x: ContentItem) => string);
  danger?: boolean;
  /** The main next step: the blue primary button. */
  primary?: (x: ContentItem) => boolean;
  /** Fields asked in the dialog (a reason, how many years). */
  ask?: Field[];
  body?: (x: ContentItem, v: Record<string, unknown>) => unknown;
  /** Fetched when the dialog opens; `confirm` then gets the answer (null while loading or when it failed). */
  preview?: { path: string; query: (x: ContentItem) => Record<string, string> };
  confirmWith?: (x: ContentItem, data: Record<string, unknown>) => string;
  /** Left out, rather than shown locked, for someone without `need` (FE-26: Close on a problem report). */
  hideLocked?: boolean;
}

export interface Column {
  label: string;
  /** Field names that feed it, for the Updated tag after a conflict. */
  keys: string[];
  value: (x: ContentItem) => string;
  /** Shown as a coloured pill with this tone. */
  pill?: (x: ContentItem) => string;
  /** Dates and short values stay on one line; the main column takes the squeeze. */
  nowrap?: boolean;
  /** The raw value (first key) is shown by its server display name: the Balita category name, else title case. */
  lookup?: 'categories';
  /** A fact shown only on the records it says something about. */
  showWhen?: (x: ContentItem) => boolean;
  /** The page where a fact is decided, under it in the panel, for who may open that page. */
  link?: { label: string; tab: string; sub: string };
}

export interface Area {
  key: string;
  tab: string;
  sub: string;
  /** Access item name (the server checks actions on it). */
  item: string;
  path: string;
  title: string;
  /** One record, in words ("post"). */
  noun: string;
  /** Has its own `GET path/:id` (re-read before a write uses it). */
  hasOne?: boolean;
  /** The write carries its own `version` (incident moves); no `expected_version` is added. */
  ownVersion?: boolean;
  /** The field that identifies a row when it has no `id` (templates: `key`). */
  idKey?: string;
  /** No single GET (roles): after a 409 the record is found again in the list. */
  listOnly?: boolean;
  /** A label in the banner (Help & FAQ: "In the app", owner 18 Dec 2026). */
  bannerPill?: string;
  /** New and Edit open in a box over the page instead of the panel beside the list (Kim, 26 Dec 2026: pop-ups). */
  formInBox?: boolean;
  /** A record opens in a box over the page instead of the panel beside the list (Kim, 26 Dec 2026). */
  openInBox?: boolean;
  /** Told when New is pressed while every choice of a `oneEach` field is taken (Kim, 26 Dec 2026). */
  allMade?: { title: string; body: string };
  /** Shown above the list (the server's own note, e.g. "fixed reference data"). */
  note?: string;
  /** Shown above the list: what this person can do once a record is open ('' for nothing). `may` says which rights they have. */
  opens?: (may: (action: string) => boolean) => string;
  /** Under the buttons of an open record: why one that this person looks for isn't there now. */
  missing?: (x: ContentItem, may: (action: string) => boolean) => string;
  /** Barangay-scoped on the server: a barangay filter is offered within the person's scope. */
  scoped?: boolean;
  search?: boolean;
  /**
   * The server sends the whole list and ignores the search and the status tab (Help & FAQ, owner 18 Dec 2026), so the
   * portal narrows the loaded list itself. The name is searched with these labelled texts; when only a text holds the
   * words, its line shows under the name.
   */
  localSearch?: { lines: (x: ContentItem) => [label: string, text: string][] };
  statuses?: readonly string[];
  columns: Column[];
  /** Read-only facts in the side panel (narrow: label left, value right). */
  facts: Column[];
  name: (x: ContentItem) => string;
  fields?: Field[];
  /** Has a picture (app content): thumbnail, preview, live-vs-pending and upload. */
  image?: ImageSpec;
  /** The picture the app shows when none was uploaded (its bundled LGU photo for that slot), or null. */
  builtIn?: (x: ContentItem) => string | null;
  /** New ones start as drafts that need publishing (posts, events, app content, advisories). */
  drafts?: boolean;
  /** Who may add new ones (null: nobody here) and edit. */
  createNeed?: string | null;
  editNeed?: string;
  editable?: (x: ContentItem) => boolean;
  /** A second access an edit needs on this record (a published post or event: Publish, as residents see it at once). */
  editAlso?: (x: ContentItem) => string | null;
  /** Said under Save on a published record, after "Residents see this change right away." */
  liveEditNote?: (x: ContentItem) => string;
  /** The words exchanged on the record, oldest first (problem reports). */
  thread?: { label: string; keys: string[]; of: (x: ContentItem) => { who: string; text: string; at: string }[] };
  values?: (x: ContentItem) => Record<string, unknown>;
  body?: (v: Record<string, unknown>, creating: boolean) => unknown;
  actions: Action[];
  empty: string;
}

export const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
export const orNot = (v: unknown, none = 'Not recorded') => s(v).trim() || none;
const shown = (x: ContentItem) => (x['draft'] ?? x['live'] ?? {}) as Record<string, unknown>;
const live = (x: ContentItem) => (x['live'] ?? {}) as Record<string, unknown>;
export const nullIfBlank = (v: unknown) => (s(v).trim() ? s(v).trim() : null);
export const lines = (v: unknown) => (Array.isArray(v) ? v : s(v).split('\n')).map((l) => s(l).trim()).filter(Boolean);
export const when = (iso: unknown) => fmtDate(s(iso)) || 'Not yet';
/** "3 Dec 2026 by …", or "Not edited yet": a starting record has no real date, and its "Seed" is nobody. */
export const lastEdit = (at: unknown, by: unknown) => (fmtDate(s(at)) ? fmtDate(s(at)) + (by ? ' by ' + s(by) : '') : 'Not edited yet');
/** The backend's advisory levels, in words. */
const LEVEL_LABELS: Record<string, string> = { info: 'Information advisory', warning: 'Warning', danger: 'Danger alert' };
const levelLabel = (x: ContentItem) => LEVEL_LABELS[s(x['level'])] ?? s(x['level']);
const audienceOf = (x: ContentItem) =>
  Array.isArray(x['audience_barangays']) && x['audience_barangays'].length
    ? barangaysText(x['audience_barangays'] as string[])
    : 'the Whole LGU';
const nf = (n: unknown) => num(Number(n ?? 0));
/** "Send a Warning to 1,234 residents in Barangay Tawad?" from GET /staff/advisories/audience-count. */
function advisoryAudienceText(x: ContentItem, d: Record<string, unknown>): string {
  const n = Number(d['residents'] ?? 0);
  const push = Number(d['push_recipients'] ?? 0);
  let t = `Send ${/^[aeiou]/i.test(levelLabel(x)) ? 'an' : 'a'} ${levelLabel(x)} to ${nf(n)} ${n === 1 ? 'resident' : 'residents'} in ${audienceOf(x)}?`;
  if (d['template_paused'] && !d['emergency']) t += ' It goes to their app inbox only: phone notifications are paused for advisories.';
  else if (push < n) t += ` All get it in their app inbox; ${nf(push)} also get a phone notification.`;
  else t += " Residents can't mute advisories.";
  return t;
}
/** Posts and events: the server refuses an edit of an archived one, and asks for Publish on a published one. */
const notArchived = (x: ContentItem) => x.status !== 'Archived';
const publishWhenLive = (x: ContentItem) => (x.status === 'Published' ? 'Publish' : null);
/** Not over yet, on the Manila calendar: moving or archiving it alerts the residents who marked it Interested. */
const upcoming = (x: ContentItem) => (s(x['ends_on']) || s(x['starts_on'])) >= manilaDay();
const over = (x: ContentItem) => !!s(x['starts_on']) && !upcoming(x);
/** "7 Oct 2026" on one line; a range breaks only between its two dates. */
const eventDates = (x: ContentItem) =>
  [x['starts_on'], x['ends_on']]
    .filter(Boolean)
    .map((d) => fmtDate(s(d)).replace(/ /g, '\u00a0'))
    .join(' to ');
const sameWords = (a: unknown, b: unknown) =>
  s(a).trim().replace(/\s+/g, ' ').toLowerCase() === s(b).trim().replace(/\s+/g, ' ').toLowerCase();
/** The field's value is already used by another loaded record (a saved record may keep its own). */
export const taken = (key: string, value: string, c: FieldContext) =>
  !(c.item && sameWords(c.item[key], value)) && c.items.some((x) => x.id !== c.item?.id && sameWords(x[key], value));

/**
 * Where a banner can take residents inside the app: the app's own links (Milagros-Mobile `navigation/deep_links.dart`)
 * that the server takes on a banner (appcontent/routes.ts APP_LINK).
 */
export const APP_SCREENS: Record<string, string> = {
  'milagros://tulong': 'Tulong',
  'milagros://dokyu': 'Dokyu',
  'milagros://balita': 'Balita',
  'milagros://events': 'Events',
  'milagros://advisories': 'Advisories',
  'milagros://support': 'Help & support',
};
const WEB = 'web';
const webAddress = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname.includes('.') && !/\s/.test(v);
  } catch {
    return false;
  }
};

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const BRGY = BARANGAYS.map((b) => b.name);
/**
 * The app's tabs that have a pop-up poster, as residents see them (Milagros-Mobile `lib/widgets/milagros_promotion.dart`):
 * Home, Tulong, Balita and Events from the bottom bar, and Dokyu, opened from Home. The app has no Services or Profile tab.
 */
const APP_TABS: Record<string, string> = { home: 'Home', tulong: 'Tulong', balita: 'Balita', events: 'Events', dokyu: 'Dokyu' };
/** Who sees a pop-up, in words (the server keeps `everyone` or `verified`). */
const audienceName = (v: unknown) => (v === 'verified' ? 'Verified residents' : 'Everyone');
const tabName = (v: unknown) => APP_TABS[s(v)] ?? cap(s(v));
/**
 * The LGU photos the app bundles for slots with no uploaded picture (Milagros-Mobile `home_banner_carousel.dart`,
 * `promotional_banner_dialog.dart`; credits in its `assets/images/promo/photos/PHOTO_CREDITS.md`). Banners by key
 * (1 to 3); posters by tab (Home shows Park Naton at the top of the Mayor's welcome).
 */
const BUILT_IN_BANNER: Record<string, string> = { '1': 'img/banner1.jpg', '2': 'img/banner2.jpg', '3': 'img/park.jpg' };
const BUILT_IN_POSTER: Record<string, string> = {
  home: 'img/park.jpg',
  tulong: 'img/coast.jpg',
  balita: 'img/hero.jpg',
  events: 'img/pagdangan.jpg',
  dokyu: 'img/facade.jpg',
};
/** Small copies of the app's own welcome pictures (`assets/images/welcome`), by screen number. */
const BUILT_IN_WELCOME: Record<string, string> = { '1': 'img/welcome1.webp', '2': 'img/welcome2.webp', '3': 'img/welcome3.webp' };
/** Plural of a list noun: advisory → advisories, centre → centres. */
export const plural = (noun: string) => (/[^aeiou]y$/i.test(noun) ? noun.slice(0, -1) + 'ies' : noun + 's');

/** Draft / Live / Hidden, and whether the live copy has edits waiting. */
export function appStatus(x: ContentItem): string {
  return x.status === 'Live' && x['has_unpublished'] ? 'Live · changes not published' : s(x.status);
}

const publishing = (noun: string, need = 'Publish'): Action[] => [
  {
    verb: 'publish',
    label: 'Publish',
    need,
    primary: () => true,
    when: (x) => x.status === 'Draft',
    done: `The ${noun} is published. Residents see it in the app now.`,
  },
  {
    verb: 'archive',
    label: 'Archive',
    need,
    when: (x) => x.status === 'Published',
    done: `The ${noun} is archived and no longer shown in the app.`,
    confirm: `Archive this ${noun}? Residents stop seeing it in the app. It stays on record here.`,
  },
];

const appContent = (noun: string, withHide: boolean): Action[] => [
  {
    verb: 'publish',
    label: 'Publish',
    need: 'Publish',
    primary: (x) => !!x['has_unpublished'] || x.status === 'Draft',
    when: (x) => x.status === 'Draft' || x.status === 'Hidden' || !!x['has_unpublished'],
    done: `The ${noun} is live in the app.`,
  },
  {
    verb: 'discard',
    label: 'Discard changes',
    need: 'Edit',
    danger: true,
    when: (x) => !!x['has_unpublished'] && !!x['live'],
    done: 'The unpublished changes were discarded. The live copy is unchanged.',
    confirm: `Discard the unpublished changes to this ${noun}? The app keeps showing the live copy. This cannot be undone.`,
  },
  ...(withHide
    ? [
        {
          verb: 'hide',
          label: 'Hide',
          need: 'Publish',
          when: (x: ContentItem) => x.status === 'Live',
          done: `The ${noun} is hidden from the app.`,
          confirm: `Hide this ${noun} from the app? You can publish it again later.`,
        },
        {
          verb: 'delete',
          label: 'Delete',
          need: 'Publish',
          danger: true,
          when: (x: ContentItem) => x.status !== 'Live',
          done: `The ${noun} was deleted.`,
          confirm: `Delete this ${noun}? This cannot be undone.`,
        },
      ]
    : []),
];

/** The reasons the server takes for a new card (`residentid/service.ts`); any other text is refused. An expired card has one more. */
const REISSUE_WHY = ['The card was lost or damaged', 'The resident changed phones', 'A detail on the card was corrected'];
const reissueAsks = (why: readonly string[]): Field[] => [
  { key: 'years', label: 'Valid for (years)', type: 'select', options: ['3', '1', '5'], required: true },
  { key: 'reason', label: 'Why is it reissued?', type: 'select', options: ['', ...why], blank: 'Choose the reason', required: true },
];
const REISSUE = {
  verb: 'reissue',
  label: 'Reissue',
  need: 'Issue',
  done: 'A new card was issued. The old card no longer scans as valid.',
  about: 'The resident gets a new card, and the old one stops scanning as valid.',
  confirm: 'Reissue this ID? The resident gets a new card and the old one stops scanning as valid.',
  body: (_x: ContentItem, v: Record<string, unknown>) => ({ years: Number(v['years'] || 3), reason: s(v['reason']).trim() }),
};

export const AREAS: Record<string, Area> = {
  posts: {
    key: 'posts',
    drafts: true,
    tab: 'balita',
    sub: 'balita-posts',
    item: 'Balita posts',
    path: '/staff/posts',
    title: 'Balita posts',
    noun: 'post',
    search: true,
    statuses: ['All', 'Draft', 'Published', 'Archived'],
    name: (x) => s(x['title']),
    columns: [
      { label: 'Title', keys: ['title'], value: (x) => s(x['title']) },
      { label: 'Kind', keys: ['kind'], value: (x) => s(x['kind']) },
      { label: 'Category', keys: ['category'], value: (x) => orNot(x['category'], 'None'), lookup: 'categories' },
      { label: 'Published', keys: ['published_at'], value: (x) => when(x['published_at']), nowrap: true },
    ],
    facts: [
      { label: 'Kind', keys: ['kind'], value: (x) => s(x['kind']) },
      { label: 'Official', keys: ['official'], value: (x) => orNot(x['official']) },
      { label: 'Author', keys: ['author'], value: (x) => orNot(x['author']) },
      { label: 'Barangay', keys: ['barangay'], value: (x) => orNot(x['barangay'], 'Whole LGU') },
      {
        label: 'Published',
        keys: ['published_at'],
        value: (x) => when(x['published_at']) + (x['published_by'] ? ' by ' + s(x['published_by']) : ''),
      },
      { label: 'Last change', keys: ['updated_at'], value: (x) => when(x['updated_at']) },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, min: 3, max: 200 },
      { key: 'kind', label: 'Kind', type: 'select', options: ['Abiso', 'Programa', 'Barangay'] },
      { key: 'category', label: 'Category', type: 'select', optionsFrom: 'categories', blank: 'No category' },
      { key: 'barangay', label: 'Barangay', type: 'select', options: ['', ...BRGY], blank: 'Whole LGU' },
      { key: 'official', label: 'Official', type: 'text', max: 120 },
      {
        key: 'author',
        label: 'Author',
        type: 'text',
        max: 120,
        hint: 'Residents see the Official, or else the Author, as the source. Name an office, not a person.',
      },
      { key: 'body', label: 'Text', type: 'textarea', required: true, min: 1, max: 10000 },
    ],
    createNeed: 'Write',
    editNeed: 'Write',
    editable: notArchived,
    editAlso: publishWhenLive,
    values: (x) => ({
      title: x['title'],
      kind: x['kind'] ?? 'Abiso',
      category: x['category'] ?? '',
      barangay: x['barangay'] ?? '',
      official: x['official'] ?? '',
      author: x['author'] ?? '',
      body: x['body'] ?? '',
    }),
    body: (v) => ({
      title: s(v['title']).trim(),
      kind: v['kind'] || 'Abiso',
      category: nullIfBlank(v['category']),
      barangay: nullIfBlank(v['barangay']),
      official: s(v['official']).trim(),
      author: s(v['author']).trim() || (s(v['official']).trim() ? '' : LGU_SOURCE),
      body: s(v['body']).trim(),
    }),
    actions: [
      ...publishing('post'),
      {
        verb: 'delete',
        label: 'Delete',
        need: 'Write',
        danger: true,
        when: (x) => x.status === 'Draft',
        done: 'The post was deleted.',
        confirm: 'Delete this post? This cannot be undone.',
      },
    ],
    empty: 'No posts yet. Write the first one.',
  },
  /**
   * E2E1-11: Balita › Categories & tags from the server (`/staff/categories`). Posts and events each take one category,
   * chosen in their editors; the app filters by it. The server stores no tags, so this page has none (said in the note).
   */
  categories: {
    key: 'categories',
    tab: 'balita',
    sub: 'categories-and-tags',
    item: 'Categories & tags',
    path: '/staff/categories',
    title: 'Categories & tags',
    noun: 'category',
    listOnly: true,
    note: 'Hidden categories stay on the posts that have them but are not offered for new ones.',
    name: (x) => s(x['name']),
    columns: [
      { label: 'Category', keys: ['name'], value: (x) => s(x['name']) },
      { label: 'Used for', keys: ['used_for'], value: (x) => orNot(x['used_for']) },
      { label: 'Posts', keys: ['posts'], value: (x) => s(x['posts'] ?? 0), nowrap: true },
      { label: 'Events', keys: ['events'], value: (x) => s(x['events'] ?? 0), nowrap: true },
    ],
    facts: [
      { label: 'Key', keys: ['key'], value: (x) => s(x['key']) },
      { label: 'Order in the app', keys: ['sort'], value: (x) => s(x['sort']) },
    ],
    fields: [
      {
        key: 'name',
        label: 'Name',
        type: 'text',
        required: true,
        min: 2,
        max: 40,
        check: (v, c) =>
          !/[a-z0-9]/i.test(v)
            ? 'use letters or numbers'
            : taken('name', v, c)
              ? 'another category already has this name. Use a different one'
              : null,
      },
      { key: 'used_for', label: 'Used for (a short note for staff)', type: 'text', max: 120 },
      { key: 'sort', label: 'Order in the app', type: 'number', min: 0, max: 1000 },
    ],
    createNeed: 'Write',
    editNeed: 'Write',
    editable: () => true,
    values: (x) => ({ name: x['name'] ?? '', used_for: x['used_for'] ?? '', sort: x['sort'] ?? 0 }),
    body: (v) => ({ name: s(v['name']).trim(), used_for: s(v['used_for']).trim(), sort: Number(v['sort'] || 0) }),
    actions: [
      {
        verb: 'patch',
        label: 'Hide',
        need: 'Write',
        when: (x) => x['status'] === 'Active',
        done: 'The category is hidden. It is no longer offered for new posts and events.',
        confirm: 'Hide this category? Posts and events that have it keep it; it is not offered for new ones.',
        body: () => ({ status: 'Hidden' }),
      },
      {
        verb: 'patch',
        label: 'Show again',
        need: 'Write',
        when: (x) => x['status'] === 'Hidden',
        done: 'The category is offered again.',
        body: () => ({ status: 'Active' }),
      },
    ],
    empty: 'No categories yet. Add one so posts and events can be filtered in the app.',
  },
  events: {
    key: 'events',
    drafts: true,
    tab: 'balita',
    sub: 'events',
    item: 'Events',
    path: '/staff/events',
    title: 'Events',
    noun: 'event',
    search: true,
    // Kim, 19 Nov 2026: staff can add a picture to an event. The server stores it as `image_file_id` (a Balita media
    // upload, `post_media`), and the app shows it on the event card once the event is published. It stays optional.
    image: {
      ratio: '16 / 9',
      purpose: 'post_media',
      field: 'image_file_id',
      shape: 16 / 9,
      shapeName: 'a wide 16:9 picture',
      ratioLabel: '16:9',
      guidance:
        'Optional. JPG, PNG or WebP, up to 10 MB. Use a wide 16:9 picture, at least 1200 × 675 px. Residents see it on the event once it is published.',
    },
    statuses: ['All', 'Draft', 'Published', 'Archived'],
    name: (x) => s(x['title']),
    columns: [
      { label: 'Event', keys: ['title'], value: (x) => s(x['title']) },
      { label: 'Date', keys: ['starts_on', 'ends_on'], value: eventDates },
      { label: 'Venue', keys: ['venue'], value: (x) => s(x['venue']) },
      { label: 'Interested', keys: [], value: (x) => s(x['interested'] ?? 0) },
    ],
    facts: [
      { label: 'Date', keys: ['starts_on', 'ends_on'], value: eventDates },
      { label: 'Time', keys: ['time_label'], value: (x) => orNot(x['time_label']) },
      { label: 'Venue', keys: ['venue'], value: (x) => s(x['venue']) },
      { label: 'Who is it for', keys: ['barangay'], value: (x) => orNot(x['barangay'], 'Whole LGU') },
      { label: 'Category', keys: ['category'], value: (x) => orNot(x['category'], 'None'), lookup: 'categories' },
      { label: 'Free', keys: ['is_free'], value: (x) => (x['is_free'] ? 'Yes' : 'No') },
      // QA-03 L8: residents who tapped Interested in the app (the server counts them on every staff read).
      {
        label: 'Interested',
        keys: [],
        value: (x) => nf(x['interested']) + (Number(x['interested'] ?? 0) === 1 ? ' resident' : ' residents'),
      },
      { label: 'Published', keys: ['published_at'], value: (x) => when(x['published_at']) },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, min: 3, max: 200 },
      { key: 'starts_on', label: 'Starts on', type: 'date', required: true, place: 'half' },
      {
        key: 'ends_on',
        label: 'Ends on (Optional)',
        type: 'date',
        place: 'half',
        check: (v, c) => (s(c.vals['starts_on']) && v < s(c.vals['starts_on']) ? 'this is before the start date' : null),
      },
      { key: 'time_label', label: 'Time', type: 'time', place: 'half', hint: 'Leave it empty for a whole-day event.' },
      { key: 'category', label: 'Category', type: 'select', optionsFrom: 'categories', blank: 'No category', place: 'half' },
      { key: 'venue', label: 'Venue', type: 'text', required: true, min: 2, max: 200 },
      {
        key: 'barangay',
        label: 'Who is it for',
        type: 'select',
        options: ['', ...BRGY],
        blank: 'Whole LGU',
        hint: 'Choose a barangay only when the event is for its residents. Everyone can still see it in the app.',
      },
      { key: 'is_free', label: 'Free to attend', type: 'check' },
      { key: 'summary', label: 'Summary', type: 'textarea', max: 500, place: 'left' },
    ],
    createNeed: 'Write',
    editNeed: 'Write',
    editable: notArchived,
    editAlso: publishWhenLive,
    formInBox: true,
    openInBox: true,
    liveEditNote: (x) => (upcoming(x) ? 'Those who marked it Interested get an alert when its date, time or venue changes.' : ''),
    values: (x) => ({
      title: x['title'],
      starts_on: x['starts_on'] ?? '',
      ends_on: x['ends_on'] ?? '',
      time_label: x['time_label'] ?? '',
      venue: x['venue'] ?? '',
      barangay: x['barangay'] ?? '',
      category: x['category'] ?? '',
      is_free: x['is_free'] ?? true,
      summary: x['summary'] ?? '',
    }),
    body: (v) => ({
      title: s(v['title']).trim(),
      starts_on: v['starts_on'],
      ends_on: nullIfBlank(v['ends_on']),
      time_label: s(v['time_label']).trim() || 'Whole day',
      venue: s(v['venue']).trim(),
      barangay: nullIfBlank(v['barangay']),
      category: nullIfBlank(v['category']),
      is_free: !!v['is_free'],
      summary: nullIfBlank(v['summary']),
    }),
    actions: [
      { ...publishing('event')[0], confirm: (x) => (over(x) ? 'This event is already over. Publish it anyway?' : '') },
      {
        ...publishing('event')[1],
        confirm: (x) =>
          'Archive this event? Residents stop seeing it in the app.' +
          (upcoming(x) ? ' Those who marked it Interested get an alert that it was removed.' : '') +
          ' It stays on record here.',
      },
      {
        verb: 'delete',
        label: 'Delete',
        need: 'Write',
        danger: true,
        when: (x) => x.status === 'Draft',
        done: 'The event was deleted.',
        confirm: 'Delete this event? This cannot be undone.',
      },
    ],
    empty: 'No events yet. Add the first one.',
  },
  banners: {
    key: 'banners',
    drafts: true,
    tab: 'app-content',
    sub: 'home-banners',
    item: 'Home banners',
    path: '/staff/banners',
    title: 'Home banners',
    noun: 'banner',
    image: {
      ratio: '16 / 9',
      purpose: 'banner',
      shape: 16 / 9,
      shapeName: 'a wide 16:9 picture',
      ratioLabel: '16:9',
      guidance:
        'JPG, PNG or WebP, up to 10 MB. Use a wide 16:9 picture, at least 1200 × 675 px; larger ones are scaled down to 1200 px wide.',
    },
    builtIn: (x) => BUILT_IN_BANNER[s(x['key'])] ?? null,
    name: (x) => s(shown(x)['alt']),
    columns: [
      { label: 'Banner', keys: ['alt'], value: (x) => s(shown(x)['alt']) },
      { label: 'Caption', keys: ['caption'], value: (x) => orNot(shown(x)['caption'], 'None') },
      { label: 'Order', keys: ['sort'], value: (x) => s((x['sort'] as number) + 1) },
    ],
    facts: [
      { label: 'Live text', keys: [], value: (x) => orNot(live(x)['alt'], 'Not live yet') },
      { label: 'When tapped', keys: ['link'], value: (x) => APP_SCREENS[s(shown(x)['link'])] ?? orNot(shown(x)['link'], 'Nothing opens') },
      { label: 'Last edit', keys: ['edited_at'], value: (x) => lastEdit(x['edited_at'], x['edited_by']) },
      {
        label: 'Published',
        keys: ['published_at'],
        value: (x) => when(x['published_at']) + (x['published_by'] ? ' by ' + s(x['published_by']) : ''),
      },
    ],
    fields: [
      { key: 'alt', label: 'Description (read aloud)', type: 'text', required: true, min: 3, max: 200 },
      {
        key: 'caption',
        label: 'Caption',
        type: 'text',
        max: 200,
        hint: 'Residents see it only when the banner has no picture.',
      },
      {
        key: 'link_to',
        label: 'When tapped, it opens',
        type: 'select',
        options: ['', ...Object.keys(APP_SCREENS), WEB],
        optionLabel: (v) => (v === WEB ? 'A website' : APP_SCREENS[v] + ' in the app'),
        blank: 'Nothing',
      },
      {
        key: 'link',
        label: 'Web address',
        type: 'text',
        required: true,
        max: 300,
        hint: 'The full address, starting with https://',
        showWhen: (v) => v['link_to'] === WEB,
        check: (v) => (webAddress(v) ? null : 'type the full address, starting with https://'),
      },
      { key: 'sort', label: 'Order', type: 'number', min: 1, max: 101 },
    ],
    createNeed: 'Edit',
    editNeed: 'Edit',
    editable: () => true,
    values: (x) => ({
      alt: shown(x)['alt'] ?? '',
      caption: shown(x)['caption'] ?? '',
      link_to: s(shown(x)['link']) in APP_SCREENS ? shown(x)['link'] : shown(x)['link'] ? WEB : '',
      link: s(shown(x)['link']) in APP_SCREENS ? '' : (shown(x)['link'] ?? ''),
      sort: ((x['sort'] as number) ?? 0) + 1,
    }),
    body: (v) => ({
      alt: s(v['alt']).trim(),
      caption: s(v['caption']).trim(),
      link: nullIfBlank(v['link_to'] === WEB ? v['link'] : v['link_to']),
      sort: Math.max(0, Number(v['sort'] || 1) - 1),
    }),
    actions: appContent('banner', true),
    empty: 'No home banners yet.',
    formInBox: true,
    openInBox: true,
  },
  posters: {
    key: 'posters',
    drafts: true,
    tab: 'app-content',
    sub: 'tab-pop-up-posters',
    item: 'Tab pop-up posters',
    path: '/staff/posters',
    title: 'Tab pop-up posters',
    noun: 'pop-up',
    image: {
      ratio: '3 / 4',
      purpose: 'poster',
      shape: 3 / 4,
      shapeName: 'an upright 3:4 poster',
      ratioLabel: '3:4',
      guidance:
        'JPG, PNG or WebP, up to 10 MB. Use an upright 3:4 poster, at least 900 × 1200 px; larger ones are scaled down to 1200 px tall.',
    },
    builtIn: (x) => BUILT_IN_POSTER[s(shown(x)['tab'] ?? x['key'])] ?? null,
    name: (x) => s(shown(x)['title']),
    columns: [
      { label: 'Pop-up', keys: ['title'], value: (x) => s(shown(x)['title']) },
      { label: 'Tab', keys: ['tab'], value: (x) => tabName(shown(x)['tab']) },
      { label: 'Shown to', keys: ['audience'], value: (x) => audienceName(shown(x)['audience']) },
    ],
    facts: [
      { label: 'Caption', keys: ['caption'], value: (x) => orNot(shown(x)['caption'], 'None') },
      { label: 'Subtitle', keys: ['subtitle'], value: (x) => orNot(shown(x)['subtitle'], 'None') },
      { label: 'Live title', keys: [], value: (x) => orNot(live(x)['title'], 'Not live yet') },
      { label: 'Last edit', keys: ['edited_at'], value: (x) => lastEdit(x['edited_at'], x['edited_by']) },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, min: 3, max: 120 },
      {
        key: 'tab',
        label: 'App tab',
        type: 'select',
        options: Object.keys(APP_TABS),
        optionLabel: (v) => APP_TABS[v] ?? v,
        required: true,
        oneEach: (x) => s(shown(x)['tab'] ?? x['key']),
        fixed: 'The tab cannot change. Edit the pop-up of the other tab, or add one for it.',
      },
      { key: 'caption', label: 'Caption', type: 'text', max: 120 },
      { key: 'subtitle', label: 'Subtitle', type: 'textarea', max: 300 },
      { key: 'tagline', label: 'Tagline', type: 'text', max: 120 },
      { key: 'audience', label: 'Shown to', type: 'select', options: ['everyone', 'verified'], optionLabel: audienceName },
    ],
    createNeed: 'Edit',
    editNeed: 'Edit',
    editable: () => true,
    values: (x) => ({
      title: shown(x)['title'] ?? '',
      tab: shown(x)['tab'] ?? 'home',
      caption: shown(x)['caption'] ?? '',
      subtitle: shown(x)['subtitle'] ?? '',
      tagline: shown(x)['tagline'] ?? '',
      audience: shown(x)['audience'] ?? 'everyone',
    }),
    body: (v) => ({
      title: s(v['title']).trim(),
      tab: v['tab'] || 'home',
      caption: s(v['caption']).trim(),
      subtitle: s(v['subtitle']).trim(),
      tagline: s(v['tagline']).trim(),
      audience: v['audience'] || 'everyone',
    }),
    actions: appContent('pop-up', true),
    empty: 'No pop-up posters yet.',
    openInBox: true,
    formInBox: true,
    allMade: {
      title: 'All app tabs already have a pop-up',
      body: 'Each tab can have only one. To show something new on a tab, open its current pop-up in the list and press Edit.',
    },
  },
  welcome: {
    key: 'welcome',
    drafts: true,
    tab: 'app-content',
    sub: 'welcome-screens',
    item: 'Welcome screens',
    path: '/staff/welcome-screens',
    title: 'Welcome screens',
    noun: 'welcome screen',
    image: {
      ratio: '9 / 19.5',
      purpose: 'welcome_screen',
      shape: 9 / 19.5,
      shapeName: 'a tall 9:19.5 phone screen',
      ratioLabel: '9:19.5',
      guidance:
        'JPG, PNG or WebP, up to 10 MB. Use a tall phone-screen picture (9:19.5), about 554 × 1200 px; larger ones are scaled down to 1200 px tall. Keep faces and text in the top half: the app covers about the bottom half with its words.',
    },
    builtIn: (x) => BUILT_IN_WELCOME[s(shown(x)['n'] ?? x['key'])] ?? null,
    name: (x) => 'Screen ' + s(shown(x)['n'] ?? x['key']),
    columns: [
      { label: 'Screen', keys: ['n'], value: (x) => 'Screen ' + s(shown(x)['n'] ?? x['key']) },
      { label: 'First line', keys: ['line_a'], value: (x) => s(shown(x)['line_a']) },
      { label: 'Second line', keys: ['line_b'], value: (x) => s(shown(x)['line_b']) },
    ],
    facts: [
      { label: 'Live text', keys: [], value: (x) => s(live(x)['line_a']) + ' ' + s(live(x)['line_b']) },
      { label: 'Last edit', keys: ['edited_at'], value: (x) => lastEdit(x['edited_at'], x['edited_by']) },
      { label: 'Published', keys: ['published_at'], value: (x) => when(x['published_at']) },
    ],
    fields: [
      { key: 'line_a', label: 'First line', type: 'text', required: true, min: 1, max: 25, count: true },
      { key: 'line_b', label: 'Second line', type: 'text', required: true, min: 1, max: 25, count: true },
    ],
    createNeed: null,
    editNeed: 'Edit',
    editable: () => true,
    values: (x) => ({ line_a: shown(x)['line_a'] ?? '', line_b: shown(x)['line_b'] ?? '' }),
    body: (v) => ({ line_a: s(v['line_a']).trim(), line_b: s(v['line_b']).trim() }),
    actions: appContent('welcome screen', false),
    empty: 'No welcome screens.',
    formInBox: true,
    openInBox: true,
  },
  incidents: {
    key: 'incidents',
    tab: 'sakuna',
    sub: 'incident-reports',
    item: 'Incident reports',
    path: '/staff/incidents',
    title: 'Incident reports',
    noun: 'report',
    hasOne: true,
    ownVersion: true,
    scoped: true,
    search: true,
    statuses: ['All', 'New', 'Acknowledged', 'Closed'],
    name: (x) => s(x['ref']) + ' · ' + s(x['title']),
    columns: [
      { label: 'Report', keys: ['ref'], value: (x) => s(x['ref']) },
      { label: 'What happened', keys: ['title', 'type'], value: (x) => s(x['title'] || x['type']) },
      { label: 'Barangay', keys: ['barangay', 'sitio'], value: (x) => s(x['barangay']) + (x['sitio'] ? ' · ' + s(x['sitio']) : '') },
      { label: 'Severity', keys: ['severity'], value: (x) => cap(orNot(x['severity'])) },
      { label: 'Reported', keys: ['submitted_at'], value: (x) => when(x['submitted_at'] ?? x['created_at']), nowrap: true },
    ],
    facts: [
      { label: 'Type', keys: ['type'], value: (x) => orNot(x['type']) },
      { label: 'Reported by', keys: ['reporter_name'], value: (x) => orNot(x['reporter_name']) },
      { label: 'Where', keys: ['barangay', 'sitio'], value: (x) => s(x['barangay']) + (x['sitio'] ? ' · ' + s(x['sitio']) : '') },
      { label: 'Severity', keys: ['severity'], value: (x) => cap(orNot(x['severity'])) },
      { label: 'Office', keys: ['office'], value: (x) => orNot(x['office']) },
      { label: 'What they said', keys: ['description'], value: (x) => orNot(x['description']) },
    ],
    createNeed: null,
    actions: [
      {
        verb: 'transition',
        label: 'Acknowledge',
        need: 'Respond',
        when: (x) => x.status === 'New',
        done: 'Acknowledged. The resident sees that the LGU is on it.',
        body: (x) => ({ to: 'Acknowledged', version: x.version }),
      },
      {
        verb: 'transition',
        label: 'Close',
        need: 'Respond',
        when: (x) => x.status === 'New' || x.status === 'Acknowledged',
        done: 'The report is closed.',
        confirm: 'Close this report? Say what was done, so the resident and the next shift can see it.',
        ask: [{ key: 'remarks', label: 'What was done', type: 'textarea', required: true, min: 5, max: 1000 }],
        body: (x, v) => ({ to: 'Closed', remarks: s(v['remarks']).trim(), version: x.version }),
      },
    ],
    empty: 'No incident reports. Reports residents send from the app show up here.',
  },
  hotlines: {
    key: 'hotlines',
    tab: 'sakuna',
    sub: 'hotlines',
    item: 'Hotlines',
    path: '/staff/hotlines',
    title: 'Hotlines',
    noun: 'hotline',
    name: (x) => s(x['name']),
    columns: [
      { label: 'Hotline', keys: ['name'], value: (x) => s(x['name']) },
      { label: 'Office', keys: ['office'], value: (x) => s(x['office']) },
      { label: 'Number', keys: ['number'], value: (x) => orNot(x['number']) },
      { label: 'In the app', keys: ['shown'], value: (x) => (x['shown'] ? 'Shown' : 'Hidden') },
    ],
    facts: [
      { label: 'Kind', keys: ['kind'], value: (x) => (x['kind'] === 'emergency' ? 'Emergency' : 'Municipal') },
      { label: 'Source', keys: ['source'], value: (x) => orNot(x['source']) },
      { label: 'Last change', keys: ['updated_at'], value: (x) => when(x['updated_at']) },
    ],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, min: 2, max: 120 },
      { key: 'office', label: 'Office', type: 'text', required: true, min: 2, max: 160 },
      { key: 'number', label: 'Number', type: 'text', max: 40 },
      { key: 'kind', label: 'Kind', type: 'select', options: ['emergency', 'municipal'] },
      { key: 'source', label: 'Source of the number', type: 'text', required: true, max: 300 },
      { key: 'shown', label: 'Shown in the app', type: 'check' },
    ],
    createNeed: 'Publish',
    editNeed: 'Publish',
    editable: () => true,
    values: (x) => ({
      name: x['name'] ?? '',
      office: x['office'] ?? '',
      number: x['number'] ?? '',
      kind: x['kind'] ?? 'municipal',
      source: x['source'] ?? '',
      shown: x['shown'] ?? true,
    }),
    body: (v) => ({
      name: s(v['name']).trim(),
      office: s(v['office']).trim(),
      number: nullIfBlank(v['number']),
      kind: v['kind'] || 'municipal',
      source: s(v['source']).trim(),
      shown: !!v['shown'],
    }),
    actions: [
      {
        verb: 'delete',
        label: 'Delete',
        need: 'Publish',
        danger: true,
        when: () => true,
        done: 'The hotline was deleted.',
        confirm: 'Delete this hotline? Residents stop seeing it in the app. This cannot be undone.',
      },
    ],
    empty: 'No hotlines yet.',
  },
  centres: {
    key: 'centres',
    tab: 'sakuna',
    sub: 'evacuation-centres',
    item: 'Evacuation centres',
    path: '/staff/evacuation-centres',
    title: 'Evacuation centers',
    noun: 'evacuation center',
    scoped: true,
    name: (x) => s(x['name']),
    columns: [
      { label: 'Center', keys: ['name'], value: (x) => s(x['name']) },
      { label: 'Barangay', keys: ['barangay'], value: (x) => s(x['barangay']) },
      {
        label: 'People',
        keys: ['current_occupancy', 'total_capacity'],
        value: (x) => s(x['current_occupancy']) + ' of ' + s(x['total_capacity']),
      },
    ],
    facts: [
      { label: 'Available', keys: ['available'], value: (x) => s(x['available']) },
      {
        label: 'Services',
        keys: ['services'],
        value: (x) => (Array.isArray(x['services']) && x['services'].length ? (x['services'] as string[]).join(', ') : 'None listed'),
      },
      { label: 'Contact', keys: ['contact_number'], value: (x) => orNot(x['contact_number']) },
      { label: 'Last change', keys: ['updated_at'], value: (x) => when(x['updated_at']) },
    ],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, min: 2, max: 160 },
      { key: 'barangay', label: 'Barangay', type: 'select', options: BRGY, required: true },
      { key: 'total_capacity', label: 'Capacity', type: 'number', required: true, min: 1, max: 100000 },
      { key: 'current_occupancy', label: 'People there now', type: 'number', min: 0, max: 100000 },
      { key: 'status', label: 'Status', type: 'select', options: ['Standby', 'Open', 'Full', 'Closed'] },
      { key: 'contact_number', label: 'Contact number', type: 'text', max: 40 },
      { key: 'services', label: 'Services (one per line)', type: 'lines' },
    ],
    createNeed: 'Publish',
    editNeed: 'Publish',
    editable: () => true,
    values: (x) => ({
      name: x['name'] ?? '',
      barangay: x['barangay'] ?? '',
      total_capacity: x['total_capacity'] ?? '',
      current_occupancy: x['current_occupancy'] ?? 0,
      status: x['status'] ?? 'Standby',
      contact_number: x['contact_number'] ?? '',
      services: lines(x['services'] ?? []).join('\n'),
    }),
    body: (v) => ({
      name: s(v['name']).trim(),
      barangay: v['barangay'],
      total_capacity: Number(v['total_capacity']),
      current_occupancy: Number(v['current_occupancy'] || 0),
      status: v['status'] || 'Standby',
      contact_number: nullIfBlank(v['contact_number']),
      services: lines(v['services']),
    }),
    actions: [
      {
        verb: 'delete',
        label: 'Delete',
        need: 'Publish',
        danger: true,
        when: () => true,
        done: 'The evacuation center was deleted.',
        confirm: 'Delete this evacuation center? Residents stop seeing it in the app. This cannot be undone.',
      },
    ],
    empty: 'No evacuation centers yet.',
  },
  advisories: {
    key: 'advisories',
    drafts: true,
    tab: 'sakuna',
    sub: 'advisories-and-alerts',
    item: 'Advisories & alerts',
    path: '/staff/advisories',
    title: 'Advisories & alerts',
    noun: 'advisory',
    statuses: ['All', 'Draft', 'Published', 'Archived'],
    name: (x) => s(x['title']),
    columns: [
      { label: 'Advisory', keys: ['title'], value: (x) => s(x['title']) },
      {
        label: 'Level',
        keys: ['level'],
        value: (x) => levelLabel(x),
        pill: (x) => ({ info: 'blue', warning: 'gold', danger: 'rose' })[s(x['level'])] ?? 'slate',
        nowrap: true,
      },
      {
        label: 'For',
        keys: ['audience_barangays'],
        value: (x) =>
          Array.isArray(x['audience_barangays']) && x['audience_barangays'].length
            ? (x['audience_barangays'] as string[]).join(', ')
            : 'Whole LGU',
      },
      {
        label: 'Until',
        keys: ['expires_at'],
        value: (x) => (x['expires_at'] ? fmtDate(s(x['expires_at'])) : 'No end date'),
        nowrap: true,
      },
    ],
    facts: [
      { label: 'Text', keys: ['body'], value: (x) => s(x['body']) },
      { label: 'Published', keys: ['published_at'], value: (x) => when(x['published_at']) },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, min: 3, max: 140 },
      { key: 'level', label: 'Level', type: 'select', options: ['info', 'warning', 'danger'], optionLabel: (v) => LEVEL_LABELS[v] ?? v },
      { key: 'expires_at', label: 'Shown until (Optional)', type: 'date' },
      { key: 'audience_barangays', label: 'Barangays (one per line; blank for the whole LGU)', type: 'lines' },
      { key: 'body', label: 'Text', type: 'textarea', required: true, min: 10, max: 4000 },
    ],
    createNeed: 'Publish',
    editNeed: 'Publish',
    editable: (x) => x.status !== 'Archived',
    values: (x) => ({
      title: x['title'] ?? '',
      level: x['level'] ?? 'info',
      expires_at: s(x['expires_at']).slice(0, 10),
      audience_barangays: lines(x['audience_barangays'] ?? []).join('\n'),
      body: x['body'] ?? '',
    }),
    body: (v) => ({
      title: s(v['title']).trim(),
      level: v['level'] || 'info',
      expires_at: v['expires_at'] ? s(v['expires_at']) + 'T15:59:59.000Z' : null,
      audience_barangays: lines(v['audience_barangays']),
      body: s(v['body']).trim(),
    }),
    actions: [
      {
        verb: 'publish',
        label: 'Publish',
        need: 'Publish',
        danger: true,
        primary: () => true,
        when: (x) => x.status === 'Draft',
        done: 'The advisory is published. Residents get it now.',
        confirm: (x) =>
          `Send ${/^[aeiou]/i.test(levelLabel(x)) ? 'an' : 'a'} ${levelLabel(x)} to every resident in ${audienceOf(x)}? Residents can't mute advisories.`,
        // v1.1.4: the same audience resolution as publish, so the dialog can say how many residents get it.
        preview: {
          path: '/staff/advisories/audience-count',
          query: (x) => ({
            level: s(x['level']) || 'info',
            barangays: (Array.isArray(x['audience_barangays']) ? (x['audience_barangays'] as string[]) : []).join(','),
          }),
        },
        confirmWith: (x, d) => advisoryAudienceText(x, d),
      },
      publishing('advisory')[1],
    ],
    empty: 'No advisories yet.',
  },
  ids: {
    key: 'ids',
    tab: 'digital-id',
    sub: 'resident-ids',
    item: 'Milagros Resident ID',
    path: '/staff/resident-ids',
    title: 'Resident IDs',
    noun: 'Resident ID',
    // Tester, 28 Dec 2026: Reissue was hard to find. It opens with an ID, and a suspended ID has none until it is reinstated.
    // Since 2 Jan 2027 everybody who may do one of the three is told, and only what they may do.
    opens: (may) => {
      const does = [...(may('Suspend') ? ['suspend', 'reinstate'] : []), ...(may('Issue') ? ['reissue'] : [])];
      return does.length ? `Click an ID to ${anyOf(does)} it.` : '';
    },
    missing: (x, may) => (x.status === 'Suspended' && may('Issue') ? 'To reissue this ID, reinstate it first.' : ''),
    openInBox: true,
    hasOne: true,
    scoped: true,
    search: true,
    statuses: ['All', 'Active', 'Suspended', 'Expired'],
    name: (x) => s(x['number']) + ' · ' + s(x['holder_name']),
    columns: [
      { label: 'Resident no.', keys: ['number'], value: (x) => s(x['number']) },
      { label: 'Holder', keys: ['holder_name'], value: (x) => s(x['holder_name']) },
      { label: 'Barangay', keys: ['barangay'], value: (x) => s(x['barangay']) },
      { label: 'Valid until', keys: ['valid_until'], value: (x) => fmtDate(s(x['valid_until'])), nowrap: true },
    ],
    facts: [
      { label: 'Issued', keys: ['issued_at'], value: (x) => when(x['issued_at']) },
      { label: 'Valid until', keys: ['valid_until'], value: (x) => fmtDate(s(x['valid_until'])) },
      {
        label: 'Card',
        keys: ['generation'],
        value: (x) => (Number(x['generation']) > 1 ? 'Reissued (card ' + s(x['generation']) + ')' : 'First card'),
      },
      {
        label: 'Suspended',
        keys: ['suspended_reason'],
        value: (x) =>
          x['suspended_reason']
            ? s(x['suspended_reason']) + ' (' + when(x['suspended_at']) + (x['suspended_by'] ? ', ' + s(x['suspended_by']) : '') + ')'
            : 'No',
      },
    ],
    createNeed: null,
    actions: [
      {
        verb: 'suspend',
        label: 'Suspend',
        need: 'Suspend',
        danger: true,
        when: (x) => x.status === 'Active',
        done: 'The ID is suspended. Scans show it as not valid.',
        about: 'Scans of the card show it as not valid until it is reinstated.',
        confirm: 'Suspend this ID? Scans of the card show it as not valid until it is reinstated.',
        // The server refuses a reason shorter than 10 characters.
        ask: [{ key: 'reason', label: 'Why is it suspended?', type: 'textarea', required: true, min: 10, max: 500 }],
        body: (_x, v) => ({ reason: s(v['reason']).trim() }),
      },
      {
        verb: 'reinstate',
        label: 'Reinstate',
        // The server asks the same right for both ways (`residentid/service.ts`).
        need: 'Suspend',
        when: (x) => x.status === 'Suspended',
        done: 'The ID is valid again.',
        about: 'Scans of the card show it as valid again.',
        confirm: 'Reinstate this ID? Scans show it as valid again.',
      },
      { ...REISSUE, when: (x) => x.status !== 'Suspended' && x.status !== 'Expired', ask: reissueAsks(REISSUE_WHY) },
      { ...REISSUE, when: (x) => x.status === 'Expired', ask: reissueAsks(['The ID expired', ...REISSUE_WHY]) },
    ],
    empty: 'No Resident IDs match. IDs are issued when a resident is verified.',
  },
};
