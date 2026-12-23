import type { CommandCase } from '../../core/command-api';
import { load, save } from '../../core/persist';

/**
 * FI-5 (24 Dec 2026): an officer working in another tab at night must notice a new report. The Command & response
 * queue and overview play a short sound when a new incident arrives (a switch beside the list turns it off, kept across
 * a reload), and the browser tab shows how many are new: "(2) Command queue".
 */
export const ARRIVAL_SOUND_KEY = 'command-arrival-sound';
export const arrivalSoundOn = (): boolean => load<boolean>(ARRIVAL_SOUND_KEY, true) !== false;
export const saveArrivalSound = (on: boolean) => save(ARRIVAL_SOUND_KEY, on);

type Ranked = Pick<CommandCase, 'phase' | 'triage' | 'assessment' | 'created_at'>;

/**
 * Still waiting for validation or a team, and an SOS or critical: rated critical by staff, or, before anyone rated it,
 * reported as Critical by the caller. A staff rating overrides what the caller said.
 */
export function urgentCase(c: Ranked): boolean {
  if (c.phase !== 'received' && c.phase !== 'validated') return false;
  if (c.assessment.type === 'sos') return true;
  const rated = c.triage?.severity;
  return rated ? rated === 'critical' : c.assessment.reported_urgency === 'critical';
}

const at = (s: string | undefined) => Date.parse(s ?? '') || 0;

/** Urgent first; inside each group, the one waiting longest first. */
export function queueOrder(a: Ranked, b: Ranked): number {
  return Number(urgentCase(b)) - Number(urgentCase(a)) || at(a.created_at) - at(b.created_at);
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
