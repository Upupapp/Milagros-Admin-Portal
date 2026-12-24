import type { StaffQueue } from './relief-intake-types';

/**
 * Matrix G G1.8 (24 Dec 2026): the requests list's Relief column read "Not chosen yet" after step 2 had saved what to
 * give, because the list names only the program or item the family's own request chose (an app request names neither).
 * What step 2 saved is read with each request opened here, so it is kept for this browser session and the list shows it.
 * A request matched in step 2 that was not opened here says it was chosen, never "Not chosen yet".
 */
const KEY = 'milagros-admin.relief-give';
/** The most recent requests kept; older ones fall back to "Chosen in step 2". */
const MAX = 300;

function all(): Record<string, string> {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Keeps what step 2 saved for a request ("Family food pack · 1 pack"). */
export function rememberGive(intakeId: string, label: string) {
  if (!intakeId || !label.trim()) return;
  const kept = all();
  if (kept[intakeId] === label) return;
  delete kept[intakeId];
  kept[intakeId] = label.slice(0, 300);
  const keys = Object.keys(kept);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX))) delete kept[old];
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Without storage the list says "Chosen in step 2" instead.
  }
}

/** What step 2 saved for a request, as kept in this session, or ''. */
export function rememberedGive(intakeId: string): string {
  const v = all()[intakeId];
  return typeof v === 'string' ? v : '';
}

export type ReliefCell = { text: string; unset: boolean };

/** A list row's Relief cell: the family's own choice, else what step 2 saved, else whether step 2 chose it yet. */
export function reliefCell(row: Pick<StaffQueue['items'][number], 'program' | 'intake' | 'operation'>): ReliefCell {
  const own = row.program?.label ?? row.intake.item?.label;
  if (own) return { text: own, unset: false };
  const kept = rememberedGive(row.intake.id);
  if (kept) return { text: kept, unset: false };
  return row.operation ? { text: 'Chosen in step 2', unset: false } : { text: 'Not chosen yet', unset: true };
}
