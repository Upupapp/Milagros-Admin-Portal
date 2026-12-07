import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CentreTeams, DisastersApi } from '../../core/disasters-api';
import { CentreTeamsPage } from './centre-teams';

// Sakuna step 4 (Kim, 19 Nov 2026): a disaster's evacuation centre teams. Sample staff and centres only.
const person = (items: Record<string, string[]>): Person => ({
  id: 'staff-person',
  name: 'Sample MDRRMO head',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: Object.keys(items).map((s) =>
        s
          .toLowerCase()
          .replace(/&/g, 'and')
          .replace(/[^a-z0-9]+/g, '-'),
      ),
      items,
    },
  },
});
const teams = (canAssign = true): CentreTeams => ({
  disaster: { id: 'd1', name: 'Sample typhoon', state: 'active' },
  can_assign: canAssign,
  centres: [
    {
      centre: { id: 'c1', name: 'Sample Center: Bacolod', barangay: 'Bacolod', status: 'Open' },
      team: {
        id: 't1',
        version: 2,
        updated_at: '2026-11-19T02:00:00Z',
        members: [
          { kind: 'staff', person_id: 'lead', role: 'leader', name: 'Sample Leader', title: 'MDRRMO head' },
          { kind: 'staff', person_id: 'm1', role: 'member', name: 'Sample Member', title: 'MDRRMO staff' },
        ],
      },
    },
    { centre: { id: 'c2', name: 'Sample Center: Tawad', barangay: 'Tawad', status: 'Standby' }, team: null },
  ],
  staff: canAssign
    ? [
        { person_id: 'lead', name: 'Sample Leader', title: 'MDRRMO head' },
        { person_id: 'm1', name: 'Sample Member', title: 'MDRRMO staff' },
        { person_id: 'm2', name: 'Sample Officer', title: 'MSWDO staff' },
      ]
    : [],
});

async function setup(opts: { who?: Person; data?: CentreTeams } = {}) {
  const who = opts.who ?? person({ 'Reports & executive': ['View', 'Manage disasters'] });
  const api = {
    teams: vi.fn().mockResolvedValue(opts.data ?? teams()),
    teamHistory: vi.fn().mockResolvedValue({
      items: [{ id: 'h1', recorded_at: '2026-11-19T02:00:00Z', by: 'Sample Leader', before: [], after: teams().centres[0]!.team!.members }],
    }),
    setTeam: vi.fn().mockResolvedValue({ id: 't2', version: 1, updated_at: '', members: [] }),
    exportTeams: vi.fn().mockResolvedValue({
      blob: new Blob(['x']),
      headers: new Headers({ 'content-disposition': 'attachment; filename="centre-teams-sample.csv"' }),
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/disasters/:id/teams', component: CentreTeamsPage }]),
      {
        provide: AccessService,
        useValue: {
          current: signal(who),
          signedIn: signal({ id: who.id }),
          viewingAs: signal(null),
          scopeFilter: signal(null),
          mode: 'api',
        },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: DisastersApi, useValue: api },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/sakuna/disasters/d1/teams', CentreTeamsPage);
  await new Promise((r) => setTimeout(r));
  const el = () => {
    harness.fixture.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  };
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  return { api, el, text };
}

describe('Sakuna step 4: center teams', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists each center with its team, opens the first, and shows its history', async () => {
    const s = await setup();
    expect(Array.from(s.el().querySelectorAll('.clist .tag')).map((t) => t.textContent!.trim())).toEqual(['Team 2 of 5', 'No team yet']);
    expect(s.text()).toContain('1 of 2 have a team');
    expect(s.el().querySelector<HTMLSelectElement>('#ct-slot-0')!.value).toBe('lead');
    expect(s.el().querySelector<HTMLSelectElement>('#ct-slot-1')!.value).toBe('m1');
    expect(s.text()).toContain('Sample Leader: set the team: Sample Leader (leader), Sample Member');
  });

  it('assigns a new center with a leader first, and keeps an officer from being on two centers', async () => {
    const s = await setup();
    (s.el().querySelectorAll('.clist button')[1] as HTMLButtonElement).click();
    const save = () => Array.from(s.el().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save team')!;
    expect(s.text()).toContain('Choose the team leader first.');
    const lead = s.el().querySelector<HTMLSelectElement>('#ct-slot-0')!;
    const taken = Array.from(lead.options).find((o) => o.value === 'm1')!;
    expect(taken.disabled).toBe(true);
    expect(taken.textContent).toContain('(at Sample Center: Bacolod)');
    const member = s.el().querySelector<HTMLSelectElement>('#ct-slot-1')!;
    member.value = 'm2';
    member.dispatchEvent(new Event('change'));
    expect(s.text()).toContain('Choose a team leader. Every team needs one.');
    expect(save().disabled).toBe(true);
    member.value = '';
    member.dispatchEvent(new Event('change'));
    lead.value = 'm2';
    lead.dispatchEvent(new Event('change'));
    s.el();
    expect(save().disabled).toBe(false);
    save().click();
    await new Promise((r) => setTimeout(r));
    expect(s.api.setTeam).toHaveBeenCalledWith('d1', 'c2', { expected_version: 0, members: [{ person_id: 'm2', role: 'leader' }] });
    expect(s.text()).toContain('Team saved for Sample Center: Tawad.');
  });

  it('shows the team read-only to those who cannot assign, and exports the personnel report', async () => {
    const s = await setup({ who: person({ 'Incident reports': ['View'] }), data: teams(false) });
    expect(s.el().querySelector('#ct-slot-0')).toBeNull();
    expect(Array.from(s.el().querySelectorAll('.members li')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Team leaderSample Leader · MDRRMO head',
      'MemberSample Member · MDRRMO staff',
    ]);
    expect(s.text()).toContain('Staff who manage disasters assign the teams.');
    const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Array.from(s.el().querySelectorAll('button'))
      .find((b) => b.textContent?.includes('Export personnel report'))!
      .click();
    await new Promise((r) => setTimeout(r));
    expect(s.api.exportTeams).toHaveBeenCalledWith('d1');
    expect(url).toHaveBeenCalled();
    expect(s.text()).toContain('Downloaded centre-teams-sample.csv.');
  });
});
