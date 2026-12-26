import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { AlertReviewStore, communitiesFor } from '../../core/alert-review';
import { AlertCommunity, AlertsApi } from '../../core/alerts-api';
import { ApiError } from '../../core/api-client';
import { ComposeStash, SampleAudiences, canManageAudiences } from '../../core/audiences';
import { ResidentStore } from '../../core/resident-store';
import { until } from '../../../testing/until';
import { AdvisoryAudiences, backToComposer } from './advisory-audiences';

const person = (actions: string[], scope: Person['scope'] = 'lgu'): Person => ({
  id: 'mdrrmo1',
  name: 'MDRRMO Staff 1',
  role: 'MDRRMO staff',
  superAdmin: false,
  scope,
  tabs: { sakuna: { subs: ['advisories-and-alerts'], items: { 'Advisories & alerts': actions } } },
});
const later = new Date(Date.now() + 60 * 86400000).toISOString();
const community = (over: Partial<AlertCommunity> = {}): AlertCommunity => ({
  id: 'c1',
  version: 1,
  created_at: '',
  updated_at: '',
  office_id: 'o1',
  barangay_id: 'b-tawad',
  name: 'Tawad creekside households (sample)',
  provenance: { source: 'Sample list', checked_at: new Date().toISOString(), expires_at: later },
  active: true,
  member_count: 1,
  ...over,
});

