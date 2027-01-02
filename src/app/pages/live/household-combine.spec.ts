import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiError } from '../../core/api-client';
import {
  CombineHome,
  CombineJoining,
  CombinePreview,
  CombineWrite,
  HouseholdDetail,
  HouseholdRow,
  Page,
  ResidentsApi,
} from '../../core/residents-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { CombineDone, HouseholdCombine, calledHome, homeName } from './household-combine';

/** Sample people only: the Santos household (open on the page) and the Cruz household. */
const SANTOS: CombineHome = {
  id: 'h1',
  family_name: 'Santos',
  head: {
    account_id: 'acct-pedro',
    name: 'Pedro Santos',
    resident_no: 'MM-RES-2024-9001',
    uses_app: true,
    verified: true,
    available: true,
  },
  barangay: 'Tawad',
  purok: 'Purok 2',
  address: 'Purok 2, Barangay Tawad, Milagros, Masbate',
  people: 2,
};
const CRUZ: CombineHome = {
  id: 'h2',
  family_name: 'Cruz Family',
  head: {
    account_id: 'acct-maria',
    name: 'Maria Cruz',
    resident_no: 'MM-RES-2024-9113',
    uses_app: true,
    verified: false,
    available: true,
  },
  barangay: 'Tawad',
  purok: 'Purok 4',
  address: null,
  people: 2,
};
const HOME: HouseholdDetail = {
  id: 'h1',
  barangay: 'Tawad',
  address: SANTOS.address!,
  purok: 'Purok 2',
  head: { account_id: 'acct-pedro', resident_no: 'MM-RES-2024-9001', name: 'Pedro Santos' },
  info: {},
  families: [{ id: 'f1', family_name: 'Santos', head_name: 'Pedro Santos', members: [] }],
  other_families: [],
  counts: { families: 1, residents: 2 },
  updated_at: '2026-12-20T00:00:00Z',
  version: 3,
};
const ROW: HouseholdRow = {
  id: 'h2',
  family_name: 'Cruz Family',
  head_name: 'Maria Cruz',
  resident_no: 'MM-RES-2024-9113',
  barangay: 'Tawad',
  members: 2,
  updated_at: '2026-12-20T00:00:00Z',
};
const AFTER: HouseholdDetail = { ...HOME, counts: { families: 1, residents: 4 }, version: 4 };

const joining = (
  person: string,
  name: string,
  age: number | null,
  was: string | null,
  more: Partial<CombineJoining> = {},
): CombineJoining => ({
  person,
  name,
  age,
  sex: null,
  relationship_now: was,
  state: null,
  already_listed: false,
  match: null,
  ...more,
});
/** What the server answers for one head: that household stays, the people of the other one join. */
function preview(head = 'acct-pedro', more: Partial<CombinePreview> = {}): CombinePreview {
  const pedro = head === 'acct-pedro';
  return {
    households: [SANTOS, CRUZ],
    head,
    staying_id: pedro ? 'h1' : 'h2',
    staying: pedro
      ? [
          { id: 'x1', name: 'Pedro Santos', relationship: 'Head', state: null },
          { id: 'x2', name: 'Liza Santos', relationship: 'Spouse', state: null },
        ]
      : [
          { id: 'y1', name: 'Maria Cruz', relationship: 'Head', state: null },
          { id: 'm1', name: 'Ana Cruz', relationship: 'Daughter', state: null },
        ],
    joining: pedro
      ? [joining('head', 'Maria Cruz', 41, null), joining('m1', 'Ana Cruz', 12, 'Daughter')]
      : [joining('head', 'Pedro Santos', 45, null), joining('x2', 'Liza Santos', 44, 'Spouse')],
    named_only: [],
    people_after: 4,
    blocks: [],
    warnings: [],
    seen: 's1',
    ...more,
  };
}

