import { Component, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { OR_NUMBER, RequestDetail, ServicesApi } from '../../core/services-api';
import { Toasts } from '../../core/toast';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeResidents } from '../../../testing/fake-residents';
import { fakeServices } from '../../../testing/fake-services';
import { until } from '../../../testing/until';
import { LiveWalkIn } from './walk-in';

@Component({ template: 'Another page' })
class OtherPage {}

const NO_LINE = new TypeError('Failed to fetch');

/** The server files every press as a new request, and a paid one as a new payment (desk check B3, 25 Dec 2026). */
describe('a walk-in is filed once (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let svc: ReturnType<typeof fakeServices>;
  /** What comes when the new request's page is opened. */
  let requestPage: () => Promise<Type<unknown>>;

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    fakeResidents(api);
    svc = fakeServices(api);
    requestPage = () => Promise.resolve(OtherPage);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  const counterRequest = (over: Partial<RequestDetail>): RequestDetail => ({
    ...structuredClone(svc.db.requests[0]),
    source: 'Barangay Encoder',
    ...over,
  });
  const posts = () => api.calls.filter((c) => c.method === 'POST' && c.path === '/staff/requests/walk-in').length;

  /** The form, filled in and ready to be filed. */
  async function filled() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'services/:key/new-request', component: LiveWalkIn },
          { path: 'requests/:kind/:id', loadComponent: () => requestPage() },
          { path: '**', component: OtherPage },
        ]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
      ],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/services/dokyu_barangay_clearance/new-request', LiveWalkIn);
    const el = () => harness.routeNativeElement!;
    const text = () => el().textContent!.replace(/\s+/g, ' ');
    const settle = (done: () => boolean) => until(done, () => harness.detectChanges());
    const find = (label: string) =>
      Array.from(el().querySelectorAll<HTMLElement>('button, a')).find((b) => b.textContent!.trim() === label);
    const click = (label: string) => {
      const b = find(label);
      if (!b) throw new Error('No button ' + label + ' in: ' + text());
      b.click();
      harness.detectChanges();
    };
    const type = (label: string, value: string) => {
      const field = Array.from(el().querySelectorAll('label'))
        .find((l) => l.textContent!.includes(label))!
        .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
      field.value = value;
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
      harness.detectChanges();
    };
    const resident = () =>
      Array.from(el().querySelectorAll<HTMLElement>('.pick button')).find((b) => b.textContent!.trim().startsWith('Sample Resident 19 ·'));
    await settle(() => text().includes('Find a verified resident'));
    type('Find a verified resident', 'Sample Resident 19');
    await settle(() => !!resident());
    resident()!.click();
    harness.detectChanges();
    type('Date of Birth', '1990-06-08');
    type('Purpose*', 'Local Employment');
    return { harness, page, router: TestBed.inject(Router), el, text, settle, find, click, type };
  }

  it('keeps the saved request on screen, and never the form, when its page can’t be opened', async () => {
    requestPage = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    api.on(
      (c) =>
        c.method === 'POST' && c.path === '/staff/requests/walk-in'
          ? { status: 201, body: counterRequest({ id: 'req-paid', reference_no: 'DOK-2026-0077', paid: true }) }
          : undefined,
      true,
    );
    const { harness, page, el, text, settle, find, click, type } = await filled();
    Array.from(el().querySelectorAll('label.tick'))
      .find((l) => l.textContent!.includes('The resident paid'))!
      .querySelector('input')!
      .click();
    harness.detectChanges();
    type(OR_NUMBER.label, '7745123');
    click('File the request');
    await settle(() => text().includes('Don’t file it again.'));
    expect(text()).toContain('Request DOK-2026-0077 is filed');
    expect(text()).toContain('It is saved for Sample Resident 19, with the payment.');
    expect(api.calls.find((c) => c.path === '/staff/requests/walk-in')!.body).toMatchObject({ pay_now: 'Onsite', or_number: '7745123' });
    expect(find('Open the request')!.getAttribute('href')).toBe('/requests/dokyu/req-paid');
    expect(find('File the request')).toBeUndefined();
    // The service is read again every few minutes: the form stays closed.
    await page.load();
    harness.detectChanges();
    expect(find('File the request')).toBeUndefined();
    expect(posts()).toBe(1);
  });

  it('reads what was filed before it can be sent again when no clear answer came back', async () => {
    const counter: RequestDetail[] = [];
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/requests')
        return { status: 200, body: { items: counter, total: counter.length, next_cursor: null } };
      if (c.path !== '/staff/requests/walk-in') return undefined;
      // Saved, and the line drops before the answer is in.
      counter.push(
        counterRequest({ id: 'req-old', reference_no: 'DOK-2026-0021', status: 'Released', submitted_at: '2026-11-02T01:00:00.000Z' }),
        counterRequest({ id: 'req-lost', reference_no: 'DOK-2026-0088', submitted_at: '2026-12-25T02:41:00.000Z' }),
      );
      throw NO_LINE;
    }, true);
    const { router, el, text, settle, find, click } = await filled();
    click('File the request');
    await settle(() => text().includes('the request for Sample Resident 19 may already be filed'));
    expect(find('File the request')).toBeUndefined();
    click('Check if it was filed');
    await settle(() => text().includes('DOK-2026-0088'));
    const asked = new URLSearchParams(api.calls.filter((c) => c.path === '/staff/requests').pop()!.search);
    expect(Object.fromEntries(asked)).toMatchObject({
      kind: 'dokyu',
      status: 'all',
      source: 'Barangay Encoder',
      q: 'Sample Resident 19',
    });
    // Newest first, with the time it was filed.
    const newest = 'DOK-2026-0088 · filed 25 Dec 2026, 10:41 AM · Submitted';
    expect(el().querySelector('.pick a')!.textContent!.trim()).toBe(newest);
    expect(posts()).toBe(1);
    click(newest);
    await settle(() => router.url === '/requests/dokyu/req-lost');
  });

  it('can be filed again once the list shows that it was not saved', async () => {
    let drops = 2; // the request, then the first look at the list
    api.on((c) => {
      if (c.path !== '/staff/requests/walk-in' && c.path !== '/staff/requests') return undefined;
      if (drops-- > 0) throw NO_LINE;
      return c.path === '/staff/requests' ? { status: 200, body: { items: [], total: 0, next_cursor: null } } : undefined;
    }, true);
    const { router, text, settle, find, click } = await filled();
    click('File the request');
    await settle(() => !!find('Check if it was filed'));
    click('Check if it was filed');
    await settle(() => text().includes('be reached') && !!find('Check if it was filed'));
    expect(find('File the request')).toBeUndefined();
    click('Check if it was filed');
    await settle(() => text().includes('It was not filed. You can file it now.'));
    click('File the request');
    await settle(() => router.url === '/requests/dokyu/req-new');
    expect(posts()).toBe(2);
  });

  it('sends one request for two quick presses, and leaves alone a person who went to another page meanwhile', async () => {
    const { harness, router, find } = await filled();
    let answer!: (r: RequestDetail) => void;
    const walkIn = vi.spyOn(TestBed.inject(ServicesApi), 'walkIn').mockReturnValue(new Promise((done) => (answer = done)));
    const button = find('File the request')!;
    button.click();
    button.click();
    expect(walkIn).toHaveBeenCalledTimes(1);
    await harness.navigateByUrl('/dokyu/request-queue');
    const opened = vi.spyOn(router, 'navigate');
    answer(counterRequest({ id: 'req-late', reference_no: 'DOK-2026-0090' }));
    await until(() =>
      TestBed.inject(Toasts)
        .list()
        .some((t) => t.text === 'Request DOK-2026-0090 filed for Sample Resident 19.'),
    );
    expect(opened).not.toHaveBeenCalled();
    expect(router.url).toBe('/dokyu/request-queue');
  });
});
