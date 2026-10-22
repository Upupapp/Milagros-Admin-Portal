import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from './api-client';
import { SyntheticArrivalApi } from './synthetic-arrival-api';
import { ARRIVAL_TARGET } from './arrival-target';
describe('enabled synthetic transport without automatic replay', () => {
  it('forwards exactly the native command and signal with mutation retry suppressed', async () => {
    expect(ARRIVAL_TARGET.commandsReleased).toBe(true);
    const post = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { post } }] });
    const body = {
      cohort_id: 'cohort',
      client_uuid: 'own-fence',
      aggregate_id: 'aggregate',
      kind: 'fence' as const,
      target_uuid: 'root',
      target_kind: 'arrive' as const,
    };
    const signal = new AbortController().signal;
    await TestBed.inject(SyntheticArrivalApi).command(body, signal);
    expect(post).toHaveBeenCalledExactlyOnceWith('/staff/synthetic-arrivals/commands', body, {
      signal,
      retried: true,
    });
  });
});
