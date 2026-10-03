import { Injectable, computed, inject, signal } from '@angular/core';
import { AccessService } from './access';
import { ID_TYPES } from './id-types';
import { tabByKey } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { WorkflowStore } from './workflow';

/**
 * One record per resident, put together from the sample rows of the Residents and Digital ID pages,
 * so the registry, the verification queue, the ID list and the scan log all describe the same person.
 * Fields, option lists and wording follow the mobile app (lib/models/resident_profile.dart).
 * Every value is a sample: mobile numbers are masked and cannot be dialled.
 */
export interface Member { name: string; relationship: string; age: number; sex: string; hasAccount: boolean }
export interface WalletItem { key: string; short: string; label: string; agency: string; masked: string; added: string; expires: string; state: '' | 'Expired' | 'Expires soon' }
export interface Happening { what: string; by: string; at: string }
export interface CardState { number: string; issued: string; until: string; status: 'Active' | 'Suspended' | 'Expired' | 'Not issued'; reason: string }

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
    id: string; familyId: string; familyName: string; members: Member[]; record: string;
    ownership: string; type: string; rooms: number; water: string; toilet: string; electricity: string; internet: boolean; income: string;
  };
  emergency: { name: string; relationship: string; phone: string };
  card: CardState;
  wallet: WalletItem[];
  history: Happening[];
}

export interface Scan { n: number; name: string; number: string; where: string; when: string; result: string }

type Edits = Partial<Pick<ResidentRecord, 'birthdate' | 'sex' | 'civilStatus' | 'mobile' | 'email' | 'occupation' | 'education' | 'purok' | 'classes'>>;
interface Patch { edits?: Edits; rejection?: ResidentRecord['rejection']; card?: Partial<CardState>; history?: Happening[]; idType?: string }
interface Seed {
  name: string; barangay: string; joined?: string; requests?: number; regStatus?: string; inQueue?: boolean; idType?: string; waiting?: string;
  dup?: string; rejReason?: string; rejStatus?: string; rejWhen?: string; cardNo?: string; until?: string; cardStatus?: string; purok?: string; members?: number; record?: string;
}

