import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { dayTime, fmtDate, shownFrom } from '../../core/dates';
import { PinnedDisasters } from '../../core/disasters-api';
import { ReliefApi, reliefArchive, type ReliefCloseImpact, type ReliefCycle } from '../../core/relief-api';
import { reliefCatalogueShown, seesAllRelief } from '../../core/relief-catalogue-access';
import { CurrentRound, canStartRound, getsByOperation, type CurrentRoundRow } from '../../core/relief-current-round';
import { isRefused } from '../../core/refused-read';
import { ASSESSMENT_CONTRACT, ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefListsApi } from '../../core/relief-lists-api';
import { notReceivedYet } from '../../core/relief-intake-assessment';
import type { StaffQueue, StaffQueueQuery } from '../../core/relief-intake-types';
import { typedWork } from '../../core/typed-work';
import { Pager, pageOf } from '../pager';
import { AsOf } from './live-bits';
import { RELIEF_STYLES, ReliefRulePending, ReliefTabs } from './relief-kit';
import { ReliefUnfinished, unfinishedRows } from './relief-unfinished-note';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { revealRefusals } from '../reveal-alert';

/** An operation made to stay open (a disaster's, or one with no end set) shows "until closed", not its far-off end. */
/**
 * Close operation (19 Dec 2026): where the requests still in review or waiting carry on. When no program gives relief
 * in this operation any more and every relief program gives relief in another open operation (they moved there when
 * it started), its requests carry on there: its name. Empty when some program would be left without one.
 */
export function closeCarriesOn(n: Pick<ReliefCloseImpact, 'cycle_id' | 'programs'>, rows: CurrentRoundRow[] | null): string {
  if (n.programs.length || !rows?.length || !rows.every((r) => r.open && r.cycleId !== n.cycle_id)) return '';
  return [...new Set(rows.map((r) => r.label))].join(', ');
}
/**
 * An operation's status in words (relief stage B, 21 Dec 2026): Scheduled before it opens, Open, or Closed (closed by
 * staff, or past its end). The server works it out; an older server without it reads as Open or Closed here.
 */
export function operationStatus(c: Pick<ReliefCycle, 'active' | 'closed_at' | 'status' | 'archived_at'>): { label: string; tone: string } {
  const s = c.archived_at ? 'archived' : (c.status ?? (c.active && !c.closed_at ? 'open' : 'closed'));
  return s === 'archived'
    ? { label: 'Archived', tone: 'tone-indigo' }
    : s === 'draft'
      ? { label: 'Draft', tone: 'tone-gold' }
      : s === 'scheduled'
        ? { label: 'Scheduled', tone: 'tone-sky' }
        : s === 'open'
          ? { label: 'Open', tone: 'tone-green' }
          : { label: 'Closed', tone: 'tone-slate' };
}
/**
 * R6 (25 Dec 2026): the operation is running (or starts later), so its plan by barangay can be made or changed. A draft's
 * plan is a step of New operation, and an older server (no `draft`) keeps no plan.
 */
export function takesPlan(c: Pick<ReliefCycle, 'active' | 'closed_at' | 'status' | 'archived_at' | 'draft'>): boolean {
  return c.draft === false && c.active && !c.closed_at && operationStatus(c).label !== 'Closed';
}
/** Archived operations (22 Dec 2026): the server's refusals in plain words; anything else is described as usual. */
export function archiveError(e: unknown): string | null {
  const code = e instanceof ApiError ? e.code : '';
  return code === 'RELIEF_OPERATION_NOT_CLOSED'
    ? 'Close the operation before you archive it.'
    : code === 'RELIEF_OPERATION_ARCHIVED'
      ? 'It is already archived. Refresh to see it under Archived.'
      : code === 'RELIEF_OPERATION_NOT_ARCHIVED'
        ? 'It is not archived any more. Refresh to see it with the current operations.'
        : null;
}
/**
 * Handed out (owner, 22 Dec 2026: "show how many reliefs are handed out in each operation"): the families whose request
 * in the operation was handed out, so the family received it (edge cases L23, 25 Dec 2026: an older server's "given out"
 * requests also hold the ones released from the warehouse and not received yet, which are left out). Its "closed" ones are
 * only declined and cancelled, so nothing handed out is missed or counted twice. Read 20 a page (the most the server
 * lists), at most ten pages: past that the count ends in "+". S9 (27 Dec 2026): the families that got their pack by list have
 * no request, so `lists` adds them; a family that got one each way counts once.
 */
/** `at`: when it was counted. `old` (P3-7, 26 Dec 2026): it could not be counted again since, so the list says from when it is. */
export type HandedOut = 'reading' | 'failed' | { n: number; more: boolean; at?: string; old?: boolean };
export async function countHandedOut(
  api: Pick<ReliefIntakeApi, 'queue'>,
  cycleId: string,
  signal?: AbortSignal,
  lists?: Pick<ReliefListsApi, 'served'>,
): Promise<{ n: number; more: boolean }> {
  const families = new Set<string>(lists ? await lists.served(cycleId, signal) : []);
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await api.queue({ contract: ASSESSMENT_CONTRACT, stage: 'given_out', cycle_id: cycleId, limit: 20, cursor }, signal);
    for (const r of page.items) if (r.operation?.id === cycleId && !notReceivedYet(r.intake?.stage)) families.add(r.family.family_id);
    cursor = page.next_cursor ?? undefined;
    if (!cursor) return { n: families.size, more: false };
  }
  return { n: families.size, more: true };
}
/** A request still open in an operation: its family, and its stage in the Requests list's words. */
export interface StuckRequest {
  id: string;
  family: string;
  stage: string;
  /** It wasn't on the Close card before. */
  isNew?: boolean;
  /** Only for one not matched to an operation yet: the program the family asked for, or '' when none was chosen. */
  program?: string;
}
const OPEN_STAGES: Record<string, string> = {
  appeal_under_review: 'Appeal waiting for a decision',
  waiting: 'On the waiting list',
  make_up_pending: 'Make-up pack waiting for a second approval',
  under_review: 'Under review',
  requested: 'Not started',
};
/**
 * The requests matched to an operation that are not decided yet (appeals first), from the two lists that hold only those
 * (to review, and waiting for their next pack day), up to five pages of 20 each. 26 Dec 2026: read among all requests,
 * oldest first, the newest one of an operation with more than 100 was never reached.
 */
export async function openRequests(api: Pick<ReliefIntakeApi, 'queue'>, cycleId: string, signal?: AbortSignal): Promise<StuckRequest[]> {
  const lists = await Promise.all([
    readRequests(api, { cycle_id: cycleId }, signal),
    readRequests(api, { stage: 'waiting', cycle_id: cycleId }, signal),
  ]);
  return inOrder(
    lists
      .flat()
      .filter((r) => !!OPEN_STAGES[r.intake.stage] && (r.operation === undefined || r.operation?.id === cycleId))
      .map((r) => stuckRequest(r)),
  );
}
/**
 * The requests not matched to an operation that is open: nobody started on them, their program isn't chosen, or they
 * stayed with an operation closed before (`closed`). The server counts them nowhere, so the Close card missed them; once no
 * open operation gives their program, nobody can approve them (26 Dec 2026). They are asked for by program, and those with
 * none chosen on their own: among the requests of all programs, oldest first, the newest were never reached. An appeal or a
 * make-up pack is never matched again, so for one that stayed with a closed operation nothing changes.
 * `refused`: the programs ('' = none chosen) whose requests the server doesn't list for this person.
 */
