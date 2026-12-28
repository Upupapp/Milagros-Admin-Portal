import { Component, DestroyRef, ElementRef, Injector, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError, noSuchRecord } from '../../core/api-client';
import { Clock } from '../../core/clock';
import { dayTime, fmtDate, shownFrom } from '../../core/dates';
import { parseFamilyRecordLocator } from '../../core/family-record-locator';
import { noAnswer } from '../../core/lost-answer';
import { num } from '../../core/money';
import { printSheet } from '../../core/print';
import {
  FoundFamily,
  ListStopped,
  ReliefListCounter,
  ReliefListFamily,
  ReliefListPage as ListData,
  ReliefListsApi,
} from '../../core/relief-lists-api';
import { qtyUnit } from '../../core/relief-qty';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { FamilyRecordCapture } from '../family-record-capture';
import { NotHere } from '../not-here';
import { revealAlert, revealPart } from '../reveal-alert';
import { AsOf, ConfirmDialog } from './live-bits';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { WhoCanNote } from './who-can';

const OPERATIONS = '/sakuna/relief-and-logistics/operations';
const PAGE = 20;
export const SOURCE_WORD: Record<ReliefListFamily['source'], string> = {
  centers: 'Inside an evacuation center',
  damage: 'In an approved damage report',
  hand: 'Added by hand',
};
const STOPPED: Record<Exclude<ListStopped, 'NOT_APPROVED'>, string> = {
  OPERATION_NOT_OPEN: 'This relief operation isn’t open, so nothing more is handed out from this list.',
  PROGRAM_NOT_PUBLISHED: 'This relief program isn’t published now, so nothing is handed out from this list.',
  RELIEF_STOPPED:
    'What this program gives was stopped or changed to another item, so nothing more is handed out from this list. When it gives relief again, make a new list in the operation.',
};
/** Why one family can't get a pack now, when there is no next pack day to name. */
const WHY: Record<string, string> = {
  RELIEF_PENDING_PACK: 'This family has an approved pack waiting under its own request. Hand out that one, on Hand out.',
  RELIEF_OPERATION_CAP_REACHED: 'This family got all it can get in this operation.',
  COVERAGE_ALREADY_ALLOCATED: 'This family got its pack of this operation already.',
  RELIEF_OPERATION_CLOSED: 'This relief operation isn’t open.',
};
type Box = 'give' | 'approve' | 'discard' | 'off' | 'undo';

/**
 * Relief by list (S9, decided 26 Dec 2026): one list of families of a relief operation, approved once. At the counter staff
 * find the family by name or by its QR, press Hand out and confirm: the stock goes down and the pack counts like any other
 * one. A list is printed for signatures, and for the hours without power.
 */
