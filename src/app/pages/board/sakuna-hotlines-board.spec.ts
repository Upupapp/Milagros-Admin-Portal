import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Call, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';
import { SakunaHotlinesBoard } from './sakuna-hotlines-board';

/**
 * Test matrix E6.1 (24 Dec 2026, FI-55): the Hotlines list narrowed to a disaster, with the same disaster list, link
 * (?event=) and words as the Coordination directory. All contacts and disasters are synthetic.
 */
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('Test matrix E6.1 (24 Dec 2026, FI-55): the Hotlines list narrowed to a disaster', () => {
  let api: ReturnType<typeof fakeBackend>;
  /** The list that the app shows cannot be read. */
  let appListDown = false;
  let nationalDown = false;
  let national: { name: string; number: string; kind: string }[] = [];
  const national911 = [{ name: 'National emergency hotline', number: '911', kind: 'emergency' }];
  beforeEach(() => {
    appListDown = false;
    nationalDown = false;
    national = [];
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  const now = Date.now();
  const contact = (id: string, name: string, events: string[]) => ({
    id,
    version: 1,
    created_at: iso(now),
    updated_at: iso(now),
    verification_current: false,
    publication_current: false,
    server_time: iso(now),
    state: {
      data: {
        name,
        organization: 'Synthetic MDRRMO',
        group: 'Responder',
        office_id: 'o1',
        barangay_ids: [],
        event_ids: events,
        centre_ids: [],
        phone: '0917 000 0000',
        website: null,
        visibility: 'public',
        public_location: null,
        private_location: '',
        public_source_label: 'Synthetic source',
        source_evidence: 'x',
        source_checked_at: iso(now - HOUR),
        source_expires_at: iso(now + 24 * HOUR),
        fallback: 'Call 911',
        private_note: '',
      },
      content_revision: 1,
      verification: null,
      publication: null,
      revoked_at: null,
      revoked_reason: null,
      availability: { value: 'unknown', source_evidence: '', checked_at: null, expires_at: null },
    },
  });
  const backend = (c: Call) => {
    if (c.path === '/staff/coordination-context')
      return {
        status: 200,
        body: {
          person_id: 'p',
          super_admin: true,
          scope: null,
          actions: ['Edit coordination contacts', 'Publish coordination contacts', 'Verify coordination contacts'],
          centre_authority: 'unavailable',
          choices: {
            offices: [],
            events: [
              { id: 'ev-ben', name: 'TEST Typhoon Ben' },
              { id: 'ev-ada', name: 'TEST Typhoon Ada' },
            ],
          },
          server_time: iso(now),
        },
      };
    if (c.path === '/staff/coordination-contacts' && c.method === 'GET')
      return {
        status: 200,
        body: {
          items: [contact('c1', 'TEST rescue desk', ['ev-ben']), contact('c2', 'TEST fire desk', [])],
          next_cursor: null,
          server_time: iso(now),
        },
      };
    if (c.path === '/coordination-contacts' && appListDown)
      return { status: 503, body: { error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } } };
    if (c.path === '/coordination-contacts')
      return {
        status: 200,
        body: { availability: 'available', next_cursor: null, server_time: iso(now), valid_until: iso(now + 30_000), items: [] },
      };
    if (c.path === '/hotlines' && nationalDown) return { status: 503, body: { error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } } };
    if (c.path === '/hotlines') return { status: 200, body: { items: national, notice: 'x' } };
    return undefined;
  };

  async function open(url: string) {
    api.on(backend, true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => (body.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ');
    const names = () =>
      Array.from(body.querySelectorAll('.list .hcard:not(.fixed) h3 > span:first-child')).map((s) => s.textContent!.trim());
    const select = () => body.querySelector<HTMLSelectElement>('.viewrow .vfield select[name=disaster]');
    const pick = (value: string) => {
      select()!.value = value;
      select()!.dispatchEvent(new Event('change'));
    };
    return { body, settle, text, names, select, pick };
  }

  it('30 Dec 2026: the tab counts the contacts of the app only once they were read', async () => {
    appListDown = true;
    national = national911;
    const t = await open('/sakuna/hotlines');
    const tab = () =>
      Array.from(t.body.querySelectorAll('app-board-tabs a, app-board-tabs button')).find((a) => a.textContent!.includes('Hotlines'))!;
    await t.settle(() => t.names().length === 2 && t.text().includes('Directory unavailable'));
    expect(tab().textContent).not.toMatch(/\d/);
  });

  it('30 Dec 2026: says when the national number couldn’t be read, counts nothing then, and reads it again on a press', async () => {
    nationalDown = true;
    national = national911;
    const t = await open('/sakuna/hotlines');
    const tab = () =>
      Array.from(t.body.querySelectorAll('app-board-tabs a, app-board-tabs button')).find((a) => a.textContent!.includes('Hotlines'))!;
    await t.settle(
      () => t.names().length === 2 && t.text().includes('It couldn’t be read just now. The app still has its own 911 button.'),
    );
    expect(tab().textContent).not.toMatch(/\d/);
    // The page goes on being usable: the contacts and the printed list are there.
    expect(Array.from(t.body.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Print list')).toBe(true);
    nationalDown = false;
    Array.from(t.body.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Try again')!
      .click();
    await t.settle(() => /1/.test(tab().textContent!));
    expect(t.text()).toContain('National emergency hotline');
    expect(t.text()).not.toContain('Reading it again');
  });

  it('30 Dec 2026: an address stands without "https://", so it fits its row', () => {
    const site = SakunaHotlinesBoard.prototype['site'];
    expect(site('https://www.masbate.gov.ph/')).toEqual(['www.masbate.gov.ph']);
    // In pieces that end at a "/": a long one breaks there, never inside a word.
    expect(site('http://ndrrmc.gov.ph/reports')).toEqual(['ndrrmc.gov.ph/', 'reports']);
  });

  it('lists the disasters with how many contacts each has, narrows the list, and says how to mark a contact', async () => {
    const t = await open('/sakuna/hotlines');
    await t.settle(() => t.names().length === 2 && (t.select()?.options.length ?? 0) === 3);
    expect(t.select()!.closest('label')!.firstElementChild!.textContent).toBe('Disaster');
    expect(Array.from(t.select()!.options).map((o) => o.textContent!.trim())).toEqual([
      'All disasters',
      'TEST Typhoon Ada (0)',
      'TEST Typhoon Ben (1)',
    ]);
    // The whole list can be reordered; narrowed, the arrows go and a line says how to get them back.
    expect(t.body.querySelector('button[aria-label="Move TEST rescue desk down"]')).not.toBeNull();
    t.pick('ev-ben');
    await t.settle(() => t.names().length === 1);
    expect(t.names()).toEqual(['TEST rescue desk']);
    expect(t.body.querySelector('button[aria-label^="Move "]')).toBeNull();
    expect(t.text()).toContain('To change the order, choose All disasters.');
    // Its place in the whole list stays its number.
    expect(t.body.querySelector('.list .hcard:not(.fixed) .pos')!.textContent!.trim()).toBe('1');
    t.pick('ev-ada');
    await t.settle(() => t.names().length === 0);
    expect(t.text()).toContain(
      'No contact here is marked for TEST Typhoon Ada. To mark one, choose All disasters, open the contact and tick TEST Typhoon Ada under “Also for a disaster”.',
    );
    t.pick('');
    await t.settle(() => t.names().length === 2);
    expect(t.body.querySelector('button[aria-label="Move TEST rescue desk down"]')).not.toBeNull();
  });

  it('opens narrowed to the disaster in the link (?event=)', async () => {
    const t = await open('/sakuna/hotlines?event=ev-ben');
    await t.settle(() => t.names().length === 1 && t.select()?.value === 'ev-ben');
    expect(t.names()).toEqual(['TEST rescue desk']);
  });
});
