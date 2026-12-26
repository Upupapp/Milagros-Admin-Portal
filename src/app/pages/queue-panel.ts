import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can } from '../core/access';
import { TAB_ITEMS, Tab } from '../core/nav';
import { PageConfig } from '../core/page-config';
import { RECORD_SPECS } from '../core/records';
import { CHECKS, ResidentStore } from '../core/resident-store';
import { Icon } from '../core/ui';
import { phaseTone, statusText, toneOf } from '../core/status';
import { REQUEST_STAGES, nextSteps, stageOf } from '../core/workflow';

/**
 * The panel beside a queue: the selected record at a glance, and the way to its own page.
 * It never moves a record itself; every step is taken on the record's page, where its checks are.
 */
@Component({
  selector: 'app-queue-panel',
  // The panel is a card in its parent's row, so its own element steps out of the layout.
  host: { style: 'display: contents' },
  imports: [RouterLink, Icon],
  template: `
    @if (detail(); as d) {
      <section class="card stack rise d3" style="flex: 1 1 320px; gap: var(--s-3)" aria-labelledby="d-h" aria-live="polite">
        <div class="stack" style="gap: var(--s-1)">
          <span class="muted">{{ d.id }}</span>
          <h2 id="d-h" style="font-size: var(--fs-lg)">{{ d.title }}</h2>
          <span style="font-size: var(--fs-sm); color: var(--slate)">{{ d.meta }}</span>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(d.status)" style="align-self: flex-start">{{ statusText(d.status) }}</span>
        @if (d.stage >= 0) {
          <ol class="steps">
            @for (st of stages; track st; let i = $index) { <li [class.done]="i <= d.stage" [class.now]="i === d.stage"><span class="dot"></span>{{ statusText(st) }}</li> }
          </ol>
        }
        @if (d.checks.length) {
          <div class="stack" style="gap: var(--s-2)">
            @for (c of d.checks; track c.label) {
              <div class="wrap" style="align-items: center; gap: var(--s-2); font-size: var(--fs-sm); flex-wrap: nowrap">
                <span class="chip" [class]="'chip tone-' + (c.ok ? 'green' : 'gold')" style="width: 26px; height: 26px; border-radius: var(--r-sm)"><app-icon [name]="c.ok ? 'tick' : 'alert'" [size]="14" /></span>
                <span style="flex: 1; color: var(--text)">{{ c.label }}</span><span class="muted">{{ c.note }}</span>
              </div>
            }
          </div>
        }
        @if (d.review && d.steps.length) {
          @if (d.blocked) { <p class="muted" style="line-height: 1.5">{{ d.blocked }}</p> } @else { <a class="btn primary" [routerLink]="d.review" style="align-self: flex-start">Start the review</a> }
          @if (d.page) { <a class="btn small" [routerLink]="d.page" style="align-self: flex-start">Open the full record</a> }
        } @else if (d.page) {
          <!-- Every step is taken on the record's own page, where its checks and questions are. -->
          <p class="muted" style="line-height: 1.5">{{ d.review && d.status === 'Under Review' ? 'On hold as a possible duplicate. It is settled under Duplicate accounts.' : d.steps.length ? 'Next: ' + d.next + '.' : 'Nothing more to do on this record.' }}</p>
          <a class="btn" [class.primary]="d.steps.length > 0" [routerLink]="d.page" style="align-self: flex-start">Open the full record</a>
          @if (d.blocked) { <p class="muted" style="line-height: 1.5">{{ d.blocked }}</p> }
        } @else {
          <p class="muted">Nothing more to do on this record.</p>
        }
      </section>
    }
  `,
  styles: `
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .steps li { display: flex; align-items: center; gap: var(--s-2); } .steps .dot { width: 12px; height: 12px; border-radius: 50%; border: 2px solid #cbd5e1; flex: none; }
    .steps li.done .dot { background: var(--brand); border-color: var(--brand); } .steps li.now { color: var(--ink); font-weight: 500; }
  `,
})
export class QueuePanel {
  protected readonly statusText = statusText;
  private readonly access = inject(AccessService);
  private readonly residents = inject(ResidentStore);
  readonly tab = input.required<Tab>();
  readonly page = input.required<PageConfig>();
  /** The sub function's slug, for the record's address. */
  readonly slug = input.required<string>();
  /** The selected row. */
  readonly cells = input.required<(string | number)[]>();
  protected readonly stages = REQUEST_STAGES;

  /** The selected record, with the steps this person may take on it. */
  protected readonly detail = computed(() => {
    const p = this.page();
    const tab = this.tab();
    const r = this.cells();
    const col = (k: string) => p.cols?.findIndex((c) => c.key === k) ?? -1;
    const get = (k: string) => (col(k) >= 0 ? String(r[col(k)]) : '');
    const id = String(r[col(p.queue!.id)]);
    const person = this.access.current();
    const status = get('status');
    // Dokyu and Tulong grant per service or program; the others grant per sub function.
    const item = TAB_ITEMS[tab.key] ? get('item') : p.sub;
    const steps = nextSteps(tab.key, status).map((s) => ({ ...s, allowed: can(person, tab.key, item, s.action) }));
    const missing = Array.from(new Set(steps.filter((s) => !s.allowed).map((s) => s.action)));
    const c = CHECKS[get('name')] ?? [true, true, true];
    return {
      id: id,
      // Dokyu requests and Tulong applications have their own page.
      page:
        tab.key === 'dokyu' || tab.key === 'tulong'
          ? ['/requests', tab.key, id]
          : tab.key === 'residents' && this.residents.byName(get('name'))
            ? ['/residents/resident', this.residents.byName(get('name'))!.id]
            : RECORD_SPECS[tab.key + '/' + this.slug()]
              ? ['/', tab.key, this.slug(), id]
              : null,
      // A resident is verified through the review, never with one click.
      review:
        tab.key === 'residents' && this.residents.byName(get('name'))
          ? ['/residents/resident', this.residents.byName(get('name'))!.id, 'review']
          : null,
      title: get('item') || get('title') || get('name'),
      meta: [get('resident'), get('barangay') && 'Brgy. ' + get('barangay'), get('place'), get('idType')].filter(Boolean).join(' · '),
      status,
      stage: tab.key === 'dokyu' || tab.key === 'tulong' ? stageOf(status) : -1,
      checks:
        tab.key === 'residents'
          ? [
              { label: 'ID photo matches the selfie', ok: c[0], note: c[0] ? 'Matches' : 'Blurry photo' },
              { label: 'Address is in the barangay', ok: c[1], note: c[1] ? 'Confirmed' : 'Purok unclear' },
              { label: 'No duplicate account', ok: c[2], note: c[2] ? 'None found' : 'Possible duplicate' },
            ]
          : [],
      steps,
      next: steps
        .filter((x) => !x.danger)
        .map((x) => x.label.toLowerCase())
        .join(', or '),
      blocked: missing.length ? 'You can view this, but your access does not include: ' + missing.join(', ') + '.' : '',
    };
  });

  protected tone = (v: string | number) =>
    this.tab().key === 'sakuna' && this.slug() === 'incident-reports' ? phaseTone(String(v)) : toneOf(String(v));
}
