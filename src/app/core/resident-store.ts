import { Injectable, computed, inject, signal } from '@angular/core';
import { AccessService } from './access';
import { MONTHS, monthIn, today } from './dates';
import { ID_TYPES } from './id-types';
import { load as read, save as write } from './persist';
import { tabByKey } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { WorkflowStore } from './workflow';
import { pesoAmount } from './money';

/**
 * One record per resident, put together from the sample rows of the Residents and Digital ID pages,
 * so the registry, the verification queue, the ID list and the scan log all describe the same person.
 * Fields, option lists and wording follow the mobile app (lib/models/resident_profile.dart).
 * Every value is a sample: mobile numbers are masked and cannot be dialled.
 */
export interface Member {
  name: string;
  relationship: string;
  age: number;
  sex: string;
  hasAccount: boolean;
}
export interface WalletItem {
  key: string;
  short: string;
  label: string;
  agency: string;
  masked: string;
  added: string;
  expires: string;
  state: '' | 'Expired' | 'Expires soon';
}
export interface Happening {
  what: string;
  by: string;
  at: string;
}
export interface CardState {
  number: string;
  issued: string;
  until: string;
  status: 'Active' | 'Suspended' | 'Expired' | 'Not issued';
  reason: string;
}

export interface ResidentRecord {
  id: string;
  name: string;
  barangay: string;
  purok: string;
  address: string;
  birthdate: string;
  age: number;
  sex: string;
  civilStatus: string;
  mobile: string;
  email: string;
  occupation: string;
  education: string;
  classes: string[];
  /** Sakuna step 5 (Kim, 19 Nov 2026): optional RSBSA (Farmer, DA) and FishR (Fisherfolk, BFAR) numbers; '' when none. Samples carry none. */
  rsbsaNo: string;
  fishrNo: string;
  /** 4Ps member since (2 Jan 2027): "2019" or "2019-03", while "4Ps Beneficiary" is ticked; '' when none. Samples carry none. */
  fourPsSince: string;
  joined: string;
  requests: number;
  completeness: number;
  /** The account status the app shows: Verified, Unverified or Rejected. */
  status: 'Verified' | 'Unverified' | 'Rejected';
  /** Where the verification stands: Pending Review, Resubmitted, Verified or Rejected. */
  queue: string;
  waiting: string;
  idShown: { type: string; uploaded: string };
  /** Sample findings: [ID photo matches the selfie, address is in the barangay, no duplicate account]. */
  checks: [boolean, boolean, boolean];
  rejection: { reason: string; fixes: string; when: string } | null;
  /** Set on a second sign-up that looks like an existing resident: the reference of the flagged pair. */
  duplicateOf: string;
  /** True when it was confirmed as the same person, so it can never be verified. */
  blocked: boolean;
  household: {
    id: string;
    familyId: string;
    familyName: string;
    members: Member[];
    record: string;
    ownership: string;
    type: string;
    rooms: number;
    water: string;
    toilet: string;
    electricity: string;
    internet: boolean;
    income: string;
  };
  emergency: { name: string; relationship: string; phone: string };
  card: CardState;
  wallet: WalletItem[];
  history: Happening[];
}

export interface Scan {
  n: number;
  name: string;
  number: string;
  where: string;
  when: string;
  result: string;
}

type Edits = Partial<
  Pick<
    ResidentRecord,
    | 'barangay'
    | 'birthdate'
    | 'sex'
    | 'civilStatus'
    | 'mobile'
    | 'email'
    | 'occupation'
    | 'education'
    | 'purok'
    | 'classes'
    | 'rsbsaNo'
    | 'fishrNo'
    | 'fourPsSince'
  >
