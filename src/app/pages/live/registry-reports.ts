import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { BARANGAYS } from '../../core/barangays';
import { NOT_STATED } from '../../core/display-text';
import { tabByKey } from '../../core/nav';
import { RegistryApi, canExportRegistry, type CoveragePreview, type PopulationPreview } from '../../core/registry-api';
import { Icon } from '../../core/ui';
import { AgeCard, AgeCards, AgeTotal } from '../age-cards';
import { PageFrame } from '../page-frame';
import { exportError, fileNameOf, saveBlob } from './export-buttons';
import { Toasts } from '../../core/toast';
import { num } from '../../core/money';
import { exportFileName } from '../../core/file-names';
import { InfoTip } from '../info-tip';

/** The report's age groups, by the label the server prints: the card's name, its ages and how tall its figure stands. */
const AGE_CARDS: Record<string, [name: string, ages: string, tall: number]> = {
  '0-5': ['Under 6', '0–5 years', 17],
  '6-12': ['School age', '6–12 years', 22],
  '13-17': ['Teens', '13–17 years', 25],
  '18-30': ['Youth', '18–30 years', 28],
  '31-59': ['Adults', '31–59 years', 28],
  '60 and over': ['Seniors', '60 and over', 28],
  'Age not recorded': ['No age', 'No birth date', 0],
};
/** An older server's word for the column that reads "Not stated" since 2 Jan 2027. */
const OLD_NOT_STATED = 'Sex not recorded';
/** The age table's columns as the server sends them; any other table stays a table. */
const AGE_COLUMNS = [NOT_STATED, OLD_NOT_STATED].map((c) => `Age group|Male|Female|${c}|Total`);

/**
 * Residents › Resident registry › Reports (API mode): Esperanza's registry reports, tailored to Milagros (Kim, 24 Nov
 * 2026). Population Summary (PDF, Excel) and Resident Profiling Coverage (CSV, PDF), for one barangay or all the
 * person covers, with an on-screen preview. Signature names are printed on the file and never saved.
 */
