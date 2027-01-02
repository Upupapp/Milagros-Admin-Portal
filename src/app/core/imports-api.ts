import { Injectable, inject } from '@angular/core';
import { Person, can, canOpenSub, visibleBarangays } from './access';
import { ApiClient } from './api-client';
import { tabByKey } from './nav';
import type { RequestDetail } from './services-api';

/**
 * Historical imports (Kim, 20 Nov 2026): bring existing records in from an Excel or CSV file. One server engine for every
 * kind (Milagros-Backend `src/modules/imports/`): template → parse → check (dry run) → start → rows in batches → finish,
 * with the failed rows to download and fix, and undo. Re-importing is safe: rows already in the system are skipped.
 */
export type ImportKind = 'residents' | 'tulong_history' | 'disasters' | 'incidents' | 'evacuees';
export interface ImportField {
  key: string;
  label: string;
  required: boolean;
  /** `month`: a year, or a month and a year ("2019", "Mar 2019"), as "4Ps member since" takes it. */
  kind: 'text' | 'date' | 'month' | 'number' | 'enum';
  options?: string[];
  /** How to show an option that is a stored key (storm_surge → Storm surge). */ option_labels?: Record<string, string>;
  hint: string;
}
/** Field key → the file's column (0-based) or null; per enum field, a value in the file → the option it means. */
export interface ImportMapping {
  fields: Record<string, number | null>;
  values?: Record<string, Record<string, string>>;
}
export interface ParsedFile {
  columns: string[];
  rows: string[][];
  row_numbers: number[];
  header_row: number;
  /** Blank lines the server left out (fillers, or the evacuee form's numbered empty lines): "N blank lines skipped". */
  blank_lines?: number;
  suggested_mapping: ImportMapping;
  fields: ImportField[];
}
export interface RowChoice {
  link_to?: string;
  skip?: boolean;
}
export interface RowIn {
  row_no: number;
  values: string[];
  choice?: RowChoice;
}
export type CheckOutcome = 'ok' | 'error' | 'duplicate' | 'linked' | 'possible';
export interface Candidate {
  id: string;
  name: string;
  detail: string;
}
export interface CheckItem {
  row_no: number;
  outcome: CheckOutcome;
  messages: string[];
  candidates?: Candidate[];
  normalized: Record<string, string | number | null>;
}
export interface CheckReply {
  items: CheckItem[];
  summary: Record<CheckOutcome, number> & { blank?: number };
}
/** What some kinds need besides the file: the disaster an evacuee list belongs to. */
export interface ImportContext {
  event_id?: string;
  /** residents: fill in only what an existing record is missing (Esperanza's option); skip is the default. */
  on_match?: 'skip' | 'fill';
}
export type RowOutcome = 'created' | 'linked' | 'duplicate' | 'failed' | 'skipped';
export type ImportCounts = Record<RowOutcome, number>;
export interface Import {
  id: string;
  ref: string;
  kind: string;
  kind_label: string;
  filename: string;
  columns: string[];
  status: 'open' | 'finished' | 'undone';
  mapping: ImportMapping;
  counts: ImportCounts;
  created_by: string;
  created_at: string;
  finished_at: string | null;
  finished_by: string | null;
  finish_note: string | null;
  undone_at: string | null;
  undone_by: string | null;
  undone_reason: string | null;
  undo_kept: { row_no: number; reason: string }[];
  version: number;
  /** What the import was for besides the file: the disaster of an evacuee list. */
  context?: ImportContext | null;
  /** The file's rows, sent at start (null on older imports): an open import with fewer saved rows stopped partway. */
  total_rows?: number | null;
  /** After undo: the records it removed, by their rows' outcome (`counts` keep what the import did). */
  undo_removed?: { created: number; linked: number } | null;
}
export interface RowResult {
  row_no: number;
  outcome: RowOutcome;
  record_id: string | null;
  record_ref: string | null;
  message: string;
  replayed: boolean;
}
export interface StoredRow {
  row_no: number;
  outcome: RowOutcome;
  record_id: string | null;
  record_ref: string | null;
  message: string;
  values: string[];
  undone: boolean;
}
/** Historical imports: what the file said about an imported past Tulong record (`imported` on a request). */
export interface ImportedInfo {
  import_id: string;
  import_ref: string;
  filename: string;
  file_row: number;
  name_in_file: string;
  birthdate: string | null;
  barangay: string;
  reference: string | null;
  remarks: string | null;
  amount_centavos: number | null;
  linked: boolean;
}

/** The server's limits (it refuses more): 5 MB a file, 5,000 rows, 500 rows a call. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const BATCH = 500;

/** A file's bytes as base64, read in the browser. */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}

@Injectable({ providedIn: 'root' })
export class ImportsApi {
  private readonly api = inject(ApiClient);
  private readonly id = (x: string) => encodeURIComponent(x);

