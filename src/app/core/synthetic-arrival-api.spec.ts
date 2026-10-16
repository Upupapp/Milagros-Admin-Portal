import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { ApiClient } from './api-client';
import { SyntheticArrivalApi } from './synthetic-arrival-api';
describe('frozen synthetic arrival transport', () => {
  it('initial API-layer gate blocks every command including fence before network forwarding', async () => {
    const post = vi.fn(),
      get = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: { post, get } }],
    });
    const api = TestBed.inject(SyntheticArrivalApi);
    await expect(
      api.command({
        cohort_id: 'cohort',
        client_uuid: 'uuid',
        aggregate_id: 'aggregate',
        kind: 'fence',
        target_uuid: 'target',
        target_kind: 'arrive',
      }),
    ).rejects.toMatchObject({ code: 'ARRIVAL_COMMANDS_PAUSED' });
    expect(post).not.toHaveBeenCalled();
  });
  it('uses only dedicated current/readback and own outcome endpoints with explicit cohort', async () => {
    const get = vi.fn().mockResolvedValue({}),
      post = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: { post, get } }],
    });
    const api = TestBed.inject(SyntheticArrivalApi);
    await api.family('aggregate', 'cohort');
    await api.outcome('uuid', 'cohort');
    expect(get.mock.calls.map((c) => c[0])).toEqual([
      '/staff/synthetic-arrivals/families/aggregate',
      '/staff/synthetic-arrivals/commands/uuid',
    ]);
    expect(get.mock.calls[0][1].query).toEqual({ cohort_id: 'cohort' });
    expect(post).not.toHaveBeenCalled();
  });
});