@Component({
  selector: 'app-registry-reports',
  imports: [PageFrame, RouterLink, Icon, InfoTip, AgeCards],
  template: `
    <app-page-frame [tab]="tab" active="resident-registry" title="Registry reports" desc="Population Summary and Profiling Coverage reports." [live]="true">
      <a inBanner class="btn light" routerLink="/residents/resident-registry">Back to the registry</a>
    </app-page-frame>
    @if (!allowed()) { <p class="card" role="status">Your access does not include exporting the resident registry. Ask the person who manages Access control for Export on the Resident registry.</p> } @else {
    <section class="card stack rise" style="gap: var(--s-3)" aria-labelledby="ps-h">
      <div class="named"><h2 id="ps-h">Population Summary</h2>
        <app-info about="Population Summary"><p>Residents by age and sex, sectors, and households and families, as of today. For one barangay, or for every barangay you cover (then also by barangay). Everyone living in the registry is counted: registered residents and household members.</p></app-info></div>
      <div class="form">
        <label>Barangay<select [value]="psBrgy()" (change)="psBrgy.set($any($event.target).value); psPreview.set(null)">
          <option value="">All barangays you cover</option>@for (b of barangays; track b) { <option [value]="b">{{ b }}</option> }</select></label>
        <label>Prepared by<input type="text" maxlength="80" [value]="prepared()" (input)="prepared.set($any($event.target).value)" /></label>
        @if (!psBrgy()) { <label>Noted by (head of office)<input type="text" maxlength="80" [value]="noted()" (input)="noted.set($any($event.target).value)" placeholder="Name, or leave blank to sign by hand" /></label> }
        <label>{{ psBrgy() ? 'Approved by (Punong Barangay)' : 'Approved by (Municipal Mayor)' }}<input type="text" maxlength="80" [value]="approved()" (input)="approved.set($any($event.target).value)" placeholder="Name, or leave blank to sign by hand" /></label>
      </div>
      <div class="wrap" style="gap: var(--s-2)">
        <button type="button" class="btn" [disabled]="!!psBusy()" (click)="previewPopulation()">{{ psBusy() === 'ps-view' ? 'Loading…' : 'Preview' }}</button>
        <button type="button" class="btn primary" [disabled]="!!psBusy()" (click)="download('population-summary', 'pdf')"><app-icon name="download" [size]="16" />{{ psBusy() === 'population-summary-pdf' ? 'Preparing…' : 'Download PDF' }}</button>
        <button type="button" class="btn" [disabled]="!!psBusy()" (click)="download('population-summary', 'xlsx')"><app-icon name="download" [size]="16" />{{ psBusy() === 'population-summary-xlsx' ? 'Preparing…' : 'Download Excel' }}</button>
      </div>
      @if (psNote()) { <p class="note" [class.err]="psErr()" role="status">{{ psNote() }}</p> }
      @if (psPreview(); as r) {
        <article class="paper" aria-label="Population Summary preview">
          <header class="lh"><img src="img/seal.png" alt="" width="64" height="64" /><div><p>Republic of the Philippines</p><p>Province of Masbate</p><p class="b">Municipality of Milagros</p>@if (r.office) { <p class="b up">{{ r.office }}</p> }@if (r.subOffice) { <p class="i">{{ r.subOffice }}</p> }</div></header>
          <h3 class="ttl">{{ r.title }}</h3><p class="per">{{ r.period }}</p>
          <h4>Executive Summary</h4>@for (p of r.summary; track $index) { <p>{{ p }}</p> }
          @for (s of r.sections; track s.title) {
            <h4>{{ s.title }}</h4>
            @if (agesOf(s); as a) { <app-age-cards [name]="s.title" [cards]="a.cards" [total]="a.total" /> } @else {
            <div class="scroll-x"><table><thead><tr>@for (c of s.columns; track c) { <th>{{ heading(c) }}</th> }</tr></thead><tbody>
              @for (row of s.rows; track $index) { <tr>@for (v of row; track $index) { <td [class.num]="isNum(v)">{{ fmt(v) }}</td> }</tr> }
              @if (s.total) { <tr class="tot">@for (v of s.total; track $index) { <td [class.num]="isNum(v)">{{ fmt(v) }}</td> }</tr> }
            </tbody></table></div>
            }
            @if (s.note) { <p class="nt">{{ s.note }}</p> }
          }
          <div class="sigs">@for (g of r.signatures; track g.label) { <div><p>{{ g.label }}</p><p class="nm">{{ g.name || ' ' }}</p><p class="pos">{{ g.position }}</p></div> }</div>
        </article>
      }
    </section>
    <section class="card stack rise d2" style="gap: var(--s-3)" aria-labelledby="pc-h">
      <div class="named"><h2 id="pc-h">Resident Profiling Coverage</h2>
        <app-info about="Resident Profiling Coverage"><p>Per barangay: residents and households in the registry, how many are fully profiled, and the coverage status (Not Started, In Progress, Complete).</p></app-info></div>
      <div class="form">
        <label>Barangay<select [value]="pcBrgy()" (change)="pcBrgy.set($any($event.target).value); pcPreview.set(null)">
          <option value="">All barangays you cover</option>@for (b of barangays; track b) { <option [value]="b">{{ b }}</option> }</select></label>
      </div>
      <div class="wrap" style="gap: var(--s-2)">
        <button type="button" class="btn" [disabled]="!!pcBusy()" (click)="previewCoverage()">{{ pcBusy() === 'pc-view' ? 'Loading…' : 'Preview' }}</button>
        <button type="button" class="btn primary" [disabled]="!!pcBusy()" (click)="download('profiling-coverage', 'pdf')"><app-icon name="download" [size]="16" />{{ pcBusy() === 'profiling-coverage-pdf' ? 'Preparing…' : 'Download PDF' }}</button>
        <button type="button" class="btn" [disabled]="!!pcBusy()" (click)="download('profiling-coverage', 'csv')"><app-icon name="download" [size]="16" />{{ pcBusy() === 'profiling-coverage-csv' ? 'Preparing…' : 'Download CSV' }}</button>
      </div>
      @if (pcNote()) { <p class="note" [class.err]="pcErr()" role="status">{{ pcNote() }}</p> }
      @if (pcPreview(); as c) {
        <div class="stack" style="gap: var(--s-2)">
          @for (p of c.summary; track $index) { <p>{{ p }}</p> }
          <div class="scroll-x"><table class="cov"><thead><tr>@for (h of c.columns; track h) { <th>{{ h }}</th> }</tr></thead><tbody>
            @for (row of c.rows; track $index) { <tr>@for (v of row; track $index) { <td [class.num]="$index > 0 && $index < 7">{{ v }}</td> }</tr> }
            <tr class="tot">@for (v of c.totals; track $index) { <td [class.num]="$index > 0 && $index < 7">{{ v }}</td> }</tr>
          </tbody></table></div>
        </div>
      }
    </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); }
    .form label { display: flex; flex-direction: column; gap: var(--s-1); font-weight: 600; font-size: var(--fs-sm); }
    .form select, .form input { min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-sm); font: inherit; font-weight: 400; font: inherit; background: var(--white); }
    .note { margin: 0; } .note.err { color: var(--rose); }
    .paper { background: var(--white); border: 1px solid var(--line); border-radius: var(--r-sm); padding: var(--s-4); max-width: 820px; color: var(--ink); font-size: var(--fs-sm); display: flex; flex-direction: column; gap: var(--s-1); }
    .lh { display: grid; grid-template-columns: 64px 1fr 64px; align-items: center; text-align: center; border-bottom: 2px solid var(--ink); padding-bottom: var(--s-2); }
    .lh p { margin: 0; } .lh .b { font-weight: 700; } .lh .up { text-transform: uppercase; } .lh .i { font-style: italic; }
    .ttl { text-align: center; margin: var(--s-2) 0 0; text-transform: uppercase; } .per { text-align: center; margin: 0; }
    .paper app-age-cards { margin: var(--s-2) 0 var(--s-1); }
    .paper h4 { margin: var(--s-2) 0 0; } .paper p { margin: 0; }
    .paper table, .cov { border-collapse: collapse; width: 100%; } .paper th, .paper td, .cov th, .cov td { border: 1px solid var(--muted); padding: var(--s-0) var(--s-1); text-align: left; }
    .paper th, .cov th { background: var(--brand-50); } .num { font-variant-numeric: tabular-nums; } .tot td { font-weight: 700; background: var(--brand-wash); }
    .nt { font-style: italic; color: var(--muted); font-size: var(--fs-xs); }
    .sigs { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: var(--s-3); margin-top: var(--s-3); }
    .sigs .nm { margin-top: var(--s-4); border-bottom: 1px solid var(--ink); text-align: center; font-weight: 700; text-transform: uppercase; min-height: 1.2em; } .sigs .pos { text-align: center; }
  `,
})
export class RegistryReports {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(RegistryApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly allowed = computed(() => !!this.access.signedIn() && canExportRegistry(this.access.current()));
  /** The barangays this person covers (the server refuses any other). */
  protected readonly barangays = (() => {
    const scope = this.access.current().scope;
    const all = BARANGAYS.map((b) => b.name).sort((a, b) => a.localeCompare(b));
    return scope === 'lgu' ? all : all.filter((b) => (scope as string[]).includes(b));
  })();
  protected readonly psBrgy = signal(this.access.scopeFilter() === 'ALL' ? '' : this.access.scopeFilter());
  protected readonly pcBrgy = signal(this.access.scopeFilter() === 'ALL' ? '' : this.access.scopeFilter());
  protected readonly prepared = signal(this.access.signedIn()?.name ?? '');
  protected readonly noted = signal('');
  protected readonly approved = signal('');
  /** Tester, 28 Dec 2026: each report keeps its own buttons; one download turned the other report's buttons grey too. */
  protected readonly psBusy = signal('');
  protected readonly pcBusy = signal('');
  protected readonly psNote = signal('');
  protected readonly pcNote = signal('');
  protected readonly psErr = signal(false);
  protected readonly pcErr = signal(false);
  protected readonly psPreview = signal<PopulationPreview | null>(null);
  protected readonly pcPreview = signal<CoveragePreview | null>(null);

  /**
   * Residents by age and sex as cards (Kim, 18 Dec 2026), on the screen only: the PDF and the Excel keep their table. Null
   * for the other tables, and for an age group this page does not know.
   */
  protected agesOf(s: PopulationPreview['sections'][number]): { cards: AgeCard[]; total: AgeTotal } | null {
    if (!AGE_COLUMNS.includes(s.columns.join('|')) || !s.total || s.rows.some((r) => !AGE_CARDS[String(r[0])])) return null;
    const words = (v: string | number) => num(Number(v));
    const [, male, female, , all] = s.total;
    return {
      cards: s.rows.map(([label, m, f, rest, n]) => {
        const [name, ages, tall] = AGE_CARDS[String(label)];
        const out = label === 'Age not recorded';
        // Where no one is stated as male or female, two zeros would say nothing. Who the others are stands in the note below.
        const sexes = Number(m) + Number(f) ? { male: words(m), female: words(f) } : {};
        return {
          key: String(label),
          name,
          ages,
          tall,
          out,
          senior: label === '60 and over',
          n: words(n),
          ...sexes,
          extra: Number(rest) ? [words(rest) + ' ' + NOT_STATED.toLowerCase()] : [],
        };
      }),
      total: {
        n: words(all),
        words: [Number(all) === 1 ? 'resident in' : 'residents in', 'the registry'],
        male: words(male),
        female: words(female),
      },
    };
  }
  private params(key: 'population-summary' | 'profiling-coverage'): Record<string, string | undefined> {
    if (key === 'profiling-coverage') return { barangay: this.pcBrgy() || undefined };
    return {
      barangay: this.psBrgy() || undefined,
      prepared_by: this.prepared().trim() || undefined,
      noted_by: this.psBrgy() ? undefined : this.noted().trim() || undefined,
      approved_by: this.approved().trim() || undefined,
    };
  }
  protected async previewPopulation() {
    this.psBusy.set('ps-view');
    this.psNote.set('');
    try {
      this.psPreview.set(await this.api.population(this.params('population-summary')));
    } catch (e) {
      this.psErr.set(true);
      this.psNote.set(exportError(e));
    } finally {
      this.psBusy.set('');
    }
  }
  protected async previewCoverage() {
    this.pcBusy.set('pc-view');
    this.pcNote.set('');
    try {
      this.pcPreview.set(await this.api.coverage(this.params('profiling-coverage')));
    } catch (e) {
      this.pcErr.set(true);
      this.pcNote.set(exportError(e));
    } finally {
      this.pcBusy.set('');
    }
  }
  protected async download(key: 'population-summary' | 'profiling-coverage', format: 'pdf' | 'xlsx' | 'csv') {
    const summary = key === 'population-summary',
      note = summary ? this.psNote : this.pcNote,
      busy = summary ? this.psBusy : this.pcBusy,
      failed = summary ? this.psErr : this.pcErr;
    busy.set(`${key}-${format}`);
    note.set('');
    try {
      const r = await this.api.reportFile(key, format, this.params(key));
      const name = fileNameOf(r.headers, exportFileName(key, format));
      saveBlob(r.blob, name);
      failed.set(false);
      note.set(`Downloaded ${name}.`);
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      failed.set(true);
      note.set(exportError(e));
    } finally {
      busy.set('');
    }
  }
  protected heading = (c: string) => (c === OLD_NOT_STATED ? NOT_STATED : c);
  protected isNum = (v: unknown) => typeof v === 'number';
  protected fmt = (v: unknown) => (typeof v === 'number' ? num(v) : String(v));
}
