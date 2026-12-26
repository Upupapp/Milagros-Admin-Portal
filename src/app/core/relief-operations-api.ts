import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type * as T from './relief-operations-types';
export const RULE_CONTRACT = 'S07-PROGRAM-RULES-2' as const;
export const OPERATION_CONTRACT = 'S07-RELIEF-ASSESSMENT-2' as const;
/** V7 aligned proposed transport. No substitute success or automatic write replay. */
@Injectable({ providedIn: 'root' })
export class ReliefOperationsApi {
  private readonly client = inject(ApiClient);
  programs(cursor?: string, signal?: AbortSignal) {
    return this.client.get<T.RulePrograms>('/staff/relief-program-rule-context', {
      query: { contract: RULE_CONTRACT, limit: 20, ...(cursor ? { cursor } : {}) },
      signal,
    });
  }
  rules(key: string, signal?: AbortSignal) {
    return this.client.get<T.RuleContext>('/staff/relief-programs/' + encodeURIComponent(key) + '/rules', {
      query: { contract: RULE_CONTRACT },
      signal,
    });
  }
  /** Relief plan 4.2: who "Stop giving relief now" would affect, before it is saved. */
  revokeImpact(key: string, signal?: AbortSignal) {
    return this.client.get<{ approved: number; released: number; under_review: number; waiting: number }>(
      '/staff/relief-programs/' + encodeURIComponent(key) + '/rules/revoke-impact',
      { query: { contract: RULE_CONTRACT }, signal },
    );
  }
  saveRule(key: string, body: T.SaveRuleDraft) {
    return this.client.put<T.RuleOutcome>('/staff/relief-programs/' + encodeURIComponent(key) + '/rules/draft', body, {
      retryUnauthorized: false,
    });
  }
  publishRule(key: string, body: T.PublishRule) {
    return this.client.post<T.RuleOutcome>('/staff/relief-programs/' + encodeURIComponent(key) + '/rules/publish', body, {
      retryUnauthorized: false,
    });
  }
  /** Matrix S S7.11 (25 Dec 2026): a newer server only; the rule context's `draft_pending` says it is there. */
  moveRule(key: string, body: T.MoveRule) {
    return this.client.post<T.RuleOutcome>('/staff/relief-programs/' + encodeURIComponent(key) + '/rules/move', body, {
      retryUnauthorized: false,
    });
  }
  revokeRule(key: string, body: T.RevokeRule) {
    return this.client.post<T.RuleOutcome>('/staff/relief-programs/' + encodeURIComponent(key) + '/rules/revoke', body, {
      retryUnauthorized: false,
    });
  }
  ruleOriginal(uuid: string, signal?: AbortSignal) {
    return this.client.get<T.RuleOutcome>('/staff/relief-rule-commands/' + encodeURIComponent(uuid), {
      query: { contract: RULE_CONTRACT },
      signal,
    });
  }
  operation(id: string, signal?: AbortSignal) {
    return this.client.get<T.OperationContext>('/staff/relief-operations/' + encodeURIComponent(id), {
      query: { contract: OPERATION_CONTRACT },
      signal,
    });
  }
  map(id: string, body: T.MapAssessment) {
    return this.client.post<T.MappingOutcome>('/staff/relief-operations/' + encodeURIComponent(id) + '/mapping', body, {
      retryUnauthorized: false,
    });
  }
  evaluate(id: string, signal?: AbortSignal) {
    return this.client.get<T.Evaluation>('/staff/relief-operations/' + encodeURIComponent(id) + '/evaluation', {
      query: { contract: OPERATION_CONTRACT },
      signal,
    });
  }
  mappingOriginal(uuid: string, signal?: AbortSignal) {
    return this.client.get<T.MappingOutcome>('/staff/relief-mapping-commands/' + encodeURIComponent(uuid), {
      query: { contract: OPERATION_CONTRACT },
      signal,
    });
  }
}
