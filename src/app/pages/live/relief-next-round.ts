import { Component, DestroyRef, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { allDamageEvents, DamageApi, type DamageEvent } from '../../core/damage-api';
import { DisastersApi, PinnedDisasters, canReadDisasters, type Hazard } from '../../core/disasters-api';
import { eventChoice, openFirst, readDisasterRegister, type DisasterStates } from '../../core/disaster-states';
import { Clock } from '../../core/clock';
import { fmtDate } from '../../core/dates';
import {
  DisasterStart,
  blankDisasterStart,
  disasterStartBody,
  disasterStartErrors,
  firstDisasterStartError,
} from '../../core/disaster-start';
import { DisasterStartFields } from './disaster-start-fields';
import {
  ReliefApi,
  reliefStageC,
  type ReliefCycle,
  type ReliefCycleData,
  type ReliefOfficeOption,
  type ReliefReferenceCreate,
  type ReliefReferenceEdit,
} from '../../core/relief-api';
import { noAnswer } from '../../core/lost-answer';
import { PlanStock, fromSites, fromUnits, planError, planProblem, toSites, toUnits, type PlanRow } from '../../core/relief-plan';
import { unitFor } from '../../core/relief-qty';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { CurrentRound, canStartRound } from '../../core/relief-current-round';
import { reliefCatalogueShown, seesAllRelief } from '../../core/relief-catalogue-access';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { nextOperationCode, operationWord } from '../../core/relief-cycle-code';
import { checkedUntilItCloses } from '../../core/relief-check-again';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel, settleAllowance } from '../../core/relief-rule-model';
import { ruleFormForOperation } from '../../core/relief-rule-form';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { SavedCard } from '../saved-card';
import { BackLink } from '../back-link';
import { PageParts } from '../page-parts';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { ReliefPlanEditor } from './relief-plan-editor';
import { takesPlan } from './relief-operations';
import { ReliefUnfinished } from './relief-unfinished-note';
import { WhoCanNote } from './who-can';

type Kind = 'regular' | 'disaster';
/** One save of the operation as it was sent: a new one (no id yet), or a change to the one already made. */
type SentOperation = { form: string } & (
  { id: null; body: ReliefReferenceCreate<ReliefCycleData> } | { id: string; body: ReliefReferenceEdit<ReliefCycleData> }
);
/** What a start that stopped part way already made or sent; `form` is the form the operation was saved with. */
interface StartedOperation {
  event: { key: string; client_uuid: string; id: string | null } | null;
  sent: SentOperation | null;
  round: ReliefCycle | null;
  form: string;
}
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const manila = (t: number) => new Date(t + 8 * 3600_000);
/**
 * "Regular relief, Jan–Mar 2027" for a round opening now and lasting three months; "Regular relief from Dec 2026" for
 * one that stays open until it is closed (owner, 22 Dec 2026), when `closes` is null.
 */
export function regularRoundName(opens: number, closes: number | null) {
  const a = manila(opens);
  if (closes === null) return `Regular relief from ${MONTH[a.getUTCMonth()]} ${a.getUTCFullYear()}`;
  const b = manila(closes - 1000);
  const y = a.getUTCFullYear() === b.getUTCFullYear() ? ' ' + b.getUTCFullYear() : '';
  return `Regular relief, ${MONTH[a.getUTCMonth()]}${y ? '' : ' ' + a.getUTCFullYear()}–${MONTH[b.getUTCMonth()]}${y || ' ' + b.getUTCFullYear()}`;
}
/** "Typhoon Kristine relief, Dec 2026" (relief plan 5.10: one word, operation, and no "round" in its name). */
export function disasterRoundName(event: string, current: string, opens = Date.now(), earlier = 0) {
  const a = manila(opens),
    tail = ` relief, ${MONTH[a.getUTCMonth()]} ${a.getUTCFullYear()}`,
    // DR-1: a disaster's name may be 200 characters; the operation's name is kept within its own 200.
    name = (event.trim() ? event.trim().replace(/\s+relief$/i, '') : 'Typhoon').slice(0, 200 - tail.length - 5) + tail;
  // Matrix G G-DATA-12: a disaster's second operation is told apart from its first by its number, not "round" (plan 5.10).
  if (earlier > 0) return name + ' (' + (earlier + 1) + ')';
  return name === current ? name + ' (2)' : name;
}

/**
 * Owner (17 Dec 2026, "for even a beginner"): Start the next round. One question (regular or typhoon/disaster); the
 * name, code and dates fill in; one button makes the round and moves every relief program's rule to it (save, then
 * publish), so new requests go into it and every family can get one pack again.
 *
 * Relief plan 5.10 and 5.12 (owner's decision D1, 18 Dec 2026): this is now New relief operation, opened from Operations.
 * Families keep their allowance across operations, and packs approved earlier stay valid (plan 4.2), so the page counts
 * the families still to collect only to say their packs carry on. B2: it opens only for someone who can make an
 * operation and publish every program's rule.
 */
