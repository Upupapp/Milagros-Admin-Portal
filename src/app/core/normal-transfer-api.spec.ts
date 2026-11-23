import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { ApiClient } from './api-client';
import { NormalTransferApi } from './normal-transfer-api';
import type * as T from './normal-transfer-types';
describe('normal transfer transport', () => {
  it('sends the implemented required contract on context reads', () => {
    const get = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { get } }] });
    const api = TestBed.runInInjectionContext(() => new NormalTransferApi());
    api.context();
    expect(get).toHaveBeenCalledWith('/staff/normal-transfer/context', { query: { contract: 'S06-TRANSFER-1' }, signal: undefined });
    TestBed.resetTestingModule();
  });
  it('disables unauthorized automatic redispatch for all six writes', () => {
    const post = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { post } }] });
    const api = TestBed.runInInjectionContext(() => new NormalTransferApi());
    api.reserve({} as T.ReserveBody);
    api.draft({} as T.DraftBody);
    api.confirm({} as T.ConfirmBody);
    api.depart({} as T.DepartBody);
    api.receive({} as T.ReceiveBody);
    api.cancel({} as T.CancelBody);
    expect(post.mock.calls.map((call) => call[0])).toEqual(
      ['reservations', 'drafts', 'confirmations', 'departures', 'receipts', 'cancellations'].map(
        (path) => '/staff/normal-transfer/' + path,
      ),
    );
    for (const call of post.mock.calls) expect(call[2]).toEqual({ retryUnauthorized: false, dispatchGuard: undefined });
    TestBed.resetTestingModule();
  });
  it('uses contract-scoped own UUID GET and preserves the bounded inbox query', () => {
    const get = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { get } }] });
    const api = TestBed.runInInjectionContext(() => new NormalTransferApi());
    api.receipt('generated/reference');
    expect(get).toHaveBeenCalledWith('/staff/normal-transfer/commands/generated%2Freference', {
      query: { contract: 'S06-TRANSFER-1' },
      signal: undefined,
    });
    const query: T.InboxQuery = { contract: 'S06-TRANSFER-1', centre_id: 'generated', state: 'in_transit', limit: 25, cursor: 'next' };
    api.inbox(query);
    expect(get).toHaveBeenCalledWith('/staff/normal-transfer/receiving-inbox', { query, signal: undefined });
    TestBed.resetTestingModule();
  });
});
