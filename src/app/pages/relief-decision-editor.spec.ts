import { TestBed } from '@angular/core/testing';
import { ReliefDecisionEditor } from './relief-decision-editor';
import { RELIEF_NOTE_MAX } from '../core/relief-decision-model';
import type { DecisionDetailR2 } from '../core/relief-coverage-extension';
import { TypedParts } from '../core/typed-work';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  time = '2026-10-18T10:00:00Z',
  actor = { user_id: id(1), person_id: 'reviewer' },
  unit = { unit_code: 'kg', precision: 3, item_version: 1 },
  program = { key: 'synthetic', label: 'SYNTHETIC program', label_source: 'current_lookup' as const },
  office = { id: id(8), label: 'SYNTHETIC office' };
function context(): DecisionDetailR2 {
  const cycle = {
      id: id(6),
      version: 1,
      label: 'SYNTHETIC cycle',
      office,
      opens_at: time,
      closes_at: '2027-01-01T00:00:00Z',
      active: true,
    },
    item = { id: id(7), version: 1, label: 'SYNTHETIC item', office, unit, active: true };
  return {
    contract: 'S07-RELIEF-DECISION-1',
    actor,
    intake: { id: id(2), version: 3, stage: 'under_review', need: 'SYNTHETIC need', family_label: 'SYNTHETIC family' },
    operation: { id: id(3), version: 2 },
    applicable_assignment: { id: id(4), version: 1, scope: { kind: 'tulong_overall' } },
    identity: {
      status: 'current',
      source_label: 'SYNTHETIC identity',
      fingerprint: 'SYNTHETIC fingerprint',
      checked_at: time,
      reasons: [],
    },
    coverage: {
      scope: {
        id: id(5),
        version: 1,
        target: { kind: 'canonical_family', id: id(10), label: 'SYNTHETIC family', identity_fingerprint: 'SYNTHETIC fingerprint' },
        program,
        cycle: { id: cycle.id, version: 1, label: cycle.label, starts_at: time, ends_at: cycle.closes_at },
        item: { id: item.id, version: 1, label: item.label, unit },
      },
      generation: 'SYNTHETIC generation',
      status: 'needs_verification',
      gaps: [],
    },
    mapping: {
      version: 1,
      program,
      publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
      eligibility: {
        key: 'synthetic',
        label: 'SYNTHETIC source',
        program_key: 'synthetic',
        service_version: 1,
        window_version: 0,
        source_hash: 'b'.repeat(64),
      },
      cycle,
      line: { item, quantity: '1.000' },
      identity_fingerprint: 'SYNTHETIC fingerprint',
      coverage_generation: 'SYNTHETIC generation',
      recorded_at: time,
      actor,
      assignment_id: id(4),
      assignment_version: 1,
    },
    evaluation: null,
    manual_decision: null,
    capabilities: { approve: { allowed: false, reasons: [] }, decline: { allowed: true, reasons: [] } },
    stock_effect: 'none',
    server_time: time,
  };
}
// N25: decisions keep a draft in this tab's session storage; each test starts with none.
beforeEach(() => sessionStorage.clear());
async function setup(noteAllowed = false) {
  TestBed.configureTestingModule({ imports: [ReliefDecisionEditor] });
  const fixture = TestBed.createComponent(ReliefDecisionEditor);
  fixture.componentRef.setInput('context', context());
  fixture.componentRef.setInput('noteAllowed', noteAllowed);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, page: fixture.componentInstance };
}
describe('manual decision private-note fine permission', () => {
  it('hides and rejects optional private note input without its actual fine permission', async () => {
    const { fixture, page } = await setup();
    expect(fixture.nativeElement.textContent).not.toContain('Staff note, private (Optional)');
    page.update('note', 'SYNTHETIC blocked note');
    expect(page.form().note).toBe('');
    page.update('decision', 'decline');
    page.update('citizenReason', 'SYNTHETIC safe reason');
    page.reviewed.set(true);
    const emit = vi.spyOn(page.action, 'emit');
    page.decide();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ kind: 'decline', fields: { note: null, citizen_reason: 'SYNTHETIC safe reason' } });
  });
  it('clears a former private note on permission loss while preserving the unsent safe reason/reference', async () => {
    const { fixture, page } = await setup(true);
    page.update('note', 'SYNTHETIC former privileged note');
    page.update('citizenReason', 'SYNTHETIC safe reason');
    page.update('reference', 'SYNTHETIC source reference');
    page.reviewed.set(true);
    fixture.componentRef.setInput('noteAllowed', false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.form().note).toBe('');
    expect(page.form().citizenReason).toBe('SYNTHETIC safe reason');
    expect(page.form().reference).toBe('SYNTHETIC source reference');
    expect(page.reviewed()).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('SYNTHETIC former privileged note');
  });
  it('does not dispatch a retained unauthorized private note even before a clearing effect', async () => {
    const { page } = await setup();
    page.update('decision', 'decline');
    page.update('citizenReason', 'SYNTHETIC safe reason');
    page.form.update((f) => ({ ...f, note: 'SYNTHETIC disallowed field' }));
    page.reviewed.set(true);
    const emit = vi.spyOn(page.action, 'emit');
    page.decide();
    expect(emit).not.toHaveBeenCalled();
  });
});

