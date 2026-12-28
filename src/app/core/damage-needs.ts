import { unitWord, type DamageNeed } from './damage-api';
import { num } from './money';
import { roleByKey } from './roles';

type Unit = DamageNeed['unit'];
interface NeedType {
  name: string;
  /** The one unit this need is counted in, so every barangay's figure adds up on the Summary. */
  unit: Unit;
  /** The office that hands it out (core/roles.ts key). */
  office: 'mswdo' | 'health';
}

/**
 * Matrix G G-DATA-3 (24 Dec 2026): each listed need has one unit, so "Food packs 6 families" and "Food packs 8 packs"
 * can't both be sent and the Summary can total them, and the office that hands it out: the MSWDO gives food and other
 * relief goods (DSWD's family food packs and non-food items), the Municipal Health Office medicines.
 */
export const NEED_TYPES: readonly NeedType[] = [
  { name: 'Food packs', unit: 'packs', office: 'mswdo' },
  { name: 'Drinking water', unit: 'litres', office: 'mswdo' },
  { name: 'Hygiene kits', unit: 'units', office: 'mswdo' },
  { name: 'Sleeping mats', unit: 'units', office: 'mswdo' },
  { name: 'Blankets', unit: 'units', office: 'mswdo' },
  { name: 'Clothing', unit: 'units', office: 'mswdo' },
  { name: 'Medicines', unit: 'units', office: 'health' },
  { name: 'Tarpaulins', unit: 'units', office: 'mswdo' },
  { name: 'House repair materials', unit: 'families', office: 'mswdo' },
  { name: 'Infant supplies', unit: 'units', office: 'mswdo' },
];
export const NEED_NAMES = NEED_TYPES.map((t) => t.name);
const typeOf = (description: string) => NEED_TYPES.find((t) => t.name === description.trim());

/** The unit a listed need is counted in; null for a typed need, whose unit the person picks. */
export const needUnit = (description: string): Unit | null => typeOf(description)?.unit ?? null;

/** The office that hands a listed need out: its full name and the short one for a tight row; null for a typed need. */
export function needOffice(description: string): { name: string; short: string } | null {
  const t = typeOf(description);
  if (!t) return null;
  const name = roleByKey(t.office)?.office ?? '';
  return name ? { name, short: t.office === 'mswdo' ? 'MSWDO' : 'Health Office' } : null;
}

export interface NeedPart {
  /** The report it came from. */
  id: string;
  barangay: string;
  quantity: string | null;
}
export interface NeedGroup {
  what: string;
  unit: string;
  /** The quantities added up; '–' when no barangay gave one. */
  total: string;
  office: string;
  parts: NeedPart[];
}

/** One line per need and unit, the barangays' quantities added up, largest first (the Summary's Needs card and its print). */
export function needGroups(
  needs: (Pick<DamageNeed, 'description' | 'quantity' | 'unit'> & { id: string; barangay: string })[],
): NeedGroup[] {
  const groups = new Map<string, { group: NeedGroup; counted: string; sum: number; known: number }>();
  for (const n of needs) {
    const what = n.description.trim() || 'Need not described',
      key = what.toLowerCase() + '|' + n.unit;
    let g = groups.get(key);
    if (!g) {
      g = {
        group: { what, unit: unitWord(n.unit), total: '–', office: needOffice(what)?.short ?? '', parts: [] },
        counted: n.unit,
        sum: 0,
        known: 0,
      };
      groups.set(key, g);
    }
    g.group.parts.push({ id: n.id, barangay: n.barangay, quantity: n.quantity });
    const q = Number(n.quantity);
    if (n.quantity !== null && n.quantity.trim() !== '' && Number.isFinite(q)) {
      g.sum += q;
      g.known++;
    }
  }
  const all = [...groups.values()];
  for (const g of all) {
    g.group.total = g.known ? num(g.sum, Number.isInteger(g.sum) ? 0 : 2) : '–';
    if (g.known) g.group.unit = unitWord(g.counted, g.sum);
  }
  return all.sort((a, b) => b.sum - a.sum || a.group.what.localeCompare(b.group.what)).map((g) => g.group);
}
