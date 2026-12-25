import { Component, computed, model, output } from '@angular/core';
import { statusText } from '../core/status';

export interface Field {
  key: string;
  label: string;
  value: string;
  options: string[] | null;
  type?: 'textarea' | 'date' | 'time' | 'text';
  extra?: boolean;
}
export interface Editor {
  kind: 'row' | 'card';
  idx: number;
  title: string;
  fields: Field[];
}

/** The add and edit form of a list page. It holds what is typed; the page decides what saving means. */
@Component({
  selector: 'app-list-editor',
  template: `
    @if (editor(); as e) {
      <section class="card stack editor rise" aria-labelledby="e-h">
        <h2 id="e-h">{{ e.title }}</h2>
        <div class="fields">
          @for (f of e.fields; track f.key; let first = $first) {
            <label class="field" [class.wide]="f.type === 'textarea'">{{ f.label }}@if (first) {<span class="req-mark" aria-hidden="true">*</span>}
              @if (f.options) {
                <select [attr.aria-required]="first ? 'true' : null" [value]="f.value" (change)="setField(f.key, $any($event.target).value)">
                  @for (o of f.options; track o) { <option [value]="o" [selected]="o === f.value">{{ photoLabel(o) }}</option> }
                </select>
                @if (f.key === 'img') {
                  <span class="upload">or upload a photo: <input type="file" accept="image/*" (change)="upload($event)" aria-label="Upload a photo" /></span>
                }
              } @else if (f.type === 'textarea') {
                <textarea rows="4" [attr.aria-required]="first ? 'true' : null" [value]="f.value" (input)="setField(f.key, $any($event.target).value)"></textarea>
              } @else {
                <input [type]="f.type ?? 'text'" [attr.aria-required]="first ? 'true' : null" [value]="f.value" (input)="setField(f.key, $any($event.target).value)" />
              }
            </label>
          }
        </div>
        <div class="wrap" style="gap: var(--s-2)">
          <button type="button" class="btn primary" [disabled]="!valid()" (click)="save.emit()">Save</button>
          <button type="button" class="btn" (click)="editor.set(null)">Cancel</button>
          @if (e.idx >= 0) { <button type="button" class="btn danger" (click)="remove.emit()">Remove</button> }
        </div>
        <span class="muted">Saved for this session only.</span>
      </section>
    }
  `,
  styles: `
    :host { display: contents; }
    .editor { gap: var(--s-3); border-color: var(--brand-100); box-shadow: 0 12px 28px rgba(11, 23, 48, .08); }
    .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field.wide { grid-column: 1 / -1; } .field textarea { padding: var(--s-2) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); color: var(--ink); font-size: var(--fs-md); line-height: 1.5; resize: vertical; }
    .field input, .field select { min-height: var(--ctl); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .upload { font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class ListEditor {
  readonly editor = model<Editor | null>(null);
  readonly save = output();
  readonly remove = output();

  /** The first field names the row or card, so it cannot be empty. */
  readonly valid = computed(() => !!this.editor()?.fields[0].value.trim());

  protected photoLabel(o: string) {
    return o.startsWith('data:') ? 'Uploaded photo (this session)' : statusText(o.replace(/^img\//, ''));
  }

  /** Reads a chosen image into the form. It stays in this browser tab; nothing is sent anywhere. */
  protected upload(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      this.editor.update((e) =>
        e
          ? {
              ...e,
              fields: e.fields.map((f) =>
                f.key === 'img' ? { ...f, value: url, options: [url, ...(f.options ?? []).filter((o) => !o.startsWith('data:'))] } : f,
              ),
            }
          : e,
      );
    };
    reader.readAsDataURL(file);
  }

  protected setField(key: string, value: string) {
    this.editor.update((e) => (e ? { ...e, fields: e.fields.map((f) => (f.key === key ? { ...f, value } : f)) } : e));
  }
}