describe('Final-QA F-3: entries survive a renewed evaluation', () => {
  const eligible = () => {
    const c = context();
    c.coverage.status = 'current';
    c.capabilities.approve.allowed = true;
    c.evaluation = {
      status: 'eligible',
      intake_id: c.intake.id,
      intake_version: c.intake.version,
      operation_version: c.operation.version,
      mapping_version: 1,
      publication_id: id(11),
      publication_revision: 1,
      material_hash: 'a'.repeat(64),
      identity_fingerprint: 'SYNTHETIC fingerprint',
      coverage_generation: 'SYNTHETIC generation',
      binding: 'SYNTHETIC binding 1',
      reasons: [],
      evaluated_at: time,
      valid_until: '2026-10-18T10:01:00Z',
      manual_approval_recorded: false,
      stock_effect: 'none',
    };
    return c;
  };
  async function filled() {
    const { fixture, page } = await setup();
    fixture.componentRef.setInput('context', eligible());
    fixture.detectChanges();
    await fixture.whenStable();
    page.update('decision', 'approve');
    page.update('quantity', '1.000');
    page.update('citizenReason', 'SYNTHETIC reason');
    page.reviewed.set(true);
    return { fixture, page };
  }
  const show = async (fixture: Awaited<ReturnType<typeof setup>>['fixture'], c: DecisionDetailR2) => {
    fixture.componentRef.setInput('context', c);
    fixture.detectChanges();
    await fixture.whenStable();
  };
  it('keeps the entries and the review tick when only the binding, its window and the read times renewed', async () => {
    const { fixture, page } = await filled();
    const r = eligible();
    r.evaluation!.binding = 'SYNTHETIC binding 2';
    r.evaluation!.evaluated_at = '2026-10-18T10:02:00Z';
    r.evaluation!.valid_until = '2026-10-18T10:03:00Z';
    r.identity.checked_at = r.server_time = '2026-10-18T10:02:00Z';
    await show(fixture, r);
    expect(page.changed()).toBe(false);
    expect(page.form()).toMatchObject({ decision: 'approve', quantity: '1.000', citizenReason: 'SYNTHETIC reason' });
    expect(page.reviewed()).toBe(true);
    expect(page.canDecide()).toBe(true);
    const emit = vi.spyOn(page.action, 'emit');
    page.decide();
    expect(emit.mock.calls[0][0]).toMatchObject({ kind: 'approve', fields: { evaluation_binding: 'SYNTHETIC binding 2' } });
  });
  it('names what changed, keeps the entries and asks for a fresh review tick', async () => {
    const { fixture, page } = await filled();
    const r = eligible();
    r.intake.version = 4;
    r.evaluation!.intake_version = 4;
    await show(fixture, r);
    expect(page.changed()).toBe(true);
    expect(page.changes()).toEqual(['the request', 'the eligibility result']);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Changed: the request, the eligibility result.');
    expect(text).toContain('Your entries are kept below');
    expect(page.canDecide()).toBe(false);
    page.adopt();
    fixture.detectChanges();
    expect(page.changed()).toBe(false);
    expect(page.form()).toMatchObject({ decision: 'approve', quantity: '1.000', citizenReason: 'SYNTHETIC reason' });
    expect(page.reviewed()).toBe(false);
    page.reviewed.set(true);
    expect(page.canDecide()).toBe(true);
  });
  it('drops a stale changed notice once the decision is recorded', async () => {
    const { fixture, page } = await filled();
    const r = eligible();
    r.intake.version = 4;
    await show(fixture, r);
    expect(page.changed()).toBe(true);
    const done = eligible();
    done.intake.version = 5;
    done.intake.stage = 'approved';
    done.capabilities.approve.allowed = false;
    done.capabilities.decline.allowed = false;
    done.evaluation = null;
    done.manual_decision = {
      id: id(13),
      version: 1,
      kind: 'approve',
      actor,
      assignment_id: id(4),
      assignment_version: 1,
      mapping_version: 1,
      publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
      identity_fingerprint: 'SYNTHETIC fingerprint',
      coverage_generation: 'SYNTHETIC generation',
      line: { item_id: id(7), unit, quantity: '1.000' },
      claim: null,
      citizen_reason: 'SYNTHETIC reason',
      note: null,
      supporting_reference: null,
      recorded_at: time,
    };
    await show(fixture, done);
    expect(page.changed()).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('changed since you checked them');
  });
  // Designer, 15 Dec 2026: a saved decision leads the page, with its next step; no second card repeats it.
  it('shows a saved decision first, as facts, with Go to the hand-out', async () => {
    const { fixture } = await setup();
    const done = eligible();
    done.intake.version = 5;
    done.intake.stage = 'approved';
    done.capabilities.approve.allowed = false;
    done.capabilities.decline.allowed = false;
    done.evaluation = null;
    done.manual_decision = {
      id: id(13),
      version: 1,
      kind: 'approve',
      actor,
      assignment_id: id(4),
      assignment_version: 1,
      mapping_version: 1,
      publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
      identity_fingerprint: 'SYNTHETIC fingerprint',
      coverage_generation: 'SYNTHETIC generation',
      line: { item_id: id(7), unit, quantity: '1.000' },
      claim: null,
      citizen_reason: 'SYNTHETIC reason',
      note: null,
      supporting_reference: null,
      recorded_at: time,
    };
    await show(fixture, done);
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text.indexOf('Decision saved')).toBeGreaterThan(-1);
    expect(text.indexOf('Decision saved')).toBeLessThan(text.indexOf('What was checked'));
    expect(text).toContain('Approved quantity');
    expect(text).toContain('Go to the hand-out');
    expect(text).not.toContain('Your earlier decision was recorded');
  });
  it('FI-12: once every check is done and the family is eligible, Approve is chosen; the tick is still the reviewer’s', async () => {
    const { fixture, page } = await setup();
    // Not eligible yet: nothing is chosen.
    expect(page.form().decision).toBe('');
    await show(fixture, eligible());
    expect(page.form()).toMatchObject({ decision: 'approve', quantity: '1.000' });
    expect(page.reviewed()).toBe(false);
    expect(page.decideBlocker()).toBe('Tick the box to say you checked the request.');
    // Decline stays one press away.
    page.update('decision', 'decline');
    expect(page.form().decision).toBe('decline');
  });
  it('FI-12: an appeal is decided again from nothing chosen', async () => {
    const { fixture, page } = await setup();
    const appeal = eligible();
    appeal.intake.stage = 'appeal_under_review' as never;
    await show(fixture, appeal);
    expect(page.form().decision).toBe('');
  });
});

