import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { describeError } from '../../core/api-client';
import { RegistryApi, type ResidentRequest, type ResidentRequests } from '../../core/registry-api';
import { peso } from '../../core/money';
import { fmtDate } from '../../core/dates';
import { statusText, toneOf } from '../../core/status';
import { Toasts } from '../../core/toast';

const day = (iso: string | null) => fmtDate(iso);

/**
 * On a resident's page: their Dokyu requests and Tulong applications, past records imported from the offices' logbooks
 * included, and the cash released to them in all (Esperanza's "Dokyu & Tulong Received", Kim 24 Nov 2026). Below,
 * imported past records that may be theirs but are linked to nobody, with Link for staff who import past records.
 */
@Component({
  selector: 'app-resident-requests',
  imports: [RouterLink],
  template: `
    <section class="card stack" style="gap: var(--s-2)" aria-labelledby="rq-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: baseline; gap: var(--s-2)">
        <h2 id="rq-h">Dokyu and Tulong</h2>
        @if (data(); as d) { @if (d.released_centavos) { <span class="muted">Assistance released in all: <b>{{ peso(d.released_centavos) }}</b></span> } }
      </div>
      @if (error()) { <p class="err" role="alert">{{ error() }}</p> }
      @if (data(); as d) {
        @if (d.items.length && compact()) {
          @for (r of d.items; track r.id) {
            <div class="line"><span><a class="link" [routerLink]="['/requests', r.kind, r.id]">{{ r.reference_no }}</a><small>{{ r.kind === 'dokyu' ? 'Dokyu' : 'Tulong' }} · {{ r.service }} · {{ day(r.submitted_at) }}</small></span><span [class]="'pill tone-' + tone(r.status)">{{ statusText(r.status) }}</span></div>
          }
        } @else if (d.items.length) {
          <div class="scroll-x"><table style="min-width: 640px"><caption class="sr-only">Requests and applications</caption>
            <thead><tr><th>Reference</th><th>Service</th><th>Status</th><th>Filed</th><th>Closed</th><th class="num">Amount</th></tr></thead>
            <tbody>
              @for (r of d.items; track r.id) {
                <tr>
                  <td><a class="link" [routerLink]="['/requests', r.kind, r.id]">{{ r.reference_no }}</a>@if (r.source === 'Imported') { <span class="pill plain tone-slate" title="A past record imported from the office's logbook">Imported</span> }</td>
                  <td>{{ r.kind === 'dokyu' ? 'Dokyu' : 'Tulong' }} · {{ r.service }}</td>
                  <td><span [class]="'pill tone-' + tone(r.status)">{{ statusText(r.status) }}</span></td>
                  <td>{{ day(r.submitted_at) }}</td>
                  <td>{{ day(r.closed_at) }}</td>
                  <td class="num">{{ r.amount_centavos === null ? '' : peso(r.amount_centavos) }}</td>
                </tr>
              }
            </tbody>
          </table></div>
        } @else { <p class="muted">No Dokyu requests or Tulong applications yet.</p> }
        @if (d.withheld.length) { <p class="muted">Not shown: {{ withheldText(d.withheld) }}, which your access does not include.</p> }
        @if (d.possible.length) {
          <h3>Past records that may be this resident's</h3>
          <p class="muted">Imported from an office logbook and linked to nobody yet: the name agrees with this resident.</p>
          @for (r of d.possible; track r.id) {
            <div class="line"><span>{{ r.reference_no }} · {{ r.service }} · {{ statusText(r.status) }} · {{ day(r.closed_at) }}@if (r.amount_centavos !== null) { · {{ peso(r.amount_centavos) }} }<small>Name in the file: {{ r.name_in_file }}</small></span>
              <button type="button" class="btn small" [disabled]="busy() === r.id" (click)="link(r)">{{ busy() === r.id ? 'Linking…' : 'Link to this resident' }}</button></div>
          }
        }
      }
    </section>
  `,
  styles: `
    .num { font-variant-numeric: tabular-nums; }
    .err { color: var(--rose); margin: 0; }
    .line { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-1) 0; border-top: 1px solid var(--line); }
    .line small { display: block; color: var(--muted); }
    h3 { margin: var(--s-2) 0 0; font-size: var(--fs-md); }
  `,
})
export class ResidentRequestsCard {
  protected readonly statusText = statusText;
  private readonly api = inject(RegistryApi);
  private readonly toasts = inject(Toasts);
  readonly accountId = input.required<string>();
  /** A side rail (a walk-in's record): one line per request instead of the table. */
  readonly compact = input(false);
  /** How many requests and applications were read, for the page's tab label. */
  readonly count = output<number>();
  protected readonly data = signal<ResidentRequests | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly busy = signal('');
  private seq = 0;

  constructor() {
    effect(() => {
      const id = this.accountId();
      untracked(() => void this.load(id));
    });
  }
  private async load(id: string) {
    const mine = ++this.seq;
    this.loading.set(true);
    this.error.set('');
    try {
      const d = await this.api.residentRequests(id);
      if (mine === this.seq) {
        this.data.set(d);
        this.count.emit(d.items.length);
      }
    } catch (e) {
      if (mine === this.seq) this.error.set(describeError(e));
    } finally {
      if (mine === this.seq) this.loading.set(false);
    }
  }
  protected async link(r: ResidentRequest) {
    this.busy.set(r.id);
    this.error.set('');
    try {
      await this.api.linkPastRecord(r.id, this.accountId(), r.version);
      this.toasts.success(r.reference_no + ' is linked to this resident now.');
      await this.load(this.accountId());
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.busy.set('');
    }
  }
  protected peso = peso;
  protected day = day;
  protected tone = (s: string) => toneOf(s);
  protected withheldText = (w: string[]) => w.map((k) => (k === 'dokyu' ? 'Dokyu requests' : 'Tulong applications')).join(' and ');
}
