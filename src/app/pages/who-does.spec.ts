import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { ApiError } from '../core/api-client';
import { WhoCanApi } from '../core/who-can';
import { WhoDoes } from './who-does';

/** Synthetic staff only. */
const holders = (action: string, ...names: string[]) => ({
  action,
  people: names.map((name) => ({
    name,
    role: name,
    super_admin: name.startsWith('Super'),
    barangays: name === 'Support Staff' ? ['Tawad'] : null,
  })),
  total: names.length,
});

async function sign(
  tab: string,
  page: string,
  rights: ReturnType<typeof vi.fn>,
  person: object = { id: 'syn', superAdmin: true, tabs: {} },
) {
  TestBed.configureTestingModule({
    providers: [
      { provide: WhoCanApi, useValue: { enabled: true, rights } },
      { provide: AccessService, useValue: { current: signal(person) } },
    ],
  });
  const f = TestBed.createComponent(WhoDoes);
  f.componentRef.setInput('tab', tab);
  f.componentRef.setInput('page', page);
  f.componentRef.setInput('title', 'Barangay updates');
  f.detectChanges();
  const el = f.nativeElement as HTMLElement,
    text = () => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { f, el, text, look: () => f.detectChanges() };
}

describe('"Who can do what here" beside a page’s title (28 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens a list of what can be done on the page and who may do it', async () => {
    const rights = vi.fn(async (_tab: string, _item: string, actions: string[]) =>
      actions.map((a) => (a === 'View' ? holders(a, 'Municipal Civil Registrar', 'Super Admin') : holders(a, 'Super Admin'))),
    );
    const { el, text, look } = await sign('residents', 'barangay-updates', rights);
    // Nothing is read until somebody asks.
    expect(rights).not.toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('button.ask')!.click();
    await until(() => !!el.querySelector('.right'), look);
    expect(rights.mock.calls[0].slice(0, 2)).toEqual(['residents', 'Barangay updates']);
    const rows = [...el.querySelectorAll('.right')].map((r) => [...r.querySelectorAll('b, li, p')].map((x) => x.textContent!.trim()));
    expect(rows[0]).toEqual(['Open this page and read it', 'Municipal Civil Registrar', 'Super Admin']);
    expect(rows.length).toBeGreaterThan(1);
    expect(text()).toContain('Some steps need two people: whoever sent it can’t approve it too.');
    el.querySelector<HTMLButtonElement>('.end button')!.click();
    look();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says so when nobody has a right yet, and names the area of somebody who works in one barangay', async () => {
    const rights = vi.fn(async (_tab: string, _item: string, actions: string[]) =>
      actions.map((a, i) => (i ? holders(a) : holders(a, 'Support Staff'))),
    );
    const { f, el, text, look } = await sign('residents', 'verification-queue', rights);
    f.componentInstance.show();
    await until(() => !!el.querySelector('.right'), look);
    expect(text()).toContain('Support Staff · only Tawad');
    expect(text()).toContain('Nobody yet. The Super Admin can give this right, in Admin users.');
  });

  it('keeps a way to try again when the names cannot be read', async () => {
    const rights = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async (_t, _i, actions: string[]) => actions.map((a) => holders(a, 'Super Admin')));
    const { f, el, look } = await sign('residents', 'barangay-updates', rights);
    f.componentInstance.show();
    await until(() => !!el.querySelector('button.link'), look);
    el.querySelector<HTMLButtonElement>('button.link')!.click();
    await until(() => !!el.querySelector('.right'), look);
  });

  it('on a server from before this says so, with no Try again that could never work', async () => {
    const rights = vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Route not found'));
    const { f, el, text, look } = await sign('residents', 'barangay-updates', rights);
    f.componentInstance.show();
    await until(() => text().includes('after the next update of the server'), look);
    expect(el.querySelector('button.link')).toBeNull();
  });

  it('asks only about the parts this person can open: the server names nobody to anyone else', async () => {
    const rights = vi.fn(async (_tab: string, _item: string, actions: string[]) => actions.map((x) => holders(x, 'Super Admin'))),
      person = (items: Record<string, string[]>) => ({ id: 'syn', superAdmin: false, tabs: { sakuna: { subs: ['hotlines'], items } } });
    const { f, el, look } = await sign('sakuna', 'hotlines', rights, person({ Hotlines: ['View'] }));
    f.componentInstance.show();
    await until(() => !!el.querySelector('.right'), look);
    expect(rights.mock.calls.map((c) => c[1])).toEqual(['Hotlines']);
    TestBed.resetTestingModule();
    const none = await sign('sakuna', 'hotlines', rights, person({}));
    expect(none.f.componentInstance.any()).toBe(false);
  });

  it('has no sign where there is nobody to look for: a page that only shows', async () => {
    const { f, el } = await sign('digital-id', 'qr-scan-log', vi.fn());
    expect(f.componentInstance.any()).toBe(false);
    expect(el.querySelector('button')).toBeNull();
    f.componentInstance.show();
    f.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });
});