describe('Bug seen in passing (24 Dec 2026): the staff note takes what the server takes', () => {
  it('allows a staff note up to 4,000 characters and names the limit past it', async () => {
    const { fixture, page } = await setup(true);
    const box = [...(fixture.nativeElement as HTMLElement).querySelectorAll('textarea')].find((t) =>
      t.closest('label')?.textContent?.includes('Staff note, private'),
    )!;
    expect(box.getAttribute('maxlength')).toBe(String(RELIEF_NOTE_MAX));
    expect(RELIEF_NOTE_MAX).toBe(4000);
    page.update('decision', 'decline');
    page.update('citizenReason', 'SYNTHETIC reason');
    page.update('note', 'n'.repeat(3000));
    page.reviewed.set(true);
    expect(page.decideBlocker()).toBe('');
    expect(page.canDecide()).toBe(true);
    page.update('note', 'n'.repeat(4001));
    page.reviewed.set(true);
    expect(page.decideBlocker()).toBe('Keep the staff note to 4,000 characters.');
    expect(page.canDecide()).toBe(false);
  });
});

describe('New-user walk (16 Dec 2026): a grey Save says what is missing', () => {
  it('names the next missing thing, ending with the review box', async () => {
    const { fixture, page } = await setup();
    const why = () => (fixture.nativeElement as HTMLElement).querySelector('p.notice[role=status]')?.textContent ?? '';
    expect(page.decideBlocker()).toBe('Choose Approve or Decline.');
    page.update('decision', 'decline');
    expect(page.decideBlocker()).toBe('Write the reason the resident will see.');
    page.update('citizenReason', 'SYNTHETIC reason');
    expect(page.decideBlocker()).toBe('Tick the box to say you checked the request.');
    fixture.detectChanges();
    expect(why()).toContain('Not ready to save: Tick the box');
    page.reviewed.set(true);
    expect(page.decideBlocker()).toBe('');
    page.update('decision', 'approve');
    expect(page.decideBlocker()).toBe('You can approve once the checks above are done.');
  });
});

describe('relief plan 4.3 and 4.5: the allowance and the waiting list', () => {
  it('shows the allowance in words and offers the waiting list when the next pack date has not come', async () => {
    const { fixture } = await setup();
    const c = context();
    fixture.componentRef.setInput('context', {
      ...c,
      coverage: { ...c.coverage, status: 'current' },
      evaluation: {
        status: 'ineligible',
        intake_id: id(2),
        intake_version: 3,
        operation_version: 2,
        mapping_version: 1,
        publication_id: id(11),
        publication_revision: 1,
        material_hash: 'a'.repeat(64),
        identity_fingerprint: 'SYNTHETIC fingerprint',
        coverage_generation: 'SYNTHETIC generation',
        binding: null,
        reasons: [{ code: 'RELIEF_NOT_YET_ELIGIBLE', detail: 'SYNTHETIC' }],
        evaluated_at: time,
        valid_until: null,
        manual_approval_recorded: false,
        stock_effect: 'none',
      },
      capabilities: {
        approve: { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'SYNTHETIC' }] },
        decline: { allowed: true, reasons: [] },
      },
      allowance: {
        can_get_now: false,
        next_pack_date: '2026-12-17',
        last_pack: { date: '2026-12-10', quantity: '1.000', unit_code: 'pack', intake_id: id(90) },
        pending: null,
        used_in_operation: 1,
        cap: null,
        reason_code: 'RELIEF_NOT_YET_ELIGIBLE',
        allowance_text: 'Each family gets 1 pack of Sample family food pack every 7 days',
        period: 'rolling_days',
        period_days: 7,
        in_evacuation_centre: false,
        extra_amount: null,
        make_up_this_period: 0,
      },
    });
    const intents: unknown[] = [];
    fixture.componentInstance.action.subscribe((i) => intents.push(i));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      box = el.querySelector('.allowance')!;
    expect(box.textContent).toContain('Each family gets 1 pack of Sample family food pack every 7 days.');
    expect(box.textContent).toContain('10 Dec 2026 · 1 pack');
    expect(box.textContent).toContain('17 Dec 2026');
    // Review run 3 (19 Dec 2026): Eligibility says "Not yet" with the date and a clock, never a bare number.
    const eligibility = [...el.querySelectorAll('.checklist li')].find((li) => li.textContent!.includes('Eligibility'))!;
    expect(eligibility.textContent).toContain('Not yet · next pack 17 Dec 2026');
    expect(eligibility.textContent).not.toContain('Not eligible');
    expect(eligibility.querySelector('.mark app-icon')).toBeTruthy();
    expect(eligibility.querySelector('.ckn')).toBeNull();
    expect(el.textContent).not.toContain('Approve opens');
    expect(el.textContent).not.toContain('You can approve once');
    // The waiting list sits with the decision choices, not in the allowance box.
    expect([...box.querySelectorAll('button')].some((b) => b.textContent!.includes('Put on the waiting list'))).toBe(false);
    const decision = [...el.querySelectorAll('section')].find((s) => s.querySelector('input[name=decision]'))!;
    const wait = [...decision.querySelectorAll('button')].find((b) => b.textContent!.includes('Put on the waiting list'))!;
    wait.click();
    expect(intents).toEqual([{ kind: 'waiting' }]);
    // N7 (25 Dec 2026): a family in an evacuation center reads its own number of days, not "the shorter period".
    const shown = fixture.componentInstance.context();
    fixture.componentRef.setInput('context', { ...shown, allowance: { ...shown.allowance!, in_evacuation_centre: true, period_days: 3 } });
    fixture.detectChanges();
    expect(el.querySelector('.allowance')!.textContent).toContain(
      'For this family it is every 3 days, because it is in an evacuation center.',
    );
  });
});

