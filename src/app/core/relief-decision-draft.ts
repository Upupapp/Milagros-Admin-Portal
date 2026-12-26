/**
 * Matrix G N25 / N29 (24 Dec 2026): what a reviewer chose and typed in a relief decision, kept for this browser tab only
 * (sessionStorage), so a reload or signing in again after the session ended brings it back. One draft per person,
 * request and request version: a request that changed since does not get an old draft. Cleared once the decision saves.
 */
export interface DecisionDraft {
  decision: '' | 'approve' | 'decline' | 'make_up';
  citizenReason: string;
  note: string;
  reference: string;
  makeUpReason: string;
  makeUpNote: string;
}
const PREFIX = 'milagros-admin.relief-decision-draft.v1:';
const FIELDS: (keyof DecisionDraft)[] = ['decision', 'citizenReason', 'note', 'reference', 'makeUpReason', 'makeUpNote'];

export const decisionDraftKey = (personId: string, intakeId: string, version: number) =>
  PREFIX + encodeURIComponent(personId) + ':' + encodeURIComponent(intakeId) + ':' + version;

/** The kept draft, or null when there is none, it can't be read, or it holds nothing worth bringing back. */
export function readDecisionDraft(key: string): DecisionDraft | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const v = JSON.parse(raw) as Partial<DecisionDraft>;
    if (!v || typeof v !== 'object' || FIELDS.some((f) => typeof v[f] !== 'string')) return null;
    if (!['', 'approve', 'decline', 'make_up'].includes(v.decision!)) return null;
    const draft = v as DecisionDraft;
    return FIELDS.some((f) => draft[f].trim()) ? draft : null;
  } catch {
    return null;
  }
}

/** Keeps the draft; an empty one is removed instead. Without storage the entries last for this visit only. */
export function saveDecisionDraft(key: string, draft: DecisionDraft) {
  try {
    const kept = Object.fromEntries(FIELDS.map((f) => [f, draft[f] ?? ''])) as unknown as DecisionDraft;
    if (FIELDS.some((f) => kept[f].trim())) sessionStorage.setItem(key, JSON.stringify(kept));
    else sessionStorage.removeItem(key);
  } catch {
    // Nothing kept.
  }
}

export function dropDecisionDraft(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing to drop.
  }
}
