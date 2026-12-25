import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { dateTime } from '../../core/dates';
import { CurrentRound } from '../../core/relief-current-round';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import type { ProgramRuleSummary } from '../../core/relief-program-summary';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import { publishSavedAllowance, type UnfinishedAllowance } from '../../core/relief-unfinished';

type Row = ProgramRuleSummary & { unfinished: UnfinishedAllowance };

/** The programs with an allowance saved and not published; with `operation`, only those moving out of it or into it. */
export function unfinishedRows(list: ProgramRuleSummary[], operation = ''): Row[] {
  return list.filter(
    (p): p is Row => !!p.unfinished && (!operation || p.unfinished.fromId === operation || p.unfinished.cycleId === operation),
  );
}

/**
 * Matrix S S7.11 (25 Dec 2026): a program whose allowance was saved and not published, said on New operation, Operations
 * and an operation's own page. A move left half done (New operation was left part way) is finished here in one press,
 * publishing the allowance as it was saved; any other unpublished change is checked and published on the allowance page.
 */
@Component({
  selector: 'app-relief-unfinished',
  imports: [RouterLink],
  template: `
    @for (p of rows(); track p.key) {
      @let u = p.unfinished;
      <div class="rnote warn" role="status">
        <p>
          @if (u.move) {
            <b>{{ p.label }} didn’t finish moving to {{ u.cycleLabel }}.</b> Its allowance was saved {{ when(u.savedAt) }} but not published,
            {{ u.fromOpen ? 'so new requests still go into ' + u.fromLabel + '.' : 'and ' + u.fromLabel + ' is closed, so no operation takes requests for it.' }}
          } @else {
            <b>A change to what families get from {{ p.label }} isn’t published.</b> It was saved {{ when(u.savedAt) }}; families still get the published
            allowance.
          }
        </p>
        <div class="racts">
          @if (u.move && u.publishable) {
            <button type="button" class="btn small primary" [disabled]="busy()" (click)="finish(p)">{{ busy() === p.key ? 'Finishing…' : 'Finish the move' }}</button>
          }
          <a class="btn small" [routerLink]="['/sakuna/relief-and-logistics/program-rules', p.key]">{{ u.move && u.publishable ? 'Check it first' : 'Check and publish' }}</a>
        </div>
      </div>
    }
    @if (done()) {
      <p class="did-note" role="status">{{ done() }}</p>
    }
    @if (error()) {
      <p class="rnote bad" role="alert">{{ error() }}</p>
    }
  `,
  styles: `
    /* No box of its own: with nothing to say it leaves no gap in the page's column. */
    :host { display: contents; }
    .rnote { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); display: grid; gap: var(--s-2); }
    .rnote.warn { background: var(--gold-50); color: var(--gold-800); }
    .rnote.bad { background: var(--rose-50); color: var(--rose); }
    .rnote p { margin: 0; }
    .rnote b { font-weight: 500; }
    .racts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  `,
})
export class ReliefUnfinished {
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly current = inject(CurrentRound);
  private readonly operations = inject(ReliefOperationsApi);
  /** Only the programs moving out of, or into, this operation; every one when empty. */
  readonly operation = input('');
  /** After a move is finished (the page reads its operations again). */
  readonly finished = output<string>();
  readonly rows = computed(() => unfinishedRows(this.current.summaries(), this.operation()));
  /** The program being finished now, or ''. */
  readonly busy = signal('');
  readonly done = signal('');
  readonly error = signal('');
  protected readonly when = (at: string) => dateTime(at);
  /** Publishes the allowance as it was saved, then reads the programs again so every page shows where they give now. */
  async finish(p: Row) {
    if (this.busy()) return;
    this.busy.set(p.key);
    this.done.set('');
    this.error.set('');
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
      const why = await publishSavedAllowance(model, this.access.current().id, p.key, p.unfinished.cycleId);
      if (why) {
        this.error.set(p.label + ': ' + why);
        return;
      }
      this.done.set(`${p.label} moved. New requests go into ${p.unfinished.cycleLabel} from now on.`);
      await this.current.load(true, true);
      this.finished.emit(p.key);
    } finally {
      model.destroy();
      this.busy.set('');
    }
  }
}