describe('Advisory audiences (FE-24), API build', () => {
  function setup(actions = ['View', 'Manage advisory targeting']) {
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'MDRRMO' }],
        barangays: [{ id: 'b-tawad', name: 'Tawad' }],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: '',
      }),
      communities: vi.fn().mockResolvedValue({
        items: [community(), community({ id: 'c2', name: 'Old list (sample)', active: false, member_count: 0 })],
        next_cursor: null,
      }),
      members: vi.fn().mockResolvedValue({
        items: [
          {
            user_id: 'u1',
            membership_id: 'm1',
            version: 3,
            display_name: 'Sample Resident One',
            purok: 'Purok 1',
            resident_no: 'MM-RES-2026-0001',
            current: true,
            checked_at: '',
            expires_at: later,
          },
        ],
        next_cursor: null,
        total: 1,
      }),
      candidates: vi.fn().mockResolvedValue({
        items: [
          {
            user_id: 'u2',
            display_name: 'Sample Resident Two',
            purok: 'Purok 2',
            resident_no: 'MM-RES-2026-0002',
            account_status: 'Approved',
            membership: null,
            memberships: [],
          },
          // FE-28: in another audience, and removed from this one earlier (version 4): adding keeps the other one.
          {
            user_id: 'u3',
            display_name: 'Sample Resident Three',
            purok: null,
            resident_no: 'MM-RES-2026-0003',
            account_status: 'Approved',
            membership: { community_id: 'c1', community_name: 'Tawad creekside households (sample)', version: 4, active: false },
            memberships: [
              { community_id: 'c9', community_name: 'Riverside (sample)', version: 2, active: true },
              { community_id: 'c8', community_name: null, version: 1, active: true },
              { community_id: 'c1', community_name: 'Tawad creekside households (sample)', version: 4, active: false },
            ],
          },
          {
            user_id: 'u4',
            display_name: 'Sample Resident Four',
            purok: null,
            resident_no: 'MM-RES-2026-0004',
            account_status: 'Approved',
            membership: { community_id: 'c1', community_name: 'Tawad creekside households (sample)', version: 1, active: true },
            memberships: [{ community_id: 'c1', community_name: 'Tawad creekside households (sample)', version: 1, active: true }],
          },
        ],
      }),
      setMember: vi.fn().mockResolvedValue({}),
      createCommunity: vi.fn(),
      editCommunity: vi.fn(),
    };
    const me = signal(person(actions));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: me, signedIn: me, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ back: 'compose' }) } } },
      ],
    });
    const f = TestBed.createComponent(AdvisoryAudiences);
    const el = f.nativeElement as HTMLElement;
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    const button = (label: string, root: ParentNode = el) =>
      [...root.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!;
    return { f, el, api, text, button };
  }

  it('lists active audiences with their counts, archived ones apart, and goes back to the composer', async () => {
    const { f, el, text, button } = setup();
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    expect(text()).toContain('Active · 1');
    expect(text()).not.toContain('Old list (sample)');
    expect(el.querySelector('a.back')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose');
    expect(el.querySelector('a.back')!.textContent).toContain('Back to the advisory');
    button('Archived · 1').click();
    f.detectChanges();
    expect(text()).toContain('Old list (sample)');
  });

  it('FI-60 (24 Dec 2026): the side panel is filled: figures with none chosen, then Add a resident with room for matches', async () => {
    const { f, el, text, button } = setup();
    await until(
      () => !!el.querySelector('.pfacts'),
      () => f.detectChanges(),
    );
    const facts = [...el.querySelectorAll('.pfacts > div')].map((d) => [...d.children].map((c) => c.textContent!.trim()).join(' '));
    expect(facts).toEqual(['Active audiences 1', 'Residents in them 1', 'Checks that ran out 0']);
    button('Tawad creekside households (sample)').click();
    await until(
      () => text().includes('Sample Resident One') && !!el.querySelector('.addbox .addhint'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('.pfacts')).toBeNull();
    expect(el.querySelector('.addbox .addhint')!.textContent).toContain('Matches show here, each with Add.');
    button('Archived · 1').click();
    f.detectChanges();
    button('Old list (sample)').click();
    await until(
      () => !!el.querySelector('.addbox.shut'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('.addbox.shut')!.textContent).toContain('Residents can be added again once it is restored.');
    expect(button('Restore', el.querySelector('.addbox.shut')!)).toBeTruthy();
  });

  it('edge matrix N27 (24 Dec 2026): leaving Audiences anywhere but back to the advisory lets the kept draft go', () => {
    const { f } = setup();
    const stash = TestBed.inject(ComposeStash);
    stash.keep('api:', { title: 'Typed before Audiences' });
    f.destroy();
    expect(stash.take('api:')).toBeNull();
    expect(backToComposer('/sakuna/advisories-and-alerts/compose')).toBe(true);
    expect(backToComposer('/sakuna/advisories-and-alerts/compose/a1')).toBe(true);
    expect(backToComposer('/sakuna/advisories-and-alerts')).toBe(false);
    expect(backToComposer('/sakuna/advisories-and-alerts/composed')).toBe(false);
  });
  it("adds with this audience's membership version, shows other audiences as information only, and removes only after the confirm step", async () => {
    const { f, el, api, text, button } = setup();
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    button('Tawad creekside households (sample)').click();
    await until(
      () => text().includes('Sample Resident One'),
      () => f.detectChanges(),
    );
    const input = el.querySelector<HTMLInputElement>('aside input[type=search]')!;
    input.value = 'sample';
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    button('Find').click();
    await until(
      () => text().includes('Sample Resident Three'),
      () => f.detectChanges(),
    );
    const row = (name: string) => [...el.querySelectorAll('aside li')].find((li) => li.textContent!.includes(name))!;
    expect(row('Sample Resident Three').textContent!.replace(/\s+/g, ' ')).toContain('Also in: Riverside (sample), another audience');
    expect(text()).not.toContain('moves');
    expect(text()).not.toContain('Move here');
    expect(row('Sample Resident Two').textContent).not.toContain('Also in');
    expect(row('Sample Resident Four').textContent).toContain('In this audience');
    expect(row('Sample Resident Four').querySelector('button')).toBeNull();
    button('Add', row('Sample Resident Three')).click();
    await until(
      () => api.setMember.mock.calls.length === 1,
      () => f.detectChanges(),
    );
    expect(api.setMember.mock.calls[0].slice(0, 2)).toEqual(['c1', 'u3']);
    expect(api.setMember.mock.calls[0][2]).toMatchObject({
      expected_version: 4,
      active: true,
      provenance: { source: 'Sample list', expires_at: later },
    });
    expect(api.setMember.mock.calls[0][2]).not.toHaveProperty('community_id');
    await until(
      () => text().includes('was added') && !button('Remove').disabled,
      () => f.detectChanges(),
    );
    button('Remove').click();
    f.detectChanges();
    expect(api.setMember).toHaveBeenCalledTimes(1);
    const dialog = el.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('Remove Sample Resident One?');
    expect(dialog.textContent).toContain('Any other audiences they are in stay as they are.');
    button('Remove', dialog).click();
    await until(
      () => api.setMember.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(api.setMember.mock.calls[1].slice(0, 2)).toEqual(['c1', 'u1']);
    expect(api.setMember.mock.calls[1][2]).toMatchObject({ expected_version: 3, active: false });
  });

  it('a member whose check ran out can be checked again, with a check made now and the audience Valid until', async () => {
    const { f, el, api, text, button } = setup();
    api.members.mockResolvedValue({
      items: [
        {
          user_id: 'u1',
          membership_id: 'm1',
          version: 5,
          display_name: 'Sample Resident One',
          purok: 'Purok 1',
          resident_no: 'MM-RES-2026-0001',
          current: false,
          checked_at: '',
          expires_at: new Date(Date.now() - 86400000).toISOString(),
        },
      ],
      next_cursor: null,
      total: 1,
    });
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    button('Tawad creekside households (sample)').click();
    await until(
      () => text().includes('Needs a new check'),
      () => f.detectChanges(),
    );
    expect(text()).toContain('A resident marked Needs a new check gets no advisories sent to this audience.');
    button('Check again').click();
    await until(
      () => api.setMember.mock.calls.length === 1,
      () => f.detectChanges(),
    );
    expect(api.setMember.mock.calls[0].slice(0, 2)).toEqual(['c1', 'u1']);
    const body = api.setMember.mock.calls[0][2];
    expect(body).toMatchObject({ expected_version: 5, active: true, provenance: { source: 'Sample list', expires_at: later } });
    // Made now on the server's clock: the page keeps the offset from the context's server_time, so the check falls between
    // that server time and now, however long the page took to load (a fixed one-second slack failed on a busy machine).
    const serverTime = Date.parse((await api.context.mock.results[0].value).server_time);
    expect(Date.parse(body.provenance.checked_at)).toBeGreaterThanOrEqual(serverTime);
    expect(Date.parse(body.provenance.checked_at)).toBeLessThanOrEqual(Date.now());
    await until(
      () => text().includes('Sample Resident One was checked again.'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('aside li .acts')).not.toBeNull();
  });

  it('an audience typed and not saved asks before the page is left; one only opened, or closed, does not (25 Dec 2026)', async () => {
    const { f, el, text, button } = setup();
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      page = f.componentInstance;
    button('New audience').click();
    f.detectChanges();
    expect(page.typed.leave()).toBe(true);
    const name = el.querySelector<HTMLInputElement>('aside label.field input')!;
    name.value = 'Sample creekside';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This audience isn’t saved. Discard what you typed?');
    ask.mockReturnValue(true);
    button('Cancel').click();
    expect(page.typed.leave()).toBe(true);
    ask.mockRestore();
  });

  it('25 Dec 2026: another audience, New audience and Cancel ask before what was typed goes; "stay" keeps the form', async () => {
    const { f, el, text, button } = setup();
    const saved = 'Tawad creekside households (sample)';
    await until(
      () => text().includes(saved),
      () => f.detectChanges(),
    );
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    button('New audience').click();
    f.detectChanges();
    const name = () => el.querySelector<HTMLInputElement>('aside label.field input');
    name()!.value = 'Sample creekside';
    name()!.dispatchEvent(new Event('input', { bubbles: true }));
    f.detectChanges();
    for (const press of [saved, 'New audience', 'Cancel']) {
      button(press).click();
      f.detectChanges();
      expect(name()?.value).toBe('Sample creekside');
    }
    expect(ask).toHaveBeenCalledTimes(3);
    ask.mockReturnValue(true);
    button(saved).click();
    f.detectChanges();
    expect(el.querySelector('#side-h')!.textContent).toBe(saved);
    ask.mockRestore();
  });

  it('names the field a VALIDATION_FAILED points at', async () => {
    const { f, el, api, text, button } = setup();
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    api.createCommunity.mockRejectedValue(
      new ApiError(400, 'VALIDATION_FAILED', 'bad', [{ path: '/data/provenance/source', message: 'Targeting source is required' }]),
    );
    button('New audience').click();
    f.detectChanges();
    const set = (label: string, value: string) => {
      const field = [...el.querySelectorAll('aside label.field')]
        .find((l) => l.textContent!.trim().startsWith(label))!
        .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
      field.value = value;
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
    };
    set('Name', 'Sample audience');
    set('Barangay', 'b-tawad');
    set('Checked against', 'x');
    f.detectChanges();
    button('Create audience').click();
    await until(
      () => text().includes('Checked against: targeting source is required.'),
      () => f.detectChanges(),
    );
  });

  describe('desk check X4 (25 Dec 2026): Create never makes a second audience', () => {
    const filled = async (name = 'Sample audience') => {
      const s = setup();
      await until(
        () => s.text().includes('Tawad creekside households (sample)'),
        () => s.f.detectChanges(),
      );
      s.button('New audience').click();
      s.f.detectChanges();
      const box = (label: string) =>
        [...s.el.querySelectorAll('aside label.field')]
          .find((l) => l.textContent!.trim().startsWith(label))!
          .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
      const set = (label: string, value: string) => {
        box(label).value = value;
        box(label).dispatchEvent(new Event(box(label).tagName === 'SELECT' ? 'change' : 'input'));
      };
      set('Name', name);
      set('Barangay', 'b-tawad');
      set('Checked against', 'Sample household list');
      s.f.detectChanges();
      return { ...s, box, set };
    };
    it('after a lost answer, sends the very same request again and holds the boxes until it is settled', async () => {
      const { f, api, text, button, box } = await filled();
      api.createCommunity.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
      button('Create audience').click();
      await until(
        () => !!button('Check and create') && !button('Check and create').disabled,
        () => f.detectChanges(),
      );
      expect(text()).toContain('this audience may already be made');
      expect((box('Name') as HTMLInputElement).readOnly).toBe(true);
      const made = community({ id: 'c9', name: 'Sample audience', member_count: 0 });
      api.createCommunity.mockResolvedValueOnce(made);
      api.communities.mockResolvedValue({ items: [community(), made], next_cursor: null });
      button('Check and create').click();
      await until(
        () => text().includes('Sample audience was created.'),
        () => f.detectChanges(),
      );
      const [first, second] = api.createCommunity.mock.calls;
      expect(second[0]).toEqual(first[0]);
    });
    it('a name the barangay already has marks the box, with that audience one press away', async () => {
      const { f, api, el, button, set } = await filled('tawad creekside households (sample)');
      button('Create audience').click();
      f.detectChanges();
      expect(api.createCommunity).not.toHaveBeenCalled();
      expect(el.querySelector('#aud-same')!.textContent).toContain('Brgy. Tawad already has an audience with this name.');
      set('Name', 'Tawad riverside (sample)');
      f.detectChanges();
      expect(el.querySelector('#aud-same')).toBeNull();
      set('Name', 'Tawad creekside households (sample)');
      f.detectChanges();
      button('Create audience').click();
      f.detectChanges();
      button('Open it').click();
      f.detectChanges();
      expect(el.querySelector('#side-h')!.textContent).toBe('Tawad creekside households (sample)');
    });
  });

  it('edge matrix I27 (24 Dec 2026): after someone else saved first, Save changes again sends the version just read', async () => {
    const { f, api, text, button } = setup();
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    (f.componentInstance as unknown as { startEdit: (c: AlertCommunity) => void }).startEdit(community());
    f.detectChanges();
    api.editCommunity.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale'));
    api.communities.mockResolvedValue({ items: [community({ version: 2, name: 'Renamed in another tab (sample)' })], next_cursor: null });
    button('Save changes').click();
    await until(
      () => api.communities.mock.calls.length >= 2 && !!button('Save changes') && !button('Save changes').disabled,
      () => f.detectChanges(),
    );
    await until(
      () => (f.componentInstance as unknown as { editing: () => AlertCommunity | null }).editing()?.version === 2,
      () => f.detectChanges(),
    );
    api.editCommunity.mockResolvedValueOnce(community({ version: 3 }));
    button('Save changes').click();
    await until(
      () => api.editCommunity.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(api.editCommunity.mock.calls[0][1].expected_version).toBe(1);
    expect(api.editCommunity.mock.calls[1][1].expected_version).toBe(2);
  });

  it('after someone else saved first, the boxes left alone take what they saved, so Save again never undoes it (25 Dec 2026)', async () => {
    const { f, api, text, button } = setup();
    await until(
      () => text().includes('Tawad creekside households (sample)'),
      () => f.detectChanges(),
    );
    const page = f.componentInstance as unknown as {
      startEdit: (c: AlertCommunity) => void;
      editing: () => AlertCommunity | null;
      checked: { set: (v: string) => void };
    };
    page.startEdit(community());
    page.checked.set('Sample list of 25 December');
    f.detectChanges();
    api.editCommunity.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale'));
    api.communities.mockResolvedValue({ items: [community({ version: 2, name: 'Renamed in another tab (sample)' })], next_cursor: null });
    button('Save changes').click();
    await until(
      () => page.editing()?.version === 2 && !button('Save changes').disabled,
      () => f.detectChanges(),
    );
    f.detectChanges();
    expect(text()).toContain('Someone else saved this audience first, so yours isn’t saved yet.');
    api.editCommunity.mockResolvedValueOnce(community({ version: 3 }));
    button('Save changes').click();
    await until(
      () => api.editCommunity.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(api.editCommunity.mock.calls[1][1]).toMatchObject({
      expected_version: 2,
      data: { name: 'Renamed in another tab (sample)', provenance: { source: 'Sample list of 25 December' } },
    });
  });

  it('says so, and loads nothing, without Manage advisory targeting', async () => {
    const { f, api, text } = setup(['View', 'Edit advisory']);
    f.detectChanges();
    expect(text()).toContain('Audiences are not in your access');
    expect(api.communities).not.toHaveBeenCalled();
  });
});

describe('Advisory audiences (FE-24), sample-data build', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('a new audience and its residents are kept, and the sample composer offers it at once', async () => {
    const access = TestBed.inject(AccessService);
    access.signIn('sa');
    const store = TestBed.inject(SampleAudiences);
    expect(canManageAudiences(access.current(), 'local')).toBe(true);
    const tawad = (await store.context()).barangays.find((b) => b.name === 'Tawad')!;
    const made = await store.createCommunity({
      client_uuid: crypto.randomUUID(),
      data: {
        office_id: 'sample-mdrrmo',
        barangay_id: tawad.id,
        name: 'Tawad creekside households (sample)',
        provenance: { source: 'Sample list', checked_at: new Date().toISOString(), expires_at: later },
        active: true,
      },
    });
    const two = TestBed.inject(ResidentStore)
      .everyone()
      .filter((r) => r.barangay === 'Tawad' && !r.blocked)
      .slice(0, 2);
    expect(two.length).toBe(2);
    const found = { items: (await Promise.all(two.map((r) => store.candidates(made.id, r.name)))).map((x) => x.items[0]) };
    expect(found.items.map((r) => r.display_name)).toEqual(two.map((r) => r.name));
    for (const r of found.items)
      await store.setMember(made.id, r.user_id, {
        client_uuid: crypto.randomUUID(),
        expected_version: r.membership?.version ?? 0,
        provenance: made.provenance,
        active: true,
      });
    expect((await store.members(made.id)).total).toBe(2);
    expect((await store.communities()).items.find((c) => c.id === made.id)!.member_count).toBe(2);
    // One membership per audience and resident: the same resident again needs the version they now hold here.
    await expect(
      store.setMember(made.id, found.items[0].user_id, {
        client_uuid: crypto.randomUUID(),
        expected_version: 0,
        provenance: made.provenance,
        active: false,
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    // The sample composer lists it (scope applied) and accepts it as an advisory's audience.
    expect(communitiesFor(access.current(), store.affected()).some((c) => c.id === made.id)).toBe(true);
    const review = TestBed.inject(AlertReviewStore);
    review.known = () => store.affected();
    expect(communitiesFor(person(['View', 'Publish'], ['Bacolod']), store.affected()).some((c) => c.id === made.id)).toBe(false);
    // Kept across a reload (persist.ts).
    TestBed.resetTestingModule();
    TestBed.inject(AccessService).signIn('sa');
    expect((await TestBed.inject(SampleAudiences).communities()).items.some((c) => c.id === made.id)).toBe(true);
  });

  it('a resident can be in two audiences; removing them from one keeps the other (FE-28)', async () => {
    TestBed.inject(AccessService).signIn('sa');
    const store = TestBed.inject(SampleAudiences);
    const tawad = (await store.context()).barangays.find((b) => b.name === 'Tawad')!;
    const make = (name: string) =>
      store.createCommunity({
        client_uuid: crypto.randomUUID(),
        data: {
          office_id: 'sample-mdrrmo',
          barangay_id: tawad.id,
          name,
          provenance: { source: 'Sample list', checked_at: new Date().toISOString(), expires_at: later },
          active: true,
        },
      });
    const creek = await make('Tawad creekside (sample)');
    const school = await make('Tawad school zone (sample)');
    const r = TestBed.inject(ResidentStore)
      .everyone()
      .find((x) => x.barangay === 'Tawad' && !x.blocked)!;
    const add = (id: string, version: number, active = true) =>
      store.setMember(id, r.id, { client_uuid: crypto.randomUUID(), expected_version: version, provenance: creek.provenance, active });
    await add(creek.id, 0);
    await add(school.id, 0);
    expect((await store.members(creek.id)).total).toBe(1);
    expect((await store.members(school.id)).total).toBe(1);
    const found = (await store.candidates(school.id, r.name)).items.find((x) => x.user_id === r.id)!;
    expect(found.membership).toMatchObject({ community_id: school.id, version: 1, active: true });
    expect(found.memberships.map((m) => m.community_name)).toEqual(['Tawad creekside (sample)', 'Tawad school zone (sample)']);
    await add(school.id, 1, false);
    expect((await store.members(school.id)).total).toBe(0);
    expect((await store.members(creek.id)).total).toBe(1);
    expect((await store.candidates(creek.id, r.name)).items.find((x) => x.user_id === r.id)!.memberships.map((m) => m.active)).toEqual([
      true,
      false,
    ]);
  });

  it('a resident search needs at least two letters', async () => {
    const access = TestBed.inject(AccessService);
    access.signIn('sa');
    const store = TestBed.inject(SampleAudiences);
    await expect(store.members('exercise-tawad-a')).resolves.toBeTruthy();
    await expect(store.candidates('exercise-tawad-a', 'x')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
