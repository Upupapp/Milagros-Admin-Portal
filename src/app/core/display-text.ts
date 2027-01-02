/**
 * Standards batch 3 (owner, 6 Dec 2026): the words people read for a value the portal also stores, sends or grants on.
 * Access keys (tab, sub function, item and action names), option values and service items stay exactly as they are in
 * grants, on the server and in the backend's vendored copies; these helpers only change what is shown.
 */

/** Each Dokyu and Tulong item, named as the mobile app's catalogue names its service (`mock_catalog.dart`, by key). */
export const SERVICE_NAMES: Readonly<Record<string, string>> = {
  'Barangay Clearance': 'Barangay Clearance',
  Residency: 'Certificate of Residency',
  Indigency: 'Certificate of Indigency',
  'Brgy Business Clearance': 'Barangay Business Clearance',
  'Brgy Certification': 'Barangay Certification (General Purpose)',
  'First Time Job Seeker': 'First Time Job Seeker Certificate (RA 11261)',
  'Live Birth copy': 'Certificate of Live Birth (Certified Copy)',
  'Marriage License': 'Application for Marriage License',
  'Marriage Certificate copy': 'Certified Copy of Marriage Certificate',
  'Delayed Birth': 'Delayed Registration of Birth',
  'Delayed Death': 'Delayed Registration of Death',
  'Fetal Death': 'Certificate of Fetal Death',
  'Late Birth brgy cert': 'Barangay Certification for Late Registration of Birth',
  'Death registration brgy cert': 'Barangay Certification for Registration of Death',
  'Death Certificate copy': 'Death Certificate (Certified Copy)',
  Cedula: 'Cedula (Community Tax Certificate)',
  'Business Permit (New)': 'Business Permit (New Application)',
  'RPT Clearance': 'Real Property Tax Clearance',
  'Locational Clearance': 'Locational Clearance',
  'Senior Citizen ID': 'Senior Citizen ID Application (OSCA Membership)',
  'Pet Registration': 'Pet Registration',
  'Medical AICS': 'Medical Assistance (AICS)',
  'Burial AICS': 'Burial Assistance (AICS)',
  'Educational AICS': 'Educational Assistance',
  'Financial AICS': 'Financial Assistance (AICS)',
  'Food AICS': 'Food / Relief Assistance',
  'Social Pension': 'Social Pension (Indigent Senior Citizen)',
  'Solo Parent': 'Solo Parent Cash Assistance',
  'PWD Registration': 'PWD Registration (PRPWD)',
  ERPAT: "ERPAT Program Registration (Fathers' Empowerment)",
  TUPAD: 'TUPAD Emergency Employment',
  TESDA: 'TESDA Skills Training Registration',
};

/** Access keys whose shown name differs: American spelling, "Resident ID", "Services". */
const KEY_LABELS: Readonly<Record<string, string>> = {
  // Owner, 7 Dec 2026: Services catalogue and Requirements & forms are one page, shown as Services.
  'Services catalogue': 'Services',
  'Evacuation centres': 'Evacuation centers',
  'Centre profiles': 'Center profiles',
  'Centre readiness': 'Center readiness',
  'Centre configuration': 'Center configuration',
  'Centre administrative review': 'Center administrative review',
  'Edit centre profiles': 'Edit center profiles',
  'Share centre profiles': 'Share center profiles',
  'View centre private': 'View center private',
  'View centre history': 'View center history',
  'Import centre profiles': 'Import center profiles',
  'Prepare centre readiness': 'Prepare center readiness',
  'Submit centre readiness': 'Submit center readiness',
  'Approve centre readiness': 'Approve center readiness',
  'Manage relief catalogue': 'Manage relief catalog',
  'Milagros Resident ID': 'Resident ID',
  'Digital ID': 'Resident ID',
};

/** The shown name of a tab, sub function, item or action; the key itself stays the grant's. */
export const displayLabel = (key: string): string => KEY_LABELS[key] ?? SERVICE_NAMES[key] ?? key;

/** A list joined with ", " or " · " (a role summary): each part shown by {@link displayLabel}. */
export const displayList = (text: string): string =>
  text
    .split(' · ')
    .map((part) =>
      part
        .split(', ')
        .map((x) => displayLabel(x))
        .join(', '),
    )
    .join(' · ');

/** A Dokyu or Tulong item as the app names it; "Live Birth copy · DOK-2026-1171" keeps what follows the item. */
export function serviceName(text: string): string {
  const [head, ...rest] = String(text).split(' · ');
  const name = SERVICE_NAMES[head];
  return name ? [name, ...rest].join(' · ') : String(text);
}

/** Words kept as written in an option label: acronyms and proper nouns. */
const KEEP = new Set(['PWD', '4Ps', 'RSBSA', 'FishR', 'DA', 'BFAR', 'Masbate', 'Milagros', 'ID', 'OSCA']);

/**
 * Options the app shows in other words than the stored value (its `_shownAs`, `lib/utils/value_text.dart`). The server
 * keeps "Grid-Connected (Meralco/Coop)"; Meralco does not serve Masbate, so it reads in general words (E2E 10 Dec 2026).
 */
const SHOWN_AS: Readonly<Record<string, string>> = {
  'Grid-Connected (Meralco/Coop)': 'Grid-connected (electric cooperative)',
  // The third choice for Sex (2 Jan 2027): stored as the app sends it, always shown in full.
  'Prefer not': 'Prefer not to say',
};

/**
 * An option value in sentence case, as the app shows it ("Solo Parent" → "Solo parent", "Person with Disability (PWD)" →
 * "Person with disability (PWD)"). Display only: the value sent and stored stays as it is.
 */
export function optionLabel(value: string | null | undefined): string {
  if (!value) return value ?? '';
  if (SHOWN_AS[value]) return SHOWN_AS[value];
  let first = true;
  return value.replace(/[A-Za-z0-9]+/g, (w) => {
    const keep = first || KEEP.has(w) || /[0-9]/.test(w) || /[A-Z].*[A-Z]/.test(w);
    first = false;
    return keep ? w : w.toLowerCase();
  });
}

/** The column for everyone who is not counted as male or female (2 Jan 2027): nothing recorded yet, or they prefer not to say. */
export const NOT_STATED = 'Not stated';
/**
 * Who is behind a "sex not stated" figure: "Of the 3 whose sex is not stated: 2 not recorded yet, 1 prefers not to say.";
 * '' when there is nobody. It names its own figure: another one on the page can count more people (Missing details also
 * counts those without a date of birth).
 */
export function notStatedLine(notRecorded: number, preferNotToSay: number): string {
  const n = (x: number) => x.toLocaleString('en-PH'),
    prefer = preferNotToSay === 1 ? 'prefers not to say' : 'prefer not to say',
    all = n(notRecorded + preferNotToSay) + ' whose sex is not stated: ';
  if (notRecorded > 0 && preferNotToSay > 0) return `Of the ${all}${n(notRecorded)} not recorded yet, ${n(preferNotToSay)} ${prefer}.`;
  return notRecorded > 0 ? `The ${all}not recorded yet.` : preferNotToSay > 0 ? `The ${all}${prefer}.` : '';
}