>;
/** `settled` records how a duplicate pair was decided; it is the decision itself, not something read off a reason. */
interface Patch {
  settled?: 'same' | 'different';
  edits?: Edits;
  rejection?: ResidentRecord['rejection'];
  card?: Partial<CardState>;
  history?: Happening[];
  idType?: string;
}
interface Seed {
  name: string;
  barangay: string;
  joined?: string;
  requests?: number;
  regStatus?: string;
  inQueue?: boolean;
  idType?: string;
  waiting?: string;
  dup?: string;
  like?: string;
  dupMobile?: string;
  dupPurok?: string;
  rejReason?: string;
  rejStatus?: string;
  rejWhen?: string;
  cardNo?: string;
  until?: string;
  cardStatus?: string;
  purok?: string;
  members?: number;
  record?: string;
}

/** The app's own option lists. */
export const OPTIONS = {
  sex: ['Male', 'Female'],
  civilStatus: ['Single', 'Married', 'Widowed', 'Separated', 'Divorced'],
  education: ['No Formal Education', 'Elementary', 'High School', 'Senior High School', 'Vocational', 'College', 'Post Graduate'],
  // Farmer and Fisherfolk: Sakuna step 5 (Kim, 19 Nov 2026), the backend's residents/options.ts order.
  classes: ['Senior Citizen', 'Person with Disability (PWD)', 'Solo Parent', 'Registered Voter', '4Ps Beneficiary', 'Farmer', 'Fisherfolk'],
  relationship: ['Spouse', 'Son', 'Daughter', 'Father', 'Mother', 'Sibling', 'Grandchild', 'Other Relative'],
  ownership: ['Owned', 'Renting', 'Rent-Free with Consent', 'Informal Settler'],
  housing: ['Concrete', 'Semi-Concrete', 'Wood', 'Mixed / Light Materials'],
  water: ['Piped / Communal System', 'Deep Well', 'Shallow Well', 'Bottled / Refilled'],
  toilet: ['Water-Sealed (Own Use)', 'Water-Sealed (Shared)', 'Open Pit'],
  electricity: ['Grid-Connected (Meralco/Coop)', 'Solar', 'Shared / Informal Connection'],
};
/** A sample farmer or fisherman is in that sector, as the app's profile would record it. */
const livelihood = (occupation: string): string[] =>
  occupation === 'Farmer' ? ['Farmer'] : occupation === 'Fisherman' ? ['Fisherfolk'] : [];
const OCCUPATIONS = [
  'Fisherman',
  'Farmer',
  'Teacher',
  'Tricycle Driver',
  'Sari-Sari Store Vendor',
  'Construction Worker',
  'Student',
  'Barangay Health Worker',
];

/** Reasons a verifier can give. The first is the app's own; the rest are the portal's sample list. */
export const VERIFY_REJECTIONS: { reason: string; fixes: string }[] = [
  {
    reason: 'Valid ID photo is unclear or cropped.',
    fixes: "Retake a sharp front photo of your PhilSys ID, driver's license or UMID. Keep all four corners in the frame, with no glare.",
  },
  {
    reason: 'The details typed do not match the ID.',
    fixes: 'Check your name and date of birth against your ID, correct them, and submit again.',
  },
  {
    reason: 'The address could not be confirmed.',
    fixes: 'Add your complete Sitio / Purok, or bring a proof of residency to your barangay hall.',
  },
  { reason: 'Not a resident of the barangay.', fixes: 'Choose the barangay where you live now and submit again.' },
  {
    reason: 'Duplicate of a verified account.',
    fixes: 'Sign in with your original account. Milagros allows one verified account per resident.',
  },
];

const QUEUE_KEY = 'residents/verification-queue/';

/**
 * Two accounts that may be one person. `name` is the verified resident; the second sign-up is an account of
 * its own that shares the same person's details except where `second` says otherwise.
 */
