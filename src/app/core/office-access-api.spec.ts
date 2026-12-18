import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { DOMAINS, OfficeAccessApi } from './office-access-api';

describe('OfficeAccessApi.save: the staff profile id (live test, 19 Dec 2026)', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClient,
          useValue: {
            get: async (path: string) => {
              calls.push('GET ' + path);
              return { target: { user_id: 'user-1', person_id: 'p1', profile_id: 'profile-1', disabled: false } };
            },
            put: async (path: string) => {
              calls.push('PUT ' + path);
              return { id: 'x', version: 2 };
            },
          },
        },
      ],
    });
  });
  const domain = (key: string) => DOMAINS.find((d) => d.key === key)!;

  it('reads the profile id when none is given, so a staff user id is never sent to the evacuation or relief routes', async () => {
    const api = TestBed.inject(OfficeAccessApi);
    await api.save(domain('evacuation'), 'p1', null, 1, { office_ids: ['o1'], extra: [] });
    await api.save(domain('relief'), 'p1', null, 1, { office_ids: ['o1'], extra: [] });
    expect(calls).toEqual([
      'GET /staff/relief-access-targets/p1',
      'PUT /staff/evacuation-office-access/profile-1',
      'GET /staff/relief-access-targets/p1',
      'PUT /staff/relief-access/profile-1',
    ]);
  });

  it('uses the profile id the Offices page read, and the person id for the other sections', async () => {
    const api = TestBed.inject(OfficeAccessApi);
    await api.save(domain('evacuation'), 'p1', 'profile-9', 1, { office_ids: ['o1'], extra: [] });
    await api.save(domain('damage'), 'p1', null, 1, { office_ids: ['o1'], extra: null });
    expect(calls).toEqual(['PUT /staff/evacuation-office-access/profile-9', 'PUT /staff/damage-office-access/p1']);
  });
});
