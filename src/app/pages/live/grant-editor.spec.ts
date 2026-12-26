import { TestBed } from '@angular/core/testing';
import { AccessService, type TabGrant } from '../../core/access';
import type { PermissionCatalog } from '../../core/admin-permissions-api';
import { permissionDiff } from '../../core/permission-draft';
import { permissionCatalog } from '../../../testing/permission-catalog';
import { GrantEditor, accessLines, withoutRepeats } from './grant-editor';

type Tabs = Record<string, TabGrant>;
const relief = (...actions: string[]): Tabs => ({
  sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', ...actions] } },
});

/** The tick list on a page, with what a person sees and presses. */
function editor(tabs: Tabs, inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({ imports: [GrantEditor] });
  const fixture = TestBed.createComponent(GrantEditor),
    set = (name: string, value: unknown) => {
      fixture.componentRef.setInput(name, value);
      fixture.detectChanges();
    };
  fixture.componentRef.setInput('catalog', permissionCatalog());
  fixture.componentRef.setInput('draft', { scope: 'lgu', tabs: structuredClone(tabs) });
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement,
    press = (target: HTMLElement | null | undefined) => {
      if (!target) throw new Error('Nothing to press');
      target.click();
      fixture.detectChanges();
    },
    // Compared as it stands: this test browser finds nothing for a selector with an "&" in it.
    box = (name: string) =>
      [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.getAttribute('aria-label') === name) ?? null,
    row = (name: string) => [...el.querySelectorAll<HTMLButtonElement>('.pick')].find((b) => b.querySelector('.nm')?.textContent === name),
    button = (words: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === words);
  return {
    fixture,
    el,
    set,
    press,
    box,
    row,
    button,
    text: () => (el.textContent ?? '').replace(/\s+/g, ' '),
    open: (name: string) => press(row(name)),
    tick: (name: string) => press(box(name)),
    tabs: () => fixture.componentInstance.draft().tabs,
    find: (words: string) => {
      const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
      input.value = words;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    },
  };
}