export interface DuplicatePair {
  ref: string;
  barangay: string;
  name: string;
  when: string;
  second: { mobile: string; idType: string; purok?: string };
}
export const DUPLICATE_PAIRS: DuplicatePair[] = [
  {
    ref: 'DUP-2026-0019',
    barangay: 'Matanglad',
    name: 'Sample Resident 19',
    when: 'Yesterday',
    second: { mobile: '09XX XXX 8830', idType: 'None yet' },
  },
  {
    ref: 'DUP-2026-0020',
    barangay: 'Tawad',
    name: 'Sample Resident 08',
    when: '3 h ago',
    second: { mobile: '09XX XXX 5521', idType: 'PhilHealth', purok: 'Purok 5' },
  },
];
/** The name the second sign-up goes by in the portal, so the two accounts can be told apart. */
export const secondOf = (pair: DuplicatePair) => pair.name + ' (second sign-up)';
const DUPLICATE_REASON = VERIFY_REJECTIONS[4];
const STORE_KEY = 'residents.v1';
/** Residents whose sample review has a finding: [ID photo, address, duplicates]. */
export const CHECKS: Record<string, [boolean, boolean, boolean]> = {
  'Sample Resident 15': [true, false, true],
  'Sample Resident 17': [false, true, true],
};

/** The app's three demo residents keep the details the app gives them (lib/services/mock_catalog.dart). */
const KNOWN: Record<string, { birthdate: string; sex: string; civilStatus: string; occupation: string; education: string }> = {
  'Sample Resident 19': {
    birthdate: '4 Feb 2001',
    sex: 'Female',
    civilStatus: 'Single',
    occupation: 'Student',
    education: 'Senior High School',
  },
  'Sample Resident 20': { birthdate: '8 Jun 1990', sex: 'Male', civilStatus: 'Married', occupation: 'Fisherman', education: 'High School' },
  'Sample Resident 21': {
    birthdate: '27 Oct 1992',
    sex: 'Male',
    civilStatus: 'Single',
    occupation: 'Tricycle Driver',
    education: 'High School',
  },
};

/** True when "Dec 2025" is a month that has ended. Anything else, such as a sample date, is not past. */
export function isPast(until: string): boolean {
  const m = /^([A-Z][a-z]{2}) (\d{4})$/.exec(until.trim());
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  return month >= 0 && new Date() >= new Date(Number(m![2]), month + 1, 1);
}

/** Reads "8 Jun 1990". Null when it is not a real date in that form. */
export function parseBirthdate(text: string): Date | null {
  const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]);
  const d = new Date(Number(m[3]), month, Number(m[1]));
  return month >= 0 && d.getDate() === Number(m[1]) && d.getMonth() === month ? d : null;
}
/** Full years since the date of birth, counted to today. */
export function ageOf(birthdate: string): number | null {
  const born = parseBirthdate(birthdate);
  if (!born) return null;
  const today = new Date();
  let years = today.getFullYear() - born.getFullYear();
  if (today < new Date(today.getFullYear(), born.getMonth(), born.getDate())) years--;
  return years;
}

const hash = (s: string, salt = 0) => {
  let x = 7 + salt;
  for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x;
};
const pick = <T>(list: T[], name: string, salt: number) => list[hash(name, salt) % list.length];
const now = () => today();

const load = () => read<Record<string, Patch>>(STORE_KEY, {});

/**
 * The sample government IDs a verified resident has in their wallet. Typed in by the resident and never checked,
 * so the numbers are masked. Worked out from the name, so the same resident always has the same ones.
 */
function sampleWallet(n: string, age: number): WalletItem[] {
  return ID_TYPES.filter((t, i) => hash(n, 20 + i) % 4 === 0 && (t.minAge === null || age >= t.minAge))
    .slice(0, 3)
    .map((t, i) => {
      const y = 2025 + (hash(n, 40 + i) % 5);
      return {
        key: t.key,
        short: t.short,
        label: t.label,
        agency: t.agency,
        masked: '•••• •••• ' + String(1000 + (hash(n, 60 + i) % 9000)),
        added: MONTHS[hash(n, 80 + i) % 12] + ' 2026',
        expires: t.expires ? MONTHS[hash(n, 90 + i) % 12] + ' ' + y : '',
        state: !t.expires ? '' : y < 2026 ? 'Expired' : y === 2026 ? 'Expires soon' : '',
      };
    });
}

