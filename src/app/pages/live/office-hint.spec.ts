import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { AccessService, type Person } from '../../core/access';
import type { OwnScope } from '../../core/office-access-api';
import { OfficeAssignmentHint } from './office-hint';

describe('the "why is this queue empty?" note', () => {
  async function show(
    domain: string,
    scope: OwnScope,
    opts: { tabs?: Person['tabs']; superAdmin?: boolean; inputs?: Record<string, string> } = {},
  ) {
    const me: Person = {
      id: 'p1',
      name: 'Sample staff',
      role: 'Sample',
      superAdmin: !!opts.superAdmin,
      scope: 'lgu',
      tabs: opts.tabs ?? {},
    };
    const hint = officeHint(scope);
    TestBed.configureTestingModule({
      providers: [hint.provider, { provide: AccessService, useValue: { mode: 'api', current: signal(me) } }],
    });
    const f = TestBed.createComponent(OfficeAssignmentHint);
    f.componentRef.setInput('domain', domain);
    for (const [k, v] of Object.entries(opts.inputs ?? {})) f.componentRef.setInput(k, v);
    if (opts.superAdmin) f.detectChanges();
    else await settleHint(f, hint.asked);
    return { hint, says: hintText(f), links: (f.nativeElement as HTMLElement).querySelectorAll('a').length };
  }

  it('explains an empty queue to staff with the section but no office: whom to ask and for what, with no link', async () => {
    const { says, links } = await show('command', { offices: 0, extra: null });
    expect(says).toBe(
      'Why is this queue empty? Your incident queue (Incident reports) shows only records from the offices assigned to you, and you have ' +
        'none yet. Ask the Super Admin to set your office for Incident reports, in Admin users under Offices.',
    );
    expect(links).toBe(0);
  });

  it('26 Dec 2026: says the same to someone who sets offices for others: their own they can’t', async () => {
    const tabs = {
      access: { subs: ['admin-users', 'permissions'], items: { Permissions: ['View', 'Grant', 'Revoke'], 'Admin users': ['View'] } },
    };
    const { says, links } = await show('damage', { offices: 0, extra: null }, { tabs });
    expect(says).toContain('Ask the Super Admin to set your office for Damage & needs');
    expect(links).toBe(0);
  });

  it('names another list when the page gives one', async () => {
    const inputs = { ask: 'Why is this list empty?', what: 'This list' };
    const { says } = await show('command', { offices: 0, extra: null }, { inputs });
    expect(says).toContain('Why is this list empty? This list shows only records from the offices assigned to you');
  });

  it('stock work without a warehouse asks for a warehouse', async () => {
    const { says } = await show('relief', { offices: 1, extra: 0 });
    expect(says).toContain(
      'Stock work shows only warehouses assigned to you, and you have none yet. Ask the Super Admin to set your warehouse',
    );
  });

  it('stays hidden with an office, and says nothing about receiving centers under the list of evacuees', async () => {
    expect((await show('command', { offices: 1, extra: null })).says).toBe('');
    TestBed.resetTestingModule();
    expect((await show('evacuation', { offices: 1, extra: 0 })).says).toBe('');
  });

  it('asks nothing for the Super Admin, who sees every office', async () => {
    const { hint, says } = await show('command', { offices: 0, extra: null }, { superAdmin: true });
    expect(hint.asked).toEqual([]);
    expect(says).toBe('');
  });
});
