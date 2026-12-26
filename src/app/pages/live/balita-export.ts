import { Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { ApiClient } from '../../core/api-client';
import { manilaToday, rangeText } from '../../core/overview';
import { Icon } from '../../core/ui';
import { shortDate } from './balita-data';
import { exportError, fileNameOf, saveBlob } from './export-buttons';
import { Toasts } from '../../core/toast';
import { exportFileName } from '../../core/file-names';
import { DialogKeys } from '../dialog';

const PERIODS = [7, 30, 90] as const;
const PARTS = [
  { key: 'summary', label: 'Written summary and key figures' },
  { key: 'published', label: 'Published posts' },
  { key: 'comments', label: 'Comments' },
  { key: 'drafts', label: 'Drafts and scheduled posts' },
] as const;
const FORMATS = [
  { key: 'pdf', label: 'PDF', hint: 'To print or share', tag: 'PDF', ext: 'pdf' },
  { key: 'xlsx', label: 'Excel', hint: 'Figures and tables', tag: 'XLS', ext: 'xlsx' },
  { key: 'docx', label: 'Word', hint: 'To edit first', tag: 'DOC', ext: 'docx' },
] as const;
type Format = (typeof FORMATS)[number]['key'];
const MAX = 120;
interface Recent {
  at: string;
  by: string;
  format: string | null;
  period_days: number | null;
  from: string | null;
  to: string | null;
  prepared_for: string | null;
}

/** The last N days ending today (Manila), as the server counts them (API-BALITA.md §9). */
export function periodRange(days: number, today = manilaToday()): { from: string; to: string } {
  const t = Date.parse(today + 'T00:00:00Z');
  return { from: new Date(t - (days - 1) * 86400000).toISOString().slice(0, 10), to: today };
}

/**
 * Balita › Export summary (BALITA-SPEC §6, BL-31; Kim's approved mockup 2): a pop-up since Kim, 27 Dec 2026, which
 * closes by itself once the file has downloaded. The period, the parts, the format and an optional "Prepared for" go to `POST /staff/balita/export`, which
 * returns the file and records it in the export audit; "Recent reports" are the person's own last three from that audit
 * (there is no re-download). No email: there is no email channel (Q-50). Esc, × or Cancel close it.
 */
@Component({
  selector: 'app-balita-export',
  imports: [DialogKeys, Icon],
  template: `
    <div class="veil">
    <section class="card panel" role="dialog" aria-modal="true" aria-labelledby="bx-h" appDialog (dismiss)="close()">
      <div class="top">
        <span class="kpi-ico tone-brand-soft" aria-hidden="true"><app-icon name="doc" [size]="18" /></span>
        <div class="ttl">
          <h2 id="bx-h" tabindex="-1" data-dialog-start>Export summary report</h2>
          <p class="muted">The written summary, figures and lists you choose, for the period below.</p>
          <button type="button" class="period" [attr.aria-expanded]="choosing()" aria-controls="bx-period" (click)="choosing.set(!choosing())"><app-icon name="calendar" [size]="14" />{{ periodLine() }}<span class="sr-only">, change the period</span></button>
          @if (choosing()) {
            <fieldset class="periods segbar" id="bx-period"><legend class="sr-only">Period</legend>
              @for (d of periods; track d) { <label class="pchip" [class.on]="days() === d"><input type="radio" name="bx-days" class="sr-only" [checked]="days() === d" (change)="days.set(d); choosing.set(false)" />Last {{ d }} days</label> }
            </fieldset>
          }
        </div>
        <button type="button" class="x" aria-label="Close export" (click)="close()"><app-icon name="close" [size]="18" /></button>
      </div>
      <div class="cols">
        <fieldset class="inc"><legend>Include</legend>
          @for (p of parts; track p.key) { <label class="ck"><input type="checkbox" [checked]="include().includes(p.key)" (change)="toggle(p.key)" />{{ p.label }}</label> }
        </fieldset>
        <div class="right">
          <fieldset class="fmt"><legend>Format</legend>
            <div class="fgrid">
              @for (f of formats; track f.key) { <label class="fc" [class.on]="format() === f.key"><input type="radio" name="bx-format" class="sr-only" [checked]="format() === f.key" (change)="format.set(f.key)" /><b>{{ f.label }}</b><span>{{ f.hint }}</span></label> }
            </div>
          </fieldset>
          <label class="lab" for="bx-prep">Prepared for</label>
          <input id="bx-prep" type="text" [maxLength]="max" [value]="prepared()" (input)="prepared.set($any($event.target).value)" aria-describedby="bx-prep-h bx-prep-c" autocomplete="off" />
          <span class="under"><span id="bx-prep-h">Optional · printed on the file</span><span id="bx-prep-c">{{ prepared().length }} of {{ max }}</span></span>
        </div>
      </div>
      <div class="recent">
        <h3>Recent reports</h3>
        @switch (recentState()) {
          @case ('loading') { <p class="muted" role="status">Loading…</p> }
          @case ('error') { <p class="muted">Your recent reports could not be loaded.</p> }
          @default {
            @if (!recent().length) { <p class="muted">None yet.</p> }
            @else {
              <ul>@for (r of recent(); track $index) { <li><span class="tag">{{ tag(r.format) }}</span><span class="rt"><b>Balita · {{ r.period_days ? 'Last ' + r.period_days + ' days' : 'Summary' }}</b><span class="muted">{{ day(r.at) }} · {{ r.by }}</span></span></li> }</ul>
            }
          }
        }
      </div>
      @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
      <div class="acts">
        <button type="button" class="btn" (click)="close()">Cancel</button>
        <button type="button" class="btn primary go" [disabled]="!!busy()" (click)="download()"><app-icon name="download" [size]="16" />{{ busy() ? 'Preparing ' + busy() + '…' : 'Download summary report' }}</button>
      </div>
    </section>
    </div>
  `,
  styles: `
    :host { display: contents; }
    .veil { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-4); background: rgb(15 23 42 / 0.45); }
    .panel { width: min(46rem, 100%); max-height: calc(100dvh - 2 * var(--s-4)); overflow-y: auto; }
    .panel { display: flex; flex-direction: column; gap: var(--s-4); padding: var(--s-5); border-radius: var(--r-lg); background: var(--white); }
    .top { display: flex; align-items: flex-start; gap: var(--s-3); } .ttl { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); }
    .kpi-ico { width: 38px; height: 38px; }
    h2 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); } h2:focus { outline: none; } h2:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .period { display: inline-flex; align-items: center; gap: var(--s-1); margin-top: var(--s-1); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--slate-50); color: var(--text); font-size: var(--fs-xs); cursor: pointer; }
    /* Picker B: the periods are one segmented bar (global .segbar); a radio's label takes the bar's tile look. */
    .periods { margin: 0; min-width: 0; }
    .pchip { display: inline-flex; align-items: center; min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-sm); color: var(--slate); font-size: var(--fs-sm); font-weight: 500; white-space: nowrap; cursor: pointer; transition: background-color 0.15s ease, color 0.15s ease; }
    .pchip:hover { background: var(--paper); color: var(--ink); }
    .pchip.on { background: var(--brand); color: var(--white); } .pchip:focus-within { outline: 2px solid var(--brand); outline-offset: 1px; }
    .x { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); color: var(--ink); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--s-5); }
    fieldset { margin: 0; padding: 0; border: 0; min-width: 0; } legend, .lab { padding: 0 0 var(--s-2); font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
    .inc { display: flex; flex-direction: column; gap: var(--s-1); }
    .ck { display: flex; align-items: center; gap: var(--s-3); min-height: var(--ctl-sm); font-size: var(--fs-sm); color: var(--ink); cursor: pointer; }
    .ck input { width: 18px; height: 18px; accent-color: var(--brand); }
    .right { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .fgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
    .fc { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); font-size: var(--fs-sm); cursor: pointer; min-width: 0; }
    .fc span { font-size: var(--fs-xs); color: var(--muted); } .fc.on { background: var(--brand-50); border-color: var(--brand); color: var(--brand-700); } .fc.on span { color: var(--brand-700); }
    .fc:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .lab { margin-top: var(--s-3); padding-bottom: var(--s-1); }
    input[type='text'] { width: 100%; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; font-size: var(--fs-md); color: var(--ink); }
    input[type='text']:focus-visible { border-color: var(--brand); }
    .under { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-xs); color: var(--muted); }
    .recent { display: flex; flex-direction: column; gap: var(--s-2); } .recent h3 { font-size: var(--fs-sm); font-weight: 500; color: var(--slate); }
    .recent ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
    .recent li { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--slate-50); min-width: 0; }
    .tag { flex: none; font-size: var(--fs-3xs); font-weight: 700; color: var(--slate); padding: var(--s-1); border-radius: var(--r-sm); background: var(--white); }
    .rt { display: flex; flex-direction: column; min-width: 0; font-size: var(--fs-xs); } .rt b { font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .go { display: inline-flex; align-items: center; gap: var(--s-2); }
    @media (max-width: 700px) { .cols { grid-template-columns: minmax(0, 1fr); } .recent ul { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 480px) { .panel { padding: var(--s-4); } }
  `,
})
export class BalitaExport {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  readonly closed = output<void>();
  protected readonly periods = PERIODS;
  protected readonly parts = PARTS;
  protected readonly formats = FORMATS;
  protected readonly max = MAX;
  protected readonly days = signal<number>(30);
  protected readonly choosing = signal(false);
  protected readonly include = signal<string[]>(PARTS.map((p) => p.key));
  protected readonly format = signal<Format>('pdf');
  protected readonly prepared = signal('');
  protected readonly busy = signal('');
  protected readonly problem = signal('');
  /** Closed while the file was still being made: the file and its toast still come, but there is nothing left to close. */
  private gone = false;
  protected readonly recent = signal<Recent[]>([]);
  protected readonly recentState = signal<'loading' | 'ok' | 'error'>('loading');
  protected readonly periodLine = computed(() => {
    const r = periodRange(this.days());
    return 'Last ' + this.days() + ' days · ' + rangeText(r.from, r.to);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
    void this.readRecent();
  }

  private async readRecent() {
    try {
      this.recent.set((await this.api.get<{ items: Recent[] }>('/staff/balita/exports')).items.slice(0, 3));
      this.recentState.set('ok');
    } catch {
      this.recentState.set('error');
    }
  }
  protected tag(f: string | null) {
    return FORMATS.find((x) => x.key === f)?.tag ?? (f ?? '').toUpperCase();
  }
  protected day(iso: string) {
    return shortDate(iso);
  }
  protected toggle(k: string) {
    this.problem.set('');
    this.include.update((v) =>
      v.includes(k) ? v.filter((x) => x !== k) : PARTS.map((p) => p.key).filter((x) => x === k || v.includes(x)),
    );
  }
  close() {
    this.closed.emit();
  }

  async download() {
    if (!this.include().length) {
      this.problem.set('Choose at least one part to include.');
      return;
    }
    const f = FORMATS.find((x) => x.key === this.format())!;
    this.problem.set('');
    this.busy.set(f.label);
    try {
      const prepared = this.prepared().trim().slice(0, MAX);
      const r = await this.api.request<{ blob: Blob; headers: Headers }>('POST', '/staff/balita/export', {
        body: { format: f.key, period: this.days(), include: this.include(), ...(prepared ? { prepared_for: prepared } : {}) },
        responseType: 'download',
        headers: { accept: '*/*' },
      });
      const name = fileNameOf(r.headers, exportFileName('balita-summary', f.ext));
      saveBlob(r.blob, name);
      this.toasts.success('Downloaded ' + name + '.');
      if (!this.gone) this.closed.emit();
    } catch (e) {
      this.problem.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }
}
