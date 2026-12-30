import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { ReliefApi } from '../../core/relief-api';
import { ReliefLists, ReliefListsApi } from '../../core/relief-lists-api';
import { until } from '../../../testing/until';
import { ReliefListsCard } from './relief-lists-card';

// S9 (decided 26 Dec 2026): the lists of a relief operation, on its page. Sample data only.
const unit = { unit_code: 'pack', precision: 0 };
const program = {
  key: 'food',
  label: 'Sample food packs',
  item: { id: 'i1', label: 'Family food pack' },
  unit,
  quantity: '1',
  allowance: '1 pack every 3 days',
};
const list = {
  id: 'l1',
  version: 1,
  cycle_id: 'c1',
  name: 'Covered court',
  status: 'approved' as const,
  program: { key: 'food', label: 'Sample food packs' },
  item: program.item,
  unit,
  quantity: '1',
  allowance: program.allowance,
  sources: [],
  made_by: 'MSWDO Staff 1',
  made_at: '2026-12-26T01:00:00Z',
  approved_by: 'MSWDO Head',
  approved_at: '2026-12-26T02:00:00Z',
  families: 80,
  given: 12,
};
const lists = (over: Partial<ReliefLists> = {}): ReliefLists => ({
  items: [],
  can: { make: true, approve: false, hand_out: false },
  why_not: null,
  programs: [program],
  served_family_ids: [],
  ...over,
});

async function setup(first: ReliefLists | ApiError) {
  const api = {
    lists: first instanceof ApiError ? vi.fn().mockRejectedValue(first) : vi.fn().mockResolvedValue(first),
    make: vi.fn(),
  };
  const barangays = vi.fn().mockResolvedValue([
    { id: 'b1', name: 'Tawad' },
    { id: 'b2', name: 'Bangad' },
  ]);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal({ superAdmin: false, scope: 'lgu' }), signedIn: signal({}) } },
      { provide: ReliefListsApi, useValue: api },
      { provide: ReliefApi, useValue: { barangays } },
    ],
  });
  const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(ReliefListsCard);
  fixture.componentRef.setInput('operation', 'c1');
  const el = fixture.nativeElement as HTMLElement;
  const text = () => {
    fixture.detectChanges();
    return el.textContent!.replace(/\s+/g, ' ');
  };
  const press = (label: string) => {
    text();
    const b = [...el.querySelectorAll('button')].find((x) => x.textContent!.trim().startsWith(label));
    if (!b) throw new Error('No button "' + label + '" in: ' + text());
    b.click();
    fixture.detectChanges();
  };
  await until(() => api.lists.mock.calls.length > 0, text);
  await fixture.whenStable();
  return { api, el, text, press, go, fixture };
}

describe('relief by list on an operation’s page', () => {
  it('names each list with how far it is, and leads to it', async () => {
    const s = await setup(lists({ items: [list] }));
    await until(() => s.text().includes('Covered court'));
    expect(s.text()).toContain('12 of 80 families got their pack');
    expect(s.el.querySelector('a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/lists/l1');
  });

  it('30 Dec 2026: a first read that failed says so with Try again; the card was left out without a word', async () => {
    const s = await setup(new ApiError(503, 'SERVICE_UNAVAILABLE', 'x'));
    await until(() => s.text().includes('The lists could not be read.'));
    expect(s.el.querySelector('h2')!.textContent).toBe('Relief by list');
    s.api.lists.mockResolvedValue(lists({ items: [list] }));
    s.press('Try again');
    await until(() => s.text().includes('Covered court'));
    expect(s.text()).not.toContain('could not be read');
    expect(s.el.querySelectorAll('h2')).toHaveLength(1);
  });

  it('makes a list from the centers and the damage reports, and opens it; a lost answer is sent again as it was', async () => {
    const s = await setup(lists());
    await until(() => s.text().includes('Make a list'));
    s.press('Make a list');
    s.api.make.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x')).mockResolvedValueOnce({ list: { id: 'l9' } });
    s.press('Make the list');
    await until(() => s.text().includes('Send again'));
    s.press('Send again');
    await until(() => s.go.mock.calls.length > 0);
    expect(s.go).toHaveBeenCalledWith(['/sakuna/relief-and-logistics/lists', 'l9']);
    expect(s.api.make.mock.calls[0]).toEqual(s.api.make.mock.calls[1]);
    expect(s.api.make).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ program_key: 'food', sources: ['centers', 'damage'], barangay_ids: [] }),
    );
  });

  it('says what has to happen first when no program gives relief here', async () => {
    const s = await setup(lists({ why_not: 'NO_PROGRAM', programs: [] }));
    await until(() => s.text().includes('Add a program above first'));
    expect(s.text()).not.toContain('Make a list');
  });

  it('stays away without a disaster, and on an older server', async () => {
    const none = await setup(lists({ why_not: 'NO_DISASTER', programs: [] }));
    expect(none.text().trim()).toBe('');
    TestBed.resetTestingModule();
    const old = await setup(new ApiError(404, 'NOT_FOUND', 'x'));
    expect(old.text().trim()).toBe('');
  });
});
