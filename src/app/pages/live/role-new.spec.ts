import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import type { ContentItem } from '../../core/content-api';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { permissionCatalog } from '../../../testing/permission-catalog';
import { until } from '../../../testing/until';

/** New role (owner's polish of Administration, 26 Dec 2026): starts from a role that is nearly right, and is made once. */
describe('New role (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
    fa.db['roles'][0]['holders'] = [];
    api.on((c) => (c.path === '/staff/access/catalog' ? { status: 200, body: permissionCatalog() } : undefined), true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(AccessService).signOut();
    api.restore();
  });
  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const button = (label: string) => Array.from(body.querySelectorAll('button')).find((b) => b.textContent!.trim() === label);
    const press = (label: string) => {
      const b = button(label);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    const put = (selector: string, value: string) => {
      const el = body.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
      el.value = value;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      harness.detectChanges();
    };
    const step = () => body.querySelector('.steps [aria-current=step]')!.textContent!;
    return { body, settle, text, button, press, put, step };
  }
  const posts = () => api.calls.filter((c) => c.path === '/staff/roles' && c.method === 'POST');
  const TITLE = 'input[name=role-title]';

  it('"Make a copy" fills everything but the title; then it is a title, Review and Create (R16)', async () => {
    const p = await open('/access/roles/new?from=mswdo-staff');
    await p.settle(() => p.text().includes('Everything but the title is filled in from MSWDO staff.'));
    expect(p.body.querySelector<HTMLInputElement>(TITLE)!.value).toBe('');
    expect(p.body.querySelector<HTMLSelectElement>('select[name=role-scope]')!.value).toBe('barangay');
    // Without a title there is nothing to review yet, and the reason stands beside Next.
    expect(p.button('Go straight to Review')!.disabled).toBe(true);
    expect(p.text()).toContain('Still needed: a title, in Details.');
    p.put(TITLE, 'Tulong desk, Bacolod');
    p.press('Go straight to Review');
    await p.settle(() => p.step().includes('Review'));
    // Only the steps that were looked at have a tick (R53).
    expect(Array.from(p.body.querySelectorAll('.steps a')).map((a) => a.classList.contains('done'))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    p.press('Create role');
    await p.settle(() => posts().length === 1);
    expect(posts()[0].body).toMatchObject({
      key: 'tulong-desk-bacolod',
      title: 'Tulong desk, Bacolod',
      office: 'MSWDO',
      scope: 'barangay',
      grant: { tulong: { subs: ['applications'], items: {} } },
    });
    // It opens where it is given to people (R15).
    await p.settle(() => TestBed.inject(Router).url.includes('/access/roles?id=tulong-desk-bacolod&tab=people&give=new'));
  });

  it('"Make a copy" is a copy also when the title was typed before the roles could be read (R16)', async () => {
    let down = true;
    api.on((c) => (down && c.path === '/staff/roles' && c.method === 'GET' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const p = await open('/access/roles/new?from=mswdo-staff');
    await p.settle(() => p.text().includes("The roles couldn't be read, so none can be started from."));
    p.put(TITLE, 'Tulong desk, Bacolod');
    down = false;
    p.press('Try again');
    await p.settle(() => p.text().includes('Everything but the title is filled in from MSWDO staff.'));
    expect(p.body.querySelector<HTMLInputElement>(TITLE)!.value).toBe('Tulong desk, Bacolod');
    expect(p.body.querySelector<HTMLSelectElement>('select[name=role-scope]')!.value).toBe('barangay');
  });

  it('lists that could not be read never take somebody away from the step they are in', async () => {
    api.on((c) => (c.path === '/staff/access/catalog' ? envelope(500, 'INTERNAL') : undefined), true);
    const p = await open('/access/roles/new');
    await p.settle(() => p.text().includes("The list of pages couldn't be read."));
    p.put(TITLE, 'Records clerk');
    expect(p.step()).toContain('Details');
    expect(p.text()).not.toContain('Still needed: a title');
  });

  it('an office list that could not be read is read again with one press, and the offices can be chosen', async () => {
    let down = true;
    const offices = [{ id: 'o-mho', name: 'Municipal Health Office' }];
    api.on(
      (c) =>
        c.path !== '/staff/coordination-context'
          ? undefined
          : down
            ? envelope(503, 'UNAVAILABLE')
            : { status: 200, body: { person_id: 'sa', super_admin: true, scope: null, actions: [], choices: { offices, events: [] } } },
      true,
    );
    const p = await open('/access/roles/new');
    const office = () => p.body.querySelector<HTMLSelectElement>('select[name=role-office]')!;
    await p.settle(() => p.text().includes("The office list couldn't be read, so another office can't be chosen now."));
    expect(office().options.length).toBe(1);
    down = false;
    p.press('Try again');
    await p.settle(() => office().options.length === 2);
    expect(p.text()).not.toContain('The office list');
    p.put('select[name=role-office]', 'Municipal Health Office');
    expect(office().value).toBe('Municipal Health Office');
  });

  it('starting from another role after all, or from nothing, takes back what the first one filled in', async () => {
    fa.db['roles'].push({
      ...structuredClone(fa.db['roles'][0]),
      key: 'health-staff',
      title: 'Health staff',
      office: 'Municipal Health Office',
      scope: 'lgu',
    } as unknown as ContentItem);
    const p = await open('/access/roles/new');
    await p.settle(() => !!p.body.querySelector('select[name=role-from] option[value="health-staff"]'));
    p.put(TITLE, 'Records clerk');
    p.put('select[name=role-from]', 'mswdo-staff');
    await p.settle(() => p.body.querySelector<HTMLSelectElement>('select[name=role-scope]')!.value === 'barangay');
    p.put('select[name=role-from]', 'health-staff');
    await p.settle(() => p.body.querySelector<HTMLSelectElement>('select[name=role-scope]')!.value === 'lgu');
    expect(p.body.querySelector<HTMLSelectElement>('select[name=role-office]')!.value).toBe('Municipal Health Office');
    p.press('Undo');
    await p.settle(() => p.body.querySelector<HTMLSelectElement>('select[name=role-office]')!.value === '');
    expect(p.body.querySelector<HTMLInputElement>(TITLE)!.value).toBe('Records clerk');
  });

  it('a title that exists is refused under the field, whatever its capitals (R12)', async () => {
    const p = await open('/access/roles/new');
    await p.settle(() => !!p.body.querySelector('select[name=role-from] option[value="mswdo-staff"]'));
    p.put(TITLE, 'mswdo STAFF');
    await p.settle(() => p.text().includes('There is already a role named “MSWDO staff”.'));
    Array.from(p.body.querySelectorAll<HTMLAnchorElement>('.pager a'))
      .find((a) => a.textContent!.startsWith('Next'))!
      .click();
    await p.settle(() => p.step().includes('Details'));
    expect(posts().length).toBe(0);
  });

  it('a role that opens nothing is said in the review, and an answer that got lost never makes it twice (R21, R3)', async () => {
    api.on((c) => {
      if (c.path !== '/staff/roles' || c.method !== 'POST') return undefined;
      const b = c.body as Record<string, unknown>;
      // It arrived; only the answer didn't.
      fa.db['roles'].push({ ...b, group: '', holders: [], listed: true, built_in: false, version: 1 } as unknown as ContentItem);
      return envelope(504, 'TIMEOUT');
    }, true);
    const p = await open('/access/roles/new');
    await p.settle(() => !!p.body.querySelector(TITLE));
    p.put(TITLE, 'Records clerk');
    Array.from(p.body.querySelectorAll<HTMLAnchorElement>('.steps a'))[4].click();
    await p.settle(() => p.step().includes('Review'));
    expect(p.text()).toContain('This role opens nothing yet: whoever gets it can sign in, but sees nothing.');
    p.press('Create role');
    await p.settle(() => TestBed.inject(Router).url.includes('id=records-clerk'));
    expect(posts().length).toBe(1);
  });

  it('leaving with something filled in asks first (R2)', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const p = await open('/access/roles/new');
    await p.settle(() => !!p.body.querySelector(TITLE));
    p.put(TITLE, 'Records clerk');
    p.body.querySelector<HTMLAnchorElement>('a.pback')!.click();
    await p.settle(() => ask.mock.calls.length === 1);
    expect(p.body.querySelector<HTMLInputElement>(TITLE)!.value).toBe('Records clerk');
  });
});