@Component({
  selector: 'app-relief-list',
  imports: [FormsModule, ReliefTabs, Icon, BackLink, NotHere, AsOf, ConfirmDialog, FamilyRecordCapture, WhoCanNote],
  template: `
    <app-relief-tabs scope="none" active="operations" />
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account to see relief lists.</p>
    } @else {
      <header class="rhead">
        <a class="rlink" [appBackLink]="back()" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Relief operation') }}</a>
        @if (data(); as d) {
          <h2>{{ d.list.name }}</h2>
          <span class="pill {{ pill().tone }}">{{ pill().word }}</span>
          <span class="sp"></span>
          @if (d.families.length) {
            <button type="button" class="btn small" (click)="print()"><app-icon name="print" [size]="14" />Print for signatures</button>
          }
        } @else {
          <h2>Relief list</h2>
        }
      </header>
      @if (missing()) {
        <app-not-here what="relief list" why="It may have been taken away, or the link may be wrong." [to]="operations" label="Back to Operations" />
      } @else if (error(); as why) {
        <div class="rnote bad racts" role="alert"><span>{{ why }}</span><span class="sp"></span><button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button></div>
      } @else if (!data()) {
        <p class="rhint" role="status">Reading the list…</p>
      }
      @if (data(); as d) {
        <section class="rcard about" aria-labelledby="rl-about">
          <h3 id="rl-about">What families get</h3>
          <dl class="facts">
            <div><dt>Program</dt><dd>{{ d.list.program.label }}</dd></div>
            <div><dt>Each family</dt><dd>{{ amount(d.list.quantity) }} of {{ d.list.item.label }}</dd></div>
            <div><dt>How often</dt><dd>{{ d.list.allowance }}</dd></div>
            <div><dt>Families from</dt><dd>{{ from() }}</dd></div>
            <div><dt>Made by</dt><dd>{{ d.list.made_by }}, {{ when(d.list.made_at) }}</dd></div>
            @if (d.list.approved_by) {
              <div><dt>Approved by</dt><dd>{{ d.list.approved_by }}, {{ when(d.list.approved_at) }}</dd></div>
            }
          </dl>
        </section>
        @if (d.list.status === 'draft') {
          <section class="rcard" aria-labelledby="rl-ask">
            <h3 id="rl-ask">Waiting for approval</h3>
            @if (!d.list.families) {
              <p>There is no family on this list yet. Add the families below, then it can be approved.</p>
            } @else if (d.can.approve) {
              <p>Check the {{ families(d.list.families) }} below. After you approve the list, staff hand out without a request from each family.</p>
            } @else {
              <p>
                @switch (d.can.approve_needs) {
                  @case ('ASSIGNMENT') { You may approve relief, but you aren’t assigned to {{ d.list.program.label }}. The Super Admin can assign you to it. }
                  @case ('WHOLE_TOWN') { Only staff who cover the whole municipality can approve a list. }
                  @default { Someone else approves it: somebody who decides {{ d.list.program.label }} for the whole municipality. }
                }
                Nothing is handed out from it before that.
              </p>
              <app-who-can step="relief-list" [record]="d.list.id" [version]="d.list.families" lead="This list waits for approval." verb="approve it" orElse="the MSWDO, the MDRRMO head or a Super Admin" ifNobody="Nobody else can do that yet. The Super Admin can change it in Admin users: somebody needs “Approve relief” under What they can do, this program under Relief reviews, and its office under Offices." />
            }
            <div class="racts">
              @if (d.can.approve && d.list.families) {
                <button type="button" class="btn primary" [disabled]="sending()" (click)="open('approve')">Approve the list</button>
              }
              @if (d.can.make) {
                <button type="button" class="btn" [disabled]="sending()" (click)="open('discard')">Take the list away</button>
              }
            </div>
          </section>
        } @else {
          <section class="rcard" aria-labelledby="rl-count">
            <div class="rtitle">
              <h3 id="rl-count">{{ num(d.list.given) }} of {{ families(d.list.families) }} got their pack</h3><span class="sp"></span>
              @if (d.can.approve && !d.list.given) {
                <button type="button" class="rlink" [disabled]="sending()" (click)="open('discard')">Take the list away</button>
              }
            </div>
            <div class="track" role="img" [attr.aria-label]="share() + '% of the families got their pack'"><span [style.width.%]="share()"></span></div>
            @if (stoppedWords(); as why) {
              <p class="rnote warn" role="status">{{ why }}</p>
            } @else if (d.can.hand_out && d.list.given < d.list.families) {
              @if (usable().length) {
                <label class="rfield give">Packs come from
                  <select name="rl-batch" [ngModel]="batchId()" (ngModelChange)="chooseBatch($event)">
                    @for (b of usable(); track b.id) {
                      <option [value]="b.id">{{ b.warehouse }}, batch {{ b.label }}: {{ amount(b.available) }} left{{ b.expires_on ? ', use by ' + day(b.expires_on) : '' }}</option>
                    }
                  </select>
                </label>
                @if (batchNote()) {
                  <p class="rnote" role="status">{{ batchNote() }}</p>
                }
              } @else {
                <p class="rnote warn" role="status">{{ d.batches.length ? 'No batch of ' + d.list.item.label + ' in your warehouses has enough left to hand out.' : 'There is no ' + d.list.item.label + ' in the warehouses you work in.' }} Receive or move stock there first, or ask the Super Admin which warehouses are yours.</p>
                <app-who-can step="relief-hand-out" [record]="d.list.id" [version]="d.list.given" verb="hand out the packs now" ifNobody="Nobody else who can hand out works in a warehouse with enough of it. The Super Admin can add somebody, in Admin users under Offices." />
              }
            } @else if (d.list.given < d.list.families) {
              <app-who-can step="relief-hand-out" [record]="d.list.id" [version]="d.list.given" lead="You can read this list, but not hand out from it." verb="hand out the packs" orElse="the MDRRMO staff, with a warehouse that has the item" [ifNobody]="noHands()" />
            }
          </section>
        }
        <section class="rcard" aria-labelledby="rl-families">
          <div class="rtitle">
            <h3 id="rl-families">Families</h3><span class="sp"></span>
            <app-as-of [at]="at()" [busy]="busy()" label="Refresh the list" (again)="load()" />
            @if (mayEdit() && !adding()) {
              <button type="button" class="btn small" (click)="startAdd()"><app-icon name="plus" [size]="14" />Add a family</button>
            }
          </div>
          @if (done()) {
            <p class="rnote" role="status" data-reveal>{{ done() }}</p>
          }
          @if (adding() && mayEdit()) {
            <div class="addbox" id="rl-add" role="group" aria-label="Add a family">
              @if (chosen(); as c) {
                <p><b>{{ c.name }} family</b> of {{ c.head }}, {{ c.barangay }} · {{ people(c.people) }} <button type="button" class="rlink" [disabled]="sending()" (click)="chosen.set(null)">Choose another family</button></p>
                <label class="rfield">Why is this family on the list?<span class="req-mark" aria-hidden="true">*</span>
                  <input name="rl-reason" aria-required="true" maxlength="500" placeholder="For example: cut off by the flood, not in a center" [ngModel]="reason()" (ngModelChange)="reason.set($event)" />
                </label>
              } @else {
                <form class="find" (ngSubmit)="search()">
                  <label class="rfield">Name of the family, its head or a member
                    <input name="rl-q" type="search" maxlength="100" [ngModel]="q()" (ngModelChange)="q.set($event)" />
                  </label>
                  <button type="submit" class="btn" [disabled]="looking() || q().trim().length < 2">{{ looking() ? 'Searching…' : 'Search' }}</button>
                </form>
                @if (found(); as list) {
                  @if (list.length) {
                    <ul class="hits">
                      @for (f of list; track f.family_id) {
                        <li><span><b>{{ f.name }} family</b> of {{ f.head }} <small>{{ f.barangay }} · {{ people(f.people) }}</small></span><button type="button" class="btn small" [attr.aria-label]="'Choose the ' + f.name + ' family of ' + f.head" (click)="chosen.set(f)">Choose</button></li>
                      }
                    </ul>
                  } @else if (!nextFound()) {
                    <p class="rhint" role="status">No family with this name is on record{{ whole() ? '' : ' in your barangay' }}. The check-in desk can put a family on record first.</p>
                  }
                  @if (nextFound()) {
                    <button type="button" class="rlink" [disabled]="looking()" (click)="search(true)">{{ list.length ? 'Search on for more families' : 'Not found yet. Search on through the other families' }}</button>
                  }
                }
              }
              @if (problem()) {
                <p class="rnote bad" role="alert" data-reveal>{{ problem() }}</p>
              }
              <div class="racts">
                @if (chosen()) {
                  <button type="button" class="btn primary" [disabled]="sending()" (click)="add()">{{ sending() ? 'Adding…' : 'Add to the list' }}</button>
                }
                <button type="button" class="btn" [disabled]="sending()" (click)="stopAdd()">Cancel</button>
              </div>
            </div>
          }
          @if (d.families.length) {
            <div class="find">
              <label class="rfield">Find the family
                <input name="rl-find" type="search" placeholder="Name, head of the family or barangay" [ngModel]="find()" (ngModelChange)="typeFind($event)" />
              </label>
              @if (canGive()) {
                <app-family-record-capture [compact]="true" [imageAfterFailure]="true" [longest]="4000" [context]="d.list.id" [disabled]="!!box() || sending()" (decoded)="scanned($event)" />
              }
            </div>
            @if (scanNote()) {
              <p class="rnote warn" role="alert">{{ scanNote() }}</p>
            }
            @if (d.list.status === 'approved' && !find().trim()) {
              <div class="segbar" role="group" aria-label="Show">
                @for (s of shows; track s.key) {
                  <button type="button" class="filter" [class.on]="show() === s.key" [attr.aria-pressed]="show() === s.key" (click)="show.set(s.key); limit.set(20)">{{ s.label }} · {{ num(of(s.key).length) }}</button>
                }
              </div>
            }
            <ul class="rows">
              @for (f of paged(); track f.id) {
                <li>
                  <span class="who">
                    <b>{{ nameOf(f) }}</b>
                    <span>{{ about(f) }}</span>
                    <small>{{ source(f) }}</small>
                  </span>
                  <span class="qty">{{ amount(f.quantity) }}</span>
                  <span class="act">
                    @if (f.handout; as h) {
                      <span class="got"><app-icon name="check" [size]="14" /><span>Got it {{ when(h.at) }}<small>{{ h.received_by }} took it, from {{ h.by }}</small></span></span>
                      @if (h.can_undo && d.can.hand_out) {
                        <button type="button" class="rlink" [disabled]="sending()" [attr.aria-label]="'Undo the hand-out to ' + nameOf(f)" (click)="open('undo', f)">Undo</button>
                      }
                    } @else {
                      @if (canGive() && f.name) {
                        <button type="button" class="btn small" [disabled]="sending()" [attr.aria-label]="'Hand out to ' + nameOf(f)" (click)="open('give', f)">Hand out</button>
                      }
                      @if (mayEdit()) {
                        <button type="button" class="rlink" [disabled]="sending()" [attr.aria-label]="'Take ' + nameOf(f) + ' off the list'" (click)="open('off', f)">Take off</button>
                      }
                    }
                  </span>
                </li>
              } @empty {
                <li class="none">{{ emptyWords() }}</li>
              }
            </ul>
            @if (shown().length > paged().length) {
              <button type="button" class="rlink more" (click)="limit.set(limit() + 20)">Show more: {{ num(paged().length) }} of {{ num(shown().length) }} families</button>
            }
          } @else {
            <p class="rhint">{{ d.list.families ? 'The families on this list live in other barangays than yours.' : 'No family yet.' }}</p>
          }
        </section>
        @switch (box()) {
          @case ('give') {
            <app-confirm-dialog [title]="'Hand out to ' + nameOf(row()!) + '?'" [confirmLabel]="mayGiveNow() ? (unsure() ? 'Send again' : 'Hand out') : ''" [cancelLabel]="mayGiveNow() ? 'Cancel' : 'Close'" [busy]="sending()" (confirm)="give()" (cancel)="close()">
              @if (counter(); as c) {
                @if (c.can_get_now) {
                  <p><b>{{ amount(c.quantity) }} of {{ d.list.item.label }}</b> for {{ people(c.members.length) }}, from {{ batchWords() }}.</p>
                  <label class="rfield">Who takes it?
                    <select name="rl-who" [disabled]="unsure() || sending()" [ngModel]="receiver()" (ngModelChange)="receiver.set($event)">
                      @for (m of c.members; track m.id) {
                        <option [value]="m.id">{{ m.name }}{{ m.is_head ? ' (head of the family)' : '' }}</option>
                      }
                    </select>
                  </label>
                } @else {
                  <p class="rnote warn" role="status">{{ cannotWords(c) }}</p>
                  @if (c.last_pack; as p) {
                    <p>Its last pack: {{ amount(p.quantity) }}, {{ day(p.date) }}.</p>
                  }
                }
              } @else if (!problem()) {
                <p role="status">Checking what this family can get now…</p>
              }
              @if (problem()) {
                <p class="rnote bad" role="alert">{{ problem() }} @if (!counter()) { <button type="button" class="rlink" (click)="readCounter()">Try again</button> }</p>
              }
            </app-confirm-dialog>
          }
          @case ('approve') {
            <app-confirm-dialog title="Approve this list?" confirmLabel="Approve" [busy]="sending()" (confirm)="approve()" (cancel)="close()">
              <p><b>{{ families(d.list.families) }}</b> may each get {{ amount(d.list.quantity) }} of {{ d.list.item.label }}{{ extra() ? ', and large families more' : '' }}. That is {{ total() }} in all.</p>
              <p>Every family is still checked at the counter: one that had its pack lately doesn’t get another one.</p>
              @if (problem()) {
                <p class="rnote bad" role="alert">{{ problem() }}</p>
              }
            </app-confirm-dialog>
          }
          @case ('discard') {
            <app-confirm-dialog title="Take this list away?" confirmLabel="Take away" [danger]="true" [busy]="sending()" (confirm)="discard()" (cancel)="close()">
              <p>Nothing was handed out from it. The families can stand on another list then.</p>
              @if (problem()) {
                <p class="rnote bad" role="alert">{{ problem() }}</p>
              }
            </app-confirm-dialog>
          }
          @case ('off') {
            <app-confirm-dialog [title]="'Take ' + nameOf(row()!) + ' off the list?'" confirmLabel="Take off" [busy]="sending()" (confirm)="takeOff()" (cancel)="close()">
              <p>This family gets nothing from this list then. You can add it again.</p>
              @if (problem()) {
                <p class="rnote bad" role="alert">{{ problem() }}</p>
              }
            </app-confirm-dialog>
          }
          @case ('undo') {
            <app-confirm-dialog [title]="'Undo the hand-out to ' + nameOf(row()!) + '?'" confirmLabel="Undo the hand-out" [danger]="true" [busy]="sending()" [disabled]="!undoReason().trim()" (confirm)="undo()" (cancel)="close()">
              <p>Only when the pack was not taken: {{ amount(row()!.handout?.quantity) }} goes back to the batch, and the family can get it again.</p>
              <label class="rfield">What went wrong?<span class="req-mark" aria-hidden="true">*</span>
                <input name="rl-undo" aria-required="true" maxlength="500" [ngModel]="undoReason()" (ngModelChange)="undoReason.set($event)" />
              </label>
              @if (problem()) {
                <p class="rnote bad" role="alert">{{ problem() }}</p>
              }
            </app-confirm-dialog>
          }
        }
      }
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      .rhead h2 { overflow-wrap: anywhere; }
      /* The facts share the strip's width, also on its last line. */
      .facts { margin: 0; display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-5); }
      .facts > div { flex: 1 1 11rem; display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
      .facts dt { font-size: var(--fs-xs); color: var(--muted); }
      .facts dd { margin: 0; font-size: var(--fs-sm); color: var(--ink); overflow-wrap: anywhere; }
      .find { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-2); }
      .find > .rfield { flex: 1 1 16rem; }
      .addbox { display: grid; gap: var(--s-3); padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); scroll-margin-top: var(--s-6); }
      .addbox b, .rows b, .hits b { font-weight: 500; color: var(--ink); }
      .rows, .hits { margin: 0; padding: 0; list-style: none; display: grid; }
      .rows > li { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(11rem, auto); align-items: center; gap: var(--s-1) var(--s-4); padding: var(--s-3) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
      .rows > li.none { display: block; color: var(--muted); }
      .who { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; color: var(--text); }
      .who small, .got small, .hits small { font-size: var(--fs-xs); color: var(--muted); }
      .qty { white-space: nowrap; color: var(--ink); }
      .act { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--s-2) var(--s-3); }
      .got { display: inline-flex; align-items: flex-start; gap: var(--s-1); color: var(--green); }
      .got app-icon { flex: none; margin-top: var(--s-0); }
      .got small { display: block; }
      .hits > li { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
      .hits small { display: block; }
      .more { justify-self: start; align-self: flex-start; }
      @media (max-width: 640px) {
        .rows > li { grid-template-columns: minmax(0, 1fr) auto; }
        .rows .act { grid-column: 1 / -1; justify-content: space-between; }
        .rows .act .btn { flex: 1 1 auto; justify-content: center; }
      }
    `,
  ],
})
export class ReliefListPage {
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly api = inject(ReliefListsApi);
  private readonly toasts = inject(Toasts);
  private readonly clock = inject(Clock);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly operations = OPERATIONS;
  protected readonly num = num;
  protected readonly day = (v: string) => fmtDate(v);
  protected readonly when = (v: string | null) => dayTime(v, this.clock.now());
  protected readonly people = (n: number) => `${num(n)} ${n === 1 ? 'person' : 'people'}`;
  protected readonly families = (n: number) => `${num(n)} ${n === 1 ? 'family' : 'families'}`;
  protected readonly shows = [
    { key: 'todo', label: 'Still to get it' },
    { key: 'got', label: 'Got their pack' },
    { key: 'all', label: 'All' },
  ] as const;