/** The sample household behind a resident: who lives there and how. Stable for a name, whatever is corrected later. */
function sampleHousehold(n: string, last: string, members: number, baseAge: number, record: string): ResidentRecord['household'] {
  return {
    id: 'HH-2026-' + (100 + (hash(n, 16) % 900)),
    familyId: 'FAM-2026-' + (100 + (hash(n, 16) % 900)),
    familyName: last + ' Family',
    record,
    members: Array.from({ length: members - 1 }, (_, i) => {
      const relationship = i === 0 && baseAge > 24 ? 'Spouse' : pick(OPTIONS.relationship.slice(1), n, 100 + i);
      const memberAge =
        relationship === 'Spouse'
          ? Math.max(18, baseAge - 2)
          : /Son|Daughter|Grandchild/.test(relationship)
            ? Math.max(1, (hash(n, 120 + i) % Math.max(2, baseAge - 18)) + 1)
            : /Father|Mother/.test(relationship)
              ? baseAge + 24
              : 12 + (hash(n, 120 + i) % 50);
      return {
        name: 'Sample member ' + (i + 1) + ' of ' + last,
        relationship,
        age: memberAge,
        sex: /Son|Father/.test(relationship) ? 'Male' : /Daughter|Mother/.test(relationship) ? 'Female' : pick(OPTIONS.sex, n, 140 + i),
        hasAccount: memberAge >= 18 && hash(n, 160 + i) % 3 === 0,
      };
    }),
    ownership: pick(OPTIONS.ownership, n, 17),
    type: pick(OPTIONS.housing, n, 18),
    rooms: 1 + (hash(n, 19) % 4),
    water: pick(OPTIONS.water, n, 30),
    toilet: pick(OPTIONS.toilet, n, 31),
    electricity: pick(OPTIONS.electricity, n, 32),
    internet: hash(n, 33) % 2 === 0,
    income: pesoAmount((6 + (hash(n, 34) % 20)) * 1000),
  };
}

/** What the sample lists say already happened to a resident, before anything done in the portal. */
function seedHistory(s: Seed, baseQueue: string): Happening[] {
  return [
    { what: 'Registered in the app and submitted for verification', by: 'Resident', at: s.joined ?? 'Oct 2026' },
    ...(baseQueue === 'Verified' ? [{ what: 'Verified. Resident ID issued', by: 'Sample officer', at: s.joined ?? 'Sample date' }] : []),
    ...(s.rejReason ? [{ what: 'Rejected: ' + s.rejReason, by: 'Sample officer', at: s.rejWhen ?? 'Sample date' }] : []),
    ...(s.rejStatus === 'Resubmitted' ? [{ what: 'Resubmitted for verification', by: 'Resident', at: 'Sample date' }] : []),
  ];
}

@Injectable({ providedIn: 'root' })
export class ResidentStore {
  private readonly access = inject(AccessService);
  private readonly pages = inject(PageStore);
  private readonly flow = inject(WorkflowStore);
  private readonly patches = signal<Record<string, Patch>>(load());

  private rowsOf(tab: string, slug: string) {
    const p = pageFor(tab, slug)!;
    const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
    return this.pages.rows(tab + '/' + slug, p.rows ?? []).map((r) => (k: string) => String(r[col(k)] ?? ''));
  }

