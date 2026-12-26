import { TestBed } from '@angular/core/testing';
import { AccessService } from './access';
import { ApiError } from './api-client';
import { CentreProfilesApi } from './centre-profiles-api';
import { OfficeAccessApi, type Holding } from './office-access-api';
import { MAX_RECEIVING, SuperAdminReceiving } from './super-admin-receiving';

describe('the Super Admin receives families at every center (26 Dec 2026)', () => {
  const OFFICE = { id: 'office-1', name: 'Sample office 1' };
  function setup(
    opts: {
      me?: { id: string; superAdmin: boolean };
      mode?: 'api' | 'local';
      viewing?: boolean;
      centres?: string[];
      own?: Partial<Holding>;
    } = {},
  ) {
    const me = opts.me ?? { id: 'sa', superAdmin: true },
      centres = opts.centres ?? ['c1', 'c2'];
    // The list comes in pages, as on the server.
    const list = vi.fn(async (cursor?: string) => {
      const from = Number(cursor ?? 0);
      return {
        items: centres.slice(from, from + 25).map((id) => ({ id })),
        next_cursor: from + 25 < centres.length ? String(from + 25) : null,
      };
    });
    const own: Holding | null = opts.own ? { person_id: me.id, office_ids: [], extra: [], version: 1, at: null, ...opts.own } : null;
    const holdings = vi.fn(async () => ({ holdings: new Map<string, Holding>(own ? [[me.id, own]] : []), offices: [OFFICE] }));
    const save = vi.fn(async () => 2);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccessService,
          useValue: {
            mode: opts.mode ?? 'api',
            signedIn: () => me,
            current: () => (opts.viewing ? { id: 'other' } : me),
            viewingAs: () => (opts.viewing ? { id: 'other' } : null),
          },
        },
        { provide: CentreProfilesApi, useValue: { list } },
        { provide: OfficeAccessApi, useValue: { holdings, save } },
      ],
    });
    return { svc: TestBed.inject(SuperAdminReceiving), list, holdings, save };
  }
  /** What the one save sent: the version it was made on, and the offices and centers. */
  const sent = (save: ReturnType<typeof setup>['save']) => (save.mock.calls as unknown[][]).map((c) => ({ on: c[3], ...(c[4] as object) }));

  it('gives them every center, from every page of the list, in one save', async () => {
    const centres = Array.from({ length: 40 }, (_, i) => 'c' + i);
    const t = setup({ centres });
    expect(await t.svc.ensure()).toBe('ready');
    expect(t.list).toHaveBeenCalledTimes(2);
    expect(sent(t.save)).toEqual([{ on: 0, office_ids: [], extra: centres }]);
  });

  it('saves nothing when they have every center already', async () => {
    const t = setup({ own: { extra: ['c2', 'c1'], version: 4 } });
    expect(await t.svc.ensure()).toBe('ready');
    expect(t.save).not.toHaveBeenCalled();
  });

  it('adds a center made since, lets go of one that is gone, and keeps their offices', async () => {
    const t = setup({ centres: ['c1', 'new'], own: { extra: ['c1', 'gone'], version: 4, office_ids: ['office-1', 'removed-office'] } });
    expect(await t.svc.ensure()).toBe('ready');
    expect(sent(t.save)).toEqual([{ on: 4, office_ids: ['office-1'], extra: ['c1', 'new'] }]);
  });

  it('with more centers than the server keeps for one person, those they have stay', async () => {
    const centres = Array.from({ length: 130 }, (_, i) => 'c' + i);
    const t = setup({ centres, own: { extra: ['c129'], version: 1 } });
    expect(await t.svc.ensure()).toBe('ready');
    const extra = (sent(t.save)[0] as unknown as { extra: string[] }).extra;
    expect(extra).toHaveLength(MAX_RECEIVING);
    expect(extra).toContain('c129');
  });

  it('says when there is no center yet, and saves nothing', async () => {
    const t = setup({ centres: [], own: { extra: ['gone'], version: 1 } });
    expect(await t.svc.ensure()).toBe('no-centers');
    expect(t.save).not.toHaveBeenCalled();
  });

  it('says when it could not be done instead of throwing, and tries again the next time', async () => {
    const t = setup();
    t.save.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    expect(await t.svc.ensure()).toBe('failed');
    expect(await t.svc.ensure()).toBe('ready');
    t.list.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'x'));
    expect(await t.svc.ensure()).toBe('failed');
  });

  it('asked twice at once, it saves once', async () => {
    const t = setup();
    expect(await Promise.all([t.svc.ensure(), t.svc.ensure()])).toEqual(['ready', 'ready']);
    expect(t.save).toHaveBeenCalledTimes(1);
  });

  it('leaves staff, a Super Admin viewing as someone else, and the sample build alone', async () => {
    const cases = [{ me: { id: 'p1', superAdmin: false } }, { viewing: true }, { mode: 'local' as const }];
    for (const opts of cases) {
      TestBed.resetTestingModule();
      const t = setup(opts);
      expect(await t.svc.ensure()).toBe('skipped');
      expect(t.list).not.toHaveBeenCalled();
      expect(t.holdings).not.toHaveBeenCalled();
    }
  });
});