  private readonly id = signal('');
  readonly data = signal<ListData | null>(null);
  protected readonly at = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly missing = signal(false);
  protected readonly show = signal<'todo' | 'got' | 'all'>('todo');
  protected readonly find = signal('');
  protected readonly limit = signal(PAGE);
  /** What the last button did, when no toast says it: why a scan or a press led nowhere. */
  protected readonly done = signal('');
  protected readonly scanNote = signal('');
  protected readonly sending = signal(false);
  protected readonly problem = signal('');
  // The open window, and the family it is about.
  readonly box = signal<Box | null>(null);
  protected readonly row = signal<ReliefListFamily | null>(null);
  protected readonly counter = signal<ReliefListCounter | null>(null);
  protected readonly receiver = signal('');
  protected readonly undoReason = signal('');
  /** The last press got no clear answer: the very same hand-out is sent again under its own number. */
  protected readonly unsure = signal(false);
  private key = '';
  // The batch the packs come from: it stays for the next family.
  protected readonly batchId = signal('');
  protected readonly batchNote = signal('');
  // A family added by hand.
  protected readonly adding = signal(false);
  protected readonly q = signal('');
  protected readonly looking = signal(false);
  protected readonly found = signal<FoundFamily[] | null>(null);
  protected readonly nextFound = signal<string | null>(null);
  protected readonly chosen = signal<FoundFamily | null>(null);
  protected readonly reason = signal('');
  private epoch = 0;

