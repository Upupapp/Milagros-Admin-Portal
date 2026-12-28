import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiClient } from '../../core/api-client';
import { TABS } from '../../core/nav';
import { DashboardHome } from './dashboard-home';

const editor: Person = {
  id: 'synthetic-editor',
  name: 'Synthetic editor',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: 'lgu',
  tabs: { balita: { subs: ['balita-posts', 'events'], items: { 'Balita posts': ['View', 'Write'] } } },
};

describe('The Dashboard of someone with no figures and no queue (28 Dec 2026)', () => {
  it('shows the drafts waiting, the latest posts and the pages in their menu', async () => {
    const get = vi.fn(async (_path: string, o: { query: { status: string } }) => ({
      items: [{ id: o.query.status, title: 'Synthetic ' + o.query.status, updated_at: '2026-12-01T00:00:00Z' }],
      total: 1,
    }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: { current: signal(editor), tabs: () => TABS.filter((t) => t.key === 'balita'), mode: 'api' },
        },
        { provide: ApiClient, useValue: { get } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardHome);
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => el.textContent!.includes('Synthetic Draft') && el.textContent!.includes('Synthetic Published'),
      () => fixture.detectChanges(),
    );
    expect(el.textContent).toContain('Drafts waiting');
    expect(el.textContent).toContain('Your pages');
    expect(el.textContent).toContain('Events');
    expect([...el.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/balita/balita-posts/new')).toBe(true);
  });
});