  /** What each page's sample rows say about each resident. */
  private readonly seeds = computed(() => {
    const out = new Map<string, Seed>();
    const seed = (name: string, barangay: string) => {
      if (!out.has(name)) out.set(name, { name, barangay });
      return out.get(name)!;
    };
    for (const g of this.rowsOf('residents', 'resident-registry'))
      Object.assign(seed(g('name'), g('barangay')), { joined: g('joined'), requests: Number(g('req')) || 0, regStatus: g('status') });
    for (const g of this.rowsOf('residents', 'verification-queue'))
      Object.assign(seed(g('name'), g('barangay')), { inQueue: true, idType: g('idType'), waiting: g('wait') });
    for (const g of this.rowsOf('residents', 'rejected-and-appeals'))
      Object.assign(seed(g('name'), g('barangay')), { rejReason: g('reason'), rejStatus: g('status'), rejWhen: g('when') });
    for (const g of this.rowsOf('residents', 'households'))
      Object.assign(seed(g('name'), g('barangay')), { purok: g('purok'), members: Number(g('members')) || 1, record: g('status') });
    // The second sign-up of each flagged pair is an account of its own, on hold until the pair is settled.
    for (const p of DUPLICATE_PAIRS)
      Object.assign(seed(secondOf(p), p.barangay), {
        dup: p.ref,
        like: p.name,
        regStatus: 'Unverified',
        joined: 'Oct 2026',
        idType: p.second.idType,
        dupMobile: p.second.mobile,
        dupPurok: p.second.purok ?? out.get(p.name)?.purok,
      });
    for (const g of this.rowsOf('digital-id', 'resident-ids'))
      Object.assign(seed(g('name'), g('barangay')), { cardNo: g('no'), until: g('until'), cardStatus: g('status') });
    return out;
  });

  /** Every resident the sample data knows, whatever the person's scope. */
  readonly everyone = computed(() => Array.from(this.seeds().values()).map((s) => this.build(s, this.patches()[s.name] ?? {})));

  /** Residents the current person may see in the Residents tab: their barangays only. */
  readonly forResidents = computed(() => this.scoped('residents'));
  /** The same for the Digital ID tab. */
  readonly forIds = computed(() => this.scoped('digital-id'));

  private scoped(tabKey: string) {
    const p = this.access.current();
    // The tab alone is not enough: with no sub function inside it, nothing of it can be opened.
    if (!p.superAdmin && !p.tabs[tabKey]?.subs.length) return [];
    const allowed = this.access.barangaysFor(tabByKey(tabKey));
    return this.everyone().filter((r) => !allowed || allowed.includes(r.barangay));
  }

  /** Looked up by name for every row of every list, so it is kept as a map rather than searched each time. */
  private readonly names = computed(() => new Map(this.everyone().map((r) => [r.name, r])));
  byId(id: string) {
    return this.everyone().find((r) => r.id === id);
  }
  byName(name: string) {
    return this.names().get(name);
  }

  /** Each QR check in the scan log. */
  readonly scans = computed<Scan[]>(() =>
    this.rowsOf('digital-id', 'qr-scan-log').map((g, n) => ({
      n,
      name: g('name'),
      number: g('no'),
      where: g('where'),
      when: g('when'),
      result: g('status'),
    })),
  );

