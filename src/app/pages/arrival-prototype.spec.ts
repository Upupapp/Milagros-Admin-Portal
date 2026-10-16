import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { ArrivalPrototype } from './arrival-prototype';
import { environment } from '../../environments/environment';
describe('arrival prototype presentation/private recovery', () => {
  it('cannot create local execution model or read recovery storage in API mode', () => {
    const descriptor = Object.getOwnPropertyDescriptor(environment, 'apiBaseUrl')!;
    Object.defineProperty(environment, 'apiBaseUrl', { value: '/api/v1', configurable: true });
    try {
      TestBed.configureTestingModule({
        imports: [ArrivalPrototype],
        providers: [
          provideRouter([]),
          {
            provide: ActivatedRoute,
            useValue: { paramMap: of(convertToParamMap({ view: 'arrival' })) },
          },
        ],
      });
      const read = vi.spyOn(Storage.prototype, 'getItem');
      const f = TestBed.createComponent(ArrivalPrototype);
      f.detectChanges();
      expect(f.componentInstance.model).toBeNull();
      expect(read).not.toHaveBeenCalled();
      expect(f.nativeElement.textContent).toContain('Local prototype unavailable in API mode');
    } finally {
      Object.defineProperty(environment, 'apiBaseUrl', descriptor);
    }
  });
  beforeEach(() => {
    for (const k of Object.keys(sessionStorage))
      if (k.startsWith('milagros-s06a.')) sessionStorage.removeItem(k);
    TestBed.configureTestingModule({
      imports: [ArrivalPrototype],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ view: 'arrival' })) },
        },
      ],
    });
  });
  afterEach(() => vi.restoreAllMocks());
  function create() {
    const f = TestBed.createComponent(ArrivalPrototype);
    f.detectChanges();
    return f;
  }
  it('renders both accessible surfaces and mandatory realmovement boundary before private read', () => {
    const f = create();
    expect(f.nativeElement.textContent).toContain(
      'Synthetic execution prototype — no real evacuation movement',
    );
    expect(f.nativeElement.querySelectorAll('nav a')).toHaveLength(2);
    expect(f.componentInstance.model!.current()).toBeNull();
  });
  it('models arrival locally without any fetch/backend invocation', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const f = create(),
      m = f.componentInstance.model!;
    m.read();
    m.select(m.server.members[0].id, true);
    m.setRoom(m.server.rooms[0].id);
    await m.saveDraft();
    m.manualSource = 'synthetic';
    m.observed = true;
    await m.confirm();
    await m.arrive();
    f.detectChanges();
    expect(m.current()?.present_persons).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(f.nativeElement.textContent).toContain('1 present people / 1 distinct present families');
  });
  it('private denial clears forms/receipt and manual evidence cannot remain in DOM', async () => {
    const f = create(),
      m = f.componentInstance.model!;
    m.read();
    m.select(m.server.members[0].id, true);
    m.setRoom(m.server.rooms[0].id);
    await m.saveDraft();
    m.manualSource = 'PRIVATE_CANARY_MANUAL';
    f.detectChanges();
    m.context('limited');
    f.detectChanges();
    expect(m.current()).toBeNull();
    expect(m.original()).toBeNull();
    expect(m.manualSource).toBe('');
    expect(f.nativeElement.textContent).not.toContain(m.server.members[0].id);
    expect(f.nativeElement.querySelector('textarea')).toBeNull();
  });
  it('pending unknown always has visible accessible outcome entry even in A01', async () => {
    const f = create(),
      m = f.componentInstance.model!;
    m.read();
    m.select(m.server.members[0].id, true);
    m.setRoom(m.server.rooms[0].id);
    m.transport = 'drop_before_forward';
    await m.saveDraft();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Original operation remains pending');
    expect(f.nativeElement.textContent).toContain('Open accessible outcome and recovery panel');
    expect(f.nativeElement.textContent).toContain('draft_create');
  });
  it('new component after fullreload-simulation restoresonlyminimalref, never a newfixture receipt', async () => {
    const f = create(),
      m = f.componentInstance.model!;
    m.read();
    m.select(m.server.members[0].id, true);
    m.setRoom(m.server.rooms[0].id);
    m.transport = 'lose_after_commit';
    await m.saveDraft();
    const ref = m.pending();
    f.destroy();
    const reloaded = create(),
      next = reloaded.componentInstance.model!;
    expect(next.pending()).toEqual(ref);
    next.recover();
    reloaded.detectChanges();
    expect(next.original()).toBeNull();
    expect(next.pending()).toEqual(ref);
    expect(next.canAct()).toBe(false);
    expect(reloaded.nativeElement.textContent).toContain('VOLATILE_FIXTURE_RESET');
  });
});
