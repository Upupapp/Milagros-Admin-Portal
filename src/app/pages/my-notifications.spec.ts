import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it } from 'vitest';
import { until } from '../../testing/until';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { load, save } from '../core/persist';
import { Toasts } from '../core/toast';

// My work queue (owner, 27 Nov 2026), in the sample-data build: Waiting for action with one filter row over the
// lanes, and System notices with one filter row over the notices by day.
async function open(url: string, as = 'sa', keep = false) {
  if (!keep) localStorage.clear();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn(as);
  await harness.navigateByUrl(url);
  harness.detectChanges();
  const body = harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body.querySelectorAll<T>('main ' + sel));
  const tick = () => harness.detectChanges();
  const click = (el: Element) => {
    (el as HTMLElement).click();
    tick();
  };
  const field = (label: string) =>
    q<HTMLLabelElement>('.filters label')
      .find((l) => text(l).startsWith(label))!
      .querySelector<HTMLSelectElement & HTMLInputElement>('select, input')!;
  const choose = (label: string, value: string) => {
    const s = field(label);
    s.value = value;
    s.dispatchEvent(new Event('change'));
    tick();
  };
  const check = (label: string, on = true) => {
    const box = q<HTMLLabelElement>('.filters label.chk')
      .find((l) => text(l) === label)!
      .querySelector('input')!;
    box.checked = on;
    box.dispatchEvent(new Event('change'));
    tick();
  };
  const search = (value: string) => {
    const box = q<HTMLInputElement>('.filters input[type=search]')[0];
    box.value = value;
    box.dispatchEvent(new Event('input'));
    tick();
  };
  return { harness, body, q, tick, click, field, choose, check, search };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
/** "3 h waiting" or "2 d waiting" in hours. */
const hours = (card: Element) => {
  const m = /(\d+) (min|h|d) waiting/.exec(text(card.querySelector('.age')!))!;
  return Number(m[1]) * (m[2] === 'd' ? 24 : m[2] === 'h' ? 1 : 1 / 60);
};

