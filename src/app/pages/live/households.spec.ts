import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { Toasts } from '../../core/toast';
import { RegistryApi } from '../../core/registry-api';
import { HouseholdDetail, HouseholdRow, ResidentsApi } from '../../core/residents-api';
import { until } from '../../../testing/until';
import { LiveHouseholds } from './households';

const person = (actions: string[], subs = ['households']): Person => ({
  id: 'staff-a',
  name: 'Synthetic staff',
  role: 'Descriptive title',
  superAdmin: false,
  scope: ['Tawad', 'Bacolod'],
  tabs: { residents: { subs, items: { Households: actions } } },
});
const row = (id: string, family: string, head: string, barangay: string, members: number): HouseholdRow => ({
  id,
  family_name: family,
  head_name: head,
  resident_no: 'SYN-' + id,
  barangay,
  members,
  updated_at: '2026-11-20T00:00:00Z',
});
const detail = (id: string, family: string, head: string, barangay: string): HouseholdDetail => ({
  id,
  barangay,
  address: 'Sample address',
  purok: 'Purok 1',
  head: { account_id: 'acct-' + id, resident_no: 'SYN-' + id, name: head },
  info: {},
  families: [
    {
      id: 'fam-' + id,
      family_name: family,
      head_name: head,
      members: [
        {
          id: 'mem-' + id,
          full_name: 'Sample Child ' + family,
          relationship_to_head: 'Son',
          sex: null,
          age: 9,
          occupation: 'Student',
          linked_account_id: null,
          version: 1,
        },
      ],
    },
  ],
  other_families: [],
  counts: { families: 1, residents: 2 },
  updated_at: '2026-11-20T00:00:00Z',
  version: 1,
});
const ROWS = [row('h1', 'Villanueva', 'Sample Head Villanueva', 'Tawad', 2), row('h2', 'Manalo', 'Sample Head Manalo', 'Bacolod', 2)];
const DETAILS: Record<string, HouseholdDetail> = {
  h1: detail('h1', 'Villanueva', 'Sample Head Villanueva', 'Tawad'),
  h2: detail('h2', 'Manalo', 'Sample Head Manalo', 'Bacolod'),
};

