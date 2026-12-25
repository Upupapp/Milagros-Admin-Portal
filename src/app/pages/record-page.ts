import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { PageData } from '../core/page-data';
import { PageStore } from '../core/page-store';
import { pageFor } from '../core/pages';
import { RECORD_SPECS, RecordAction, RecordStore } from '../core/records';
import { QUEUE_SLUG, RequestStore, SAMPLE_PAYMENT } from '../core/request-store';
import { ResidentStore } from '../core/resident-store';
import { Icon } from '../core/ui';
import { statusText, toneOf } from '../core/status';
import { releaseNeeds } from './step-owner';
import { NotHere } from './not-here';
import { SampleNotice } from './sample-notice';
import { barangayName } from '../core/barangays';

/** A record's own page: what it is, what has happened to it, and the next step. */
@Component({
  selector: 'app-record-page',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, SampleNotice],
  template: `
    <app-sample-notice />
    @if (rec(); as r) {
      <section class="banner rise">
        <span class="chip"><app-icon [name]="r.spec.icon" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ r.title }}</h1>
          <p>{{ r.subtitle }}</p>
        </div>
        @if (r.status) { <span class="pill" [class]="'pill tone-' + tone(r.status)">{{ statusText(r.status) }}</span> }
        <a class="btn" [routerLink]="['/', r.tab, r.sub]">Back to {{ r.back }}</a>
      </section>

      @if (r.spec.stages; as stages) {
        <ol class="stepper" aria-label="Progress">
          @for (s of stages; track s; let i = $index) { <li [class.done]="i < r.stage" [class.now]="i === r.stage"><span>{{ i + 1 }}</span>{{ statusText(s) }}</li> }
          @if (r.stage < 0) { <li class="now"><span>!</span>{{ statusText(r.status) }}</li> }
        </ol>
      }

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-3)">
          <div class="tabs" role="tablist">
            <button type="button" role="tab" [attr.aria-selected]="view() === 'details'" [class.on]="view() === 'details'" (click)="view.set('details')">Details</button>
            <button type="button" role="tab" [attr.aria-selected]="view() === 'activity'" [class.on]="view() === 'activity'" (click)="view.set('activity')">Activity ({{ r.activity.length }})</button>
          </div>
          @if (view() === 'details') {
            <dl class="facts">
              @for (f of r.facts; track f[0]) { <div><dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd></div> }
            </dl>
            @for (l of r.related; track l.label) { <a class="line" [routerLink]="l.path" [queryParams]="l.query"><span><b>{{ l.label }}</b><small>{{ l.sub }}</small></span><span class="btn small">Open</span></a> }
            @if (r.spec.note) { <p class="muted" style="line-height: 1.5">{{ r.spec.note }}</p> }
          } @else {
            @for (a of r.activity.slice().reverse(); track $index) { <div class="line"><span>{{ a.what }}</span><span class="muted">{{ a.by }} · {{ a.at }}</span></div> }
          }
        </section>

        <section class="card stack" style="flex: 1 1 300px; gap: var(--s-2)" aria-labelledby="rp-h" aria-live="polite">
          <h2 id="rp-h">Next step</h2>
          @if (asking(); as step) {
            <label class="field">{{ step.ask!.label }}@if (step.ask!.number || step.ask!.min > 0) {<span class="req-mark" aria-hidden="true">*</span>}
              @if (step.ask!.number) { <input type="number" min="0" max="100" [attr.aria-required]="step.ask!.number || step.ask!.min > 0 ? 'true' : null" [value]="answer()" (input)="answer.set($any($event.target).value)" /> }
              @else { <textarea rows="3" [attr.aria-required]="step.ask!.number || step.ask!.min > 0 ? 'true' : null" [value]="answer()" (input)="answer.set($any($event.target).value)" [placeholder]="step.ask!.placeholder ?? ''"></textarea> }
            </label>
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn" [class.primary]="!step.danger" [class.danger]="step.danger" [attr.aria-describedby]="releaseHint() ? 'rel-needs' : null" [disabled]="!answerOk()" (click)="run(step)">{{ step.label }}</button>
              <button type="button" class="btn" (click)="asking.set(null)">Cancel</button>
            </div>
            @if (releaseHint()) { <p id="rel-needs" style="margin: 0; font-size: var(--fs-sm); color: var(--gold-800)">{{ releaseHint() }}</p> }
          } @else {
            @for (s of r.steps; track s.label) {
              <button type="button" class="btn" [class.primary]="$first && s.allowed && !s.danger" [class.danger]="s.danger" [disabled]="!s.allowed" (click)="take(s)">{{ s.label }}</button>
            }
            @if (!r.steps.length) { <p class="muted">Nothing more to do on this {{ r.spec.noun.toLowerCase() }}.</p> }
            @if (r.missing) { <p class="muted">You can view this, but your access does not include: {{ r.missing }}.</p> }
            @for (l of r.links; track l.path) { <a class="btn" [routerLink]="l.path">{{ l.label }}</a> }
          }
        </section>
      </div>
    } @else {
      <app-not-here what="record" [why]="whyNot()" [to]="['/', params().tab, params().sub]" label="Back to the list" />
    }
  `,
})
export class RecordPage {
  protected readonly statusText = statusText;
  private readonly access = inject(AccessService);
  private readonly data = inject(PageData);
  private readonly store = inject(RecordStore);
  private readonly residents = inject(ResidentStore);
  private readonly pages = inject(PageStore);
  private readonly requests = inject(RequestStore);
  protected readonly params = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => ({ tab: p.get('tab') ?? '', sub: p.get('sub') ?? '', id: p.get('id') ?? '' }))),
    { initialValue: { tab: '', sub: '', id: '' } },
  );
  protected readonly view = signal<'details' | 'activity'>('details');
  protected readonly asking = signal<RecordAction | null>(null);
  protected readonly answer = signal('');

  protected readonly whyNot = computed(() =>
    this.filtered()
      ? 'The portal is filtered to ' +
        barangayName(this.filtered()) +
        '. Choose "Whole LGU" in the top bar, or the record may be in another barangay.'
      : 'It may be outside your barangays or items, or the link may be wrong.',
  );
  protected readonly filtered = computed(() => (this.access.scopeFilter() === 'ALL' ? '' : this.access.scopeFilter()));

  constructor() {
    // Another record starts clean: no half-typed answer carried over.
    effect(() => {
      this.params();
      this.asking.set(null);
      this.answer.set('');
      this.view.set('details');
    });
  }

  /** The record, if this person can open its list and it is among the rows they may see. */
  protected readonly rec = computed(() => {
    const { tab, sub, id } = this.params();
    const key = tab + '/' + sub;
    const spec = RECORD_SPECS[key];
    const page = pageFor(tab, sub);
    const me = this.access.current();
    if (!spec || !page?.cols || !canOpenSub(me, tab, sub)) return null;
    const col = (k: string) => page.cols!.findIndex((c) => c.key === k);
    const row = this.data.rows(tab, sub).find((r) => String(r.cells[col(spec.id)]) === id);
    if (!row) return null;
    const g = (k: string) => String(row.cells[col(k)] ?? '');
    const status = col('status') >= 0 ? g('status') : '';
    const item = spec.item?.(g) ?? page.sub;
    const steps = spec.steps(status, g).map((s) => ({ ...s, allowed: can(me, tab, item, s.action) }));

    const related: { label: string; sub: string; path: (string | number)[]; query?: Record<string, string> }[] = [];
    // FE-39: in an API build the resident and request pages read the server, which has none of these sample records, so a
    // sample record (a page under <app-sample-notice>) links to neither: "That resident is not here" is a dead end.
    const sampleOnly = this.access.mode === 'api';
    const who = spec.resident && !sampleOnly ? this.residents.forResidents().find((x) => x.name === spec.resident!(g)) : undefined;
    if (who)
      related.push({
        label: who.name,
        sub: 'Resident · Brgy. ' + who.barangay + ' · ' + who.status,
        path: ['/residents/resident', who.id],
      });
    // A payment belongs to the request it paid for: a walk-in's by its reference, a sample one by the sample list.
    const paidFor =
      key === 'payments/transactions'
        ? (this.requests.all().find((x) => x.payment.reference === id)?.id ??
          Object.keys(SAMPLE_PAYMENT).find((k) => SAMPLE_PAYMENT[k] === id))
        : undefined;
    const req = paidFor ? (['dokyu', paidFor] as [string, string]) : spec.request?.(g);
    if (req && !sampleOnly && canOpenSub(me, req[0], QUEUE_SLUG[req[0] as 'dokyu' | 'tulong'])) {
      const qp = pageFor(req[0], QUEUE_SLUG[req[0] as 'dokyu' | 'tulong'])!;
      const ref = qp.cols!.findIndex((c) => c.key === 'ref');
      if (this.data.rows(req[0], QUEUE_SLUG[req[0] as 'dokyu' | 'tulong']).some((x) => String(x.cells[ref]) === req[1]))
        related.push({ label: req[1], sub: 'The full request, with its requirements and history', path: ['/requests', req[0], req[1]] });
    }

    return {
      spec,
      key,
      id,
      tab,
      sub,
      back: page.sub.toLowerCase(),
      title: spec.title(g),
      subtitle: spec.subtitle(g),
      status,
      statusKey: spec.statusKey?.(g) ?? key + '/' + id,
      stage: spec.stages ? spec.stages.indexOf(status) : -1,
      // What was typed in the page's own form fields (an advisory's message) is part of the record.
      facts: [
        ...spec.facts(g),
        ...(page.form ?? []).map((f): [string, string] => [
          f.label,
          this.pages.extras(key, String(row.cells[0]))[f.key] || 'Not written yet',
        ]),
      ],
      steps,
      related,
      links: (spec.links ?? []).filter((l) => {
        const [, t, sl] = l.path.split('/');
        return canOpenSub(me, t, sl);
      }),
      missing: Array.from(new Set(steps.filter((s) => !s.allowed).map((s) => s.action))).join(', '),
      activity: [{ what: spec.first(g), by: 'Sample record', at: 'Sample date' }, ...this.store.notesOf(key + '/' + id)],
    };
  });

  protected readonly answerOk = computed(() => {
    const ask = this.asking()?.ask;
    if (!ask) return true;
    const a = this.answer().trim();
    if (ask.number) return a !== '' && Number(a) >= 0 && Number(a) <= 100;
    if (ask.placeholder === 'SEND') return a === 'SEND';
    return a.length >= ask.min;
  });

  /** Under a grey Release (or Record the payout) button: what is still missing. */
  protected readonly releaseHint = computed(() => {
    const s = this.asking();
    return s?.to === 'Released' && s.ask && !this.answerOk() ? releaseNeeds([s.ask.label]) : '';
  });

  protected take(step: RecordAction & { allowed: boolean }) {
    if (!step.allowed) return;
    this.answer.set('');
    if (step.ask) this.asking.set(step);
    else this.run(step);
  }
  protected run(step: RecordAction) {
    const r = this.rec()!;
    // Checked again here: the button is not the only way in.
    if (!this.answerOk() || !r.steps.find((s) => s.label === step.label)?.allowed) return;
    const a = step.ask?.number ? String(Math.round(Number(this.answer()))) : this.answer().trim();
    // A refund of a payment taken on a request also puts that request back to waiting for payment.
    const paid =
      r.key === 'payments/transactions' && step.to === 'Refunded'
        ? this.requests.all().find((x) => x.payment.reference === r.id)
        : undefined;
    if (paid) this.requests.reversePayment(paid, a, this.access.actor());
    if (r.key === 'payments/transactions' && step.to === 'Paid')
      this.requests.paidOutside(r.id, r.facts.find((f) => f[0] === 'Receipt type')?.[1] ?? 'Onsite', this.access.actor());
    this.store.act(r.key + '/' + r.id, r.statusKey, r.status, step, a, this.access.actor(), r.title);
    this.asking.set(null);
  }
  protected tone = toneOf;
}