describe('My work queue › Waiting for action', () => {
  const cards = (t: Awaited<ReturnType<typeof open>>) => {
    for (const more of t.q('.lane .more').filter((b) => text(b).startsWith('Show all'))) t.click(more);
    return t.q('li.card-item');
  };

  it('is titled My work queue, opens on Waiting for action, and counts both tabs', async () => {
    const t = await open('/dashboard/my-work-queue');
    expect(text(t.q('h1')[0])).toBe('My work queue');
    const tabs = t.q('[role=tab]').map(text);
    expect(tabs[0]).toMatch(/^Waiting for action \d+$/);
    expect(tabs[1]).toBe('System notices 3 new');
    expect(t.q('[role=tab]')[0].getAttribute('aria-selected')).toBe('true');
    expect(t.q('.lane').length).toBeGreaterThan(0);
  });

  it('narrows the lanes with each filter, and Clear filters brings everything back', async () => {
    const t = await open('/dashboard/my-work-queue');
    const all = cards(t).length;
    expect(all).toBeGreaterThan(10);
    // Search by reference, name or barangay.
    t.search('DOK-2026-1188');
    expect(
      cards(t)
        .map(text)
        .every((c) => c.includes('DOK-2026-1188')),
    ).toBe(true);
    expect(cards(t)).toHaveLength(1);
    t.search('Tawad');
    expect(cards(t).length).toBeLessThan(all);
    expect(
      cards(t)
        .map(text)
        .every((c) => c.includes('Tawad')),
    ).toBe(true);
    t.search('');
    // Stage: only that lane, with its count in the dropdown.
    const stage = Array.from(t.field('Stage').options).map(text);
    expect(stage[0]).toBe('All stages');
    expect(stage.slice(1).every((o) => /^(To check|To approve|In progress|Ready to release|Other) \(\d+\)$/.test(o))).toBe(true);
    t.choose('Stage', 'release');
    expect(t.q('.lane h3').map(text)).toEqual(['Ready to release']);
    expect(cards(t).length).toBeLessThan(all);
    t.choose('Stage', '');
    // Kind, with counts.
    const kinds = Array.from(t.field('Kind').options).map(text);
    expect(kinds[0]).toBe('All kinds (' + all + ')');
    expect(kinds).toContain('Tulong (' + cards(t).filter((c) => text(c).startsWith('Tulong')).length + ')');
    t.choose('Kind', 'Tulong');
    expect(cards(t).length).toBeLessThan(all);
    expect(cards(t).every((c) => text(c).startsWith('Tulong'))).toBe(true);
    t.choose('Kind', '');
    // Waiting: over three days.
    t.choose('Waiting', '3');
    const old = cards(t);
    expect(old.length).toBeGreaterThan(0);
    expect(old.length).toBeLessThan(all);
    expect(old.every((c) => hours(c) >= 72)).toBe(true);
    t.choose('Waiting', '0');
    // Sort: oldest first, or newest first, inside each lane.
    const lane = () => Array.from(t.q('.lane')[0].querySelectorAll('li.card-item')).map(hours);
    const oldest = lane();
    expect(oldest).toEqual([...oldest].sort((a, b) => b - a));
    t.choose('Sort', 'new');
    const newest = lane();
    expect(newest).toEqual([...newest].sort((a, b) => a - b));
    // Nothing matches: say so, and clear.
    t.search('no such record anywhere');
    expect(text(t.q('.none')[0])).toContain('No work matches these filters.');
    t.click(t.q('.none button')[0]);
    expect(cards(t)).toHaveLength(all);
  });

  it('shows what is new since my last visit', async () => {
    const t = await open('/dashboard/my-work-queue');
    const all = cards(t).length;
    // A first visit: everything is new to me.
    t.check('New since my last visit');
    expect(cards(t)).toHaveLength(all);
    // The next visit: nothing new, until a record arrives that the last visit did not see.
    const seen = load<string[]>('work-visit.sa', []);
    expect(seen).toHaveLength(all);
    save('work-visit.sa', seen.slice(1));
    const t2 = await open('/dashboard/my-work-queue', 'sa', true);
    t2.check('New since my last visit');
    const fresh = cards(t2);
    expect(fresh).toHaveLength(1);
    expect(text(fresh[0].querySelector('.pill')!)).toBe('New');
    const t3 = await open('/dashboard/my-work-queue', 'sa', true);
    t3.check('New since my last visit');
    expect(text(t3.q('.none')[0])).toContain('No work matches these filters.');
  });
});

