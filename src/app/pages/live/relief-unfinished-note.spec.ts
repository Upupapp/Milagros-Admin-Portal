import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CurrentRound } from '../../core/relief-current-round';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import type { ProgramRuleSummary } from '../../core/relief-program-summary';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import type { UnfinishedAllowance } from '../../core/relief-unfinished';
import { until } from '../../../testing/until';
import { ReliefUnfinished, unfinishedRows } from './relief-unfinished-note';

const left = (over: Partial<UnfinishedAllowance> = {}): UnfinishedAllowance => ({
  cycleId: 'round-2',
  cycleLabel: 'El Niño drought relief, January round',
  fromId: 'round-1',
  fromLabel: 'El Niño drought relief, first round',
  fromOpen: true,
  savedAt: '2026-12-24T16:33:05Z',
  move: true,
  publishable: true,
  ...over,
});
const program = (key: string, unfinished: UnfinishedAllowance | null): ProgramRuleSummary => ({
  key,
  label: key === 'food' ? 'Food / Relief Assistance' : 'Hygiene kits',
  state: 'published',
  summary: '',
  cycleId: 'round-1',
  unfinished,
});

async function setup(list: ProgramRuleSummary[], operation = '') {
  const summaries = signal(list);
  const current = { summaries, rows: signal([]), complete: signal(true), load: vi.fn(async () => summaries.set([])) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal({ id: 'staff-person' }) } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: CurrentRound, useValue: current },
      { provide: ReliefOperationsApi, useValue: {} },
    ],
  });
  const fixture = TestBed.createComponent(ReliefUnfinished);
  fixture.componentRef.setInput('operation', operation);
  const el = fixture.nativeElement as HTMLElement;
  const render = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  render();
  return { fixture, el, render, current };
}

describe('a program left half moved, said with Finish the move (matrix S S7.11, 25 Dec 2026)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('lists only the programs moving out of or into an operation when one is named', () => {
    const list = [program('food', left()), program('hygiene', left({ fromId: 'round-9', cycleId: 'round-8' })), program('x', null)];
    expect(unfinishedRows(list).map((p) => p.key)).toEqual(['food', 'hygiene']);
    expect(unfinishedRows(list, 'round-2').map((p) => p.key)).toEqual(['food']);
    expect(unfinishedRows(list, 'round-1').map((p) => p.key)).toEqual(['food']);
  });

  it('says where requests go now, and when the operation it leaves is closed that none takes them', async () => {
    const open = await setup([program('food', left())]);
    expect(open.render()).toContain('so new requests still go into El Niño drought relief, first round.');
    TestBed.resetTestingModule();
    const closed = await setup([program('food', left({ fromOpen: false }))]);
    expect(closed.render()).toContain('and El Niño drought relief, first round is closed, so no operation takes requests for it.');
  });

  it('offers Finish the move only when it can be published as saved; the allowance page is always one click away', async () => {
    const x = await setup([program('food', left({ publishable: false })), program('hygiene', left({ move: false }))]);
    const text = x.render();
    expect([...x.el.querySelectorAll('button')].some((b) => b.textContent!.includes('Finish the move'))).toBe(false);
    expect(text).toContain('A change to what families get from Hygiene kits isn’t published.');
    expect([...x.el.querySelectorAll('a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['Check and publish', '/sakuna/relief-and-logistics/program-rules/food'],
      ['Check and publish', '/sakuna/relief-and-logistics/program-rules/hygiene'],
    ]);
  });

  it('Finish the move publishes it, says where requests go now, and reads the programs again', async () => {
    const x = await setup([program('food', left())]);
    const init = vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.context.set({ head: { version: 38, draft: { version: 12, preview: { material_hash: 'c'.repeat(64), issues: [] } } } } as never);
    });
    const publish = vi.spyOn(ReliefRuleModel.prototype, 'publish').mockResolvedValue(true);
    const finished = vi.fn();
    x.fixture.componentInstance.finished.subscribe(finished);
    [...x.el.querySelectorAll('button')].find((b) => b.textContent!.includes('Finish the move'))!.click();
    await until(
      () => x.render().includes('Food / Relief Assistance moved.'),
      () => x.render(),
    );
    expect(init).toHaveBeenCalledWith('staff-person', 'food');
    expect(publish).toHaveBeenCalledWith(38, 12, 'c'.repeat(64));
    expect(x.render()).toContain('New requests go into El Niño drought relief, January round from now on.');
    expect(x.current.load).toHaveBeenCalledWith(true, true);
    expect(finished).toHaveBeenCalledWith('food');
  });

  it('on a server that moves in one step, Finish the move asks it to move the program, and publishes nothing else', async () => {
    const x = await setup([program('food', left())]);
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.context.set({
        head: { version: 38, draft: { version: 12, preview: { material_hash: 'c'.repeat(64), issues: [] } } },
        draft_pending: { draft_version: 12, saved_at: '2026-12-24T16:33:05Z', cycle_id: 'round-2', moves_operation: true },
      } as never);
    });
    vi.spyOn(ReliefRuleModel.prototype, 'canMoveInOneStep').mockReturnValue(true);
    const move = vi.spyOn(ReliefRuleModel.prototype, 'move').mockResolvedValue(true);
    const publish = vi.spyOn(ReliefRuleModel.prototype, 'publish').mockResolvedValue(true);
    [...x.el.querySelectorAll('button')].find((b) => b.textContent!.includes('Finish the move'))!.click();
    await until(
      () => x.render().includes('Food / Relief Assistance moved.'),
      () => x.render(),
    );
    expect(move).toHaveBeenCalledWith('round-2');
    expect(publish).not.toHaveBeenCalled();
  });

  it('says why when it can’t be published, and reads nothing again', async () => {
    const x = await setup([program('food', left())]);
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.context.set({ head: { version: 38, draft: { version: 12, preview: { material_hash: null, issues: [] } } } } as never);
    });
    [...x.el.querySelectorAll('button')].find((b) => b.textContent!.includes('Finish the move'))!.click();
    await until(
      () => x.render().includes('parts to finish'),
      () => x.render(),
    );
    expect(x.current.load).not.toHaveBeenCalled();
  });
});
