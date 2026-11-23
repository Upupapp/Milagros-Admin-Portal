import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { fmtDate } from '../../core/dates';
import { ImportsApi, canImportTulong, canLinkImported } from '../../core/imports-api';
import { ResidentRow, ResidentsApi } from '../../core/residents-api';
import { RequestDetail } from '../../core/services-api';

/**
 * Historical imports: on an imported past Tulong record, where it came from ("Imported from <file>, row N"), what the
 * file said, and, while no resident is linked, "Link to a resident" (search the registry, then link).
 */
@Component({
  selector: 'app-imported-record',
  imports: [RouterLink],
  template: `
    @if (d().imported; as im) {
      <div class="imp stack">
        <p>Imported from {{ im.filename }}, row {{ im.file_row }} (@if (canOpenImport()) {<a class="link" [routerLink]="['/tulong/imports', im.import_id]">{{ im.import_ref }}</a>} @else {<span>{{ im.import_ref }}</span>}).</p>
        <dl class="facts">
          <div><dt>Name in the file</dt><dd>{{ im.name_in_file }}</dd></div>
          @if (im.birthdate) { <div><dt>Birthdate in the file</dt><dd>{{ date(im.birthdate) }}</dd></div> }
          @if (im.reference) { <div><dt>Reference no. in the file</dt><dd>{{ im.reference }}</dd></div> }
          @if (im.amount_centavos !== null) { <div><dt>Amount</dt><dd>{{ peso(im.amount_centavos) }}</dd></div> }
          @if (im.remarks) { <div><dt>Remarks in the file</dt><dd>{{ im.remarks }}</dd></div> }
        </dl>
        @if (!im.linked) {
          <p class="note warn" role="status">Not linked to a resident yet.</p>
          @if (canLink()) {
            <form class="wrap find" (submit)="$event.preventDefault(); search()" role="search" aria-label="Find the resident">
              <label class="sr-only" for="ir-q">Name, resident number or mobile</label>
              <input id="ir-q" type="search" [value]="q()" (input)="q.set($any($event.target).value)" placeholder="Name, resident number or mobile" />
              <button type="submit" class="btn small" [disabled]="busy() || q().trim().length < 2">Find the resident</button>
            </form>
            @if (found(); as list) {
              @if (!list.length) { <p class="muted" role="status">No resident matches. Try another name or the resident number.</p> }
              <ul class="hits">
                @for (r of list; track r.id) {
                  <li><span><b>{{ r.name }}</b> · {{ r.residentNo }} · {{ r.barangay }}@if (r.birthdate) { · born {{ date(r.birthdate) }} }</span>
                    <button type="button" class="btn small primary" [disabled]="busy()" (click)="link(r)">Link to this resident</button></li>
                }
              </ul>
            }
          }
        } @else { <p class="muted">Linked to {{ d().applicant_name }}.</p> }
        @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
      </div>
    }
  `,
  styles: `
    .imp { gap: var(--s-2); padding-top: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--s-2); margin: 0; } .facts dt { color: var(--muted); font-size: var(--fs-xs); } .facts dd { margin: 0; }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .find { gap: var(--s-2); align-items: center; } .find input { flex: 1 1 14rem; min-height: var(--ctl); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; }
    .hits { display: flex; flex-direction: column; gap: var(--s-1); margin: 0; padding: 0; list-style: none; }
    .hits li { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-1) 0; border-bottom: 1px solid var(--line); }
    .link { color: var(--brand-700); }
  `,
})
export class ImportedRecord {
  private readonly access = inject(AccessService);
  private readonly residents = inject(ResidentsApi);
  private readonly imports = inject(ImportsApi);
  readonly d = input.required<RequestDetail>();
  /** The record after linking, to replace the page's copy. */
  readonly linked = output<RequestDetail>();

  protected readonly q = signal('');
  protected readonly found = signal<ResidentRow[] | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly date = fmtDate;
  protected readonly canLink = computed(() => canLinkImported(this.access.current(), this.d().item));
  protected readonly canOpenImport = computed(() => canImportTulong(this.access.current()));
  protected peso(c: number) {
    return '₱' + (c / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  protected async search() {
    const q = this.q().trim();
    if (q.length < 2 || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      this.found.set((await this.residents.residents({ q, limit: 10 })).items);
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async link(r: ResidentRow) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const next = await this.imports.linkResident(this.d().id, this.d().version, r.id);
      this.found.set(null);
      this.q.set('');
      this.linked.emit(next);
    } catch (e) {
      this.error.set(
        e instanceof ApiError && e.code === 'NOT_IMPORTED' ? 'Only records imported from a file can be linked here.' : describeError(e),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
