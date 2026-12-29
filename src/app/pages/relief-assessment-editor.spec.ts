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
  it('edge matrix J28 (24 Dec 2026): says why a typed quantity can’t be saved', async () => {
    const { page, fixture } = await setup();
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    const said = (q: string) => {
      page.quantity.set(q);
      return page.quantityProblem();
    };
    expect(said('1,000')).toBe('Write the quantity without commas, like 1000.');
    expect(said('05')).toBe('Write the quantity without a 0 in front, like 5.');
    expect(said(' 5')).toBe('Remove the spaces around the quantity.');
    expect(said('1.0001')).toBe('Enter a number above 0 with at most 3 decimal places.');
    expect(said('1.000')).toBe('');
    expect(said('')).toBe('');
    page.quantity.set('1,000');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Write the quantity without commas, like 1000.');
  });
  it('matrix G J28.3: names the program’s allowance before Save, and J28.2: says why Save is grey (FI-12: no tick here)', async () => {
    const { page, fixture } = await setup();
    const c = context();
    fixture.componentRef.setInput('context', {
      ...c,
      programs: [
        {
          ...c.programs[0],
          items: [
            {
              ...c.programs[0].items[0],
              unit: { unit_code: 'pack', precision: 0, item_version: 1 },
              rule: { kind: 'maximum', amount: '1' },
            },
          ],
        },
      ],
    });
    fixture.detectChanges();
    await fixture.whenStable();
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    expect(page.quantity()).toBe('1');
    expect(page.saveBlocker()).toBe('');
    // FI-12 (24 Dec 2026): the approval keeps one tick, on the decision; this step has none.
    expect((fixture.nativeElement as HTMLElement).querySelector('input[type=checkbox]')).toBeNull();
    page.changeQuantity('2');
    expect(page.allowanceProblem()).toBe('This program gives at most 1 pack per family. Enter 1 or less.');
    expect(page.valid()).toBe(false);
    expect(page.saveBlocker()).toBe('Fix the quantity above.');
    page.changeQuantity('');
    expect(page.saveBlocker()).toBe('Enter the quantity.');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Not ready to save: Enter the quantity.');
    page.changeQuantity('1');
    expect(page.saveBlocker()).toBe('');
    const save = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Save what to give',
    )!;
    fixture.detectChanges();
    expect(save.disabled).toBe(false);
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
    const latest = context();
    latest.request.version++;
    latest.programs[0].rule_version++;
    fixture.componentRef.setInput('context', latest);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.programKey()).toBe('generated-program');
    expect(page.itemId()).toBe('generated-item');
    expect(page.quantity()).toBe('1.000');
    expect(page.changed()).toBe(true);
    expect(page.locked()).toBe(true);
    page.adopt();
    expect(page.quantity()).toBe('');
    expect(page.changed()).toBe(false);
  });
  it('a second read of the same request keeps what was chosen, without a word about newer details (30 Dec 2026)', async () => {
    const { fixture, page } = await setup();
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    page.quantity.set('1.000');
    const again = context(),
      later = '2026-12-30T09:00:00.000Z';
    again.server_time = later;
    again.identity.checked_at = later;
    again.coverage.checked_at = later;
    if (again.evaluation) again.evaluation = { ...again.evaluation, evaluated_at: later, valid_until: later, binding: 'another' };
    fixture.componentRef.setInput('context', again);
    fixture.detectChanges();
    await fixture.whenStable();
    expect([page.changed(), page.locked(), page.quantity()]).toEqual([false, false, '1.000']);
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Newer details are available');
  });
  it('cannot emit mapping while command uncertainty or assignment denial remains', async () => {
    const { fixture, page } = await setup();
    page.chooseProgram('generated-program');
    page.chooseItem('generated-item');
    page.quantity.set('1.000');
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
    expect(summary.textContent).toContain('Quantity1 kg');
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
  it('a choice that can’t be given any more opens the form at once, filled in as it was where it is still offered (26 Dec 2026)', async () => {
    TestBed.configureTestingModule({ imports: [ReliefAssessmentEditor] });
    const fixture = TestBed.createComponent(ReliefAssessmentEditor),
      page = fixture.componentInstance;
    const base = context(),
      pack = { unit_code: 'pack', precision: 0, item_version: 1 },
      program = (key: string, amount = '3') => ({
        ...base.programs[0],
        key,
        label: 'SYNTHETIC ' + key,
        items: [
          { id: 'rice', label: 'SYNTHETIC rice', unit: pack, rule: { kind: 'maximum' as const, amount } },
          { id: 'kit', label: 'SYNTHETIC kit', unit: pack, rule: { kind: 'exact' as const, amount: '1' } },
        ],
      }),
      mapped = {
        program_key: 'floods',
        program_label: 'SYNTHETIC floods',
        rule_version: 1,
        cycle_id: 'generated-cycle',
        cycle_label: 'SYNTHETIC cycle',
        item_id: 'rice',
        item_label: 'SYNTHETIC rice',
        unit: pack,
        quantity: '2',
      };
    let read = 0;
    const show = async (again: string, programs: ReliefAssessmentContext['programs']) => {
      fixture.componentRef.setInput('again', again);
      // Each read has its own time, as the server's do.
      const at = new Date(Date.parse(stamp) + ++read * 1000).toISOString();
      fixture.componentRef.setInput('context', { ...base, programs, mapped, server_time: at });
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    };
    const chosen = () => [page.programKey(), page.cycleId(), page.itemId(), page.quantity()];
    // The family's record changed: the same choice, one press to save it again, and no green "Saved" above it.
    let words = await show('changed', [program('storms'), program('floods')]);
    expect(words).toContain(
      'Chosen before: SYNTHETIC floods, SYNTHETIC rice: 2 packs. The family’s record, the program or its item changed since.',
    );
    expect(words).not.toContain('Saved: what to give');
    expect(words).not.toContain('Keep the saved choice');
    expect(chosen()).toEqual(['floods', 'generated-cycle', 'rice', '2']);
    const emit = vi.spyOn(page.action, 'emit');
    page.map();
    expect(emit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: 'map',
        fields: expect.objectContaining({ program_key: 'floods', lines: [{ item_id: 'rice', unit: pack, quantity: '2' }] }),
      }),
    );
    // The allowance gives less now: its amount, never one that Save refuses.
    await show('changed', [program('floods', '1')]);
    expect(chosen()).toEqual(['floods', 'generated-cycle', 'rice', '1']);
    expect(page.saveBlocker()).toBe('');
    // Archived: it is named, and nothing is chosen for staff while there are more to choose from.
    words = await show('archived', [program('storms'), program('quakes'), program('fires')]);
    expect(words).toContain('Chosen before: SYNTHETIC floods, SYNTHETIC rice: 2 packs. That program was archived. Choose another one.');
    expect(chosen()).toEqual(['', '', '', '']);
    // An operation that opens on a later day says so before the request is matched to it.
    const opens = (at: string) => ({
      ...program('floods'),
      operations: [
        {
          id: 'tomorrow',
          label: 'SYNTHETIC next flood',
          latest: true,
          rule_id: 'r',
          rule_version: 1,
          items: program('floods').items,
          last_pack: null,
          opens_at: at,
        },
      ],
    });
    expect(await show('changed', [opens('2026-10-20T00:00:00+08:00')])).toContain('This relief operation opens on 20 Oct 2026.');
    expect(await show('changed', [opens('2026-10-01T00:00:00+08:00')])).not.toContain('This relief operation opens on');
    // Its program gives nothing now: that, and no "check it below" over a program that was never chosen.
    words = await show('changed', [program('storms')]);
    expect(words).toContain(
      'Chosen before: SYNTHETIC floods, SYNTHETIC rice: 2 packs. That program gives no relief now. Choose another one.',
    );
    expect(words).not.toContain('Check it below');
    // It holds, or its program is only paused: the saved choice as before, with its name instead of a code.
    words = await show('', [program('storms')]);
    expect(words).toContain('Saved: what to give');
    expect(words).toContain('SYNTHETIC floods');
    expect(words).toContain('SYNTHETIC rice (pack)');
    expect(words).not.toContain('Chosen before');
  });
  describe('reader’s round (26 Dec 2026): step 2 never sends staff round in circles', () => {
    const pack = { unit_code: 'pack', precision: 0, item_version: 1 },
      operation = (id: string, over: object = {}) => ({
        id,
        label: 'SYNTHETIC ' + id,
        latest: true,
        rule_id: 'rule',
        rule_version: 1,
        items: [{ id: 'rice', label: 'SYNTHETIC rice', unit: pack, rule: { kind: 'exact' as const, amount: '1' } }],
        last_pack: null,
        ...over,
      }),
      program = (...operations: ReturnType<typeof operation>[]) => ({ ...context().programs[0], key: 'floods', operations }),
      mapped = {
        program_key: 'floods',
        program_label: 'SYNTHETIC floods',
        rule_version: 1,
        cycle_id: 'first flood',
        item_id: 'rice',
        item_label: 'SYNTHETIC rice',
        unit: pack,
        quantity: '1',
      };
    async function show(again: string, programs: ReliefAssessmentContext['programs'], chosen: typeof mapped | null = mapped) {
      TestBed.configureTestingModule({ imports: [ReliefAssessmentEditor] });
      const fixture = TestBed.createComponent(ReliefAssessmentEditor);
      fixture.componentRef.setInput('again', again);
      fixture.componentRef.setInput('context', { ...context(), programs, mapped: chosen });
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const now = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
      // `read` gives the words again after something was chosen.
      const read = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return now();
      };
      return { page: fixture.componentInstance, words: now(), read };
    }
    const ended = { ended_on: '2026-10-10T12:00:00+08:00' };

    it('an allowance published before its program changed: nothing can be saved, and it says who publishes it again', async () => {
      const { page, words } = await show('changed', [program(operation('first flood', { renew: true }))]);
      expect(words).toContain('changed after its allowance was published, so nothing can be saved from it yet.');
      expect(words).toContain('Ask the staff assigned to the program’s allowance to publish it again, then reload this page.');
      expect(words).not.toContain('Check it below and save it again');
      expect(words).not.toContain('so the request goes into it');
      expect(page.saveBlocker()).toBe('Its allowance has to be published again first.');
      const emit = vi.spyOn(page.action, 'emit');
      page.map();
      expect(emit).not.toHaveBeenCalled();
    });

    it('its own operation is the only one and has ended: it isn’t offered as the way on', async () => {
      const { page, words } = await show('ended', [program(operation('first flood', ended))]);
      expect(words).toContain('This relief operation ended on 10 Oct 2026, so nothing can be approved from it.');
      expect(words).toContain(
        'To give relief, ask whoever manages relief operations to start a new one. Or decline the request in step 4.',
      );
      expect(words).not.toContain('Choose the one now running');
      expect(words).not.toContain('so the request goes into it');
      expect(page.saveBlocker()).toBe('That relief operation has ended. Choose another one, or decline the request in step 4.');
    });

    it('closed by hand, its program has nothing to choose here any more: another program, or a decline', async () => {
      const other = { ...program(operation('storm relief')), key: 'storms' },
        more = await show('ended', [other]);
      expect(more.words).toContain('its program has no running one. Choose another program, or decline the request in step 4.');
      TestBed.resetTestingModule();
      const none = await show('ended', []);
      expect(none.words).toContain('its program has no running one. To decline the request, go to step 4.');
      // What makes one show, for staff who can't see the running one; and no empty Quantity box with a grey Save under it.
      expect(none.words).toContain('No program can be chosen now. One shows here while its relief operation is running');
      expect(none.words).not.toContain('Quantity');
      expect(none.words).not.toContain('Save what to give');
    });

    it('with no program at all, it says what makes one show, and nothing to fill in', async () => {
      const { words } = await show('archived', []);
      expect(words).toContain('No program can be chosen now. One shows here while its relief operation is running');
      expect(words).toContain('That program was archived. To decline the request, go to step 4.');
      expect(words).not.toContain('Choose another one');
      expect(words).not.toContain('Quantity');
    });

    it('an older server takes nothing into an ended operation: it says what the request waits for', async () => {
      const { page, words } = await show('', [program(operation('first flood', { ...ended, shut: true }))], null);
      expect(words).toContain('Nothing can be saved into it either, so the request waits until a new relief operation is started');
      expect(words).not.toContain('only to decline');
      expect(page.saveBlocker()).toBe('That relief operation has ended.');
    });

    it('the running operation is picked over an ended one, though the ended one is newer', async () => {
      const { page, words } = await show('ended', [program(operation('first flood', ended), operation('second flood', { latest: false }))]);
      expect(page.cycleId()).toBe('second flood');
      expect(words).toContain('SYNTHETIC first flood (ended)');
      expect(words).toContain('That relief operation has ended. Choose the one now running.');
      expect(page.saveBlocker()).toBe('');
    });

    it('the operation running now is picked over the newest one, which opens tomorrow', async () => {
      const next = operation('second flood', { opens_at: '2026-10-19T18:00:00+08:00' }),
        now = operation('first flood', { latest: false, opens_at: '2026-10-01T00:00:00+08:00' });
      const { page, words } = await show('', [program(next, now)], null);
      expect(page.cycleId()).toBe('first flood');
      expect(words).toContain('The one running now is picked. The newest opens on 19 Oct 2026, 6:00 PM.');
      expect(words).not.toContain('An earlier operation is chosen');
      // Alone, it is picked, and only its day is said.
      TestBed.resetTestingModule();
      const alone = await show('', [program(next)], null);
      expect(alone.page.cycleId()).toBe('second flood');
      expect(alone.words).toContain('opens on 19 Oct 2026, 6:00 PM. The request can be approved or declined from then, not before.');
      expect(alone.words).not.toContain('so the request goes into it');
    });

    it('its operation has ended and the next one opens tomorrow: a decline goes first, not after saving here', async () => {
      const next = operation('second flood', { opens_at: '2026-10-19T18:00:00+08:00' });
      const { page, words, read } = await show('ended', [program(next, operation('first flood', { ...ended, latest: false }))]);
      expect(page.cycleId()).toBe('second flood');
      expect(words).toContain('The next one is not open yet: to decline the request now, do it in step 4 instead of saving here.');
      expect(words).not.toContain('Choose the one now running');
      page.chooseOperation('first flood');
      expect(await read()).toContain('To give relief, choose the one that opens next. Or decline the request in step 4.');
    });

    it('the family’s own program has ended while another one gives relief: that one is named first, then the decline', async () => {
      const own = program(operation('first flood', ended)),
        other = { ...program(operation('storm relief')), key: 'storms', label: 'SYNTHETIC storms' };
      for (const [shut, line] of [
        [
          false,
          'To give relief, choose a program or an operation that is running now. Save this one only to decline the request in step 4.',
        ],
        [true, 'Nothing can be saved into it either. To give relief, choose a program or an operation that is running now.'],
      ] as const) {
        const { page, read } = await show('', [shut ? program(operation('first flood', { ...ended, shut })) : own, other], null);
        page.chooseProgram('floods');
        const words = await read();
        expect(words).toContain(line);
        expect(words).not.toContain('has to be started first');
        expect(words).not.toContain('the request waits until');
        TestBed.resetTestingModule();
      }
    });

    it('a request with nothing chosen can still go into an ended operation: only then can it be declined', async () => {
      const { page, words } = await show('', [program(operation('first flood', ended))], null);
      expect(words).toContain(
        'To give relief, a new relief operation has to be started first. Save this one only to decline the request in step 4.',
      );
      expect(page.saveBlocker()).toBe('');
    });
  });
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
describe('Ella (20 Dec 2026): staff choose the relief operation, the newest picked, and see what the family already got', () => {
  const pack = { unit_code: 'pack', precision: 0, item_version: 1 };
  function twoOperations(received = true): ReliefAssessmentContext {
    const c = context();
    c.server_time = '2026-12-20T03:00:00.000Z';
    c.programs[0] = {
      ...c.programs[0],
      operations: [
        {
          id: 'op-new',
          label: 'SYNTHETIC flood relief',
          latest: true,
          rule_id: 'rule-new',
          rule_version: 5,
          items: [{ id: 'item-pack', label: 'SYNTHETIC food pack', unit: pack, rule: { kind: 'exact', amount: '1' } }],
          last_pack: null,
        },
        {
          id: 'op-old',
          label: 'SYNTHETIC regular relief',
          latest: false,
          rule_id: 'rule-old',
          rule_version: 3,
          items: [{ id: 'item-pack', label: 'SYNTHETIC food pack', unit: pack, rule: { kind: 'exact', amount: '2' } }],
          last_pack: { date: '2026-12-13', quantity: '1', unit_code: 'pack', received },
        },
      ],
      last_pack: { date: '2026-12-13', quantity: '1', unit_code: 'pack', received, operation: 'SYNTHETIC regular relief' },
    };
    return c;
  }
  async function setup(c: ReliefAssessmentContext) {
    TestBed.configureTestingModule({ imports: [ReliefAssessmentEditor] });
    const fixture = TestBed.createComponent(ReliefAssessmentEditor);
    fixture.componentRef.setInput('context', c);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, page: fixture.componentInstance, el };
  }
  it('picks the newest operation with its item and amount, and says when and where the family last got relief', async () => {
    const { page, el } = await setup(twoOperations());
    expect(page.cycleId()).toBe('op-new');
    expect(page.itemId()).toBe('item-pack');
    expect(page.quantity()).toBe('1');
    const select = [...el.querySelectorAll('label.field')].find((l) => l.textContent?.startsWith('Relief operation'))!;
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'SYNTHETIC flood relief (newest)',
      'SYNTHETIC regular relief',
    ]);
    const notice = el.querySelector('p.notice[role="status"]')!;
    expect(notice.textContent).toBe(
      'Their last relief from SYNTHETIC program: 1 pack, 7 days ago (13 Dec 2026), in SYNTHETIC regular relief.',
    );
    expect(notice.classList).not.toContain('warning');
  });
  it('choosing an earlier operation uses its own rule, warns that the family already got relief there, and saves it', async () => {
    const { fixture, page, el } = await setup(twoOperations());
    const emit = vi.spyOn(page.action, 'emit');
    page.chooseOperation('op-old');
    fixture.detectChanges();
    expect(page.quantity()).toBe('2');
    const notice = el.querySelector('p.notice[role="status"]')!;
    expect(notice.textContent).toBe(
      'This family already got relief in this relief operation: 1 pack, 7 days ago (13 Dec 2026). Step 4 checks their allowance before anything is given.',
    );
    expect(notice.classList).toContain('warning');
    page.map();
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'map',
      fields: {
        intake_id: 'generated-request',
        expected_intake_version: 3,
        program_key: 'generated-program',
        expected_rule_version: 3,
        cycle_id: 'op-old',
        lines: [{ item_id: 'item-pack', unit: pack, quantity: '2' }],
      },
    });
  });
  it('says a pack approved and not collected yet plainly', async () => {
    const { fixture, page, el } = await setup(twoOperations(false));
    page.chooseOperation('op-old');
    fixture.detectChanges();
    expect(el.querySelector('p.notice[role="status"]')!.textContent).toBe(
      'This family was already approved for relief in this relief operation: 1 pack, 7 days ago (13 Dec 2026). It is not collected yet. Step 4 checks their allowance before anything is given.',
    );
  });
  it('with one open operation it is named, not a list, and nothing is said when the family got nothing yet', async () => {
    const { el } = await setup(context());
    expect([...el.querySelectorAll('label.field')].some((l) => l.textContent?.startsWith('Relief operation'))).toBe(false);
    expect(el.querySelector('.cyclefrom')!.textContent).toContain('Relief operation: SYNTHETIC cycle');
    // Nothing about past relief. The one status line is why Save waits (matrix G: this item has no amount to fill in).
    expect([...el.querySelectorAll('p.notice[role="status"]')].map((p) => p.textContent!.trim())).toEqual([
      'Not ready to save: Enter the quantity.',
    ]);
  });
});
