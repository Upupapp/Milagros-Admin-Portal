import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FILE_COPY, FileMeta, FilesApi, fileKind, fileName, fileProblem, fileSize, fileType, sampleFiles } from '../core/files-api';
import { Icon } from '../core/ui';
import { FilePreview, PreviewItem, passing } from './file-preview';
import { CHECK_CHIP, REQUIREMENT_CHIP } from '../core/status';

/** Where a requirement stands: ticked as received, not yet, flagged back to the resident, or replaced after a flag. */
export type ReqState = 'received' | 'missing' | 'flagged' | 'replaced';

export interface ReqRow {
  label: string;
  optional: boolean;
  received: boolean;
  state: ReqState;
  /** The staff reason, for a flagged requirement. */
  reason: string;
  /** The resident's files for it (API builds); ignored in the sample-data build, which has placeholders. */
  fileIds: string[];
  /** How the server says it is met (`Requirement.answer`); left out on older servers. */
  answer?: 'file' | 'text' | 'office';
}

/** An open flag wins; a requirement the resident replaced after a flag says so; otherwise whether it was ticked. */
export function reqState(received: boolean, flagged: boolean, replaced: boolean): ReqState {
  return flagged ? 'flagged' : replaced ? 'replaced' : received ? 'received' : 'missing';
}

/** "3/4" for the Requirements tab. */
export const receivedCount = (rows: { received: boolean }[]) => rows.filter((q) => q.received).length + '/' + rows.length;

/** Under the list while requirements can be ticked. */
export const TICK_NOTE = 'Open each file before you tick it. They can be ticked until the request is approved.';
/** The same, when some requirement is details written in Purpose rather than a file. */
const TICK_NOTE_DETAILS =
  'Open each file, or read the details in Purpose, before you tick it. They can be ticked until the request is approved.';

/**
 * What a requirement asks of the resident, by its wording (the app's rule, `requirement_document_type.dart`,
 * `_notResidentUploadedPhrasing`): `details` is information about the record being requested, which the resident writes
 * in Purpose; `office` is work the office does itself (an interview, a case study); anything else is a file they attach.
 */
export type ReqKind = 'file' | 'details' | 'office';
export function requirementKind(label: string, answer?: 'file' | 'text' | 'office'): ReqKind {
  if (answer === 'text' || /details of the record being requested/i.test(label)) return 'details';
  if (answer === 'office' || /brief interview|case study|case assessment/i.test(label)) return 'office';
  return 'file';
}

/** The office's own work, by the server's mark or with nothing attached: the resident has nothing to send again, so it is never flagged. */
export const doneByOffice = (label: string, fileIds: string[], answer?: 'file' | 'text' | 'office') =>
  answer === 'office' || (!fileIds.length && requirementKind(label, answer) === 'office');

/** Images up to this size get a real thumbnail; bigger ones (and anything else) show a type icon. */
const THUMB_MAX_BYTES = 1024 * 1024;

interface FileState {
  meta: FileMeta | null;
  loading: boolean;
  problem: string;
  retry: boolean;
  /** An object URL of the image's bytes, for its thumbnail (never the signed link). */
  thumb: string | null;
}

/**
 * FE-15: a request's requirements as one compact list (the Requirements tab, both builds). Each row: whether it was
 * received (a checkbox only while this person can tick it now), a thumbnail or type icon, the requirement with its file's
 * name, type and size, its state, and Preview and Flag. Preview opens {@link FilePreview}.
 *
 * In API builds the file details are read when the tab shows the list (`GET /files/:id`), and small images are read
 * once for their thumbnail, each through a new signed link (see {@link FilesApi}). Nothing else is fetched until Preview
 * is pressed. In the sample-data build the files are synthetic placeholders and nothing is fetched.
 */
