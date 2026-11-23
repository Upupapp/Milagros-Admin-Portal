import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { CentreReceipt } from './centre-profiles-api';
export type ImportDecision = 'Create' | 'Update' | 'Skip';
export interface ImportPreviewRow {
  key: string;
  line: number;
  errors: string[];
  row_token: string | null;
  suggested_decision: 'Create' | 'Update';
}
export interface ImportPreview {
  job_id: string;
  source_digest: string;
  expires_at: string;
  rows: ImportPreviewRow[];
  writes: 'none';
}
export interface ImportCommand {
  client_uuid: string;
  row_token: string;
  decision: ImportDecision;
  confirmed_update: boolean;
}
export interface ImportResult {
  job_id: string;
  row_key: string;
  line: number;
  client_uuid: string;
  decision: ImportDecision;
  status: 'Saved' | 'Failed' | 'Skipped';
  receipt: CentreReceipt | null;
  error_code: string | null;
  recorded_at: string;
}
export interface ImportResults {
  job_id: string;
  source_digest: string;
  result_expires_at: string;
  items: ImportResult[];
  next_cursor: string | null;
}
@Injectable({ providedIn: 'root' })
export class CentreImportsApi {
  private api = inject(ApiClient);
  preview(job_id: string, csv: string) {
    return this.api.post<ImportPreview>('/staff/centre-import-preview', { job_id, csv });
  }
  commit(job: string, key: string, body: ImportCommand) {
    return this.api.post<ImportResult>('/staff/centre-imports/' + encodeURIComponent(job) + '/rows/' + encodeURIComponent(key), body);
  }
  results(job: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<ImportResults>('/staff/centre-imports/' + encodeURIComponent(job), { query: { limit: 50, cursor }, signal });
  }
}
