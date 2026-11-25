import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../core/access';
import { ApiClient } from '../core/api-client';
import { PageData } from '../core/page-data';
import type { StaffWorkItem, StaffWorkQueue } from '../pages/live/work-queue';
import { NotificationBell, ago } from './notification-bell';

// The top bar's bell (Kim, 25 Nov 2026): a panel of what waits for me and a red count of what I have not seen. Synthetic data.
const person: Person = {
  id: 'staff-bell',
  name: 'Synthetic staff',
  role: 'Not authority',
  superAdmin: false,
  scope: 'lgu',
  tabs: { dashboard: { subs: ['my-work-queue'], items: {} } },
};
const work = (over: Partial<StaffWorkItem>): StaffWorkItem => ({
  kind: 'verification',
  id: 'v-1',
  ref: 'MM-RES-0001',
  title: 'Verify a resident',
  who: 'Synthetic Resident',
  barangay: 'Tawad',
  status: 'Pending Review',
  since: '2026-11-25T01:00:00Z',
  action: 'Verify',
  link: '',
  ...over,
});
const queue = (items: StaffWorkItem[]): StaffWorkQueue => ({ total: items.length, counts: {}, items });

async function render(get: ReturnType<typeof vi.fn>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { mode: 'api', current: signal(person), signedIn: signal(person) } },
      { provide: ApiClient, useValue: { get } },
      { provide: PageData, useValue: { workQueue: () => [] } },
    ],
  });
  const f = TestBed.createComponent(NotificationBell);
  f.detectChanges();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  f.detectChanges();
  return f;
}

describe('the notification bell', () => {
  afterEach(() => localStorage.clear());

  it('counts what I have not seen, lists it newest first, and clears the count when opened', async () => {
    const get = vi
      .fn()
      .mockResolvedValue(
        queue([
          work({}),
          work({
            kind: 'command_incident',
            id: 'c-1',
            ref: 'IR-0001',
            title: 'Flooded road',
            since: '2026-11-25T03:00:00Z',
            action: 'Dispatch',
          }),
        ]),
      );
    const f = await render(get);
    const el = f.nativeElement as HTMLElement;
    expect(get).toHaveBeenCalledWith('/staff/work-queue', { query: { limit: 50 } });
    expect(el.querySelector('.count')!.textContent).toBe('2');
    (el.querySelector('button.bell') as HTMLButtonElement).click();
    f.detectChanges();
    const rows = el.querySelectorAll('#bell-panel li');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Sakuna');
    expect(rows[0].textContent).toContain('Flooded road: Synthetic Resident');
    expect(rows[1].textContent).toContain('Verification');
    expect(el.querySelectorAll('#bell-panel .dot')).toHaveLength(2);
    expect(el.querySelector('.count')).toBeNull();
    expect(JSON.parse(localStorage.getItem('milagros.bell.seen.staff-bell')!)).toEqual(['command_incident:c-1', 'verification:v-1']);
  });

  it('opens a record from the panel and closes on Escape', async () => {
    const f = await render(vi.fn().mockResolvedValue(queue([work({})])));
    const el = f.nativeElement as HTMLElement;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (el.querySelector('button.bell') as HTMLButtonElement).click();
    f.detectChanges();
    (el.querySelector('#bell-panel li button') as HTMLButtonElement).click();
    f.detectChanges();
    expect(navigate).toHaveBeenCalledWith(['/residents/verification', 'v-1'], {});
    expect(el.querySelector('#bell-panel')).toBeNull();
    (el.querySelector('button.bell') as HTMLButtonElement).click();
    f.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('#bell-panel')).toBeNull();
  });

  it('says how long ago', () => {
    const now = Date.parse('2026-11-25T12:00:00Z');
    expect(ago('2026-11-25T11:59:40Z', now)).toBe('just now');
    expect(ago('2026-11-25T11:30:00Z', now)).toBe('30 min ago');
    expect(ago('2026-11-25T09:00:00Z', now)).toBe('3 h ago');
    expect(ago('2026-11-22T12:00:00Z', now)).toBe('3 d ago');
  });
});
