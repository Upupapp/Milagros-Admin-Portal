import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { CentreReadinessApi, RTeam, RTeamCandidate } from '../../core/centre-readiness-api';
import { CentreInside, givenName, nameList } from './centre-inside';
import { CentreTeam, initialsOf } from './centre-team';

const who = (person_id: string, name: string, over: Partial<RTeamCandidate> = {}): RTeamCandidate => ({
  person_id,
  name,
  role: 'Sample staff',
  can_manage: true,
  can_approve: true,
  sees_inside: true,
  self: false,
  ...over,
});
const team = (over: Partial<RTeam> = {}): RTeam => ({
  managers: [],
  approvers: [],
  candidates: [
    who('one', 'Staff One'),
    who('two', 'Staff Two'),
    who('blind', 'Staff Three', { sees_inside: false }),
    who('me', 'Me', { self: true }),
  ],
  can_assign: true,
  revision: 'r1',
  ...over,
});
/** Who is using the portal: the Super Admin, unless a test says otherwise. */
const using = (superAdmin: boolean) => {
  const me = { id: 'me', superAdmin };
  return { current: signal(me), signedIn: signal(me), viewingAs: signal(null), mode: 'api' };
};
async function card(first: RTeam, superAdmin = true) {
  const api = {
    team: vi.fn(async () => first),
    setTeam: vi.fn(async (_id: string, b: { manager_person_id: string | null; approver_person_id: string | null }) => {
      const named = (id: string | null) =>
        first.candidates.filter((c) => c.person_id === id).map((c) => ({ ...c, version: 1, has_access: true }));
      return { ...first, revision: 'r2', managers: named(b.manager_person_id), approvers: named(b.approver_person_id) };
    }),
  };
  TestBed.configureTestingModule({
    imports: [CentreTeam],
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      { provide: CentreReadinessApi, useValue: api },
      { provide: AccessService, useValue: using(superAdmin) },
    ],
  });
  const f = TestBed.createComponent(CentreTeam);
  f.componentRef.setInput('centre', 'c-1');
  f.componentRef.setInput('name', 'Sample hall');
  const el = f.nativeElement as HTMLElement;
  await until(
    () => !!f.componentInstance.team(),
    () => f.detectChanges(),
  );
  f.detectChanges();
  const radio = (list: number, name: string) =>
    Array.from(el.querySelectorAll('fieldset')[list].querySelectorAll('label'))
      .find((l) => l.querySelector('b')!.textContent === name)!
      .querySelector('input')!;
  return { f, el, api, page: f.componentInstance, radio, text: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe('manager and approver of a center (Kim, 16 Dec 2026)', () => {
  it('chooses two different people and saves both at once', async () => {
    const { f, el, api, page, radio, text } = await card(team());
    expect(text()).toContain('No one yet');
    el.querySelector('button')!.click();
    f.detectChanges();
    expect(radio(0, 'Me').disabled).toBe(true);
    expect(text()).toContain('You can’t choose yourself');
    radio(1, 'Staff One').click();
    radio(0, 'Staff One').click();
    f.detectChanges();
    // The manager can't approve too: the approver picked before is let go.
    expect(page.approver()).toBeNull();
    expect(radio(1, 'Staff One').disabled).toBe(true);
    radio(1, 'Staff Two').click();
    f.detectChanges();
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Save')!
      .click();
    await until(
      () => !page.picking(),
      () => f.detectChanges(),
    );
    expect(api.setTeam.mock.calls[0][1]).toMatchObject({ expected_revision: 'r1', manager_person_id: 'one', approver_person_id: 'two' });
    expect(text()).toContain('Staff One');
    expect(text()).toContain('Staff Two');
  });

  it('S6 (25 Dec 2026): the box takes the focus, and Escape gives it back to Choose', async () => {
    const { f, el } = await card(team());
    const choose = el.querySelector('button')!;
    choose.focus();
    choose.click();
    f.detectChanges();
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Close');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(choose);
  });

  it('live run L1.2 (25 Dec 2026): Escape asks before the people chosen are lost', async () => {
    const { f, el, page, radio } = await card(team());
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    el.querySelector('button')!.click();
    f.detectChanges();
    radio(0, 'Staff One').click();
    f.detectChanges();
    const escape = () => {
      el.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      f.detectChanges();
    };
    escape();
    expect(ask).toHaveBeenCalledWith('Close and discard the people you chose?');
    expect(page.picking()).toBe(true);
    expect(page.manager()).toBe('one');
    ask.mockReturnValue(true);
    escape();
    expect(page.picking()).toBe(false);
    ask.mockRestore();
  });

  it('someone who can’t see the families inside can’t be chosen, and says so when already named', async () => {
    const { f, el, radio, text } = await card(
      team({
        approvers: [{ person_id: 'blind', name: 'Staff Three', role: 'Sample staff', version: 1, sees_inside: false, has_access: true }],
      }),
    );
    expect(text()).toContain('Can’t see the families inside, so can’t do this yet');
    el.querySelector('button')!.click();
    f.detectChanges();
    expect(radio(0, 'Staff Three').disabled).toBe(true);
    expect(radio(1, 'Staff Three').disabled).toBe(true);
    // 26 Dec 2026: that person's own Offices page, at Evacuees; it was a list of everybody.
    const links = Array.from(el.querySelectorAll('.dlg a'));
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Set their office: Staff Three', 'Set their office: Staff Three']);
    expect(links[0].getAttribute('href')).toBe('/access/permissions/office-access?person=blind&domain=evacuation');
  });

  it('26 Dec 2026: someone other than the Super Admin is told whom to ask, with no link to a page they can’t change', async () => {
    const { f, el, text } = await card(team(), false);
    el.querySelector('button')!.click();
    f.detectChanges();
    expect(text()).toContain('Ask the Super Admin to set it for them for Evacuees, in Admin users under Offices.');
    expect(el.querySelector('.dlg a')).toBeNull();
  });

  it('26 Dec 2026: back from someone’s Offices page the box opens again with the two chosen, once', async () => {
    const { f, el, api, radio } = await card(team());
    el.querySelector('button')!.click();
    f.detectChanges();
    radio(0, 'Staff One').click();
    radio(1, 'Staff Two').click();
    f.detectChanges();
    el.querySelector<HTMLAnchorElement>('.dlg a')!.click();
    const router = TestBed.inject(Router);
    await until(() => router.url === '/access/permissions/office-access?person=blind&domain=evacuation');
    f.destroy();
    // The office was set there: they can be chosen now, and the two from before still stand.
    api.team.mockResolvedValue(team({ candidates: team().candidates.map((c) => ({ ...c, sees_inside: true })) }));
    const open = async () => {
      const again = TestBed.createComponent(CentreTeam);
      again.componentRef.setInput('centre', 'c-1');
      await until(
        () => !!again.componentInstance.team(),
        () => again.detectChanges(),
      );
      again.detectChanges();
      return again;
    };
    const back = await open();
    expect(back.componentInstance.picking()).toBe(true);
    expect([back.componentInstance.manager(), back.componentInstance.approver()]).toEqual(['one', 'two']);
    back.destroy();
    // Opened another time, the card is just the card.
    expect((await open()).componentInstance.picking()).toBe(false);
  });

  it('an approver whose account is off: somebody else has to be chosen, and Save isn’t offered as the way out', async () => {
    const { text } = await card(
      team({
        approvers: [{ person_id: 'left', name: 'Account turned off', role: '', version: 1, sees_inside: false, has_access: false }],
      }),
    );
    expect(text()).toContain('Nobody can do this until somebody else is chosen. Click Change.');
    expect(text()).not.toContain('then Save to give it');
    expect(text()).not.toContain('Can’t see the families inside, so can’t do this yet');
  });

  it('says what saving gives; someone named before without it can be saved again as they are', async () => {
    const named = (id: string, name: string, has_access: boolean) => ({
      person_id: id,
      name,
      role: 'Sample staff',
      version: 1,
      sees_inside: true,
      has_access,
    });
    const { f, el, api, page, text } = await card(
      team({ managers: [named('one', 'Staff One', true)], approvers: [named('two', 'Staff Two', false)] }),
    );
    expect(text()).toContain('Has no notification bell. Click Change, then Save to give it.');
    expect(text()).not.toContain('Has no Center configuration access.');
    page.open();
    f.detectChanges();
    expect(el.querySelector('.dlg')!.textContent).toContain(
      'the manager can view Center configuration, and the approver gets the notification bell',
    );
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Save')!
      .click();
    await until(
      () => !page.picking(),
      () => f.detectChanges(),
    );
    expect(api.setTeam.mock.calls[0][1]).toMatchObject({ manager_person_id: 'one', approver_person_id: 'two' });
    expect(text()).not.toContain('Has no notification bell');
    page.open();
    f.detectChanges();
    const save = Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it('someone who may not assign sees who it is and no button; a change by someone else is read again with the reason', async () => {
    const seen = await card(team({ can_assign: false, candidates: [] }));
    expect(seen.el.querySelector('button')).toBeNull();
    expect(seen.text()).toContain('The Super Admin chooses them, on this page.');
    TestBed.resetTestingModule();
    const { f, page, api } = await card(team());
    page.open();
    page.pickManager('one');
    page.approver.set('two');
    api.setTeam.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    await page.save();
    f.detectChanges();
    expect(api.team).toHaveBeenCalledTimes(2);
    expect(page.picking()).toBe(true);
    expect(page.error()).not.toBe('');
  });

  it('P3-7 (26 Dec 2026): read again with the page, the two stay when that fails; an open box is not changed under the person', async () => {
    const named = (id: string, name: string) => ({ ...who(id, name), version: 1, has_access: true });
    const { f, page, api, text } = await card(team({ managers: [named('one', 'Staff One')] }));
    const said: string[] = [];
    page.reread.subscribe((why) => said.push(why));
    api.team.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'x'));
    f.componentRef.setInput('seen', 1);
    await until(
      () => said.length === 1,
      () => f.detectChanges(),
    );
    expect(said[0]).not.toBe('');
    expect(text()).toContain('Staff One');
    // A colleague changed them while the box is open: Save must still meet that change, not write over it unseen.
    page.open();
    let answer!: () => void;
    const held = new Promise<void>((done) => (answer = done)),
      read = vi.fn(async () => {
        await held;
        return team({ revision: 'r9', managers: [named('two', 'Staff Two')] });
      });
    api.team.mockImplementationOnce(read);
    f.componentRef.setInput('seen', 2);
    f.detectChanges();
    expect(read).toHaveBeenCalled();
    answer();
    await read.mock.results[0].value;
    await f.whenStable();
    expect(page.team()!.revision).toBe('r1');
  });

  it('a Refresh pressed before Save and answered after it doesn’t bring the two from before back (26 Dec 2026)', async () => {
    const { f, page, api, text } = await card(team());
    let answer!: () => void;
    const held = new Promise<void>((done) => (answer = done)),
      read = vi.fn(async () => {
        await held;
        return team();
      });
    api.team.mockImplementationOnce(read);
    f.componentRef.setInput('seen', 1);
    f.detectChanges();
    expect(read).toHaveBeenCalled();
    page.open();
    page.pickManager('one');
    page.approver.set('two');
    await page.save();
    expect(page.team()!.revision).toBe('r2');
    answer();
    await read.mock.results[0].value;
    await f.whenStable();
    f.detectChanges();
    expect(page.team()!.revision).toBe('r2');
    expect(text()).toContain('Staff One');
  });

  it('takes first and last initials', () => {
    expect(initialsOf('Sample Staff One')).toBe('SO');
    expect(initialsOf('')).toBe('');
  });
});

describe('who is inside a center', () => {
  const view = (families: number) =>
    ({
      basis: {
        rooms: [{ room_id: 'r1', name: 'Main room' }],
        present: Array.from({ length: families }, (_, i) => [
          { aggregate_id: 'a' + i, member_id: 'm' + i, room_id: 'r1', label: 'Juan Sample' + i },
          { aggregate_id: 'a' + i, member_id: 'n' + i, room_id: 'r1', label: 'Ana Sample' + i },
        ]).flat(),
      },
      families_inside: Array.from({ length: families }, (_, i) => ({
        aggregate_id: 'a' + i,
        family_id: 'f' + i,
        family_name: 'Sample' + i,
      })),
    }) as never;
  function list(families: number, canCheckOut = true) {
    TestBed.configureTestingModule({ imports: [CentreInside], providers: [provideRouter([])] });
    const f = TestBed.createComponent(CentreInside);
    f.componentRef.setInput('view', view(families));
    f.componentRef.setInput('canCheckOut', canCheckOut);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  it('one row per family with its people, room and Check out; six before Show all', () => {
    const { f, el } = list(7);
    expect(el.querySelector('h2')!.textContent!.replace(/\s+/g, ' ')).toContain('7 families, 14 people');
    expect(el.querySelectorAll('li')).toHaveLength(6);
    expect(el.querySelector('li')!.textContent).toContain('Juan, Ana');
    expect(el.querySelector('li a')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring/checkout/a0');
    el.querySelector<HTMLButtonElement>('.more')!.click();
    f.detectChanges();
    expect(el.querySelectorAll('li')).toHaveLength(7);
  });
  it('no Check out without the access for it, and an empty center says so', () => {
    expect(list(1, false).el.querySelector('li a')).toBeNull();
    TestBed.resetTestingModule();
    expect(list(0).el.textContent).toContain('No one is inside.');
  });
  it('test matrix B2.17: with no list, says whether the center is not set up yet or the access is missing', () => {
    const empty = (view: unknown) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [CentreInside], providers: [provideRouter([])] });
      const f = TestBed.createComponent(CentreInside);
      f.componentRef.setInput('view', view as never);
      f.detectChanges();
      return (f.nativeElement as HTMLElement).querySelector('.empty')!.textContent;
    };
    expect(
      empty({ basis: null, families_inside: [], applicability: { available: false, reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] } }),
    ).toBe('No one is inside. Families can be checked in once its rooms are set up and its readiness is approved.');
    expect(empty({ basis: null, families_inside: [], applicability: { available: false, reasons: ['READINESS_PRIVATE_REQUIRED'] } })).toBe(
      'The list of people inside needs center readiness access with private details.',
    );
  });
  it('EC-2 (25 Dec 2026): with people inside and no list of names, says how many and where they are listed, never "No one is inside"', () => {
    const show = (view: unknown, inputs: Record<string, unknown> = {}) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [CentreInside], providers: [provideRouter([])] });
      const f = TestBed.createComponent(CentreInside);
      f.componentRef.setInput('view', view as never);
      f.componentRef.setInput('centre', 'c1');
      for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
      f.detectChanges();
      const el = f.nativeElement as HTMLElement;
      return {
        f,
        el,
        head: el.querySelector('h2')!.textContent!.replace(/\s+/g, ' ').trim(),
        box: el.querySelector('.empty')!.textContent!,
      };
    };
    const unread = (reason: string, present: number | null, families = 1) => ({
      basis: null,
      families_inside: [],
      counter: present === null ? null : { counts: { present, present_families: families, reserved: 0, reserved_families: 0, rooms: [] } },
      applicability: { available: false, reasons: [reason] },
    });
    // The profile was changed: 60 people are still inside, and Setup has to be linked before their names show again.
    const all = show(unread('READINESS_SOURCE_CHANGED', 60, 14), { canOpenList: true, canOpenSetup: true });
    expect(all.head).toBe('Who is inside · 14 families, 60 people');
    expect(all.box).toContain(
      '60 people are inside, by the saved count. Their names show here again once Setup is linked to the new profile.',
    );
    expect(all.box).not.toContain('No one is inside');
    expect(all.el.querySelector('.empty a')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring?center=c1&status=inside');
    let opened = 0;
    all.f.componentInstance.openSetup.subscribe(() => opened++);
    all.el.querySelector<HTMLButtonElement>('.empty button')!.click();
    expect(opened).toBe(1);
    // Without the access for them, neither way is offered.
    const none = show(unread('READINESS_SOURCE_CHANGED', 1));
    expect(none.box).toContain('1 person is inside, by the saved count. The name shows here again');
    expect(none.el.querySelector('.empty a, .empty button')).toBeNull();
    // A room taken out of use with people in it is named, with the way to put it right.
    const room = show(unread('READINESS_ROOM_UNAVAILABLE', 5, 2), { canOpenSetup: true });
    expect(room.box).toContain('a room that was taken out of use. Put that room back in use in Setup, or check them out in Evacuees.');
    expect(room.el.querySelector('.empty button')!.textContent!.trim()).toBe('Open Setup');
    // Nothing known: no "0 people" and no "No one is inside"; Setup is not the way there.
    const records = show(unread('READINESS_INDEX_INCONSISTENT', null), { canOpenSetup: true });
    expect([records.head, records.box]).toEqual([
      'Who is inside',
      'Who is inside can’t be shown just now: some records of this center have to be checked first.',
    ]);
    expect(show(unread('READINESS_PRIVATE_REQUIRED', null)).head).toBe('Who is inside');
    const loading = show(null);
    expect([loading.head, loading.box]).toEqual(['Who is inside', 'Loading…']);
    // Everyone left before the profile was changed: that is no one inside.
    expect(show(unread('READINESS_SOURCE_CHANGED', 0, 0)).box).toContain('No one is inside.');
  });
  it('words names', () => {
    expect(givenName('Juan Sample', 'Sample family')).toBe('Juan');
    expect(givenName('Juan Other', 'Sample')).toBe('Juan Other');
    expect(nameList(['A', 'B', 'C'])).toBe('A, B and C');
  });
});
