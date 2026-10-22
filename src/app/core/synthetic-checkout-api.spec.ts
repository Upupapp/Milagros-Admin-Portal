import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { ApiClient } from './api-client';
import { SyntheticCheckoutApi, CheckoutServerCommand } from './synthetic-checkout-api';
describe('checkout transport finite-stage candidate', () => {
  for (const kind of [
    'checkout_draft_create',
    'checkout_draft_edit',
    'checkout_observe',
    'checkout',
    'checkout_fence',
  ] as const)
    it('uses one explicit non-retried transport call for ' + kind, async () => {
      const post = vi.fn();
      TestBed.configureTestingModule({
        providers: [{ provide: ApiClient, useValue: { post, get: vi.fn() } }],
      });
      const body = { kind } as CheckoutServerCommand;
      await TestBed.inject(SyntheticCheckoutApi).command(body);
      expect(post).toHaveBeenCalledOnce();
      expect(post).toHaveBeenCalledWith('/staff/synthetic-checkouts/commands', body, {
        signal: undefined,
        retried: true,
      });
    });
  it('uses only dedicated current and own UUID endpoints with explicit cohort', async () => {
    const get = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: { get, post: vi.fn() } }],
    });
    const api = TestBed.inject(SyntheticCheckoutApi);
    await api.context();
    await api.families('c');
    await api.family('a', 'c');
    await api.outcome('u', 'c');
    expect(get.mock.calls.map((v) => v[0])).toEqual([
      '/staff/synthetic-checkouts/context',
      '/staff/synthetic-checkouts/families',
      '/staff/synthetic-checkouts/families/a',
      '/staff/synthetic-checkouts/commands/u',
    ]);
    expect(get.mock.calls[3][1].query).toEqual({ cohort_id: 'c' });
  });
});
