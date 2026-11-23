import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { NormalArrivalApi, NADraftBody, NAConfirmBody, NAArriveBody } from './normal-arrival-api';
describe('frozen normal arrival transport', () => {
  it('separates global actor/current/options and opaque paging from own UUID GET', async () => {
    const client = { get: vi.fn().mockResolvedValue({}), post: vi.fn() };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: client }] });
    const api = TestBed.inject(NormalArrivalApi),
      signal = new AbortController().signal;
    await api.context(signal);
    await api.current('family/a', signal);
    await api.options('family/a', ['one', 'two'], 'opaque', signal);
    await api.receipt('uuid/a', signal);
    expect(client.get.mock.calls).toEqual([
      ['/staff/normal-arrival/context', { signal }],
      ['/staff/normal-arrival/aggregates/family%2Fa', { signal }],
      ['/staff/normal-arrival/aggregates/family%2Fa/options', { query: { member_ids: 'one,two', limit: 10, cursor: 'opaque' }, signal }],
      ['/staff/normal-arrival/commands/uuid%2Fa', { signal }],
    ]);
    expect(client.post).not.toHaveBeenCalled();
  });
  it('sends exact bodies and disables unauthorized write replay', async () => {
    const client = { post: vi.fn().mockResolvedValue({}) };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: client }] });
    const api = TestBed.inject(NormalArrivalApi),
      draft = { contract: 'S06-ARRIVAL-1', client_uuid: 'uuid', attempt_id: 'attempt' } as NADraftBody,
      confirm = { ...draft, manual_source: 'Actual observation' } as unknown as NAConfirmBody,
      arrive = { ...draft, confirmation_id: 'exact-token' } as unknown as NAArriveBody;
    await api.draft('aggregate', draft);
    await api.confirm('aggregate', confirm);
    await api.arrive('aggregate', arrive);
    expect(client.post.mock.calls).toEqual([
      ['/staff/normal-arrival/drafts', draft, { retryUnauthorized: false }],
      ['/staff/normal-arrival/confirmations', confirm, { retryUnauthorized: false }],
      ['/staff/normal-arrival/arrivals', arrive, { retryUnauthorized: false }],
    ]);
  });
});