/** The app's own option lists. */
export const OPTIONS = {
  sex: ['Male', 'Female'],
  civilStatus: ['Single', 'Married', 'Widowed', 'Separated', 'Divorced'],
  education: ['No Formal Education', 'Elementary', 'High School', 'Senior High School', 'Vocational', 'College', 'Post Graduate'],
  classes: ['Senior Citizen', 'Person with Disability (PWD)', 'Solo Parent', 'Registered Voter', '4Ps Beneficiary'],
  relationship: ['Spouse', 'Son', 'Daughter', 'Father', 'Mother', 'Sibling', 'Grandchild', 'Other Relative'],
  ownership: ['Owned', 'Renting', 'Rent-Free with Consent', 'Informal Settler'],
  housing: ['Concrete', 'Semi-Concrete', 'Wood', 'Mixed / Light Materials'],
  water: ['Piped / Communal System', 'Deep Well', 'Shallow Well', 'Bottled / Refilled'],
  toilet: ['Water-Sealed (Own Use)', 'Water-Sealed (Shared)', 'Open Pit'],
  electricity: ['Grid-Connected (Meralco/Coop)', 'Solar', 'Shared / Informal Connection'],
};
const OCCUPATIONS = ['Fisherman', 'Farmer', 'Teacher', 'Tricycle Driver', 'Sari-Sari Store Vendor', 'Construction Worker', 'Student', 'Barangay Health Worker'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Reasons a verifier can give. The first is the app's own; the rest are the portal's sample list. */
export const VERIFY_REJECTIONS: { reason: string; fixes: string }[] = [
  { reason: 'Valid ID photo is unclear or cropped.', fixes: "Retake a sharp front photo of your PhilSys ID, driver's license or UMID. Keep all four corners in the frame, with no glare." },
  { reason: 'The details typed do not match the ID.', fixes: 'Check your name and birth date against your ID, correct them, and submit again.' },
  { reason: 'The address could not be confirmed.', fixes: 'Add your complete Sitio / Purok, or bring a proof of residency to your barangay hall.' },
  { reason: 'Not a resident of the barangay.', fixes: 'Choose the barangay where you live now and submit again.' },
  { reason: 'Duplicate of a verified account.', fixes: 'Sign in with your original account. Milagros allows one verified account per resident.' },
];

const QUEUE_KEY = 'residents/verification-queue/';

/** Two accounts that may be one person. The first is the verified resident; the second is the new sign-up. */
export interface DuplicateSide { name: string; kind: string; verified: boolean; fields: [string, string][] }
export interface DuplicatePair { ref: string; barangay: string; sides: [DuplicateSide, DuplicateSide] }
export const DUPLICATE_PAIRS: DuplicatePair[] = [
  {
    ref: 'DUP-0019', barangay: 'Matanglad',
    sides: [
      { name: 'Perlita Quiambao', kind: 'Verified since Mar 2024', verified: true, fields: [['Birthday', '4 Feb 2001'], ['Address', 'Purok 2, Matanglad'], ['Mobile', '09XX XXX 4412'], ['ID shown', 'PhilSys']] },
      { name: 'Perlita Quiambao', kind: 'New sign-up, 1 day ago', verified: false, fields: [['Birthday', '4 Feb 2001'], ['Address', 'Purok 2, Matanglad'], ['Mobile', '09XX XXX 8830'], ['ID shown', 'None yet']] },
    ],
  },
  {
    ref: 'DUP-0020', barangay: 'Tawad',
    sides: [
      { name: 'Sample Resident 08', kind: 'Verified since Aug 2026', verified: true, fields: [['Birthday', 'Sample date'], ['Address', 'Purok 3, Tawad'], ['Mobile', '09XX XXX 1077'], ['ID shown', "Voter's"]] },
      { name: 'Sample Resident 08', kind: 'New sign-up, 3 hours ago', verified: false, fields: [['Birthday', 'Sample date'], ['Address', 'Purok 5, Tawad'], ['Mobile', '09XX XXX 5521'], ['ID shown', 'PhilHealth']] },
    ],
  },
];
/** The name the second sign-up goes by in the portal, so the two accounts can be told apart. */
export const secondOf = (pair: DuplicatePair) => pair.sides[1].name + ' (second sign-up)';
const DUPLICATE_REASON = VERIFY_REJECTIONS[4];
const STORE_KEY = 'milagros-admin.residents.v1';
/** Residents whose sample review has a finding: [ID photo, address, duplicates]. */
export const CHECKS: Record<string, [boolean, boolean, boolean]> = {
  'Nicanor Sarmiento': [true, true, false], 'Sample Resident 15': [true, false, true], 'Sample Resident 17': [false, true, true],
};

/** The app's three demo residents keep the details the app gives them (lib/services/mock_catalog.dart). */
const KNOWN: Record<string, { birthdate: string; sex: string; civilStatus: string; occupation: string; education: string }> = {
  'Perlita Quiambao': { birthdate: '4 Feb 2001', sex: 'Female', civilStatus: 'Single', occupation: 'Student', education: 'Senior High School' },
  'Nicanor Sarmiento': { birthdate: '8 Jun 1990', sex: 'Male', civilStatus: 'Married', occupation: 'Fisherman', education: 'High School' },
  'Anacleto Dimaculangan': { birthdate: '27 Oct 1992', sex: 'Male', civilStatus: 'Single', occupation: 'Tricycle Driver', education: 'High School' },
};

const hash = (s: string, salt = 0) => { let x = 7 + salt; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
const pick = <T>(list: T[], name: string, salt: number) => list[hash(name, salt) % list.length];
const now = () => { const d = new Date(); return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear(); };

function load(): Record<string, Patch> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, Patch>;
  } catch {
    return {};
  }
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
    for (const g of this.rowsOf('residents', 'resident-registry')) Object.assign(seed(g('name'), g('barangay')), { joined: g('joined'), requests: Number(g('req')) || 0, regStatus: g('status') });
    for (const g of this.rowsOf('residents', 'verification-queue')) Object.assign(seed(g('name'), g('barangay')), { inQueue: true, idType: g('idType'), waiting: g('wait') });
    for (const g of this.rowsOf('residents', 'rejected-and-appeals')) Object.assign(seed(g('name'), g('barangay')), { rejReason: g('reason'), rejStatus: g('status'), rejWhen: g('when') });
    for (const g of this.rowsOf('residents', 'households')) Object.assign(seed(g('name'), g('barangay')), { purok: g('purok'), members: Number(g('members')) || 1, record: g('status') });
    // The second sign-up of each flagged pair is an account of its own, on hold until the pair is settled.
    for (const p of DUPLICATE_PAIRS) Object.assign(seed(secondOf(p), p.barangay), { dup: p.ref, regStatus: 'Unverified', joined: 'Oct 2026' });
    for (const g of this.rowsOf('digital-id', 'resident-ids')) Object.assign(seed(g('name'), g('barangay')), { cardNo: g('no'), until: g('until'), cardStatus: g('status') });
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
    if (!p.superAdmin && !p.tabs[tabKey]) return [];
    const allowed = this.access.barangaysFor(tabByKey(tabKey));
    return this.everyone().filter((r) => !allowed || allowed.includes(r.barangay));
  }

  byId(id: string) {
    return this.everyone().find((r) => r.id === id);
  }
  byName(name: string) {
    return this.everyone().find((r) => r.name === name);
  }

  /** Each QR check in the scan log. */
  readonly scans = computed<Scan[]>(() => this.rowsOf('digital-id', 'qr-scan-log').map((g, n) => ({ n, name: g('name'), number: g('no'), where: g('where'), when: g('when'), result: g('status') })));

  private build(s: Seed, patch: Patch): ResidentRecord {
    const n = s.name;
    const baseQueue = s.dup ? 'Under Review' : s.inQueue ? 'Pending Review' : (s.rejStatus ?? (s.regStatus === 'Rejected' ? 'Rejected' : s.regStatus === 'Unverified' ? 'Pending Review' : 'Verified'));
    const queue = this.flow.statusOf(QUEUE_KEY + n, baseQueue);
    const status = queue === 'Verified' ? 'Verified' : queue === 'Rejected' ? 'Rejected' : 'Unverified';
    const id = s.cardNo ?? 'MM-RES-2026-' + (1000 + (hash(n, 1) % 9000));
    const year = 1958 + (hash(n, 2) % 46);
    const known = KNOWN[n];
    const birthdate = patch.edits?.birthdate ?? known?.birthdate ?? (1 + (hash(n, 3) % 28)) + ' ' + MONTHS[hash(n, 4) % 12] + ' ' + year;
    const age = 2026 - (Number(birthdate.slice(-4)) || year);
    const purok = patch.edits?.purok ?? s.purok ?? 'Purok ' + (1 + (hash(n, 5) % 6));
    const sex = patch.edits?.sex ?? known?.sex ?? pick(OPTIONS.sex, n, 6);
    const members = Math.max(1, s.members ?? 1 + (hash(n, 7) % 5));
    const last = n.split(' ').slice(-1)[0];
    const verified = status === 'Verified';

    const card: CardState = verified
      ? { number: id, issued: s.joined ?? 'Sample date', until: s.until ?? 'Dec 2029', status: (s.cardStatus as CardState['status']) ?? 'Active', reason: s.cardStatus === 'Suspended' ? 'Reported as shown by someone other than the holder.' : '', ...patch.card }
      : { number: '—', issued: '', until: '', status: 'Not issued', reason: '' };

    // Only verified residents carry a wallet here; what they added is typed in by them and never checked.
    const wallet: WalletItem[] = verified
      ? ID_TYPES.filter((t, i) => hash(n, 20 + i) % 4 === 0 && (t.minAge === null || age >= t.minAge)).slice(0, 3).map((t, i) => {
          const y = 2025 + (hash(n, 40 + i) % 5);
          return {
            key: t.key, short: t.short, label: t.label, agency: t.agency, masked: '•••• •••• ' + String(1000 + (hash(n, 60 + i) % 9000)),
            added: MONTHS[hash(n, 80 + i) % 12] + ' 2026', expires: t.expires ? MONTHS[hash(n, 90 + i) % 12] + ' ' + y : '',
            state: !t.expires ? '' : y < 2026 ? 'Expired' : y === 2026 ? 'Expires soon' : '',
          };
        })
      : [];

    const rejection = patch.rejection !== undefined ? patch.rejection : s.rejReason ? { reason: s.rejReason, fixes: 'Fix the issue and submit again in the app.', when: s.rejWhen ?? 'Sample date' } : null;

    return {
      id, name: n, barangay: s.barangay, purok, address: purok + ', Barangay ' + s.barangay + ', Milagros, Masbate',
      birthdate, age, sex, civilStatus: patch.edits?.civilStatus ?? known?.civilStatus ?? pick(OPTIONS.civilStatus.slice(0, 3), n, 8),
      mobile: patch.edits?.mobile ?? '09XX XXX ' + String(1000 + (hash(n, 9) % 9000)), email: patch.edits?.email ?? n.toLowerCase().replace(/[^a-z0-9]+/g, '.') + '@example.com',
      occupation: patch.edits?.occupation ?? known?.occupation ?? pick(OCCUPATIONS, n, 10), education: patch.edits?.education ?? known?.education ?? pick(OPTIONS.education.slice(1), n, 11),
      classes: patch.edits?.classes ?? [...(age >= 60 ? ['Senior Citizen'] : []), ...(age >= 18 && hash(n, 12) % 2 ? ['Registered Voter'] : []), ...(hash(n, 13) % 7 === 0 ? ['4Ps Beneficiary'] : [])],
      joined: s.joined ?? 'Oct 2026', requests: s.requests ?? 0, completeness: verified ? 90 + (hash(n, 14) % 11) : 35 + (hash(n, 14) % 45),
      status, queue, waiting: s.waiting ?? '', idShown: { type: patch.idType ?? s.idType ?? pick(['PhilSys', "Driver's License", 'UMID'], n, 15), uploaded: s.joined ?? 'Oct 2026' },
      checks: CHECKS[n] ?? [true, true, true], rejection: status === 'Verified' ? null : rejection,
      duplicateOf: s.dup ?? '', blocked: !!s.dup && queue === 'Rejected' && rejection?.reason === DUPLICATE_REASON.reason,
      household: {
        id: 'HH-2026-' + (100 + (hash(n, 16) % 900)), familyId: 'FAM-2026-' + (100 + (hash(n, 16) % 900)), familyName: last + ' Family', record: s.record ?? (verified ? 'Verified' : 'Unverified'),
        members: Array.from({ length: members - 1 }, (_, i) => {
          const relationship = i === 0 && age > 24 ? 'Spouse' : pick(OPTIONS.relationship.slice(1), n, 100 + i);
          const memberAge = relationship === 'Spouse' ? Math.max(18, age - 2) : /Son|Daughter|Grandchild/.test(relationship) ? Math.max(1, (hash(n, 120 + i) % Math.max(2, age - 18)) + 1) : /Father|Mother/.test(relationship) ? age + 24 : 12 + (hash(n, 120 + i) % 50);
          return { name: 'Sample member ' + (i + 1) + ' of ' + last, relationship, age: memberAge, sex: /Son|Father/.test(relationship) ? 'Male' : /Daughter|Mother/.test(relationship) ? 'Female' : pick(OPTIONS.sex, n, 140 + i), hasAccount: memberAge >= 18 && hash(n, 160 + i) % 3 === 0 };
        }),
        ownership: pick(OPTIONS.ownership, n, 17), type: pick(OPTIONS.housing, n, 18), rooms: 1 + (hash(n, 19) % 4), water: pick(OPTIONS.water, n, 30), toilet: pick(OPTIONS.toilet, n, 31),
        electricity: pick(OPTIONS.electricity, n, 32), internet: hash(n, 33) % 2 === 0, income: '₱' + (6 + (hash(n, 34) % 20)) + ',000',
      },
      emergency: { name: 'Sample contact of ' + last, relationship: pick(['Spouse', 'Brother', 'Sister', 'Parent'], n, 35), phone: '09XX XXX ' + String(1000 + (hash(n, 36) % 9000)) },
      card, wallet,
      history: [
        { what: 'Registered in the app and submitted for verification', by: 'Resident', at: s.joined ?? 'Oct 2026' },
        ...(baseQueue === 'Verified' ? [{ what: 'Verified. Resident ID issued', by: 'Sample officer', at: s.joined ?? 'Sample date' }] : []),
        ...(s.rejReason ? [{ what: 'Rejected: ' + s.rejReason, by: 'Sample officer', at: s.rejWhen ?? 'Sample date' }] : []),
        ...(s.rejStatus === 'Resubmitted' ? [{ what: 'Resubmitted for verification', by: 'Resident', at: 'Sample date' }] : []),
        ...(patch.history ?? []),
      ],
    };
  }

  private patch(name: string, change: (p: Patch) => Patch, happening: Happening) {
    this.patches.update((all) => {
      const next = change({ ...(all[name] ?? {}) });
      return { ...all, [name]: { ...next, history: [...(next.history ?? []), happening] } };
    });
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.patches()));
    } catch {
      // Without storage, changes last for this visit only.
    }
  }

  /** Approves, rejects, or takes back a resubmission. A rejection always carries a reason the resident reads. */
  decide(r: ResidentRecord, to: 'Verified' | 'Rejected' | 'Resubmitted', by: string, why?: { reason: string; fixes: string }) {
    const what = to === 'Verified' ? 'Verified. Resident ID ' + r.id + ' issued' : to === 'Rejected' ? 'Rejected: ' + why!.reason : 'Resubmitted for verification';
    this.patch(r.name, (p) => ({ ...p, rejection: to === 'Rejected' ? { ...why!, when: now() } : to === 'Verified' ? null : p.rejection, card: to === 'Verified' ? { status: 'Active', issued: now(), until: 'Oct 2029', reason: '' } : p.card }), { what, by, at: now() });
    this.flow.move(QUEUE_KEY + r.name, to, by, (to === 'Verified' ? 'verified ' : to === 'Rejected' ? 'rejected the verification of ' : 'took back the resubmission of ') + r.name + '.');
  }

  /** How a flagged pair was settled, or '' while it is still open. */
  outcomeOf(pair: DuplicatePair): '' | 'Same person: verified account kept' | 'Different people' {
    const second = this.byName(secondOf(pair));
    if (!second || second.queue === 'Under Review') return '';
    return second.blocked ? 'Same person: verified account kept' : 'Different people';
  }

  /**
   * Settles a flagged pair, as the app describes it. Same person: the second sign-up is kept but can never be
   * verified (one verified account per resident). Different people: it goes on to the verification queue.
   * Neither account is deleted or suspended.
   */
  settleDuplicate(pair: DuplicatePair, same: boolean, by: string) {
    const first = this.byName(pair.sides[0].name);
    const second = this.byName(secondOf(pair));
    if (!second || second.queue !== 'Under Review') return;
    if (same) {
      this.patch(second.name, (p) => ({ ...p, rejection: { ...DUPLICATE_REASON, when: now() } }), { what: 'Confirmed as a second account of a verified resident (' + pair.ref + '). It cannot be verified', by, at: now() });
      this.flow.move(QUEUE_KEY + second.name, 'Rejected', by, 'settled ' + pair.ref + ' as the same person; the second sign-up cannot be verified.');
    } else {
      this.patch(second.name, (p) => p, { what: 'Cleared as a different person (' + pair.ref + '). Sent on to the verification queue', by, at: now() });
      this.flow.move(QUEUE_KEY + second.name, 'Pending Review', by, 'settled ' + pair.ref + ' as different people; the second sign-up goes on to verification.');
    }
    if (first) this.patch(first.name, (p) => p, { what: pair.ref + ' settled: ' + (same ? 'the second sign-up is the same person and stays unverified' : 'the second sign-up is a different person'), by, at: now() });
  }

  /** Corrects details. The name is locked, as in the app. */
  edit(r: ResidentRecord, edits: Edits, by: string) {
    const changed = Object.keys(edits).filter((k) => String((edits as Record<string, unknown>)[k]) !== String((r as unknown as Record<string, unknown>)[k]));
    if (!changed.length) return;
    this.patch(r.name, (p) => ({ ...p, edits: { ...p.edits, ...edits } }), { what: 'Details corrected: ' + changed.join(', '), by, at: now() });
    this.flow.log.update((l) => [{ who: by, text: 'corrected the details of ' + r.name + '.' }, ...l].slice(0, 20));
  }

  /** Suspends, reinstates or reissues the Resident ID. */
  setCard(r: ResidentRecord, change: Partial<CardState>, what: string, by: string) {
    this.patch(r.name, (p) => ({ ...p, card: { ...p.card, ...change } }), { what, by, at: now() });
    this.flow.log.update((l) => [{ who: by, text: what.charAt(0).toLowerCase() + what.slice(1) + ' for ' + r.name + '.' }, ...l].slice(0, 20));
  }
}
