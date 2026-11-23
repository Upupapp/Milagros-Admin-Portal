import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { ApiClient } from './api-client';
import { NormalCheckoutApi, NCSaveBody, NCConfirmBody, NCExecuteBody } from './normal-checkout-api';
describe('normal checkout proposed transport', () => {
  it('never enables unauthorized redispatch for any checkout write', () => {
    const post = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { post } }] });
    const api = TestBed.runInInjectionContext(() => new NormalCheckoutApi());
    api.save({} as NCSaveBody);
    api.confirm({} as NCConfirmBody);
    api.checkout({} as NCExecuteBody);
    expect(post.mock.calls.map((c) => c[0])).toEqual([
      '/staff/normal-checkout/drafts',
      '/staff/normal-checkout/confirmations',
      '/staff/normal-checkout/checkouts',
    ]);
    for (const call of post.mock.calls) expect(call[2]).toEqual({ retryUnauthorized: false });
    TestBed.resetTestingModule();
  });
  it('recovery uses only the original UUID GET and exact namespace', () => {
    const get = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { get } }] });
    const api = TestBed.runInInjectionContext(() => new NormalCheckoutApi());
    api.receipt('generated-reference');
    expect(get).toHaveBeenCalledWith('/staff/normal-checkout/commands/generated-reference', {
      query: { contract: 'S06-CHECKOUT-1' },
      signal: undefined,
    });
    TestBed.resetTestingModule();
  });
});
