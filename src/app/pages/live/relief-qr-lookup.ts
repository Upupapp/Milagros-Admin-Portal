import { Component, DestroyRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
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
import { ReliefApi } from '../../core/relief-api';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';

/** At most this many pages of each list are read for the pickers; a value past them still comes in from a request link. */
const LIST_PAGES = 5;

@Component({
  selector: 'app-live-relief-qr-lookup',
  imports: [FormsModule, RouterLink, ReliefQrCapture, ReliefQrResult, ReliefPhysicalPage, Icon, ReliefTabs],
  template: `
    <header class="rhead">
      <h1>QR distribution lookup</h1>
      <span class="sp"></span>
      @if (allowed() && enabled) {
        <a class="rlink" routerLink="/sakuna/relief-and-logistics/program-rules">Program rules<app-icon name="chevron" [size]="14" /></a>
      }
    </header>
    @if (canOpen()) {
      <app-relief-tabs active="handoff" />
    }
    @if (!allowed() || !enabled) {
      <p class="rnote" role="status">Use your own authorized relief staff account on the live system. No reference lookup is available here.</p>
    } @else {
      <div class="qrgrid">
        <app-relief-qr-capture [disabled]="model.busy()" (decoded)="model.update('reference', $event)" />
        <form class="rcard" (ngSubmit)="lookup()" aria-labelledby="qr-check-title">
          <div class="rtitle">
            <app-icon name="search" [size]="18" class="ttl" />
            <h2 id="qr-check-title">Check current request</h2>
            <span class="sp"></span>
            <span class="pill plain tone-slate">Prefilled when opened from a request</span>
          </div>
          <div class="rgrid2">
            @if (programs(); as list) {
              <label class="rfield"
                >Program<select name="program" required [ngModel]="model.program()" (ngModelChange)="model.update('program', $event)" [disabled]="model.busy()">
                  <option value="">Choose a program</option>
                  @for (o of programOptions(); track o.key) {
                    <option [value]="o.key">{{ o.label }}</option>
                  }
                </select></label
              >
            } @else {
              <label class="rfield"
                >Program<input
                  type="text"
                  maxlength="200"
                  autocomplete="off"
                  [ngModel]="model.program()"
                  name="program"
                  (ngModelChange)="model.update('program', $event)"
                  [disabled]="model.busy()"
                  [placeholder]="listsRead() ? 'Program key' : 'Reading programs…'"
                  required
              /></label>
            }
            @if (cycles(); as list) {
              <label class="rfield"
                >Relief cycle<select name="cycle" required [ngModel]="model.cycle()" (ngModelChange)="model.update('cycle', $event)" [disabled]="model.busy()">
                  <option value="">Choose a cycle</option>
                  @for (o of cycleOptions(); track o.id) {
                    <option [value]="o.id">{{ o.label }}</option>
                  }
                </select></label
              >
            } @else {
              <label class="rfield"
                >Cycle ID<input
                  type="text"
                  maxlength="36"
                  autocomplete="off"
                  [ngModel]="model.cycle()"
                  name="cycle"
                  (ngModelChange)="model.update('cycle', $event)"
                  [disabled]="model.busy()"
                  [placeholder]="listsRead() ? 'Relief cycle ID' : 'Reading cycles…'"
                  required
              /></label>
            }
          </div>
          @if (listsRead() && (!programs() || !cycles())) {
            <p class="rhint">
              {{ !programs() && !cycles() ? 'The program and cycle lists' : !programs() ? 'The program list' : 'The cycle list' }} could not be read with your
              access. Copy the values from the program and coverage records, or open this lookup from a physical request record.
            </p>
          }
          <label class="rfield"
            >Readable relief reference<input
              type="text"
              maxlength="2048"
              autocomplete="off"
              spellcheck="false"
              autocapitalize="off"
              placeholder="MLG-RD1.… from the resident’s relief request"
              [ngModel]="model.reference()"
              name="reference"
              (ngModelChange)="model.update('reference', $event)"
              [disabled]="model.busy()"
              required
              aria-describedby="reference-help"
          /></label>
          <p id="reference-help" class="rhint">The whole MLG-RD1 code. Resident ID QR codes don’t work here.</p>
          <div class="racts">
            <button class="btn primary" type="submit" [disabled]="model.busy()">Check current request</button>
            <button class="btn" type="button" (click)="clear()">Clear</button>
          </div>
          <div class="result">
            @if (model.busy()) {
              <p class="rhint" role="status">Checking current access, request and recipient…</p>
            }
            @if (model.error()) {
              <p class="rnote bad" role="alert">{{ model.error() }}</p>
            }
            @if (model.result(); as result) {
              <app-relief-qr-result [result]="result" (open)="model.open()" />
            } @else if (!model.busy() && !model.error()) {
              <p class="empty"><app-icon name="info" [size]="16" />The request, the recipient and the physical steps show here after a check.</p>
            }
          </div>
        </form>
      </div>
      @if (model.result(); as result) {
        @if (model.physicalOpen() && model.binding(); as binding) {
          <section class="rcard">
            <h2>Current authorized physical workflow</h2>
            <p>
              Recipient verification and physical confirmation are separate staff steps. Current rules, coverage, stock and permissions are checked again before
              anything is recorded.
            </p>
            <app-live-relief-physical [lookupIntakeId]="result.intake.id" [distributionReference]="binding" [lookupRecipient]="result.recipient" />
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
    .empty{flex:1 1 auto;min-height:4rem;margin:0;display:flex;align-items:center;justify-content:center;gap:var(--s-2);padding:var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);color:var(--muted);font-size:var(--fs-sm);text-align:center}`,
  ],
})
export class ReliefQrLookupPage {
  @ViewChild(ReliefQrCapture) private capture?: ReliefQrCapture;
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
  readonly cycles = signal<{ id: string; label: string }[] | null>(null);
  readonly listsRead = signal(false);
  readonly programOptions = computed(() => {
    const list = this.programs() ?? [],
      v = this.model.program();
    return v && !list.some((o) => o.key === v) ? [...list, { key: v, label: v + ' (from the request link)' }] : list;
  });
  readonly cycleOptions = computed(() => {
    const list = this.cycles() ?? [],
      v = this.model.cycle();
    return v && !list.some((o) => o.id === v) ? [...list, { id: v, label: v + ' (from the request link)' }] : list;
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
      return out;
    })();
    const cycles = (async () => {
      const out: { id: string; label: string }[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < LIST_PAGES; i++) {
        const page = await this.relief.cycles({ cursor, limit: 50 }, signal);
        for (const c of page.items) out.push({ id: c.id, label: c.name + ' · ' + c.code });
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
  }
  lookup() {
    if (this.allowed() && this.enabled) void this.model.lookup();
    else this.model.clear();
  }
  clear() {
    this.capture?.stop();
    this.model.clear();
  }
}
