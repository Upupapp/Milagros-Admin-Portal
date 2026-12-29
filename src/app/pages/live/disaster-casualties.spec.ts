import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { Casualties, CasualtiesApi, Casualty } from '../../core/casualties-api';
import { DisastersApi } from '../../core/disasters-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { DisasterCasualtiesPage } from './disaster-casualties';

// S15 (decided 26 Dec 2026): one checked list of the dead, injured and missing of a disaster. Sample data only.
const staff = (over: Partial<Person> = {}): Person => ({
  id: 'p',
  name: 'Sample staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View'] } } },
  ...over,
});
const row = (over: Partial<Casualty> = {}): Casualty => ({
  id: 'c1',
  version: 1,
  kind: 'injured',
  barangay: 'Tawad',
  barangay_id: 'b1',
  status: 'waiting',
  person: {
    name: 'Rosenda Dumating',
    last_name: 'Dumating',
    first_name: 'Rosenda',
    middle_name: null,
    age: 42,
    sex: 'Female',
    happened_on: '2026-12-25',
    place: 'Purok 3',
    what_happened: 'A coconut tree fell on the house',
    care: 'Rural Health Unit',
    source: 'responders',
    papers: [],
  },
  return_reason: '',
  recorded_by: 'MDRRMO Staff 1',
  recorded_at: '2026-12-25T04:00:00Z',
  checked_by: null,
  checked_at: null,
  can_check: false,
  ...over,
});
const list = (items: Casualty[], can: Partial<Casualties['can']> = {}, over: Partial<Casualties> = {}): Casualties => {
  const of = (k: Casualty['kind']) => ({
    checked: items.filter((r) => r.kind === k && r.status === 'checked').length,
    waiting: items.filter((r) => r.kind === k && r.status !== 'checked').length,
  });
  return {
    can: { record: false, check: [], approve: false, names: true, ...can },
    counts: { dead: of('dead'), injured: of('injured'), missing: of('missing') },
    items,
    list: null,
    ...over,
  };
};

