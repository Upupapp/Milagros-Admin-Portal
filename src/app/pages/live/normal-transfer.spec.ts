import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { recentAdmissions } from '../../core/command-admission-api';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NormalTransferPage } from './normal-transfer';
import type { Context } from '../../core/normal-transfer-types';
import { arrivalByOthersText, transferReasonText, transferStateText } from '../../core/normal-transfer-presentation';
import { Toasts } from '../../core/toast';
const actor = { user_id: '00000000-0000-4000-8000-000000000080', person_id: 'generated-staff' };
const person = (actions: string[]): Person => ({
  id: actor.person_id,
  name: 'Generated staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': actions } } },
});
describe('normal transfer actual staff and attestation controls', () => {
  async function setup(actions = ['View', 'Manage evacuation', 'Receive evacuation']) {
    const p = person(actions),
      viewingAs = signal<string | null>(null),
      api = { context: vi.fn().mockRejectedValue(Error('Unavailable')) };
    TestBed.configureTestingModule({
      imports: [NormalTransferPage],
      providers: [
        {
          provide: AccessService,
          useValue: { current: signal(p), signedIn: signal<Person | null>(p), scopeFilter: signal('ALL'), viewingAs },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(convertToParamMap({ id: '00000000-0000-4000-8000-000000000090' })),
            queryParamMap: new BehaviorSubject(convertToParamMap({})),
          },
        },
      ],
    }).overrideComponent(NormalTransferPage, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(NormalTransferPage);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance, viewingAs, api };
  }
  afterEach(() => sessionStorage.clear());
  it('requires actual manage for departure and actual receive for destination receipt', async () => {
    const { page } = await setup(['View', 'Manage evacuation']);
    expect(page.localAction()).toBe(true);
    page.model.phase.set('receive');
    expect(page.localAction()).toBe(false);
  });
  it('29 Dec 2026: each recorded step says so in the corner, with the next step and who does it', async () => {
    const { page, fixture } = await setup(['View', 'Manage evacuation']);
    const say = (kind: string, phase = 'depart') => {
      page.model.outcomes.set([
        {
          original: {
            kind,
            selection: { phase, source: { centre_label: 'Hall A' }, destination: { centre_label: 'Hall B' }, member_ids: [] },
          },
        },
      ] as never);
      fixture.detectChanges();
      return TestBed.inject(Toasts).list().at(-1)?.text;
    };
    expect(say('reserve')).toBe('Place reserved at Hall B. Next: record their departure when they leave.');
    page.model.confirmation.set({} as never);
    expect(say('confirm')).toBe('In-person check recorded. Next: record their departure.');
    expect(say('depart')).toBe('Departure recorded. Next: Hall B records their arrival.');
    // By the record, not by the page: after a reload the page itself starts at "Reserve" again.
    expect(say('confirm', 'receive')).toBe('In-person check recorded. Next: record their arrival.');
    // Found again after a lost answer: such a check can't be used any more.
    page.model.confirmation.set(null);
    expect(say('confirm', 'receive')).toBe('The in-person check was saved, but do it once more before you record their arrival.');
    expect(say('receive')).toBe('Arrival recorded at Hall B.');
    expect(say('cancel')).toBe('Reservation cancelled. The family stays at Hall A.');
  });
  it('does not dispatch save through a page method without actual action permission', async () => {
    const { page } = await setup(['View']);
    vi.spyOn(page.model, 'canSave').mockReturnValue(true);
    const save = vi.spyOn(page.model, 'save');
    page.save();
    expect(save).not.toHaveBeenCalled();
  });
  it('how the family was checked, typed and not recorded, asks before the page is left (25 Dec 2026)', async () => {
    const { page, fixture } = await setup(),
      el = fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    asTyped(el, () => page.source('Seen at the gate'));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you typed about this transfer isn’t recorded. Leave this page and discard it?');
    page.clearPhysical();
    expect(page.typed.leave()).toBe(true);
    ask.mockRestore();
  });
  it('people and a destination chosen and not reserved ask before the page is left; a sent or a later step does not (25 Dec 2026)', async () => {
    const { page, fixture } = await setup(),
      el = fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      choose = (change: () => void) => asTyped(el, change);
    choose(() => page.model.selected.set(['member-1']));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This transfer isn’t reserved yet. Leave this page and discard what you chose?');
    choose(() => page.model.selected.set([]));
    expect(page.typed.leave()).toBe(true);
    choose(() => page.model.selection.set({ destination: { centre_id: 'c', room_id: 'r' } } as never));
    expect(page.typed.leave()).toBe(false);
    // Sent, and the answer not here yet: it is kept, and checked when the family opens again.
    page.model.pending.set({} as never);
    expect(page.typed.leave()).toBe(true);
    page.model.pending.set(null);
    // A recorded transfer's own people and destination are not a choice made here.
    page.model.phase.set('depart');
    expect(page.typed.leave()).toBe(true);
    ask.mockRestore();
  });
  it('clears confirmation and final review when the observation changes', async () => {
    const { page } = await setup();
    page.model.confirmation.set({ token_id: actor.user_id, expires_at: new Date(Date.now() + 10000).toISOString() });
    page.finalReviewed.set(true);
    page.source('Changed physical observation');
    expect(page.model.confirmation()).toBeNull();
    expect(page.finalReviewed()).toBe(false);
  });
  it('requires deliberate physical checkbox and nonblank manual source', async () => {
    const { page } = await setup();
    vi.spyOn(page.model, 'canAttest').mockReturnValue(true);
    page.physical.set(true);
    page.manualSource.set('   ');
    expect(page.canAttest()).toBe(false);
    page.manualSource.set('Generated physical observation');
    expect(page.canAttest()).toBe(true);
    page.physicalChanged(false);
    expect(page.canAttest()).toBe(false);
  });
  it('expires execution even when a cached model capability remains enabled', async () => {
    const { page } = await setup();
    vi.spyOn(page.model, 'canExecute').mockReturnValue(true);
    page.model.confirmation.set({ token_id: actor.user_id, expires_at: '2000-01-01T00:00:00Z' });
    page.finalReviewed.set(true);
    const execute = vi.spyOn(page.model, 'execute');
    page.execute();
    expect(execute).not.toHaveBeenCalled();
  });
  it('clears local attestation when the signed-in account is viewed as another person', async () => {
    const { page, fixture, viewingAs } = await setup();
    page.manualSource.set('Previous observation');
    page.physical.set(true);
    page.finalReviewed.set(true);
    viewingAs.set('other-person');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.actual()).toBe(false);
    expect(page.manualSource()).toBe('');
    expect(page.physical()).toBe(false);
    expect(page.finalReviewed()).toBe(false);
  });
  // Live test D5.11 (24 Dec 2026): the observation box, the tick and the button were greyed with no reason.
  it('says why the in-person check is greyed, step by step', async () => {
    const { page } = await setup(['View', 'Receive evacuation']);
    page.model.phase.set('receive');
    vi.spyOn(page.model, 'locked').mockReturnValue(false);
    vi.spyOn(page.model, 'allowed').mockReturnValue(true);
    vi.spyOn(page.model, 'canSave').mockReturnValue(true);
    expect(page.attestWhy()).toBe('Press Save this draft first. The in-person check opens once the draft is saved.');
    page.model.draft.set({} as never);
    vi.spyOn(page.model, 'canAttest').mockReturnValue(true);
    expect(page.attestWhy()).toBe('Write how you checked in Manual observation source and tick the in-person check, then record it.');
    page.manualSource.set('Seen at the gate');
    expect(page.attestWhy()).toBe('Tick the in-person check, then record it.');
    page.physical.set(true);
    expect(page.attestWhy()).toBe('');
  });
  it('says when the person’s access is what greys the in-person check', async () => {
    const { page } = await setup(['View', 'Manage evacuation']);
    page.model.phase.set('receive');
    expect(page.attestWhy()).toBe('Your access doesn’t include “Receive evacuation”, so you can’t record this check.');
  });
  it('binds the model to the server actual user rather than treating the person ID as a user ID', async () => {
    const { page, fixture, api } = await setup();
    const context = { actor } as Context;
    api.context.mockResolvedValue(context as never);
    const initialize = vi.spyOn(page.model, 'initialize').mockResolvedValue();
    page.refresh();
    await fixture.whenStable();
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledWith(actor, page.aggregateId(), context));
  });
});
describe('Final-QA L-7: transfer page landmarks and destination names', () => {
  it('adds no second main landmark and names each destination room with its center', async () => {
    const p = person(['View', 'Manage evacuation']);
    const api = { context: vi.fn().mockRejectedValue(Error('Unavailable')) };
    TestBed.configureTestingModule({
      imports: [NormalTransferPage],
      providers: [
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(convertToParamMap({ id: '00000000-0000-4000-8000-000000000090' })),
            queryParamMap: new BehaviorSubject(convertToParamMap({})),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferPage);
    fixture.detectChanges();
    await fixture.whenStable();
    const page = fixture.componentInstance;
    const cap = { allowed: true, reasons: [] },
      room = (n: number) => ({
        room_id: 'room-' + n,
        label: 'Sample room 1',
        available: true,
        selection: {},
        person_limit: 10,
        present: 0,
        reserved: 0,
        ready: true,
        accessible: null,
        medical: null,
        assisted: null,
        reasons: [],
      });
    page.model.current.set({
      display: { family_name: 'Sample family', members: [] },
      aggregate: { version: 1, state: { stays: [], transfers: [] } },
      server_time: '2026-11-09T00:00:00Z',
      transfers: [],
      drafts: [],
      capabilities: { reserve: cap },
    } as never);
    page.model.phase.set('reserve');
    page.model.options.set({
      source: null,
      authority: { status: 'available', reasons: [] },
      items: ['A', 'B', 'C'].map((c, i) => ({
        centre_id: 'centre-' + c,
        label: 'Sample center ' + c + ' (test only)',
        available: true,
        reasons: [],
        rooms: [room(i)],
      })),
      next_cursor: null,
    } as never);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('main').length).toBe(0);
    const names = [...el.querySelectorAll<HTMLInputElement>('input[name=transfer-destination]')].map((r) =>
      r.closest('label')!.querySelector('strong')!.textContent!.trim(),
    );
    expect(names).toEqual([
      'Sample room 1, Sample center A (test only)',
      'Sample room 1, Sample center B (test only)',
      'Sample room 1, Sample center C (test only)',
    ]);
  });
});

// Live test D5.4 and D5.6 (24 Dec 2026): the compare card was always on the page, and a receipt hint read "Current
// explicit receiving-center assignment required".
describe('normal transfer conflict card and reasons', () => {
  async function render() {
    const p = person(['View', 'Manage evacuation', 'Receive evacuation']);
    TestBed.configureTestingModule({
      imports: [NormalTransferPage],
      providers: [
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: { context: vi.fn().mockRejectedValue(Error('Unavailable')) } },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(convertToParamMap({ id: '00000000-0000-4000-8000-000000000090' })),
            queryParamMap: new BehaviorSubject(convertToParamMap({})),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferPage);
    fixture.detectChanges();
    await fixture.whenStable();
    const page = fixture.componentInstance,
      cap = { allowed: true, reasons: [] };
    page.model.current.set({
      display: { family_name: 'Sample family', members: [] },
      aggregate: { version: 1, state: { stays: [], transfers: [] } },
      server_time: '2026-11-09T00:00:00Z',
      transfers: [
        {
          id: 'transfer-1',
          state: 'in_transit',
          member_ids: [],
          source: { centre_id: 'centre-A', room_id: 'room-A', centre_label: 'Sample center A (test only)', room_label: 'Room A' },
          destination: { centre_id: 'centre-B', room_id: 'room-B', centre_label: 'Sample center B (test only)', room_label: 'Room B' },
          capabilities: {
            depart: cap,
            cancel: cap,
            receive: {
              allowed: false,
              reasons: [
                { code: 'RECEIVING_ASSIGNMENT_REQUIRED', source: 'scope', detail: 'Current explicit receiving-center assignment required' },
              ],
            },
          },
        },
      ],
      drafts: [],
      counters: [],
      counter_reads: [],
      capabilities: { reserve: cap },
    } as never);
    await until(
      () => !page.starting(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page, el: fixture.nativeElement as HTMLElement };
  }
  it('shows the compare card only once a step was refused, and words the receiving hint plainly', async () => {
    const { fixture, page, el } = await render();
    expect(el.textContent).not.toContain('Compare current records');
    expect(el.textContent).not.toContain('Someone changed this family');
    const hint = el.querySelector('.transfer-record .hint')!.textContent!;
    expect(hint).toContain('Only staff who have this center among their receiving centers can record arrivals here.');
    // B17 (26 Dec 2026): the way there, as the portal's own pages and tabs are named today.
    expect(hint).toContain('Access control › Admin users › your name › Offices › Evacuees');
    expect(hint).not.toContain('explicit');
    page.model.conflict.set(true);
    fixture.detectChanges();
    expect(el.textContent).toContain('Compare with the latest records');
    expect(el.textContent).toContain('Compare current records');
  });
  it('says at the choice of a destination, before anything is reserved, that somebody else records the arrival there (26 Dec 2026)', async () => {
    const { fixture, page, el } = await render(),
      cap = { allowed: true, reasons: [] },
      choose = (centre: string) => {
        page.model.selection.set({
          source: { centre_id: 'centre-A', centre_label: 'Sample center A (test only)', room_label: 'Room A' },
          destination: { centre_id: 'centre-' + centre, centre_label: `Sample center ${centre} (test only)`, room_label: 'Room 1' },
          member_ids: [],
        } as never);
      },
      note = (phase: 'reserve' | 'depart' | 'receive') => {
        page.model.phase.set(phase);
        fixture.detectChanges();
        const all = Array.from(el.querySelectorAll('p.notice[role="status"]')).map((x) => x.textContent!);
        return all.filter((x) => x.includes('record their arrival')).join(' | ');
      };
    page.model.context.set({
      receiving_centre_ids: ['centre-C'],
      receiving_centres: [{ id: 'centre-C', label: 'Sample center C (test only)' }],
      capabilities: { view: cap, reserve: cap, depart: cap, receive: cap, cancel: cap },
    } as never);
    expect(note('reserve')).toBe('');
    choose('B');
    const says = note('reserve');
    expect(says).toContain('You can’t record their arrival at Sample center B (test only): it isn’t among your receiving centers.');
    expect(says).toContain('Before they leave, make sure someone who receives families there will record it.');
    expect(says).toContain('Access control › Admin users › your name › Offices › Evacuees');
    // Reserved earlier, or by a colleague: the same words before the departure. The arrival itself has the server's own reason.
    expect(note('depart')).toBe(says);
    expect(note('receive')).toBe('');
    // A center of their own: they record the arrival themselves, so nothing is said.
    choose('C');
    expect(note('reserve')).toBe('');
    // The center is not what is missing: their access is.
    expect(arrivalByOthersText('Sample center B', false)).toBe(
      'You can’t record their arrival at Sample center B: that needs “Receive evacuation” in your access. ' +
        'Before they leave, make sure someone who receives families there will record it. Nobody yet? Ask the Super Admin.',
    );
  });
  it('an in-person check that ran out is not called valid as well (25 Dec 2026)', async () => {
    const { fixture, page, el } = await render();
    expect(el.textContent).toContain('To change rooms in the same center, check the family out');
    page.model.phase.set('depart');
    page.model.selection.set({
      source: { centre_label: 'Sample center A (test only)', room_label: 'Room A' },
      destination: { centre_label: 'Sample center B (test only)', room_label: 'Room B' },
      member_ids: [],
    } as never);
    fixture.detectChanges();
    const says = (expires_at: string) => {
      page.model.confirmation.set({ token_id: actor.user_id, expires_at });
      fixture.detectChanges();
      return el.textContent!;
    };
    expect(says(new Date(Date.now() + 600_000).toISOString())).toContain('In-person check valid until');
    const late = says('2000-01-01T00:00:00Z');
    expect(late).toContain('The in-person check has expired.');
    expect(late).not.toContain('In-person check valid until');
  });
  it('CI-1 (25 Dec 2026): a step the server never got says so, until the person goes on', async () => {
    const { fixture, page, el } = await render();
    page.model.pending.set({ kind: 'reserve', aggregate_id: page.aggregateId() } as never);
    fixture.detectChanges();
    expect(el.textContent).toContain('The last step didn’t finish clearly');
    const recover = vi.spyOn(page.model, 'recover').mockResolvedValue();
    await page.recover();
    fixture.detectChanges();
    expect(el.textContent).not.toContain('It was not saved.');
    recover.mockImplementation(async () => page.model.pending.set(null));
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'Check what was saved')!.click();
    await until(
      () => el.textContent!.includes('It was not saved. You can do it again: choose the people or the transfer below.'),
      () => fixture.detectChanges(),
    );
    expect(el.textContent).not.toContain('didn’t finish clearly');
    // Newer records are read for the next step: the sentence goes.
    page.model.current.update((c) => ({ ...c! }));
    fixture.detectChanges();
    expect(el.textContent).not.toContain('It was not saved.');
  });
  it('FA-1 (25 Dec 2026): a past move of someone taken off the family since says so', async () => {
    const { fixture, page, el } = await render();
    page.model.current.update((c) => ({ ...c!, transfers: [{ ...c!.transfers[0], state: 'received', member_ids: ['gone'] }] }));
    fixture.detectChanges();
    expect(el.querySelector('.transfer-record li')!.textContent).toBe('Someone no longer in this family');
  });
  // Live test E2.26 (24 Dec 2026): the reference sat in a read-only box under "Original command result", at the page's foot.
  it('a destination receipt shows its admission reference with Copy, first on the page, and keeps it for the admission step', async () => {
    localStorage.clear();
    const { fixture, page, el } = await render();
    const uuid = '00000000-0000-4000-8000-0000000000aa',
      original = {
        kind: 'receive',
        transfer_state: 'received',
        client_uuid: uuid,
        acting_person_id: actor.person_id,
        recorded_at: '2026-12-24T02:00:00Z',
        selection: {
          member_ids: ['member-1', 'member-2'],
          source: { centre_id: 'centre-A', room_id: 'room-A', centre_label: 'Sample center A (test only)', room_label: 'Room A' },
          destination: { centre_id: 'centre-B', room_id: 'room-B', centre_label: 'Sample center B (test only)', room_label: 'Room B' },
        },
        counter_results: [],
      };
    page.model.outcomes.set([{ original, current: {} } as never]);
    await until(
      () => !!el.querySelector('app-admission-reference'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('app-admission-reference .value')!.textContent).toBe('TRANSFER:' + uuid);
    expect([...el.querySelectorAll('app-admission-reference button')].map((b) => b.textContent!.trim())).toEqual(['Copy']);
    const headings = [...el.querySelectorAll('h2')].map((h) => h.textContent!.trim());
    expect(headings.indexOf('Destination receipt recorded')).toBeGreaterThan(-1);
    expect(headings.indexOf('Destination receipt recorded')).toBeLessThan(headings.indexOf('Recorded transfers'));
    expect(el.textContent).not.toContain('Original command result');
    expect(recentAdmissions(actor.person_id)).toEqual([
      {
        reference: 'TRANSFER:' + uuid,
        kind: 'transfer',
        recorded_at: '2026-12-24T02:00:00Z',
        centre_label: 'Sample center B (test only)',
        room_label: 'Room B',
        people: 2,
      },
    ]);
    // A departure has no admission to link, so no reference.
    page.model.outcomes.set([{ original: { ...original, kind: 'depart', transfer_state: 'in_transit' }, current: {} } as never]);
    await until(
      () => el.textContent!.includes('Departure recorded'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('app-admission-reference')).toBeNull();
    localStorage.clear();
  });
  it('says who does what next from where the reader is: the inbox of the new center, or the page both centers read (29 Dec 2026)', () => {
    const both = { from: 'Sample Center A', to: 'Sample Center B' };
    expect(transferStateText('reserved', 'arriving')).toBe(
      'A place here is kept for them. They count at the other center until they leave it.',
    );
    expect(transferStateText('in_transit', 'arriving')).toBe('They are on their way here. Record their arrival when they come in.');
    expect(transferStateText('reserved', both)).toBe(
      'A place is kept for them at Sample Center B. They count at Sample Center A until they leave.',
    );
    expect(transferStateText('in_transit', both)).toContain('The staff at Sample Center B write down the arrival next');
    expect(transferStateText('received', both)).toBe('They arrived at Sample Center B.');
  });
  it('keeps plain server wording and replaces office wording', () => {
    expect(transferReasonText({ code: 'ONE_SOURCE_ROOM_REQUIRED', detail: 'Choose one recorded source room' })).toBe(
      'Choose one recorded source room',
    );
    expect(
      transferReasonText({ code: 'PERMISSION_REQUIRED', detail: 'Receive evacuation and an explicit receiving assignment required' }),
    ).toContain('“Receive evacuation”');
    expect(
      transferReasonText({ code: 'POPULATION_RECONCILIATION_REQUIRED', detail: 'Canonical placement index needs reconciliation' }),
    ).not.toMatch(/canonical|reconcil/i);
  });
});

// E2E 11 Dec 2026: the transfer page still read "1 families"; its counts follow core/overview.ts plural(), as departures and
// arrivals do.
describe('normal transfer counts', () => {
  it('says 1 person and 1 family, and Unknown when a count is withheld', () => {
    const counted = NormalTransferPage.prototype.counted;
    expect(counted(1, 'family', 'families')).toBe('1 family');
    expect(counted(1, 'person', 'people')).toBe('1 person');
    expect(counted(1, 'selected person', 'selected people')).toBe('1 selected person');
    expect(counted(3, 'family', 'families')).toBe('3 families');
    expect(counted(0, 'family', 'families')).toBe('0 families');
    expect(counted(null, 'family', 'families')).toBe('Unknown families');
  });
});

describe('Edge case N15 (25 Dec 2026): a transfer link that leads nowhere', () => {
  afterEach(() => sessionStorage.clear());
  async function open(id: string) {
    const p = person(['View', 'Manage evacuation']);
    const api = { context: vi.fn().mockResolvedValue({ actor }), current: vi.fn() };
    TestBed.configureTestingModule({
      imports: [NormalTransferPage],
      providers: [
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(convertToParamMap({ id })),
            queryParamMap: new BehaviorSubject(convertToParamMap({ transfer: 'gone', phase: 'receive' })),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferPage);
    return { fixture, page: fixture.componentInstance, api };
  }
  it('an id that can’t be a family shows the not-here panel, not "Refresh and review current records"', async () => {
    const { fixture, page, api } = await open('abc');
    await until(
      () => api.context.mock.calls.length > 0 && !page.starting(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.model.error()).toBe('');
    expect(api.current).not.toHaveBeenCalled();
    expect(el.querySelector('app-not-here')!.textContent).toContain('That family is not here');
    expect(el.querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring');
    expect(el.querySelector('a[href="/sakuna/evacuee-monitoring/family/abc"]')).toBeNull();
  });
  it('a transfer in the link that this family doesn’t have is said, not passed over', async () => {
    const { fixture, page } = await open('00000000-0000-4000-8000-000000000090');
    const review = vi.spyOn(page.model, 'reviewTransfer');
    vi.spyOn(page.model, 'initialize').mockImplementation(async () => {
      const cap = { allowed: false, reasons: [] };
      page.model.current.set({
        display: { family_name: 'Sample family', members: [] },
        aggregate: { version: 1, state: { stays: [], transfers: [] } },
        server_time: '2026-11-09T00:00:00Z',
        transfers: [],
        drafts: [],
        capabilities: { reserve: cap },
      } as never);
    });
    page.refresh();
    await until(() => page.linkNote() !== '');
    expect(page.linkNote()).toBe('The transfer in that link isn’t one of this family’s. Their recorded transfers are below.');
    expect(review).not.toHaveBeenCalled();
  });
});