@Component({
  selector: 'app-relief-next-round',
  imports: [
    FormsModule,
    RouterLink,
    NgTemplateOutlet,
    WhoCanNote,
    Icon,
    SavedCard,
    ReliefTabs,
    BackLink,
    PageParts,
    ReliefPlanEditor,
    DisasterStartFields,
    ReliefUnfinished,
  ],
  template: `
    @if (canOpen()) {
      <app-relief-tabs scope="none" active="operations" sub="operations" desc="Start a relief operation in three steps." />
    }
    <header class="rhead">
      <a class="rlink" appBackLink="/sakuna/relief-and-logistics/operations" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Operations') }}</a>
      <h2>New relief operation</h2>
      <span class="lead">New requests go into it. Families keep their next pack date.</span>
    </header>
    @if (allowed() && !done() && !busy()) {
      <!-- Matrix S S7.11: a program left half moved by an earlier start is finished before another one starts. -->
      <app-relief-unfinished />
    }
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account to start a relief operation.</p>
    } @else if (!done() && current.rows()?.length === 0 && !current.complete()) {
      <div class="rnote warn" role="status">
        <p>The relief programs could not all be read, so a new operation can't be started yet.</p>
        <div class="racts"><button class="btn small" type="button" (click)="current.load(true)">Try again</button></div>
      </div>
    } @else if (!done() && current.rows() !== null && !mayStart()) {
      <p class="rnote" role="status">Starting a relief operation needs Manage relief catalogue and the right to publish the allowance of every relief program. Ask the Super Admin if you need it.</p>
    } @else if (programsHidden() && !done() && !busy()) {
      <!-- Found with an office head on staging (22 Dec 2026): programs exist, but this person can open none. 25 Dec 2026:
           they could still start an operation that no program joins, so nobody could send a request to it. -->
      <p class="rnote warn" role="status">You can’t open any relief program yet, so a new operation would get no requests. Ask the Super Admin.</p>
    } @else if (done(); as d) {
      @if (d.draft) {
        <app-saved-card
          [title]="'Draft saved: ' + d.name"
          sub="It takes no requests until it is started. Start it from Operations when you are ready."
          [facts]="[
            { label: 'Opens', value: day(d.opens) },
            { label: 'Goods from', value: d.plan || 'Chosen on hand-out day', highlight: true },
          ]"
        >
          <a class="btn primary" routerLink="/sakuna/relief-and-logistics/operations">Go to Operations</a>
          <a class="btn" [routerLink]="['/sakuna/relief-and-logistics/operations', d.id]">Open the draft</a>
        </app-saved-card>
      } @else {
      <app-saved-card
        [title]="(d.later ? 'Operation saved: ' : 'Operation started: ') + d.name"
        [sub]="d.later ? 'It takes requests from ' + day(d.opens) + ' on' + (d.programs ? '.' : ', once a program has its allowance.') : d.programs ? 'New requests go into it from now on.' : 'Requests go into it once a program has its allowance.'"
        [facts]="[
          { label: 'Opens', value: day(d.opens) },
          { label: 'Closes', value: openEnded({ opens_at: d.opens, closes_at: d.closes }) ? 'When you close it' : day(d.closes) },
          { label: 'Programs', value: d.programs || 'None yet', highlight: true },
        ]"
        [note]="
          d.programs
            ? 'The earlier operation is still open. Packs approved in it can still be handed out; close it in Operations when you are ready.'
            : ''
        "
      >
        @if (d.programs) {
          <!-- FI-32 (matrix G): the operation just started is one click away. -->
          <a class="btn primary" [routerLink]="['/sakuna/relief-and-logistics/operations', d.id]">Open it</a>
          <a class="btn" routerLink="/sakuna/relief-and-logistics/operations">Go to Operations</a>
          <a class="btn" routerLink="/sakuna/relief-and-logistics/needs">Go to Requests</a>
        } @else {
          <!-- 19 Dec 2026: the first operation on a new system; a program's allowance is set next, from the operation's own
               page (Add a program; owner, 22 Dec 2026: no Programs tab). -->
          <a class="btn primary" [routerLink]="['/sakuna/relief-and-logistics/operations', d.id]">Next: give a program its allowance</a>
          <a class="btn" routerLink="/sakuna/relief-and-logistics/operations">Go to Operations</a>
        }
      </app-saved-card>
      }
    } @else if (draftError()) {
      <!-- Matrix G N23.b: a draft link that can't be read says so, with the way back, never a blank form. -->
      <div class="rnote bad" role="alert">
        <p>{{ draftError() }}</p>
        <div class="racts">
          <a class="btn small primary" routerLink="/sakuna/relief-and-logistics/operations">Back to Operations</a>
          @if (draftRetry()) {
            <button class="btn small" type="button" (click)="retryDraft()">Try again</button>
          }
        </div>
      </div>
    } @else {
      @if (lookFailed()) {
        <div class="rnote bad" role="alert">
          <p>The relief operations already running couldn’t be read, so we can’t tell if this disaster has one. {{ lookFailed() }}</p>
          <div class="racts"><button type="button" class="btn small" (click)="lookAgain()">Try again</button></div>
        </div>
      } @else if (stageFailed()) {
        <div class="rnote bad" role="alert">
          <p>The relief operations couldn’t be read, so a new one can’t be planned yet. {{ stageFailed() }}</p>
          <div class="racts"><button type="button" class="btn small" (click)="detectStageC()">Try again</button></div>
        </div>
      } @else if (current.rows() === null || looking() || stageReading()) {
        <p class="rhint" role="status">Reading the current relief operation…</p>
      } @else {
        <!-- Relief stage C (21 Dec 2026): with the server's distribution plan, New operation is three steps: Details,
             Where goods come from, Review (save as a draft, or start). Without it the Details card starts the operation. -->
        <app-page-parts label="New operation steps" [wide]="true" [leave]="leave">
        <section class="rcard nr">
          <h2>Details</h2>
          @if (programs().length) {
            <p class="now">
              Now: <b>{{ programs()[0].label }}</b> · {{ day(programs()[0].opens_at) }} {{ openEnded(programs()[0]) ? 'until it is closed' : 'to ' + day(programs()[0].closes_at) }}
            </p>
          } @else {
            <!-- 19 Dec 2026: no relief program yet (a new system). The first operation is made here, then a program gets its
                 allowance on the operation's own page (Add a program). -->
            <p class="now">{{ ownOnly() ? 'No program you can see gives relief yet.' : 'No program gives relief yet.' }} Start an operation, then set what families get.</p>
            @if (offices(); as list) {
              <label class="rfield"
                >Office<span class="req-mark" aria-hidden="true">*</span><select name="round-office" aria-required="true" [ngModel]="office()" (ngModelChange)="office.set($event); touched.set(true)" [disabled]="busy()">
                  <option value="">Choose the office</option>
                  @for (o of list; track o.id) {
                    <option [value]="o.id">{{ o.name ?? 'An office with no name recorded' }}</option>
                  }
                </select></label
              >
              @if (!list.length) {
                <p class="rnote warn" role="status">No office is in your relief access yet. Ask the Super Admin to add one.</p>
              }
            } @else if (officesError()) {
              <p class="rnote bad" role="alert">{{ officesError() }}</p>
            } @else {
              <p class="rhint" role="status">Reading your relief offices…</p>
            }
          }
          <div class="field" role="radiogroup" aria-labelledby="kind-label">
            <span id="kind-label" class="flabel">What is the new operation for?</span>
            <div class="picks">
              <label class="pick" [class.on]="kind() === 'regular'">
                <input type="radio" name="round-kind" value="regular" [checked]="kind() === 'regular'" (change)="choose('regular')" />
                <b>Regular relief</b><span>For normal days. Lasts 3 months, or until you close it.</span>
              </label>
              <label class="pick" [class.on]="kind() === 'disaster'">
                <input type="radio" name="round-kind" value="disaster" [checked]="kind() === 'disaster'" (change)="choose('disaster')" />
                <b>Typhoon or other disaster</b><span>After a disaster. Open until you close it.</span>
              </label>
            </div>
          </div>
          @if (kind() === 'disaster') {
            <!-- 19 Dec 2026: a disaster operation belongs to a disaster recorded in Damage & needs (the server refuses one
                 without it). Choose a recorded one, or record a new one when the operation starts. -->
            @if (disasters(); as list) {
              @if (list.length) {
                <label class="rfield"
                  >Which disaster?<span class="req-mark" aria-hidden="true">*</span><select name="round-disaster" aria-required="true" [ngModel]="disaster()" (ngModelChange)="setDisaster($event)" [disabled]="busy()">
                    <option value="">Choose the disaster</option>
                    @for (e of list; track e.id) {
                      <option [value]="e.id">{{ choiceOf(e) }} · {{ day(e.started_on) }}</option>
                    }
                    @if (canRecordDisaster()) {
                      <option value="new">A new disaster</option>
                    }
                  </select></label
                >
              }
              @if (newDisaster()) {
                @if (canRecordDisaster()) {
                  <!-- DR-1 (24 Dec 2026): the same "Start a disaster" fields as the Disasters page and Damage & needs: Name,
                       Kind (required, nothing chosen first), Signal level for a typhoon or storm surge, and Started on. -->
                  <div class="rkl">
                    <app-disaster-start-fields prefix="rn" [value]="newEvent()" (valueChange)="setNewEvent($event)" [tried]="eventTried()" [disabled]="busy()" />
                  </div>
                } @else {
                  <app-who-can tab="sakuna" item="Reports & executive" action="Manage disasters" lead="No disaster is recorded yet. Ask somebody who can record it, then choose it here." verb="record it, on the Disasters page" orElse="the MDRRMO head or a Super Admin" />
                }
              } @else if (!canRecordDisaster()) {
                <p class="rhint">Not in the list? The MDRRMO head, or somebody else who manages disasters, records it on the Disasters page.</p>
              }
            } @else if (disastersError()) {
              <div class="rnote bad" role="alert">
                <p>{{ disastersError() }}</p>
                @if (canOpenDamage()) {
                  <div class="racts">
                    <button class="btn small" type="button" (click)="readDisasters()">Try again</button>
                    <a class="btn small" routerLink="/sakuna/damage-and-needs">Open Damage &amp; needs</a>
                  </div>
                }
              </div>
            } @else {
              <p class="rhint" role="status">Reading the recorded disasters…</p>
            }
          }
          @if (kind()) {
            <label class="rfield">Name of the new operation<span class="req-mark" aria-hidden="true">*</span><input name="round-name" maxlength="200" required aria-required="true" [ngModel]="name()" (ngModelChange)="name.set($event)" /></label>
            <div class="rgrid2">
              <label class="rfield"
                >Opens<span class="req-mark" aria-hidden="true">*</span><input name="round-opens" type="datetime-local" step="60" required aria-required="true" [ngModel]="local(opens())" (ngModelChange)="setTime('opens', $event)"
              /></label>
              @if (kind() === 'regular') {
                <!-- Owner, 22 Dec 2026: a regular operation closes on a date (3 months by default) or stays open until it is
                     closed, as a disaster's does. The choice sits on the label's line, so both fields stay one height. -->
                <div class="rfield">
                  <div class="ends">
                    <label id="closes-label" for="round-closes">Closes@if (!endless()) {<span class="req-mark" aria-hidden="true">*</span>}</label>
                    <span class="sp"></span>
                    <span class="endpick" role="radiogroup" aria-labelledby="closes-label">
                      <label><input type="radio" name="round-ends" value="date" [checked]="!endless()" [disabled]="busy()" (change)="setEndless(false)" />On a date</label>
                      <label><input type="radio" name="round-ends" value="open" [checked]="endless()" [disabled]="busy()" (change)="setEndless(true)" />When you close it</label>
                    </span>
                  </div>
                  @if (!endless()) {
                    <input id="round-closes" name="round-closes" type="datetime-local" step="60" required aria-required="true" aria-labelledby="closes-label" [ngModel]="local(closes())" (ngModelChange)="setTime('closes', $event)" />
                  } @else {
                    <p class="endless">Stays open until you close it.</p>
                  }
                </div>
              } @else {
                <div class="rfield"><span>Closes</span><p class="endless">When you close it.</p></div>
              }
            </div>
            @if (programs().length) {
              <!-- Ella (22 Dec 2026): staff choose which programs move. All start ticked; an unticked one keeps its operation. -->
              <div class="field" role="group" aria-labelledby="move-label">
                <span id="move-label" class="flabel">Programs that move to it</span>
                <div class="picks">
                  @for (p of programs(); track p.program.key) {
                    <label class="pick" [class.on]="!left().has(p.program.key)">
                      <input
                        type="checkbox"
                        [attr.name]="'move-' + p.program.key"
                        [checked]="!left().has(p.program.key)"
                        [disabled]="busy()"
                        (change)="toggleProgram(p.program.key, $any($event.target).checked)"
                      />
                      <b>{{ p.program.label }}</b><span>Now in {{ p.label }}</span>
                    </label>
                  }
                </div>
                <p class="rhint">Ticked programs take new requests in the new operation.</p>
                @if (draftOf()) {
                  <p class="rhint">A saved draft doesn’t remember what you unticked: untick again the programs that stay where they are.</p>
                }
              </div>
            }
            @if (moving().length) {
              <p class="rnote info" role="note">
                @if (waitingPacks() === null) {
                  Counting the families approved in {{ programNames() }} who have not collected…
                } @else if (waitingPacks()! < 0) {
                  The families still to collect could not be counted.
                } @else if (waitingPacks() === 0) {
                  No approved pack in {{ programNames() }} is left to collect.
                } @else {
                  <b>{{ waitingPacks() }}{{ waitingMore() ? '+' : '' }} {{ waitingPacks() === 1 ? 'family is' : 'families are' }}</b> approved in {{ programNames() }} and
                  {{ waitingPacks() === 1 ? 'has' : 'have' }} not collected.
                }
                <!-- Review run 3 (19 Dec 2026): said only when a family may still be waiting to collect. -->
                @if (waitingPacks() !== 0) {
                  Their packs stay valid after the new operation starts: hand them out as usual.
                }
              </p>
            }
            @if (problem()) {
              <p class="rnote warn" role="status">{{ problem() }}</p>
            }
            @if (!stageC()) {
              <ng-container *ngTemplateOutlet="outcome" />
              <div class="racts rfoot">
                <span class="sp"></span>
                <button class="btn primary" type="button" [disabled]="!!problem() || busy()" (click)="askStart()">Start the operation</button>
              </div>
            }
          }
        </section>
        @if (stageC() && kind()) {
          <section class="rcard nr">
            <h2>Where goods come from</h2>
            <app-relief-plan-editor [stock]="plan" [office]="officeId()" [(rows)]="rows" [disabled]="busy()" />
            @if (rows().length && planProblem()) {
              <p class="rnote warn" role="status">{{ planProblem() }}</p>
            }
          </section>
          <section class="rcard nr">
            <h2>Review</h2>
            <dl class="rev">
              <dt>Name</dt><dd>{{ name() || 'Not given yet' }}</dd>
              <dt>Kind</dt><dd>{{ kind() === 'disaster' ? 'Typhoon or other disaster' + (disasterName() ? ': ' + disasterName() : '') : 'Regular relief' }}</dd>
              <dt>Dates</dt><dd>{{ day(opens()) }} {{ untilClosed() ? 'until it is closed' : 'to ' + day(closes()) }}</dd>
              <dt>Programs</dt><dd>{{ programNames() || (programs().length ? 'None ticked: each program stays in its operation' : 'None yet: give a program its allowance after it starts') }}</dd>
              <dt>Goods from</dt>
              <dd>
                @if (planLines().length) {
                  <ul class="plines">
                    @for (l of planLines(); track l) {
                      <li>{{ l }}</li>
                    }
                  </ul>
                } @else {
                  No plan: staff choose the warehouse on hand-out day.
                }
              </dd>
            </dl>
            <p class="rhint">A draft takes no requests until you start it.</p>
            @if (problem() || planProblem()) {
              <!-- Matrix G J31: Details' own line is not said a second time here; this one names its step. -->
              <p class="rnote warn" role="status">{{ problem() ? 'In Details: ' + problem() : planProblem() }}</p>
            }
            <ng-container *ngTemplateOutlet="outcome" />
          </section>
        }
        <!-- One node in its own @if, so it is projected into the pager slot (NG8011). -->
        @if (stageC() && kind()) {
          <span pagerLast class="racts">
            <button class="btn" type="button" [disabled]="!!problem() || !!planProblem() || busy()" (click)="start(true)">Save as a draft</button>
            <button class="btn primary" type="button" [disabled]="!!problem() || !!planProblem() || busy()" (click)="askStart()">Start the operation</button>
          </span>
        }
        </app-page-parts>
      }
    }
    <ng-template #outcome>
      <!-- Matrix G G3.6: starting it moves programs out of the operation giving them now, so it asks first, naming it. -->
      @if (confirming() && !busy()) {
        <div class="rnote warn" role="alert">
          <p><b>Start {{ name().trim() || 'the new operation' }}?</b></p>
          <ul class="plines">
            @for (m of moveWords(); track m) {
              <li>{{ m }}</li>
            }
          </ul>
          <p>Families approved there can still collect their packs.</p>
          <div class="racts">
            <button class="btn primary" type="button" (click)="confirmStart()">Start it and move them</button>
            <button class="btn" type="button" (click)="confirming.set(false)">Not yet</button>
          </div>
        </div>
      }
      @if (error()) {
        <div class="rnote bad" role="alert">
          <p>{{ error() }}</p>
          @if (suggestDamage() && canOpenDamage()) {
            <div class="racts"><a class="btn small" routerLink="/sakuna/damage-and-needs">Open Damage &amp; needs</a></div>
          }
        </div>
      }
      @if (busy()) {
        <!-- Matrix S S7.11: leaving before the last tick left a program half moved, so the page says to stay. -->
        <p class="rnote warn" role="status"><b>Stay on this page until every step has a tick.</b> Leaving now can leave a program half moved.</p>
        <ul class="progress" role="status">
          @for (s of progress(); track s.label) {
            <li [class.ok]="s.done"><app-icon [name]="s.done ? 'tick' : 'clock'" [size]="14" />{{ s.label }}</li>
          }
        </ul>
      }
    </ng-template>
  `,
  styles: [
    RELIEF_STYLES,
    `.rkl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-3)}.nr{display:flex;flex-direction:column;gap:var(--s-3)}.now{margin:0;color:var(--text)}.now b{color:var(--ink)}
    .flabel{font-weight:500;color:var(--ink)}.picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(16rem,1fr));gap:var(--s-2);margin-top:var(--s-2)}
    .pick{display:grid;grid-template-columns:auto 1fr;gap:var(--s-0) var(--s-2);padding:var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--white);cursor:pointer}
    .pick input{grid-row:span 2;margin-top:var(--s-0)}.pick b{font-weight:500;color:var(--ink)}.pick span{grid-column:2;color:var(--muted);font-size:var(--fs-sm)}
    .pick.on{border-color:var(--brand);background:var(--brand-50);box-shadow:inset 3px 0 0 var(--brand)}
    .progress{list-style:none;margin:0;padding:0;display:grid;gap:var(--s-1);font-size:var(--fs-sm);color:var(--muted)}
    .progress li{display:flex;align-items:center;gap:var(--s-2)}.progress li.ok{color:var(--brand-700)}
    .nr h2{margin:0}
    .rev{display:grid;grid-template-columns:max-content 1fr;gap:var(--s-2) var(--s-4);margin:0}.rev dt{color:var(--muted)}.rev dd{margin:0;color:var(--ink)}
    .plines{margin:0;padding-left:var(--s-4);display:grid;gap:var(--s-1)}
    .ends{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-1) var(--s-2)}.ends .sp{flex:1 1 auto}
    .endpick{display:inline-flex;flex-wrap:wrap;gap:var(--s-1) var(--s-3)}.endpick label{display:inline-flex;align-items:center;gap:var(--s-1);cursor:pointer}.endpick input{width:auto;min-height:0;margin:0;padding:0}
    .endless{display:flex;align-items:center;min-height:var(--ctl);margin:0;color:var(--muted);font-size:var(--fs-sm)}`,
  ],
})
export class ReliefNextRoundPage {
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly config = inject(API_CONFIG);
  private readonly clock = inject(Clock);
  readonly current = inject(CurrentRound);
  private readonly relief = inject(ReliefApi);
  private readonly operations = inject(ReliefOperationsApi);
  private readonly intakes = inject(ReliefIntakeApi);
  private readonly damage = inject(DamageApi);
  private readonly register = inject(DisastersApi);
  private readonly pinned = inject(PinnedDisasters);
  /** Families approved (or with stock reserved) and not yet collected; null while counting, -1 when it can't be read. */
  readonly waitingPacks = signal<number | null>(null);
  readonly waitingMore = signal(false);
  /** Plan B2: Manage relief catalogue and the right to publish every program's rule. */
  readonly mayStart = computed(() =>
    canStartRound(reliefCatalogueShown(this.access, this.config), this.current.rows(), this.current.complete()),
  );
  /** D2 (25 Dec 2026): only the Super Admin is sent every relief program. */
  protected readonly ownOnly = computed(() => !seesAllRelief(this.access));
  protected readonly day = fmtDate;
  protected openEnded(r: { opens_at: string; closes_at: string }) {
    return Date.parse(r.closes_at) - Date.parse(r.opens_at) > 200 * 86400_000;
  }
  /** Review run 3 (19 Dec 2026): to the minute, as the field steps; never seconds. */
  protected readonly local = (v: string) => (v ? reliefLocalTime(v).slice(0, 16) : '');
  readonly kind = signal<Kind | ''>('');
  /** DR-1: the new disaster, asked with the shared "Start a disaster" fields; no kind is chosen until staff choose. */
  readonly newEvent = signal<DisasterStart>(blankDisasterStart(this.serverClock.today(this.clock.now())));
  /** The new disaster's name, for the operation's name and the Review step. */
  readonly event = computed(() => this.newEvent().name);
  /** Each missing field of the new disaster says what to fix once something was typed or Start was pressed. */
  readonly eventTried = signal(false);
  readonly name = signal('');
  readonly opens = signal('');
  readonly closes = signal('');
  /** A regular operation that stays open until it is closed (owner, 22 Dec 2026); a disaster's always does. */
  readonly endless = signal(false);
  /** The operation has no end date: a disaster, or a regular one left open until it is closed. */
  readonly untilClosed = computed(() => this.kind() === 'disaster' || (this.kind() === 'regular' && this.endless()));
  readonly busy = signal(false);
  readonly error = signal('');
  readonly progress = signal<{ label: string; done: boolean }[]>([]);
  readonly done = signal<{
    id: string;
    name: string;
    kind: Kind;
    opens: string;
    closes: string;
    programs: string;
    draft: boolean;
    /** It opens on a later day, so nothing is running yet. */
    later: boolean;
    plan: string;
  } | null>(null);
  /** Relief stage C: the server keeps drafts and a distribution plan (its operations carry `draft`). */
  readonly stageC = signal(false);
  /** The plan as typed, one row per barangay and item. */
  readonly rows = signal<PlanRow[]>([]);
  readonly plan = new PlanStock(inject(ReliefStockApi), inject(ReliefApi));
  /** A draft opened to finish (Operations › Finish and start: `?draft=<id>`); null for a new operation. */
  readonly draftOf = signal<ReliefCycle | null>(null);
  /** Why the draft named in the address could not be opened (matrix G N23.b); '' when it opened or none was named. */
  readonly draftError = signal('');
  /** The read failed for a reason a second try may fix (not a wrong or used link). */
  readonly draftRetry = signal(false);
  /** Each disaster's state, for marking ended ones in Which disaster? (empty when the register can't be read). */
  readonly disasterStates = signal<DisasterStates>(new Map());
  /** Matrix S S7.14: each recorded disaster's hazard, for the first word of its operation's code. */
  private readonly disasterHazards = signal<ReadonlyMap<string, Hazard>>(new Map());
  /** Earlier operations per disaster, so a second operation's name is told apart from the first. */
  private readonly opsPerEvent = signal<ReadonlyMap<string, number>>(new Map());
  /** The disaster the address asked for (`?event=`, FI-32), chosen once the disasters are read. */
  private wantEvent = '';
  /** True while Start waits for the person to confirm the programs that move (G3.6). */
  readonly confirming = signal(false);
  /** What Start moves, by the operation each program leaves: "Typhoon Ben Relief stops taking requests for Food". */
  readonly moveWords = computed(() => {
    const by = new Map<string, string[]>();
    for (const p of this.moving()) {
      if (p.cycleId === this.draftOf()?.id) continue;
      by.set(p.label, [...(by.get(p.label) ?? []), p.program.label]);
    }
    return [...by].map(([op, names]) => `${op} stops taking new requests for ${names.join(', ')}: they go into the new operation.`);
  });
  /**
   * Review (25 Dec 2026): what the page filled in by itself, as it was: a draft's name and plan (`?draft=`). The name made
   * from the kind and disaster is `autoName`.
   */
  private readonly filled = signal({ name: '', rows: '[]' });
  /** The person changed a choice: the kind, disaster, dates, office, new disaster or programs (not what fills in by itself). */
  protected readonly touched = signal(false);
  /**
   * End-to-end run (22 Dec 2026): a reload mid-step lost the name and plan with no word. Once something is chosen or typed,
   * a reload or closing the tab asks first (as Add resident does); after the operation is made nothing is lost. Review
   * (25 Dec 2026): only what the person changed counts, not a saved draft opened (`?draft=`) or the name filled in from a
   * disaster's link (`?event=`).
   */
  readonly unsaved = computed(() => {
    if (this.done()) return false;
    const name = this.name().trim(),
      f = this.filled();
    return this.touched() || (name !== f.name.trim() && name !== this.autoName().trim()) || JSON.stringify(this.rows()) !== f.rows;
  });
  @HostListener('window:beforeunload', ['$event']) protected unload(e: BeforeUnloadEvent) {
    if (this.unsaved() || this.busy()) e.preventDefault();
  }
  /**
   * Matrix S S7.11 (25 Dec 2026): leaving while Start still runs left a program's allowance saved and not published, so
   * the new operation took no requests. Leaving inside the portal asks first (the route's canDeactivate), as a reload does.
   */
  leavePage(): boolean {
    if (this.busy()) {
      const step = this.progress().find((s) => !s.done)?.label ?? '';
      return confirm(
        'Starting ' +
          (this.name().trim() || 'the new operation') +
          ' isn’t finished' +
          (step ? ' (still to do: ' + step + ')' : '') +
          '. If you leave now, a program can be left half moved and take no requests. Leave anyway?',
      );
    }
    if (this.started?.round && !this.done())
      return confirm(
        this.started.round.name +
          ' was made, but moving its programs didn’t finish. Press Start the operation again to carry on, or finish the move from Operations. Leave anyway?',
      );
    if (this.started?.sent && !this.done())
      return confirm(
        'It isn’t clear whether ' +
          (this.name().trim() || 'the new operation') +
          ' was made. Press the button again to check: it never makes a second one. Leave anyway?',
      );
    if (!this.unsaved()) return true;
    const draft = this.draftOf();
    return confirm(
      draft
        ? 'Your changes to ' + draft.name + ' aren’t saved. Leave this page and discard them?'
        : 'The new operation isn’t started or saved. Leave this page and discard it?',
    );
  }
  /** With no relief program yet, the first operation's office is chosen here (null while the offices are read). */
  readonly offices = signal<ReliefOfficeOption[] | null>(null);
  /**
   * This person can open no relief program: not assigned to one, or without View and Approve on it in Tulong. The programs
   * list leaves those out, so "No program gives relief yet" would mislead. The same test as New operation on Operations
   * (25 Dec 2026: only the assignments were looked at, so someone assigned with no Tulong rights got the form). A program
   * that gives nothing yet counts as one they can open, so a new system stops nobody.
   */
  readonly programsHidden = computed(
    () => this.ownOnly() && this.current.complete() && !this.programs().length && !this.current.summaries().length,
  );
  readonly officesError = signal('');
  readonly office = signal('');
  /** The recorded disasters (damage events), newest first; null until read, when the disaster kind is chosen. */
  readonly disasters = signal<DamageEvent[] | null>(null);
  readonly disastersError = signal('');
  /** The chosen disaster's id, 'new' for a disaster recorded when the operation starts, or '' before a choice. */
  readonly disaster = signal('');
  /** An error about recording or reading a disaster: Damage & needs is offered beside it. */
  readonly suggestDamage = signal(false);
  private readingDisasters = false;
  /** Damage & needs opens for this person: the same check as its own pages. */
  readonly canOpenDamage = computed(() => {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'damage-and-needs') && can(p, 'sakuna', 'Damage & needs', 'View');
  });
  /** The server records a disaster for Consolidate assessments with the whole municipality (as Damage & needs shows it). */
  readonly canRecordDisaster = computed(() => {
    const p = this.access.current();
    return this.canOpenDamage() && (p.superAdmin || p.scope === 'lgu') && can(p, 'sakuna', 'Damage & needs', 'Consolidate assessments');
  });
  /** The operation's disaster is recorded when it starts: chosen as new, or none is recorded yet. */
  readonly newDisaster = computed(() => this.kind() === 'disaster' && (this.disaster() === 'new' || this.disasters()?.length === 0));
  private readonly autoName = signal('');
  readonly programs = computed(() => this.current.rows() ?? []);
  /** Programs staff unticked (Ella, 22 Dec 2026): they keep their operation. Every program starts ticked. */
  readonly left = signal<ReadonlySet<string>>(new Set());
  /** The programs that move to the new operation when it starts. */
  readonly moving = computed(() => this.programs().filter((p) => !this.left().has(p.program.key)));
  /** The office the operation belongs to: the draft's, the relief programs', or the one chosen for a first operation. */
  readonly officeId = computed(() => this.draftOf()?.office_id ?? (this.programs().length ? this.programs()[0]!.office_id : this.office()));
  readonly planProblem = computed(() => (this.stageC() ? planProblem(this.rows(), this.plan.giveable(), this.plan.look()) : ''));
  /** The plan in words for Review: "Tawad: 150 pack of Family food pack from Municipal Relief Warehouse, 22 Dec". */
  readonly planLines = computed(() => {
    const look = this.plan.look();
    return this.rows().map((r) => {
      const item = look.items.find((i) => i.id === r.item_id),
        q = item ? toUnits(r.planned_quantity, item.precision) : null,
        days =
          r.from && r.to && r.to !== r.from
            ? `, ${this.day(r.from)} to ${this.day(r.to)}`
            : r.from || r.to
              ? ', ' + this.day(r.from || r.to)
              : '';
      return (
        `${look.barangays.find((b) => b.id === r.barangay_id)?.name ?? 'A barangay'}: ${q !== null && item ? fromUnits(q, item.precision) : r.planned_quantity || '?'} ${unitFor(q !== null && item ? fromUnits(q, item.precision) : r.planned_quantity, item?.unit_code)} of ${item?.name ?? 'an item'} ` +
        `from ${look.warehouses.find((w) => w.id === r.warehouse_id)?.name ?? 'a warehouse'}${days}`
      ).replace(/\s+/g, ' ');
    });
  });
  /** Next is held on a step with something missing; its message is already on the step. Back is never held. */
  readonly leave = async (forward: boolean, from: string) =>
    !forward || !((from.startsWith('Details') && this.problem()) || (from.startsWith('Where goods') && this.planProblem()));
  readonly programNames = computed(() =>
    this.moving()
      .map((p) => p.program.label)
      .join(', '),
  );
  readonly problem = computed(() => {
    const o = Date.parse(this.opens()),
      c = Date.parse(this.closes());
    if (!this.programs().length && !this.office()) return 'Choose the office the operation belongs to.';
    if (this.kind() === 'disaster') {
      if (!this.newDisaster()) {
        if (!this.disasters()?.some((e) => e.id === this.disaster())) return 'Choose which disaster the operation is for.';
      } else if (!this.canRecordDisaster()) return 'Choose which disaster the operation is for.';
      else {
        const e = disasterStartErrors(this.newEvent(), this.serverClock.today(this.clock.now())),
          first = firstDisasterStartError(e);
        if (first) return e[first];
      }
    }
    if (!this.name().trim()) return 'Give the operation a name.';
    if (!Number.isFinite(o)) return 'Choose when the operation opens.';
    if (!Number.isFinite(c) || c <= o) return 'The operation must close after it opens.';
    if (c <= this.serverClock.near(this.clock.now())) return 'The operation must close in the future.';
    return '';
  });
  canOpen() {
    return (
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  allowed() {
    const a = this.access;
    return this.config.mode === 'api' && !!a.signedIn() && a.signedIn()?.id === a.current().id && !a.viewingAs() && this.canOpen();
  }
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly router = inject(Router);
  private gone = false;
  /** Looking for an operation already running for the disaster the address names. */
  readonly looking = signal(false);
  /** Why it couldn't be read: a new operation is not offered then, for it would take the programs out of the one running. */
  readonly lookFailed = signal('');
  /** The disaster whose running operation is looked for (`wantEvent` is let go once the disasters are read). */
  private lookFor = '';
  protected lookAgain() {
    if (this.stageFailed()) void this.detectStageC();
    void this.toRunning(this.lookFor);
  }
  /**
   * R6 (25 Dec 2026): "Plan relief for these needs" (`?event=…&plan=1`) opens the plan of the operation already running
   * for the disaster; a second operation would take the programs out of it. With none, a new operation is started.
   */
  private async toRunning(event: string) {
    this.lookFor = event;
    this.looking.set(true);
    this.lookFailed.set('');
    let running: ReliefCycle | undefined;
    try {
      let cursor: string | undefined;
      const all: ReliefCycle[] = [];
      for (let i = 0; i < 4; i++) {
        const page = await this.relief.cycles({ cursor, limit: 50 });
        all.push(...page.items);
        cursor = page.next_cursor ?? undefined;
        if (!cursor) break;
      }
      running = all.filter((c) => c.event_id === event && takesPlan(c)).sort((a, b) => b.opens_at.localeCompare(a.opens_at))[0];
    } catch (e) {
      if (this.gone) return;
      this.looking.set(false);
      return this.lookFailed.set(describeError(e));
    }
    // Left while it was looking: stay where the person went.
    if (this.gone) return;
    if (running)
      return void this.router.navigate(['/sakuna/relief-and-logistics/operations', running.id], {
        queryParams: { plan: 1 },
        replaceUrl: true,
      });
    this.looking.set(false);
    this.choose('disaster', true);
  }
  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
    effect(() => {
      if (this.allowed()) untracked(() => void this.current.load());
    });
    effect(() => {
      if (!this.allowed()) return;
      untracked(() => {
        const q = this.route?.snapshot.queryParamMap,
          draft = q?.get('draft');
        void (draft ? this.openDraft(draft) : this.detectStageC());
        // FI-32 (matrix G): from a disaster's operations or its damage summary, the new operation starts on that disaster.
        if (!draft && !this.kind() && (q?.get('kind') === 'disaster' || q?.get('event'))) {
          this.wantEvent = q?.get('event') ?? '';
          if (q?.get('plan') && this.wantEvent) void this.toRunning(this.wantEvent);
          else this.choose('disaster', true);
        }
      });
    });
    effect(() => {
      const office = this.officeId();
      if (this.stageC() && this.kind() && office) untracked(() => void this.plan.load(office));
    });
    effect(() => {
      const rows = this.current.rows();
      if (!this.allowed() || !this.mayStart() || !rows) return;
      untracked(() => void (rows.length ? this.countWaiting() : this.readOffices()));
    });
  }
  /** Relief stage C is on when the server's operations carry `draft`; an older server keeps the one-card form. */
  protected async detectStageC() {
    this.stageFailed.set('');
    this.stageReading.set(true);
    try {
      this.stageC.set(reliefStageC((await this.relief.cycles({ limit: 1 })).items));
    } catch (e) {
      this.stageC.set(false);
      if (!(e instanceof ApiError && [401, 403, 404].includes(e.status))) this.stageFailed.set(describeError(e));
    } finally {
      this.stageReading.set(false);
    }
  }
  /**
   * 30 Dec 2026: one failed read turned the three steps into the one-card form of an older server, so an operation could
   * be started without its step "Where goods come from". Now it says so, with Try again.
   */
  protected readonly stageFailed = signal('');
  /** Until it is known, neither form is shown: the short one could be filled in and sent on a slow line. */
  protected readonly stageReading = signal(false);
  /** Finish a draft: its details and plan fill the steps; Save or Start edits it rather than making a new one. */
  private async openDraft(id: string) {
    try {
      this.draftError.set('');
      this.draftRetry.set(false);
      const c = await this.relief.cycle(id);
      if (!c.draft || c.closed_at) {
        this.draftError.set('This operation is no longer a draft: it was started or closed. Open it from Operations.');
        return void this.detectStageC();
      }
      this.draftOf.set(c);
      this.stageC.set(true);
      const kind: Kind = c.kind === 'disaster' || c.event_id ? 'disaster' : 'regular';
      this.kind.set(kind);
      this.name.set(c.name);
      this.opens.set(c.opens_at);
      this.closes.set(c.closes_at);
      this.endless.set(kind === 'regular' && this.openEnded(c));
      if (!this.programs().length) this.office.set(c.office_id);
      this.rows.set(fromSites(c.sites));
      // Saved as it is: leaving it unchanged asks nothing.
      this.filled.set({ name: c.name, rows: JSON.stringify(this.rows()) });
      if (kind === 'disaster') {
        this.disaster.set(c.event_id ?? '');
        void this.readDisasters();
      }
    } catch (e) {
      const gone = e instanceof ApiError && [400, 403, 404, 422].includes(e.status);
      this.draftRetry.set(!gone);
      this.draftError.set(
        gone
          ? 'That draft isn’t here. It may have been started or removed, or the link may be wrong.'
          : 'The draft could not be read. ' + describeError(e),
      );
    }
  }
  retryDraft() {
    const id = this.route?.snapshot.queryParamMap.get('draft');
    if (id) void this.openDraft(id);
  }
  /** "Typhoon Carina (ended)" in Which disaster? (matrix G). */
  choiceOf(e: DamageEvent) {
    return eventChoice(e, this.disasterStates());
  }
  /** Start the operation: when it moves programs out of another operation, it asks first (G3.6). */
  askStart() {
    if (this.busy() || this.problem() || this.planProblem()) return;
    if (this.moveWords().length) this.confirming.set(true);
    else void this.start();
  }
  confirmStart() {
    this.confirming.set(false);
    void this.start();
  }
  /** The offices the first operation can belong to; the only one is chosen already. */
  private async readOffices() {
    this.officesError.set('');
    try {
      const list = await this.relief.officeChoices();
      this.offices.set(list);
      if (list.length === 1 && !this.office()) this.office.set(list[0]!.id);
    } catch (e) {
      this.officesError.set('Your relief offices could not be read. ' + describeError(e as never));
    }
  }
  /**
   * Counts the approved requests not yet collected in the programs that move, up to ten pages of 20 in all ("200+"
   * past that). The server lists at most 20 a page and refuses a larger limit (19 Dec 2026: the page asked for 50 and
   * always said it could not count). The list has no operation filter, so the note names the programs (audit, 21 Dec
   * 2026: it named the operation but counted every program's requests).
   */
  private countSeq = 0;
  private async countWaiting() {
    const seq = ++this.countSeq;
    let n = 0,
      pages = 0;
    this.waitingPacks.set(null);
    try {
      for (const key of [...new Set(this.moving().map((p) => p.program.key))]) {
        let cursor: string | undefined;
        do {
          if (pages++ === 10) {
            if (seq !== this.countSeq) return;
            this.waitingMore.set(true);
            this.waitingPacks.set(n);
            return;
          }
          const page = await this.intakes.queue({ contract: 'S07-ASSESSMENT-1', stage: 'approved', program_key: key, limit: 20, cursor });
          if (seq !== this.countSeq) return;
          n += page.items.length;
          cursor = page.next_cursor ?? undefined;
        } while (cursor);
      }
      this.waitingMore.set(false);
      this.waitingPacks.set(n);
    } catch {
      if (seq === this.countSeq) this.waitingPacks.set(-1);
    }
  }
  /** Ticks or unticks a program that moves, and counts again the families still to collect in the ones that move. */
  toggleProgram(key: string, on: boolean) {
    if (this.busy()) return;
    const next = new Set(this.left());
    if (on) next.delete(key);
    else next.add(key);
    this.left.set(next);
    this.touched.set(true);
    void this.countWaiting();
  }
  /** The kind chosen; `auto` when the address chose it (`?event=`), which leaves nothing unsaved. */
  choose(kind: Kind, auto = false) {
    if (this.busy()) return;
    if (!auto) this.touched.set(true);
    this.kind.set(kind);
    const now = Math.floor((this.serverClock.now() - 60_000) / 60_000) * 60_000,
      closes = kind === 'regular' && !this.endless() ? addMonths(now, 3) : untilClosedEnd(now);
    this.opens.set(new Date(now).toISOString());
    this.closes.set(new Date(closes).toISOString());
    this.fillName();
    if (kind === 'disaster' && this.disasters() === null && !this.readingDisasters) void this.readDisasters();
  }
  /** Reads the recorded disasters, newest first, for Which disaster?. */
  async readDisasters() {
    this.disastersError.set('');
    if (!this.canOpenDamage()) {
      this.disastersError.set(
        'A disaster operation belongs to a disaster recorded in Sakuna › Damage & needs, and your account cannot open it. Ask the Super Admin if you need it.',
      );
      return;
    }
    this.readingDisasters = true;
    try {
      const [list, { states, hazards }] = await Promise.all([
        allDamageEvents(this.damage),
        readDisasterRegister(this.register, canReadDisasters(this.access.current())),
        this.countOpsPerEvent(),
      ]);
      this.disasterStates.set(states);
      this.disasterHazards.set(hazards);
      // Matrix G: the disasters still going on first, newest first; the ended ones after, marked.
      const newest = [...list].sort((a, b) => b.started_on.localeCompare(a.started_on) || b.created_at.localeCompare(a.created_at));
      this.disasters.set(openFirst(newest, states));
      if (this.disaster() && this.disaster() !== 'new' && !list.some((e) => e.id === this.disaster())) this.disaster.set('');
      if (this.wantEvent && !this.disaster() && list.some((e) => e.id === this.wantEvent)) this.disaster.set(this.wantEvent);
      this.wantEvent = '';
    } catch (e) {
      this.disastersError.set(
        e instanceof ApiError && e.status === 403
          ? 'Your account cannot read the disasters recorded in Sakuna › Damage & needs. Ask the Super Admin if you need it.'
          : 'The recorded disasters could not be read. ' + describeError(e),
      );
    } finally {
      this.readingDisasters = false;
    }
    this.fillName();
  }
  /** Counts the operations already made for each disaster (a failed read leaves the names as they are). */
  private async countOpsPerEvent() {
    try {
      const by = new Map<string, number>();
      let cursor: string | undefined;
      for (let i = 0; i < 4; i++) {
        const page = await this.relief.cycles({ cursor, limit: 50 });
        for (const c of page.items) if (c.event_id && c.id !== this.draftOf()?.id) by.set(c.event_id, (by.get(c.event_id) ?? 0) + 1);
        cursor = page.next_cursor ?? undefined;
        if (!cursor) break;
      }
      this.opsPerEvent.set(by);
    } catch {
      this.opsPerEvent.set(new Map());
    }
  }
  setDisaster(v: string) {
    this.disaster.set(v);
    this.touched.set(true);
    this.fillName();
  }
  /** The new disaster's name changed (the operation's name follows it). */
  setEvent(v: string) {
    this.setNewEvent({ ...this.newEvent(), name: v });
  }
  /** DR-1: the shared start fields changed. */
  setNewEvent(v: DisasterStart) {
    // Edge check J1: the start day moved on with today by itself; nothing was typed.
    const renewed = !v.day_set && v.started_on !== this.newEvent().started_on;
    this.newEvent.set(v);
    if (renewed) return;
    this.eventTried.set(true);
    this.touched.set(true);
    this.fillName();
  }
  setTime(which: 'opens' | 'closes', v: string) {
    (which === 'opens' ? this.opens : this.closes).set(reliefTimeFromPHT(v));
    this.touched.set(true);
    // With no end date, the far-off end follows the opening, so it always reads "until closed".
    const o = Date.parse(this.opens());
    if (which === 'opens' && this.untilClosed() && Number.isFinite(o)) this.closes.set(new Date(untilClosedEnd(o)).toISOString());
    if (this.kind() === 'regular') this.fillName();
  }
  /** A regular operation: on a date (3 months from its opening) or until it is closed. */
  setEndless(on: boolean) {
    if (this.busy() || this.kind() !== 'regular') return;
    this.endless.set(on);
    this.touched.set(true);
    const o = Date.parse(this.opens()),
      from = Number.isFinite(o) ? o : Math.floor((this.serverClock.now() - 60_000) / 60_000) * 60_000;
    this.closes.set(new Date(on ? untilClosedEnd(from) : addMonths(from, 3)).toISOString());
    this.fillName();
  }
  private fillName() {
    const k = this.kind(),
      n =
        k === 'regular'
          ? regularRoundName(Date.parse(this.opens()), this.endless() ? null : Date.parse(this.closes()))
          : // G-DATA-12 (matrix G): named from the chosen disaster, never a generic "Typhoon relief" before one is chosen.
            this.disasterName()
            ? disasterRoundName(
                this.disasterName(),
                (this.moving()[0] ?? this.programs()[0])?.label ?? '',
                Date.now(),
                this.newDisaster() ? 0 : (this.opsPerEvent().get(this.disaster()) ?? 0),
              )
            : '';
    if (!this.name().trim() || this.name() === this.autoName()) this.name.set(n);
    this.autoName.set(n);
  }
  /** The disaster's name the operation's name is made from: the one typed for a new disaster, else the chosen one's. */
  disasterName() {
    return this.newDisaster() ? this.event() : (this.disasters()?.find((e) => e.id === this.disaster())?.name ?? '');
  }
  /**
   * Records the new disaster (a damage event) the operation belongs to. It started on the day the operation opens, in
   * Manila, and never later than today (the server refuses a future day). Kept as the chosen disaster, so trying again
   * after a later step fails does not record it twice.
   */
  private async recordDisaster(me: string, started: StartedOperation): Promise<string> {
    const body = { ...disasterStartBody(this.newEvent()), source: 'Recorded in the admin portal by ' + me },
      key = JSON.stringify(body);
    // The same details keep the same reference, so a lost answer never records the disaster twice.
    if (started.event?.key !== key) started.event = { key, client_uuid: crypto.randomUUID(), id: null };
    const event = started.event;
    if (event.id) return event.id;
    try {
      const saved = await this.damage.createEvent({ client_uuid: event.client_uuid, ...body });
      event.id = saved.id;
      void this.pinned.refresh(true);
      this.disasters.update((list) => [saved, ...(list ?? [])]);
      // Its hazard too: the operation's code starts with it, and a second press works the code out again.
      this.disasterHazards.update((all) => new Map(all).set(saved.id, body.hazard));
      this.disaster.set(saved.id);
      return saved.id;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      this.suggestDamage.set(e.status === 403 || e.code === 'EVENT_ALREADY_EXISTS');
      if (e.status === 403)
        throw new Error(
          'You cannot record a new disaster: that needs Consolidate assessments for the whole municipality and an assigned office. Ask someone who has it to record the disaster in Sakuna › Damage & needs, then choose it here.',
        );
      if (e.code === 'EVENT_ALREADY_EXISTS') {
        void this.readDisasters();
        throw new Error('A disaster with this name and start day is already recorded. Choose it under Which disaster?');
      }
      throw e;
    }
  }
  /** Makes the round, then moves each relief program's rule to it: save the rule with the new round, then publish it. */
  /**
   * What a start that stopped part way already made (the disaster record, the operation), so pressing Start again
   * carries on instead of making a second one (audit 21 Dec 2026). Desk check X3 (25 Dec 2026): a request whose answer
   * was lost is kept as it was sent and settled first, and a form changed since is saved on that same operation.
   */
  private started: StartedOperation | null = null;
  /** Finds out what became of the last save with no clear answer: read by its reference, else sent again as it was. */
  private async settle(started: StartedOperation, form: string) {
    const sent = started.sent;
    if (!sent) return;
    if (sent.id === null) {
      // The server uses the reference as the operation's id. A server before 25 Dec 2026 refuses the same create twice.
      const made = await this.relief.cycle(sent.body.client_uuid).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      });
      if (made) {
        Object.assign(started, { round: made, form: sent.form, sent: null });
        return;
      }
    }
    try {
      await this.send(started, sent);
    } catch (e) {
      // Refused for good, and the form has changed since: nothing was made, so the new details go as a new save.
      if (noAnswer(e) || sent.form === form) throw e;
    }
  }
  private async send(started: StartedOperation, sent: SentOperation): Promise<ReliefCycle> {
    started.sent = sent;
    try {
      const round = sent.id === null ? await this.relief.createCycle(sent.body) : await this.relief.editCycle(sent.id, sent.body);
      Object.assign(started, { round, form: sent.form, sent: null });
      return round;
    } catch (e) {
      if (!noAnswer(e)) started.sent = null;
      throw e;
    }
  }
  /**
   * Relief stage C: `asDraft` saves the operation as a draft (no program moves, it takes no requests); a draft opened to
   * finish is edited, not made again, and starting it moves the programs only after the server has started it.
   */
  async start(asDraft = false) {
    this.clock.tick();
    const kind = this.kind();
    if (!kind || this.problem() || this.planProblem() || this.busy() || !this.mayStart() || this.programsHidden()) return;
    const programs = asDraft ? [] : this.moving(),
      draft = this.draftOf(),
      office = this.officeId(),
      me = this.access.signedIn()?.name || this.access.current().name;
    const recordNew = kind === 'disaster' && this.newDisaster(),
      first = recordNew ? 1 : 0;
    this.busy.set(true);
    this.error.set('');
    this.suggestDamage.set(false);
    this.progress.set([
      ...(recordNew ? [{ label: 'Record the disaster', done: false }] : []),
      { label: asDraft ? 'Save the draft' : draft ? 'Start the operation' : 'Make the new operation', done: false },
      ...programs.map((p) => ({ label: 'Move ' + p.program.label, done: false })),
    ]);
    const tick = (i: number) => this.progress.update((list) => list.map((s, j) => (j === i ? { ...s, done: true } : s)));
    try {
      const started = (this.started ??= { event: null, sent: null, round: null, form: '' });
      let eventId: string | null = null;
      if (kind === 'disaster') {
        eventId = recordNew ? await this.recordDisaster(me, started) : this.disaster();
        if (recordNew) tick(0);
      }
      // Made after the disaster is recorded, with its id: pressed again, the page has it as the chosen disaster, and the
      // form is still the same one (a new code is refused once a program uses the operation).
      const form = JSON.stringify([
        kind,
        office,
        this.name().trim(),
        this.opens(),
        this.closes(),
        eventId,
        asDraft,
        draft?.id,
        this.rows(),
      ]);
      await this.settle(started, form);
      let round = started.round;
      if (!round || started.form !== form) {
        // Already made by an earlier press: its details are changed, never a second operation made.
        const at = round ?? draft;
        const existing: { code: string; name: string; opens_at: string }[] = [];
        for (let cursor: string | undefined, i = 0; i < 10 && !draft; i++) {
          const page = await this.relief.cycles({ office_id: office, cursor, limit: 50 });
          existing.push(...page.items);
          if (!page.next_cursor) break;
          cursor = page.next_cursor;
        }
        // Matrix S S2.79, S7.14: the code starts with the disaster's hazard (TYPHOON-2026-12-R1), not always FLOOD.
        const word = operationWord(
          kind,
          recordNew ? this.newEvent().hazard : this.disasterHazards().get(eventId ?? ''),
          recordNew ? this.newEvent().name : (this.disasters()?.find((e) => e.id === eventId)?.name ?? ''),
        );
        const data: ReliefCycleData = {
          office_id: office,
          code: draft?.code ?? (round?.code.startsWith(word + '-') ? round.code : nextOperationCode(existing, word)),
          name: this.name().trim(),
          opens_at: this.opens(),
          closes_at: this.closes(),
          // A disaster operation names its damage event (plan 4.1); the server refuses one without it.
          event_id: eventId,
          active: true,
          kind,
          provenance: draft
            ? checkedUntilItCloses(draft.provenance, this.closes())
            : {
                source: 'Started in the admin portal by ' + me,
                checked_at: new Date(this.serverClock.now() - 60_000).toISOString(),
                expires_at: this.closes(),
              },
          ...(draft?.barangay_ids?.length ? { barangay_ids: draft.barangay_ids } : {}),
          // Relief stage C: sent only to a server that keeps them (an older one refuses unknown fields).
          ...(this.stageC() ? { draft: asDraft, sites: toSites(this.rows()) } : {}),
        };
        const client_uuid = crypto.randomUUID();
        round = await this.send(
          started,
          at
            ? { form, id: at.id, body: { client_uuid, expected_version: at.version, data } }
            : { form, id: null, body: { client_uuid, data } },
        );
      }
      tick(first);
      for (const [i, p] of programs.entries()) {
        const model = new ReliefRuleModel(
          this.operations,
          {
            getItem: (k) => sessionStorage.getItem(k),
            setItem: (k, v) => sessionStorage.setItem(k, v),
            removeItem: (k) => sessionStorage.removeItem(k),
          },
          this.config.baseUrl ?? 'unconfigured',
        );
        try {
          // Matrix S S7.11: a change this browser sent and could not confirm (the page was left part way) is checked
          // first; until it is, no allowance takes another change. It can be another program's (30 Dec 2026).
          const waits = await settleAllowance(model, this.access.current().id, p.program.key);
          if (waits)
            throw new Error(
              (programs.find((x) => x.program.key === waits)?.program.label ?? 'Another program') +
                ': your last change to its allowance could not be confirmed yet. Try again in a moment. If this stays, open its allowance and choose Check if it was saved.',
            );
          // Matrix S S7.11: a server that moves a program in one step is used, so it is never left saved and not published.
          if (model.canMoveInOneStep()) {
            if (!(await model.move(round.id)))
              throw new Error(p.program.label + ': ' + (model.error() || 'it could not be moved to the new operation.'));
            tick(first + i + 1);
            continue;
          }
          const c = model.context(),
            form = c?.head?.draft?.form;
          if (!c?.head || !form)
            throw new Error(
              p.program.label +
                ': its allowance could not be read. Open the operation it is in now, choose Change beside it under What families get, and choose the new operation there.',
            );
          // Already saved with the new operation by a start that stopped part way: it is published, not saved again.
          const ready = form.cycle_id === round.id && !!c.head.draft?.preview.material_hash;
          if (!ready && !(await model.save(ruleFormForOperation(form, round.id), c.head.version, c.head.draft?.version ?? 0)))
            throw new Error(p.program.label + ': ' + (model.error() || 'the allowance could not be saved with the new operation.'));
          const after = model.context()?.head;
          if (!after?.draft?.preview.material_hash)
            throw new Error(p.program.label + ': ' + (model.error() || 'the allowance could not be saved with the new operation.'));
          const published = await model.publish(after.version, after.draft.version, after.draft.preview.material_hash);
          if (!published)
            throw new Error(p.program.label + ': ' + (model.error() || 'the allowance could not be published with the new operation.'));
        } finally {
          model.destroy();
        }
        tick(first + i + 1);
      }
      this.started = null;
      const n = this.rows().length,
        later = Date.parse(round.opens_at) > this.serverClock.now() + 60_000;
      this.done.set({
        id: round.id,
        name: round.name,
        kind,
        opens: round.opens_at,
        closes: round.closes_at,
        programs: asDraft ? '' : this.programNames() || programs.map((p) => p.program.label).join(', '),
        draft: asDraft,
        later,
        plan: n ? n + (n === 1 ? ' barangay' : ' barangays') : '',
      });
      this.toasts.success(
        asDraft
          ? `${round.name} is saved as a draft. It isn’t started yet.`
          : later
            ? `${round.name} is saved. It opens on ${fmtDate(round.opens_at)}.`
            : `${round.name} is started.`,
      );
      // Matrix S S2.62: "started" shows as soon as the last step is done; the programs are read again after it, so the
      // page no longer waits on every program's allowance before saying so.
      if (!asDraft) void this.current.load(true, true);
    } catch (e) {
      const round = this.started?.round;
      this.error.set(
        this.started?.sent
          ? 'No clear answer came back, so this operation may already be made. Press the button again when the signal is back: it carries on with that one and never makes a second.'
          : round && e instanceof ApiError && e.code === 'RELIEF_CYCLE_IN_USE'
            ? round.name +
              ' was already made and is in use, so these changes can’t be saved on it here. Put them back as they were to carry on, or change it from Operations.'
            : (planError(e, this.plan.look()) ?? (e instanceof Error && !('code' in e) ? e.message : describeError(e as never))),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
/**
 * The end sent for an operation with no end date: a year after it opens, as a disaster's has always been. The server
 * needs an end; the portal reads one more than 200 days away as "until closed" (operationDates).
 */
function untilClosedEnd(opens: number) {
  return opens + 365 * 86400_000;
}
function addMonths(t: number, months: number) {
  const d = new Date(t);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}
