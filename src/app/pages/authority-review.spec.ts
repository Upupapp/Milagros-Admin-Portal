import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { AuthorityReviewPage } from './authority-review';
import { AuthorityReviewExercise } from '../core/authority-review-exercise';
describe('synthetic authority review screens and private recovery', () => {
  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [AuthorityReviewPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ view: 'overview' })) },
        },
      ],
    });
  });
  afterEach(() => vi.restoreAllMocks());
  async function create() {
    const f = TestBed.createComponent(AuthorityReviewPage);
    f.detectChanges();
    await f.whenStable();
    return f;
  }
  it('renders seven explicitly synthetic views with no operational authority', async () => {
    const f = await create();
    expect(f.nativeElement.querySelectorAll('nav a')).toHaveLength(7);
    expect(f.nativeElement.textContent).toContain(
      'Sample administrative review. It gives no real authority.',
    );
    expect(f.componentInstance.projection()?.operational_authority).toBe('unavailable');
    expect(f.componentInstance.canSubmit()).toBe(false);
  });
  it('lost fixture response retains only minimal identifiers and same-UUID recovery makes no new command', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.loseNext = true;
    await c.perform('create');
    expect(c.pending()).not.toBeNull();
    expect(c.projection()).toBeNull();
    const raw = sessionStorage.getItem(c.key)!;
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
      'case_id',
      'centre_id',
      'kind',
      'policy_id',
      'uuid',
    ]);
    expect(raw).not.toContain('source');
    const spy = vi.spyOn(c.engine, 'create');
    c.recover();
    expect(c.pending()).toBeNull();
    expect(c.current()?.state).toBe('draft');
    expect(c.receipt()?.kind).toBe('create');
    expect(spy).not.toHaveBeenCalled();
  });
  it('reset fake backend after full reload cannot manufacture a receipt or unlock replacement', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.loseNext = true;
    await c.perform('create');
    const ref = c.pending()!;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AuthorityReviewPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ view: 'history' })) },
        },
      ],
    });
    const g = await create(),
      next = g.componentInstance;
    expect(next.pending()?.uuid).toBe(ref.uuid);
    next.recover();
    expect(next.pending()?.uuid).toBe(ref.uuid);
    expect(next.projection()).toBeNull();
    expect(next.base()).toBe(false);
    expect(next.notice()).toContain('does not mean it failed');
  });
  for (const raw of ['{broken', 'null', '{"uuid":"bad"}'])
    it('preserves corrupt raw and blocks create/submit: ' + raw, async () => {
      const f = await create(),
        c = f.componentInstance;
      sessionStorage.setItem(c.key, raw);
      c.changeActor();
      await c.perform('create');
      expect(c.corrupt()).toBe(true);
      expect(c.canPrepare()).toBe(false);
      expect(sessionStorage.getItem(c.key)).toBe(raw);
      f.detectChanges();
      expect(f.nativeElement.textContent).toContain('Recovery reference unavailable or corrupt');
    });
  it('unreadable reference storage never deletes raw', async () => {
    const f = await create(),
      c = f.componentInstance;
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw Error('Unavailable');
    });
    c.changeActor();
    expect(c.corrupt()).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    get.mockRestore();
  });
  it('storage write failure blocks a fixture command and retains same in-memory reference', async () => {
    const f = await create(),
      c = f.componentInstance;
    const command = vi.spyOn(c.engine, 'create'),
      store = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw Error('Full');
      });
    await c.perform('create');
    const p = c.pending();
    expect(c.corrupt()).toBe(true);
    expect(command).not.toHaveBeenCalled();
    await c.perform('create');
    expect(c.pending()).toEqual(p);
    store.mockRestore();
    c.retryReference();
    expect(c.corrupt()).toBe(false);
    expect(c.pending()).toEqual(p);
    c.recover();
    expect(c.pending()).toEqual(p);
    expect(c.notice()).toContain('does not mean it failed');
  });
  it('authority loss clears policy/designation/case/comparison/receipt and every private form', async () => {
    const f = await create(),
      c = f.componentInstance;
    await c.perform('create');
    c.decisionReason = 'SYNTHETIC private reason';
    c.lifecycleReason = 'SYNTHETIC lifecycle private';
    c.draftSource = 'SYNTHETIC private source';
    expect(c.receipt()).not.toBeNull();
    c.role = 'limited';
    c.changeActor();
    f.detectChanges();
    expect(c.projection()?.cases).toBeNull();
    expect(c.projection()?.policy).toBeNull();
    expect(c.projection()?.events).toBeNull();
    expect(c.projection()?.manifest).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(c.selectedCase()).toBe('');
    expect(
      c.decisionReason + c.lifecycleReason + c.draftSource + c.draftRevision + c.draftNotes,
    ).toBe('');
    expect(f.nativeElement.textContent).not.toContain('SYNTHETIC private reason');
    expect(f.nativeElement.textContent).toContain('Private review details withheld');
  });
  it('view-as/SA/alternate-person flags do not unlock administrative decisions', async () => {
    const f = await create(),
      c = f.componentInstance;
    for (const flag of ['viewAs', 'superAdmin', 'alias'] as const) {
      c[flag] = true;
      c.changeActor();
      expect(c.privateRead()).toBe(false);
      expect(c.canDecide()).toBe(false);
      expect(c.canPrepare()).toBe(false);
      c[flag] = false;
      c.changeActor();
    }
  });
  it('offline cleanup preserves only unresolved actor-owned reference and no private data', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.loseNext = true;
    await c.perform('create');
    const p = c.pending();
    c.read();
    c.draftSource = 'Private canary';
    c.offline();
    expect(c.projection()).toBeNull();
    expect(c.receipt()).toBeNull();
    expect(c.draftSource).toBe('');
    expect(c.pending()).toEqual(p);
    c.connected();
    expect(c.pending()).toEqual(p);
    expect(c.canPrepare()).toBe(false);
  });
  it('switching actors does not expose another actor pending UUID', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.loseNext = true;
    await c.perform('create');
    const p = c.pending();
    c.role = 'reviewer';
    c.changeActor();
    expect(c.pending()).toBeNull();
    expect(c.receipt()).toBeNull();
    c.role = 'author';
    c.changeActor();
    expect(c.pending()).toEqual(p);
  });
  it('mismatched recovery kind stays unresolved without clearing the original reference', async () => {
    const f = await create(),
      c = f.componentInstance;
    c.loseNext = true;
    await c.perform('create');
    const ref = { ...c.pending()!, kind: 'submit' as const };
    sessionStorage.setItem(c.key, JSON.stringify(ref));
    c.changeActor();
    c.recover();
    expect(c.pending()?.uuid).toBe(ref.uuid);
    expect(c.receipt()).toBeNull();
    expect(c.notice()).toContain('does not mean it failed');
  });
  it('current model remains an in-memory fixture service only', () => {
    const engine = TestBed.inject(AuthorityReviewExercise);
    expect(Object.keys(engine).some((k) => /api|http|authorityAdapter/i.test(k))).toBe(false);
  });
});
