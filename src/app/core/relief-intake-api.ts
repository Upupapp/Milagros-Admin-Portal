import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { AssessmentOutcome, StaffContext, StaffDetail, StaffQueue, StaffQueueQuery, StartAssessment } from './relief-intake-types';
export const ASSESSMENT_CONTRACT = 'S07-ASSESSMENT-1' as const;
@Injectable({ providedIn: 'root' })
export class ReliefIntakeApi {
  private readonly client = inject(ApiClient);
  context(signal?: AbortSignal) {
    return this.client.get<StaffContext>('/staff/relief-intake-context', { query: { contract: ASSESSMENT_CONTRACT }, signal });
  }
  queue(query: StaffQueueQuery, signal?: AbortSignal) {
    return this.client.get<StaffQueue>('/staff/relief-intakes', { query: { ...query }, signal });
  }
  detail(id: string, signal?: AbortSignal) {
    return this.client.get<StaffDetail>('/staff/relief-intakes/' + encodeURIComponent(id), {
      query: { contract: ASSESSMENT_CONTRACT },
      signal,
    });
  }
  start(id: string, body: StartAssessment) {
    return this.client.post<AssessmentOutcome>('/staff/relief-intakes/' + encodeURIComponent(id) + '/start-assessment', body, {
      retryUnauthorized: false,
    });
  }
  recover(uuid: string, signal?: AbortSignal) {
    return this.client.get<AssessmentOutcome>('/staff/relief-assessment-commands/' + encodeURIComponent(uuid), {
      query: { contract: ASSESSMENT_CONTRACT },
      signal,
    });
  }
}