describe('relief plan 4.6 and 4.8: make-up packs and appeals', () => {
  const evaluation = (binding: string) => ({
    status: 'eligible' as const,
    intake_id: id(2),
    intake_version: 3,
    operation_version: 2,
    mapping_version: 1,
    publication_id: id(11),
    publication_revision: 1,
    material_hash: 'a'.repeat(64),
    identity_fingerprint: 'SYNTHETIC fingerprint',
    coverage_generation: 'SYNTHETIC generation',
    binding,
    reasons: [],
    evaluated_at: time,
    valid_until: '2026-10-18T10:01:00Z',
    manual_approval_recorded: false as const,
    stock_effect: 'none' as const,
  });
  const declined = {
    id: id(40),
    version: 1,
    kind: 'decline' as const,
    actor,
    assignment_id: id(4),
    assignment_version: 1,
    mapping_version: 1,
    publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
    identity_fingerprint: 'SYNTHETIC fingerprint',
    coverage_generation: 'SYNTHETIC generation',
    line: null,
    claim: null,
    citizen_reason: 'SYNTHETIC: not on the list',
    note: null,
    supporting_reference: null,
    recorded_at: time,
  };
  it('offers a make-up pack with a reason, sent with its own binding, when the allowance stops the pack', async () => {
    const { fixture } = await setup();
    const c = context();
    fixture.componentRef.setInput('context', {
      ...c,
      coverage: { ...c.coverage, status: 'current' },
      evaluation: { ...evaluation('normal'), status: 'ineligible', binding: null, valid_until: null },
      make_up_evaluation: evaluation('make-up'),
    });
    const intents: { kind: string; fields?: { evaluation_binding: string; make_up?: unknown } }[] = [];
    fixture.componentInstance.action.subscribe((i) => intents.push(i as never));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const pick = [...el.querySelectorAll<HTMLInputElement>('input[name=decision]')].find((i) => i.value === 'make_up')!;
    expect(pick).toBeTruthy();
    pick.click();
    fixture.detectChanges();
    const page = fixture.componentInstance;
    page.update('makeUpReason', 'other');
    expect(page.decideBlocker()).toBe('Say why the family needs a make-up pack.');
    page.update('makeUpNote', 'SYNTHETIC: the pack got wet');
    page.reviewed.set(true);
    fixture.detectChanges();
    expect(page.canDecide()).toBe(true);
    page.decide();
    expect(intents[0]!.kind).toBe('approve');
    expect(intents[0]!.fields!.evaluation_binding).toBe('make-up');
    expect(intents[0]!.fields!.make_up).toEqual({ reason_code: 'other', note: 'SYNTHETIC: the pack got wet' });
  });
  it('F3 (25 Dec 2026): an approval has a message to the family, with what to write in it; a decline keeps its reason', async () => {
    const { fixture, page } = await setup(),
      el = fixture.nativeElement as HTMLElement,
      choose = (decision: string) => {
        page.update('decision', decision);
        fixture.detectChanges();
        const box = [...el.querySelectorAll('label.field')].find((l) => /Reason shown|Message to/.test(l.textContent!))!,
          how = box.querySelector('textarea')!.getAttribute('aria-describedby');
        return { label: box.textContent!.trim(), how: how ? el.querySelector('#' + how)!.textContent!.trim() : '' };
      };
    expect(choose('approve')).toEqual({
      label: 'Message to the family (Optional)',
      how: 'Say when and where to collect, and to bring the relief QR. They read it in the app.',
    });
    // The family can read it while the make-up pack still waits for its second approval.
    const makeUp = choose('make_up');
    expect(makeUp.label).toBe('Message to the family (Optional)');
    expect(makeUp.how).toContain('before the second approval, so ask them to come once the app says Approved');
    expect(choose('decline')).toEqual({ label: 'Reason shown to resident*', how: '' });
    expect(el.textContent).not.toContain('Say when and where to collect');
  });
  it('F3 (25 Dec 2026): the saved words carry the same name', async () => {
    const { fixture } = await setup(),
      c = context(),
      labels = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('.saved-decision dt')].map((d) => d.textContent!.trim());
    fixture.componentRef.setInput('context', {
      ...c,
      intake: { ...c.intake, stage: 'approved' },
      manual_decision: {
        ...declined,
        kind: 'approve',
        citizen_reason: 'SYNTHETIC: Saturday at the barangay hall, bring the relief QR',
        line: { item_id: id(7), unit, quantity: '1.000' },
      },
    });
    fixture.detectChanges();
    expect(labels()).toContain('Message to the family');
    expect(labels()).not.toContain('Reason shown to resident');
    fixture.componentRef.setInput('context', { ...c, intake: { ...c.intake, stage: 'declined' }, manual_decision: declined });
    fixture.detectChanges();
    expect(labels()).toContain('Reason shown to resident');
    expect(labels()).not.toContain('Message to the family');
  });
  it('shows the appeal and decides it again: Approve on appeal or Keep the decline', async () => {
    const { fixture } = await setup();
    const c = context();
    fixture.componentRef.setInput('context', {
      ...c,
      intake: { ...c.intake, stage: 'appeal_under_review' },
      manual_decision: declined,
      appeal: { reason: 'SYNTHETIC: we are on the barangay list', sent_at: time, declined_at: time },
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.appeal')!.textContent).toContain('SYNTHETIC: we are on the barangay list');
    expect(el.textContent).toContain('Declined earlier');
    expect(el.textContent).toContain('Decide the appeal');
    expect(el.textContent).toContain('Approve on appeal');
    expect(el.textContent).toContain('Keep the decline');
  });
  it('a make-up pack waiting for its second approval can be approved or refused with a reason', async () => {
    TestBed.configureTestingModule({ providers: [TypedParts] });
    const { fixture } = await setup(),
      typed = () => TestBed.inject(TypedParts).read();
    const c = context();
    fixture.componentRef.setInput('makeUpApprover', true);
    fixture.componentRef.setInput('context', {
      ...c,
      intake: { ...c.intake, stage: 'make_up_pending' },
      manual_decision: {
        ...declined,
        actor: { user_id: id(41), person_id: 'asker' },
        kind: 'approve',
        citizen_reason: null,
        line: { item_id: id(7), unit, quantity: '1.000' },
        claim: null,
        make_up: { reason_code: 'missed_handout', note: null, approval: null },
      },
    });
    const intents: unknown[] = [];
    fixture.componentInstance.action.subscribe((i) => intents.push(i));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      box = el.querySelector('.makeup')!;
    expect(box.textContent).toContain('Waiting for a second person to approve');
    expect(el.textContent).toContain('Missed the hand-out');
    const button = (t: string) => [...box.querySelectorAll('button')].find((b) => b.textContent!.trim() === t)!;
    button('Refuse').click();
    fixture.detectChanges();
    expect(typed()).toEqual([]);
    // N2 (25 Dec 2026): the grey Save refusal says which box it waits for.
    expect(box.textContent).toContain('Not ready to save: Write the reason the resident will see.');
    const area = box.querySelector('textarea')!;
    area.value = 'SYNTHETIC: given at the centre';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(box.textContent).not.toContain('Not ready to save');
    // The request's page asks before it is left with a reason typed here (25 Dec 2026).
    expect(typed()).toEqual(['SYNTHETIC: given at the centre']);
    await fixture.whenStable();
    button('Save refusal').click();
    expect(intents).toEqual([{ kind: 'make-up-refuse', reason: 'SYNTHETIC: given at the centre' }]);
  });
  it('FI-30: the person who asked, or someone without Approve make-up packs, sees who approves it, not the buttons', async () => {
    const { fixture } = await setup();
    const c = context(),
      pending = (who: string) => ({
        ...c,
        intake: { ...c.intake, stage: 'make_up_pending' as const },
        manual_decision: {
          ...declined,
          actor: { user_id: id(41), person_id: who },
          kind: 'approve' as const,
          citizen_reason: null,
          line: { item_id: id(7), unit, quantity: '1.000' },
          claim: null,
          make_up: { reason_code: 'missed_handout', note: null, approval: null },
        },
      });
    fixture.componentRef.setInput('makeUpApprover', true);
    fixture.componentRef.setInput('context', pending('reviewer'));
    fixture.detectChanges();
    const box = () => (fixture.nativeElement as HTMLElement).querySelector('.makeup')!;
    expect(box().textContent).toContain('You asked for this make-up pack');
    expect(box().querySelectorAll('button').length).toBe(0);
    fixture.componentRef.setInput('makeUpApprover', false);
    fixture.componentRef.setInput('context', pending('asker'));
    fixture.detectChanges();
    expect(box().textContent).toContain('Waiting for a second approver');
    expect(box().querySelectorAll('button').length).toBe(0);
  });
});

describe('matrix G (24 Dec 2026): appeals say what to do, and typed words survive a reload', () => {
  const declinedBy = {
    id: id(40),
    version: 1,
    kind: 'decline' as const,
    actor,
    assignment_id: id(4),
    assignment_version: 1,
    mapping_version: 1,
    publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
    identity_fingerprint: 'SYNTHETIC fingerprint',
    coverage_generation: 'SYNTHETIC generation',
    line: null,
    claim: null,
    citizen_reason: 'SYNTHETIC: not on the list',
    note: null,
    supporting_reference: null,
    recorded_at: time,
  };
  const appeal = (over: Partial<DecisionDetailR2> = {}): DecisionDetailR2 => {
    const c = context();
    return {
      ...c,
      intake: { ...c.intake, stage: 'appeal_under_review' as never },
      manual_decision: declinedBy,
      appeal: { reason: 'SYNTHETIC: the water came again', sent_at: time, declined_at: time },
      ...over,
    };
  };
  it('G2.9: an appeal whose past-relief check went stale offers Check past relief again, and Approve names it', async () => {
    const { fixture, page } = await setup();
    fixture.componentRef.setInput(
      'context',
      appeal({
        capabilities: {
          approve: { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'COVERAGE_REVIEW_REQUIRED' }] },
          decline: { allowed: true, reasons: [] },
        },
      }),
    );
    const intents: unknown[] = [];
    page.action.subscribe((i) => intents.push(i));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Check past relief again first');
    expect(el.textContent).not.toContain('You can approve once the checks above are done');
    [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Check past relief again')!.click();
    expect(intents).toEqual([{ kind: 'coverage' }]);
    page.update('decision', 'approve');
    expect(page.decideBlocker()).toBe('Check past relief again first (the button above).');
  });
  it('G2.8: an appeal whose relief operation has ended says so, never the approve line under Decline', async () => {
    const { fixture, page } = await setup();
    fixture.componentRef.setInput(
      'context',
      appeal({
        capabilities: {
          approve: { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'MAPPING_OR_PUBLICATION_CHANGED' }] },
          decline: { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'MAPPING_OR_PUBLICATION_CHANGED' }] },
        },
      }),
    );
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(page.operationEnded()).toBe(true);
    expect(text).toContain('Its relief operation has ended.');
    expect(text).not.toContain('To decline: You can approve once');
    page.update('decision', 'decline');
    expect(page.decideBlocker()).toBe('Its relief operation has ended.');
  });
  it('N25: the choice and the reason come back after a reload, ask for the tick again, and go once saved', async () => {
    const first = await setup();
    first.page.update('decision', 'decline');
    first.page.update('citizenReason', 'SYNTHETIC: we looked again');
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const { fixture, page } = await setup();
    expect(page.form().decision).toBe('decline');
    expect(page.form().citizenReason).toBe('SYNTHETIC: we looked again');
    expect(page.reviewed()).toBe(false);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Your unsaved choice and words were kept.');
    page.acknowledgeRecorded(context());
    expect(page.form().citizenReason).toBe('');
    TestBed.resetTestingModule();
    const again = await setup();
    expect(again.page.form().citizenReason).toBe('');
  });
  it('FI-12: a common decline reason fills the box, and it can still be changed', async () => {
    const { fixture, page } = await setup();
    page.update('decision', 'decline');
    fixture.detectChanges();
    const chip = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.reasons button')].find(
      (b) => b.textContent!.trim() === 'Already got a pack',
    ) as HTMLButtonElement;
    chip.click();
    expect(page.form().citizenReason).toBe('Your family already received relief in this relief operation.');
    page.update('citizenReason', page.form().citizenReason + ' We gave you 1 pack on 23 Dec.');
    expect(page.form().citizenReason).toContain('We gave you 1 pack');
  });
});
describe('E2E 22 Dec 2026: no "could not confirm" box while a decision is being saved', () => {
  it('hides the box while busy and shows it once the save has stopped without an answer', async () => {
    const { fixture } = await setup();
    fixture.componentRef.setInput('uncertain', id(40));
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('We could not confirm your last decision');
    fixture.componentRef.setInput('busy', false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('We could not confirm your last decision');
  });
});
describe('live test G1.7 (24 Dec 2026): take a request off the waiting list', () => {
  /** A waiting request; `back_to_review` is what the server says, left out as an older server does. */
  const waiting = (backToReview?: { allowed: boolean; reasons: { code: string; detail: string }[] }): DecisionDetailR2 => ({
    ...context(),
    intake: { ...context().intake, stage: 'waiting' as never },
    capabilities: { ...context().capabilities, ...(backToReview ? { back_to_review: backToReview } : {}) },
  });
  it('N6 (25 Dec 2026): says the day the request comes back, though the server sends no allowance while it waits', async () => {
    const { fixture } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('context', waiting());
    fixture.detectChanges();
    expect(el.textContent).toContain('On the waiting list until its next pack date.');
    fixture.componentRef.setInput('waitsUntil', '2026-12-30');
    fixture.detectChanges();
    expect(el.textContent).toContain('On the waiting list until 30 Dec 2026.');
  });
  it('offers it only when the server says it is open, and sends the intent', async () => {
    const { fixture, page } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    const off = () => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Take it off the waiting list');
    // An older server sends no back_to_review: not offered, so no button that can't work.
    fixture.componentRef.setInput('context', waiting());
    fixture.detectChanges();
    expect(el.textContent).toContain('On the waiting list');
    expect(off()).toBeUndefined();
    expect(el.querySelector('.offlist')).toBeNull();
    // The server says it is closed (here, no Approve relief): not offered.
    fixture.componentRef.setInput(
      'context',
      waiting({
        allowed: false,
        reasons: [{ code: 'MISSING_ACTION', detail: 'Approve relief is needed to take a request off the waiting list' }],
      }),
    );
    fixture.detectChanges();
    expect(off()).toBeUndefined();
    // The server says it is open.
    fixture.componentRef.setInput('context', waiting({ allowed: true, reasons: [] }));
    fixture.detectChanges();
    expect(el.querySelector('.offlist')!.textContent).toContain(
      "Take it off the waiting list: it goes back to To review now, and the family's app reads Under review again.",
    );
    const intents: unknown[] = [];
    page.action.subscribe((i) => intents.push(i));
    off()!.click();
    expect(intents).toEqual([{ kind: 'back-to-review' }]);
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    expect(off()!.disabled).toBe(true);
    // Under review there is nothing to take off, and the server says so.
    fixture.componentRef.setInput('busy', false);
    const review = context();
    review.capabilities.back_to_review = {
      allowed: false,
      reasons: [{ code: 'DECISION_STAGE_REQUIRED', detail: 'Only a request on the waiting list can be taken off it' }],
    };
    fixture.componentRef.setInput('context', review);
    fixture.detectChanges();
    expect(off()).toBeUndefined();
  });
});
describe('live test G2.8 (24 Dec 2026): the server says the relief operation has ended', () => {
  const declined = {
    id: id(41),
    version: 1,
    kind: 'decline' as const,
    actor,
    assignment_id: id(4),
    assignment_version: 1,
    mapping_version: 1,
    publication: { id: id(11), revision: 1, material_hash: 'a'.repeat(64) },
    identity_fingerprint: 'SYNTHETIC fingerprint',
    coverage_generation: 'SYNTHETIC generation',
    line: null,
    claim: null,
    citizen_reason: 'SYNTHETIC: not on the list',
    note: null,
    supporting_reference: null,
    recorded_at: time,
  };
  const closed = { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'MAPPING_OR_PUBLICATION_CHANGED' }] };
  const appeal = (ended: boolean | undefined): DecisionDetailR2 => {
    const c = context();
    return {
      ...c,
      intake: { ...c.intake, stage: 'appeal_under_review' as never },
      operation: { ...c.operation, ...(ended === undefined ? {} : { ended }) },
      manual_decision: declined,
      appeal: { reason: 'SYNTHETIC: the water came again', sent_at: time, declined_at: time },
      capabilities: { approve: closed, decline: { allowed: true, reasons: [] } },
    };
  };
  it('an appeal can keep the decline; approving needs a new request in an open operation', async () => {
    const { fixture, page } = await setup();
    fixture.componentRef.setInput('context', appeal(true));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.operationEnded()).toBe(true);
    expect(el.querySelector('.ended-op')!.textContent!.trim()).toBe(
      'This relief operation has ended: you can keep the decline; approving needs a new request in an open operation.',
    );
    expect(el.querySelector('.appeal')!.textContent).toContain('Its relief operation has ended, so keep the decline below, with a reason.');
    expect(el.textContent).not.toContain('Ask your coordinator to have the appeal closed');
    expect(el.querySelector<HTMLInputElement>('input[value=approve]')!.disabled).toBe(true);
    expect(el.querySelector<HTMLInputElement>('input[value=decline]')!.disabled).toBe(false);
    page.update('decision', 'decline');
    page.update('citizenReason', 'SYNTHETIC: we checked again');
    expect(page.decideBlocker()).toBe('Tick the box to say you checked the request.');
    page.update('decision', 'approve');
    expect(page.decideBlocker()).toBe('Its relief operation has ended: approving needs a new request in an open operation.');
  });
  it('a request under review on an ended operation can be declined, or matched to the operation now running', async () => {
    const { fixture } = await setup();
    fixture.componentRef.setInput('context', { ...context(), operation: { ...context().operation, ended: true } });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Choose the operation now running on the What to give step, then decide. Or decline it below.');
  });
  it('a program archived meanwhile is named, with the way on: another program, or a decline (26 Dec 2026)', async () => {
    const { fixture, page } = await setup();
    const archived = (c: DecisionDetailR2): DecisionDetailR2 => ({
      ...c,
      coverage: { ...c.coverage, status: 'needs_verification' },
      evaluation: {
        status: 'needs_configuration',
        intake_id: c.intake.id,
        intake_version: c.intake.version,
        operation_version: c.operation.version,
        mapping_version: 1,
        publication_id: id(11),
        publication_revision: 1,
        material_hash: 'a'.repeat(64),
        identity_fingerprint: 'SYNTHETIC fingerprint',
        coverage_generation: 'SYNTHETIC generation',
        binding: 'SYNTHETIC binding',
        reasons: [{ code: 'RELIEF_PROGRAM_ARCHIVED', detail: 'SYNTHETIC' }],
        evaluated_at: time,
        valid_until: null,
        manual_approval_recorded: false,
        stock_effect: 'none',
      },
      capabilities: { approve: { allowed: false, reasons: closed.reasons }, decline: { allowed: true, reasons: [] } },
    });
    fixture.componentRef.setInput('context', archived(context()));
    const intents: unknown[] = [];
    page.action.subscribe((i) => intents.push(i));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      words = () => el.textContent!.replace(/\s+/g, ' ');
    expect(words()).toContain('Its program was archived');
    expect(words()).toContain('Choose another program on the What to give step, then decide. Or decline it below.');
    expect(words()).toContain('Program archived · checked');
    // Said once: no general line beside it.
    expect(words()).not.toContain('Choose a published program');
    expect(words()).not.toContain('You can approve once the checks above are done');
    [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Choose another program')!.click();
    expect(intents).toEqual([{ kind: 'mapping' }]);
    page.update('decision', 'approve');
    expect(page.decideBlocker()).toBe('Its program was archived. Choose another program first (the button above).');
    // An appeal: its past relief isn't asked for again, since nothing can be approved from this program.
    fixture.componentRef.setInput('context', archived(appeal(false)));
    fixture.detectChanges();
    expect(words()).toContain('Or keep the decline below.');
    expect(page.recheckCoverage()).toBe(false);
    // Paused: it is waited for, and whoever paused it is asked.
    const paused = archived(context());
    paused.evaluation!.reasons = [{ code: 'RELIEF_PROGRAM_PAUSED', detail: 'SYNTHETIC' }];
    paused.capabilities.decline = closed;
    fixture.componentRef.setInput('context', paused);
    fixture.detectChanges();
    expect(words()).toContain('Program paused · checked');
    expect(words()).toContain('nothing can be approved from it until it is resumed');
    expect(words()).toContain('To decline: it opens again once the program is resumed.');
    expect(words()).not.toContain('Its program was archived');
  });
  it('what was chosen changed since (26 Dec 2026): it is chosen again first, with one button, in an appeal and under review', async () => {
    const { fixture, page } = await setup();
    const changed = (c: DecisionDetailR2, decline: boolean): DecisionDetailR2 => ({
      ...c,
      operation: { ...c.operation, ended: false },
      coverage: { ...c.coverage, status: 'needs_verification' },
      evaluation: {
        status: 'needs_configuration',
        intake_id: c.intake.id,
        intake_version: c.intake.version,
        operation_version: c.operation.version,
        mapping_version: 1,
        publication_id: id(11),
        publication_revision: 1,
        material_hash: 'a'.repeat(64),
        identity_fingerprint: 'SYNTHETIC corrected record',
        coverage_generation: 'SYNTHETIC generation',
        binding: null,
        reasons: [{ code: 'MAPPING_OR_PUBLICATION_CHANGED', detail: 'SYNTHETIC' }],
        evaluated_at: time,
        valid_until: null,
        manual_approval_recorded: false,
        stock_effect: 'none',
      },
      capabilities: {
        approve: { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'SYNTHETIC' }] },
        decline: decline
          ? { allowed: true, reasons: [] }
          : { allowed: false, reasons: [{ code: 'MANUAL_DECISION_UNAVAILABLE', detail: 'SYNTHETIC' }] },
      },
    });
    const intents: unknown[] = [];
    page.action.subscribe((i) => intents.push(i));
    const el = fixture.nativeElement as HTMLElement,
      words = () => el.textContent!.replace(/\s+/g, ' '),
      button = () => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Choose what to give again');
    // A family that corrected its record after a decline, and appealed: past relief comes after the new choice.
    fixture.componentRef.setInput('context', changed(appeal(false), true));
    fixture.detectChanges();
    expect(words()).toContain('Choose what to give again first');
    expect(words()).toContain('Keeping the decline doesn’t need it.');
    expect(words()).toContain('What to give has to be chosen again · checked');
    expect(words()).not.toContain('Program allowance not set up yet');
    expect(words()).not.toContain('Check past relief again first');
    expect(words()).not.toContain('You can approve once the checks above are done');
    button()!.click();
    expect(intents).toEqual([{ kind: 'mapping' }]);
    page.update('decision', 'approve');
    expect(page.decideBlocker()).toBe('Choose what to give again first (the button above).');
    page.update('decision', 'decline');
    page.update('citizenReason', 'SYNTHETIC: we checked again');
    expect(page.decideBlocker()).toBe('Tick the box to say you checked the request.');
    // Under review the server takes neither answer before the new choice: the card says so once.
    fixture.componentRef.setInput('context', changed(context(), false));
    fixture.detectChanges();
    expect(button()).toBeTruthy();
    expect(words()).not.toContain('Keeping the decline');
    expect(words()).not.toContain('To decline:');
    page.update('decision', 'decline');
    expect(page.decideBlocker()).toBe('Choose what to give again first (the button above).');
    // Nothing changed, but the chosen operation opens on a later day: that day is said, once, and nothing is chosen again.
    const early = changed(context(), false);
    early.mapping = { ...early.mapping!, cycle: { ...early.mapping!.cycle, opens_at: '2026-10-20T00:00:00+08:00' } };
    fixture.componentRef.setInput('context', early);
    fixture.detectChanges();
    expect(button()).toBeUndefined();
    expect(words()).toContain('Its relief operation opens on 20 Oct 2026 · checked');
    expect(words()).toContain('Decide the request from that day, or choose another operation on the What to give step.');
    expect(words()).not.toContain('To decline:');
    page.update('decision', 'decline');
    expect(page.decideBlocker()).toBe('Its relief operation opens on 20 Oct 2026. Decide the request from that day.');
    // Today's server doesn't open step 2 in an appeal, and refuses its decline: no button that leads nowhere.
    fixture.componentRef.setInput('context', changed(appeal(false), false));
    fixture.detectChanges();
    expect(button()).toBeUndefined();
    expect(words()).toContain('Check past relief again first');
  });
  it('the server’s word wins over the older signs; without it, the older signs are read as before', async () => {
    const { fixture, page } = await setup();
    const signs = { ...appeal(false), capabilities: { approve: closed, decline: closed } };
    fixture.componentRef.setInput('context', signs);
    expect(page.operationEnded()).toBe(false);
    fixture.componentRef.setInput('context', { ...signs, operation: context().operation });
    expect(page.operationEnded()).toBe(true);
  });
});
