import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CentreReviewApi } from './centre-review-api';
import { ApiClient } from './api-client';
describe('S05-OP-I frozen request binding', () => {
  let transport: any;
  beforeEach(() => {
    transport = { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}) };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: transport }] });
  });
  it('context and private manifest are distinct server reads', () => {
    const a = TestBed.inject(CentreReviewApi);
    void a.context();
    void a.policy('id');
    void a.manifest('id');
    expect(transport.get.mock.calls.map((c: any) => c[0])).toEqual([
      '/staff/centre-review-context',
      '/staff/centre-configurations/id/administrative-review/policy',
      '/staff/centre-configurations/id/administrative-review/manifest',
    ]);
  });
  it('never replays a command or fence automatically on401', () => {
    const a = TestBed.inject(CentreReviewApi);
    for (const kind of [
      'provenance',
      'prepare',
      'recapture',
      'submit',
      'decide',
      'revoke',
    ] as const)
      void a.command('id', kind, { client_uuid: 'uuid' }, 'case');
    void a.fence('id', 'uuid', 'decide');
    expect(transport.post).toHaveBeenCalledTimes(7);
    expect(transport.post.mock.calls.every((c: any) => c[2]?.retried === true)).toBe(true);
    expect(transport.post.mock.calls.at(-1)[1]).toEqual({ kind: 'decide' });
  });
  it('binds exact case and provenance targets without imaginary revisions', () => {
    const a = TestBed.inject(CentreReviewApi),
      b = {
        client_uuid: 'u',
        expected_version: 3,
        outcome: 'administratively_rejected',
        reason: 'Synthetic',
      };
    void a.command('configuration', 'decide', b, 'case');
    expect(transport.post.mock.calls[0].slice(0, 2)).toEqual([
      '/staff/centre-configurations/configuration/administrative-review/cases/case/decide',
      b,
    ]);
  });
  it('current reconciliation GET is explicit and not part of list or receipt', () => {
    const a = TestBed.inject(CentreReviewApi);
    void a.cases('id', 'opaque');
    void a.receipt('id', 'uuid');
    void a.history('id');
    expect(transport.get.mock.calls.map((c: any) => c[0])).not.toContain(
      '/staff/centre-configurations/id/administrative-review/cases/case',
    );
    void a.current('id', 'case');
    expect(transport.get.mock.calls.at(-1)[0]).toBe(
      '/staff/centre-configurations/id/administrative-review/cases/case',
    );
    expect(transport.get.mock.calls[0][1].query).toEqual({ cursor: 'opaque' });
  });
});
