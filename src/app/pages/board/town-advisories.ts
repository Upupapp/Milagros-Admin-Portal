import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { ApiError, describeError } from '../../core/api-client';
import { AlertsApi } from '../../core/alerts-api';
import { dateTime } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { TownAdvisory, townAdvisories } from '../../core/town-advisories';
import { BOARD_STYLES } from './board-kit';

const LEVEL = { danger: 'Danger', warning: 'Warning', info: 'Information' };
const TONE = { danger: 'rose', warning: 'gold', info: 'blue' };

/**
 * Decided 26 Dec 2026: what the whole municipality is told now, for staff limited to some barangays. A resident at the barangay
 * hall asks about an advisory from the app, and until now the staff there couldn't read it. To read only; the words are the ones
 * residents see.
 */
@Component({
  selector: 'app-town-advisories',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="bcard town" aria-labelledby="town-h">
      <div class="th"><h2 id="town-h">For the whole municipality</h2><span>In effect now, as residents read them. The MDRRMO writes these.</span></div>
      @if (error()) {
        <p class="line" role="status">{{ rows().length ? 'Couldn’t be read again just now. These are from ' + readAt() + '.' : 'Couldn’t be read, so there may be one in effect. ' + error() }}
          <button type="button" class="btn small" [disabled]="loading()" (click)="load()">Check again</button></p>
      } @else if (loading() && !rows().length) { <p class="line" role="status">Reading…</p> }
      @else if (!rows().length) { <p class="line" role="status">None is in effect now.</p> }
      @for (a of rows(); track a.id) {
        <details [open]="rows().length === 1">
          <summary><span [class]="'tag tone-' + tone(a)">{{ level(a) }}</span><b>{{ a.title }}</b><span class="until">{{ a.expires_at ? 'Until ' + when(a.expires_at) : '' }}</span></summary>
          <div class="in">
            @if (a.body) { <p>{{ a.body }}</p> }
            @if (a.protective_action) { <div><h3>What to do</h3><p>{{ a.protective_action }}</p></div> }
            @if (a.assistance) { <div><h3>Available assistance</h3><p>{{ a.assistance }}</p></div> }
            @if (a.authority) { <small>From {{ a.authority }}{{ a.issued_at ? ', since ' + when(a.issued_at) : '' }}</small> }
          </div>
        </details>
      }
    </section>
  `,
  styles:
    BOARD_STYLES +
    `
    .town { padding: 0; overflow: hidden; }
    .th { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-1) var(--s-3); padding: var(--s-4); }
    .th h2 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .th span, .until, small { font-size: var(--fs-sm); color: var(--muted); }
    .line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; padding: 0 var(--s-4) var(--s-4); font-size: var(--fs-sm); color: var(--text); }
    details { border-top: 1px solid var(--line); }
    summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-3) var(--s-4); cursor: pointer; }
    summary:hover { background: var(--brand-wash); }
    summary b { flex: 1 1 14rem; min-width: 0; font-size: var(--fs-md); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .in { display: grid; gap: var(--s-3); padding: 0 var(--s-4) var(--s-4); }
    .in p { margin: 0; font-size: var(--fs-md); color: var(--text); white-space: pre-line; overflow-wrap: anywhere; }
    h3 { margin: 0 0 var(--s-1); font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
  `,
})
export class TownAdvisories {
  private readonly api = inject(AlertsApi);
  private readonly serverClock = inject(ServerClock);
  protected readonly rows = signal<TownAdvisory[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly readAt = signal('');
  protected readonly when = (at: string) => dateTime(at);
  private abort?: AbortController;

  constructor() {
    void this.load();
    // Read again every two minutes while the page is open: on a storm night a new one is out while the desk keeps this page open.
    const tick = setInterval(() => void this.load(), 120_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      this.abort?.abort();
    });
  }
  async load() {
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    try {
      const rows = await townAdvisories(this.api, abort.signal);
      if (abort.signal.aborted) return;
      this.rows.set(rows);
      this.readAt.set(dateTime(new Date(this.serverClock.now()).toISOString()));
      this.error.set('');
    } catch (e) {
      if (!abort.signal.aborted) this.error.set(e instanceof ApiError ? describeError(e) : 'Check the connection.');
    } finally {
      if (!abort.signal.aborted) this.loading.set(false);
    }
  }
  protected level(a: TownAdvisory) {
    return LEVEL[a.level ?? 'info'];
  }
  protected tone(a: TownAdvisory) {
    return TONE[a.level ?? 'info'];
  }
}