  private build(s: Seed, patch: Patch): ResidentRecord {
    const n = s.name;
    // A second sign-up is the same person's details under another account.
    const n0 = s.like ?? n;
    // A resident who moved is in their new barangay everywhere: lists, scope and address.
    const barangay = patch.edits?.barangay ?? s.barangay;
    const baseQueue = s.dup
      ? 'Under Review'
      : s.inQueue
        ? 'Pending Review'
        : (s.rejStatus ?? (s.regStatus === 'Rejected' ? 'Rejected' : s.regStatus === 'Unverified' ? 'Pending Review' : 'Verified'));
    const queue = this.flow.statusOf(QUEUE_KEY + n, baseQueue);
    const status = queue === 'Verified' ? 'Verified' : queue === 'Rejected' ? 'Rejected' : 'Unverified';
    const id = s.cardNo ?? 'MM-RES-2026-' + (1000 + (hash(n, 1) % 9000));
    const year = 1958 + (hash(n0, 2) % 46);
    const known = KNOWN[n0];
    const birthdate = patch.edits?.birthdate ?? known?.birthdate ?? 1 + (hash(n0, 3) % 28) + ' ' + MONTHS[hash(n0, 4) % 12] + ' ' + year;
    const age = ageOf(birthdate) ?? new Date().getFullYear() - year;
    // The sample household is built from the unedited age, so a correction does not reshuffle it.
    const baseAge = ageOf(known?.birthdate ?? '1 Jan ' + year) ?? age;
    const purok = patch.edits?.purok ?? s.dupPurok ?? s.purok ?? 'Purok ' + (1 + (hash(n0, 5) % 6));
    const sex = patch.edits?.sex ?? known?.sex ?? pick(OPTIONS.sex, n0, 6);
    const members = Math.max(1, s.members ?? 1 + (hash(n, 7) % 5));
    const last = n0.split(' ').slice(-1)[0];
    const verified = status === 'Verified';
    const occupation = patch.edits?.occupation ?? known?.occupation ?? pick(OCCUPATIONS, n0, 10);

    const issued: CardState | null = verified
      ? {
          number: id,
          issued: s.joined ?? 'Sample date',
          until: s.until ?? 'Dec ' + (new Date().getFullYear() + 3),
          status: (s.cardStatus as CardState['status']) ?? 'Active',
          reason: s.cardStatus === 'Suspended' ? 'Reported as shown by someone other than the holder.' : '',
          ...patch.card,
        }
      : null;
    // An active ID past its "valid until" month has expired; nobody has to mark it.
    const card: CardState = !issued
      ? { number: '—', issued: '', until: '', status: 'Not issued', reason: '' }
      : issued.status === 'Active' && isPast(issued.until)
        ? { ...issued, status: 'Expired' }
        : issued;

    const wallet = verified ? sampleWallet(n, age) : [];

    const rejection =
      patch.rejection !== undefined
        ? patch.rejection
        : s.rejReason
          ? { reason: s.rejReason, fixes: 'Fix the issue and submit again in the app.', when: s.rejWhen ?? 'Sample date' }
          : null;

    return {
      id,
      name: n,
      barangay,
      purok,
      address: purok + ', Barangay ' + barangay + ', Milagros, Masbate',
      birthdate,
      age,
      sex,
      civilStatus: patch.edits?.civilStatus ?? known?.civilStatus ?? pick(OPTIONS.civilStatus.slice(0, 3), n0, 8),
      mobile: patch.edits?.mobile ?? s.dupMobile ?? '09XX XXX ' + String(1000 + (hash(n, 9) % 9000)),
      email: patch.edits?.email ?? n0.toLowerCase().replace(/[^a-z0-9]+/g, '.') + (s.dup ? '.2' : '') + '@example.com',
      occupation,
      education: patch.edits?.education ?? known?.education ?? pick(OPTIONS.education.slice(1), n0, 11),
      classes: patch.edits?.classes ?? [
        ...(age >= 60 ? ['Senior Citizen'] : []),
        ...(age >= 18 && hash(n, 12) % 2 ? ['Registered Voter'] : []),
        ...(hash(n, 13) % 7 === 0 ? ['4Ps Beneficiary'] : []),
        ...livelihood(occupation),
      ],
      rsbsaNo: patch.edits?.rsbsaNo ?? '',
      fishrNo: patch.edits?.fishrNo ?? '',
      fourPsSince: patch.edits?.fourPsSince ?? '',
      joined: s.joined ?? 'Oct 2026',
      requests: s.requests ?? 0,
      completeness: verified ? 90 + (hash(n, 14) % 11) : 35 + (hash(n, 14) % 45),
      status,
      queue,
      waiting: s.waiting ?? '',
      idShown: { type: patch.idType ?? s.idType ?? pick(['PhilSys', "Driver's License", 'UMID'], n, 15), uploaded: s.joined ?? 'Oct 2026' },
      checks: CHECKS[n] ?? [true, true, true],
      rejection: status === 'Verified' ? null : rejection,
      duplicateOf: s.dup ?? '',
      blocked: !!s.dup && patch.settled === 'same',
      household: sampleHousehold(n, last, members, baseAge, s.record ?? (verified ? 'Verified' : 'Unverified')),
      emergency: {
        name: 'Sample contact of ' + last,
        relationship: pick(['Spouse', 'Brother', 'Sister', 'Parent'], n, 35),
        phone: '09XX XXX ' + String(1000 + (hash(n, 36) % 9000)),
      },
      card,
      wallet,
      history: [...seedHistory(s, baseQueue), ...(patch.history ?? [])],
    };
  }

