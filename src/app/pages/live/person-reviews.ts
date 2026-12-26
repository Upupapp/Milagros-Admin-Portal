import { DestroyRef, inject, signal, untracked } from '@angular/core';
import { INTAKE_ASSIGNMENTS_CONTRACT, ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import type { AssignmentControl, AssignmentRecord, AssignmentScopeInput } from '../../core/relief-intake-assignment-types';
import type { SavePart } from './person-save';

/**
 * The relief reviews one person has, as far as their own page needs them (P12 and P25, 26 Dec 2026): whether there is one,
 * and taking them off together with the relief work. Giving one is done on Relief reviews. Use it in a field (it injects).
 */
export class PersonReviews {
  private readonly api = inject(ReliefIntakeAssignmentApi);
  readonly state = signal<'none' | 'reading' | 'ok' | 'failed'>('none');
  readonly active = signal<readonly AssignmentRecord[]>([]);
  /** The server lets the signed-in person take them off. */
  readonly mayTake = signal(false);
  /** They are on their way out with a save that has begun: once the ticks are saved, nothing else would say so. */
  readonly leaving = signal(false);
  private epoch = 0;
  private controller = new AbortController();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.start());
  }

  async read(person: string): Promise<void> {
    if (untracked(this.state) !== 'none') return;
    const epoch = this.epoch;
    this.state.set('reading');
    try {
      const c = await this.api.control(person, this.controller.signal);
      if (epoch === this.epoch) this.take(c);
    } catch {
      // Without an answer nothing is said about them, neither that one is missing nor that one stays.
      if (epoch === this.epoch) this.state.set('failed');
    }
  }
  private take(c: AssignmentControl) {
    this.active.set(c.assignments.filter((a) => a.active));
    this.mayTake.set(c.capabilities.revoke.allowed);
    this.state.set('ok');
  }
  start() {
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.state.set('none');
    this.active.set([]);
    this.mayTake.set(false);
    this.leaving.set(false);
  }

  /** Taking one off, to save with `savePart`. The same request sent again changes nothing twice (its own number). */
  part(person: string, a: AssignmentRecord): SavePart {
    const scope: AssignmentScopeInput =
        a.scope.kind === 'program' ? { kind: 'program', program_key: a.scope.program.key } : { kind: 'tulong_overall' },
      body = {
        contract: INTAKE_ASSIGNMENTS_CONTRACT,
        client_uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
        expected_version: a.version,
        scope,
        active: false,
      };
    return {
      send: async () => this.take((await this.api.update(person, body)).current),
      look: async () => {
        const c = await this.api.control(person, this.controller.signal);
        this.take(c);
        const now = c.assignments.find((x) => x.id === a.id);
        return !now?.active ? 'saved' : now.version === a.version ? 'same' : 'other';
      },
      others: () => 'Someone else changed their relief reviews meanwhile. Press Save again to take them off.',
    };
  }
}
