import { TestBed } from '@angular/core/testing';
import { RELIEF_DEFAULTS, ReliefRuleEditor } from './relief-rule-editor';
import { ruleEditorFixture } from './relief-rule-preview';
import { blankRuleDraft, completeRuleMaterial, hoursToSeconds, ruleDraftProblems } from '../core/relief-rule-editor';
describe('explicit program rule configuration', () => {
  it('leaves all policy settings unconfigured in a new draft', () => {
    const draft = blankRuleDraft();
    expect(Object.values(draft).every((value) => value === '')).toBe(true);
    expect(completeRuleMaterial(draft, ruleEditorFixture())).toBeNull();
    expect(ruleDraftProblems(draft, ruleEditorFixture()).length).toBeGreaterThan(10);
  });
  it('keeps explicit no separation/no expiry different from missing choices', () => {
    const c = ruleEditorFixture('ready'),
      draft = c.record!.draft!;
    const material = completeRuleMaterial(draft, c)!;
    expect(material.reservation.validity).toEqual({ kind: 'no_auto_expiry' });
    expect(material.actors.separate_approver_issuer).toBe(false);
    expect(material.supporting_reference).toBeNull();
    expect(material.items[0].quantity_rule.amount).toBe('1.000');
    draft.separateApproverIssuer = '';
    expect(completeRuleMaterial(draft, c)).toBeNull();
  });
  it('rejects overprecision and fractional reservation seconds without rounding or defaults', () => {
    const c = ruleEditorFixture('ready'),
      draft = c.record!.draft!;
    draft.quantity = '1.0001';
    draft.lifetime = 'duration';
    draft.seconds = '1.5';
    expect(completeRuleMaterial(draft, c)).toBeNull();
    expect(draft.quantity).toBe('1.0001');
    expect(draft.seconds).toBe('1.5');
  });
  async function setup(mode = 'empty') {
    TestBed.configureTestingModule({ imports: [ReliefRuleEditor] });
    const fixture = TestBed.createComponent(ReliefRuleEditor);
    fixture.componentRef.setInput('context', ruleEditorFixture(mode));
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance };
  }
  it('DR-46: every few days starts on the DSWD basis: 2 days in a centre, and 1 extra from 6 members; typed values stay', async () => {
    const { page } = await setup();
    const setPeriod = (v: string) => (page as unknown as { setPeriod: (v: string) => void }).setPeriod(v);
    setPeriod('rolling_days');
    expect(page.draft()).toMatchObject({
      allowancePeriod: 'rolling_days',
      allowanceDays: String(RELIEF_DEFAULTS.days),
      allowanceEvacDays: '2',
      allowanceCountFrom: 'received',
      largeMin: '6',
      largeExtra: '1',
    });
    TestBed.resetTestingModule();
    const typed = await setup();
    typed.page.update('allowanceEvacDays', '4');
    typed.page.update('largeMin', '8');
    (typed.page as unknown as { setPeriod: (v: string) => void }).setPeriod('rolling_days');
    expect(typed.page.draft()).toMatchObject({ allowanceEvacDays: '4', largeMin: '8', largeExtra: '' });
  });
  it('says where to add an operation or item when the program office has none (19 Dec 2026)', async () => {
    TestBed.configureTestingModule({ imports: [ReliefRuleEditor] });
    const fixture = TestBed.createComponent(ReliefRuleEditor);
    const base = ruleEditorFixture('empty');
    fixture.componentRef.setInput('context', { ...base, cycles: [], items: [] });
    fixture.detectChanges();
    await fixture.whenStable();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('No relief operation is open for the office that runs this program');
    expect(text).toContain('has no relief item yet');
    fixture.componentRef.setInput('context', base);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('No relief operation is open for the office');
  });
  it('saves the whole incomplete UI draft as intent without publishing or dropping unfinished settings', async () => {
    const { page } = await setup();
    const emit = vi.spyOn(page.action, 'emit');
    page.update('lifetime', 'duration');
    page.update('seconds', '');
    page.save();
    expect(emit).toHaveBeenCalledExactlyOnceWith({ kind: 'save', draft: page.draft(), expected_version: 0, expected_material_version: 0 });
    expect(page.context().record).toBeNull();
    expect(page.draft().lifetime).toBe('duration');
  });
  it('requires a saved server-reviewed complete revision and explicit review to publish', async () => {
    const { page } = await setup('ready');
    const emit = vi.spyOn(page.action, 'emit');
    page.publish();
    expect(emit).not.toHaveBeenCalled();
    page.reviewed.set(true);
    page.publish();
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'publish',
      expected_version: 2,
      expected_material_version: 1,
      reviewed_material_hash: 'a'.repeat(64),
    });
    expect(page.context().record?.state).toBe('draft');
    page.update('quantity', '2.000');
    page.reviewed.set(true);
    page.publish();
    expect(emit).toHaveBeenCalledTimes(1);
  });
  it('blocks writes under assignment denial or unresolved command', async () => {
    const { fixture, page } = await setup('unassigned');
    const emit = vi.spyOn(page.action, 'emit');
    page.update('sourceNote', 'must not enter');
    page.save();
    expect(page.draft().sourceNote).toBe('');
    fixture.componentRef.setInput('context', ruleEditorFixture('ready'));
    fixture.componentRef.setInput('uncertain', 'generated-uuid');
    fixture.detectChanges();
    await fixture.whenStable();
    page.reviewed.set(true);
    page.publish();
    expect(emit).not.toHaveBeenCalled();
  });
  it('preserves unsaved local draft on revision change and requires deliberate replacement', async () => {
    const { fixture, page } = await setup('ready');
    page.update('sourceNote', 'Local unfinished note');
    const next = ruleEditorFixture('ready');
    next.record!.version++;
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(true);
    expect(page.draft().sourceNote).toBe('Local unfinished note');
    expect(page.locked()).toBe(true);
    page.adopt();
    expect(page.draft().sourceNote).toBe('');
    expect(page.changed()).toBe(false);
  });
  it('requires a nonblank reason and current revision for a separate revoke intent', async () => {
    const { page } = await setup('published');
    const emit = vi.spyOn(page.action, 'emit');
    page.reviewed.set(true);
    page.revoke();
    expect(emit).not.toHaveBeenCalled();
    page.revokeReason.set('SYNTHETIC revised program');
    page.revoke();
    expect(emit).toHaveBeenCalledExactlyOnceWith({ kind: 'revoke', expected_version: 2, reason: 'SYNTHETIC revised program' });
    expect(page.context().record?.state).toBe('published');
  });
  it('can explicitly publish a server-reviewed replacement draft while an earlier publication remains active', async () => {
    const { page } = await setup('published-edit');
    const emit = vi.spyOn(page.action, 'emit');
    page.reviewed.set(true);
    page.publish();
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'publish',
      expected_version: 2,
      expected_material_version: 1,
      reviewed_material_hash: 'b'.repeat(64),
    });
    expect(page.context().record?.active?.quantity).toBe('1.000');
    expect(page.draft().quantity).toBe('0.500');
  });
  it('acknowledges its own save when the server fills the batch rule and keeps its own field order (19 Dec 2026)', async () => {
    const { fixture, page } = await setup('ready');
    page.update('expiry', '');
    page.update('sourceNote', 'SYNTHETIC note');
    const next = ruleEditorFixture('ready');
    next.record!.version++;
    next.record!.material_version++;
    const sent = { ...page.draft(), expiry: 'known_current_or_not_applicable' as const };
    next.record!.draft = Object.fromEntries(Object.entries(sent).reverse()) as typeof sent;
    page.acknowledgeSave(next);
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(false);
    expect(page.dirty()).toBe(false);
  });
  it('acknowledges only an exact own save without mislabelling it as an external draft replacement', async () => {
    const { fixture, page } = await setup('ready');
    page.update('sourceNote', '  SYNTHETIC unfinished note  ');
    const next = ruleEditorFixture('ready');
    next.record!.version++;
    next.record!.material_version++;
    next.record!.draft = structuredClone(page.draft());
    page.acknowledgeSave(next);
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.dirty()).toBe(false);
    expect(page.changed()).toBe(false);
    expect(page.draft().sourceNote).toBe('  SYNTHETIC unfinished note  ');
    expect(page.reviewed()).toBe(false);
  });
  it('edge matrix J30 (24 Dec 2026): Hours to hold it keeps what was typed, sends seconds, and its line speaks in hours', async () => {
    const { fixture, page } = await setup();
    const box = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('label.field')]
        .find((l) => l.textContent?.startsWith('Hours to hold it'))!
        .querySelector('input') as HTMLInputElement;
    page.update('lifetime', 'duration');
    page.part.set('handout');
    fixture.detectChanges();
    await fixture.whenStable();
    const type = async (v: string) => {
      box().value = v;
      box().dispatchEvent(new Event('input'));
      fixture.detectChanges();
      await fixture.whenStable();
    };
    await type('1.5');
    expect(box().value).toBe('1.5');
    expect(page.draft().seconds).toBe('5400');
    expect(page.problems().some((p) => p.includes('hours to hold it'))).toBe(false);
    for (const bad of ['0', '1.', 'abc', '1.005']) {
      await type(bad);
      expect(box().value).toBe(bad);
      expect(page.problems()).toContain(
        'Enter the hours to hold it: a number above 0, such as 72 for three days or 1.5 for an hour and a half.',
      );
      expect(page.problems().join(' ')).not.toContain('seconds');
    }
    await type('72');
    expect(page.draft().seconds).toBe(String(72 * 3600));
    expect(box().value).toBe('72');
  });
  it('edge matrix J30: hoursToSeconds takes hours with up to two decimals and nothing else', () => {
    expect(hoursToSeconds('72')).toBe('259200');
    expect(hoursToSeconds(' 1.5 ')).toBe('5400');
    expect(hoursToSeconds('0.25')).toBe('900');
    expect(hoursToSeconds('1.15')).toBe('4140');
    for (const bad of ['', '0', '0.00', '1.', '-1', '1e3', '1,5', '1.005']) expect(hoursToSeconds(bad)).toBeNull();
  });
  it('End-to-end run (22 Dec 2026): a rule saved before allowances that gives once per operation shows that in How often', async () => {
    const { fixture, page } = await setup();
    const how = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('label.field')]
        .find((l) => l.textContent?.startsWith('How often a family can get it'))!
        .querySelector('select') as HTMLSelectElement;
    page.update('repeat', 'once_per_cycle');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(how().value).toBe('once_per_operation');
    expect(page.draft().allowancePeriod).toBe('');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('This allowance still says');
    page.update('repeat', 'within_published_quantity_cap');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(how().value).toBe('');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('This allowance still says more than once, up to the maximum.');
  });
});
