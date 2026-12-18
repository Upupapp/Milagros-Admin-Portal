import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { fmtDate } from '../../core/dates';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound, canStartRound } from '../../core/relief-current-round';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { nextCycleCode } from '../../core/relief-cycle-code';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { Icon } from '../../core/ui';
import { SavedCard } from '../saved-card';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';

type Kind = 'regular' | 'disaster';
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const manila = (t: number) => new Date(t + 8 * 3600_000);
/** "Regular relief, Jan–Mar 2027" for a round opening now and lasting three months. */
export function regularRoundName(opens: number, closes: number) {
  const a = manila(opens),
    b = manila(closes - 1000);
  const y = a.getUTCFullYear() === b.getUTCFullYear() ? ' ' + b.getUTCFullYear() : '';
  return `Regular relief, ${MONTH[a.getUTCMonth()]}${y ? '' : ' ' + a.getUTCFullYear()}–${MONTH[b.getUTCMonth()]}${y || ' ' + b.getUTCFullYear()}`;
}
/** "Typhoon Kristine relief, round 1"; the next number when the current round already has that name. */
export function disasterRoundName(event: string, current: string) {
  const base = (event.trim() ? event.trim().replace(/\s+relief$/i, '') : 'Typhoon') + ' relief, round ';
  const m = current.startsWith(base) ? /round (\d+)$/.exec(current) : null;
  return base + (m ? Number(m[1]) + 1 : 1);
}

/**
 * Owner (17 Dec 2026, "for even a beginner"): Start the next round. One question (regular or typhoon/disaster); the
 * name, code and dates fill in; one button makes the round and moves every relief program's rule to it (save, then
 * publish), so new requests go into it and every family can get one pack again.
 *
 * Relief plan B1 (18 Dec 2026): families approved in the earlier round who have not collected can't be handed their pack
 * once the new round starts (the server checks the round of the approval), so the page says so and counts them first.
 * B2: it opens only for someone who can make a round and publish every program's rule.
 */