async function open(first: Casualties | ApiError, who = staff()) {
  const answer = first instanceof ApiError ? vi.fn().mockRejectedValue(first) : vi.fn().mockResolvedValue(first);
  const api = {
    list: answer,
    add: vi.fn(),
    correct: vi.fn(),
    check: vi.fn(),
    takeOff: vi.fn(),
    approve: vi.fn(),
    history: vi.fn().mockResolvedValue({ items: [] }),
    barangays: vi.fn().mockResolvedValue({
      items: [
        { id: 'b1', name: 'Tawad' },
        { id: 'b2', name: 'Bangad' },
      ],
    }),
  };
  const disaster = { id: 'd1', name: 'Sample typhoon', started_on: '2026-12-01' };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/disasters/:id/casualties', component: DisasterCasualtiesPage }]),
      {
        provide: AccessService,
        useValue: { current: signal(who), signedIn: signal({ id: 'p' }), viewingAs: signal(null), scopeFilter: signal(null), mode: 'api' },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: CasualtiesApi, useValue: api },
      { provide: DisastersApi, useValue: { get: vi.fn().mockResolvedValue({ disaster }), list: vi.fn().mockResolvedValue({ items: [] }) } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/sakuna/disasters/d1/casualties', DisasterCasualtiesPage);
  const el = () => {
    harness.fixture.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  };
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const button = (label: string) => [...el().querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(label));
  const press = (label: string) => {
    const b = button(label);
    if (!b) throw new Error('No button "' + label + '" in: ' + text());
    b.click();
    harness.fixture.detectChanges();
  };
  /** The box under a label, as a person finds it. */
  const box = (label: string) =>
    [...el().querySelectorAll('label')]
      .find((l) => l.textContent!.trim().startsWith(label))
      ?.querySelector<HTMLInputElement>('input, select, textarea') ?? null;
  const type = (label: string, value: string) => {
    const b = box(label);
    if (!b) throw new Error('No box "' + label + '"');
    b.value = value;
    b.dispatchEvent(new Event(b.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    harness.fixture.detectChanges();
  };
  await until(() => !text().includes('Loading'));
  return { api, el, text, button, press, box, type, page: harness.routeDebugElement!.componentInstance as DisasterCasualtiesPage };
}

describe('the dead, injured and missing people of a disaster', () => {
  afterEach(() => vi.restoreAllMocks());

  it('adds a person: what is missing is named, then the entry waits for somebody else’s check', async () => {
    const s = await open(list([], { record: true }));
    expect(s.text()).toContain('Nobody is on this list.');
    s.press('Add a person');
    await until(() => s.el().querySelectorAll('select[name="cs-brgy"] option').length === 3);
    s.press('Add to the list');
    expect(s.el().querySelector('[role="alert"]')!.textContent).toContain('Choose dead, injured or missing.');
    expect(s.box('Where they are treated')).toBeNull();
    s.box('Injured')!.click();
    // This box comes with that choice, and answers to typing just after it is drawn.
    await until(() => !!s.box('Where they are treated'));
    await new Promise((r) => setTimeout(r));
    s.type('Last name', 'Dumating');
    s.type('First name', 'Rosenda');
    s.type('Age', '42');
    s.type('Barangay', 'b1');
    s.type('Day it happened', '2026-12-25');
    s.type('Place', 'Purok 3');
    s.type('Who told you', 'responders');
    s.type('What happened', 'A coconut tree fell on the house');
    s.type('Where they are treated', 'Rural Health Unit');
    s.page['clock'].tick = () => '2026-12-26';
    s.api.add.mockResolvedValue(list([row()], { record: true }));
    s.press('Add to the list');
    await until(() => s.text().includes('Rosenda Dumating'));
    const [disaster, body] = s.api.add.mock.calls[0];
    expect(disaster).toBe('d1');
    expect(body).toMatchObject({
      kind: 'injured',
      last_name: 'Dumating',
      age: 42,
      sex: null,
      barangay_id: 'b1',
      care: 'Rural Health Unit',
    });
    expect(body.client_uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.text()).toContain('Still to check1');
    expect(s.text()).toContain('Who can check it: the Municipal Health Officer or a Super Admin.');
  });

  describe('28 Dec 2026: only the papers that fit what happened', () => {
    type Open = Awaited<ReturnType<typeof open>>;
    const offered = (s: Open) => [...s.el().querySelectorAll('.papers label')].map((l) => l.textContent!.trim());
    const ticked = (s: Open) =>
      [...s.el().querySelectorAll<HTMLInputElement>('.papers input')]
        .filter((b) => b.checked)
        .map((b) => b.closest('label')!.textContent!.trim());
    const fill = (s: Open, v: object) => (s.page as unknown as { set(v: object): void }).set(v);
    const today = (s: Open) => (s.page['clock'].tick = () => '2026-12-26');

    it('no death certificate for someone injured or missing; one ticked before the change is not sent', async () => {
      const s = await open(list([], { record: true }));
      s.press('Add a person');
      // Nothing to tick before it is known what happened.
      expect(offered(s)).toEqual([]);
      // The boxes answer to a press just after they are drawn.
      await new Promise((r) => setTimeout(r));
      s.box('Dead')!.click();
      expect(offered(s)).toEqual([
        'Death certificate',
        'Medical certificate',
        'Police report',
        'Identification of the body by the police or NBI',
      ]);
      await new Promise((r) => setTimeout(r));
      s.box('Death certificate')!.click();
      s.box('Police report')!.click();
      s.box('Injured')!.click();
      expect(offered(s)).toEqual(['Medical certificate', 'Police report']);
      s.box('Missing')!.click();
      expect(offered(s)).toEqual(['Police report']);
      today(s);
      fill(s, { barangay_id: 'b1', happened_on: '2026-12-25', place: 'Purok 3', source: 'family', what_happened: 'Went fishing' });
      s.api.add.mockResolvedValue(list([row({ kind: 'missing' })], { record: true }));
      s.press('Add to the list');
      await until(() => s.api.add.mock.calls.length === 1);
      expect(s.api.add.mock.calls[0][1]).toMatchObject({ kind: 'missing', papers: ['police_report'] });
    });

    it('a paper saved before stays in sight with a word about it, and is kept until it is unticked', async () => {
      const saved = row({ status: 'returned', return_reason: 'Check the papers' });
      saved.person!.papers = ['death_certificate', 'medical_certificate'];
      const s = await open(list([saved], { record: true }));
      (s.page as unknown as { correct(r: Casualty): void }).correct(saved);
      await until(() => ticked(s).length === 2);
      expect(offered(s)).toEqual(['Death certificate', 'Medical certificate', 'Police report']);
      expect(ticked(s)).toEqual(['Death certificate', 'Medical certificate']);
      expect(s.text()).toContain('Saved before, but not for someone who is injured: Death certificate. Untick what isn’t right.');
      today(s);
      s.api.correct.mockResolvedValue(list([saved], { record: true }));
      s.box('Death certificate')!.click();
      expect(s.text()).not.toContain('Saved before, but not for');
      s.press('Save the correction');
      await until(() => s.api.correct.mock.calls.length === 1);
      expect(s.api.correct.mock.calls[0][1].papers).toEqual(['medical_certificate']);
    });
  });

  it('28 Dec 2026: the buttons All, For you, Dead, Injured and Missing are as wide as their words', async () => {
    const s = await open(list([row()], { record: true }));
    const shared = document.createElement('style');
    shared.textContent = '.chip { width: 44px; height: 44px; }';
    document.head.prepend(shared);
    const chip = [...s.el().querySelectorAll<HTMLElement>('.chip')].find((b) => b.textContent!.includes('Injured'))!;
    // The shared .chip is a round icon with one fixed width, and "Injured 1" ran out of it.
    expect(getComputedStyle(chip).width).toBe('auto');
    expect(getComputedStyle(chip).height).toBe('auto');
    expect(getComputedStyle(chip).whiteSpace).toBe('nowrap');
    shared.remove();
  });

  it('asks once about the same name, and sends a lost answer again under the same number', async () => {
    const s = await open(list([row()], { record: true }));
    s.press('Add a person');
    const page = s.page as unknown as { set(v: object): void; clock: { tick(): string } };
    page.clock.tick = () => '2026-12-26';
    page.set({ kind: 'dead', last_name: 'Dumating', first_name: 'Rosenda', barangay_id: 'b1', happened_on: '2026-12-25' });
    page.set({ place: 'Purok 3', source: 'police', what_happened: 'Drowned' });
    s.api.add.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'No answer'));
    s.press('Add to the list');
    await until(() => s.text().includes('No answer came back'));
    s.api.add.mockRejectedValueOnce(new ApiError(409, 'CASUALTY_ALREADY_LISTED', 'x'));
    s.press('Send again');
    await until(() => !!s.button('It is another person, save'));
    expect(s.api.add.mock.calls[1][1].client_uuid).toBe(s.api.add.mock.calls[0][1].client_uuid);
    s.api.add.mockResolvedValueOnce(list([row(), row({ id: 'c2', kind: 'dead' })], { record: true }));
    s.press('It is another person, save');
    await until(() => !s.el().querySelector('form'));
    expect(s.api.add.mock.calls[2][1].same_name_ok).toBe(true);
  });

  it('a correction whose answer was lost is recognized as saved when it is sent again (29 Dec 2026)', async () => {
    const s = await open(list([row({ status: 'checked' })], { record: true }));
    const said = () =>
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text);
    s.press('Correct');
    await until(() => s.box('Place')?.value === 'Purok 3');
    s.type('Place', 'Purok 5');
    expect(s.page['form']()!.fields.place).toBe('Purok 5');
    s.api.correct.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'No answer'));
    s.press('Save');
    await until(() => s.text().includes('No answer came back'));
    // It had been saved: the server now has version 2 with what was typed, and refuses the second press.
    const saved = row({ version: 2, person: { ...row().person!, place: 'Purok 5' } });
    s.api.list.mockResolvedValue(list([saved], { record: true }));
    s.api.correct.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'x'));
    s.press('Send again');
    await until(() => !s.el().querySelector('form'));
    expect(s.text()).not.toContain('A colleague changed this entry');
    expect(said()).toEqual(['Saved. The entry counts once it is checked.']);
  });

  it('sent again after a lost answer: papers in another order are the same, and a colleague may have checked it (30 Dec 2026)', async () => {
    const person = { ...row().person!, papers: ['medical_certificate', 'police_report'] as never };
    const s = await open(list([row({ person })], { record: true }));
    s.press('Correct');
    await until(() => s.box('Place')?.value === 'Purok 3');
    s.type('Place', 'Purok 5');
    // Ticked in another order than the server keeps them.
    s.page['set']({ papers: ['police_report', 'medical_certificate'] as never });
    expect(s.page['form']()!.fields.place).toBe('Purok 5');
    s.api.correct.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'No answer'));
    s.press('Save');
    await until(() => s.text().includes('No answer came back'));
    // The list can't be read again: it still isn't known, so Send again stays.
    s.api.correct.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'x'));
    s.api.list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'No answer'));
    s.press('Send again');
    await until(() => s.api.correct.mock.calls.length === 2 && !!s.button('Send again') && !s.button('Send again')!.disabled);
    expect(s.text()).not.toContain('it doesn’t say what you typed');
    expect(s.el().querySelector('form')).toBeTruthy();
    s.api.list.mockResolvedValue(list([row({ version: 3, status: 'checked', person: { ...person, place: 'Purok 5' } })], { record: true }));
    s.press('Send again');
    await until(() => !s.el().querySelector('form'));
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['Saved, and a colleague checked it already. It counts now.']);
  });

  it('a colleague’s change is still said to be one, also after a lost answer; nothing different stays checked', async () => {
    const s = await open(list([row({ status: 'checked' })], { record: true }));
    s.press('Correct');
    await until(() => s.box('Place')?.value === 'Purok 3');
    s.type('Place', 'Purok 5');
    expect(s.page['form']()!.fields.place).toBe('Purok 5');
    s.api.correct.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'No answer'));
    s.press('Save');
    await until(() => s.text().includes('No answer came back'));
    s.api.list.mockResolvedValue(list([row({ version: 2, person: { ...row().person!, place: 'Purok 1' } })], { record: true }));
    s.api.correct.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'x'));
    s.press('Send again');
    await until(() => s.text().includes('it doesn’t say what you typed'));
    expect(s.el().querySelector('form')).toBeTruthy();
    expect(TestBed.inject(Toasts).list()).toEqual([]);
    // What was typed isn't saved, so Cancel asks first.
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    s.press('Cancel');
    await until(() => !s.el().querySelector('form'));
    s.press('Correct');
    s.api.correct.mockResolvedValueOnce(list([row({ version: 2, status: 'checked' })], { record: true }));
    s.press('Save');
    await until(() => !s.el().querySelector('form'));
    expect(TestBed.inject(Toasts).list()[0].text).toBe('Nothing was different, so the entry stays checked.');
  });

  it('the checker opens on who waits for them, confirms it, or returns it with what to correct', async () => {
    const waits = row({ can_check: true });
    const s = await open(list([row({ id: 'c0', kind: 'missing' }), waits], { check: ['dead', 'injured'] }));
    expect(s.el().querySelector('#cs-one-h')!.textContent).toBe('Rosenda Dumating');
    expect(s.button('Add a person')).toBeUndefined();
    s.press('Return to correct');
    expect(s.button('Return it')!.disabled).toBe(true);
    s.type('What has to be corrected?', 'Which clinic?');
    s.api.check.mockResolvedValueOnce(list([row({ status: 'returned', return_reason: 'Which clinic?' })], { check: ['dead', 'injured'] }));
    s.press('Return it');
    await until(() => s.text().includes('To correct: Which clinic?'));
    expect(s.api.check).toHaveBeenCalledWith('c1', { expected_version: 1, decision: 'return', reason: 'Which clinic?' });
  });

  it('a press that was too late says so, and the list is read again', async () => {
    const s = await open(list([row({ can_check: true })], { check: ['injured'] }));
    s.api.check.mockRejectedValueOnce(new ApiError(409, 'CASUALTY_NOT_WAITING', 'x'));
    s.press('It is correct');
    await until(() => s.text().includes('A colleague was first'));
    await until(() => s.api.list.mock.calls.length === 2);
  });

  it('found dead asks for a new day and place; found alive needs a word on where', async () => {
    const s = await open(list([row({ kind: 'missing', status: 'checked' })], { record: true }));
    expect(s.text()).toContain('Certified');
    s.press('Found dead');
    expect(s.box('Day it happened')!.value).toBe('');
    expect(s.box('Last name')).not.toBeNull();
    s.press('Cancel');
    s.press('Found alive');
    const confirm = () =>
      [...s.el().querySelectorAll<HTMLButtonElement>('app-confirm-dialog button')].find((b) => b.textContent!.trim() === 'Found alive')!;
    expect(confirm().disabled).toBe(true);
    s.type('Where and how?', 'Came home');
    s.api.takeOff.mockResolvedValueOnce(list([], { record: true }));
    confirm().click();
    await until(() => s.text().includes('Nobody is on this list.'));
    expect(s.api.takeOff).toHaveBeenCalledWith('c1', { expected_version: 1, why: 'found_alive', note: 'Came home' });
  });

  it('the head approves the checked numbers, and is told who is left out', async () => {
    const items = [row({ status: 'checked' }), row({ id: 'c2', kind: 'dead' })];
    const s = await open(list(items, { approve: true }));
    expect(s.text()).toContain('No approved list yet');
    s.press('Approve list 1');
    expect(s.text()).toContain('0 dead, 1 injured and 0 missing.');
    expect(s.text()).toContain('1 person not checked yet is left out.');
    const approved = { number: 1, approved_at: '2026-12-26T04:00:00Z', approved_by: 'MDRRMO Head', dead: 0, injured: 1, missing: 0 };
    s.api.approve.mockResolvedValueOnce(list(items, { approve: true }, { list: { ...approved, changed_since: false } }));
    [...s.el().querySelectorAll<HTMLButtonElement>('app-confirm-dialog button')].find((b) => b.textContent!.trim() === 'Approve')!.click();
    await until(() => s.text().includes('Approved list 1'));
    expect(s.api.approve.mock.calls[0][1]).toMatchObject({ dead: 0, injured: 1, missing: 0 });
    expect(s.text()).toContain('Nothing changed since this list.');
    expect(s.button('Approve list')).toBeUndefined();
  });

  it('numbers only for whoever has no part in it; a refresh that fails keeps the list', async () => {
    const counts = list([row()]).counts;
    const s = await open(list([], { names: false }, { counts }));
    expect(s.text()).toContain('You see the numbers only.');
    expect(s.text()).not.toContain('Dumating');
    expect(s.text()).toContain('Approved list');
    // A barangay isn't sent the town's approved list, so no card says there is none (28 Dec 2026).
    TestBed.resetTestingModule();
    const own = await open(list([row()]), staff({ scope: ['Tawad'] }));
    expect(own.text()).toContain('Still to check');
    expect(own.text()).not.toContain('Approved list');
    TestBed.resetTestingModule();
    const t = await open(list([row()]));
    t.api.list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'No answer'));
    await t.page.load();
    expect(t.text()).toContain('Rosenda Dumating');
    expect(t.text()).toContain('What you see is from');
  });

  it('a link to a disaster that isn’t there says so', async () => {
    const s = await open(new ApiError(404, 'NOT_FOUND', 'x'));
    await until(() => s.text().includes('There is no disaster record at this link.'));
  });
});