  private patch(name: string, change: (p: Patch) => Patch, happening: Happening) {
    this.patches.update((all) => {
      const next = change({ ...(all[name] ?? {}) });
      return { ...all, [name]: { ...next, history: [...(next.history ?? []), happening] } };
    });
    write(STORE_KEY, this.patches());
  }

  /** Approves, rejects, or takes back a resubmission. A rejection always carries a reason the resident reads. */
  decide(r: ResidentRecord, to: 'Verified' | 'Rejected' | 'Resubmitted', by: string, why?: { reason: string; fixes: string }) {
    // Only an open verification can be decided, and only a rejection can be resubmitted.
    const open = ['Pending Review', 'Resubmitted'].includes(r.queue);
    if ((to === 'Resubmitted' ? r.queue !== 'Rejected' || r.blocked : !open) || (to === 'Rejected' && !why?.reason.trim())) return;
    const what =
      to === 'Verified'
        ? 'Verified. Resident ID ' + r.id + ' issued'
        : to === 'Rejected'
          ? 'Rejected: ' + why!.reason
          : 'Resubmitted for verification';
    this.patch(
      r.name,
      (p) => ({
        ...p,
        rejection: to === 'Rejected' ? { ...why!, when: now() } : to === 'Verified' ? null : p.rejection,
        card: to === 'Verified' ? { status: 'Active', issued: now(), until: monthIn(3), reason: '' } : p.card,
      }),
      { what, by, at: now() },
    );
    this.flow.move(
      QUEUE_KEY + r.name,
      to,
      by,
      (to === 'Verified' ? 'verified ' : to === 'Rejected' ? 'rejected the verification of ' : 'took back the resubmission of ') +
        r.name +
        '.',
    );
  }

  /**
   * Takes a verification back: the resident moved away, or was verified by mistake. They become unverified
   * with the reason on record, lose the Resident ID, and may submit again.
   */
  revoke(r: ResidentRecord, reason: string, by: string) {
    if (r.queue !== 'Verified' || reason.trim().length < 10) return;
    this.patch(
      r.name,
      (p) => ({
        ...p,
        rejection: {
          reason: 'Verification revoked: ' + reason.trim(),
          fixes: 'Submit your verification again in the app, or visit your barangay hall.',
          when: now(),
        },
      }),
      { what: 'Verification revoked: ' + reason.trim() + ' Resident ID ' + r.id + ' withdrawn', by, at: now() },
    );
    this.flow.move(QUEUE_KEY + r.name, 'Rejected', by, 'revoked the verification of ' + r.name + '.');
  }

  /** How a flagged pair was settled, or '' while it is still open. */
  outcomeOf(pair: DuplicatePair): '' | 'Same person: verified account kept' | 'Different people' {
    const settled = this.patches()[secondOf(pair)]?.settled;
    return settled === 'same' ? 'Same person: verified account kept' : settled === 'different' ? 'Different people' : '';
  }