describe('the tick list', () => {
  it('26 Dec 2026: only the Super Admin gives the right to give access; whoever has it keeps it when something else changes', () => {
    const as = (superAdmin: boolean) =>
      TestBed.configureTestingModule({ providers: [{ provide: AccessService, useValue: { signedIn: () => ({ superAdmin }) } }] });
    const rights = (...actions: string[]): Tabs => ({ access: { subs: ['permissions'], items: { Permissions: ['View', ...actions] } } });
    const shown = (e: ReturnType<typeof editor>) => {
      e.find('permissions');
      return ['Grant', 'Revoke'].map((a) => {
        const b = [...e.el.querySelectorAll<HTMLInputElement>('.acts input')].find((i) => i.getAttribute('aria-label')!.endsWith(': ' + a));
        return [b!.checked, b!.disabled];
      });
    };
    const said = 'Only the Super Admin gives someone Grant or Revoke here.';
    as(false);
    let e = editor(rights(), { saved: { scope: 'lgu', tabs: rights() } });
    expect(shown(e)).toEqual([
      [false, true],
      [false, true],
    ]);
    expect(e.text()).toContain(said);
    TestBed.resetTestingModule();
    as(false);
    e = editor(rights('Grant'), { saved: { scope: 'lgu', tabs: rights('Grant') } });
    expect(shown(e)).toEqual([
      [true, false],
      [false, true],
    ]);
    TestBed.resetTestingModule();
    as(true);
    e = editor(rights(), { saved: { scope: 'lgu', tabs: rights() } });
    expect(shown(e)).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(e.text()).not.toContain(said);
  });
  it('shows on the closed list what is given, by the side menu’s names', () => {
    const e = editor(relief('Release relief'));
    expect(e.row('Sakuna')!.textContent).toContain('Relief & logistics');
    expect(e.row('Sakuna')!.textContent).toContain('1 of 14 pages');
    expect(e.row('Payments')!.textContent).toContain('Not given');
    expect(e.el.querySelectorAll('input[type="checkbox"]').length).toBe(0);
  });
  it('opens a section as one row per page, each page with only its own actions, and no table', () => {
    const e = editor(relief());
    e.open('Sakuna');
    expect(e.el.querySelector('table')).toBeNull();
    expect(e.el.querySelectorAll('.pg').length).toBe(14);
    // Closed pages: their tick only. The words on the button say what is ticked.
    expect(e.el.querySelectorAll('input[type="checkbox"]').length).toBe(14);
    expect(e.box('Relief & logistics')!.checked).toBe(true);
    expect(e.box('Damage & needs')!.checked).toBe(false);
    e.press(e.button('View only'));
    const names = [...e.el.querySelectorAll('.acts input')].map((i) => i.getAttribute('aria-label'));
    expect(names).toContain('Relief & logistics: Release relief');
    expect(names.every((n) => n!.startsWith('Relief & logistics: '))).toBe(true);
    expect(names.length).toBe(11);
    expect(e.text()).toContain('Hand goods out of a warehouse');
  });
  it('shows every action at once in a section with few of them', () => {
    const e = editor({});
    e.open('Support');
    expect(e.box('Problem reports: Reply')).not.toBeNull();
    expect(e.box('Help & FAQ: Reply')).not.toBeNull();
    // It did nothing there.
    expect(e.box('Help & FAQ: Close')).toBeNull();
  });
  it('a page ticked gives that page only, and opens to show what can be ticked on it', () => {
    const e = editor({});
    e.open('Sakuna');
    e.tick('Evacuation centers › Evacuees');
    expect(e.tabs()).toEqual({ sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View'] } } });
    expect(e.box('Evacuation centers › Evacuees: Register evacuees')).not.toBeNull();
    expect(e.row('Sakuna')!.textContent).toContain('1 of 14 pages');
  });
  it('an action ticks View and what it only works with, and says so', () => {
    const e = editor({});
    e.open('Sakuna');
    e.tick('Evacuation centers › Evacuees');
    e.tick('Evacuation centers › Evacuees: Register evacuees');
    expect(e.tabs()['sakuna']!.items['Evacuee monitoring']).toEqual(['View', 'View evacuee needs', 'Register evacuees']);
    expect(e.box('Evacuation centers › Evacuees: View evacuee needs')!.checked).toBe(true);
    expect(e.text()).toContain('Register evacuees only works with this, so it is ticked too: View evacuee needs.');
    e.tick('Evacuation centers › Evacuees: View evacuee needs');
    expect(e.tabs()['sakuna']!.items['Evacuee monitoring']).toEqual(['View']);
    expect(e.text()).toContain('Unticked too, because it only works with View evacuee needs: Register evacuees.');
  });
  it('the second yes for a make-up pack ticks Approve relief too: without it the server refuses it (26 Dec 2026)', () => {
    const e = editor({});
    e.open('Sakuna');
    e.tick('Relief & logistics');
    e.tick('Relief & logistics: Approve make-up packs');
    expect([...e.tabs()['sakuna']!.items['Relief & logistics']].sort()).toEqual(['Approve make-up packs', 'Approve relief', 'View']);
    expect(e.text()).toContain('Approve make-up packs only works with this, so it is ticked too: Approve relief.');
    e.tick('Relief & logistics: Approve relief');
    expect(e.tabs()['sakuna']!.items['Relief & logistics']).toEqual(['View']);
  });
  it('one page of a long section is open at a time, so the list stays short', () => {
    const e = editor({});
    e.open('Sakuna');
    e.tick('Relief & logistics');
    expect(e.el.querySelectorAll('.acts').length).toBe(1);
    expect(e.box('Relief & logistics: Release relief')).toBeTruthy();
    e.tick('Hotlines');
    expect(e.el.querySelectorAll('.acts').length).toBe(1);
    expect(e.box('Hotlines: Publish')).toBeTruthy();
    // Closed, not unticked.
    expect(e.tabs()['sakuna']!.subs).toEqual(['relief-and-logistics', 'hotlines']);
  });
  it('a page unticked by mistake comes back as it was, with the ticks not saved yet too', () => {
    const saved = relief('Release relief');
    const e = editor(saved, { saved: { scope: 'lgu', tabs: saved } });
    e.open('Sakuna');
    e.tick('Relief & logistics');
    expect(e.tabs()).toEqual({});
    // The section stays open under the finger, with all its pages.
    expect(e.el.querySelectorAll('.pg').length).toBe(14);
    e.tick('Relief & logistics');
    expect(e.tabs()).toEqual(saved);
    e.tick('Relief & logistics: Approve relief');
    e.tick('Relief & logistics');
    e.tick('Relief & logistics');
    expect(e.tabs()['sakuna']!.items['Relief & logistics']).toEqual(['View', 'Release relief', 'Approve relief']);
  });
  it('forgets that when the page around it puts the saved access back', () => {
    const saved = relief('Release relief');
    const e = editor(saved, { saved: { scope: 'lgu', tabs: saved } });
    e.open('Sakuna');
    e.press(e.button('View, Release relief'));
    e.tick('Relief & logistics: Approve relief');
    e.tick('Relief & logistics');
    e.set('draft', { scope: 'lgu', tabs: structuredClone(saved) });
    e.tick('Relief & logistics');
    e.tick('Relief & logistics');
    expect(e.tabs()).toEqual(saved);
  });
  it('a whole section can be unticked and put back as it was', () => {
    const tabs: Tabs = { dokyu: { subs: ['request-queue', 'fees'], items: { Cedula: ['View', 'Process'], Residency: ['View'] } } };
    const e = editor(tabs);
    e.open('Dokyu');
    e.press(e.button('Untick all of Dokyu'));
    expect(e.tabs()).toEqual({});
    e.press(e.button('Put Dokyu back as it was'));
    expect(e.tabs()).toEqual(tabs);
  });
  it('says that Dokyu without a document is an empty list, and one press ticks View for all of them', () => {
    const e = editor({ dokyu: { subs: ['request-queue'], items: {} } });
    expect(e.row('Dokyu')!.textContent).toContain('Not complete');
    e.open('Dokyu');
    expect(e.text()).toContain('Dokyu: no document is ticked, so they see an empty list.');
    e.press(e.button('Tick View for all 21'));
    expect(Object.keys(e.tabs()['dokyu']!.items).length).toBe(21);
    expect(e.tabs()['dokyu']!.items['Cedula']).toEqual(['View']);
    expect(e.text()).not.toContain('empty list');
    expect(e.row('Dokyu')!.textContent).toContain('21 documents');
  });
  it('ticks a group of documents at once, and shows when only some of them have it', () => {
    const e = editor({ dokyu: { subs: ['request-queue'], items: { 'Senior Citizen ID': ['View'] } } });
    e.open('Dokyu');
    const all = e.box('All 2 of IDs: View')!;
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(true);
    e.tick('All 2 of IDs: Process');
    expect(e.tabs()['dokyu']!.items).toEqual({ 'Senior Citizen ID': ['View', 'Process'], 'Pet Registration': ['View', 'Process'] });
    e.tick('Pet Registration: View');
    expect(e.tabs()['dokyu']!.items).toEqual({ 'Senior Citizen ID': ['View', 'Process'] });
  });
  it('without Admin users there is nobody to give access to: says so, and ticks it', () => {
    const e = editor({ access: { subs: ['permissions'], items: { Permissions: ['View', 'Grant'] } } });
    e.open('Access control');
    expect(e.text()).toContain('without Admin users there is nobody to open and change');
    expect(e.text()).toContain('Change what every other staff member may do');
    e.press(e.button('Tick Admin users'));
    expect(e.tabs()['access']!.subs).toContain('admin-users');
    expect(e.text()).not.toContain('there is nobody to open');
  });

  describe('search', () => {
    it('finds a page by an action, by its older name and by a document, and ticks from there', () => {
      const e = editor({});
      e.find('release relief');
      expect([...e.el.querySelectorAll('.pg .ph input')].map((i) => i.getAttribute('aria-label'))).toEqual(['Relief & logistics']);
      e.tick('Relief & logistics: Release relief');
      expect(e.tabs()).toEqual(relief('Release relief'));
      e.find('evacuee monitoring');
      expect(e.box('Evacuation centers › Evacuees')).not.toBeNull();
      expect(e.box('Relief & logistics')).toBeNull();
      e.find('cedula');
      expect(e.box('Cedula (Community Tax Certificate): Process')).not.toBeNull();
      expect(e.box('Pet Registration: View')).toBeNull();
      // Only what is found is on the screen, so nothing is ticked for "all" from here.
      expect(e.el.querySelector('input[aria-label^="All "]')).toBeNull();
    });
    it('finds a renamed program by its new and by its old name, and ticks it under the name its access is kept by', () => {
      const catalog = permissionCatalog(),
        tulong = catalog.tabs.find((t) => t.key === 'tulong')!;
      tulong.item_groups[0]!.items.push('Boat Repair Help');
      tulong.item_labels = { 'Boat Repair Help': 'Boat and Net Repair Help' };
      const e = editor({}, { catalog });
      for (const words of ['net repair', 'boat repair']) {
        e.find(words);
        expect(e.box('Boat and Net Repair Help: Approve'), words).not.toBeNull();
      }
      e.tick('Boat and Net Repair Help: Approve');
      expect(e.tabs()['tulong']!.items).toEqual({ 'Boat Repair Help': ['View', 'Approve'] });
    });
    it('says when nothing is found, and a section opened from the results shows all its pages again', () => {
      const e = editor({});
      e.find('zzz');
      expect(e.text()).toContain('Nothing found for “zzz”. Try a word from the side menu.');
      e.find('hotlines');
      expect(e.el.querySelectorAll('.pg').length).toBeLessThan(14);
      e.open('Sakuna');
      expect(e.el.querySelectorAll('.pg').length).toBe(14);
      expect(e.el.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('');
    });
  });

  it('says for someone with barangays which sections cover the whole town anyway', () => {
    const e = editor({}, { limited: true }),
      line = 'This section has no barangays: it covers the whole town, also for them.';
    e.open('Directory');
    expect(e.text()).toContain(line);
    e.open('Residents');
    expect(e.text()).not.toContain(line);
    e.set('limited', false);
    e.open('Directory');
    expect(e.text()).not.toContain(line);
  });

  describe('with only one of Grant and Revoke', () => {
    it('Grant only: gives, takes back its own wrong tick, and leaves what is saved', () => {
      const saved = relief('Release relief');
      const e = editor(saved, { saved: { scope: 'lgu', tabs: saved }, canToggle: (on: boolean) => !on });
      e.open('Sakuna');
      e.press(e.button('View, Release relief'));
      expect(e.box('Relief & logistics')!.disabled).toBe(true);
      expect(e.box('Relief & logistics: Release relief')!.disabled).toBe(true);
      e.tick('Relief & logistics: Approve relief');
      expect(e.box('Relief & logistics: Approve relief')!.disabled).toBe(false);
      e.tick('Relief & logistics: Approve relief');
      expect(e.tabs()).toEqual(saved);
      expect(e.button('Untick all of Sakuna')!.disabled).toBe(true);
    });
    it('Revoke only: takes away, puts its own back, and gives nothing', () => {
      const saved = relief('Release relief');
      const e = editor(saved, { saved: { scope: 'lgu', tabs: saved }, canToggle: (on: boolean) => on });
      e.open('Sakuna');
      expect(e.box('Damage & needs')!.disabled).toBe(true);
      e.tick('Relief & logistics');
      expect(e.tabs()).toEqual({});
      expect(e.box('Relief & logistics')!.disabled).toBe(false);
      e.tick('Relief & logistics');
      expect(permissionDiff({ scope: 'lgu', tabs: saved }, { scope: 'lgu', tabs: e.tabs() })).toEqual({ added: [], removed: [] });
      expect(e.box('Relief & logistics: Approve relief')!.disabled).toBe(true);
    });
    it('locked: every box is grey, and the sections still open to read', () => {
      const e = editor(relief(), { locked: true });
      e.open('Payments');
      expect([...e.el.querySelectorAll<HTMLInputElement>('.pg input')].every((i) => i.disabled)).toBe(true);
      expect(e.box('Transactions')).not.toBeNull();
    });
  });

  it('marks what someone has more or less than their role', () => {
    const e = editor(
      {
        sakuna: {
          subs: ['relief-and-logistics', 'hotlines'],
          items: { 'Relief & logistics': ['View', 'Release relief'], Hotlines: ['View'] },
        },
      },
      {
        base: {
          tabs: {
            sakuna: {
              subs: ['relief-and-logistics', 'damage-and-needs'],
              items: { 'Relief & logistics': ['View', 'Receive relief'], 'Damage & needs': ['View'] },
            },
          },
        },
      },
    );
    const mark = (name: string) => e.box(name)!.closest('label')!.querySelector('.mark')?.textContent ?? '';
    e.open('Sakuna');
    expect(mark('Hotlines')).toBe('Extra');
    expect(mark('Damage & needs')).toBe('Taken away');
    expect(mark('Relief & logistics')).toBe('');
    e.press(e.button('View, Release relief'));
    expect(mark('Relief & logistics: Release relief')).toBe('Extra');
    expect(mark('Relief & logistics: Receive relief')).toBe('Taken away');
    expect(mark('Relief & logistics: Approve relief')).toBe('');
  });

  it('for someone who can only look: a plain list of what is given, without one box', () => {
    const e = editor(
      { ...relief('Release relief'), dokyu: { subs: ['request-queue'], items: { Cedula: ['View', 'Process'] } } },
      { look: true },
    );
    expect(e.el.querySelector('input, button')).toBeNull();
    expect([...e.el.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Dokyu', 'Sakuna']);
    expect(
      [...e.el.querySelectorAll('dl > div')].map((d) => d.querySelector('dt')!.textContent + ': ' + d.querySelector('dd')!.textContent),
    ).toEqual(['Request queue: View', 'Cedula (Community Tax Certificate): View, Process', 'Relief & logistics: View, Release relief']);
    e.set('draft', { scope: 'lgu', tabs: {} });
    expect(e.text()).toContain('No page is ticked: they can sign in, but see nothing.');
  });
  it('says so when the last page is taken away, and not on a list that starts empty', () => {
    const saved: Tabs = { payments: { subs: ['transactions'], items: { Transactions: ['View'] } } },
      line = 'No page is ticked: they can sign in, but see nothing.';
    const e = editor(saved, { saved: { scope: 'lgu', tabs: saved } });
    e.open('Payments');
    e.tick('Transactions');
    expect(e.text()).toContain(line);
    e.tick('Transactions');
    expect(e.text()).not.toContain(line);
    e.set('saved', null);
    e.set('draft', { scope: 'lgu', tabs: {} });
    expect(e.text()).not.toContain(line);
  });
});

const catalog = {
  tabs: [
    {
      key: 'support',
      label: 'Support',
      cluster: 'Communication',
      subs: [
        { slug: 'problem-reports', label: 'Problem reports' },
        { slug: 'help-faq', label: 'Help & FAQ' },
      ],
      actions: ['View', 'Reply'],
      item_groups: [],
    },
    {
      key: 'balita',
      label: 'Balita & Events',
      cluster: 'Communication',
      subs: [{ slug: 'events', label: 'Events' }],
      actions: ['View', 'Write', 'Publish'],
      item_groups: [],
    },
  ],
} as unknown as PermissionCatalog;

describe('accessLines (the review before saving access)', () => {
  it('names every page and every action of a section that is given', () => {
    expect(
      accessLines(
        [
          'tab:support',
          'sub:support:problem-reports',
          'sub:support:help-faq',
          'act:support:Problem reports:View',
          'act:support:Problem reports:Reply',
          'act:support:Help & FAQ:View',
        ],
        catalog,
      ),
    ).toEqual(['Support › Problem reports: View, Reply', 'Support › Help & FAQ: View']);
  });
  it("puts a page's actions on one line", () => {
    expect(accessLines(['act:balita:Events:Write', 'act:balita:Events:Publish'], catalog)).toEqual([
      'Balita & Events › Events: Write, Publish',
    ]);
  });
  it('names the barangays, and what the portal no longer lists', () => {
    expect(accessLines(['sub:support:old-page'], catalog, (a) => !a.includes('old-page'))).toEqual([
      'Support › old-page (no longer in the portal)',
    ]);
    expect(accessLines(['action:support:Problem reports:Old action'], catalog, () => false)).toEqual([
      'Support › Problem reports: Old action (no longer in the portal)',
    ]);
    expect(accessLines(['tab:bulletin', 'sub:bulletin:posts', 'act:bulletin:Posts:View'], catalog, () => false)).toEqual([
      'bulletin section (no longer in the portal)',
    ]);
    expect(accessLines(['scope:lgu', 'scope:Tawad'], catalog)).toEqual(['Barangays: whole LGU', 'Barangay: Tawad']);
  });
  it('leaves out ticks that do nothing in the portal, unless nothing else changed', () => {
    const list = permissionCatalog(),
      own = ['act:sakuna:Evacuee monitoring:Check in'];
    expect(accessLines([...own, 'act:sakuna:Evacuee monitoring:Register evacuees'], list)).toEqual([
      'Sakuna › Evacuation centers › Evacuees: Register evacuees',
    ]);
    expect(accessLines(own, list)).toEqual(['Sakuna › Evacuee monitoring: Check in']);
    expect(accessLines(['tab:payments', 'sub:payments:reconciliation', 'act:payments:Reconciliation:View'], list)).toEqual([
      'Payments › Reconciliation: View',
    ]);
  });
});

describe('a removed page named twice', () => {
  it('reads as one line, by its name', () => {
    expect(
      accessLines(['sub:support:old-bulletin', 'item:support:Old bulletin'], catalog, (a) => !a.toLowerCase().includes('bulletin')),
    ).toEqual(['Support › Old bulletin (no longer in the portal)']);
    expect(withoutRepeats(['Support › old-bulletin', 'Support › Old bulletin'])).toEqual(['Support › Old bulletin']);
  });
});