export async function looseRequests(
  api: Pick<ReliefIntakeApi, 'queue'>,
  programs: readonly string[],
  closed: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<{ list: StuckRequest[]; refused: string[] }> {
  const refused: string[] = [],
    none: QueueItem[] = [],
    stayed = (r: QueueItem) => !!r.operation && closed.has(r.operation.id);
  const read = async (program: string): Promise<StuckRequest[]> => {
    const whose = program ? { program_key: program } : { unassigned_only: true as const };
    try {
      const [sent, started, waiting] = await Promise.all([
        readRequests(api, { ...whose, stage: 'requested' }, signal),
        readRequests(api, { ...whose, stage: 'under_review' }, signal),
        closed.size ? readRequests(api, { ...whose, stage: 'waiting' }, signal) : none,
      ]);
      // An older server doesn't say which operation a started one belongs to.
      return [
        ...sent.filter((r) => !r.operation || stayed(r)),
        ...started.filter((r) => r.operation === null || stayed(r)),
        ...waiting.filter((r) => stayed(r)),
      ].map((r) => ({ ...stuckRequest(r), program }));
    } catch (e) {
      if (!isRefused(e)) throw e;
      refused.push(program);
      return [];
    }
  };
  const lists = await Promise.all([...programs, ''].map((program) => read(program)));
  return { list: lists.flat(), refused };
}
/** What closing an operation leaves behind, as far as this person is shown it. */
interface LeftBehind {
  list: StuckRequest[] | null;
  notShown: string[];
}
type QueueItem = StaffQueue['items'][number];
/** One list of Requests, up to five pages of 20. */
async function readRequests(
  api: Pick<ReliefIntakeApi, 'queue'>,
  list: Pick<StaffQueueQuery, 'stage' | 'cycle_id' | 'program_key' | 'unassigned_only'>,
  signal?: AbortSignal,
): Promise<QueueItem[]> {
  const out: QueueItem[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const page = await api.queue({ contract: ASSESSMENT_CONTRACT, ...list, limit: 20, cursor }, signal);
    out.push(...page.items);
    cursor = page.next_cursor ?? undefined;
    if (!cursor) break;
  }
  return out;
}
function stuckRequest(r: QueueItem): StuckRequest {
  const words = OPEN_STAGES[r.intake.stage];
  return {
    id: r.intake.id,
    family: r.family.family_name,
    stage:
      r.intake.stage === 'waiting' && r.intake.eligible_from
        ? words + ' until ' + fmtDate(r.intake.eligible_from + 'T00:00:00+08:00')
        : words,
  };
}
/** Appeals first, and each request once. */
function inOrder(all: StuckRequest[]): StuckRequest[] {
  const first = Object.keys(OPEN_STAGES),
    place = (r: StuckRequest) => first.findIndex((k) => r.stage.startsWith(OPEN_STAGES[k]));
  return [...new Map(all.map((r) => [r.id, r])).values()].sort((a, b) => place(a) - place(b));
}
export function handedOutText(h: HandedOut | undefined): string {
  return !h || h === 'reading' ? 'Counting…' : h === 'failed' ? 'Not counted' : h.n + (h.more ? '+' : '');
}
export function operationDates(c: Pick<ReliefCycle, 'opens_at' | 'closes_at' | 'closed_at' | 'active'>) {
  const from = fmtDate(c.opens_at);
  if (c.closed_at) return from === fmtDate(c.closed_at) ? from : `${from} to ${fmtDate(c.closed_at)}`;
  return Date.parse(c.closes_at) - Date.parse(c.opens_at) > 200 * 86400_000
    ? `${from}, until closed`
    : `${from} to ${fmtDate(c.closes_at)}`;
}

/**
 * Relief plan 4.1, 5.10 and 5.12 (owner's decision D1, 18 Dec 2026): relief operations in one list, with their kind,
 * dates, status and the programs that give relief in them. New operation replaces Start the next round, and Close
 * operation shows who it affects first and asks for a reason. Packs approved in a closed operation stay valid.
 * Owner, 22 Dec 2026: what families get in each (the programs' allowances) and how many were handed out; the Programs tab
 * is gone. Tester, 22 Dec 2026: the table fits the card at a 1017px window, so kind and dates are a muted second line.
 */
@Component({
  selector: 'app-relief-operations',
  imports: [FormsModule, RouterLink, AsOf, ReliefTabs, ReliefRulePending, ReliefUnfinished, Pager, Icon],
  template: `
    <app-relief-tabs active="operations" sub="operations">
      @if (mayStart()) {
        <a inBanner class="btn light" routerLink="/sakuna/relief-and-logistics/next-round" [queryParams]="newQuery()"><app-icon name="plus" [size]="16" />New operation</a>
      }
    </app-relief-tabs>
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account to see relief operations.</p>
    } @else {
      @if (error()) {
        <p class="rnote bad" role="alert" data-reveal>{{ error() }}</p>
      }
      @if (closeNote()) {
        <p class="rnote warn" role="status">{{ closeNote() }}</p>
      }
      <app-relief-rule-pending />
      @if (!closing()) {
        <!-- Matrix S S7.11: a program left half moved by New operation, with Finish the move. -->
        <app-relief-unfinished (finished)="load()" />
      }
      <section class="rcard">
        <div class="rtitle"><h2>Operations</h2><span class="sp"></span>
          <!-- P3-7 (26 Dec 2026): what a colleague started or closed meanwhile comes in from here. -->
          <app-as-of [at]="readAt()" [busy]="reading()" label="Refresh the operations" (again)="load()" />
          @if (archiveOn()) {
            <!-- Archived operations (22 Dec 2026): a closed operation can be put away; it is kept for the records. -->
            <div class="segbar" role="group" aria-label="Show">
              <button type="button" class="filter" [class.on]="view() === 'current'" [attr.aria-pressed]="view() === 'current'" (click)="view.set('current'); page.set(0)">Current · {{ counts().current }}</button>
              <button type="button" class="filter" [class.on]="view() === 'archived'" [attr.aria-pressed]="view() === 'archived'" (click)="view.set('archived'); page.set(0)">Archived · {{ counts().archived }}</button>
            </div>
          } @else if (rows() || !failure()) {
            <span class="rhint">{{ rows() === null ? 'Reading…' : rows()!.length + (more() ? '+' : '') + (rows()!.length === 1 && !more() ? ' operation' : ' operations') }}</span>
          }
        </div>
        @if (failure()) {
          <div class="rnote bad racts" role="alert"><span>{{ failure() }}</span><span class="sp"></span><button type="button" class="btn small" (click)="load()">Try again</button></div>
        }
        @if (eventId()) {
          <p class="rnote" role="status">Operations for {{ eventName() }}. <button type="button" class="rlink" (click)="showAll()">Show all operations</button></p>
        }
        @if (done()) {
          <p class="rnote" role="status">{{ done() }}</p>
        }
        <!-- One problem, one message: when the list could not be read either, its own Try again reads both. -->
        @if (failure()) {
        } @else if (programsFrom(); as from) {
          <p class="rnote warn" role="status">What families get could not be read again.{{ from }}
            <button type="button" class="rlink" (click)="readPrograms()">Try again</button></p>
        } @else if (programsFailed()) {
          <!-- 25 Dec 2026: after a failed read every row said "None now" and New operation was gone without a word. -->
          <p class="rnote warn" role="status">The relief programs could not all be read, so this list can’t show everything families get.{{ catalogue() && !mayStart() ? ' A new operation can’t be started yet.' : '' }}
            <button type="button" class="rlink" (click)="readPrograms()">Try again</button></p>
        }
        @if (rows(); as list) {
          @if (listed().length) {
            <div class="scroll-x fit">
              <table class="ops as-cards">
                <caption class="sr-only">Relief operations</caption>
                <thead>
                  <tr>
                    <th scope="col">Operation</th><th scope="col">What families get</th>
                    @if (archiveOn()) {
                      <th scope="col">Handed out</th>
                    }
                    <th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (c of shown(); track c.id) {
                    <tr [class.sel]="closing()?.id === c.id">
                      <td class="name">
                        <a class="oplink" [routerLink]="['/sakuna/relief-and-logistics/operations', c.id]">{{ c.name }}</a>
                        <small class="sub">{{ c.kind === 'disaster' || c.event_id ? 'Disaster' : 'Regular' }} · <span class="one">{{ dates(c) }}</span></small>
                        <!-- 25 Dec 2026: a closed operation's reason reads under its name, the widest column. Under the
                             status it ran nine short lines beside an empty row. -->
                        @if (!isOpen(c) && c.close_reason) {
                          <small class="sub">Why it closed: {{ c.close_reason }}</small>
                        }
                      </td>
                      <td class="gets" data-label="What families get">
                        @for (g of gets().get(c.id) ?? []; track g.key) {
                          <span class="g"><b>{{ g.program }}</b>{{ g.summary ? ': ' + g.summary : '' }}</span>
                        } @empty {
                          <span class="none">{{ noneText() }}</span>
                        }
                      </td>
                      @if (archiveOn()) {
                        <td class="num one" data-label="Handed out">{{ handedText(c.id) }}@if (handedFrom(c.id); as from) { <small class="sub">as of {{ from }}</small> }</td>
                      }
                      <td data-label="Status">
                        @let st = statusOf(c);
                        <span class="pill {{ st.tone }}">{{ st.label }}</span>
                      </td>
                      <td class="act">
                        <!-- Relief stage C (21 Dec 2026): a draft is finished in New operation, where it is started. -->
                        @if (c.draft && !c.closed_at && mayStart()) {
                          <a class="btn small" [routerLink]="'/sakuna/relief-and-logistics/next-round'" [queryParams]="{ draft: c.id }">Finish and start</a>
                        } @else if (isOpen(c) && catalogue()) {
                          <button type="button" class="btn small" [disabled]="busy()" (click)="startClose(c)">{{ c.draft ? 'Put the draft away' : 'Close operation' }}</button>
                        } @else if (archiveOn() && catalogue() && c.archived_at) {
                          <button type="button" class="btn small" [disabled]="busy()" (click)="archive(c, false)">Bring back</button>
                        } @else if (archiveOn() && catalogue() && (c.closed_at || !c.active)) {
                          <button type="button" class="btn small" [disabled]="busy()" (click)="archive(c, true)">Archive</button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-pager [total]="listed().length" [(page)]="page" />
          } @else if (archiveOn() && view() === 'archived') {
            <p class="rhint">{{ ownOnly() ? 'No archived operation of your relief office.' : 'No archived operations.' }}</p>
          } @else {
            <!-- Beginner-clear pass (22 Dec 2026): the empty list says the one next thing, with its button. -->
            <div class="racts">
              <p class="rhint">{{ emptyText() }}</p>
              @if (mayStart()) {
                <a class="btn small primary" routerLink="/sakuna/relief-and-logistics/next-round" [queryParams]="newQuery()"><app-icon name="plus" [size]="14" />New operation</a>
              }
            </div>
          }
        }
      </section>
      @if (closing(); as c) {
        <section class="rcard" aria-labelledby="close-h" (keydown.escape)="escapeClose($event)">
          <h2 id="close-h" tabindex="-1">{{ c.draft ? 'Put the draft ' + c.name + ' away' : 'Close ' + c.name }}</h2>
          @if (impact(); as n) {
            <ul class="facts">
              @if (c.draft && !n.approved && !n.under_review && !n.waiting && !n.programs.length) {
                <li>It was never started, so no family is waiting for it.</li>
              } @else {
              <!-- Walkthrough (23 Dec 2026): when nobody is affected, say so instead of "0 approved, … their packs stay valid". -->
              @if (n.approved) {
                <li><b>{{ n.approved }}</b> approved, not collected yet: their packs stay valid until they are handed out.</li>
              } @else {
                <li>No approved family is still waiting to collect.</li>
              }
              @if (!n.under_review && !n.waiting) {
                @if (stuck()?.length === 0 && !notShown().length) { <li>No request is under review or waiting.</li> }
              } @else if (carriesOn(n); as there) {
                <li><b>{{ n.under_review }}</b> under review and <b>{{ n.waiting }}</b> waiting: they carry on in <b>{{ there }}</b>, where their programs give relief now.</li>
              } @else {
                <li><b>{{ n.under_review }}</b> under review and <b>{{ n.waiting }}</b> waiting: they need a program in another open operation.</li>
              }
              @if (n.programs.length) {
                <li>Programs giving relief in it now: <b>{{ names(n) }}</b>. Start a new operation for them, or they stop taking requests.
                  <!-- Matrix G G3.4: the next step is one click, on the same disaster. -->
                  @if (mayStart()) { <a class="rlink" routerLink="/sakuna/relief-and-logistics/next-round" [queryParams]="newQuery(c)">Start a new operation</a> }</li>
              } @else {
                <li>No program gives relief in it now.</li>
              }
              }
            </ul>
            <!-- Matrix S S7.11 (25 Dec 2026): closing an operation while a program's move into or out of it is unfinished left
                 no operation taking requests. It is said here, with Finish the move, and Close waits for a tick. -->
            @if (unfinishedHere().length || incomingOnly().length || closeBlocked().length) {
              <app-relief-unfinished [operation]="c.id" (finished)="refreshImpact(c)" />
              @for (p of incomingOnly(); track p.key) {
                <p class="rnote warn" role="status">{{ p.label }} was being moved into this operation and the move isn’t finished. <a class="rlink" [routerLink]="['/sakuna/relief-and-logistics/program-rules', p.key]">Check its allowance</a></p>
              }
              @if (closeBlocked().length) {
                <p class="rnote warn" role="status">{{ blockedNames() }} {{ closeBlocked().length === 1 ? 'has' : 'have' }} a change to what families get that is saved but not published, so this operation can’t close yet. Publish it or put it back first.
                  @for (p of closeBlocked(); track p.key) { <a class="rlink" [routerLink]="['/sakuna/relief-and-logistics/program-rules', p.key]">Open {{ p.label }}’s allowance</a> }</p>
              } @else {
                <label class="rcheck warnline"><input type="checkbox" [checked]="closeUnfinished()" (change)="closeUnfinished.set($any($event.target).checked)" />Close it anyway: the move stays unfinished</label>
              }
            }
            <!-- Matrix G (24 Dec 2026): an appeal or a waiting request left in a closed operation can never be answered, and
                 it blocks the family's next request (ac29321f). They are listed, to decide first. -->
            @if (stuck(); as list) {
              @if (list.length) {
                <div class="rnote warn stuck" role="status">
                  <p>Decide these first: once the operation is closed, nobody can approve them.</p>
                  <ul>
                    @for (r of list.slice(0, 5); track r.id) {
                      <li>@if (r.isNew) { <b>New</b> · }<a class="rlink" [routerLink]="['/sakuna/relief-and-logistics/needs', r.id]">{{ r.family }}</a> · {{ r.stage }}</li>
                    }
                  </ul>
                  @if (list.length > 5) { <p>And {{ list.length - 5 }} more in Requests.</p> }
                  <label class="rcheck"><input type="checkbox" [checked]="closeAnyway()" (change)="closeAnyway.set($any($event.target).checked)" />Close it anyway: these requests stay unanswered</label>
                </div>
              }
            }
            @if (notShownNote(); as note) {
              <p class="rhint" role="status">{{ note }}</p>
            } @else if (stuckFailed()) {
              <p class="rhint" role="status">The open requests couldn’t be listed. Check Requests before you close it.</p>
            }
          } @else if (impactFailed()) {
            <p class="rhint" role="status">The requests it affects couldn’t be counted, so it can’t be closed yet.
              <button type="button" class="rlink" (click)="readCard()">Try again</button></p>
          } @else {
            <p class="rhint" role="status">Counting the requests it affects…</p>
          }
          @if (cardNote(); as note) {
            <p class="rnote warn" role="status">{{ note }} <button type="button" class="rlink" (click)="readCard()">Try again</button></p>
          }
          <label class="rfield"><span>{{ c.draft ? 'Why are you putting it away?' : 'Why are you closing it?' }}<span class="req" aria-hidden="true">*</span></span>
            <textarea rows="2" maxlength="2000" aria-required="true" [ngModel]="reason()" (ngModelChange)="reason.set($event)" [placeholder]="c.draft ? 'For example: it was made by mistake' : 'For example: the flood response has ended'"></textarea>
          </label>
          <!-- 26 Dec 2026: a request that came in while this card was open is never shut out without a word. -->
          @if (closeStop(); as why) {
            <p class="rnote bad" role="alert">{{ why }}</p>
          }
          <div class="wrap">
            <!-- Review run 3 (19 Dec 2026): closing can't be undone, so it is the danger button, not the green one. -->
            <button type="button" class="btn danger solid" [disabled]="busy() || !reason().trim() || !impact() || mustDecide()" (click)="close()">{{ step() === 'look' ? 'Checking the requests…' : step() === 'send' ? (c.draft ? 'Putting it away…' : 'Closing…') : c.draft ? 'Put the draft away' : 'Close operation' }}</button>
            <button type="button" class="btn" [disabled]="busy() && step() !== 'look'" (click)="cancel()">{{ c.draft ? 'Keep the draft' : 'Keep it open' }}</button>
            @if (impact() && !busy() && !mustDecide() && !reason().trim()) {
              <span class="rhint">{{ c.draft ? 'Fill in why you are putting it away.' : 'Fill in why you are closing it.' }}</span>
            }
          </div>
        </section>
      }
    }
  `,
  styles: [
    RELIEF_STYLES,
    // The table scrolls inside its box: its hidden "Actions" header is placed from the box, not the page, so the page never scrolls sideways.
    // Tester, 22 Dec 2026: no sideways scroll at a 1017px window; each column as wide as its content needs, the
    // allowance text wraps inside its cell. Review at 1017 px (22 Dec 2026): headers stay on one line and the name has
    // the room for its dates on one line, so a row is not three lines of name.
    `.scroll-x{position:relative}
    .ops th,.ops td{text-align:left;padding:var(--s-2);border-top:1px solid var(--line);font-size:var(--fs-sm);vertical-align:top}
    .ops th:first-child,.ops td:first-child{padding-left:0}.ops th:last-child,.ops td:last-child{padding-right:0}
    @container fit (max-width: 680px){.ops th,.ops td{padding-inline:var(--s-1)}}
    .ops th{border-top:0;color:var(--muted);font-weight:500;font-size:var(--fs-xs);vertical-align:bottom;white-space:nowrap}
    .ops b{font-weight:500;color:var(--ink)}.ops .oplink{font-weight:500;color:var(--ink);text-decoration:none}.ops .oplink:hover{color:var(--brand-700);text-decoration:underline}.ops tr.sel td{background:var(--brand-wash)}
    .ops td.act{padding-top:var(--s-1);text-align:right;white-space:nowrap}
    .ops td.name{min-width:14rem;text-wrap:balance}.ops .one{white-space:nowrap}.ops .sub{display:block;margin-top:var(--s-0);color:var(--muted);font-size:var(--fs-xs)}
    .ops td.gets{min-width:9rem}.ops .g{display:block}.ops .g+.g{margin-top:var(--s-1)}.ops .none{color:var(--muted)}
    .facts{margin:0;padding-left:var(--s-4);display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr));gap:var(--s-1) var(--s-8);font-size:var(--fs-sm)}.facts b{font-weight:500;color:var(--ink)}
    .req{color:var(--rose);margin-left:var(--s-0)}.rtitle app-as-of{margin-left:auto}
    .stuck{display:grid;gap:var(--s-1);font-size:var(--fs-sm)}.stuck p,.stuck ul{margin:0}.stuck ul{padding-left:var(--s-4)}
    .rcheck{display:flex;align-items:center;gap:var(--s-2)}.warnline{font-size:var(--fs-sm);color:var(--gold-800)}
    /* On a phone an operation is a short card, not a table to scroll sideways (25 Dec 2026). */
    @container fit (max-width: 520px){.ops tbody tr{padding:var(--s-3) 0;border-top:1px solid var(--line)}.ops tbody td{padding:0;border-top:0}
      .ops td.name{flex-direction:column;gap:0;min-width:0}.ops td.gets{flex-wrap:wrap;min-width:0}}`,
  ],
})
export class ReliefOperationsPage {
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly api = inject(ReliefApi);
  private readonly current = inject(CurrentRound);
  private readonly intakes = inject(ReliefIntakeApi);
  private readonly lists = inject(ReliefListsApi);
  /** An operation's own page opens the close form here with ?close=<id> (one close form, 21 Dec 2026). */
  private readonly askClose = inject(ActivatedRoute).snapshot.queryParamMap.get('close');
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly pinned = inject(PinnedDisasters);
  /** Connected modules (23 Dec 2026): a disaster's Relief tab opens its own operations here (`?event=`). */
  readonly eventId = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('event') ?? '');
  readonly eventName = computed(() => this.pinned.items().find((d) => d.id === this.eventId())?.name ?? 'this disaster');
  readonly allowed = computed(
    () =>
      this.config.mode === 'api' &&
      this.access.signedIn() &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics'),
  );
  readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  readonly mayStart = computed(() =>
    canStartRound(this.catalogue(), this.current.rows(), this.current.complete(), !this.ownOnly() || this.current.summaries().length > 0),
  );
  /** Who may start one is known only once the programs are read: until then the empty list doesn't say "ask". */
  readonly startKnown = computed(() => this.current.complete());
  /** The relief programs, or one of them, could not be read: a row without one doesn't say that there is none. */
  readonly programsFailed = computed(() => !!this.current.rows() && !this.current.complete());
  protected readonly noneText = computed(() =>
    !this.current.rows() ? 'Reading…' : this.programsFailed() ? 'Could not be read' : this.ownOnly() ? 'None you can see' : 'None now',
  );
  /** P3-7 (26 Dec 2026): what families get stays when it can't be read again; '' while it is as new as the list. */
  protected readonly programsFrom = computed(() =>
    this.current.stale?.() && !this.current.reading?.() ? shownFrom(this.current.shownAt()) : '',
  );
  protected readPrograms() {
    void this.current.load(true);
  }
  /** Anyone but the Super Admin is sent only their own relief office's operations and their own programs (D2). */
  readonly ownOnly = computed(() => !seesAllRelief(this.access));
  /**
   * What the empty list says. D2 (25 Dec 2026): the disaster office read "No operation is open. Start one to accept
   * requests." while the MSWDO's was handing out. Someone sent only their own office's operations is told whose there is
   * none of, and "Start one" only when they can read a relief program and none of theirs gives relief in another office's.
   */
  readonly emptyText = computed(() => {
    const what = this.eventId() ? 'linked to ' + this.eventName() + ' yet.' : 'open.';
    if (!this.ownOnly())
      return (
        (this.eventId() ? 'No relief operation is ' : 'No operation is ') +
        what +
        (this.mayStart() ? ' Start one to accept requests.' : this.startKnown() ? ' Ask the Super Admin to start one.' : '')
      );
    const own = 'No operation of your relief office is ' + what,
      mine = new Set((this.rows() ?? []).map((c) => c.id)),
      elsewhere = (this.current.rows() ?? []).some((r) => r.open && !mine.has(r.cycleId));
    if (this.mayStart() && !elsewhere && this.current.summaries().some((p) => p.hasRule)) return own + ' Start one to accept requests.';
    return (
      own + ' Another office may have one.' + (!this.mayStart() && this.startKnown() ? ' If not, ask the Super Admin to start one.' : '')
    );
  });
  /** The operations read last; null until the first answer. P3-7: they stay while they are read again and when that fails. */
  readonly rows = signal<ReliefCycle[] | null>(null);
  readonly readAt = signal('');
  readonly reading = signal(false);
  private readonly readError = signal('');
  /** Why the operations could not be read, and from when those still listed are. */
  readonly failure = computed(() => (this.readError() ? this.readError() + shownFrom(this.readAt()) : ''));
  private run = 0;
  readonly more = signal(false);
  readonly page = signal(0);
  /** Archived operations (22 Dec 2026): shown only when the server can archive. Current is every other operation. */
  readonly archiveOn = computed(() => reliefArchive(this.rows()));
  readonly view = signal<'current' | 'archived'>('current');
  /** The operations this list is about: every one, or the chosen disaster's. */
  private readonly scoped = computed(() => (this.rows() ?? []).filter((c) => !this.eventId() || c.event_id === this.eventId()));
  readonly counts = computed(() => {
    const all = this.scoped(),
      archived = all.filter((c) => !!c.archived_at).length;
    return { current: all.length - archived, archived };
  });
  readonly listed = computed(() => {
    const all = this.scoped();
    return this.archiveOn() ? all.filter((c) => !!c.archived_at === (this.view() === 'archived')) : all;
  });
  readonly shown = computed(() => pageOf(this.listed(), this.page()).rows);
  /** What families get in each operation: each program's allowance that names it, in words. */
  readonly gets = computed(() => getsByOperation(this.current.rows(), this.current.summaries()));
  /** Handed out, by operation, for the operations shown (counted on a server that names each request's operation). */
  readonly handed = signal<ReadonlyMap<string, HandedOut>>(new Map());
  private counting: AbortController | null = null;
  /** The operations counted, or being counted, since the list was last read. */
  private readonly asked = new Set<string>();
  /** What the last archive or bring back did, in words. */
  readonly done = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  /** Why a ?close= link opened no close form (edge matrix N23). */
  readonly closeNote = signal('');
  private askChecked = false;
  /** The ?close= link opened its form, so a later Refresh doesn't open it again after Keep it open. */
  private askOpened = false;
  readonly closing = signal<ReliefCycle | null>(null);
  readonly impact = signal<ReliefCloseImpact | null>(null);
  readonly reason = signal('');
  /** The appeals, waiting and undecided requests matched to the operation being closed; null until read. */
  readonly stuck = signal<StuckRequest[] | null>(null);
  readonly stuckFailed = signal(false);
  /** The programs, by name, whose open requests the server doesn't list for this person; '' for those with none chosen. */
  readonly notShown = signal<string[]>([]);
  readonly notShownNote = computed(() => {
    const programs = this.notShown().filter(Boolean).join(', '),
      none = this.notShown().includes('');
    if (!programs && !none) return '';
    const whose = programs ? 'for ' + programs + (none ? ', and those with no program chosen,' : '') : 'with no program chosen';
    return `Open requests ${whose} couldn’t be listed, because you aren’t assigned to review them. Ask someone who is, or the Super Admin, before you close it.`;
  });
  /** Ticked when the person closes it with requests still open, after seeing them. */
  readonly closeAnyway = signal(false);
  /** When the card was last read (ISO), and why it could not be read again since. */
  private readonly cardAt = signal('');
  readonly cardNote = signal('');
  /** Why Close operation sent nothing: something is open that the card didn't show, or that could not be checked. */
  readonly closeStop = signal('');
  /** Only the newest reading of the card counts; a close on its way reads the card itself. */
  private cardRun = 0;
  /** Where a close stands: at its last look at the requests, when it can still be called off, or on its way to the server. */
  readonly step = signal<'' | 'look' | 'send'>('');
  private closeRun = 0;
  /** Close waits for the tick while requests that nobody could answer afterwards are listed. */
  readonly mustDecide = computed(
    () =>
      (!!this.stuck()?.length && !this.closeAnyway()) ||
      !!this.closeBlocked().length ||
      ((!!this.unfinishedHere().length || !!this.incomingOnly().length) && !this.closeUnfinished()),
  );
  /** Matrix S S7.11: the programs whose move out of, or into, the operation being closed is not finished. */
  readonly unfinishedHere = computed(() => {
    const c = this.closing();
    return c ? unfinishedRows(this.current.summaries(), c.id) : [];
  });
  /**
   * A newer server refuses to close while a program giving relief here has an allowance change saved and not published
   * (`draft_pending` on the close count): it is said, with its allowance, and Close waits; no tick can override it.
   */
  readonly closeBlocked = computed(() => (this.impact()?.programs ?? []).filter((p) => p.draft_pending));
  /** A newer server's programs moving into this operation that the programs read here don't show (another person's). */
  readonly incomingOnly = computed(() =>
    (this.impact()?.incoming ?? []).filter((p) => !this.unfinishedHere().some((u) => u.key === p.key)),
  );
  /** Ticked when the person closes it with a program's move still unfinished, after seeing it. */
  readonly closeUnfinished = signal(false);
  protected blockedNames() {
    return this.closeBlocked()
      .map((p) => p.label)
      .join(', ');
  }
  /** After a move is finished or a close refused, the close count is read again (the server's word on what waits). */
  async refreshImpact(c: ReliefCycle) {
    this.closeUnfinished.set(false);
    void this.current.load(true);
    try {
      const n = await this.api.closeImpact(c.id);
      if (this.closing()?.id === c.id) this.impact.set(n);
    } catch {
      // The count read before stays; Close still waits on what it said.
    }
  }
  /** New operation opens on the disaster this list is about, or the one being closed (FI-32, G3.4). */
  newQuery(c?: ReliefCycle) {
    const event = c?.event_id ?? this.eventId();
    return event ? { kind: 'disaster', event } : {};
  }
  protected readonly dates = operationDates;
  protected readonly statusOf = operationStatus;
  /** Leaves the disaster's view: every operation, and the address without `?event=`. */
  showAll() {
    this.eventId.set('');
    this.page.set(0);
    void this.router.navigate([], { queryParams: { event: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  constructor() {
    revealRefusals(() => this.error());
    if (this.eventId()) void this.pinned.refresh();
    effect(() => {
      if (this.allowed()) untracked(() => void this.load());
    });
    // Counted only for the rows on screen (10 at most), so a long list does not ask the server for every operation.
    effect(() => {
      if (!this.archiveOn()) return;
      const shown = this.shown();
      untracked(() => void this.countHanded(shown));
    });
    inject(DestroyRef).onDestroy(() => {
      this.counting?.abort();
      this.callOff();
    });
  }
  protected handedText(id: string) {
    return handedOutText(this.handed().get(id));
  }
  /** From when a count is that could not be made again; '' for one as new as the list. */
  protected handedFrom(id: string) {
    const h = this.handed().get(id);
    return typeof h === 'object' && h.old ? dayTime(h.at) : '';
  }
  /**
   * Counts Handed out for the operations not counted since the list was read; a number counted before stays until its
   * new one is there, and when it can't be counted again. A draft takes no requests: none. Live run X6 (25 Dec 2026):
   * every row said "Counting…" for 10 to 12 seconds, because the rows were asked two at a time. Six are asked side by
   * side (as many as a browser keeps open to one server), top row first, and each figure shows when its own count ends.
   */
  private async countHanded(list: ReliefCycle[]) {
    const signal = (this.counting ??= new AbortController()).signal,
      todo = list.filter((c) => !this.asked.has(c.id));
    if (!todo.length) return;
    const set = (id: string, h: HandedOut) => !signal.aborted && this.handed.update((m) => new Map(m).set(id, h));
    for (const c of todo) {
      this.asked.add(c.id);
      if (c.draft) set(c.id, { n: 0, more: false });
      else if (typeof this.handed().get(c.id) !== 'object') set(c.id, 'reading');
    }
    const queue = todo.filter((c) => !c.draft);
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        try {
          set(c.id, { ...(await countHandedOut(this.intakes, c.id, signal, this.lists)), at: new Date().toISOString() });
        } catch {
          const was = this.handed().get(c.id);
          set(c.id, typeof was === 'object' && was.at ? { ...was, old: true } : 'failed');
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }
  /** Puts a closed operation away (archive) or brings it back. Both can be undone, so nothing is asked first. */
  async archive(c: ReliefCycle, archive: boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.done.set('');
    try {
      const saved = await this.api.archiveCycle(c.id, { client_uuid: crypto.randomUUID(), expected_version: c.version }, archive);
      this.rows.update((all) => all?.map((x) => (x.id === saved.id ? saved : x)) ?? all);
      this.page.set(Math.min(this.page(), Math.max(0, Math.ceil(this.listed().length / 10) - 1)));
      this.done.set(archive ? `${c.name} is archived. It is under Archived.` : `${c.name} is back with the current operations.`);
      this.toasts.success(this.done());
      // A Refresh asked for before this was saved would put the old state back: the list is asked for again instead.
      if (this.reading()) void this.load();
    } catch (e) {
      this.error.set(archiveError(e) ?? describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  isOpen(c: ReliefCycle) {
    return c.active && !c.closed_at;
  }
  carriesOn(n: ReliefCloseImpact) {
    return this.programsKnown() ? closeCarriesOn(n, this.current.rows()) : '';
  }
  /** What a partial or an older answer says about the programs is not enough to say that another operation takes a request. */
  private programsKnown() {
    return this.current.complete() && !this.current.stale();
  }
  names(n: ReliefCloseImpact) {
    return n.programs.map((p) => p.label).join(', ') || 'none';
  }
  async load() {
    const run = ++this.run,
      moves = this.moves();
    this.error.set('');
    this.readError.set('');
    this.reading.set(true);
    const programs = this.current.load(true);
    try {
      const { rows: out, more } = await this.readOperations();
      if (run !== this.run) return;
      // Open operations first, then the newest.
      out.sort((a, b) => Number(this.isOpen(b)) - Number(this.isOpen(a)) || b.opens_at.localeCompare(a.opens_at));
      // Read again: Handed out is counted afresh for the rows shown.
      this.counting?.abort();
      this.counting = null;
      this.asked.clear();
      this.rows.set(out);
      this.more.set(more);
      this.readAt.set(new Date().toISOString());
      // What is said on the card depends on the programs too, so those are waited for.
      if (this.closing() && this.renewClosing(out, more)) {
        await programs;
        if (run === this.run && !this.step()) await this.readCard(moves);
        return;
      }
      const ask = this.askClose ? out.find((c) => c.id === this.askClose && this.isOpen(c)) : undefined;
      // Edge matrix N23 (24 Dec 2026): a close link for an operation that is closed already, or not in the list, says so once.
      if (this.askClose && !this.askChecked) {
        this.askChecked = true;
        const row = out.find((c) => c.id === this.askClose);
        if (row?.closed_at) this.closeNote.set('That relief operation is closed already, so there is nothing to close.');
        else if (!row && !more)
          this.closeNote.set('That relief operation isn’t in the list. It may have been removed, or the link may be wrong.');
      }
      if (ask && !this.askOpened && this.catalogue() && !this.closing()) {
        this.askOpened = true;
        this.page.set(Math.floor(out.indexOf(ask) / 10));
        void this.startClose(ask);
      }
    } catch (e) {
      if (run !== this.run) return;
      // Not allowed to see them any more: nothing older stays on the screen.
      if (isRefused(e)) {
        this.rows.set(null);
        this.readAt.set('');
        if (this.closing()) this.cancel();
      }
      this.readError.set(describeError(e));
    } finally {
      if (run === this.run) this.reading.set(false);
    }
  }
  /** The relief operations, 200 at most (`more`: there are others). */
  private async readOperations(): Promise<{ rows: ReliefCycle[]; more: boolean }> {
    const rows: ReliefCycle[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 4; i++) {
      const page = await this.api.cycles({ cursor, limit: 50 });
      rows.push(...page.items);
      cursor = page.next_cursor ?? undefined;
      if (!cursor) break;
    }
    return { rows, more: !!cursor };
  }
  /** Review of the leave questions (25 Dec 2026): a typed reason, or a tick given, isn't lost to the side menu or Back. */
  readonly typed = typedWork({
    read: () => (this.closing() ? { reason: this.reason().trim(), unfinished: this.closeUnfinished(), anyway: this.closeAnyway() } : {}),
    ask: 'This operation isn’t closed yet. Leave this page and discard the reason you typed?',
  });
  /** S10: the button that opened Close, which takes the focus again on Keep it open. */
  private closeFrom: HTMLElement | null = null;
  async startClose(c: ReliefCycle) {
    // S10 (25 Dec 2026): the card opens under the table; the reader is taken to its heading, or the press looks dead.
    if (this.closing()?.id !== c.id) this.closeFrom = document.activeElement as HTMLElement | null;
    this.closing.set(c);
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('#close-h')?.focus(), { injector: this.injector });
    this.reason.set('');
    this.impact.set(null);
    this.impactFailed.set(false);
    this.stuck.set(null);
    this.stuckFailed.set(false);
    this.notShown.set([]);
    this.closeAnyway.set(false);
    this.closeUnfinished.set(false);
    this.cardNote.set('');
    this.closeStop.set('');
    this.closeNote.set('');
    this.typed.settled();
    this.error.set('');
    // Matrix S S7.11: the programs are read again, so a move left unfinished since the page opened is said here.
    void this.current.load(true);
    // An older read, or one for another operation, never fills this one's counts (audit 21 Dec 2026).
    const run = ++this.cardRun,
      mine = () => run === this.cardRun && this.closing()?.id === c.id;
    try {
      const n = await this.api.closeImpact(c.id);
      if (!mine()) return;
      this.impact.set(n);
      this.cardAt.set(new Date().toISOString());
      // Requests that carry on in another open operation are answered there; the others are listed to decide first.
      try {
        const left = await this.leftBehind(c.id, n);
        if (!mine()) return;
        this.stuck.set(left.list);
        this.stuckFailed.set(!left.list);
        this.notShown.set(left.notShown);
      } catch {
        if (mine()) this.stuckFailed.set(true);
      }
    } catch (e) {
      if (!mine()) return;
      this.impactFailed.set(true);
      this.error.set(describeError(e));
    }
  }
  /** The count of requests a close affects couldn't be read: Close waits, and Try again reads it again. */
  protected readonly impactFailed = signal(false);
  /**
   * After a Refresh, the open card goes on with the operation as it is now, its version too: the card kept the old one, so
   * after a colleague's change every Close was refused. False when there is no card (any more) to read again.
   */
  private renewClosing(rows: ReliefCycle[], more: boolean): boolean {
    const was = this.closing();
    if (!was || this.step()) return false;
    const now = rows.find((c) => c.id === was.id);
    if (now ? this.isOpen(now) : more) {
      if (now) this.closing.set(now);
      return true;
    }
    this.shut(
      now
        ? was.name + ' is closed already, so there is nothing left to close.'
        : was.name + ' isn’t in the list any more, so it can’t be closed here.',
    );
    return false;
  }
  private shut(why: string) {
    this.cancel();
    this.closeNote.set(why);
  }
  /**
   * The open card, read again: its numbers and its open requests. The typed reason stays, and so does what the card showed
   * when it can't be read again, with its time.
   */
  async readCard(moves = this.moves()) {
    const c = this.closing();
    if (!c) return;
    const run = ++this.cardRun,
      mine = () => run === this.cardRun && this.closing()?.id === c.id;
    this.error.set('');
    this.cardNote.set('');
    this.impactFailed.set(false);
    try {
      const n = await this.api.closeImpact(c.id),
        left = await this.leftBehind(c.id, n);
      if (mine()) this.showCard(n, left, moves);
    } catch (e) {
      if (!mine()) return;
      if (this.impact())
        this.cardNote.set('What closing it affects could not be read again. ' + describeError(e) + shownFrom(this.cardAt()));
      else {
        this.impactFailed.set(true);
        this.error.set(describeError(e));
      }
    }
  }
  /**
   * The open requests nobody could approve once it is closed (`list`; null when the server lists none for this person, who
   * has only the counts), and the programs whose requests this person isn't shown. None while they carry on in another open
   * operation. One not matched to an open operation is among them when this one gives its program now, or, with no program
   * chosen, when no other open operation gives one. `again`: the programs are read anew before another operation is trusted
   * to take a request, and so are the operations, for one a colleague closed meanwhile. A reading that fails is thrown, so
   * nothing is ever closed on it.
   */
  private async leftBehind(id: string, n: ReliefCloseImpact, again = false): Promise<LeftBehind> {
    const none: StuckRequest[] = [],
      nobody: string[] = [];
    if (!n.programs.length) {
      if (!n.under_review && !n.waiting) return { list: none, notShown: [] };
      await this.current.load(again);
      if (this.carriesOn(n)) return { list: none, notShown: [] };
    }
    const refusedIsNull = (e: unknown) => {
      if (isRefused(e)) return null;
      throw e;
    };
    const programs = n.programs.map((p) => p.key),
      known = again && programs.length ? (await this.readOperations()).rows : (this.rows() ?? []),
      over = known.filter((c) => c.id !== id && ['Closed', 'Archived'].includes(operationStatus(c).label));
    const [matched, loose] = await Promise.all([
      n.under_review || n.waiting ? openRequests(this.intakes, id).catch(refusedIsNull) : none,
      programs.length ? looseRequests(this.intakes, programs, new Set(over.map((c) => c.id))) : { list: none, refused: nobody },
    ]);
    if (loose.refused.includes('') || loose.list.some((r) => !r.program)) await this.current.load(again);
    const elsewhere = this.programsKnown() && !!this.current.rows()?.some((r) => r.open && r.cycleId !== id);
    return {
      list: matched && inOrder([...loose.list.filter((r) => !!r.program || !elsewhere), ...matched]),
      notShown: loose.refused.filter((key) => !!key || !elsewhere).map((key) => n.programs.find((p) => p.key === key)?.label ?? key),
    };
  }
  /** How many open requests the server counts that the list doesn't have: another office's, for example. */
  private unlisted(n: ReliefCloseImpact | null, list: StuckRequest[] | null): number {
    if (!n || this.carriesOn(n)) return 0;
    // The server doesn't count the ones not matched to an operation yet.
    const listed = (list ?? []).filter((r) => r.program === undefined).length;
    return Math.max(0, n.under_review + n.waiting - listed);
  }
  /** The programs half moved into or out of the operation being closed, to see whether they changed. */
  private moves(): string {
    return [...this.unfinishedHere(), ...this.incomingOnly()]
      .map((p) => p.key)
      .sort()
      .join();
  }
  /**
   * Puts what was just read on the card. Requests it didn't show before stand first, marked New, and a tick given for
   * another list, or for other moves, is taken back.
   */
  private showCard(n: ReliefCloseImpact, { list, notShown }: LeftBehind, moves = this.moves()) {
    const before = this.stuck(),
      isNew = (r: StuckRequest) => !!before && !before.some((x) => x.id === r.id);
    this.impact.set(n);
    this.cardAt.set(new Date().toISOString());
    this.cardNote.set('');
    this.closeStop.set('');
    if (before?.length !== list?.length || list?.some(isNew)) this.closeAnyway.set(false);
    this.stuckFailed.set(!list);
    this.notShown.set(notShown);
    this.stuck.set(list && [...list.filter(isNew).map((r) => ({ ...r, isNew: true })), ...list.filter((r) => !isNew(r))]);
    if (this.moves() !== moves) this.closeUnfinished.set(false);
  }
  /**
   * The last look before an operation is closed for good (26 Dec 2026): a request that came in while the card was open would
   * never get an answer, and nobody was told. As Remove warehouse reads its stock again. Says why nothing is sent, with the
   * card as things are now; '' when the card already showed everything; null when it turned out to be closed. `mine`:
   * false once it is called off, and then the card is left alone.
   */
  private async lastLook(c: ReliefCycle, mine: () => boolean): Promise<string | null> {
    this.cardRun++;
    const shown = this.stuck(),
      notShown = this.notShown(),
      unlisted = this.unlisted(this.impact(), shown),
      moves = this.moves();
    let n: ReliefCloseImpact, left: LeftBehind;
    try {
      n = await this.api.closeImpact(c.id);
      if (!mine()) return '';
      if (!n.open && !c.draft) {
        this.shut(c.name + ' is closed already, so there is nothing left to close.');
        return null;
      }
      left = await this.leftBehind(c.id, n, true);
      if (!mine()) return '';
    } catch (e) {
      return 'Nothing was closed, because the open requests could not be checked first. ' + describeError(e);
    }
    const came = (left.list ?? []).filter((r) => !shown?.some((x) => x.id === r.id)).length,
      ticked = this.closeAnyway();
    this.showCard(n, left, moves);
    if (came)
      return came === 1
        ? 'Not closed yet: there is a family’s request that this card didn’t show. It is first in the list above. Decide it first.'
        : `Not closed yet: there are ${came} families’ requests that this card didn’t show. They are first in the list above. Decide them first.`;
    // Some may have been decided meanwhile: "Close it anyway" was ticked with the others in view, so it stands.
    this.closeAnyway.set(ticked);
    if (this.unlisted(n, left.list) > unlisted)
      return 'Not closed yet: another request came in that this card can’t list. Once this is closed, nobody can approve it. Look for it in Requests or ask the Super Admin, or press Close operation again.';
    // The card names a program now whose requests this person isn't shown (any more).
    const changed = this.mustDecide() || left.notShown.some((name) => !notShown.includes(name));
    return changed ? 'Not closed yet: something changed meanwhile. Check what this card says now.' : '';
  }
  /** A close that is still looking is called off: nothing is sent, and the buttons are free at once. */
  private callOff() {
    if (this.step() !== 'look') return;
    this.closeRun++;
    this.step.set('');
    this.busy.set(false);
  }
  cancel() {
    this.callOff();
    this.cardRun++;
    this.closing.set(null);
    this.typed.settled();
    this.impact.set(null);
    this.stuck.set(null);
    this.cardNote.set('');
    this.closeStop.set('');
    const from = this.closeFrom;
    this.closeFrom = null;
    if (from && from !== document.body) afterNextRender(() => from.isConnected && from.focus(), { injector: this.injector });
  }
  /** Escape is Keep it open; a reason already typed is asked about first. */
  escapeClose(e: Event) {
    if ((this.busy() && this.step() !== 'look') || (e.target as Element).closest('[aria-modal="true"]')) return;
    if (this.reason().trim() && !confirm('Keep the operation open and discard the reason you typed?')) return;
    this.cancel();
  }
  async close() {
    const c = this.closing();
    // End-to-end run (22 Dec 2026): a double click sent the close twice (the second got "Someone else changed this
    // record"); a close already on its way is not sent again.
    if (!c || this.busy() || !this.reason().trim() || this.mustDecide()) return;
    const run = ++this.closeRun,
      mine = () => run === this.closeRun;
    this.busy.set(true);
    this.step.set('look');
    this.error.set('');
    this.closeStop.set('');
    try {
      const stop = await this.lastLook(c, mine);
      if (stop === null) return await this.load();
      // Keep it open was pressed, or the page was left on the word that it isn’t closed yet: so it stays open.
      if (!mine()) return;
      if (stop) return this.closeStop.set(stop);
      this.step.set('send');
      await this.api.closeCycle(c.id, { client_uuid: crypto.randomUUID(), expected_version: c.version, reason: this.reason().trim() });
      this.closing.set(null);
      this.typed.settled();
      // 29 Dec 2026: a draft that is put away was never open, so it has no closing report.
      this.toasts.success(
        c.draft ? `The draft ${c.name} is put away. It was never started.` : `${c.name} is closed. Its closing report is ready.`,
      );
      // DR-48 (24 Dec 2026): closing gives the operation's closing report, on its own page.
      const opened = await this.router
        .navigate(['/sakuna/relief-and-logistics/operations', c.id], { fragment: 'op-report' })
        .catch(() => false);
      if (!opened) await this.load();
    } catch (e) {
      this.error.set(describeError(e));
      // Matrix S S7.11: refused while an allowance change waits; the count is read again so the program and its link show.
      if (e instanceof ApiError && e.code === 'RELIEF_ALLOWANCE_DRAFT_PENDING') {
        await this.refreshImpact(c);
        // The refusal names the programs too; they are marked if the count read again doesn't (or couldn't be read).
        const named = (e.details as { programs?: unknown } | undefined)?.programs;
        const n = this.impact();
        if (n && !this.closeBlocked().length && Array.isArray(named) && this.closing()?.id === c.id) {
          const keys = new Set(named.map((p) => (p as { key?: unknown })?.key).filter((k): k is string => typeof k === 'string'));
          const programs = n.programs.map((p) => (keys.has(p.key) ? { ...p, draft_pending: true } : p));
          for (const p of named as { key?: unknown; label?: unknown }[])
            if (typeof p?.key === 'string' && !programs.some((q) => q.key === p.key))
              programs.push({ key: p.key, label: typeof p.label === 'string' ? p.label : p.key, draft_pending: true });
          this.impact.set({ ...n, programs });
        }
      }
    } finally {
      // One that was called off gave its turn back already.
      if (mine()) {
        this.step.set('');
        this.busy.set(false);
      }
    }
  }
}
