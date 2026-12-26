import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Toasts } from '../../core/toast';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';

const OFF = 'Residents cannot send privacy requests from the app yet. The app tells them to write by e-mail.';

describe('Privacy requests: the officer, the switch and recording a request', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;
  let settings: Record<string, unknown>;

  /** The new calls, as the contract writes them. `served: false` is an older server. */
  function serve() {
    api.on((c) => {
      if (c.path === '/staff/privacy-settings') {
        if (c.method === 'GET') return { status: 200, body: { ...settings } };
        const { expected_version, ...b } = c.body as Record<string, unknown>;
        if (expected_version !== settings['version'])
          return envelope(409, 'VERSION_CONFLICT', 'x', { details: { expected: expected_version, actual: settings['version'] } });
        settings = { ...settings, ...b, version: Number(settings['version']) + 1 };
        return { status: 200, body: { ...settings } };
      }
      if (c.path === '/staff/privacy-requests/residents')
        return {
          status: 200,
          body: {
            items: c.search.includes('sample')
              ? [{ id: 'u9', name: 'Sample Resident 09', barangay: 'Tawad', resident_no: 'TEST-0009', mobile_masked: '•••• 0009' }]
              : [],
          },
        };
      if (c.path === '/staff/privacy-requests' && c.method === 'POST') {
        const b = c.body as Record<string, unknown>;
        if (b['type'] === 'access') return envelope(409, 'PRIVACY_REQUEST_OPEN', 'x', { details: { ref: 'DP-2026-0001', id: 'pr1' } });
        const row = {
          ...fa.db['privacy'][0],
          id: 'pr9',
          ref: 'DP-2026-0009',
          type: b['type'],
          details: b['details'],
          received_via: b['received_via'],
          recorded_by: 'Super Admin',
        };
        fa.db['privacy'].unshift(row);
        return { status: 201, body: row };
      }
      return undefined;
    }, true);
  }

  async function open(who = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/support/privacy-requests');
    const body = harness.routeNativeElement!.ownerDocument.body;
    const q = <T extends HTMLElement>(sel: string) => [...body.querySelectorAll<T>(sel)];
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    await settle(() => text().includes('DP-2026-0001'));
    const button = (l: string, within = '') => q<HTMLButtonElement>(within + ' button').find((b) => b.textContent!.trim() === l)!;
    const click = (l: string, within = '') => {
      button(l, within).click();
      harness.detectChanges();
    };
    const field = (l: string) =>
      q('label')
        .find((x) => x.textContent!.trim().startsWith(l))!
        .querySelector<HTMLInputElement>('input, textarea')!;
    const type = (l: string, v: string) => {
      field(l).value = v;
      field(l).dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    const tick = (l: string) => {
      field(l).click();
      harness.detectChanges();
    };
    return { q, settle, text, button, click, field, type, tick };
  }
  const calls = (path: string, method: string) => api.calls.filter((c) => c.path === path && c.method === method);
  const toasts = () =>
    TestBed.inject(Toasts)
      .list()
      .map((t) => t.text);

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
    settings = { officer_name: null, office_email: null, office_phone: null, in_app_requests: false, version: 0, can_edit: true };
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('shows neither the card nor the button on an older server', async () => {
    const p = await open();
    await p.settle(() => calls('/staff/privacy-settings', 'GET').length > 0);
    expect(p.text()).not.toContain('Data Protection Officer');
    expect(p.button('Record a request')).toBeUndefined();
    expect(p.q('app-privacy-tools [role=alert]')).toHaveLength(0);
  });

  it('fills in the officer, then turns requests on after asking; nothing is prefilled', async () => {
    serve();
    const p = await open();
    await p.settle(() => p.text().includes(OFF));
    expect(p.q('app-privacy-tools dd').map((d) => d.textContent)).toEqual(['Not set', 'Not set', 'Not set']);
    p.click('Change');
    const SWITCH = 'Let residents send privacy requests from the app';
    expect([p.field("Officer's name").value, p.field('Office e-mail').value, p.field('Office phone').value]).toEqual(['', '', '']);
    expect(p.field(SWITCH).disabled).toBe(true);
    expect(p.text()).toContain('Fill in the name, e-mail and phone first.');
    p.type("Officer's name", 'Sample Officer');
    p.type('Office e-mail', 'sample');
    p.type('Office phone', '000 0000');
    expect(p.text()).toContain('Office e-mail: write the whole address, with the @.');
    expect(p.button('Save').disabled).toBe(true);
    p.type('Office e-mail', 'privacy@example.com');
    p.tick(SWITCH);
    p.click('Save');
    expect(p.text()).toContain('Turn on privacy requests');
    expect(calls('/staff/privacy-settings', 'PUT')).toHaveLength(0);
    p.click('Turn on');
    await p.settle(() => p.text().includes('Residents can send privacy requests from the app.'));
    expect(calls('/staff/privacy-settings', 'PUT')[0].body).toEqual({
      officer_name: 'Sample Officer',
      office_email: 'privacy@example.com',
      office_phone: '000 0000',
      in_app_requests: true,
      expected_version: 0,
    });
    expect(toasts()).toContain('Privacy settings saved.');

    // While it is on, the three cannot be emptied; turning it off is always possible.
    p.click('Change');
    p.type('Office phone', '');
    expect(p.button('Save').disabled).toBe(true);
    p.tick(SWITCH);
    p.click('Save');
    expect(p.text()).toContain('The app goes back to e-mail only. Requests already sent stay here.');
    p.click('Turn off');
    await p.settle(() => p.text().includes(OFF));
    expect(settings).toMatchObject({ office_phone: null, in_app_requests: false });
  });

  it('keeps what was typed when someone else saved the settings first', async () => {
    serve();
    const p = await open();
    await p.settle(() => p.text().includes(OFF));
    p.click('Change');
    p.type("Officer's name", 'Sample Officer');
    settings = { ...settings, officer_name: 'Sample Officer Two', version: 4 };
    p.click('Save');
    await p.settle(() => p.text().includes('Someone else changed these settings.'));
    expect(p.text()).toContain('They now say: Sample Officer Two, Not set, Not set');
    expect(p.field("Officer's name").value).toBe('Sample Officer');
    p.click('Save');
    await p.settle(() => settings['officer_name'] === 'Sample Officer');
  });

  it('is read-only for anyone but the Super Admin', async () => {
    settings['can_edit'] = false;
    serve();
    const p = await open();
    await p.settle(() => p.text().includes('Only the Super Admin can change this.'));
    expect(p.button('Change')).toBeUndefined();
  });

  it('records a correction made at the counter and opens it', async () => {
    serve();
    const p = await open();
    await p.settle(() => !!p.button('Record a request'));
    p.click('Record a request');
    expect(p.text()).toContain('Still needed: Resident, What they ask for, How it was received.');
    p.type('Resident', 'zzz');
    await p.settle(() => p.text().includes('Someone without an app account cannot be recorded here.'));
    p.type('Resident', 'sample');
    await p.settle(() => p.q('.found button').length === 1);
    expect(p.q('.found button')[0].textContent).toContain('Tawad · TEST-0009 · •••• 0009');
    p.q('.found button')[0].click();
    // The pressed row is gone, so the keyboard goes on from the resident who was picked.
    await p.settle(() => document.activeElement === p.button('Choose another'));
    p.tick('Correct their data');
    p.tick('At the counter');
    p.type('What is wrong, and what it should say', 'Too short');
    expect(p.button('Record request').disabled).toBe(true);
    p.type('What is wrong, and what it should say', 'The birth year is wrong. It should be 1990.');
    p.click('Record request');
    await p.settle(() => p.q('#pk-h').some((h) => h.textContent === 'DP-2026-0009'));
    expect(calls('/staff/privacy-requests', 'POST')[0].body).toEqual({
      resident_id: 'u9',
      type: 'correct',
      details: 'The birth year is wrong. It should be 1990.',
      received_via: 'counter',
    });
    expect(toasts()).toContain('DP-2026-0009 is recorded. The resident is told in the app.');
    expect(p.text()).toContain('At the counter, recorded by Super Admin');
    expect(p.button('Record request')).toBeUndefined();
  });

  it('names the request already open and leads to it', async () => {
    serve();
    const p = await open();
    await p.settle(() => !!p.button('Record a request'));
    p.click('Record a request');
    p.type('Resident', 'sample');
    await p.settle(() => p.q('.found button').length === 1);
    p.q('.found button')[0].click();
    p.tick('Copy of their data');
    p.tick('By e-mail');
    p.click('Record request');
    await p.settle(() => p.text().includes('This resident already has an open request of this kind (DP-2026-0001).'));
    p.click('Open that request');
    await p.settle(() => p.q('#pk-h').some((h) => h.textContent === 'DP-2026-0001'));
  });
});