@Component({
  selector: 'app-relief-next-round',
  imports: [FormsModule, RouterLink, Icon, SavedCard, ReliefTabs],
  template: `
    @if (canOpen()) {
      <app-relief-tabs active="requests" sub="next-round" desc="Move every relief program to a new round, after a disaster or when regular relief ends." />
    }
    <header class="rhead">
      <h2>Start the next round</h2>
      <span class="lead">New requests go into the new round, and every family can get one pack again.</span>
    </header>
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account to start a round.</p>
    } @else if (current.rows() !== null && !mayStart()) {
      <p class="rnote" role="status">Starting a round needs Manage relief catalogue and the right to publish the rule of every relief program. Ask the Super Admin if you need it.</p>
    } @else if (done(); as d) {
      <app-saved-card
        [title]="'Round started: ' + d.name"
        sub="New requests go into this round from now on."
        [facts]="[
          { label: 'Opens', value: day(d.opens) },
          { label: 'Closes', value: d.kind === 'disaster' ? 'When you start the next round' : day(d.closes) },
          { label: 'Programs', value: d.programs, highlight: true },
        ]"
        note="The earlier round stays as history. Families approved in it who had not collected need a new request."
      >
        <a class="btn primary" routerLink="/sakuna/relief-and-logistics/needs">Go to Requests</a>
        <a class="btn" routerLink="/sakuna/relief-and-logistics">Back to Overview</a>
      </app-saved-card>
    } @else {
      @if (current.rows() === null) {
        <p class="rhint" role="status">Reading the current round…</p>
      } @else if (!programs().length) {
        <section class="rcard">
          <h2>No program gives relief yet</h2>
          <p>Publish a relief rule for a program first in More › Program rules. Then you can start rounds here.</p>
          <a class="btn" routerLink="/sakuna/relief-and-logistics/program-rules">Open Program rules</a>
        </section>
      } @else {
        <section class="rcard nr">
          <p class="now">
            Now: <b>{{ programs()[0].label }}</b> · {{ day(programs()[0].opens_at) }} {{ openEnded(programs()[0]) ? 'until the next round' : 'to ' + day(programs()[0].closes_at) }}
          </p>
          <div class="field" role="radiogroup" aria-labelledby="kind-label">
            <span id="kind-label" class="flabel">What is the new round for?</span>
            <div class="picks">
              <label class="pick" [class.on]="kind() === 'regular'">
                <input type="radio" name="round-kind" value="regular" [checked]="kind() === 'regular'" (change)="choose('regular')" />
                <b>Regular relief</b><span>For families who ask on normal days. Lasts 3 months.</span>
              </label>
              <label class="pick" [class.on]="kind() === 'disaster'">
                <input type="radio" name="round-kind" value="disaster" [checked]="kind() === 'disaster'" (change)="choose('disaster')" />
                <b>Typhoon or other disaster</b><span>A hand-out after a disaster. Stays open until you start the next round.</span>
              </label>
            </div>
          </div>
          @if (kind() === 'disaster') {
            <label class="rfield"
              >Name of the typhoon or disaster (Optional)<input
                name="event"
                maxlength="80"
                placeholder="For example Typhoon Kristine"
                [ngModel]="event()"
                (ngModelChange)="setEvent($event)"
            /></label>
          }
          @if (kind()) {
            <label class="rfield">Name of the new round *<input name="round-name" maxlength="200" required aria-required="true" [ngModel]="name()" (ngModelChange)="name.set($event)" /></label>
            <div class="rgrid2">
              <label class="rfield"
                >Opens *<input name="round-opens" type="datetime-local" step="60" required aria-required="true" [ngModel]="local(opens())" (ngModelChange)="setTime('opens', $event)"
              /></label>
              @if (kind() === 'regular') {
                <label class="rfield"
                  >Closes *<input name="round-closes" type="datetime-local" step="60" required aria-required="true" [ngModel]="local(closes())" (ngModelChange)="setTime('closes', $event)"
                /></label>
              } @else {
                <div class="rfield"><span>Closes</span><p class="rhint">When you start the next round.</p></div>
              }
            </div>
            <p class="rhint">Moves to the new round: <b>{{ programNames() }}</b>.</p>
            <p class="rnote warn" role="note">
              @if (waitingPacks() === null) {
                Counting the families approved in {{ programs()[0].label }} who have not collected…
              } @else if (waitingPacks()! < 0) {
                The families still to collect could not be counted.
              } @else if (waitingPacks() === 0) {
                No family approved in {{ programs()[0].label }} is waiting to collect.
              } @else {
                <b>{{ waitingPacks() }}{{ waitingMore() ? '+' : '' }} {{ waitingPacks() === 1 ? 'family is' : 'families are' }}</b> approved in {{ programs()[0].label }} and
                {{ waitingPacks() === 1 ? 'has' : 'have' }} not collected.
              }
              Families approved in {{ programs()[0].label }} who haven't collected can't be handed their pack after you start a new round. Hand them out
              first, or cancel and let them ask again.
            </p>
            @if (problem()) {
              <p class="rnote warn" role="status">{{ problem() }}</p>
            }
            @if (error()) {
              <p class="rnote bad" role="alert">{{ error() }}</p>
            }
            @if (busy()) {
              <ul class="progress" role="status">
                @for (s of progress(); track s.label) {
                  <li [class.ok]="s.done"><app-icon [name]="s.done ? 'tick' : 'clock'" [size]="14" />{{ s.label }}</li>
                }
              </ul>
            }
            <div class="racts rfoot">
              <span class="sp"></span>
              <button class="btn primary" type="button" [disabled]="!!problem() || busy()" (click)="start()">Start the new round</button>
            </div>
          }
        </section>
      }
    }
  `,
  styles: [
    RELIEF_STYLES,
    `.nr{display:flex;flex-direction:column;gap:var(--s-3)}.now{margin:0;color:var(--text)}.now b{color:var(--ink)}
    .flabel{font-weight:500;color:var(--ink)}.picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(16rem,1fr));gap:var(--s-2);margin-top:var(--s-2)}
    .pick{display:grid;grid-template-columns:auto 1fr;gap:var(--s-0) var(--s-2);padding:var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--white);cursor:pointer}
    .pick input{grid-row:span 2;margin-top:var(--s-0)}.pick b{font-weight:500;color:var(--ink)}.pick span{grid-column:2;color:var(--muted);font-size:var(--fs-sm)}
    .pick.on{border-color:var(--brand);background:var(--brand-50);box-shadow:inset 3px 0 0 var(--brand)}
    .progress{list-style:none;margin:0;padding:0;display:grid;gap:var(--s-1);font-size:var(--fs-sm);color:var(--muted)}
    .progress li{display:flex;align-items:center;gap:var(--s-2)}.progress li.ok{color:var(--brand-700)}`,
  ],
})
export class ReliefNextRoundPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  readonly current = inject(CurrentRound);
  private readonly relief = inject(ReliefApi);
  private readonly operations = inject(ReliefOperationsApi);
  private readonly intakes = inject(ReliefIntakeApi);
  /** Families approved (or with stock reserved) and not yet collected; null while counting, -1 when it can't be read. */
  readonly waitingPacks = signal<number | null>(null);
  readonly waitingMore = signal(false);
  /** Plan B2: Manage relief catalogue and the right to publish every program's rule. */
  readonly mayStart = computed(() => canStartRound(reliefCatalogueShown(this.access, this.config), this.current.rows()));
  protected readonly day = fmtDate;
  protected openEnded(r: { opens_at: string; closes_at: string }) {
    return Date.parse(r.closes_at) - Date.parse(r.opens_at) > 200 * 86400_000;
  }
  protected readonly local = (v: string) => (v ? reliefLocalTime(v) : '');
  readonly kind = signal<Kind | ''>('');
  readonly event = signal('');
  readonly name = signal('');
  readonly opens = signal('');
  readonly closes = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly progress = signal<{ label: string; done: boolean }[]>([]);
  readonly done = signal<{ name: string; kind: Kind; opens: string; closes: string; programs: string } | null>(null);
  private autoName = '';
  readonly programs = computed(() => this.current.rows() ?? []);
  readonly programNames = computed(() =>
    this.programs()
      .map((p) => p.program.label)
      .join(', '),
  );
  readonly problem = computed(() => {
    const o = Date.parse(this.opens()),
      c = Date.parse(this.closes());
    if (!this.name().trim()) return 'Give the round a name.';
    if (!Number.isFinite(o)) return 'Choose when the round opens.';
    if (!Number.isFinite(c) || c <= o) return 'The round must close after it opens.';
    if (c <= Date.now()) return 'The round must close in the future.';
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
  constructor() {
    effect(() => {
      if (this.allowed()) untracked(() => void this.current.load());
    });
    effect(() => {
      if (this.allowed() && this.mayStart()) untracked(() => void this.countWaiting());
    });
  }
  /** Counts the approved requests not yet collected, up to five pages of 50 ("250+" past that). */
  private async countWaiting() {
    let n = 0,
      cursor: string | undefined;
    try {
      for (let i = 0; i < 5; i++) {
        const page = await this.intakes.queue({ contract: 'S07-ASSESSMENT-1', stage: 'approved', limit: 50, cursor });
        n += page.items.length;
        if (!page.next_cursor) {
          this.waitingMore.set(false);
          this.waitingPacks.set(n);
          return;
        }
        cursor = page.next_cursor;
      }
      this.waitingMore.set(true);
      this.waitingPacks.set(n);
    } catch {
      this.waitingPacks.set(-1);
    }
  }
  choose(kind: Kind) {
    if (this.busy()) return;
    this.kind.set(kind);
    const now = Date.now() - 60_000,
      closes = kind === 'regular' ? addMonths(now, 3) : now + 365 * 86400_000;
    this.opens.set(new Date(now).toISOString());
    this.closes.set(new Date(closes).toISOString());
    this.fillName();
  }
  setEvent(v: string) {
    this.event.set(v);
    this.fillName();
  }
  setTime(which: 'opens' | 'closes', v: string) {
    (which === 'opens' ? this.opens : this.closes).set(reliefTimeFromPHT(v));
    if (this.kind() === 'regular') this.fillName();
  }
  private fillName() {
    const k = this.kind(),
      n =
        k === 'regular'
          ? regularRoundName(Date.parse(this.opens()), Date.parse(this.closes()))
          : disasterRoundName(this.event(), this.programs()[0]?.label ?? '');
    if (!this.name().trim() || this.name() === this.autoName) this.name.set(n);
    this.autoName = n;
  }
  /** Makes the round, then moves each relief program's rule to it: save the rule with the new round, then publish it. */
  async start() {
    const kind = this.kind();
    if (!kind || this.problem() || this.busy() || !this.programs().length || !this.mayStart()) return;
    const programs = this.programs(),
      office = programs[0]!.office_id,
      me = this.access.signedIn()?.name || this.access.current().name;
    this.busy.set(true);
    this.error.set('');
    this.progress.set([
      { label: 'Make the new round', done: false },
      ...programs.map((p) => ({ label: 'Move ' + p.program.label, done: false })),
    ]);
    const tick = (i: number) => this.progress.update((list) => list.map((s, j) => (j === i ? { ...s, done: true } : s)));
    try {
      const existing: { code: string; name: string; opens_at: string }[] = [];
      for (let cursor: string | undefined, i = 0; i < 10; i++) {
        const page = await this.relief.cycles({ office_id: office, cursor, limit: 50 });
        existing.push(...page.items);
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      const round = await this.relief.createCycle({
        client_uuid: crypto.randomUUID(),
        data: {
          office_id: office,
          code: nextCycleCode(existing),
          name: this.name().trim(),
          opens_at: this.opens(),
          closes_at: this.closes(),
          event_id: null,
          active: true,
          provenance: {
            source: 'Started in the admin portal by ' + me,
            checked_at: new Date(Date.now() - 60_000).toISOString(),
            expires_at: this.closes(),
          },
        },
      });
      tick(0);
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
        await model.initialize(this.access.current().id, p.program.key);
        const c = model.context(),
          form = c?.head?.draft?.form;
        if (!c?.head || !form)
          throw new Error(p.program.label + ': its rule could not be read. Open it in Program rules and move it to the new round there.');
        const saved = await model.save({ ...form, cycle_id: round.id }, c.head.version, c.head.draft?.version ?? 0);
        const after = model.context()?.head;
        if (!saved || !after?.draft?.preview.material_hash)
          throw new Error(p.program.label + ': ' + (model.error() || 'the rule could not be saved with the new round.'));
        const published = await model.publish(after.version, after.draft.version, after.draft.preview.material_hash);
        if (!published) throw new Error(p.program.label + ': ' + (model.error() || 'the rule could not be published with the new round.'));
        model.destroy();
        tick(i + 1);
      }
      await this.current.load(true);
      this.done.set({
        name: round.name,
        kind,
        opens: round.opens_at,
        closes: round.closes_at,
        programs: this.programNames() || programs.map((p) => p.program.label).join(', '),
      });
    } catch (e) {
      this.error.set(e instanceof Error && !('code' in e) ? e.message : describeError(e as never));
    } finally {
      this.busy.set(false);
    }
  }
}
function addMonths(t: number, months: number) {
  const d = new Date(t);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}