  readonly typed = typedWork({
    read: () => ({ reason: this.reason(), undo: this.undoReason() }),
    ask: 'What you typed isn’t saved yet. Leave and lose it?',
  });

  protected readonly allowed = computed(
    () =>
      this.config.mode === 'api' &&
      !!this.access.signedIn() &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics'),
  );
  protected readonly whole = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  protected readonly back = computed(() => {
    const d = this.data();
    return d ? OPERATIONS + '/' + d.list.cycle_id : OPERATIONS;
  });
  protected readonly pill = computed(() => {
    const d = this.data();
    return !d || d.list.status === 'draft'
      ? { word: 'To approve', tone: 'tone-gold' }
      : d.stopped
        ? { word: 'Stopped', tone: 'tone-slate' }
        : d.list.given >= d.list.families
          ? { word: 'All handed out', tone: 'tone-green' }
          : { word: 'Handing out', tone: 'tone-blue' };
  });
  protected readonly stoppedWords = computed(() => {
    const s = this.data()?.stopped;
    return s && s !== 'NOT_APPROVED' ? STOPPED[s] : '';
  });
  protected readonly share = computed(() => {
    const l = this.data()?.list;
    return l?.families ? Math.floor((l.given / l.families) * 100) : 0;
  });
  protected readonly from = computed(() => {
    const d = this.data()!;
    const words = [
      ...(d.list.sources.includes('centers') ? ['evacuation centers'] : []),
      ...(d.list.sources.includes('damage') ? ['damage reports'] : []),
      ...(!d.list.sources.length || d.families.some((f) => f.source === 'hand') ? ['added by hand'] : []),
    ].join(', ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  });
  /** Large families get more than the usual amount. */
  protected readonly extra = computed(() => !!this.data()?.families.some((f) => Number(f.quantity) > Number(this.data()!.list.quantity)));
  protected readonly total = computed(() => {
    const d = this.data()!;
    return this.amount(d.families.reduce((n, f) => n + Number(f.quantity), 0).toFixed(d.list.unit.precision));
  });
  /** Nobody can hand out: what somebody needs for it, and where that is set. */
  protected readonly noHands = computed(
    () =>
      `Nobody can yet. The Super Admin can change it in Admin users: somebody needs “Distribute relief” under What they can do, and a warehouse with ${this.data()?.list.item.label ?? 'the item'} under Offices.`,
  );
  protected readonly usable = computed(() => this.data()?.batches.filter((b) => b.usable) ?? []);
  protected readonly canGive = computed(() => {
    const d = this.data();
    return !!d && d.can.hand_out && !d.stopped && this.usable().length > 0;
  });
  /** Adding and taking off: whoever makes lists while it is a draft, only who approves once it is approved. */
  protected readonly mayEdit = computed(() => {
    const d = this.data();
    return !!d && (d.list.status === 'draft' ? d.can.make : d.can.approve && !this.stoppedWords());
  });
  protected readonly mayGiveNow = computed(() => !!this.counter()?.can_get_now);
  protected readonly shown = computed(() => {
    const words = this.find().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length)
      return this.of('all').filter((f) => {
        const text = `${f.name ?? ''} ${f.head} ${f.barangay}`.toLowerCase();
        return words.every((w) => text.includes(w));
      });
    return this.of(this.data()?.list.status === 'approved' ? this.show() : 'all');
  });
  protected readonly paged = computed(() => this.shown().slice(0, this.limit()));

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((p) => {
        this.id.set(p.get('id') ?? '');
        this.data.set(null);
        this.box.set(null);
        this.endAdd();
        this.find.set('');
        if (this.allowed()) void this.load();
      });
  }

  // ------------------------------------------------------------------------------------------------------------- words
  protected amount(q: string | null | undefined) {
    return qtyUnit(q, this.data()?.list.unit.unit_code);
  }
  protected of(key: 'todo' | 'got' | 'all') {
    const all = this.data()?.families ?? [];
    return key === 'all' ? all : all.filter((f) => !!f.handout === (key === 'got'));
  }
  protected nameOf(f: ReliefListFamily) {
    return f.name ? `the ${f.name} family` : 'a family whose record was deleted';
  }
  protected about(f: ReliefListFamily) {
    return [f.head ? 'Head: ' + f.head : '', f.people ? this.people(f.people) : '', f.barangay].filter(Boolean).join(' · ');
  }
  protected source(f: ReliefListFamily) {
    return SOURCE_WORD[f.source] + (f.reason ? ': ' + f.reason : '');
  }
  protected emptyWords() {
    if (this.find().trim())
      return this.mayEdit()
        ? 'No family on this list matches. Add a family puts one on it.'
        : 'No family on this list matches. Whoever approves relief can add one.';
    return this.show() === 'got' ? 'No family got its pack yet.' : 'Every family on this list got its pack.';
  }
  protected cannotWords(c: ReliefListCounter) {
    return c.next_pack_date
      ? `This family had a pack lately. It can get the next one from ${fmtDate(c.next_pack_date)}.`
      : (WHY[c.reason ?? ''] ?? 'This family can’t get a pack now.');
  }
  protected batchWords() {
    const b = this.usable().find((x) => x.id === this.batchId());
    return b ? `batch ${b.label}, ${b.warehouse}` : 'the chosen batch';
  }

  // ------------------------------------------------------------------------------------------------------------ reading
  async load() {
    const epoch = ++this.epoch;
    if (!this.id()) return;
    this.busy.set(true);
    this.error.set('');
    this.missing.set(false);
    try {
      const d = await this.api.get(this.id());
      if (epoch === this.epoch) this.take(d);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (noSuchRecord(e)) {
        this.data.set(null);
        this.missing.set(true);
      } else this.error.set(describeError(e) + (this.data() ? shownFrom(this.at()) : ''));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** The list as the server has it now. A list that was taken away has no page any more. */
  private take(d: ListData) {
    this.epoch++;
    this.busy.set(false);
    this.error.set('');
    if (d.list.status === 'discarded') {
      this.data.set(null);
      this.missing.set(true);
      return;
    }
    const before = this.data()?.batches.find((b) => b.id === this.batchId());
    this.data.set(d);
    this.at.set(new Date().toISOString());
    const now = this.usable();
    if (now.some((b) => b.id === this.batchId())) return;
    this.batchId.set(now[0]?.id ?? '');
    this.batchNote.set(
      before && now[0]
        ? `Batch ${before.label} has too little left, so packs now come from batch ${now[0].label}, ${now[0].warehouse}.`
        : '',
    );
  }
  protected chooseBatch(id: string) {
    this.batchId.set(id);
    this.batchNote.set('');
  }
  protected typeFind(v: string) {
    this.find.set(v);
    this.limit.set(PAGE);
    this.scanNote.set('');
  }

  // ------------------------------------------------------------------------------------------------------- the windows
  protected open(box: Box, f: ReliefListFamily | null = null) {
    this.done.set('');
    this.scanNote.set('');
    this.problem.set('');
    this.undoReason.set('');
    this.row.set(f);
    this.counter.set(null);
    this.unsure.set(false);
    this.key = crypto.randomUUID();
    this.box.set(box);
    if (box === 'give') void this.readCounter();
  }
  protected close() {
    const again = this.unsure() || this.counter()?.can_get_now === false;
    this.box.set(null);
    this.problem.set('');
    this.undoReason.set('');
    this.typed.settled();
    // A hand-out without an answer may be saved all the same, and another counter may have served this family.
    if (again) void this.load();
  }
  protected async readCounter() {
    const f = this.row()!,
      key = this.key;
    this.problem.set('');
    try {
      const c = await this.api.counter(f.id);
      if (key !== this.key || !this.box()) return;
      this.counter.set(c);
      this.receiver.set((c.members.find((m) => m.is_head) ?? c.members[0])?.id ?? '');
    } catch (e) {
      if (key === this.key) this.problem.set(describeError(e));
    }
  }
  /** One change of the list: the window closes and the list is as the server has it. False when it was refused. */
  private async send(change: () => Promise<ListData>, after: string): Promise<boolean> {
    if (this.sending()) return false;
    this.sending.set(true);
    this.problem.set('');
    try {
      const d = await change();
      this.box.set(null);
      this.unsure.set(false);
      this.undoReason.set('');
      this.take(d);
      this.toasts.success(after);
      return true;
    } catch (e) {
      this.refused(e);
      return false;
    } finally {
      this.sending.set(false);
      this.typed.settled();
    }
  }
  private refused(e: unknown) {
    this.problem.set(describeError(e));
    // Somebody else changed it: what the page shows is read again behind the open window.
    if (e instanceof ApiError && e.status === 409) void this.load();
  }
  protected async give() {
    const f = this.row()!,
      body = { client_uuid: this.key, lot_id: this.batchId(), receiver_member_id: this.receiver() };
    if (this.sending() || !this.counter()?.can_get_now) return;
    this.sending.set(true);
    this.problem.set('');
    try {
      this.take(await this.api.handOut(f.id, body));
      this.box.set(null);
      this.unsure.set(false);
      this.toasts.success(`Handed out to ${this.nameOf(f)}: ${this.amount(this.counter()!.quantity)}.`);
      // The next family is searched right away.
      this.find.set('');
      this.limit.set(PAGE);
    } catch (e) {
      if (noAnswer(e)) {
        this.unsure.set(true);
        this.problem.set('No answer came back, so it may be saved already. Press Send again: this family never gets two packs from it.');
        return;
      }
      this.unsure.set(false);
      this.key = crypto.randomUUID();
      this.refused(e);
      // Its pack may have gone out at another counter, or the batch ran out: what the family can get is asked again.
      if (e instanceof ApiError && e.code !== 'RELIEF_LIST_BATCH' && e.status === 409) this.counter.set(null);
    } finally {
      this.sending.set(false);
    }
  }
  protected async approve() {
    const l = this.data()!.list;
    await this.send(() => this.api.approve(l.id, { expected_version: l.version, families: l.families }), `${l.name} is approved.`);
  }
  protected async discard() {
    const l = this.data()!.list;
    if (this.sending()) return;
    this.sending.set(true);
    this.problem.set('');
    try {
      await this.api.discard(l.id, l.version);
      this.typed.settled();
      this.toasts.success(`${l.name} was taken away.`);
      void this.router.navigateByUrl(OPERATIONS + '/' + l.cycle_id);
    } catch (e) {
      this.refused(e);
    } finally {
      this.sending.set(false);
    }
  }
  protected async takeOff() {
    const f = this.row()!;
    await this.send(() => this.api.remove(f.id, f.version), `Taken off the list: ${this.nameOf(f)}.`);
  }
  protected async undo() {
    const f = this.row()!;
    if (!f.handout || !this.undoReason().trim()) return;
    await this.send(
      () => this.api.undo(f.handout!.id, this.undoReason().trim()),
      `Undone. ${this.amount(f.handout.quantity)} is back in the batch.`,
    );
  }

  // -------------------------------------------------------------------------------------------------------- the scanner
  /** The family's QR for check-in names it at once; a Resident ID is looked up by the server. */
  protected async scanned(text: string) {
    this.scanNote.set('');
    this.done.set('');
    const code = parseFamilyRecordLocator(text, 'scan');
    if (code.ok) return this.pickFamily(code.family_id, 'This family');
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(text)) {
      this.scanNote.set('This QR isn’t a family’s QR for check-in or a Resident ID. Type the name instead.');
      return;
    }
    try {
      const r = await this.api.byIdCard(this.id(), text);
      this.pickFamily(r.family_id, `The ${r.family_name} family`);
    } catch (e) {
      this.scanNote.set(describeError(e));
    }
  }
  private pickFamily(familyId: string, who: string) {
    const f = this.data()?.families.find((x) => x.family_id === familyId);
    if (!f) {
      this.scanNote.set(
        who +
          ' isn’t on this list. ' +
          (this.mayEdit() ? 'Add it with Add a family.' : 'Whoever approves relief can add it, or it sends a request in the app.'),
      );
      return;
    }
    if (f.handout) this.scanNote.set(`${who} got its pack ${this.when(f.handout.at)}: ${f.handout.received_by} took it.`);
    else if (this.canGive()) this.open('give', f);
  }

  // ------------------------------------------------------------------------------------------------- adding by hand
  protected startAdd() {
    this.done.set('');
    this.problem.set('');
    this.adding.set(true);
    // A name that wasn't found on the list is most likely the one to add.
    this.q.set(this.find().trim());
    revealPart(this.host, this.injector, '#rl-add');
  }
  private endAdd() {
    this.adding.set(false);
    this.q.set('');
    this.found.set(null);
    this.nextFound.set(null);
    this.chosen.set(null);
    this.reason.set('');
    this.problem.set('');
  }
  protected stopAdd() {
    if (!this.typed.leave()) return;
    this.endAdd();
    this.typed.settled();
  }
  protected async search(on = false) {
    const q = this.q().trim();
    if (q.length < 2 || this.looking()) return;
    this.looking.set(true);
    this.problem.set('');
    try {
      const r = await this.api.search(this.id(), q, on ? (this.nextFound() ?? undefined) : undefined);
      this.found.set(on ? [...(this.found() ?? []), ...r.items] : r.items);
      this.nextFound.set(r.next_cursor);
    } catch (e) {
      this.problem.set(describeError(e));
      revealAlert(this.host, this.injector);
    } finally {
      this.looking.set(false);
    }
  }
  protected async add() {
    const c = this.chosen()!;
    if (!this.reason().trim()) {
      this.problem.set('Say why this family is on the list.');
      revealAlert(this.host, this.injector);
      return;
    }
    if (
      await this.send(
        () => this.api.addFamily(this.id(), { family_id: c.family_id, reason: this.reason().trim() }),
        `Added: the ${c.name} family.`,
      )
    ) {
      this.endAdd();
      this.typed.settled();
      this.show.set('todo');
    } else revealAlert(this.host, this.injector);
  }

  // ----------------------------------------------------------------------------------------------------------- on paper
  protected print() {
    const d = this.data()!;
    printSheet({
      title: d.list.name + ': ' + d.list.program.label,
      lines: [
        `Each family: ${this.amount(d.list.quantity)} of ${d.list.item.label}${this.extra() ? '; large families more, as on their line' : ''}`,
        `${num(d.list.given)} of ${this.families(d.list.families)} got their pack, as of ${this.when(this.at())}`,
        ...(d.list.status === 'draft' ? ['Not approved yet: nothing is handed out from this list'] : []),
      ],
      heads: ['No.', 'Family', 'Head of the family', 'People', 'Barangay', 'Gets', 'Name and signature of who takes it'],
      rows: d.families.map((f, i) => [
        i + 1,
        f.name ?? 'Record deleted',
        f.head,
        f.people || '',
        f.barangay,
        this.amount(f.quantity),
        f.handout ? `Got it ${this.when(f.handout.at)}, ${f.handout.received_by}` : '',
      ]),
      empty: 'No family on this list.',
      by: this.access.current().role,
      confidential: true,
    });
  }
}