function setup(me: Person) {
  const api = {
    households: vi.fn().mockResolvedValue({ items: ROWS, total: 2, next_cursor: null }),
    household: vi.fn(async (id: string) => structuredClone(DETAILS[id])),
    // Refused, not failed: a head who can't be read would add "Try again" to the panel.
    resident: vi.fn().mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'not needed')),
    addMember: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [LiveHouseholds],
    providers: [
      provideRouter([]),
      { provide: ResidentsApi, useValue: api },
      { provide: RegistryApi, useValue: { exportList: vi.fn() } },
      { provide: AccessService, useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL') } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveHouseholds);
  const el = fixture.nativeElement as HTMLElement;
  const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
  const cards = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.cards .pick'));
  const panelText = () => el.querySelector('.panel')?.textContent?.replace(/\s+/g, ' ') ?? '';
  return { fixture, el, api, settle, cards, panelText };
}

describe('Households as a split page', () => {
  it('selects the first household, and a clicked card opens its household in the panel', async () => {
    const s = setup(person(['View', 'Edit', 'Export'], ['households', 'resident-registry']));
    await s.settle(() => s.panelText().includes('Villanueva household'));
    expect(s.cards().map((c) => c.getAttribute('aria-current'))).toEqual(['true', 'false']);
    expect(s.cards()[1].textContent).toContain('Head Sample Head Manalo · Brgy. Bacolod');
    // The head's initials, then how many more people live there; the rows have no validation field to tag.
    expect(Array.from(s.cards()[0].querySelectorAll('.dot')).map((d) => d.textContent!.trim())).toEqual(['SV', '+1']);
    expect(s.el.textContent).not.toContain('Needs validation');
    // Owner (11 Dec 2026): no heading row, and Export is in the banner. Owner (21 Dec 2026): no household count beside the filters.
    expect(s.el.querySelector('.slim')).toBeNull();
    expect(s.el.querySelector('.lhead .count')).toBeNull();
    expect(Array.from(s.el.querySelectorAll('.banner .btn')).map((b) => b.textContent!.trim())).toEqual(['Export CSV', 'Export PDF']);
    s.cards()[1].click();
    await s.settle(() => s.panelText().includes('Manalo household'));
    expect(s.cards().map((c) => c.getAttribute('aria-current'))).toEqual(['false', 'true']);
    expect(s.panelText()).not.toContain('Villanueva household');
    expect(s.api.household).toHaveBeenLastCalledWith('h2');
    const actions = Array.from(s.el.querySelectorAll('.panel-head .btn')).map((b) => b.textContent!.trim());
    expect(actions).toEqual(['Add a member', 'Edit the household', 'Open the head of household']);
    expect(s.el.querySelector('.panel-head a.btn')!.getAttribute('href')).toBe('/residents/resident/acct-h2');
    expect(s.el.querySelector('.panel-head a.link')!.getAttribute('href')).toBe('/residents/household/h2');
    // 2 Jan 2027: combining two households needs room for the names, so this link opens the full page with that card.
    const links = Array.from(s.el.querySelectorAll('.panel-head a.link')).map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(links).toEqual([
      ['Open the full household page', '/residents/household/h2'],
      ['Combine with another household', '/residents/household/h2?combine=1'],
    ]);
    const member = s.el.querySelector('.panel tbody tr:last-child')!;
    expect(member.textContent).toContain('Sample Child Manalo');
    expect(Array.from(member.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual(['Edit', 'Remove']);
    // Add a member opens the household page's own form in the panel.
    (s.el.querySelector('.panel-head button.primary') as HTMLButtonElement).click();
    s.fixture.detectChanges();
    expect(s.el.querySelector('.panel form.mform h3')!.textContent).toBe('Add a member');
  });

  it('asks before a half-filled member form goes, and says what is still missing', async () => {
    const s = setup(person(['View', 'Edit']));
    await s.settle(() => s.panelText().includes('Villanueva household') && !!s.el.querySelector('.panel-head button.primary:enabled'));
    s.el.querySelector<HTMLButtonElement>('.panel-head button.primary')!.click();
    s.fixture.detectChanges();
    expect(s.panelText()).toContain('Still needed: full name, how they registered and relationship to the head.');
    const name = s.el.querySelector<HTMLInputElement>('.panel form.mform input:not([placeholder])')!;
    name.value = 'Sample New Member';
    name.dispatchEvent(new Event('input'));
    s.fixture.detectChanges();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    s.cards()[1].click();
    s.fixture.detectChanges();
    expect(ask).toHaveBeenCalledWith('This isn’t saved yet. Leave it and discard what you entered?');
    expect(s.cards()[0].getAttribute('aria-current')).toBe('true');
    ask.mockReturnValue(true);
    s.cards()[1].click();
    await s.settle(() => s.panelText().includes('Manalo household'));
    ask.mockRestore();
  });

  it('names the member whose name was typed, as the card shows only the head (2 Jan 2027)', async () => {
    const s = setup(person(['View']));
    s.api.households.mockResolvedValue({
      items: [{ ...ROWS[0], found_member: 'Sample Member Villanueva' }, ROWS[1]],
      total: 2,
      next_cursor: null,
    });
    await s.settle(() => s.cards().length === 2 && s.cards()[0].textContent!.includes('lives here'));
    expect(s.cards()[0].textContent).toContain('Sample Member Villanueva lives here');
    expect(s.cards()[1].textContent).not.toContain('lives here');
  });

  it('Remove asks first when a form is half filled, and keeps what was typed on No (2 Jan 2027)', async () => {
    const s = setup(person(['View', 'Edit']));
    await s.settle(() => s.panelText().includes('Villanueva household') && !!s.el.querySelector('.panel-head button.primary:enabled'));
    s.el.querySelector<HTMLButtonElement>('.panel-head button.primary')!.click();
    s.fixture.detectChanges();
    const name = s.el.querySelector<HTMLInputElement>('.panel form.mform input:not([placeholder])')!;
    name.value = 'Sample New Member';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    s.fixture.detectChanges();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const remove = () =>
      Array.from(s.el.querySelectorAll<HTMLButtonElement>('.panel button')).find((b) => b.textContent!.trim() === 'Remove')!;
    remove().click();
    s.fixture.detectChanges();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(s.el.querySelector<HTMLInputElement>('.panel form.mform input:not([placeholder])')!.value).toBe('Sample New Member');
    expect(s.el.querySelector('[role="alertdialog"]')).toBeNull();
    ask.mockReturnValue(true);
    remove().click();
    await s.settle(() => !!s.el.querySelector('[role="alertdialog"]'));
    ask.mockRestore();
  });

  /** Opens "Add a member" in the panel, fills it in and presses "Add the member". */
  function addMember(s: ReturnType<typeof setup>) {
    s.el.querySelector<HTMLButtonElement>('.panel-head button.primary')!.click();
    s.fixture.detectChanges();
    const form = s.el.querySelector('.panel form.mform')!;
    const field = (label: string) => Array.from(form.querySelectorAll('label')).find((l) => l.textContent!.startsWith(label))!;
    const name = field('Full name').querySelector('input')!;
    name.value = 'Sample New Member';
    name.dispatchEvent(new Event('input'));
    const rel = field('Relationship').querySelector('select')!;
    rel.value = 'Sibling';
    rel.dispatchEvent(new Event('change'));
    form.querySelector<HTMLInputElement>('input[value="walk_in"]')!.dispatchEvent(new Event('change'));
    s.fixture.detectChanges();
    Array.from(form.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Add the member')!
      .click();
  }

  it('says how a save ended when another household was chosen before the answer came (26 Dec 2026)', async () => {
    const s = setup(person(['View', 'Edit']));
    const said = () =>
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text)
        .join(' ');
    let refuse!: (e: unknown) => void;
    s.api.addMember.mockImplementation(() => new Promise((_ok, no) => (refuse = no)));
    await s.settle(() => s.panelText().includes('Villanueva household'));
    addMember(s);
    s.cards()[1].click();
    await s.settle(() => s.panelText().includes('Manalo household'));
    refuse(new ApiError(409, 'MEMBER_EXISTS', 'already listed'));
    await s.settle(() => said().includes('Villanueva household: your change was not saved.'));
    expect(said()).toContain('already listed in this family');
    // Not on the household now shown: it had no change.
    expect(s.panelText()).not.toContain('already listed in this family');
    // A lost answer is never called "not saved".
    s.cards()[0].click();
    await s.settle(() => s.panelText().includes('Villanueva household') && !!s.el.querySelector('.panel-head button.primary:enabled'));
    addMember(s);
    s.cards()[1].click();
    await s.settle(() => s.panelText().includes('Manalo household'));
    refuse(new ApiError(0, 'NETWORK', 'lost'));
    await s.settle(() => said().includes('Villanueva household: we don’t know if your change was saved.'));
    // The same when the page itself was left.
    await s.settle(() => !!s.el.querySelector('.panel-head button.primary:enabled'));
    addMember(s);
    s.fixture.destroy();
    refuse(new ApiError(409, 'MEMBER_LIMIT', 'full'));
    await vi.waitFor(() => expect(said()).toContain('Manalo household: your change was not saved. A family can list up to 30 members.'));
  });

  it('brings the form to add a member into view: it opens under the members (26 Dec 2026)', async () => {
    const seen: string[] = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      // The whole form is brought into view, not only its title: on a phone the title alone came to the lower edge.
      seen.push(this.querySelector('#mf-h') ? 'mf-h' : this.id);
    };
    try {
      const s = setup(person(['View', 'Edit']));
      await s.settle(() => s.panelText().includes('Villanueva household') && !!s.el.querySelector('.panel-head button.primary:enabled'));
      s.el.querySelector<HTMLButtonElement>('.panel-head button.primary')!.click();
      await s.settle(() => seen.includes('mf-h'));
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('a save refused because the household was combined meanwhile links to where these people are now (2 Jan 2027)', async () => {
    const s = setup(person(['View', 'Edit']));
    const message = 'The Villanueva household was already combined with the Reyes household. Open that household to make the change there.';
    s.api.addMember.mockRejectedValueOnce(new ApiError(409, 'HOUSEHOLD_COMBINED', message, { household_id: 'h9', family_id: 'f9' }));
    await s.settle(() => s.panelText().includes('Villanueva household') && !!s.el.querySelector('.panel-head button.primary:enabled'));
    addMember(s);
    await s.settle(() => s.panelText().includes(message));
    const link = s.el.querySelector('.panel .note[role="alert"] a')!;
    expect([link.textContent, link.getAttribute('href')]).toEqual(['Open that household', '/residents/household/h9']);
    // The form stays, so what was typed can be copied.
    expect(s.el.querySelector('.panel form.mform')).not.toBeNull();
  });

  it('on a phone each member is a card:the shared card table, every value with its label, the buttons in the card (live check, 26 Dec 2026)', async () => {
    const s = setup(person(['View', 'Edit'], ['households', 'resident-registry']));
    await s.settle(() => s.panelText().includes('Villanueva household'));
    const table = s.el.querySelector('.panel .mem table')!;
    expect(table.classList.contains('as-cards')).toBe(true);
    // No width on the table itself: it would slide sideways in a narrow box.
    expect(table.getAttribute('style')).toBeNull();
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows)
      expect(Array.from(row.querySelectorAll('td')).map((td) => td.getAttribute('data-label'))).toEqual([
        'Member',
        'Relationship',
        'Age',
        'Occupation',
        '',
      ]);
    // The words over the columns are the same, and the last cell holds the buttons.
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent!.trim())).toEqual([
      'Member',
      'Relationship',
      'Age',
      'Occupation',
      'Actions',
    ]);
    const acts = rows.at(-1)!.querySelector('td.act')!;
    expect(Array.from(acts.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual(['Edit', 'Remove']);
    expect(acts.getAttribute('style')).toBeNull();
  });

  it('shows only what the person may open: no edits without Edit, no head link without the registry, no export without Export', async () => {
    const s = setup(person(['View']));
    await s.settle(() => s.panelText().includes('Villanueva household'));
    expect(Array.from(s.el.querySelectorAll('.panel-head .btn'))).toHaveLength(0);
    expect(s.panelText()).toContain('You can read this household, but not change it. Who can correct it: the Super Admin.');
    expect(s.el.querySelectorAll('.panel tbody button, .panel tbody a')).toHaveLength(0);
    expect(s.el.querySelector('.banner .btn')).toBeNull();
    // The full household page is under the same sub function, so its link stays.
    expect(s.el.querySelector('.panel-head a.link')!.getAttribute('href')).toBe('/residents/household/h1');
    // Combining changes two households, so it needs Edit.
    expect(s.el.querySelectorAll('.panel-head a.link')).toHaveLength(1);
  });
});
