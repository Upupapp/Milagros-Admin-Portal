import { TestBed } from '@angular/core/testing';
import { ReliefCoverageEditor } from './relief-coverage-editor';
import type { CoverageContextR3 } from '../core/relief-coverage-read-types';
import type { CoverageSource } from '../core/relief-coverage-types';
import { systemRelief, type SystemRelief } from '../core/relief-operation-projections';
import type * as OT from '../core/relief-operations-types';
import { TypedParts } from '../core/typed-work';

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
    expect(rows[0].textContent).toContain('Paper list: check it by hand');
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

  it('tells the request’s page what was typed, so it asks before it is left; opening the form is nothing (25 Dec 2026)', async () => {
    TestBed.configureTestingModule({ providers: [TypedParts] });
    const { fixture, page } = await setup(),
      typed = () => TestBed.inject(TypedParts).read().length;
    page.startAdd();
    fixture.detectChanges();
    expect(typed()).toBe(0);
    page.update('externalKey', 'SYNTHETIC 12');
    expect(typed()).toBe(1);
    page.closeForm();
    expect(typed()).toBe(0);
    fixture.destroy();
    expect(typed()).toBe(0);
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
    expect(text.indexOf('Check saved')).toBeLessThan(text.indexOf('Lists we checked'));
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

describe('R1 (25 Dec 2026): help recorded at an evacuation center', () => {
  const help: CoverageSource = {
      ...source(),
      source_id: id(9),
      kind: 'authoritative_system',
      reference: id(10),
      provenance_label: 'S06 assistance recorded at 2026-10-17T04:03:27.250Z; reconcile its returned record reference',
    },
    centerList: CoverageSource = { ...source(), source_id: id(11), kind: 'reviewed_centre_register' };
  /** What the server that takes a 0 for a center's record says is still to do. */
  const stillToMatch: CoverageContextR3['gaps'][number] = {
    id: id(12),
    code: 'ASSISTANCE_RECONCILIATION_REQUIRED',
    detail:
      'Use a reviewed register with the returned S06 record reference as external record key and its actual occurrence time; record explicit evidenced quantity/unit, 0 when it was none of this item',
    source_id: id(9),
    interval: null,
    resolution: 'review_source',
  };
  async function setup(change: (c: CoverageContextR3) => void = () => {}) {
    TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
    const fixture = TestBed.createComponent(ReliefCoverageEditor),
      sources = [help, source(), centerList],
      c = context();
    change(c);
    c.sources.items = sources;
    c.source_count = 3;
    fixture.componentRef.setInput('context', c);
    fixture.componentRef.setInput('sources', sources);
    fixture.componentRef.setInput('sourcesComplete', true);
    fixture.componentRef.setInput('entriesComplete', true);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('says it still has to be matched, and "Match this record" fills in what the center already wrote', async () => {
    const { fixture, page, el } = await setup();
    const entry = () => el.querySelector('.checked .entry')!;
    expect(el.querySelector<HTMLDetailsElement>('details.checked')!.open).toBe(true);
    expect(entry().textContent).toContain('Relief given at a center');
    expect(entry().textContent).not.toContain('Already counted by the portal');
    expect(entry().textContent).toContain('how much SYNTHETIC rice the family got');
    entry().querySelector('button')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.form()).toMatchObject({
      source: centerList.source_id,
      externalKey: help.reference,
      link: 'new',
      occurredAt: '2026-10-17T12:03:27',
      effectiveAt: '2026-10-17T12:03:27',
      quantity: '',
      stage: '',
      reference: '',
    });
    expect(entry().querySelector('button')).toBeNull();
    expect(el.textContent).toContain('Save relief record');
  });

  it('help that was none of this item, such as clothes, is matched with 0 once the server takes it; any other record is not', async () => {
    const { fixture, page, el } = await setup((c) => (c.gaps = [stillToMatch]));
    expect(el.querySelector('.checked .entry')!.textContent).toContain(
      'type how much SYNTHETIC rice the family got, or 0 if it was something else, such as clothes or medicine.',
    );
    el.querySelector<HTMLButtonElement>('.checked .entry button')!.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('or 0 if none of it was SYNTHETIC rice');
    page.update('quantity', '0');
    page.update('stage', 'issued');
    page.update('reference', 'Center logbook, page 4');
    expect(page.factValid()).toBe(true);
    // A record from a paper list says an amount, as before.
    page.update('externalKey', 'SYNTHETIC-paper-1');
    fixture.detectChanges();
    expect(page.factValid()).toBe(false);
    expect(el.textContent).not.toContain('or 0 if none of it was');
    page.update('quantity', '2');
    expect(page.factValid()).toBe(true);
  });

  it('a server that does not take 0 yet is not offered one', async () => {
    const { fixture, page, el } = await setup(
      (c) => (c.gaps = [{ ...stillToMatch, detail: 'Use a reviewed register; record explicit evidenced quantity/unit' }]),
    );
    expect(el.textContent).not.toContain('or 0 if');
    el.querySelector<HTMLButtonElement>('.checked .entry button')!.click();
    fixture.detectChanges();
    page.update('quantity', '0');
    page.update('stage', 'issued');
    page.update('reference', 'Center logbook, page 4');
    expect(page.factValid()).toBe(false);
    expect(el.textContent).not.toContain('or 0 if');
  });

  it('R5: adding a paper record warns that the date of the next pack may not count it', async () => {
    const { fixture, page, el } = await setup();
    expect(el.textContent).not.toContain('Check when the last pack was given');
    page.startAdd();
    fixture.detectChanges();
    expect(el.textContent).toContain('Check when the last pack was given before you approve another.');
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
    expect(el.textContent).not.toContain('No relief found for this family');
    expect(el.querySelector('.entry h3')?.textContent).toContain('Relief from another request · 1.25 kg · Approved');
    expect(page.result()).toBe('reconciled_records');
    const matched = el.querySelector<HTMLInputElement>('input[value="reconciled_records"]')!;
    expect(matched.checked).toBe(true);
    // Owner (17 Dec 2026, "fill in what can be"): the note is written for the chosen result; only the tick is left.
    expect(page.reviewReference()).toContain('the relief recorded for this family in this operation is matched');
    expect(page.reviewBlocker()).toContain('Tick the box');
    // 28 Dec 2026: a unit written as "packs" is "pack" beside 1.
    const packs = { ...claim(), provenance_label: 'approved · 1.000 packs; structured normal allocation already counted' };
    expect(page.portalAmount(packs)).toBe('1 pack · Approved');
  });
});

describe('Past relief through this system, beside the other lists (Ella, 22 Dec 2026)', () => {
  type Pack = { cycle_id: string; date: string; quantity: string; unit_code: string; stage: 'approved' | 'received'; make_up: boolean };
  const program = { key: 'synthetic', label: 'SYNTHETIC program' },
    cycle = { id: id(6), label: 'SYNTHETIC cycle' };
  const pack = (over: Partial<Pack> = {}): Pack => ({
    cycle_id: id(30),
    date: '2026-12-15',
    quantity: '1',
    unit_code: 'pack',
    stage: 'received',
    make_up: false,
    ...over,
  });
  /** Step 2's read of the request (GET /staff/relief-operations/:id), only the parts the line is made from. */
  const operation = (o: {
    here?: Pack | null;
    last?: (Pack & { operation_label: string | null }) | null;
    mapped?: boolean;
    /** The program's allowance: once per operation, or every 7 days. */
    allowance?: 'once_per_operation' | 'rolling_days';
  }) =>
    ({
      mapping: o.mapped === false ? null : { program, cycle },
      programs: [
        {
          program,
          cycle,
          publication: o.allowance
            ? {
                material: {
                  coverage: {
                    repeat: 'once_per_cycle',
                    allowance: { period: o.allowance, days: o.allowance === 'rolling_days' ? 7 : null },
                  },
                },
              }
            : {},
          items: [],
          operations: [{ cycle, latest: true, publication: {}, items: [], family_last_pack: o.here ?? null }],
          ...('last' in o ? { family_last_pack: o.last } : {}),
        },
      ],
      server_time: '2026-12-22T02:00:00Z',
    }) as unknown as OT.OperationContext;
  async function setup(sys: SystemRelief, sources = [source()]) {
    TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
    const fixture = TestBed.createComponent(ReliefCoverageEditor);
    fixture.componentRef.setInput('context', context());
    fixture.componentRef.setInput('sources', sources);
    fixture.componentRef.setInput('sourcesComplete', true);
    fixture.componentRef.setInput('entriesComplete', true);
    fixture.componentRef.setInput('systemRelief', sys);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { page: fixture.componentInstance, el, text: () => el.textContent ?? '' };
  }

  describe('28 Dec 2026: saving what to give also checks past relief', () => {
    async function auto(over: { sys?: SystemRelief; sources?: CoverageSource[]; change?: (c: CoverageContextR3) => void } = {}) {
      TestBed.configureTestingModule({ imports: [ReliefCoverageEditor] });
      const fixture = TestBed.createComponent(ReliefCoverageEditor),
        sent: { kind: string }[] = [],
        c = context();
      over.change?.(c);
      fixture.componentInstance.action.subscribe((x) => sent.push(x));
      fixture.componentRef.setInput('context', c);
      fixture.componentRef.setInput('sources', over.sources ?? [source()]);
      fixture.componentRef.setInput('sourcesComplete', true);
      fixture.componentRef.setInput('entriesComplete', true);
      fixture.componentRef.setInput('autoConfirm', true);
      fixture.detectChanges();
      await fixture.whenStable();
      // What the system itself gave is still being read: nothing is saved before it is known.
      expect(sent).toEqual([]);
      fixture.componentRef.setInput('systemRelief', over.sys ?? { state: 'none' });
      fixture.detectChanges();
      await fixture.whenStable();
      return { fixture, sent };
    }

    it('saves the check by itself, once, when no list and no record shows any relief', async () => {
      const { fixture, sent } = await auto();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ kind: 'review', fields: { result: 'confirmed_no_records' } });
      // The save failed: the person presses Confirm, nothing is sent again by itself.
      fixture.componentRef.setInput('busy', true);
      fixture.detectChanges();
      fixture.componentRef.setInput('busy', false);
      fixture.componentRef.setInput('error', 'SYNTHETIC refusal');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(sent).toHaveLength(1);
      expect([...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].map((b) => b.textContent!.trim())).toContain(
        'Confirm and continue',
      );
    });

    it('waits for the person when relief was given before, a list can’t be read, or something about the family is unsettled', async () => {
      const given = { state: 'given', text: 'SYNTHETIC pack', here: false, operation: null, received: true, counts: true } as const;
      expect((await auto({ sys: given })).sent).toEqual([]);
      TestBed.resetTestingModule();
      expect((await auto({ sys: { state: 'unknown' } })).sent).toEqual([]);
      TestBed.resetTestingModule();
      expect((await auto({ sources: [{ ...source(), status: 'unavailable' }] })).sent).toEqual([]);
      TestBed.resetTestingModule();
      const unsettled = (c: CoverageContextR3) =>
        (c.gaps = [
          { id: id(40), code: 'SYNTHETIC_IDENTITY', resolution: 'correct_identity' } as unknown as CoverageContextR3['gaps'][number],
        ]);
      expect((await auto({ change: unsettled })).sent).toEqual([]);
    });
  });

  it('names the lists table and its purpose, with status words that say who checks each list', async () => {
    const { el, text } = await setup({ state: 'unknown' }, [source(), { ...source(), source_id: id(31), status: 'available' }]);
    expect(el.querySelector('details.checked summary')?.textContent).toBe('Lists we checked');
    expect(text()).toContain('Other lists that may show relief this family already got.');
    const pills = [...el.querySelectorAll('.rows tbody .pill')].map((p) => [p.textContent, p.className]);
    expect(pills).toEqual([
      ['Paper list: check it by hand', 'pill tone-gold'],
      ['Read by the system', 'pill tone-green'],
    ]);
    expect(text()).not.toContain('Ready: read by the system');
  });

  it('shows relief from another operation, as step 2 does, and the top answer names it too', async () => {
    const sys = systemRelief(operation({ last: { ...pack(), operation_label: 'Typhoon Ada Relief' } }));
    expect(sys).toMatchObject({ state: 'given', here: false, operation: 'Typhoon Ada Relief' });
    const { el, text, page } = await setup(sys);
    const line = 'Given through this system: 1 pack from SYNTHETIC program, 7 days ago (15 Dec 2026), in Typhoon Ada Relief.';
    expect(el.querySelector('.entry.system')?.textContent).toBe(line + 'Step 4 counts this against their allowance.');
    expect(text()).not.toContain('No relief found');
    expect(page.answer().title).toBe('No relief yet in this operation');
    expect(page.answer().sub).toContain(line + ' Step 4 counts this against their allowance.');
    // What is saved stays as it was: nothing in this operation's lists, so "No relief yet".
    expect(page.result()).toBe('confirmed_no_records');
  });

  it('End-to-end run (22 Dec 2026): under a once-per-operation allowance, another operation’s pack does not count', async () => {
    const last = { ...pack(), operation_label: 'Typhoon Ada Relief' };
    const once = systemRelief(operation({ last, allowance: 'once_per_operation' }));
    expect(once).toMatchObject({ state: 'given', here: false, counts: false });
    const { el, page } = await setup(once);
    const line = 'Given through this system: 1 pack from SYNTHETIC program, 7 days ago (15 Dec 2026), in Typhoon Ada Relief.';
    const note = 'It was in another operation, so it does not count against this operation’s allowance.';
    expect(el.querySelector('.entry.system')?.textContent).toBe(line + note);
    expect(page.answer().sub).toContain(line + ' ' + note);
    expect(el.textContent).not.toContain('Step 4 counts this');
    // Every 7 days counts a pack from any operation; a pack in this operation always counts.
    expect(systemRelief(operation({ last, allowance: 'rolling_days' }))).toMatchObject({ counts: true });
    expect(systemRelief(operation({ here: pack({ cycle_id: id(6) }), last, allowance: 'once_per_operation' }))).toMatchObject({
      here: true,
      counts: true,
    });
  });

  it('shows relief in this operation, approved and not collected yet', async () => {
    const sys = systemRelief(
      operation({
        here: pack({ cycle_id: id(6), date: '2026-12-20', stage: 'approved' }),
        last: { ...pack(), operation_label: 'Older relief' },
      }),
    );
    expect(sys).toMatchObject({ state: 'given', here: true });
    const { el } = await setup(sys);
    expect(el.querySelector('.entry.system p')?.textContent).toBe(
      'Approved through this system: 1 pack from SYNTHETIC program, 2 days ago (20 Dec 2026), in SYNTHETIC cycle (this operation), not collected yet.',
    );
  });

  it('says none was found anywhere only when this system has none too', async () => {
    expect(systemRelief(operation({ last: null }))).toEqual({ state: 'none' });
    const none = await setup({ state: 'none' });
    expect(none.el.querySelector('.entry.system')).toBeNull();
    expect(none.text()).toContain('No relief found for this family, in this system or in these lists.');
    TestBed.resetTestingModule();
    // No program saved yet, or a server that sends no packs: nothing extra, and only the lists are spoken for.
    expect(systemRelief(operation({ mapped: false, last: { ...pack(), operation_label: 'X' } }))).toEqual({ state: 'unknown' });
    expect(systemRelief(operation({}))).toEqual({ state: 'unknown' });
    const unknown = await setup({ state: 'unknown' });
    expect(unknown.text()).toContain('No relief found for this family in these lists.');
    expect(unknown.text()).not.toContain('in this system');
  });
});