  /**
   * Settles a flagged pair, as the app describes it. Same person: the second sign-up is kept but can never be
   * verified (one verified account per resident). Different people: it goes on to the verification queue.
   * Neither account is deleted or suspended.
   */
  settleDuplicate(pair: DuplicatePair, same: boolean, by: string) {
    const first = this.byName(pair.name);
    const second = this.byName(secondOf(pair));
    if (!second || second.queue !== 'Under Review') return;
    if (same) {
      this.patch(second.name, (p) => ({ ...p, settled: 'same' as const, rejection: { ...DUPLICATE_REASON, when: now() } }), {
        what: 'Confirmed as a second account of a verified resident (' + pair.ref + '). It cannot be verified',
        by,
        at: now(),
      });
      this.flow.move(
        QUEUE_KEY + second.name,
        'Rejected',
        by,
        'settled ' + pair.ref + ' as the same person; the second sign-up cannot be verified.',
      );
    } else {
      this.patch(second.name, (p) => ({ ...p, settled: 'different' as const }), {
        what: 'Cleared as a different person (' + pair.ref + '). Sent on to the verification queue',
        by,
        at: now(),
      });
      this.flow.move(
        QUEUE_KEY + second.name,
        'Pending Review',
        by,
        'settled ' + pair.ref + ' as different people; the second sign-up goes on to verification.',
      );
    }
    if (first)
      this.patch(first.name, (p) => p, {
        what:
          pair.ref +
          ' settled: ' +
          (same ? 'the second sign-up is the same person and stays unverified' : 'the second sign-up is a different person'),
        by,
        at: now(),
      });
  }

  /** Puts a settled pair back on hold, when the decision was a mistake. A second sign-up already verified stays verified. */
  reopenDuplicate(pair: DuplicatePair, why: string, by: string) {
    const second = this.byName(secondOf(pair));
    if (!second || !this.outcomeOf(pair) || second.status === 'Verified') return;
    this.patch(second.name, (p) => ({ ...p, settled: undefined, rejection: null }), {
      what: pair.ref + ' reopened: ' + why,
      by,
      at: now(),
    });
    this.flow.move(QUEUE_KEY + second.name, 'Under Review', by, 'reopened ' + pair.ref + '.');
    const first = this.byName(pair.name);
    if (first) this.patch(first.name, (p) => p, { what: pair.ref + ' reopened: ' + why, by, at: now() });
  }

  /** Corrects details. The name is locked, as in the app. */
  edit(r: ResidentRecord, edits: Edits, by: string) {
    const changed = Object.keys(edits).filter(
      (k) => String((edits as Record<string, unknown>)[k]) !== String((r as unknown as Record<string, unknown>)[k]),
    );
    if (!changed.length) return;
    const only = Object.fromEntries(changed.map((k) => [k, (edits as Record<string, unknown>)[k]])) as Edits;
    const words: Record<string, string> = {
      barangay: 'barangay (moved from ' + r.barangay + ' to ' + (edits.barangay ?? '') + ')',
      birthdate: 'date of birth',
      civilStatus: 'civil status',
      mobile: 'mobile number',
      email: 'email address',
      purok: 'sitio / purok',
      education: 'educational attainment',
      classes: 'classifications',
      rsbsaNo: 'RSBSA number',
      fishrNo: 'FishR number',
      fourPsSince: '4Ps member since',
    };
    this.patch(r.name, (p) => ({ ...p, edits: { ...p.edits, ...only } }), {
      what: 'Details corrected: ' + changed.map((k) => words[k] ?? k).join(', '),
      by,
      at: now(),
    });
    this.flow.note(by, 'corrected the details of ' + r.name + '.');
  }

  /** Suspends, reinstates or reissues the Resident ID. */
  setCard(r: ResidentRecord, change: Partial<CardState>, what: string, by: string) {
    // There is no card to change until the resident is verified.
    if (r.card.status === 'Not issued') return;
    this.patch(r.name, (p) => ({ ...p, card: { ...p.card, ...change } }), { what, by, at: now() });
    this.flow.note(by, what.charAt(0).toLowerCase() + what.slice(1) + ' for ' + r.name + '.');
  }
}
