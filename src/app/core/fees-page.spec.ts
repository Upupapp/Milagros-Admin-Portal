import { describe, expect, it } from 'vitest';
import { Person } from './access';
import { feesInServices } from './guards';
import { ROLES, roleByKey } from './roles';

const holder = (key: string): Person =>
  ({ id: key, name: key, role: key, superAdmin: false, scope: 'lgu', tabs: roleByKey(key)!.grant }) as never;

describe('Dokyu › Fees is part of Services (Kim, 25 Dec 2026)', () => {
  it('is hidden for the Super Admin and for every role that can open Services', () => {
    expect(feesInServices({ superAdmin: true, tabs: {}, scope: 'lgu' } as never, 'dokyu', 'fees')).toBe(true);
    for (const r of ROLES.filter((x) => x.grant['dokyu']?.subs.includes('services-catalogue')))
      expect(feesInServices(holder(r.key), 'dokyu', 'fees'), r.key).toBe(true);
    expect(feesInServices(holder('treasurer'), 'dokyu', 'request-queue')).toBe(false);
  });
  it("stays only for the Municipal Treasurer's roles, who have Fees without Services", () => {
    const left = ROLES.filter((r) => r.grant['dokyu']?.subs.includes('fees') && !feesInServices(holder(r.key), 'dokyu', 'fees'));
    expect(left.map((r) => r.key)).toEqual(['treasurer', 'treasurer-staff']);
  });
});
