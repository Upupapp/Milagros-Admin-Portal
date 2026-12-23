import { Component, ElementRef, inject, input, linkedSignal } from '@angular/core';

/** Puts text on the clipboard. False when the browser refuses (no permission, or not a secure page). */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Live test E2.26 (24 Dec 2026): the reference a check-in or a destination receipt gives, shown plainly with a Copy
 * button. The incident's "Passengers and center admission" step asks for it, and only the person who recorded the
 * arrival can use it there.
 */
@Component({
  selector: 'app-admission-reference',
  template: `
    <div class="ref">
      <span class="label">Admission reference</span>
      <div class="line">
        <code class="value">{{ reference() }}</code>
        <button type="button" class="btn small" (click)="copy()">{{ said() === copied ? 'Copied' : 'Copy' }}</button>
      </div>
      <p class="fine" role="status">{{ said() }}</p>
      <p class="fine">
        If a rescue or transport team brought them, open that incident’s “Passengers and center admission” step and choose or paste
        this. Only you can confirm it there, because you recorded it.
      </p>
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .ref {
      display: grid;
      gap: var(--s-1);
      padding: var(--s-3);
      border: 1px solid var(--line);
      border-radius: var(--r-md);
      background: var(--paper);
      min-width: 0;
    }
    .label {
      font-size: var(--fs-sm);
      font-weight: 500;
    }
    .line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s-2);
    }
    .value {
      flex: 1 1 16rem;
      min-width: 0;
      font-size: var(--fs-md);
      overflow-wrap: anywhere;
      user-select: all;
    }
    .fine {
      margin: 0;
      font-size: var(--fs-xs);
      color: var(--muted);
    }
  `,
})
export class AdmissionReference {
  readonly reference = input.required<string>();
  readonly copied = 'Copied. Paste it in the incident’s admission step.';
  /** What the last Copy did; a new reference starts blank. */
  readonly said = linkedSignal({ source: this.reference, computation: () => '' });
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  async copy() {
    const text = this.reference();
    if (await copyText(text)) return this.said.set(this.copied);
    // The browser refused: select the reference so Ctrl+C copies it.
    const value = this.host.nativeElement.querySelector('.value'),
      selection = window.getSelection();
    if (value && selection) selection.selectAllChildren(value);
    this.said.set('This browser didn’t allow copying. The reference is selected: press Ctrl+C to copy it.');
  }
}
