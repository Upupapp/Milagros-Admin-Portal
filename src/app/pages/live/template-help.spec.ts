import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { ContentItem } from '../../core/content-api';
import { A5_AREAS } from './admin-areas';
import { PAUSED_NOTE, TemplateHelp, codeProblem } from './template-help';

/** Notifications › Templates after the full test of 25 Dec 2026 (dash-08, dash-12, dash-13, dash-25). Synthetic data. */
const row = (over: Record<string, unknown> = {}): ContentItem => ({
  id: 'request.approved',
  title: '{title}',
  body: '{body}',
  status: 'Active',
  placeholders: ['title', 'body', 'reference'],
  example: { title: 'Request approved', body: 'Sample document · DOK-2026-0001 was approved.' },
  ...over,
});
function mount(inputs: Record<string, unknown>) {
  const f = TestBed.createComponent(TemplateHelp);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, el, text: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe('template help', () => {
  it('refuses a code the message does not know, by name, and leaves unchanged words and older servers alone', () => {
    const bad = 'Hello {name}, your request is approved. Go to {office}.';
    expect(codeProblem('body', bad, row())).toBe('{name}, {office} will not work in this message. Use only {title}, {body}, {reference}');
    expect(codeProblem('body', 'Approved: {reference}. {body}', row())).toBeNull();
    expect(codeProblem('body', bad, row({ body: bad }))).toBeNull();
    expect(codeProblem('body', bad, row({ placeholders: undefined }))).toBeNull();
    const field = A5_AREAS['templates'].fields!.find((f) => f.key === 'body')!;
    expect(field.check!(bad, { vals: {}, items: [], item: row() })).toContain('{name}, {office}');
  });

  it('shows the message residents get, the codes, and the way back to the standard wording', () => {
    const m = mount({ template: row(), title: 'Good news: {title}', body: '{body} No. {reference}', status: 'Active', editing: true });
    expect(m.text()).toContain('Good news: Request approved');
    expect(m.text()).toContain('Sample document · DOK-2026-0001 was approved. No. DOK-2026-0001');
    expect(m.text()).toContain('Codes you can use: {title}, {body}, {reference}.');
    let back: unknown;
    m.f.componentInstance.standard.subscribe((v) => (back = v));
    m.el.querySelector('button')!.click();
    expect(back).toEqual({ title: '{title}', body: '{body}' });
    m.f.componentRef.setInput('title', '{title}');
    m.f.componentRef.setInput('body', '{body}');
    m.f.detectChanges();
    expect(m.el.querySelector('button')).toBeNull();
  });

  it('says what a pause does, and shows nothing it does not know from an older server', () => {
    const m = mount({ template: row({ placeholders: undefined, example: undefined }), title: '{title}', body: '{body}', status: 'Paused' });
    expect(m.text().trim()).toBe(PAUSED_NOTE);
  });

  it('lists the templates in the words staff know', () => {
    const area = A5_AREAS['templates'];
    const x = row({ name: 'Mark to Release', when: 'Staff ask a resident for more information (v1.1.1)' });
    expect(area.name(x)).toBe('Ready for pickup');
    expect(area.columns.map((c) => c.value(x)).slice(0, 2)).toEqual(['Ready for pickup', 'Staff ask a resident for more information']);
    expect(area.fields!.find((f) => f.key === 'status')!.optionLabel!('Paused')).toBe('Paused (no phone alert)');
  });
});
