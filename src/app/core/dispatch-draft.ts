import { Injectable } from '@angular/core';

/** A team chosen for a dispatch. Its name and who said it is ready, so a team that still needs its check isn't lost without a word. */
export interface KeptTeam {
  resource_id: string;
  quantity: number;
  name?: string;
  source?: string;
}
/** What a person had entered on an incident's Dispatch screen. */
export interface DispatchDraft {
  /** The signed-in person it belongs to: another person never gets it back. */
  person: string;
  incident: string;
  /** The incident's reference, for "Back to dispatch IR-2026-0004". */
  ref: string;
  resources: KeptTeam[];
  lead: string;
  instructions: string;
  destination: string;
  /** Only what the page filled in from the report: nothing the person typed is in it, so leaving it asks nothing. */
  filled?: boolean;
}

/**
 * E2E (10 Dec 2026, flow 05): "Check readiness" on the Dispatch screen opens the team's own page, and the instructions
 * typed so far were lost on the way back. The draft is held here while the person checks the team, and handed back
 * once when Dispatch opens again for the same incident. It is held in memory only, never in browser storage: dispatch
 * instructions are private, and a reload or sign-out drops them.
 */
@Injectable({ providedIn: 'root' })
export class DispatchDrafts {
  private draft: DispatchDraft | null = null;

  keep(draft: DispatchDraft) {
    this.draft = structuredClone(draft);
  }

  /** The kept draft for this person and incident, without handing it back. */
  peek(person: string, incident: string): DispatchDraft | null {
    const d = this.draft;
    return d && d.person === person && d.incident === incident ? structuredClone(d) : null;
  }

  /** Hands the kept draft back once; a draft for another person or incident stays. */
  take(person: string, incident: string): DispatchDraft | null {
    const d = this.peek(person, incident);
    if (d) this.draft = null;
    return d;
  }

  clear() {
    this.draft = null;
  }
}