function setup(answer: (head?: string) => CombinePreview = (head) => preview(head)) {
  const api = {
    households: vi.fn(async (_q: unknown): Promise<Page<HouseholdRow>> => ({ items: [ROW], total: 1, next_cursor: null })),
    combinePreview: vi.fn(async (_id: string, _other: string, head?: string): Promise<CombinePreview> => answer(head)),
    combine: vi.fn(async (_id: string, _body: CombineWrite): Promise<HouseholdDetail> => AFTER),
    household: vi.fn(async (_id: string): Promise<HouseholdDetail> => HOME),
  };
  TestBed.configureTestingModule({
    imports: [HouseholdCombine],
    providers: [provideRouter([]), { provide: ResidentsApi, useValue: api }],
  });
  const f = TestBed.createComponent(HouseholdCombine);
  f.componentRef.setInput('home', HOME);
  f.detectChanges();
  const done: CombineDone[] = [],
    closed: boolean[] = [];
  f.componentInstance.done.subscribe((d) => done.push(d));
  f.componentInstance.closed.subscribe((again) => closed.push(again));
  const el = f.nativeElement as HTMLElement;
  const text = () => (el.textContent ?? '').replace(/\s+/g, ' ');
  const button = (name: string) =>
    [...el.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === name) ?? null;
  const settle = (ready: () => boolean) => until(ready, () => f.detectChanges());
  const press = (name: string) => {
    const b = button(name);
    if (!b) throw new Error('No button "' + name + '" in: ' + text());
    b.click();
    f.detectChanges();
  };
  const type = (words: string) => {
    const box = el.querySelector<HTMLInputElement>('input[name="hcb-q"]')!;
    box.value = words;
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
  };
  /** Ticks a radio button or a box, as a click does. */
  const tick = (selector: string) => {
    el.querySelector<HTMLInputElement>(selector)!.click();
    f.detectChanges();
  };
  const selects = () => [...el.querySelectorAll<HTMLSelectElement>('.cmb-names select')];
  const relate = (i: number, value: string) => {
    selects()[i].value = value;
    selects()[i].dispatchEvent(new Event('change'));
    f.detectChanges();
  };
  /** Finds the Cruz household, chooses it and waits for the names. */
  const choose = async () => {
    type('cruz');
    press('Find');
    await settle(() => !!button('Choose the Cruz household, head Maria Cruz'));
    press('Choose the Cruz household, head Maria Cruz');
    await settle(() => !text().includes('Reading'));
  };
  const save = () => {
    press('Combine the households');
    press('Combine');
  };
  return { f, el, api, done, closed, text, button, settle, press, type, tick, selects, relate, choose, save };
}

describe('Combine two households into one: finding the other one (testers, 2 Jan 2027)', () => {
  it('searches this barangay by family, head or resident number, and leaves the open household out', async () => {
    const s = setup();
    expect(s.button('Find')!.disabled).toBe(true);
    s.api.households.mockResolvedValueOnce({ items: [{ ...ROW, id: 'h1', family_name: 'Santos' }, ROW], total: 2, next_cursor: null });
    s.type('cruz');
    s.press('Find');
    await s.settle(() => !!s.button('Choose the Cruz household, head Maria Cruz'));
    expect(s.api.households).toHaveBeenCalledWith({ q: 'cruz', barangay: 'Tawad', limit: 21 });
    expect(s.el.querySelectorAll('.cmb-hits > li')).toHaveLength(1);
    expect(s.el.querySelector('.cmb-hits > li')!.textContent!.replace(/\s+/g, ' ')).toContain(
      'Head Maria Cruz · MM-RES-2024-9113 · 2 people',
    );
    // Nothing was chosen yet, so leaving doesn't ask.
    expect(s.f.componentInstance.work()).toBe('');
    s.press('Cancel');
    expect(s.closed).toEqual([false]);
  });

  it('says it when nobody matches, when only the open household does, and when there are more than 20', async () => {
    const s = setup();
    s.api.households.mockResolvedValueOnce({ items: [], total: 0, next_cursor: null });
    s.type('reyes');
    s.press('Find');
    await s.settle(() => s.text().includes('No household matches in Barangay Tawad.'));
    expect(s.text()).toContain('has to be moved here first, by somebody whose access covers all barangays');
    s.api.households.mockResolvedValueOnce({ items: [{ ...ROW, id: 'h1' }], total: 1, next_cursor: null });
    s.press('Find');
    await s.settle(() => s.text().includes('Only the household you have open matches. Type the name of the other family.'));
    s.api.households.mockResolvedValueOnce({
      items: Array.from({ length: 21 }, (_, i) => ({ ...ROW, id: 'r' + i })),
      total: 40,
      next_cursor: 'more',
    });
    s.press('Find');
    await s.settle(() => s.text().includes('Showing the first 20. Type more of the name.'));
    expect(s.el.querySelectorAll('.cmb-hits > li')).toHaveLength(20);
  });

  it('a search that failed never reads as "nobody matches", and can be tried again', async () => {
    const s = setup();
    s.api.households.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    s.type('cruz');
    s.press('Find');
    await s.settle(() => s.text().includes('The households couldn’t be read.'));
    expect(s.text()).not.toContain('No household matches');
    s.press('Try again');
    await s.settle(() => !!s.button('Choose the Cruz household, head Maria Cruz'));
    expect(s.text()).not.toContain('couldn’t be read');
  });

  it('after Choose the reader is at the top of the card: the list goes away, and its last row can be far below the next step', async () => {
    const s = setup();
    const atTop = () => document.activeElement?.id === 'hcb-h';
    expect(atTop()).toBe(false);
    await s.choose();
    await s.settle(atTop);
    (document.activeElement as HTMLElement).blur();
    s.press('Choose another');
    await s.settle(atTop);
    expect(s.button('Find')).not.toBeNull();
  });
});