@Component({
  selector: 'app-request-requirements',
  imports: [Icon, FilePreview],
  template: `
    @if (!rows().length) {
      <p class="muted">This service asks for no attachments.</p>
    } @else {
      <div class="sum">
        <span class="got"><span class="bar" aria-hidden="true"><span [style.width.%]="share()"></span></span>{{ summary() }}</span>
        @if (sample) { <span class="muted how">{{ copy.sample }}</span> }
      </div>
      <ul class="list" aria-label="Requirements">
        @for (q of rows(); track q.label; let i = $index) {
          @let ids = idsOf(q);
          @let first = state(ids[0]);
          <li class="req">
            <span class="box">
              @if (canTick() && q.state !== 'flagged') {
                <input type="checkbox" [checked]="q.received" [disabled]="busy() || !opened(q, ids)" [attr.title]="opened(q, ids) ? null : 'Open the file in Preview first'" [attr.aria-label]="'Received: ' + q.label" (change)="tick.emit({ label: q.label, received: $any($event.target).checked })" />
              } @else {
                <span class="mark" [class.on]="q.received" role="img" [attr.aria-label]="q.received ? 'Received' : 'Not received'">@if (q.received) { <app-icon name="tick" [size]="12" /> }</span>
              }
            </span>
            <span class="thumb">
              @if (first?.thumb; as t) { <img [src]="t" alt="" /> }
              @else { <app-icon [name]="noFile(q, ids) ? (kind(q) === 'details' ? 'info' : 'users') : ids.length && kindOf(first) === 'image' ? 'image' : 'doc'" [size]="18" /> }
            </span>
            <span class="what">
              <span class="name">{{ q.label }}{{ q.optional ? ' (Optional)' : '' }}</span>
              @if (noFile(q, ids)) {
                @if (kind(q) === 'details') { <span class="file">Check the record details in Purpose: @if (purpose().trim()) { <q class="said">{{ purpose().trim() }}</q> } @else { none were written. }</span> }
                @else { <span class="file">Done by the office. There is no file to open.</span> }
              }
              @else if (!ids.length) { <span class="file">No file uploaded for this requirement.</span> }
              @else if (first?.meta; as m) { <span class="file"><span class="mono">{{ nameOf(m, 0) }}</span> · {{ typeOf(m) }} · {{ sizeOf(m) }}@if (ids.length > 1) { · {{ ids.length - 1 }} more {{ ids.length === 2 ? 'file' : 'files' }} }</span> }
              @else if (first?.loading) { <span class="file">Reading the file details…</span> }
              @if (problemOf(ids); as p) { <span class="problem" role="alert">{{ p.problem }}@if (p.retry) { <button type="button" class="btn small" [attr.aria-label]="'Try again: ' + q.label" (click)="again(p.id)">Try again</button> }</span> }
              @if (q.state === 'flagged') { <span class="why">Flagged: {{ q.reason }}</span> }
            </span>
            <span class="end">
            <span [class]="'pill state tone-' + chipOf(q, ids).tone">{{ chipOf(q, ids).label }}</span>
            <span class="acts">
              @if (firstShown(ids); as id) { <button type="button" class="btn small" aria-haspopup="dialog" [attr.aria-label]="'Preview ' + q.label" (click)="preview.set(id)"><app-icon name="eye" [size]="14" />Preview</button> }
              @if (canFlag() && q.state !== 'flagged' && !doneByOffice(q.label, ids, q.answer)) { <button type="button" class="btn small" [attr.aria-label]="'Flag ' + q.label" [disabled]="busy()" (click)="flag.emit(q.label)">Flag</button> }
            </span>
            </span>
          </li>
        }
      </ul>
      @if (shownNote()) { <p class="muted">{{ shownNote() }}</p> }
    }
    @if (preview(); as id) {
      <app-file-preview [items]="items()" [start]="id" [fallbackFocus]="fallbackFocus()" (viewed)="seen($event)" (closed)="preview.set(null)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); container-type: inline-size; }
    .sum { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .got { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); font-weight: 500; }
    .bar { width: calc(var(--ctl) * 3); height: var(--s-1); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; display: inline-flex; }
    .bar span { background: var(--brand); border-radius: var(--r-pill); }
    .how { display: inline-flex; align-items: center; gap: var(--s-1); }
    .list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
    .req { display: grid; grid-template-columns: var(--s-5) var(--ctl-lg) minmax(0, 1fr) auto auto; align-items: center; column-gap: var(--s-3); row-gap: var(--s-1); padding: var(--s-2) var(--s-3); }
    .req + .req { border-top: 1px solid var(--line); }
    .box { display: flex; align-items: center; justify-content: center; }
    .box input { width: 18px; height: 18px; margin: 0; accent-color: var(--brand); cursor: pointer; }
    .mark { width: 18px; height: 18px; border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--slate-50); color: var(--white); display: flex; align-items: center; justify-content: center; }
    .mark.on { border-color: var(--brand); background: var(--brand); }
    .thumb { width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-tile); border: 1px solid var(--line); background: var(--slate-50); color: var(--muted); display: flex; align-items: center; justify-content: center; overflow: hidden; }
    .thumb img { width: 100%; height: 100%; object-fit: cover; }
    .what { min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .name { font-size: var(--fs-md); font-weight: 500; overflow-wrap: anywhere; }
    .file { font-size: var(--fs-xs); color: var(--muted); overflow-wrap: anywhere; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); }
    .said { color: var(--text); white-space: pre-line; }
    .why { font-size: var(--fs-xs); color: var(--gold-800); overflow-wrap: anywhere; }
    .problem { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-xs); color: var(--rose); }
    .end { display: contents; }
    .acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-1); }
    .acts .btn { border-radius: var(--r-md); }
    @container (max-width: 560px) {
      .req { grid-template-columns: var(--s-5) var(--ctl-lg) minmax(0, 1fr); }
      .end { grid-column: 3; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    }
  `,
})
export class RequestRequirements {
  private readonly files = inject(FilesApi);
  readonly rows = input.required<ReqRow[]>();
  /** This person can tick requirements now (the page's rule). Flagged ones are never ticked here. */
  readonly canTick = input(false);
  /** This person can flag a requirement now; each row not already flagged gets a Flag button. */
  readonly canFlag = input(false);
  readonly busy = input(false);
  /** The line under the list (when ticking applies, how it is done; otherwise why it is not). */
  readonly note = input('');
  /** The resident's Purpose, where they write the details of the record being requested. */
  readonly purpose = input('');
  readonly fallbackFocus = input('');
  readonly tick = output<{ label: string; received: boolean }>();
  readonly flag = output<string>();

