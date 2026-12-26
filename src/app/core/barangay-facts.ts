import { callLink, localPhone } from './phone';

/** One barangay of `GET /staff/settings/barangays`. What an older server doesn't send stays undefined, never 0. */
export interface BarangayFacts {
  id: string;
  code: string;
  name: string;
  alt_name: string | null;
  population_2020: number | null;
  /** Every record of the registry, also people without the app. */
  residents?: number;
  /** Those of them who can sign in to the app. */
  residents_in_app?: number;
  /** Staff whose work is limited to barangays, this one among them. */
  scoped_staff?: number;
  evacuation_centers?: number;
}
export interface BarangayFactsList {
  items: BarangayFacts[];
  /** Staff who aren't limited to barangays: they serve every one. */
  whole_lgu_staff?: number;
}

/** A barangay hall as the app shows it to residents (`GET /directory`, `barangay_halls`); one that is hidden there is left out. */
export interface HallFacts {
  barangay: string;
  name?: string | null;
  address?: string | null;
  captain?: string | null;
  contact?: string | null;
  hours?: string | null;
}

/** What is on record about a hall, and what nobody has added yet. */
export interface HallCard {
  captain: string;
  contact: string;
  /** The link that calls the contact, when it is one number. */
  call: string | null;
  address: string;
  known: { label: string; value: string; call: string | null }[];
  /** "punong barangay, number and hours"; empty when all of it is there. */
  missing: string;
}

const text = (v: string | null | undefined) => (v ?? '').trim();
/** "punong barangay, number and hours". */
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

export function hallCard(h: HallFacts): HallCard {
  const captain = text(h.captain),
    contact = localPhone(text(h.contact)),
    address = text(h.address);
  const all = [
    // The app's word for it on the hall's own page (barangay_hall_detail_screen.dart).
    { label: 'Punong barangay', value: captain, call: null },
    { label: 'Number', value: contact, call: callLink(text(h.contact)) },
    { label: 'Address', value: address, call: null },
    { label: 'Hours', value: text(h.hours), call: null },
  ];
  return {
    captain,
    contact,
    call: callLink(text(h.contact)),
    address,
    known: all.filter((f) => f.value),
    missing: listed(all.filter((f) => !f.value).map((f) => f.label.toLowerCase())),
  };
}

/** Every row of a list the server sends in pages. */
export async function allPages<T>(read: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 40; page++) {
    const r = await read(cursor);
    rows.push(...r.items);
    if (!r.next_cursor || r.next_cursor === cursor) break;
    cursor = r.next_cursor;
  }
  return rows;
}
