import { TestBed } from '@angular/core/testing';
import { ReliefAssessmentEditor } from './relief-assessment-editor';
import type { ReliefAssessmentContext } from './relief-assessment-editor';
const stamp = '2026-10-18T09:00:00.000Z';
function context(): ReliefAssessmentContext {
  return {
    request: { id: 'generated-request', version: 3, family_label: 'SYNTHETIC family', need: 'SYNTHETIC need', stage: 'under_review' },
    actor_label: 'SYNTHETIC reviewer',
    assignment: { id: 'generated-assignment', version: 1, label: 'SYNTHETIC overall assignment' },
    programs: [
      {
        key: 'generated-program',
        label: 'SYNTHETIC program',
        rule_id: 'generated-rule',
        rule_version: 2,
        cycle: { id: 'generated-cycle', label: 'SYNTHETIC cycle' },
        items: [{ id: 'generated-item', label: 'SYNTHETIC item', unit: { unit_code: 'kg', precision: 3, item_version: 1 } }],
      },
    ],
    mapped: null,
    identity: { status: 'current', source_label: 'SYNTHETIC canonical record', checked_at: stamp, reasons: [] },
    coverage: {
      status: 'unknown',
      includes_family_and_centre: false,
      binding: null,
      checked_at: null,
      reasons: ['SYNTHETIC coverage unavailable'],
      entries: [],
    },
    evaluation: null,
    capabilities: { map: true, evaluate: true, reasons: [] },
    server_time: stamp,
  };
}
describe('assessed mapping is distinct from eligibility and approval', () => {
  async function setup() {
    TestBed.configureTestingModule({ imports: [ReliefAssessmentEditor] });
    const fixture = TestBed.createComponent(ReliefAssessmentEditor);
    fixture.componentRef.setInput('context', context());
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance };
  }
  it('requires explicit program/item/exact quantity, emits one version-bound line without local eligibility', async () => {
    const { page } = await setup();
    const emit = vi.spyOn(page.action, 'emit');
    expect(page.quantity()).toBe('');
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    page.quantity.set('1.0001');
    page.reviewed.set(true);
    page.map();
    expect(emit).not.toHaveBeenCalled();
    page.quantity.set('1.000');
    page.map();
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'map',
      fields: {
        intake_id: 'generated-request',
        expected_intake_version: 3,
        program_key: 'generated-program',
        expected_rule_version: 2,
        cycle_id: 'generated-cycle',
        lines: [{ item_id: 'generated-item', unit: { unit_code: 'kg', precision: 3, item_version: 1 }, quantity: '1.000' }],
      },
    });
    expect(page.context().evaluation).toBeNull();
    expect(page.context().mapped).toBeNull();
  });
  it('cannot turn unknown shared coverage into a locally eligible result', async () => {
    const { fixture, page } = await setup();
    const emit = vi.spyOn(page.action, 'emit');
    page.evaluate();
    expect(emit).not.toHaveBeenCalled();
    const latest = context();
    latest.mapped = {
      program_key: 'generated-program',
      rule_version: 2,
      cycle_id: 'generated-cycle',
      item_id: 'generated-item',
      unit: { unit_code: 'kg', precision: 3, item_version: 1 },
      quantity: '1.000',
    };
    fixture.componentRef.setInput('context', latest);
    fixture.detectChanges();
    await fixture.whenStable();
    page.evaluate();
    expect(emit).toHaveBeenCalledExactlyOnceWith({ kind: 'evaluate' });
    expect(page.context().coverage.status).toBe('unknown');
    expect(page.context().evaluation).toBeNull();
  });
  it('preserves unsaved mapping on changed sources until explicit replacement', async () => {
    const { fixture, page } = await setup();
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    page.quantity.set('1.000');
    page.reviewed.set(true);
    const latest = context();
    latest.request.version++;
    latest.programs[0].rule_version++;
    fixture.componentRef.setInput('context', latest);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.programKey()).toBe('generated-program');
    expect(page.itemId()).toBe('generated-item');
    expect(page.quantity()).toBe('1.000');
    expect(page.reviewed()).toBe(false);
    expect(page.changed()).toBe(true);
    expect(page.locked()).toBe(true);
    page.adopt();
    expect(page.quantity()).toBe('');
    expect(page.changed()).toBe(false);
  });
  it('cannot emit mapping while command uncertainty or assignment denial remains', async () => {
    const { fixture, page } = await setup();
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    page.quantity.set('1.000');
    page.reviewed.set(true);
    fixture.componentRef.setInput('uncertain', 'generated-command');
    fixture.detectChanges();
    await fixture.whenStable();
    const emit = vi.spyOn(page.action, 'emit');
    page.map();
    expect(emit).not.toHaveBeenCalled();
  });
  it('labels the compatible mapping read as partial and requests separate current decision evaluation', async () => {
    const { fixture, page } = await setup();
    const c = context();
    c.separate_coverage_review = true;
    c.mapped = {
      program_key: 'generated-program',
      rule_version: 2,
      cycle_id: 'generated-cycle',
      item_id: 'generated-item',
      unit: { unit_code: 'kg', precision: 3, item_version: 1 },
      quantity: '1.000',
    };
    fixture.componentRef.setInput('context', c);
    fixture.detectChanges();
    await fixture.whenStable();
    // Designer, 15 Dec 2026: one next step, Check past relief; the stepper reaches the decision.
    expect(fixture.nativeElement.textContent).toContain('Check past relief');
    expect(fixture.nativeElement.textContent).not.toContain('Open the decision page');
    expect(fixture.nativeElement.textContent).not.toContain('SYNTHETIC coverage unavailable');
    expect(page.context().evaluation).toBeNull();
    const emit = vi.spyOn(page.action, 'emit');
    page.evaluate();
    expect(emit).toHaveBeenCalledExactlyOnceWith({ kind: 'evaluate' });
  });
  // Designer, 15 Dec 2026: once saved, the step shows the choice in words, not an empty form.
  it('shows a saved program choice as a summary and opens the form only to change it', async () => {
    const { fixture, page } = await setup();
    const c = context();
    c.mapped = {
      program_key: 'generated-program',
      rule_version: 2,
      cycle_id: 'generated-cycle',
      item_id: 'generated-item',
      unit: { unit_code: 'kg', precision: 3, item_version: 1 },
      quantity: '1.000',
    };
    fixture.componentRef.setInput('context', c);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const summary = el.querySelector('.saved-choice')!;
    expect(summary.textContent).toContain('SYNTHETIC program');
    expect(summary.textContent).toContain('SYNTHETIC cycle');
    expect(summary.textContent).toContain('SYNTHETIC item (kg)');
    expect(summary.textContent).toContain('1.000 kg');
    expect(el.querySelector('select')).toBeNull();
    expect(el.textContent).not.toContain('allowance version 2 ·');
    page.editing.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('select')).not.toBeNull();
    page.keepSaved();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('select')).toBeNull();
  });
});
describe('Flow 3 walk (17 Dec 2026): a single choice is chosen already', () => {
  async function setup(c: ReliefAssessmentContext) {
    TestBed.configureTestingModule({ imports: [ReliefAssessmentEditor] });
    const fixture = TestBed.createComponent(ReliefAssessmentEditor);
    fixture.componentRef.setInput('context', c);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.componentInstance;
  }
  it('picks the only program and its only item, but leaves the quantity to staff', async () => {
    const page = await setup(context());
    expect(page.programKey()).toBe('generated-program');
    expect(page.itemId()).toBe('generated-item');
    expect(page.quantity()).toBe('');
  });
  it('leaves the item open when the program has more than one', async () => {
    const c = context();
    c.programs[0].items.push({
      id: 'generated-item-2',
      label: 'SYNTHETIC item 2',
      unit: { unit_code: 'kg', precision: 3, item_version: 1 },
    });
    const page = await setup(c);
    expect(page.programKey()).toBe('generated-program');
    expect(page.itemId()).toBe('');
  });
});
