import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { ReliefRequestRecord } from './relief-api';

/** Proposed S07-REVIEW-1; administrative review never transitions the draft. */
export type ReviewDisposition = 'needs_information' | 'recommendation';
export interface StaffReliefReview {
  id: string;
  request_id: string;
  reviewed_request_version: number;
  disposition: ReviewDisposition;
  reason: string;
  source: string;
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
  command_uuid: string;
  review_version: number;
}
export interface ReliefReviewSummary {
  id: string;
  version: number;
  family_label: string;
  item_label: string;
  cycle_label: string;
  warehouse_label: string;
  quantity: string;
  updated_at: string;
  latest_review: StaffReliefReview | null;
}
export interface ReliefReviewDetail {
  contract: 'S07-REVIEW-1';
  request: ReliefRequestRecord;
  family_label: string;
  item_label: string;
  cycle_label: string;
  warehouse_label: string;
  review_version: number;
  latest_review: StaffReliefReview | null;
  capabilities: { record_review: boolean };
  server_time: string;
}
export interface ReviewPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface RecordReliefReview {
  client_uuid: string;
  expected_request_version: number;
  expected_review_version: number;
  disposition: ReviewDisposition;
  reason: string;
  source: string;
}
export interface ReliefReviewOutcome {
  original: StaffReliefReview;
  current: ReliefReviewDetail;
}
@Injectable({ providedIn: 'root' })
export class ReliefReviewApi {
  private client = inject(ApiClient);
  queue(filter: string, query: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<ReviewPage<ReliefReviewSummary>>('/staff/relief-review-queue', {
      query: { review_status: filter, query: query || undefined, cursor, limit: 20 },
      signal,
    });
  }
  detail(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefReviewDetail>('/staff/relief-requests/' + encodeURIComponent(id) + '/review', { signal });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<ReviewPage<StaffReliefReview>>('/staff/relief-requests/' + encodeURIComponent(id) + '/reviews', {
      query: { cursor, limit: 20 },
      signal,
    });
  }
  record(id: string, body: RecordReliefReview) {
    return this.client.post<ReliefReviewOutcome>('/staff/relief-requests/' + encodeURIComponent(id) + '/reviews', body, {
      retryUnauthorized: false,
    });
  }
  recover(uuid: string, signal?: AbortSignal) {
    return this.client.get<ReliefReviewOutcome>('/staff/relief-review-commands/' + encodeURIComponent(uuid), { signal });
  }
}
