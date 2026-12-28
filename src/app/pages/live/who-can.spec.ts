import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { StaffName, WhoCan, WhoCanApi, WhoCanRound, anyOf, staffArea, staffName } from '../../core/who-can';
import { WhoCanNote } from './who-can';

/** Synthetic staff only. */
const staff = (name: string, role = name, over: Partial<StaffName> = {}): StaffName => ({
  name,
  role,
  super_admin: false,
  barangays: null,
  ...over,
});
const sender: Person = {
  id: 'syn-sender',
  name: 'Super Admin 2',
  role: 'Super Admin',
  superAdmin: false,
  scope: 'municipality',
  tabs: {},
} as unknown as Person;
const answer = (over: Partial<WhoCan> = {}): WhoCan => ({
  waiting: true,
  mine: false,
  needs: { item: 'Barangay updates', action: 'Approve moves' },
  people: [staff('Municipal Civil Registrar'), staff('Super Admin')],
  total: 2,
  ...over,
});

@Component({
  imports: [WhoCanNote],
  template: `<app-who-can
    step="barangay-update"
    [record]="record()"
    [version]="version()"
    lead="This update waits for approval."
    mine="You sent this update, so somebody else approves it."
    verb="approve or reject it"
    orElse="the Civil Registrar’s office or another Super Admin"
  />`,
})
class Page {
  readonly record = signal('u-1');
  readonly version = signal(1);
}

async function note(record: ReturnType<typeof vi.fn>, person = sender, enabled = true) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: WhoCanApi, useValue: { enabled, record, rights: vi.fn() } },
      { provide: AccessService, useValue: { current: signal(person) } },
    ],
  });
  const f = TestBed.createComponent(Page);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement,
    text = () => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return {
    f,
    el,
    text,
    says: (part: string) =>
      until(
        () => text().includes(part),
        () => f.detectChanges(),
      ),
  };
}