describe('Combine two households into one: the names and the save', () => {
  it('shows who stays and who joins, asks each relationship, asks once more, and hands over what was saved', async () => {
    const s = setup();
    await s.choose();
    expect(s.api.combinePreview.mock.calls).toEqual([['h1', 'h2', undefined]]);
    const heads = [...s.el.querySelectorAll('.cmb-head')].map((x) => x.textContent!.replace(/\s+/g, ' ').trim());
    expect(heads).toEqual([
      'Pedro Santosuses the app · verifiedHead of the Santos household now · 2 people',
      'Maria Cruzuses the appHead of the Cruz household now · 2 people',
    ]);
    expect(s.text()).toContain('The home of the head is kept: Purok 2, Barangay Tawad, Milagros, Masbate. The other address stays');
    expect(s.text()).toContain('Liza Santos · Spouse');
    expect(s.text()).toContain('Was: head of the Cruz household');
    expect(s.text()).toContain('Was: Daughter of Maria Cruz');
    // Nothing is filled in, so the button waits and says for what.
    const combine = () => s.button('Combine the households')!;
    expect([combine().disabled, combine().getAttribute('aria-describedby')]).toEqual([true, 'hcb-still']);
    expect(s.el.querySelector('#hcb-still')!.textContent).toBe('Still needed: the relationship of 2 people.');
    expect([...s.selects()[0].options].slice(0, 2).map((o) => o.textContent)).toEqual(['Choose one', 'Spouse']);
    expect(s.selects()[0].closest('label')!.textContent).toContain('Relationship to Pedro Santos*');
    s.relate(0, 'Sibling');
    expect(s.el.querySelector('#hcb-still')!.textContent).toBe('Still needed: the relationship of Ana Cruz.');
    s.relate(1, 'Other Relative');
    expect(s.el.querySelector('#hcb-still')).toBeNull();
    expect(s.text()).toContain('Together: 4 people in 1 household.');
    expect(s.f.componentInstance.work()).not.toBe('');

    s.press('Combine the households');
    expect(s.api.combine).not.toHaveBeenCalled();
    const box = s.el.querySelector('[role="alertdialog"]')!;
    expect(box.querySelector('h2')!.textContent).toBe('Combine the Cruz household with the Santos household?');
    expect([...box.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Pedro Santos is the head. Maria Cruz and Ana Cruz join, so 4 people are in one household.',
      'The Cruz household leaves the list. Its old records stay.',
      'In the app, Pedro Santos can then see and change these people. Maria Cruz no longer can. Both heads should agree to this.',
      'This can’t be undone with one button, so check the names first.',
    ]);
    s.press('Combine');
    await s.settle(() => s.done.length > 0);
    expect(s.api.combine.mock.calls).toEqual([
      [
        'h1',
        {
          other_id: 'h2',
          head_account_id: 'acct-pedro',
          seen: 's1',
          people: [
            { person: 'head', relationship_to_head: 'Sibling' },
            { person: 'm1', relationship_to_head: 'Other Relative' },
          ],
          remove_named: [],
        },
      ],
    ]);
    expect(s.done).toEqual([
      {
        home: AFTER,
        said: 'The Cruz household was combined with the Santos household. 4 people are in it now, and Pedro Santos is the head. Maria Cruz gets a notice in the app. Next: check their care needs once more.',
      },
    ]);
    expect(s.f.componentInstance.work()).toBe('');
  });

  it('the other head turns it around: the other home is kept, and what was chosen before is still there', async () => {
    const s = setup();
    await s.choose();
    s.relate(0, 'Sibling');
    s.tick('input[name="hcb-head"][value="acct-maria"]');
    await s.settle(() => s.text().includes('Was: head of the Santos household'));
    expect(s.api.combinePreview).toHaveBeenLastCalledWith('h1', 'h2', 'acct-maria');
    expect(s.text()).toContain('The home of the head is kept: Purok 4. The other address stays in the old record.');
    expect(s.selects().map((x) => x.value)).toEqual(['', '']);
    s.tick('input[name="hcb-head"][value="acct-pedro"]');
    await s.settle(() => s.text().includes('Was: head of the Cruz household'));
    await s.settle(() => s.selects()[0]?.value === 'Sibling');
    expect(s.selects()[1].value).toBe('');
  });

  it('names everything that stops it, offers the other head only when that works, and has no Combine button', async () => {
    const stop = [
      { code: 'COMBINE_INSIDE_CENTER', message: 'Ana Cruz is inside Tawad Gym. Combine the households after they check out.' },
      { code: 'COMBINE_RELIEF_OPEN', message: 'Maria Cruz has an open relief request. Finish or decline it first.' },
    ];
    let free = true;
    const s = setup((head) => preview(head, { blocks: head === 'acct-maria' && free ? [] : stop }));
    await s.choose();
    const box = () => s.el.querySelector('.cmb-box.stop')!;
    expect(box().querySelector('h3')!.textContent).toBe('This can’t be done yet');
    expect([...box().querySelectorAll('li')].map((x) => x.textContent!.trim())).toEqual([
      stop[0].message + ' Both families can be checked in as they are, so this can wait.',
      stop[1].message,
    ]);
    await s.settle(() => box().textContent!.includes('Or choose Maria Cruz as the head.'));
    expect(s.button('Combine the households')).toBeNull();
    expect(s.text()).not.toContain('Who will be together');
    free = false;
    const calls = s.api.combinePreview.mock.calls.length;
    s.press('Check again');
    await s.settle(() => s.api.combinePreview.mock.calls.length === calls + 2 && !s.text().includes('Reading'));
    expect(box().textContent).not.toContain('Or choose');
  });

  it('doesn’t repeat the other head when the reason names them already', async () => {
    const message = 'Pedro Santos is recorded as deceased. Choose Maria Cruz as the head.';
    const s = setup((head) => preview(head, { blocks: head === 'acct-maria' ? [] : [{ code: 'COMBINE_HEAD_UNAVAILABLE', message }] }));
    await s.choose();
    expect(s.text()).toContain(message);
    expect(s.text()).not.toContain('Or choose');
    expect(s.api.combinePreview).toHaveBeenCalledTimes(1);
  });

  it('a limit that only the save can see stays beside the button, with the server’s own words and the choices kept', async () => {
    const s = setup();
    await s.choose();
    s.relate(0, 'Sibling');
    s.relate(1, 'Other Relative');
    const message = 'Two people are named Ana Cruz. Add the date of birth of one of them first.';
    s.api.combine.mockRejectedValueOnce(new ApiError(409, 'MEMBER_EXISTS', message));
    s.save();
    await s.settle(() => s.text().includes('The households were not combined. ' + message));
    expect(s.selects().map((x) => x.value)).toEqual(['Sibling', 'Other Relative']);
  });

  it('doesn’t name the other head a second time when the reason says to choose them (the account is being closed)', async () => {
    const message = 'Pedro Santos has asked to close the account. Choose the other head, or settle that request first.';
    const s = setup((head) => preview(head, { blocks: head === 'acct-maria' ? [] : [{ code: 'COMBINE_HEAD_LEAVING', message }] }));
    await s.choose();
    expect(s.text()).toContain(message);
    expect(s.text()).not.toContain('Or choose');
  });

  it('a head who died stays listed: nobody asks them to agree, no notice is promised, and the number says "listed"', async () => {
    const s = setup((head) =>
      preview(head ?? 'acct-maria', {
        households: [{ ...SANTOS, head: { ...SANTOS.head, available: false } }, CRUZ],
        joining: [joining('head', 'Pedro Santos', 45, null, { state: 'deceased' }), joining('x2', 'Liza Santos', 44, 'Spouse')],
      }),
    );
    s.api.combine.mockResolvedValueOnce({ ...AFTER, id: 'h2', head: { account_id: 'acct-maria', resident_no: 'x', name: 'Maria Cruz' } });
    await s.choose();
    expect(s.text()).toContain('Together: 4 people listed in 1 household.');
    s.relate(0, 'Other Relative');
    s.relate(1, 'Sibling');
    s.press('Combine the households');
    expect([...s.el.querySelectorAll('[role="alertdialog"] p')].map((p) => p.textContent)).toEqual([
      'Maria Cruz is the head. Liza Santos joins, so 4 people are listed in one household.',
      'Pedro Santos stays listed as deceased.',
      'The Santos household leaves the list. Its old records stay.',
      'In the app, Maria Cruz can then see and change these people.',
      'This can’t be undone with one button, so check the names first.',
    ]);
    s.press('Combine');
    await s.settle(() => s.done.length > 0);
    expect(s.done[0].said).toBe(
      'The Santos household was combined with the Cruz household. 4 people are listed in it now, and Maria Cruz is the head. Next: check their care needs once more.',
    );
  });

  it('a head whose own account is closed still agrees, but gets no notice in the app', async () => {
    const s = setup((head) =>
      preview(head, {
        households: [SANTOS, { ...CRUZ, head: { ...CRUZ.head, available: false } }],
        joining: [joining('m1', 'Ana Cruz', 12, 'Daughter')],
      }),
    );
    await s.choose();
    s.relate(0, 'Other Relative');
    s.press('Combine the households');
    const asked = s.el.querySelector('[role="alertdialog"]')!.textContent!;
    expect(asked).toContain('Both heads should agree to this.');
    expect(asked).not.toContain('no longer can');
    s.press('Combine');
    await s.settle(() => s.done.length > 0);
    expect(s.done[0].said).not.toContain('notice');
  });

  it('shows what to know beside it, without stopping', async () => {
    const note = { code: 'DIFFERENT_PUROK', message: 'The two homes are in different puroks.' };
    const s = setup((head) => preview(head, { warnings: [note] }));
    await s.choose();
    expect(s.text()).toContain('What to know');
    expect(s.text()).toContain(note.message);
    expect(s.button('Combine the households')).not.toBeNull();
  });

  it('somebody listed in both is counted once and not asked about', async () => {
    const s = setup((head) =>
      preview(head, {
        joining: [
          joining('head', 'Maria Cruz', 41, null, { already_listed: true }),
          joining('m1', 'Ana Santos', 12, 'Daughter', { match: { id: 'x3', name: 'Ana Santos', kind: 'same' } }),
        ],
        people_after: 3,
      }),
    );
    await s.choose();
    expect(s.text()).toContain('Maria Cruz is already listed here. The old household will leave the list.');
    expect(s.text()).toContain('Ana Santos · 12 · listed in both households, counted once.');
    expect(s.selects()).toHaveLength(0);
    expect(s.text()).toContain('Together: 3 people in 1 household.');
    s.press('Combine the households');
    expect(s.el.querySelector('[role="alertdialog"] p')!.textContent).toBe(
      'Pedro Santos is the head. Everybody else is listed there already, so 3 people are in one household.',
    );
    s.press('Combine');
    await s.settle(() => s.done.length > 0);
    expect(s.api.combine.mock.calls[0][1].people).toEqual([]);
  });

  it('when it may be one person twice, staff say so: counted once, or two people with a relationship', async () => {
    const s = setup((head) =>
      preview(head, {
        joining: [joining('m1', 'Ana Cruz', 12, 'Daughter', { match: { id: 'x3', name: 'Anna Cruz', kind: 'maybe' } })],
      }),
    );
    await s.choose();
    expect(s.text()).toContain('Is this the same person as Anna Cruz in the Santos household?*');
    expect(s.el.querySelector('#hcb-still')!.textContent).toBe('Still needed: say if Ana Cruz is one person or two.');
    // How many they will be isn't known before that answer, so no number stands there.
    expect(s.text()).not.toContain('Together:');
    s.tick('input[type="radio"][value="no"]');
    expect(s.text()).toContain('Together: 4 people in 1 household.');
    expect(s.el.querySelector('#hcb-still')!.textContent).toBe('Still needed: the relationship of Ana Cruz.');
    s.relate(0, 'Daughter');
    s.api.combine.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'no'));
    s.save();
    await s.settle(() => s.api.combine.mock.calls.length === 1 && !!s.button('Combine the households'));
    expect(s.api.combine.mock.calls[0][1].people).toEqual([{ person: 'm1', relationship_to_head: 'Daughter', same_as: null }]);
    s.tick('input[type="radio"][value="yes"]');
    expect(s.text()).toContain('Together: 3 people in 1 household.');
    expect(s.selects()).toHaveLength(0);
    s.save();
    await s.settle(() => s.done.length > 0);
    expect(s.api.combine.mock.calls[1][1].people).toEqual([{ person: 'm1', same_as: 'x3' }]);
  });

  it('a family listed by name only that looks like one of the two is asked about before the save, so nobody is counted twice', async () => {
    const s = setup((head) =>
      preview(head, {
        named_only: [
          { family_id: 'n1', family_name: 'Cruz', head_name: 'Maria Cruz', people: 2, looks_like_joining: true },
          { family_id: 'n2', family_name: 'Reyes', head_name: 'Jose Reyes', people: 1, looks_like_joining: false },
        ],
        people_after: 7,
      }),
    );
    await s.choose();
    expect(s.text()).toContain('The Reyes family (1 person) is listed here by name only and stays listed.');
    expect(s.text()).not.toContain('The Cruz family (2 people)');
    expect(s.text()).toContain('Is the Cruz family one of these two families?*');
    const still = () => s.el.querySelector('#hcb-still')?.textContent ?? '';
    expect(still()).toBe('Still needed: the relationship of 2 people. Also say if the Cruz family is one of these two families.');
    s.relate(0, 'Sibling');
    s.relate(1, 'Other Relative');
    expect(still()).toBe('Still needed: say if the Cruz family is one of these two families.');
    expect(s.button('Combine the households')!.disabled).toBe(true);
    // How many they will be isn't known before that answer.
    expect(s.text()).not.toContain('Together:');
    s.tick('input[name="hcb-named-n1"][value="no"]');
    expect(s.text()).toContain('Together: 7 people in 1 household.');
    s.tick('input[name="hcb-named-n1"][value="yes"]');
    expect(s.text()).toContain('Together: 5 people in 1 household.');
    expect(still()).toBe('');
    s.save();
    await s.settle(() => s.done.length > 0);
    expect(s.api.combine.mock.calls[0][1].remove_named).toEqual(['n1']);
  });
});

