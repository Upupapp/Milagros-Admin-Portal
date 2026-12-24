import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type * as T from './relief-coverage-types';
import type { AddCoverageEntryR2, CorrectCoverageEntryR2, DecisionDetailR2, DecisionOutcomeR2 } from './relief-coverage-extension';
import type { CoverageContextR3, CoverageOutcomeR3 } from './relief-coverage-read-types';
export const COVERAGE_CONTRACT = 'S07-RELIEF-COVERAGE-1' as const;
export const DECISION_CONTRACT = 'S07-RELIEF-DECISION-1' as const;
/** Candidate B1 normal transport. Pages continue only from the returned scope-bound cursor. */
@Injectable({ providedIn: 'root' })
export class ReliefCoverageApi {
  private readonly client = inject(ApiClient);
  private root(id: string) {
    return '/staff/relief-operations/' + encodeURIComponent(id);
  }
  context(id: string, signal?: AbortSignal) {
    return this.client.get<CoverageContextR3>(this.root(id) + '/coverage-context', { query: { contract: COVERAGE_CONTRACT }, signal });
  }
  sources(id: string, cursor: string, signal?: AbortSignal) {
    return this.client.get<CoverageContextR3['sources']>(this.root(id) + '/coverage-sources', {
      query: { contract: COVERAGE_CONTRACT, limit: 20, cursor },
      signal,
    });
  }
  entries(id: string, cursor: string, signal?: AbortSignal) {
    return this.client.get<CoverageContextR3['entries']>(this.root(id) + '/coverage-entries', {
      query: { contract: COVERAGE_CONTRACT, limit: 20, cursor },
      signal,
    });
  }
  add(id: string, body: AddCoverageEntryR2) {
    return this.client.post<CoverageOutcomeR3>(this.root(id) + '/coverage-entries', body, { retryUnauthorized: false });
  }
  correct(id: string, entryId: string, body: CorrectCoverageEntryR2) {
    return this.client.post<CoverageOutcomeR3>(this.root(id) + '/coverage-entries/' + encodeURIComponent(entryId) + '/corrections', body, {
      retryUnauthorized: false,
    });
  }
  review(id: string, body: T.ReviewCoverage) {
    return this.client.post<CoverageOutcomeR3>(this.root(id) + '/coverage-reviews', body, { retryUnauthorized: false });
  }
  original(uuid: string, signal?: AbortSignal) {
    return this.client.get<CoverageOutcomeR3>('/staff/relief-coverage-commands/' + encodeURIComponent(uuid), {
      query: { contract: COVERAGE_CONTRACT },
      signal,
    });
  }
  decision(id: string, signal?: AbortSignal) {
    return this.client.get<DecisionDetailR2>(this.root(id) + '/decision', { query: { contract: DECISION_CONTRACT }, signal });
  }
  /** Relief plan 4.5: put a request on the waiting list until the family's next pack date. */
  waitingList(id: string, body: T.WaitingList) {
    return this.client.post<T.WaitingListOutcome>(this.root(id) + '/waiting-list', body, { retryUnauthorized: false });
  }
  /**
   * Live test 24 Dec 2026 (G1.7): take a waiting request off the list before its date; it is Under review again now
   * (Approve relief). A server without the route answers 404.
   */
  backToReview(id: string, body: T.WaitingList) {
    return this.client.post<T.BackToReviewOutcome>(this.root(id) + '/waiting-list/back-to-review', body, { retryUnauthorized: false });
  }
  /** Relief plan 4.6: a second person approves or refuses a make-up pack (Approve make-up packs). */
  makeUpApproval(
    id: string,
    body: {
      contract: 'S07-RELIEF-DECISION-1';
      client_uuid: string;
      attempt_id: string;
      expected_intake_version: number;
      approve: boolean;
      reason: string | null;
    },
  ) {
    return this.client.post<DecisionDetailR2>('/staff/relief-operations/' + encodeURIComponent(id) + '/make-up-approval', body, {
      retryUnauthorized: false,
    });
  }
  decide(id: string, body: T.Decide) {
    return this.client.post<DecisionOutcomeR2>(this.root(id) + '/decision', body, { retryUnauthorized: false });
  }
  decisionOriginal(uuid: string, signal?: AbortSignal) {
    return this.client.get<DecisionOutcomeR2>('/staff/relief-decision-commands/' + encodeURIComponent(uuid), {
      query: { contract: DECISION_CONTRACT },
      signal,
    });
  }
}