describe('My work queue › System notices', () => {
  const notices = (t: Awaited<ReturnType<typeof open>>) => t.q('li.notice').map(text);

  it('opens from the address, lists the sample notices by day, and links only where the person can go', async () => {
    const t = await open('/dashboard/my-work-queue?tab=system');
    expect(t.q('[role=tab]')[1].getAttribute('aria-selected')).toBe('true');
    expect(t.q('h3.day').map(text)[0]).toBe('Today');
    expect(notices(t)).toHaveLength(6);
    expect(t.q('li.notice.unread')).toHaveLength(3);
    const links = t.q<HTMLAnchorElement>('li.notice a').map((a) => a.getAttribute('href'));
    expect(links).toContain('/residents/resident-registry');
    // Switching tabs keeps the address in step.
    t.click(t.q('[role=tab]')[0]);
    await until(
      () => TestBed.inject(Router).url === '/dashboard/my-work-queue',
      () => t.tick(),
    );
    expect(t.q('.lane').length).toBeGreaterThan(0);
    // MSWDO Staff 2 does not hold Notifications › Delivery log: that notice has no link for them.
    const m = await open('/dashboard/my-work-queue?tab=system', 'mswdo2');
    const row = m.q('li.notice').find((li) => text(li).includes('could not be delivered'))!;
    expect(row.querySelector('a')).toBeNull();
    expect(text(row)).toContain('Mark as read');
  });

  it('narrows the notices with each filter', async () => {
    const t = await open('/dashboard/my-work-queue?tab=system');
    const options = Array.from(t.field('Category').options).map(text);
    expect(options).toEqual([
      'All categories (3)',
      'Imports and exports (1)',
      'Advisories and broadcasts (1)',
      'Access and accounts (1)',
      'Sakuna reports',
      'Requests and applications',
      'System updates',
    ]);
    t.choose('Category', 'files');
    expect(notices(t)).toHaveLength(2);
    expect(notices(t).every((n) => /^(Imports|Exports) · /.test(n))).toBe(true);
    t.choose('Category', '');
    t.check('Unread only');
    expect(notices(t)).toHaveLength(3);
    t.check('Unread only', false);
    t.choose('Date', 'today');
    expect(t.q('h3.day').map(text)).toEqual(['Today']);
    expect(notices(t).length).toBeLessThan(6);
    t.choose('Date', '7d');
    t.search('Typhoon');
    await until(
      () => notices(t).length === 1,
      () => t.tick(),
    );
    expect(notices(t)[0]).toContain('Disaster started: Sample Typhoon');
    t.search('nothing like this');
    await until(
      () => t.q('.nil').length === 1,
      () => t.tick(),
    );
    expect(text(t.q('.nil .hint')[0])).toBe('No notices match these filters.');
    t.click(t.q('.nil button')[0]);
    await until(
      () => notices(t).length === 6,
      () => t.tick(),
    );
  });

  it('marks one or all notices read, and the bell follows', async () => {
    const t = await open('/dashboard/my-work-queue?tab=system');
    const bell = () => Number(text(t.body.querySelector('header .bell .count')!));
    const before = bell();
    const row = () => t.q('li.notice').find((li) => text(li).includes('Your access changed'))!;
    t.click(row().querySelector('button')!);
    await until(
      () => !row().classList.contains('unread'),
      () => t.tick(),
    );
    expect(bell()).toBe(before - 1);
    t.click(t.q('.filters button.linkish')[0]);
    await until(
      () => !t.q('li.notice.unread').length,
      () => t.tick(),
    );
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((x) => x.text),
    ).toContain('2 notices marked as read.');
    expect(t.q<HTMLButtonElement>('.filters button.linkish')[0].disabled).toBe(true);
    expect(text(t.q('[role=tab]')[1])).toBe('System notices');
    // Read marks stay after a reload.
    const again = await open('/dashboard/my-work-queue?tab=system', 'sa', true);
    expect(again.q('li.notice.unread')).toHaveLength(0);
  });
});

describe('Post a notice to all staff (Notifications › Broadcasts)', () => {
  it('is on Broadcasts for the Super Admin only, not on System settings, and the notice reaches the System notices', async () => {
    expect((await open('/settings/barangays')).q('.announce')).toHaveLength(0);
    const t = await open('/notifications/broadcasts');
    expect(t.q('.announce')).toHaveLength(0); // a button, not a card on the page
    t.click(t.q<HTMLButtonElement>('button').find((b) => text(b) === 'Notice to all staff')!);
    expect(text(t.q('.announce h2')[0])).toBe('Post a notice to all staff');
    const title = t.q<HTMLInputElement>('.announce input[name=title]')[0];
    const submit = t.q<HTMLButtonElement>('.announce button[type=submit]')[0];
    expect(submit.disabled).toBe(true);
    title.value = 'Sample planned maintenance on Sunday';
    title.dispatchEvent(new Event('input'));
    const link = t.q<HTMLInputElement>('.announce input[name=link]')[0];
    link.value = 'https://example.test';
    link.dispatchEvent(new Event('input'));
    t.tick();
    t.click(submit);
    expect(text(t.q('.announce [role=alert]')[0])).toContain('starts with /');
    link.value = '/sakuna/hotlines';
    link.dispatchEvent(new Event('input'));
    t.tick();
    t.click(submit);
    await until(
      () =>
        TestBed.inject(Toasts)
          .list()
          .some((x) => /^Notice sent to \d+ staff\.$/.test(x.text)),
      () => t.tick(),
    );
    expect(t.q('.announce')).toHaveLength(0); // the pop-up closes once it is sent
    // Another staff person finds it under System updates.
    const m = await open('/dashboard/my-work-queue?tab=system', 'mswdo2', true);
    m.choose('Category', 'system');
    expect(m.q('li.notice').map(text)[0]).toContain('Sample planned maintenance on Sunday');
    // Nobody else has the form, not even on the same page.
    const viewer = await open('/notifications/broadcasts', 'viewer');
    expect(viewer.q('h1').length).toBe(1);
    expect(viewer.q('.announce')).toHaveLength(0);
    expect(viewer.q('button').some((b) => text(b) === 'Notice to all staff')).toBe(false);
  });
});
