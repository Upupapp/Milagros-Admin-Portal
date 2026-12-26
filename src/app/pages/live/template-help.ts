import { Component, computed, input, output } from '@angular/core';
import type { ContentItem } from '../../core/content-api';

/** The code that puts the standard wording back, per field. */
const STANDARD = { title: '{title}', body: '{body}' };
export const PAUSED_NOTE = 'Paused: no phone alert. The message still shows in the app.';

const codesOf = (x: ContentItem | null | undefined) => (Array.isArray(x?.['placeholders']) ? (x['placeholders'] as string[]) : null);
const braced = (codes: string[]) => codes.map((c) => '{' + c + '}').join(', ');

/**
 * dash-08: why these words cannot be saved, or null. As on the server, words nobody changed are not checked, and a
 * server that does not list its codes yet is left to answer for itself.
 */
export function codeProblem(field: 'title' | 'body', words: string, item: ContentItem | null): string | null {
  const allowed = codesOf(item);
  if (!allowed || words === String(item?.[field] ?? '').trim()) return null;
  const unknown = [...new Set([...words.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]))].filter((c) => !allowed.includes(c));
  return unknown.length ? `${braced(unknown)} will not work in this message. Use only ${braced(allowed)}` : null;
}

/**
 * Notifications › Templates: what residents will read (the standard wording with sample values), the codes that work,
 * and the way back to the standard wording. Shows nothing for a server that does not send the example yet.
 */
@Component({
  selector: 'app-template-help',
  template: `
    @if (status() === 'Paused') { <p class="muted">{{ paused }}</p> }
    @if (preview(); as p) {
      <div class="ex" role="group" aria-label="Example of the message">
        <span class="muted">Example with sample details</span>
        <b>{{ p.title }}</b><span>{{ p.body }}</span>
      </div>
    } @else if (codes()) { <p class="muted">This message has no standard wording. It is sent as staff wrote it.</p> }
    @if (editing()) {
      @if (codes(); as c) { <p class="muted">Codes you can use: {{ c }}. {{ '{title}' }} and {{ '{body}' }} put in the standard wording.</p> }
      @if (changed()) { <button type="button" class="btn small" (click)="standard.emit(words)">Back to standard</button> }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-2); }
    p { margin: 0; font-size: var(--fs-sm); }
    .ex { width: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .ex .muted { font-size: var(--fs-xs); }
  `,
})
export class TemplateHelp {
  readonly template = input.required<ContentItem>();
  readonly title = input('');
  readonly body = input('');
  readonly status = input('');
  readonly editing = input(false);
  readonly standard = output<typeof STANDARD>();

  protected readonly words = STANDARD;
  protected readonly paused = PAUSED_NOTE;
  protected readonly codes = computed(() => {
    const c = codesOf(this.template());
    return c ? braced(c) : '';
  });
  protected readonly changed = computed(() => this.title().trim() !== STANDARD.title || this.body().trim() !== STANDARD.body);
  protected readonly preview = computed(() => {
    const ex = this.template()['example'] as { title?: string; body?: string } | undefined;
    if (!ex?.title && !ex?.body) return null;
    const values: Record<string, string | undefined> = {
      title: ex.title,
      body: ex.body,
      reference: /[A-Z]{2,4}-\d{4}-\d{4}/.exec(ex.body ?? '')?.[0],
    };
    const fill = (t: string) => t.replace(/\{([^{}]*)\}/g, (all, c: string) => values[c] ?? all);
    return { title: fill(this.title()), body: fill(this.body()) };
  });
}
