import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { EvacuationPlanningPage } from './evacuation-planning';
describe('synthetic planning rendering privacy and volatile state', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      imports: [EvacuationPlanningPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ view: 'eligibility' })) },
        },
      ],
    }),
  );
  afterEach(() => vi.restoreAllMocks());
  async function create() {
    const f = TestBed.createComponent(EvacuationPlanningPage);
    f.detectChanges();
    await vi.waitFor(() => expect(f.componentInstance.busy()).toBe(false));
    return f;
  }
  it('renders3views with mandatory unavailable boundary and unknown baseline', async () => {
    const f = await create();
    expect(f.nativeElement.querySelectorAll('nav a')).toHaveLength(3);
    expect(f.nativeElement.textContent).toContain(
      'Synthetic planning only — physical operations unavailable',
    );
    expect(f.componentInstance.projection()?.manifest?.baseline.source_present).toBeNull();
  });
  it('stores no needs/draft/body/history in browser storage', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const f = await create(),
      c = f.componentInstance;
    c.scenario = 'configured';
    c.configure();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    c.model.select(c.model.members[0].id, true);
    c.model.map(c.model.members[0].id, 'fixture-room-B1');
    await c.read();
    c.compare();
    expect(c.original()?.result.pass).toBe(true);
    expect(set).not.toHaveBeenCalled();
  });
  it('actor privacy loss clears selected members mapping original comparison and all history', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.model.configure('configured');
    c.model.select(c.model.members[0].id, true);
    c.model.map(c.model.members[0].id, 'fixture-room-B1');
    await c.read();
    c.compare();
    c.role = 'limited';
    c.actorChange();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    f.detectChanges();
    expect(c.original()).toBeNull();
    expect(c.model.selected).toEqual([]);
    expect(c.model.mappings).toEqual({});
    expect(c.projection()?.history).toBeNull();
    expect(f.nativeElement.textContent).toContain('Private planning details withheld');
    expect(f.nativeElement.textContent).not.toContain('SYNTHETIC member 1');
  });
  it('late private fixture read cannot repopulate after offline/context loss', async () => {
    const f = await create(),
      c = f.componentInstance;
    let resolve!: (v: any) => void;
    const snapshot = c.model.project();
    vi.spyOn(c, 'readFixture').mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const read = c.read();
    c.offline();
    resolve(snapshot);
    await read;
    expect(c.projection()).toBeNull();
    expect(c.original()).toBeNull();
    expect(c.model.selected).toEqual([]);
  });
  it('value-revert leaves original comparison immutable and stale until explicit new compare', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.model.configure('configured');
    c.model.select(c.model.members[0].id, true);
    c.model.map(c.model.members[0].id, 'fixture-room-B1');
    await c.read();
    c.compare();
    const id = c.original()!.local_id;
    c.toggleRoom();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    c.toggleRoom();
    await vi.waitFor(() => expect(c.busy()).toBe(false));
    expect(c.original()!.local_id).toBe(id);
    expect(c.original()!.result.pass).toBe(true);
    expect(c.model.applicable(c.original()!)).toBe(false);
    c.compare();
    expect(c.original()!.local_id).not.toBe(id);
  });
  it('full component destruction clears volatile history and does not fabricate server receipt', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.compare();
    f.destroy();
    expect(c.original()).toBeNull();
    expect(c.model.project().history).toEqual([]);
    expect(Object.keys(c).some((k) => /api|receipt|fence|confirmation/i.test(k))).toBe(false);
  });
});