  /** The standard .xlsx template (columns, two example rows, Instructions). */
  template(kind: ImportKind) {
    return this.api.download('/staff/imports/' + this.id(kind) + '/template');
  }
  /** Reads the file on the server: its header row, rows and a suggested column matching. Writes nothing. */
  async parse(kind: ImportKind, file: File, sheet?: string) {
    const content_base64 = await fileToBase64(file);
    return this.api.post<ParsedFile>('/staff/imports/' + this.id(kind) + '/parse', {
      filename: file.name,
      content_base64,
      ...(sheet ? { sheet } : {}),
    });
  }
  /** The dry run: what each row would do. Writes nothing. */
  check(kind: ImportKind, mapping: ImportMapping, rows: RowIn[], context?: ImportContext) {
    return this.api.post<CheckReply>('/staff/imports/' + this.id(kind) + '/check', { mapping, rows, ...(context ? { context } : {}) });
  }
  /** Starts an import; the same `client_uuid` again answers with the same import. */
  start(body: {
    client_uuid: string;
    kind: ImportKind;
    filename: string;
    columns: string[];
    mapping: ImportMapping;
    context?: ImportContext;
    total_rows?: number;
  }) {
    return this.api.post<Import>('/staff/imports', body);
  }
  /** Saves up to 500 rows. A row already saved answers with what it got then; a failed row is tried again. */
  saveRows(id: string, rows: RowIn[]) {
    return this.api.post<{ import: Import; items: RowResult[] }>('/staff/imports/' + this.id(id) + '/rows', { rows });
  }
  finish(id: string) {
    return this.api.post<Import>('/staff/imports/' + this.id(id) + '/finish', {});
  }
  undo(id: string, reason: string, expected_version?: number) {
    return this.api.post<Import>('/staff/imports/' + this.id(id) + '/undo', { reason, ...(expected_version ? { expected_version } : {}) });
  }
  list(q: { kind?: ImportKind; cursor?: string | null; limit?: number } = {}) {
    return this.api.get<{ items: Import[]; next_cursor: string | null }>('/staff/imports', {
      query: { kind: q.kind, cursor: q.cursor ?? undefined, limit: q.limit },
    });
  }
  get(id: string) {
    return this.api.get<Import>('/staff/imports/' + this.id(id));
  }
  rows(id: string, q: { outcome?: RowOutcome; cursor?: string | null; limit?: number } = {}) {
    return this.api.get<{ items: StoredRow[]; total: number; next_cursor: string | null }>('/staff/imports/' + this.id(id) + '/rows', {
      query: { outcome: q.outcome, cursor: q.cursor ?? undefined, limit: q.limit },
    });
  }
  /** The rows with this outcome (failed by default) as CSV: the file's columns, then "Row in file" and "Problem". */
  rowsCsv(id: string, outcome: RowOutcome = 'failed') {
    return this.api.download('/staff/imports/' + this.id(id) + '/rows.csv', { query: { outcome } });
  }
  /** Links an imported past Tulong record to a resident (409 NOT_IMPORTED for any other request). */
  linkResident(requestId: string, expected_version: number, account_id: string) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(requestId) + '/link-resident', { expected_version, account_id });
  }
}

/**
 * D4 (25 Dec 2026): a past upload covers every barangay, so an import is only for someone who covers the whole municipality:
 * the newer server's own rule (its imports `assertWholeTown`), reading a past upload included. The buttons and the pages use
 * the same three checks below.
 */
const coversWholeTown = (p: Person, tab: string) => visibleBarangays(p, tabByKey(tab)) === null;
/** Residents › Resident registry: Import residents. */
export const canImportResidents = (p: Person) =>
  p.superAdmin ||
  (coversWholeTown(p, 'residents') &&
    canOpenSub(p, 'residents', 'resident-registry') &&
    can(p, 'residents', 'Resident registry', 'Import residents'));
/** Tulong › Applications: Import past records on any programme (the server checks each row's programme). */
export const canImportTulong = (p: Person) =>
  p.superAdmin ||
  (coversWholeTown(p, 'tulong') &&
    canOpenSub(p, 'tulong', 'applications') &&
    Object.values(p.tabs['tulong']?.items ?? {}).some((a) => a.includes('Import past records')));
/**
 * Sakuna: Import records on Reports & executive, with View there and the sub function open: the server's rule
 * (Milagros-Backend `src/modules/imports/sakuna-access.ts`), so the button never shows to someone it would refuse.
 */
export const canImportSakuna = (p: Person) =>
  p.superAdmin ||
  (coversWholeTown(p, 'sakuna') &&
    canOpenSub(p, 'sakuna', 'reports-and-executive') &&
    can(p, 'sakuna', 'Reports & executive', 'View') &&
    can(p, 'sakuna', 'Reports & executive', 'Import records'));
/** Link an imported past Tulong record to a resident: Import past records on its programme. */
export const canLinkImported = (p: Person, item: string) => p.superAdmin || can(p, 'tulong', item, 'Import past records');
