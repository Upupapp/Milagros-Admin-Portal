import { plainKey } from './plain-words';

/**
 * Names of saved fields, as the portal's own pages say them, for the audit log's sentences and a record's history. A
 * name that isn't here reads as its words ("number_of_rooms" → "Number of rooms").
 */
const FIELDS: Readonly<Record<string, string>> = {
  // Staff accounts and roles
  tabs: 'What they can do',
  grant: 'What this role can do',
  scope: 'Barangays',
  role_title: 'Role',
  office_access: 'Offices',
  office_ids: 'Offices',
  warehouse_ids: 'Warehouses',
  event_ids: 'Disasters',
  disabled_at: 'Turned off',
  access_given: 'Can now open and approve it',
  // People and households
  complete_address: 'Address',
  sitio_purok: 'Purok',
  mobile: 'Mobile number',
  birthdate: 'Date of birth',
  birth_date: 'Date of birth',
  educational_attainment: 'Education',
  is_pwd: 'PWD',
  is_senior_citizen: 'Senior citizen',
  is_solo_parent: 'Solo parent',
  is_voter: 'Voter',
  is_four_ps_beneficiary: '4Ps',
  is_farmer: 'Farmer',
  is_fisherfolk: 'Fisherfolk',
  rsbsa_no: 'RSBSA no.',
  fishr_no: 'FishR no.',
  four_ps_since: '4Ps member since',
  // Two households combined into one (2 Jan 2027).
  closed_household_id: 'Household that left the list',
  head_account_id: 'Head of household',
  moved_member_ids: 'People who moved over',
  removed_member_ids: 'People who were listed twice',
  removed_family_ids: 'Families listed by name only',
  classes: 'Sectors',
  has_internet_access: 'Internet at home',
  electricity_source: 'Electricity',
  housing_ownership: 'House ownership',
  other_families: 'Other families in the house',
  relationship_to_head: 'Relationship to the head',
  deceased_on: 'Date of death',
  photo_file_id: 'Photo',
  medical: 'Medical needs',
  mobility: 'Mobility',
  assisted: 'Needs help from another person',
  // Requests, services, payments
  received: 'Documents received',
  claimed_by: 'Worked on by',
  service_key: 'Service',
  expected_days: 'Days it should take',
  refunded_centavos: 'Refunded',
  refund_ref: 'Refund no.',
  or_number: 'Official Receipt no.',
  admin_remarks: 'Remarks',
  // Balita, app content, city pages
  alt: 'Description',
  line_a: 'First line',
  line_b: 'Second line',
  link: 'When tapped',
  tab: 'App tab',
  audience: 'Shown to',
  sort: 'Order',
  shown: 'Shown in the app',
  hours_note: 'Hours note',
  post_title: 'Post',
  body: 'Text',
  // Sakuna
  phase: 'Status',
  stage: 'Status',
  state: 'Status',
  centre_id: 'Center',
  centre: 'Center',
  centre_name: 'Center',
  cap: 'Capacity',
  lat: 'Place on the map',
  lng: 'Place on the map',
  lot_code: 'Batch',
  unit_code: 'Unit',
  program_key: 'Program',
  program_label: 'Program',
  pickup: 'Pickup point',
  // Dates and settings
  starts_at: 'Starts',
  starts_on: 'Starts',
  ends_at: 'Ends',
  ends_on: 'Ends',
  opens_at: 'Opens',
  closes_at: 'Closes',
  expires_at: 'Ends',
  expires_on: 'Expiry date',
  due_at: 'Due',
  scheduled_at: 'Goes out',
  published_at: 'Published',
  archived_at: 'Archived',
  closed_at: 'Closed',
  keep_days: 'Days kept',
};
/** Names that stay as they are inside a sentence. */
const KEPT = /^(?:PWD|4Ps|RSBSA|FishR|Official|SitRep|Resident ID)/;

/** "completeAddress" and "complete_address" are one field. */
const plain = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();

/** The name of a saved field: "Address", "Date of birth". A payment's own number is its payment number, a role's mode its offices. */
export function fieldLabel(key: string, record = ''): string {
  const k = plain(key);
  if (k === 'ref') return record === 'payment' ? 'Payment no.' : 'Number';
  if (k === 'mode' && record === 'role') return 'Offices';
  const own = Object.hasOwn(FIELDS, k) ? FIELDS[k] : plainKey(k.replace(/^is_|_(?:ids?|at|centavos)$/g, ''));
  // The portal writes "center"; the server's own names say "centre".
  return (own.charAt(0).toUpperCase() + own.slice(1)).replace(/([Cc])entre/g, '$1enter');
}

/** The names of these fields once each: "personal.civil_status" counts by its last part. */
export function fieldNames(keys: readonly unknown[]): string[] {
  const names = keys.flatMap((k) => (typeof k === 'string' && k ? [fieldLabel(k.split('.').at(-1) ?? k)] : []));
  return [...new Set(names)];
}

/** Names in a row: "A", "A and B", "A, B and C", and past `most` "A, B, C and 4 more". */
export function listed(names: readonly string[], most = 3): string {
  const over = names.length - most;
  if (over > 0) return `${names.slice(0, most).join(', ')} and ${over} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}

/** The same names inside a sentence: "address and occupation". '' when there are none. */
export function fieldsSaid(keys: readonly unknown[], most = 3): string {
  return listed(
    fieldNames(keys).map((n) => (KEPT.test(n) ? n : n.charAt(0).toLowerCase() + n.slice(1))),
    most,
  );
}