  protected readonly copy = FILE_COPY;
  protected readonly sample = this.files.sample;
  /** The file the preview opened on; null while it is closed. */
  readonly preview = signal<string | null>(null);
  private readonly states = signal<Record<string, FileState>>({});
  /** The files opened in Preview on this page. */
  private readonly viewedIds = signal<ReadonlySet<string>>(new Set());
  private readonly abort = new AbortController();
  private destroyed = false;

  protected readonly share = computed(() => {
    const r = this.rows();
    return r.length ? Math.round((r.filter((q) => q.received).length / r.length) * 100) : 0;
  });
  protected readonly summary = computed(() => {
    const r = this.rows();
    const got = r.filter((q) => q.received).length;
    return got === r.length && r.length > 1 ? 'All ' + r.length + ' requirements received' : got + ' of ' + r.length + ' received';
  });
  /** Every file with its details, in list order, for the preview. */
  readonly items = computed<PreviewItem[]>(() => {
    const rows = this.rows();
    const s = this.states();
    return rows.flatMap((q, i) => {
      const ids = this.idsOf(q).filter((id) => s[id]?.meta);
      return ids.map((id, j) => ({
        id,
        meta: s[id].meta!,
        reqIndex: i,
        reqTotal: rows.length,
        requirement: q.label,
        fileIndex: j,
        fileCount: ids.length,
        chip: this.chipOf(q, ids),
      }));
    });
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.abort.abort();
      for (const st of Object.values(this.states())) if (st.thumb) URL.revokeObjectURL(st.thumb);
    });
    effect(() => {
      const rows = this.rows();
      untracked(() => this.sync(rows));
    });
  }

  protected idsOf(q: ReqRow): string[] {
    if (this.sample) return requirementKind(q.label) === 'file' ? sampleFiles(q.label).map((m) => m.id) : [];
    return [...new Set((q.fileIds ?? []).filter((x) => typeof x === 'string' && x))];
  }
  protected kind = (q: ReqRow) => requirementKind(q.label, q.answer);
  /** A requirement that is not a file (details in Purpose, or the office's own work) and has none attached. */
  protected noFile = (q: ReqRow, ids: string[]) => !ids.length && this.kind(q) !== 'file';
  protected readonly doneByOffice = doneByOffice;
  protected chipOf(q: ReqRow, ids: string[]) {
    // Nothing was replaced where there is no file: it reads as any requirement without one.
    if (q.state === 'replaced' && !ids.length && this.kind(q) !== 'details')
      return this.noFile(q, ids) ? CHECK_CHIP[q.received ? 'received' : 'missing'] : REQUIREMENT_CHIP[q.received ? 'received' : 'missing'];
    // Missing is only for a file nobody sent: one that is attached and not ticked yet is still to check (D15).
    if (q.state === 'missing' && (ids.length || this.noFile(q, ids))) return CHECK_CHIP.missing;
    return q.state === 'received' && this.noFile(q, ids) ? CHECK_CHIP.received : REQUIREMENT_CHIP[q.state];
  }
  protected readonly shownNote = computed(() =>
    this.note() === TICK_NOTE && this.rows().some((q) => this.kind(q) === 'details') ? TICK_NOTE_DETAILS : this.note(),
  );
  /**
   * A file requirement can be ticked once each of its files was opened in Preview (E2E 24 Dec 2026: uploads arrive
   * unticked, and a tick should mean someone looked). One with nothing to open, or already ticked, is never held back.
   */
  protected opened(q: ReqRow, ids: string[]): boolean {
    const seen = this.viewedIds();
    return q.received || !ids.length || ids.every((id) => seen.has(id));
  }
  protected seen(id: string) {
    if (!this.viewedIds().has(id)) this.viewedIds.update((s) => new Set([...s, id]));
  }
  protected state(id: string | undefined): FileState | null {
    return id ? (this.states()[id] ?? null) : null;
  }
  /** The first of a requirement's files that can be shown, for its Preview button. */
  protected firstShown(ids: string[]): string | null {
    return ids.find((id) => this.states()[id]?.meta) ?? null;
  }
  protected problemOf(ids: string[]) {
    const id = ids.find((x) => this.states()[x]?.problem);
    return id ? { id, problem: this.states()[id].problem, retry: this.states()[id].retry } : null;
  }
  protected kindOf = (st: FileState | null) => fileKind(st?.meta?.mime);
  protected nameOf = (m: FileMeta, i: number) => fileName(m, i);
  protected typeOf = (m: FileMeta) => fileType(m.mime);
  protected sizeOf = (m: FileMeta) => fileSize(m.size);

  /** Keeps what is known about files still listed; reads the details of new ones only. */
  private sync(rows: ReqRow[]) {
    const before = this.states();
    const next: Record<string, FileState> = {};
    const fresh: string[] = [];
    for (const q of rows) {
      if (this.sample) {
        if (requirementKind(q.label) !== 'file') continue;
        for (const m of sampleFiles(q.label))
          next[m.id] = before[m.id] ?? { meta: m, loading: false, problem: '', retry: false, thumb: null };
        continue;
      }
      for (const id of this.idsOf(q)) {
        if (before[id]) next[id] = before[id];
        else {
          next[id] = { meta: null, loading: true, problem: '', retry: false, thumb: null };
          fresh.push(id);
        }
      }
    }
    for (const [id, st] of Object.entries(before)) if (!next[id] && st.thumb) URL.revokeObjectURL(st.thumb);
    this.states.set(next);
    for (const id of fresh) void this.details(id);
  }

  private patch(id: string, change: Partial<FileState>) {
    if (this.destroyed || !this.states()[id]) return;
    this.states.update((s) => ({ ...s, [id]: { ...s[id], ...change } }));
  }

  /** Name, type and size (`GET /files/:id`); then a thumbnail for a small image. */
  private async details(id: string) {
    this.patch(id, { loading: true, problem: '', retry: false });
    try {
      const meta = await this.files.meta(id);
      this.patch(id, { meta, loading: false });
      if (fileKind(meta.mime) === 'image' && Number(meta.size) <= THUMB_MAX_BYTES) void this.thumb(id);
    } catch (e) {
      this.patch(id, { loading: false, problem: fileProblem(e), retry: passing(e) });
    }
  }

  /** A thumbnail is a nicety: if it cannot be read, the row keeps its icon and Preview says what went wrong. */
  private async thumb(id: string) {
    try {
      const blob = await this.files.bytes(id, this.abort.signal);
      if (this.destroyed || !this.states()[id]) return;
      const url = URL.createObjectURL(blob);
      if (!this.states()[id]) return URL.revokeObjectURL(url);
      this.patch(id, { thumb: url });
    } catch {
      // Keep the icon.
    }
  }

  protected again(id: string) {
    void this.details(id);
  }
}
