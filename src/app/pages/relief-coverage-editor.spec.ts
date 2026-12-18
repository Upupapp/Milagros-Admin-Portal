import { TestBed } from '@angular/core/testing';
import { ReliefCoverageEditor } from './relief-coverage-editor';
import type { CoverageContextR3 } from '../core/relief-coverage-read-types';
import type { CoverageSource } from '../core/relief-coverage-types';

const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  time = '2026-10-18T10:00:00Z';
const source = (): CoverageSource => ({
  source_id: id(7),
  source_version: 1,
  label: 'SYNTHETIC register',
  kind: 'reviewed_family_register',
  centre: null,
  interval: { starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z' },
  reference: 'SYNTHETIC register reference',
  status: 'unreviewed',
  provenance_label: 'SYNTHETIC provenance',
  updated_at: time,
});
function context(): CoverageContextR3 {
  return {
    contract: 'S07-RELIEF-COVERAGE-1',
    actor: { user_id: id(1), person_id: 'reviewer' },
    intake_id: id(2),
    intake_stage: 'under_review',
    intake_version: 4,
    operation_version: 1,
    applicable_assignment: { id: id(3), version: 1, scope: { kind: 'tulong_overall' } },
    scope: {
      id: id(4),
      version: 1,
      target: { kind: 'canonical_family', id: id(5), label: 'SYNTHETIC family', identity_fingerprint: 'SYNTHETIC identity' },
      program: { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' },
      cycle: { id: id(6), version: 1, label: 'SYNTHETIC cycle', starts_at: '2026-01-01T00:00:00Z', ends_at: '2027-01-01T00:00:00Z' },
      item: { id: id(8), version: 1, label: 'SYNTHETIC rice', unit: { unit_code: 'kg', precision: 3, item_version: 1 } },
    },
    generation: 'SYNTHETIC-gen-1',
    source_inventory_hash: 'opaque inventory',
    source_count: 1,
    entry_count: 0,
    status: 'needs_verification',
    gaps: [],
    gaps_complete: true,
    sources: { items: [source()], next_cursor: null, complete_page: true, server_time: time },
    entries: { items: [], next_cursor: null, complete_page: true, server_time: time },
    review: null,
    capabilities: {
      add_entry: { allowed: true, reasons: [] },
      correct_entry: { allowed: true, reasons: [] },
      review: { allowed: true, reasons: [] },
    },
    server_time: time,
  };
}

describe('Flow 3 (14 Dec 2026): past relief reads as three steps', () => {
  async function setup() {
    TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
    const fixture = TestBed.createComponent(ReliefCoverageEditor);
    fixture.componentRef.setInput('context', context());
    fixture.componentRef.setInput('sources', [source()]);
    fixture.componentRef.setInput('sourcesComplete', true);
    fixture.componentRef.setInput('entriesComplete', true);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('lists the relief lists in a table, one row each', async () => {
    const { el } = await setup();
    const rows = el.querySelectorAll('.rows tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('Not checked yet');
  });

  it('keeps the add-a-record form closed until staff ask for it, and Cancel closes it without touching the check', async () => {
    const { fixture, page, el } = await setup();
    const text = () => el.textContent ?? '';
    expect(text()).not.toContain('Save relief record');
    expect(text()).toContain('A paper list shows relief that isn');
    page.startAdd();
    fixture.detectChanges();
    expect(text()).toContain('Save relief record');
    expect(text()).toContain('Record number in that list');
    page.updateText('reviewReference', 'SYNTHETIC register page 2');
    page.update('externalKey', 'SYNTHETIC 12');
    page.closeForm();
    fixture.detectChanges();
    expect(text()).not.toContain('Save relief record');
    expect(page.form().externalKey).toBe('');
    expect(page.reviewReference()).toBe('SYNTHETIC register page 2');
  });

  it('asks for dates to the minute, not the second', async () => {
    const { fixture, page, el } = await setup();
    page.startAdd();
    fixture.detectChanges();
    const steps = Array.from(el.querySelectorAll('input[type="datetime-local"]')).map((i) => i.getAttribute('step'));
    expect(steps).toEqual(['60', '60']);
  });
  // Designer, 15 Dec 2026: a saved check and its next step lead the page; the form folds away.
  it('puts a saved check and Go to the decision first, and folds the result form', async () => {
    TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
    const fixture = TestBed.createComponent(ReliefCoverageEditor);
    const c = context();
    c.review = {
      id: id(21),
      version: 1,
      generation: 'SYNTHETIC generation',
      scope_id: id(22),
      scope_version: 1,
      identity_fingerprint: 'SYNTHETIC fingerprint',
      source_inventory_hash: 'a'.repeat(64),
      sources: [],
      result: 'confirmed_no_records',
      actor: { user_id: id(23), person_id: 'SYNTHETIC reviewer' },
      recorded_at: time,
    };
    fixture.componentRef.setInput('context', c);
    fixture.componentRef.setInput('sources', [source()]);
    fixture.componentRef.setInput('sourcesComplete', true);
    fixture.componentRef.setInput('entriesComplete', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const text = el.textContent!;
    expect(text.indexOf('Check saved')).toBeGreaterThan(-1);
    expect(text.indexOf('Check saved')).toBeLessThan(text.indexOf('What the system checked'));
    expect(text).toContain('Go to the decision');
    expect(text).not.toContain('Confirm and continue');
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.includes('Save a new check'))!;
    button.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.textContent).toContain('Confirm and continue');
  });
});

describe('New-user walk (16 Dec 2026): Save check result says what is missing', () => {
  async function setup(sourcesComplete = true) {
    TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
    const fixture = TestBed.createComponent(ReliefCoverageEditor);
    fixture.componentRef.setInput('context', context());
    fixture.componentRef.setInput('sources', [source()]);
    fixture.componentRef.setInput('sourcesComplete', sourcesComplete);
    fixture.componentRef.setInput('entriesComplete', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const confirm = () => [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('Confirm and continue'))!;
    return { fixture, page: fixture.componentInstance, el, confirm };
  }

  it('with no relief found, chooses "No relief yet" and its note, so Confirm works right away', async () => {
    const { page, el, confirm } = await setup();
    const sent: unknown[] = [];
    page.action.subscribe((a) => sent.push(a));
    expect(page.result()).toBe('confirmed_no_records');
    expect(el.querySelector<HTMLInputElement>('input[value="confirmed_no_records"]')!.checked).toBe(true);
    expect(page.reviewReference()).toContain('no relief recorded for this family in this operation');
    expect(el.textContent).not.toContain('Choose what you found.');
    expect(confirm().disabled).toBe(false);
    confirm().click();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'review', fields: { result: 'confirmed_no_records' } });
  });

  it('says what is missing, in order, when the reviewer changes the answer or clears the note', async () => {
    const { page } = await setup();
    page.updateText('reviewReference', '');
    expect(page.reviewBlocker()).toBe('Write a note or proof of your check.');
    page.updateText('reviewResult', 'reconciled_records');
    page.updateText('reviewReference', 'SYNTHETIC note');
    expect(page.result()).toBe('reconciled_records');
    expect(page.reviewBlocker()).toBe('Tick the box to say you checked every list.');
  });

  it('chooses nothing while some lists are not loaded yet', async () => {
    const { page, confirm } = await setup(false);
    expect(page.result()).toBe('');
    expect(confirm().disabled).toBe(true);
    expect(page.reviewBlocker()).toContain('show all lists and records first');
  });
});

describe('Flow 3 walk (17 Dec 2026): relief the portal already counts', () => {
  const claim = (): CoverageSource => ({
    ...source(),
    source_id: id(9),
    label: 'Existing shared canonical coverage claim',
    kind: 'authoritative_system',
    reference: id(10),
    status: 'available',
    provenance_label: 'approved · 1.250 kg; structured normal allocation already counted, do not duplicate it as a register fact',
  });
  async function setup() {
    TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
    const fixture = TestBed.createComponent(ReliefCoverageEditor);
    const c = context();
    c.sources.items = [claim(), source()];
    c.source_count = 2;
    fixture.componentRef.setInput('context', c);
    fixture.componentRef.setInput('sources', [claim(), source()]);
    fixture.componentRef.setInput('sourcesComplete', true);
    fixture.componentRef.setInput('entriesComplete', true);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('names it plainly, shows it under relief already recorded, and chooses "Matched the records" already', async () => {
    const { page, el } = await setup();
    const rows = [...el.querySelectorAll('.rows tbody tr th')].map((r) => r.textContent?.trim());
    expect(rows[0]).toBe('Relief from another request · 1.25 kg · Approved');
    expect(el.textContent).not.toContain('Portal records');
    expect(el.textContent).not.toContain('No relief recorded for this family yet.');
    expect(el.querySelector('.entry h3')?.textContent).toContain('Relief from another request · 1.25 kg · Approved');
    expect(page.result()).toBe('reconciled_records');
    const matched = el.querySelector<HTMLInputElement>('input[value="reconciled_records"]')!;
    expect(matched.checked).toBe(true);
    // Owner (17 Dec 2026, "fill in what can be"): the note is written for the chosen result; only the tick is left.
    expect(page.reviewReference()).toContain('the relief recorded for this family in this operation is matched');
    expect(page.reviewBlocker()).toContain('Tick the box');
  });
});
