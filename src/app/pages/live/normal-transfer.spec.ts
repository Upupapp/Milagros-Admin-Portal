import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NormalTransferPage } from './normal-transfer';
import type { Context } from '../../core/normal-transfer-types';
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
  it('does not dispatch save through a page method without actual action permission', async () => {
    const { page } = await setup(['View']);
    vi.spyOn(page.model, 'canSave').mockReturnValue(true);
    const save = vi.spyOn(page.model, 'save');
    page.save();
    expect(save).not.toHaveBeenCalled();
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
