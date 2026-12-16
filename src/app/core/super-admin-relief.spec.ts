import { TestBed } from '@angular/core/testing';
import { SuperAdminRelief } from './super-admin-relief';
import { AccessService } from './access';
import { OfficeAccessApi } from './office-access-api';
import { ReliefIntakeAssignmentApi } from './relief-intake-assignment-api';

describe('Owner (17 Dec 2026): the Super Admin is never stuck in a relief flow', () => {
  function setup(me: { id: string; superAdmin: boolean } | null, opts: { mode?: 'api' | 'local'; viewing?: boolean } = {}) {
    const control = vi.fn().mockResolvedValue({ assignments: [], programs: [{ key: 'p1' }] });
    const update = vi.fn().mockResolvedValue({});
    const open = vi.fn().mockResolvedValue(true);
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
        { provide: ReliefIntakeAssignmentApi, useValue: { control, update } },
        { provide: OfficeAccessApi, useValue: { openReliefToSelf: open } },
      ],
    });
    return { svc: TestBed.inject(SuperAdminRelief), control, update, open };
  }

  it('makes the actual Super Admin a reviewer everywhere and opens every relief office, once', async () => {
    const t = setup({ id: 'sa', superAdmin: true });
    expect(await t.svc.ensure()).toBe(true);
    expect(t.update).toHaveBeenCalledTimes(2); // all of Tulong, then the one program
    expect(t.open).toHaveBeenCalledWith('sa');
    expect(t.svc.opened()).toBe(1);
    expect(await t.svc.ensure()).toBe(false);
    expect(t.open).toHaveBeenCalledTimes(1);
  });

  it('leaves staff, a Super Admin viewing as someone else, and the sample build alone', async () => {
    const cases: [{ id: string; superAdmin: boolean }, { mode?: 'api' | 'local'; viewing?: boolean }][] = [
      [{ id: 'p1', superAdmin: false }, {}],
      [{ id: 'sa', superAdmin: true }, { viewing: true }],
      [{ id: 'sa', superAdmin: true }, { mode: 'local' }],
    ];
    for (const [me, opts] of cases) {
      TestBed.resetTestingModule();
      const t = setup(me, opts);
      expect(await t.svc.ensure()).toBe(false);
      expect(t.control).not.toHaveBeenCalled();
      expect(t.open).not.toHaveBeenCalled();
    }
  });
});
