import { Component, DestroyRef, ElementRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { load, save } from '../../core/persist';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefQrApi } from '../../core/relief-qr';
import { ReliefQrModel } from '../../core/relief-qr-model';
import { ReliefQrCapture } from '../relief-qr-capture';
import { ReliefQrResult } from '../relief-qr-result';
import { ReliefPhysicalPage } from './relief-physical';
import { ReliefApi } from '../../core/relief-api';
import { handOutPrograms, readProgramRules } from '../../core/relief-program-summary';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';

/** At most this many pages of each list are read for the pickers; a value past them still comes in from a request link. */
const LIST_PAGES = 5;

@Component({
  selector: 'app-live-relief-qr-lookup',
  imports: [FormsModule, ReliefQrCapture, ReliefQrResult, ReliefPhysicalPage, Icon, ReliefTabs],
  template: `
    @if (canOpen()) {
      <app-relief-tabs active="handoff" sub="lookup" />
    }
    @if (!allowed() || !enabled) {
      <p class="rnote" role="status">Sign in with your own relief staff account to look up QR codes.</p>
    } @else {
      <div class="qrgrid">
        <app-relief-qr-capture [disabled]="model.busy()" [ready]="model.handoutSet() && !editing()" (decoded)="setReference($event)" />
        <form #lookupCard class="rcard" (ngSubmit)="lookup()" aria-labelledby="qr-check-title">
          <div class="rtitle">
            <app-icon name="search" [size]="18" class="ttl" />
            <h2 id="qr-check-title">Look up a relief QR code</h2>
          </div>
          @if (model.handoutSet() && !editing()) {
            <div class="handout">
              <div class="hmain">
                <span class="hlab">This hand-out</span>
                <span class="hname">{{ programLabel() }}</span>
                <span class="hcycle">{{ cycleLabel() }}</span>
              </div>
              <button class="btn" type="button" (click)="editing.set(true)" [disabled]="model.busy()">Change</button>
            </div>
            <p class="rhint">Kept for every family you scan until you change it.</p>
          } @else {
            <fieldset class="hpick">
              <legend>This hand-out</legend>
              <p class="rhint">Set it once. It stays the same for every family you scan.</p>
              <div class="rgrid2">
                @if (programs(); as list) {
                  <label class="rfield"
                    >Program *<select name="program" required aria-required="true" [ngModel]="model.program()" (ngModelChange)="setProgram($event)" [disabled]="model.busy()">
                      <option value="">Choose a program</option>
                      @for (o of programOptions(); track o.key) {
                        <option [value]="o.key">{{ o.label }}</option>
                      }
                    </select></label
                  >
                } @else {
                  <label class="rfield"
                    >Program *<input
                      type="text"
                      aria-required="true"
                      maxlength="200"
                      autocomplete="off"
                      [ngModel]="model.program()"
                      name="program"
                      (ngModelChange)="setProgram($event)"
                      [disabled]="model.busy()"
                      [placeholder]="listsRead() ? 'Program key' : 'Reading programs…'"
                      required
                  /></label>
                }
                @if (cycles(); as list) {
                  <label class="rfield"
                    >Round *<select name="cycle" required aria-required="true" [ngModel]="model.cycle()" (ngModelChange)="setCycle($event)" [disabled]="model.busy()">
                      <option value="">Choose a round</option>
                      @for (o of cycleOptions(); track o.id) {
                        <option [value]="o.id">{{ o.label }}{{ o.open ? '' : ' · closed' }}</option>
                      }
                    </select></label
                  >
                } @else {
                  <label class="rfield"
                    >Round *<input
                      type="text"
                      aria-required="true"
                      maxlength="36"
                      autocomplete="off"
                      [ngModel]="model.cycle()"
                      name="cycle"
                      (ngModelChange)="setCycle($event)"
                      [disabled]="model.busy()"
                      [placeholder]="listsRead() ? 'Round' : 'Reading rounds…'"
                      required
                  /></label>
                }
              </div>
              @if (listsRead() && (!programs() || !cycles())) {
                <p class="rhint">
                  {{ !programs() && !cycles() ? 'The program and round lists' : !programs() ? 'The program list' : 'The round list' }} could not be read
                  with your access. Open the family's request under Requests instead, and hand out from its last step.
                </p>
              }
              @if (editing()) {
                <div class="racts">
                  <button class="btn primary" type="button" [disabled]="!model.handoutSet() || model.busy()" (click)="done()">Use this hand-out</button>
                </div>
              }
            </fieldset>
          }
          <label class="rfield"
            >Relief QR code *<input
              type="text"
              aria-required="true"
              maxlength="2048"
              autocomplete="off"
              spellcheck="false"
              autocapitalize="off"
              placeholder="Scan or type the code on the family’s relief QR"
              [ngModel]="model.reference()"
              name="reference"
              (ngModelChange)="setReference($event)"
              [disabled]="model.busy()"
              required
              aria-describedby="reference-help"
          /></label>
          <p id="reference-help" class="rhint">Use the QR on the family’s relief request, not their Resident ID.</p>
          <div class="racts">
            <button class="btn primary" type="submit" [disabled]="model.busy() || !!model.result()">Look up</button>
            @if (!model.physicalOpen()) {
              <button class="btn" type="button" (click)="next()">{{ model.result() || model.error() ? 'Next family' : 'Clear' }}</button>
            }
          </div>
          <div class="result">
            @if (model.busy()) {
              <p class="rhint" role="status">Looking up the request…</p>
            }
            @if (model.error()) {
              <p class="rnote bad" role="alert">{{ model.error() }}</p>
            }
            @if (model.result(); as result) {
              <app-relief-qr-result [result]="result" [opened]="model.physicalOpen()" (open)="model.open()" />
            } @else if (!model.busy() && !model.error()) {
              <p class="empty"><app-icon name="info" [size]="16" />The request, the family member and the hand-out steps show here after a lookup.</p>
            }
          </div>
        </form>
      </div>
      @if (model.result(); as result) {
        @if (model.physicalOpen() && model.binding(); as binding) {
          <section class="rcard" aria-label="Hand out the relief">
            <app-live-relief-physical
              [lookupIntakeId]="result.intake.id"
              [distributionReference]="binding"
              [lookupRecipient]="result.recipient"
              [embedded]="true"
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
    .handout{display:flex;align-items:center;gap:var(--s-3);padding:var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);border:1px solid var(--brand-200)}
    .hmain{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:var(--s-1)}
    .hlab{font-size:var(--fs-xs);color:var(--muted)}
    .hname{font-weight:500;color:var(--ink)}
    .hcycle{font-size:var(--fs-sm);color:var(--text)}
    .handout .btn{flex:0 0 auto}
    .hpick{margin:0;padding:0;border:0;min-width:0;display:flex;flex-direction:column;gap:var(--s-2)}
    .hpick legend{padding:0;margin-bottom:var(--s-1);font-size:var(--fs-sm);font-weight:500;color:var(--ink)}
    .hpick p{margin:0}
    .nextfam{display:flex;align-items:center;justify-content:flex-end;gap:var(--s-3);margin-top:var(--s-3);padding-top:var(--s-3);border-top:1px solid var(--line);color:var(--muted);font-size:var(--fs-sm)}`,
  ],
})
export class ReliefQrLookupPage {
  @ViewChild(ReliefQrCapture) private capture?: ReliefQrCapture;
  @ViewChild('lookupCard', { read: ElementRef }) private card?: ElementRef<HTMLElement>;
  /** Staff are changing the hand-out: nothing is looked up until they press "Use this hand-out". */
  readonly editing = signal(false);
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly model = new ReliefQrModel(inject(ReliefQrApi));
  private readonly operations = inject(ReliefOperationsApi);
  private readonly relief = inject(ReliefApi);
  /**
   * Board 36 A: Program and Cycle are pickers. The lookup compares `expected_program_key` with the request's Tulong
   * program key and `expected_cycle_id` with its relief cycle, the same keys and IDs the program-rules list and the
   * relief-cycle list give. If a list cannot be read, that field stays a typed one.
   */
  readonly programs = signal<{ key: string; label: string }[] | null>(null);
  readonly cycles = signal<{ id: string; label: string; open: boolean }[] | null>(null);
  readonly listsRead = signal(false);
  readonly programOptions = computed(() => {
    const list = this.programs() ?? [],
      v = this.model.program();
    return v && !list.some((o) => o.key === v) ? [...list, { key: v, label: v + ' (from the request link)' }] : list;
  });
  readonly cycleOptions = computed(() => {
    const list = this.cycles() ?? [],
      v = this.model.cycle();
    return v && !list.some((o) => o.id === v) ? [...list, { id: v, label: v + ' (from the request link)', open: true }] : list;
  });
  readonly programLabel = computed(() => {
    const v = this.model.program();
    return this.programs()?.find((o) => o.key === v)?.label ?? v;
  });
  readonly cycleLabel = computed(() => {
    const v = this.model.cycle();
    return this.cycles()?.find((o) => o.id === v)?.label ?? v;
  });
  private lists: AbortController | null = null;
  /** Each relief program's published cycle: choosing the program fills in its cycle. */
  private ruleCycles = new Map<string, string>();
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
        this.editing.set(false);
        void this.readLists();
        if (this.allowed()) {
          this.model.update('program', (query?.get('program') ?? '').slice(0, 200));
          this.model.update('cycle', (query?.get('cycle') ?? '').slice(0, 36));
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.lists?.abort();
      this.model.clear();
    });
  }
  private async readLists() {
    this.lists?.abort();
    this.programs.set(null);
    this.cycles.set(null);
    this.listsRead.set(false);
    if (!this.allowed() || !this.enabled) return;
    const controller = (this.lists = new AbortController()),
      signal = controller.signal;
    const programs = (async () => {
      const out: { key: string; label: string }[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < LIST_PAGES; i++) {
        const page = await this.operations.programs(cursor, signal);
        for (const row of page.items) out.push({ key: row.program.key, label: row.program.label });
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      // Only programs with a published relief rule give relief, so only they are offered here (owner, 17 Dec 2026).
      const rules = handOutPrograms(await readProgramRules(this.operations, out, signal));
      this.ruleCycles = new Map(rules.filter((r) => r.cycleId).map((r) => [r.key, r.cycleId!]));
      return rules.map(({ key, label }) => ({ key, label }));
    })();
    const cycles = (async () => {
      const out: { id: string; label: string; open: boolean }[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < LIST_PAGES; i++) {
        const page = await this.relief.cycles({ cursor, limit: 50 }, signal);
        const now = Date.now();
        for (const c of page.items)
          out.push({
            id: c.id,
            // Flow 3 walk (17 Dec 2026): a code that is only a long ID is left out; staff know a cycle by its name.
            label: !c.code || c.code === c.name || /^[0-9a-f-]{20,}$/i.test(c.code) ? c.name : c.name + ' · ' + c.code,
            // Open now: not switched off, and today falls between its opening and closing dates.
            open: c.active !== false && !(Date.parse(c.opens_at) > now) && !(Date.parse(c.closes_at) < now),
          });
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      return out;
    })();
    const [p, c] = await Promise.allSettled([programs, cycles]);
    if (signal.aborted || controller !== this.lists) return;
    if (p.status === 'fulfilled') this.programs.set(p.value);
    if (c.status === 'fulfilled') this.cycles.set(c.value);
    this.listsRead.set(true);
    this.settle();
  }
  /**
   * With nothing chosen yet, the hand-out is this account's last one on this device, or else the only program and
   * the only relief cycle open now. A saved choice is used only while the lists still offer it (a cycle only while
   * it is open). A request link's program and cycle always come first.
   */
  private settle() {
    if (!this.allowed()) return;
    const saved = this.saved(),
      programs = this.programs(),
      cycles = this.cycles();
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
    this.fillCycle(false);
    if (!this.model.cycle()) {
      const open = cycles?.filter((o) => o.open) ?? [];
      const pick = cycles
        ? saved && open.some((o) => o.id === saved.cycle)
          ? saved.cycle
          : open.length === 1
            ? open[0].id
            : ''
        : (saved?.cycle ?? '');
      if (pick) this.model.update('cycle', pick);
    }
    this.auto();
  }
  private saved(): Handout | null {
    const id = this.access.signedIn()?.id;
    const all = load<Record<string, Handout>>(HANDOUT_KEY, {});
    const v = id ? all?.[id] : null;
    return v && typeof v.program === 'string' && typeof v.cycle === 'string' ? v : null;
  }
  private remember() {
    const id = this.access.signedIn()?.id;
    if (!id || !this.model.handoutSet()) return;
    const all = load<Record<string, Handout>>(HANDOUT_KEY, {});
    save(HANDOUT_KEY, { ...all, [id]: { program: this.model.program().trim(), cycle: this.model.cycle().trim() } });
  }
  setProgram(value: string) {
    this.model.update('program', value);
    this.fillCycle(true);
    this.remember();
    this.auto();
  }
  /** The cycle of the chosen program's published rule, when it is in the cycle list (always, or only if none is chosen). */
  private fillCycle(replace: boolean) {
    const id = this.ruleCycles.get(this.model.program());
    if (id && (replace || !this.model.cycle()) && this.cycles()?.some((o) => o.id === id)) this.model.update('cycle', id);
  }
  setCycle(value: string) {
    this.model.update('cycle', value);
    this.remember();
    this.auto();
  }
  setReference(value: string) {
    this.model.update('reference', value);
    this.auto();
  }
  done() {
    if (!this.model.handoutSet()) return;
    this.editing.set(false);
    this.auto();
  }
  /** A complete code with the hand-out chosen is looked up at once; the lookup itself changes nothing. */
  private auto() {
    if (!this.editing() && this.allowed() && this.enabled && this.model.ready() && !this.model.busy() && !this.model.result())
      void this.model.lookup();
  }
  lookup() {
    if (this.allowed() && this.enabled) {
      if (!this.model.result()) void this.model.lookup();
    } else this.model.clear();
  }
  /** The next family: the code and the result go, the hand-out stays, and a camera scan starts the camera again. */
  next(fromBottom = false) {
    const camera = this.capture?.lastSource() === 'camera' && !!this.model.reference();
    this.capture?.stop();
    this.capture?.message.set('');
    this.model.next();
    if (fromBottom) this.card?.nativeElement.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    if (camera && this.model.handoutSet() && !this.editing()) void this.capture?.start();
  }
}

type Handout = { program: string; cycle: string };
/** This device's last hand-out, per staff account: the program key and relief cycle ID only. */
const HANDOUT_KEY = 'relief-qr-handout';
