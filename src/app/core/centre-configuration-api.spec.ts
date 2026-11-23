import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { CentreConfigurationApi, emptyOE } from './centre-configuration-api';
describe('S05-O exact transport contract', () => {
  it('separates unknown-ID create/UUID receipt/current GET without adding private fields to recovery', async () => {
    const client = {
      get: vi.fn(async (..._args: unknown[]) => ({})),
      post: vi.fn(async (..._args: unknown[]) => ({})),
      put: vi.fn(async (..._args: unknown[]) => ({})),
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: client }] });
    const api = TestBed.inject(CentreConfigurationApi);
    await api.create('uuid', 'centre', 3);
    await api.receipt('uuid');
    await api.get('config');
    expect(client.post).toHaveBeenCalledExactlyOnceWith('/staff/centre-configurations', {
      client_uuid: 'uuid',
      centre_id: 'centre',
      profile_revision: 3,
    });
    expect(client.get.mock.calls.map((c) => c[0])).toEqual([
      '/staff/centre-configuration-commands/uuid',
      '/staff/centre-configurations/config',
    ]);
  });
  it('uses strict create and edit evidence keys with independent evidence/configuration versions', async () => {
    const client = {
      get: vi.fn(async (..._args: unknown[]) => ({})),
      post: vi.fn(async (..._args: unknown[]) => ({})),
      put: vi.fn(async (..._args: unknown[]) => ({})),
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: client }] });
    const api = TestBed.inject(CentreConfigurationApi),
      fields = emptyOE('assessment');
    await api.evidence('config', { client_uuid: 'new', expected_version: 8, profile_revision: 2 }, fields);
    await api.evidence('config', { client_uuid: 'edit', expected_version: 3, profile_revision: 2 }, fields, {
      id: 'evidence',
      configuration_version: 9,
    });
    expect(client.post).toHaveBeenCalledExactlyOnceWith('/staff/centre-configurations/config/evidence', {
      client_uuid: 'new',
      expected_version: 8,
      profile_revision: 2,
      fields,
    });
    expect(client.put).toHaveBeenCalledExactlyOnceWith('/staff/centre-configurations/config/evidence/evidence', {
      client_uuid: 'edit',
      expected_version: 3,
      profile_revision: 2,
      expected_configuration_version: 9,
      fields,
    });
  });
});
