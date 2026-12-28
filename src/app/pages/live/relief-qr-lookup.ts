import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  ViewChild,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { load, save } from '../../core/persist';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefQrApi } from '../../core/relief-qr';
import { ReliefQrModel } from '../../core/relief-qr-model';
import { ReliefQrCapture } from '../relief-qr-capture';
import { ReliefQrResult } from '../relief-qr-result';
import { ReliefPhysicalPage } from './relief-physical';
import { handOutPrograms, readProgramRules } from '../../core/relief-program-summary';
import { qtyUnit } from '../../core/relief-qty';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { seesAllRelief } from '../../core/relief-catalogue-access';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { ReliefHandoutWaiting } from './relief-handout-waiting';
import { countHandout, handoutsToday } from '../../core/handout-desk';
import { timeOfDay } from '../../core/dates';
import { familyTitle } from '../../core/relief-family';

/** At most this many pages of each list are read for the pickers; a value past them still comes in from a request link. */
const LIST_PAGES = 5;

@Component({
  selector: 'app-live-relief-qr-lookup',
  imports: [FormsModule, RouterLink, ReliefQrCapture, ReliefQrResult, ReliefPhysicalPage, Icon, ReliefTabs, ReliefHandoutWaiting],
  template: `
    @if (canOpen()) {
      <app-relief-tabs scope="none" active="handoff" sub="lookup" />
    }
    @if (!allowed() || !enabled) {
      <p class="rnote" role="status">Sign in with your own relief staff account to look up relief QRs.</p>
    } @else {
      <!-- Someone with no relief program assigned sees only that message (in the list below), not a scan form they can't use. -->
      @if (waiting() !== 'unassigned') {
      <div class="qrgrid">
        <app-relief-qr-capture [disabled]="model.busy() || noPrograms()" [ready]="model.programSet()" (decoded)="setReference($event)" />
        <form #lookupCard class="rcard" (ngSubmit)="lookup()" aria-labelledby="qr-check-title">
          <div class="rtitle">
            <app-icon name="search" [size]="18" class="ttl" />
            <h2 id="qr-check-title">Look up a relief QR</h2>
            <span class="sp"></span>
            <!-- FI-13: a running count for the day, for the person at this desk. -->
            <span class="today">Today at this desk: {{ today() }} {{ today() === 1 ? 'family' : 'families' }}</span>
          </div>
          <!-- FI-13: the family just served, confirmed in one line while the desk waits for the next. -->
          @if (last(); as l) {
            @if (!model.result()) {
              <p class="did-note" role="status">
                Handed out to {{ l.family }} · {{ l.give }} · {{ l.at }}{{ l.follow ? ' · damaged or missing items to follow up' : '' }}.
                <a [routerLink]="['/sakuna/relief-and-logistics/needs', l.id]">Open the request</a>
              </p>
            }
          }
          <!-- Relief plan 5.5 (19 Dec 2026): no operation is chosen before a scan. With one relief program it is chosen
               for staff; only with several do they pick the one they are handing out. -->
          @if (programs()) {
            @if (unknownProgram()) {
              <p class="rnote warn" role="status">
                The link names a relief program that isn’t in your list. Check the program you are handing out before you scan.
              </p>
            }
            @if (programOptions().length > 1) {
              <label class="rfield"
                >Program you are handing out<span class="req-mark" aria-hidden="true">*</span><select
                  name="program"
                  aria-required="true"
                  [ngModel]="model.program()"
                  (ngModelChange)="setProgram($event)"
                  [disabled]="model.busy()"
                >
                  <option value="">Choose a program</option>
                  @for (o of programOptions(); track o.key) {
                    <option [value]="o.key">{{ o.label }}</option>
                  }
                </select></label
              >
            } @else if (programOptions().length === 1) {
              <div class="handout">
                <span class="hlab">Handing out</span>
                <span class="hname">{{ programLabel() }}</span>
              </div>
            } @else if (waiting() === 'listed') {
              <!-- Someone with no relief program assigned sees only that (the list below says it), not this. -->
              <div class="rnote warn racts" role="status">
                <span>{{ ownOnly() ? 'No program you can see is giving relief now. Another office’s may be: check Operations.' : 'No program is giving relief now. Open an operation first.' }}</span><span class="sp"></span>
                <a class="btn small" routerLink="/sakuna/relief-and-logistics/operations">Operations</a>
              </div>
            }
          } @else if (listsRead()) {
            <div class="rnote warn" role="status">
              <p>The relief programs could not be read. Try again, or open the family’s request under Requests and hand out from its last step.</p>
              <div class="racts">
                <button class="btn small" type="button" (click)="readLists()">Try again</button>
                <a class="btn small" routerLink="/sakuna/relief-and-logistics/needs">Open Requests</a>
              </div>
            </div>
          } @else {
            <p class="rhint" role="status">Reading the relief programs…</p>
          }
          <label class="rfield"
            >Relief QR code<span class="req-mark" aria-hidden="true">*</span><input
              #codeInput
              type="text"
              aria-required="true"
              maxlength="2048"
              autocomplete="off"
              spellcheck="false"
              autocapitalize="off"
              placeholder="Scan or type the code"
              [ngModel]="model.reference()"
              name="reference"
              (ngModelChange)="setReference($event)"
              [disabled]="model.busy()"
              required
              aria-describedby="reference-help"
          /></label>
          <div class="racts">
            <!-- One main button (22 Dec 2026): Start camera, until a code is typed or scanned. -->
            <button class="btn" [class.primary]="!!model.reference()" type="submit" [disabled]="model.busy() || !!model.result()">Look up</button>
            @if (!model.physicalOpen()) {
              <button class="btn" type="button" (click)="next()">{{ model.result() || model.error() ? 'Next family' : 'Clear' }}</button>
            }
            <p id="reference-help" class="rhint">Use the relief QR, not the Resident ID.</p>
          </div>
          <div class="result">
            @if (model.busy()) {
              <p class="rhint" role="status">Looking up the request…</p>
            }
            @if (model.error()) {
              <p class="rnote bad" role="alert">{{ model.error() }}</p>
            }
            @if (model.result(); as result) {
              <app-relief-qr-result [result]="result" [family]="handout()?.family ?? ''" [give]="handout()?.give ?? ''" [handedStage]="handout()?.handed ?? ''" />
            } @else if (!model.busy() && !model.error()) {
              <p class="empty"><app-icon name="info" [size]="16" />Scan or type a code to see the family.</p>
            }
          </div>
        </form>
      </div>
      }
      <!-- Redesign brief (21 Dec 2026): who is approved and still waiting, each opening its hand-out step. It steps aside
           while a family is being looked up or handed out. -->
      @if (!model.result() && !model.busy()) {
        <app-relief-handout-waiting (settled)="waiting.set($event.unassigned ? 'unassigned' : 'listed')" />
      }
      @if (model.result(); as result) {
        @if (model.physicalOpen() && model.binding(); as binding) {
          <section class="rcard" aria-label="Hand out the relief">
            <app-live-relief-physical
              [lookupIntakeId]="result.intake.id"
              [distributionReference]="binding"
              [lookupRecipient]="result.recipient"
              [embedded]="true"
              (changed)="handedOut()"
            />
            <div class="nextfam">
              <span>Done with this family?</span>
              <button class="btn" type="button" (click)="next(true)">Next family</button>
            </div>
          </section>
        }
      }
    }
  `,
  styles: [
    RELIEF_STYLES,
    `h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}p{overflow-wrap:anywhere}
    .qrgrid{display:grid;grid-template-columns:minmax(18rem,22rem) minmax(0,1fr);gap:var(--s-3);align-items:stretch}
    @media (max-width:900px){.qrgrid{grid-template-columns:minmax(0,1fr)}}
    .ttl{color:var(--brand-700)}
    .result{display:flex;flex-direction:column;gap:var(--s-2);flex:1 1 auto;padding-top:var(--s-3);border-top:1px solid var(--line)}
    .empty{flex:1 1 auto;min-height:4rem;margin:0;display:flex;align-items:center;justify-content:center;gap:var(--s-2);padding:var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);color:var(--muted);font-size:var(--fs-sm);text-align:center}
    .handout{display:flex;flex-direction:column;gap:var(--s-1);padding:var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);border:1px solid var(--brand-200)}
    .hlab{font-size:var(--fs-xs);color:var(--muted)}
    .hname{font-weight:500;color:var(--ink)}
    .today{font-size:var(--fs-sm);color:var(--muted);white-space:nowrap}
    .nextfam{display:flex;align-items:center;justify-content:flex-end;gap:var(--s-3);margin-top:var(--s-3);padding-top:var(--s-3);border-top:1px solid var(--line);color:var(--muted);font-size:var(--fs-sm)}`,
  ],
})
export class ReliefQrLookupPage {
  @ViewChild(ReliefQrCapture) private capture?: ReliefQrCapture;
  @ViewChild('lookupCard', { read: ElementRef }) private card?: ElementRef<HTMLElement>;
  @ViewChild('codeInput') private codeInput?: ElementRef<HTMLInputElement>;
  private readonly injector = inject(Injector);
  /** FI-13: families this person handed out to today at this desk (this device), and the last one, in one line. */
  readonly today = signal(0);
  readonly last = signal<{ id: string; family: string; give: string; at: string; follow: boolean } | null>(null);
  /** The hand-out steps under the result, once a family is found: their records name the family and what to hand over. */
  private readonly physical = viewChild(ReliefPhysicalPage);
  private readonly access = inject(AccessService);
  /** D2 (25 Dec 2026): only the Super Admin is sent every relief program. */
  protected readonly ownOnly = computed(() => !seesAllRelief(this.access));
  private readonly config = inject(API_CONFIG);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly model = new ReliefQrModel(inject(ReliefQrApi));
  private readonly operations = inject(ReliefOperationsApi);
  /**
   * The relief programs that can be handed out (a published relief rule), from the program-rules list. The lookup
   * compares `expected_program_key` with the request's program key. Null until read, or when it could not be read.
   */
  readonly programs = signal<{ key: string; label: string }[] | null>(null);
  readonly listsRead = signal(false);
  /** The ready-to-hand-out list below: still reading, read, or refused because this person has no relief program. */
  readonly waiting = signal<'reading' | 'listed' | 'unassigned'>('reading');
  readonly programOptions = computed(() => {
    const list = this.programs() ?? [],
      v = this.model.program();
    return v && !list.some((o) => o.key === v)
      ? [...list, { key: v, label: this.linkedLabel() || 'The program of the request you opened' }]
      : list;
  });
  /** The name of a request link's program that can't be handed out now, from the list it was read in. */
  private readonly linkedLabel = signal('');
  /** N23 (25 Dec 2026): the link named a program that isn't in the list at all; it was dropped, and the page says so. */
  readonly unknownProgram = signal(false);
  readonly programLabel = computed(() => {
    const v = this.model.program();
    return this.programOptions().find((o) => o.key === v)?.label ?? '';
  });
  /** The list was read and no program can be handed out: nothing can be looked up. */
  readonly noPrograms = computed(() => this.programs() !== null && !this.programOptions().length);
  /** The family and what to hand over, from the hand-out records of the family found (Hand out, relief plan 5.5). */
  readonly handout = computed(() => {
    const c = this.physical()?.model.context();
    return c && c.intake.id === this.model.result()?.intake.id
      ? {
          family: c.intake.family_label,
          give: c.approved.item_label + ': ' + qtyUnit(c.approved.quantity, c.approved.unit.unit_code),
          // Once Hand over now is recorded, the card above follows these records (19 Dec 2026).
          handed: c.receipt ? 'received' : c.delivery ? 'delivery_recorded' : c.release ? 'released' : '',
        }
      : null;
  });
  private lists: AbortController | null = null;
  canOpen() {
    return (
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  allowed() {
    const a = this.access;
    return (
      !!a.signedIn() &&
      a.signedIn()?.id === a.current().id &&
      !a.viewingAs() &&
      canOpenSub(a.current(), 'sakuna', 'relief-and-logistics') &&
      can(a.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  constructor() {
    effect(() => {
      JSON.stringify([this.access.current(), this.access.signedIn(), this.access.viewingAs(), this.access.scopeFilter()]);
      const query = this.query();
      untracked(() => {
        this.model.clear();
        this.last.set(null);
        this.today.set(handoutsToday(this.access.signedIn()?.id ?? ''));
        void this.readLists();
        if (this.allowed()) this.model.update('program', (query?.get('program') ?? '').slice(0, 200));
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.lists?.abort();
      this.model.clear();
    });
  }
  /** Reads the programs that can be handed out; Try again reads them again. */
  async readLists() {
    this.lists?.abort();
    this.programs.set(null);
    this.listsRead.set(false);
    this.linkedLabel.set('');
    this.unknownProgram.set(false);
    if (!this.allowed() || !this.enabled) return;
    const controller = (this.lists = new AbortController()),
      signal = controller.signal;
    try {
      const out: { key: string; label: string }[] = [],
        names = new Map<string, string>();
      let cursor: string | undefined,
        whole = false;
      for (let i = 0; i < LIST_PAGES; i++) {
        const page = await this.operations.programs(cursor, signal);
        // A program the server lists but won't open (its office is not in the office directory) can't hand anything out.
        for (const row of page.items) {
          names.set(row.program.key, row.program.label);
          if (row.can_open.allowed) out.push({ key: row.program.key, label: row.program.label });
        }
        whole = !page.next_cursor;
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      // Only programs with a published relief rule give relief, so only they are offered here (owner, 17 Dec 2026).
      const rules = handOutPrograms(await readProgramRules(this.operations, out, signal));
      if (signal.aborted || controller !== this.lists) return;
      const linked = this.model.program();
      this.linkedLabel.set(names.get(linked) ?? '');
      if (linked && whole && !names.has(linked)) {
        this.model.update('program', '');
        this.unknownProgram.set(true);
      }
      this.programs.set(rules.map(({ key, label }) => ({ key, label })));
    } catch {
      if (signal.aborted || controller !== this.lists) return;
    }
    this.listsRead.set(true);
    this.settle();
  }
  /**
   * With nothing chosen yet, the program is this account's last one on this device while the list still offers it,
   * or else the only program that can be handed out. A request link's program always comes first.
   */
  private settle() {
    if (!this.allowed()) return;
    const saved = this.saved(),
      programs = this.programs();
    if (!this.model.program()) {
      const pick = programs
        ? saved && programs.some((o) => o.key === saved.program)
          ? saved.program
          : programs.length === 1
            ? programs[0].key
            : ''
        : (saved?.program ?? '');
      if (pick) this.model.update('program', pick);
    }
    this.auto();
  }
  private saved(): Handout | null {
    const id = this.access.signedIn()?.id;
    const all = load<Record<string, Handout>>(HANDOUT_KEY, {});
    const v = id ? all?.[id] : null;
    return v && typeof v.program === 'string' ? v : null;
  }
  private remember() {
    const id = this.access.signedIn()?.id;
    if (!id || !this.model.programSet()) return;
    const all = load<Record<string, Handout>>(HANDOUT_KEY, {});
    save(HANDOUT_KEY, { ...all, [id]: { program: this.model.program().trim() } });
  }
  setProgram(value: string) {
    this.unknownProgram.set(false);
    this.model.update('program', value);
    this.remember();
    this.auto();
  }
  setReference(value: string) {
    this.model.update('reference', value);
    this.auto();
  }
  /** A complete code with the program chosen is looked up at once; the lookup itself changes nothing. */
  private auto() {
    if (this.allowed() && this.enabled && this.model.ready() && !this.model.busy() && !this.model.result()) void this.find();
  }
  lookup() {
    if (this.allowed() && this.enabled) {
      if (!this.model.result()) void this.find();
    } else this.model.clear();
  }
  /**
   * Looks the family up and, when the server allows it, shows the hand-out steps at once (relief plan 5.5: no extra
   * click). Nothing is saved until the person ticks the identity check and presses Hand over now.
   */
  private async find() {
    try {
      await this.model.lookup();
    } finally {
      // Found or not, "Code read. Looking up the family." is over: the result or the problem shows below.
      this.capture?.message.set('');
    }
    this.model.open();
  }
  /**
   * The next family: the code and the result go, the program stays, and a camera scan starts the camera again. FI-13:
   * otherwise the code box takes the cursor, so a hand scanner or typing goes straight in.
   */
  next(fromBottom = false) {
    const camera = this.capture?.lastSource() === 'camera' && !!this.model.reference();
    this.capture?.stop();
    this.capture?.message.set('');
    this.model.next();
    if (fromBottom) this.card?.nativeElement.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    if (camera && this.model.programSet()) void this.capture?.start();
    else afterNextRender(() => this.codeInput?.nativeElement.focus({ preventScroll: true }), { injector: this.injector });
  }
  /**
   * FI-13: a hand-out step was saved. Once the family's receipt is recorded the desk is ready for the next family at
   * once: the family is confirmed in one line, today's count goes up, and the code box (or the camera) is ready.
   */
  handedOut() {
    const c = this.physical()?.model.context(),
      r = this.model.result();
    if (!c?.receipt || !r || c.intake.id !== r.intake.id) return;
    this.today.set(countHandout(this.access.signedIn()?.id ?? '', c.intake.id));
    this.last.set({
      id: c.intake.id,
      family: familyTitle(c.intake.family_label),
      give: c.approved.item_label + ': ' + qtyUnit(c.receipt.usable_received_quantity, c.approved.unit.unit_code),
      at: timeOfDay(c.receipt.occurred_at),
      follow: c.variance?.state === 'follow_up_pending',
    });
    this.next(true);
  }
}

type Handout = { program: string };
/** This device's last program handed out, per staff account: the program key only. */
const HANDOUT_KEY = 'relief-qr-handout';