describe('a page that waits for somebody else says who (28 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('names the people who can, with the role where the name does not say it', async () => {
    const read = vi.fn().mockResolvedValue(answer({ people: [staff('Ana Reyes', 'Municipal Civil Registrar'), staff('Super Admin')] }));
    const { text, says } = await note(read);
    // Until the names are here, the roles say it: the reader is never left with half a sentence.
    expect(text()).toBe(
      'This update waits for approval. Who can approve or reject it: the Civil Registrar’s office or another Super Admin.',
    );
    await says('Ana Reyes');
    expect(read).toHaveBeenCalledWith('barangay-update', 'u-1');
    expect(text()).toBe(
      'This update waits for approval. Who can approve or reject it: Ana Reyes (Municipal Civil Registrar) or Super Admin.',
    );
  });

  it('tells whoever sent it that somebody else decides', async () => {
    const { text, says } = await note(vi.fn().mockResolvedValue(answer({ mine: true, people: [staff('Super Admin')], total: 1 })));
    await says('You sent');
    expect(text()).toBe('You sent this update, so somebody else approves it. Who can approve or reject it: Super Admin.');
  });

  it('says the roles when the names cannot be read (an older server, no signal)', async () => {
    const read = vi.fn().mockRejectedValue(new Error('404'));
    const { f, text } = await note(read);
    await until(
      () => read.mock.calls.length > 0,
      () => f.detectChanges(),
    );
    await f.whenStable();
    f.detectChanges();
    expect(text()).toContain('Who can approve or reject it: the Civil Registrar’s office or another Super Admin.');
  });

  it('is gone once the record is decided, and reads again when the record changes', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(answer())
      .mockResolvedValue(answer({ waiting: false, people: [], total: 0 }));
    const { f, el, says } = await note(read);
    await says('Municipal Civil Registrar');
    f.componentInstance.version.set(2);
    await until(
      () => !el.querySelector('.who'),
      () => f.detectChanges(),
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads the names again with the page’s Refresh, and never shows those of the record before', async () => {
    let late: (a: WhoCan) => void = () => undefined;
    const read = vi
      .fn()
      .mockResolvedValueOnce(answer({ people: [], total: 0 }))
      .mockResolvedValueOnce(answer({ people: [staff('Ana Reyes', 'Municipal Civil Registrar')], total: 1 }))
      .mockReturnValueOnce(new Promise<WhoCan>((done) => (late = done)));
    const { f, text, says } = await note(read);
    await says('Nobody else can');
    // The Super Admin gave the right meanwhile, and Refresh is pressed.
    TestBed.inject(WhoCanRound).next();
    await says('Ana Reyes');
    f.componentInstance.record.set('u-2');
    f.detectChanges();
    f.detectChanges();
    expect(text()).not.toContain('Ana Reyes');
    expect(text()).toContain('the Civil Registrar’s office or another Super Admin');
    late(answer({ people: [staff('Health Officer')], total: 1 }));
    await says('Health Officer');
  });

  it('says what has to happen when nobody can: whoever gives rights gets the way there', async () => {
    const nobody = vi.fn().mockResolvedValue(answer({ people: [], total: 0 }));
    const first = await note(nobody);
    await first.says('Nobody else can');
    expect(first.text()).toContain('Ask the Super Admin to give somebody the right “Approve moves” on Barangay updates, in Admin users.');
    expect(first.el.querySelector('a')).toBeNull();
    TestBed.resetTestingModule();
    const admin = await note(nobody, { ...sender, superAdmin: true });
    await admin.says('Nobody else can');
    expect(admin.text()).toContain('Give somebody the right “Approve moves” on Barangay updates, in Admin users.');
    expect(admin.el.querySelector('a')!.getAttribute('href')).toBe('/access/admin-users');
    // The Mayor and HR open Admin users too, but only to look (29 Dec 2026).
    TestBed.resetTestingModule();
    const looks = await note(nobody, { ...sender, tabs: { access: { subs: ['admin-users'], items: { 'Admin users': ['View'] } } } });
    await looks.says('Nobody else can');
    expect(looks.text()).toContain('Ask the Super Admin to give somebody the right');
    expect(looks.el.querySelector('a')).toBeNull();
  });

  it('about a right on a page: names the area of whoever works in some barangays only, and says nothing without a word to say', async () => {
    const rights = vi
        .fn()
        .mockResolvedValue([{ action: 'Verify', people: [staff('Support Staff', 'Support Staff', { barangays: ['Tawad'] })], total: 1 }]),
      open = (barangay: string) => {
        TestBed.configureTestingModule({
          providers: [
            provideRouter([]),
            { provide: WhoCanApi, useValue: { enabled: true, record: vi.fn(), rights } },
            { provide: AccessService, useValue: { current: signal(sender) } },
          ],
        });
        const f = TestBed.createComponent(WhoCanNote),
          put = (o: Record<string, unknown>) => Object.entries(o).forEach(([k, v]) => f.componentRef.setInput(k, v));
        put({ tab: 'residents', item: 'Verification queue', action: 'Verify', barangay, verb: 'approve or reject a resident' });
        f.detectChanges();
        return { f, text: () => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ').trim() };
      };
    // The list of the whole town: Support Staff decides for Tawad only.
    const town = open('');
    // Until the names are here there is nothing to say, so no empty box either.
    expect((town.f.nativeElement as HTMLElement).querySelector('.who')).toBeNull();
    await until(
      () => town.text().includes('Support Staff'),
      () => town.f.detectChanges(),
    );
    expect(town.text()).toBe('Who can approve or reject a resident: Support Staff · only Tawad.');
    TestBed.resetTestingModule();
    const one = open('Tawad');
    await until(
      () => one.text().includes('Support Staff'),
      () => one.f.detectChanges(),
    );
    expect(one.text()).toBe('Who can approve or reject a resident: Support Staff.');
    expect(rights).toHaveBeenLastCalledWith('residents', 'Verification queue', ['Verify'], 'Tawad');
  });

  it('puts names together as people say them', () => {
    expect(anyOf([])).toBe('');
    expect(anyOf(['A'])).toBe('A');
    expect(anyOf(['A', 'B'])).toBe('A or B');
    expect(anyOf(['A', 'B', 'C', 'D'])).toBe('A, B, C or D');
    expect(anyOf(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C or 2 others');
    // The server names at most 12 and says how many there are.
    expect(anyOf(['A', 'B', 'C', 'D'], 5)).toBe('A, B, C or 2 others');
    expect(staffName(staff('Super Admin 2', 'Super Admin'))).toBe('Super Admin 2');
    expect(staffName(staff('Ana Reyes', 'MSWDO head'))).toBe('Ana Reyes (MSWDO head)');
    expect(staffName(staff('', 'MSWDO head'))).toBe('MSWDO head');
    expect(staffArea(staff('Support Staff', 'Support Staff', { barangays: ['Tawad'] }))).toBe('Support Staff · only Tawad');
    expect(staffArea(staff('Support Staff', 'Support Staff', { barangays: ['A', 'B', 'C', 'D'] }))).toBe(
      'Support Staff · only 4 barangays',
    );
  });
});
