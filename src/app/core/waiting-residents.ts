import { Injectable, inject, signal } from '@angular/core';
import { AccessService, canOpenSub } from './access';
import { describeError } from './api-client';
import { shownFrom } from './dates';
import { GroupBar } from './group-bar';
import { QueueRow, ResidentsApi } from './residents-api';

/** The tab's address: residents staff asked for more information, who have not answered yet. */
export const WAITING_PATH = '/residents/waiting-for-resident';
/** The most the server gives in one page, and how many pages are followed. */
const PAGE = 200;
const PAGES = 10;

/**
 * Each resident's current rejection only (E2E 10 Dec 2026): the server lists every Rejected attempt. The account's status
 * follows its latest attempt, so a row stays only while the account reads Rejected, and only the resident's newest one.
 */
export function currentRejections(rows: QueueRow[]): QueueRow[] {
  const newest = new Map<string, QueueRow>();
  for (const v of rows) {
    // A server that marks attempts says outright when a later one exists (also after a later revocation).
    if (v.latest_attempt === false) continue;
    if (v.account_status && v.account_status !== 'Rejected') continue;
    const had = newest.get(v.resident_id);
    if (!had || v.attempt > had.attempt) newest.set(v.resident_id, v);
  }
  return rows.filter((v) => newest.get(v.resident_id) === v);
}

/**
 * Who is waiting to answer (28 Dec 2026). The server keeps a request for more information as a Rejected verification with
 * `info_request` set and has no list of its own for it, so every page of the Rejected list is read. The number shows on
 * the "Waiting for the resident" tab.
 */
@Injectable({ providedIn: 'root' })
export class WaitingResidents {
  private readonly api = inject(ResidentsApi);
  private readonly access = inject(AccessService);
  private readonly bar = inject(GroupBar);
  /** Longest waiting first. */
  readonly rows = signal<QueueRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly capped = signal(false);
  /** When the rows were read; '' until a read worked for this person and barangay. */
  readonly readAt = signal('');
  private asked = '';
  private reads = 0;

  async load() {
    const me = this.access.current();
    const scope = this.access.scopeFilter();
    const question = me.id + '|' + scope;
    const read = ++this.reads;
    // Another person or barangay: the earlier rows and number answer another question.
    if (question !== this.asked) this.forget();
    if (!canOpenSub(me, 'residents', 'verification-queue')) return;
    this.loading.set(true);
    this.error.set('');
    try {
      const all: QueueRow[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < PAGES; i++) {
        const page = await this.api.queue({ status: 'Rejected', barangay: scope === 'ALL' ? undefined : scope, limit: PAGE, cursor });
        if (read !== this.reads) return;
        all.push(...page.items);
        cursor = page.next_cursor ?? undefined;
        if (!cursor) break;
      }
      const asked = (v: QueueRow) => v.info_request?.requested_at ?? v.decided_at ?? '';
      const rows = currentRejections(all)
        .filter((v) => !!v.info_request)
        .sort((a, b) => asked(a).localeCompare(asked(b)));
      this.asked = question;
      this.rows.set(rows);
      this.capped.set(!!cursor);
      this.readAt.set(new Date().toISOString());
      this.count(rows.length);
    } catch (e) {
      // A quiet read that fails keeps the rows, and says since when they are.
      if (read === this.reads) this.error.set(describeError(e) + shownFrom(this.readAt()));
    } finally {
      if (read === this.reads) this.loading.set(false);
    }
  }

  private forget() {
    this.asked = '';
    this.rows.set([]);
    this.capped.set(false);
    this.readAt.set('');
    this.error.set('');
    this.count(0);
  }
  private count(n: number) {
    this.bar.counts.update((c) => ({ ...c, [WAITING_PATH]: n }));
  }
}
