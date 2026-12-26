import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';

describe('A5 office hours and branding (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const click = (label: string, scope: ParentNode = body) => {
      const b = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find((x) => x.textContent!.trim() === label);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    return { harness, body, settle, text, click };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });

  it('opens Friday on the 4-day schedule and sends all seven days', async () => {
    const { body, settle, text, click, harness } = await open('sa', '/directory/office-hours');
    await settle(() => text().includes('4-day work week'));
    const card = body.querySelector('section[aria-label="4-day work week"]')!;
    expect(card.querySelector('dl.kv')!.textContent).toContain('Friday');
    click('Change hours', card);
    const friday = Array.from(card.querySelectorAll('.day')).find((d) => d.textContent!.includes('Friday'))!;
    const box = friday.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    harness.detectChanges();
    click('Save hours', card);
    await settle(() => text().includes('Office hours saved.'));
    const days = (calls('/staff/directory/hours/standard', 'PUT')[0].body as { days: { day: string; open: string | null }[] }).days;
    expect(days.length).toBe(7);
    expect(days[4]).toEqual({ day: 'Friday', open: '08:00', close: '17:00' });
    expect((calls('/staff/directory/hours/standard', 'PUT')[0].body as Record<string, unknown>)['expected_version']).toBe(7); // v1.1.5 week version
    expect(calls('/staff/directory/hours').length).toBe(1); // no re-read before writing
    expect(body.querySelector('section[aria-label="4-day work week"] dl.kv')!.textContent).toContain('08:00 – 17:00');
  });

  it('stops with the yellow warning when someone else saved the hours first', async () => {
    const { body, settle, text, click } = await open('sa', '/directory/office-hours');
    await settle(() => text().includes('4-day work week'));
    const card = body.querySelector('section[aria-label="4-day work week"]')!;
    // DIR-10: the 5-day week is in use, by the offices marked for it.
    expect(text()).toContain('Used by the offices marked "Open five days a week" in Offices & heads.');
    click('Change hours', card);
    fa.hours['standard'][0] = { day: 'Monday', open: '06:00', close: '18:00', closed: false, label: '06:00 – 18:00' };
    fa.hourVersions['standard'] += 1; // someone else saved the week (v1.1.5 week version)
    click('Save hours', card);
    await settle(() => !!body.querySelector('.note.warn'));
    expect(calls('/staff/directory/hours/standard', 'PUT').length).toBe(1); // the server said 409 VERSION_CONFLICT
    expect(calls('/staff/directory/hours/standard', 'GET').length).toBe(1); // reloaded with the single GET
    const monday = Array.from(body.querySelectorAll('section[aria-label="4-day work week"] dl.kv > div')).find((d) =>
      d.textContent!.includes('Monday'),
    )!;
    expect(monday.querySelector('.pill.tone-gold')!.textContent).toBe('Updated');
  });

  // B1 (26 Dec 2026): what was saved here changed nothing in the app or the portal, and the "Main color" was a blue that
  // nothing has. The page now says how things are and where each one shows.
  it('Branding is a sheet to look at: the true names and colors, where each shows, nothing to change', async () => {
    const { body, text } = await open('sa', '/settings/branding');
    const page = body.querySelector('app-live-branding')!;
    const words = (el: Element | null) => el!.textContent!.replace(/\s+/g, ' ').trim();
    expect([...page.querySelectorAll('dl > div')].map((row) => [words(row.querySelector('dt')), words(row.querySelector('dd b'))])).toEqual(
      [
        ['Seal', 'The official seal of the municipality'],
        ['App name', 'Milagros'],
        ['Full name', 'Milagros, Masbate Mobile'],
        ['Line under it', 'Municipality of Milagros, Masbate'],
        ['Greeting', 'Hamos sa Milagros!'],
        ['This portal', 'Milagros Admin'],
      ],
    );
    expect(
      [...page.querySelectorAll('.colors li')].map((c) => words(c.querySelector('b')) + ' ' + words(c.querySelector('.code'))),
    ).toEqual(['Seal green #347800', 'Deep green #245500', 'Gold #FF9F16', 'Light gray #F4F6FA']);
    for (const part of page.querySelectorAll('dl > div, .colors li'))
      expect(words(part.querySelector('small'))).toMatch(/^Where it shows: \S/);
    expect(page.querySelector<HTMLImageElement>('img.seal')!.getAttribute('src')).toBe('img/seal.png');
    expect(text()).toContain("so they can't be changed here. To change one, ask the system administrator.");
    // Nothing to press or fill in, and no word that it is live data: nothing was read.
    expect(page.querySelector('.card button, .card a, .card input, .card select')).toBeNull();
    expect(text()).not.toContain('Live data');
    expect(api.calls.filter((c) => c.path.includes('/branding'))).toEqual([]);
  });

  it('draws the top of the app and of the portal, each said in words for a screen reader', async () => {
    const { body } = await open('sa', '/settings/branding');
    const pictures = [...body.querySelectorAll('app-live-branding [role="img"]')];
    expect(pictures.map((p) => p.getAttribute('aria-label')!.split(':')[0])).toEqual([
      'The top of the app’s home screen',
      'The top of this portal',
    ]);
    expect(pictures[0].textContent).toContain('Hello, Milagros!');
    expect(pictures[1].textContent).toContain('Milagros Admin');
  });
});
