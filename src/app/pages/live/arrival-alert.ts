import type { CommandCase } from '../../core/command-api';
import { load, save } from '../../core/persist';

/**
 * FI-5 (24 Dec 2026): an officer working in another tab at night must notice a new report. The Command & response
 * queue and overview play a short sound when a new incident arrives (a switch beside the list turns it off, kept across
 * a reload), and the browser tab shows how many are new: "(2) Command queue". Both pages keep looking for new ones about
 * once a minute while that other tab is in front (`whileHidden`, live-refresh.ts).
 */
export const ARRIVAL_SOUND_KEY = 'command-arrival-sound';
export const arrivalSoundOn = (): boolean => load<boolean>(ARRIVAL_SOUND_KEY, true) !== false;
export const saveArrivalSound = (on: boolean) => save(ARRIVAL_SOUND_KEY, on);

type Ranked = Pick<CommandCase, 'phase' | 'triage' | 'assessment' | 'created_at'> &
  Partial<Pick<CommandCase, 'last_response' | 'public_updates'>>;

/**
 * Still waiting for validation or a team, and an SOS or critical: rated critical by staff, or, before anyone rated it,
 * reported as Critical by the caller. A staff rating overrides what the caller said.
 */
export function urgentCase(c: Ranked): boolean {
  if (c.phase !== 'received' && c.phase !== 'validated') return false;
  if (c.assessment.type === 'sos') return true;
  const rated = c.triage?.severity;
  // "Not sure" is not a rating: a report saved as needing more information keeps what the caller said.
  return rated && rated !== 'unknown' ? rated === 'critical' : c.assessment.reported_urgency === 'critical';
}

/**
 * CMD-4 (25 Dec 2026): what a team that asks for more help needs (its Escalate update), and since when. Nothing on the queue
 * showed it. It counts until the team posts its next update, or a closing was sent for approval after it: one that is sent
 * back puts the report on Responding again with the same last update.
 */
export function helpCall(c: Ranked): { at: string; note: string } | null {
  const r = c.last_response;
  if (c.phase !== 'responding' || r?.action !== 'escalation') return null;
  const lines = c.public_updates ?? [],
    asked = lines.map((u) => u.kind).lastIndexOf('escalation');
  if (lines.slice(asked + 1).some((u) => u.phase === 'closure_review')) return null;
  return { at: r.occurred_at, note: (r.notes ?? '').trim() };
}

const at = (s: string | undefined) => Date.parse(s ?? '') || 0;

/**
 * Test matrix S2.33 (25 Dec 2026): the queue put 8 closed reports above a validated High report waiting for a team,
 * because after the urgent ones everything went oldest first. The queue's groups, top to bottom: urgent and waiting, or a
 * team that asks for more help (0); waiting for validation or a team (1); with a team (2); waiting for closure approval
 * (3); closed (4).
 */
export function queueGroup(c: Ranked): number {
  if (urgentCase(c) || helpCall(c)) return 0;
  switch (c.phase) {
    case 'received':
    case 'validated':
      return 1;
    case 'dispatched':
    case 'responding':
      return 2;
    case 'closure_review':
      return 3;
    default:
      return 4;
  }
}
const URGENCY_RANK: Record<string, number> = { critical: 0, high: 1, moderate: 2, low: 3 };
/** How urgent it is: the staff rating once there is one, else what the caller said. */
function urgencyRank(c: Ranked): number {
  const rated = c.triage?.severity,
    word = rated && rated !== 'unknown' ? rated : c.assessment.reported_urgency;
  return URGENCY_RANK[word] ?? 4;
}

/** Since when it waits: a team's call for more help since the team asked, any other report since it came in. */
const since = (c: Ranked) => at(helpCall(c)?.at ?? c.created_at);

/**
 * Open work first, closed last (S2.33). Inside the waiting group the most urgent first; inside every open group the one
 * waiting longest first; closed reports newest first.
 */
export function queueOrder(a: Ranked, b: Ranked): number {
  const group = queueGroup(a);
  return (
    group - queueGroup(b) ||
    (group === 1 ? urgencyRank(a) - urgencyRank(b) : 0) ||
    (group === 4 ? at(b.created_at) - at(a.created_at) : since(a) - since(b))
  );
}

/** The tab title with the count of new incidents in front, or without it when there are none. */
export function countedTitle(title: string, n: number): string {
  const plain = title.replace(/^\(\d+\)\s*/, '');
  return n > 0 ? `(${n}) ${plain}` : plain;
}

let audio: AudioContext | null = null;

/** A short two-note chime. Does nothing where the browser has no sound or has not allowed it yet. */
export function playChime(): void {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext },
    Ctx = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctx) return;
  try {
    audio ??= new Ctx();
    const ctx = audio;
    if (ctx.state === 'suspended') void ctx.resume();
    const start = ctx.currentTime;
    [880, 1175].forEach((hz, i) => {
      const o = ctx.createOscillator(),
        g = ctx.createGain(),
        t = start + i * 0.18;
      o.type = 'sine';
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.4);
    });
  } catch {
    // No sound on this browser; the count in the tab title still shows.
  }
}