describe('Combine two households into one: when it doesn’t go through', () => {
  /** Found, chosen and everything filled in. */
  async function ready(answer?: (head?: string) => CombinePreview) {
    const s = setup(answer);
    await s.choose();
    s.relate(0, 'Sibling');
    s.relate(1, 'Other Relative');
    return s;
  }

  it('somebody changed one of the two meanwhile: the names are read again and the choices stay', async () => {
    let seen = 's1';
    const s = await ready((head) => preview(head, { seen }));
    s.api.combine.mockImplementationOnce(async () => {
      seen = 's2';
      throw new ApiError(409, 'VERSION_CONFLICT', 'changed');
    });
    s.save();
    await s.settle(() => s.text().includes('The households were not combined. Somebody changed one of them while you had this open.'));
    expect(s.selects().map((x) => x.value)).toEqual(['Sibling', 'Other Relative']);
    s.save();
    await s.settle(() => s.done.length > 0);
    expect(s.api.combine.mock.calls[1][1].seen).toBe('s2');
  });

  it('a lost answer: the choices are locked and the very same request goes again, without asking twice', async () => {
    const s = await ready();
    s.api.combine.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    s.save();
    await s.settle(() => s.text().includes('We don’t know if the households were combined.'));
    expect(s.el.querySelector('[role="alertdialog"]')).toBeNull();
    expect([...s.el.querySelectorAll<HTMLFieldSetElement>('.cmb-set')].map((x) => x.disabled)).toEqual([true, true]);
    expect(s.button('Choose another')!.disabled).toBe(true);
    s.press('Combine again');
    await s.settle(() => s.done.length > 0);
    expect(s.api.combine).toHaveBeenCalledTimes(2);
    expect(s.api.combine.mock.calls[1]).toEqual(s.api.combine.mock.calls[0]);
  });

  it('leaving after a lost answer lets the page read the household again', async () => {
    const s = await ready();
    s.api.combine.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'down'));
    s.save();
    await s.settle(() => !!s.button('Combine again'));
    s.press('Cancel');
    expect(s.closed).toEqual([true]);
  });

  it('something stops it since the names were read: the box names it, and it isn’t said twice', async () => {
    let blocks: CombinePreview['blocks'] = [];
    const s = await ready((head) => preview(head, { blocks }));
    const message =
      'The Cruz family is on the relief list “Sample list”. Hand out their pack, or ask somebody who approves relief to take them off the list.';
    s.api.combine.mockImplementationOnce(async () => {
      blocks = [{ code: 'COMBINE_RELIEF_LIST', message }];
      throw new ApiError(409, 'COMBINE_RELIEF_LIST', message);
    });
    s.save();
    await s.settle(() => s.text().includes('This can’t be done yet'));
    await s.settle(() => !s.text().includes('Combining…'));
    expect(s.text().split(message)).toHaveLength(2);
    expect(s.button('Check again')).not.toBeNull();
    // The long list of names is gone, so the box itself says what became of the save, and the reader is taken to it.
    const box = s.el.querySelector<HTMLElement>('.cmb-box.stop')!;
    expect(box.querySelector('p')!.textContent).toBe('The households were not combined.');
    await s.settle(() => document.activeElement === box);
  });

  it('somebody’s change stops it now: it says so, and never to press a Combine button that isn’t there', async () => {
    let blocks: CombinePreview['blocks'] = [];
    const s = await ready((head) => preview(head, { blocks }));
    s.api.combine.mockImplementationOnce(async () => {
      blocks = [{ code: 'COMBINE_HEAD_UNAVAILABLE', message: 'Pedro Santos is recorded as deceased. Choose Maria Cruz as the head.' }];
      throw new ApiError(409, 'VERSION_CONFLICT', 'changed');
    });
    s.save();
    await s.settle(() => s.text().includes('see what stops it.'));
    const box = s.el.querySelector<HTMLElement>('.cmb-box.stop')!;
    expect(box.querySelector('p')!.textContent).toBe(
      'The households were not combined. Somebody changed one of them, and the names were read again: see what stops it.',
    );
    expect(s.text()).not.toContain('press Combine again');
    expect(s.button('Combine the households')).toBeNull();
    await s.settle(() => document.activeElement === box);
    // Looked at again by hand: nothing was refused this time.
    s.press('Check again');
    await s.settle(() => !s.text().includes('Reading') && s.text().includes('This can’t be done yet'));
    expect(s.text()).not.toContain('were not combined');
  });

  it('refused, and the names can’t be read again either: the message still says that nothing was combined', async () => {
    const s = await ready();
    s.api.combine.mockRejectedValueOnce(new ApiError(409, 'COMBINE_RELIEF_OPEN', 'The Cruz family has an open relief request.'));
    s.api.combinePreview.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    s.save();
    await s.settle(() => s.text().includes('The households were not combined.') && !!s.button('Try again'));
    await s.settle(() => !!document.activeElement?.classList.contains('bad'));
    s.press('Try again');
    await s.settle(() => s.text().includes('Who will be together'));
    expect(s.text()).not.toContain('were not combined');
  });

  it('after a lost answer there is something to lose, also when nobody had to choose anything', async () => {
    const listed = [joining('head', 'Maria Cruz', 41, null, { already_listed: true })];
    const s = setup((head) => preview(head, { joining: listed, people_after: 2 }));
    await s.choose();
    expect(s.f.componentInstance.work()).toBe('');
    s.api.combine.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    s.save();
    await s.settle(() => !!s.button('Combine again'));
    expect(s.f.componentInstance.work()).not.toBe('');
    s.press('Combine again');
    await s.settle(() => s.done.length > 0);
    expect(s.f.componentInstance.work()).toBe('');
  });

  it('an older server doesn’t know this step yet: it says so, with a way to try again', async () => {
    const s = setup();
    s.api.combinePreview.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Route not found'));
    await s.choose();
    expect(s.text()).toContain('This can’t be done just now. Try again in a few minutes.');
    expect(s.text()).not.toContain('Who is the head?');
    s.press('Try again');
    await s.settle(() => s.text().includes('Who is the head?'));
    expect(s.text()).not.toContain('This can’t be done just now.');
  });

  it('one of the two was combined already: the server’s words, a link to where they are now, and no dead end', async () => {
    const s = setup();
    const message = 'The Cruz household was already combined with the Reyes household. Jose Reyes is the head.';
    s.api.combinePreview.mockRejectedValueOnce(new ApiError(409, 'HOUSEHOLD_COMBINED', message, { household_id: 'h9', family_id: 'f9' }));
    await s.choose();
    const note = s.el.querySelector('.note.warn')!;
    expect(note.textContent).toContain(message);
    expect(note.querySelector('a')!.textContent).toBe('Open that household');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/residents/household/h9');
    s.press('Choose another household');
    await s.settle(() => !!s.button('Find'));
    expect(s.api.household).toHaveBeenCalledWith('h1');
    // What was typed and found is still there.
    expect(s.button('Choose the Cruz household, head Maria Cruz')).not.toBeNull();
    expect(s.closed).toEqual([]);
  });

  it('when the household that is open is the one that was combined, "Choose another household" ends the card: no family would ever fit', async () => {
    const s = setup();
    const message = 'The Santos household was already combined with the Reyes household. Jose Reyes is the head.';
    s.api.combinePreview.mockRejectedValueOnce(new ApiError(409, 'HOUSEHOLD_COMBINED', message, { household_id: 'h9', family_id: 'f9' }));
    await s.choose();
    // Its own address answers with the household that stays; the page reads it again and moves there.
    s.api.household.mockResolvedValueOnce({ ...HOME, id: 'h9' });
    s.press('Choose another household');
    await s.settle(() => s.closed.length > 0);
    expect(s.closed).toEqual([true]);
    expect(s.button('Find')).toBeNull();
  });

  it('when that can’t be read, the search is there again', async () => {
    const s = setup();
    s.api.combinePreview.mockRejectedValueOnce(new ApiError(409, 'HOUSEHOLD_COMBINED', 'Already combined.'));
    await s.choose();
    s.api.household.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    s.press('Choose another household');
    await s.settle(() => !!s.button('Find'));
    expect(s.closed).toEqual([]);
  });

  it('when the page was left before the answer came, a message in the corner says how it ended', async () => {
    const s = await ready();
    const said = () =>
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text)
        .join(' ');
    let answer!: (d: HouseholdDetail) => void;
    s.api.combine.mockImplementationOnce(() => new Promise((ok) => (answer = ok)));
    s.save();
    s.f.destroy();
    answer(AFTER);
    await vi.waitFor(() => expect(said()).toContain('The Cruz household was combined with the Santos household.'));
    expect(s.done).toEqual([]);
  });
});

describe('what a household is called', () => {
  it('uses the family name without the word Family or Household, else the head’s last name', () => {
    expect(homeName('Cruz Family', 'Maria Cruz')).toBe('Cruz');
    expect(homeName('dela Cruz household', 'Maria dela Cruz')).toBe('dela Cruz');
    expect(homeName('  ', 'Maria Cruz')).toBe('Cruz');
    expect(homeName(null, null)).toBe('other');
  });
  it('adds the head when both have the same name', () => {
    const other: CombineHome = { ...CRUZ, family_name: 'SANTOS', head: { ...CRUZ.head, name: 'Maria Santos' } };
    expect(calledHome(SANTOS, [SANTOS, CRUZ])).toBe('Santos household');
    expect(calledHome(SANTOS, [SANTOS, other])).toBe('Santos household (Pedro Santos)');
    expect(calledHome(other, [SANTOS, other])).toBe('SANTOS household (Maria Santos)');
  });
});
