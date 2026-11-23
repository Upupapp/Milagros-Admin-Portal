import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { AssignmentBody, AssignmentControl, AssignmentOutcome } from './relief-intake-assignment-types';
export const INTAKE_ASSIGNMENTS_CONTRACT = 'S07-INTAKE-ASSIGNMENTS-1' as const;
@Injectable({ providedIn: 'root' })
export class ReliefIntakeAssignmentApi {
  private client = inject(ApiClient);
  control(person: string, signal?: AbortSignal) {
    return this.client.get<AssignmentControl>('/staff/relief-intake-assignments/' + encodeURIComponent(person), {
      query: { contract: INTAKE_ASSIGNMENTS_CONTRACT },
      signal,
    });
  }
  update(person: string, body: AssignmentBody) {
    return this.client.put<AssignmentOutcome>('/staff/relief-intake-assignments/' + encodeURIComponent(person), body, {
      retryUnauthorized: false,
    });
  }
  recover(uuid: string, signal?: AbortSignal) {
    return this.client.get<AssignmentOutcome>('/staff/relief-intake-assignment-commands/' + encodeURIComponent(uuid), {
      query: { contract: INTAKE_ASSIGNMENTS_CONTRACT },
      signal,
    });
  }
}
