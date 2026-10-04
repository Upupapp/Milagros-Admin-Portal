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
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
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
    const input = (label: string) => Array.from(body.querySelectorAll('label')).find((l) => l.textContent!.includes(label))!.querySelector('input')!;
    const type = (label: string, v: string) => {
      const el = input(label);
      el.value = v;
      el.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    return { harness, body, settle, text, click, input, type };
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
    expect(body.querySelector('section[aria-label="4-day work week"] dl.kv')!.textContent).toContain('08:00 – 17:00');
  });

  it('stops with the yellow warning when someone else saved the hours first', async () => {
    const { body, settle, text, click } = await open('sa', '/directory/office-hours');
    await settle(() => text().includes('4-day work week'));
    const card = body.querySelector('section[aria-label="4-day work week"]')!;
    click('Change hours', card);
    fa.hours['standard'][0] = { day: 'Monday', open: '06:00', close: '18:00', closed: false, label: '06:00 – 18:00' };
    click('Save hours', card);
    await settle(() => !!body.querySelector('.note.warn'));
    expect(calls('/staff/directory/hours/standard', 'PUT').length).toBe(0);
    const monday = Array.from(body.querySelectorAll('section[aria-label="4-day work week"] dl.kv > div')).find((d) => d.textContent!.includes('Monday'))!;
    expect(monday.querySelector('.pill.tone-gold')!.textContent).toBe('Updated');
  });

  it('shows the official seal by default, uploads a new seal as portrait (byte stub) and saves it', async () => {
    const { body, settle, text, click, input, type } = await open('sa', '/settings/branding');
    await settle(() => text().includes('Munisipalidad ng Milagros'));
    expect(body.querySelector<HTMLImageElement>('.seal img')!.getAttribute('src')).toBe('img/seal.png');
    expect(text()).toContain('Official seal (default)');
    click('Edit branding');
    type('Line under the name', 'Bayan ng Milagros, Masbate');
    const file = input('Seal');
    Object.defineProperty(file, 'files', { value: [new File([new Uint8Array(4)], 'seal.png', { type: 'image/png' })] });
    file.dispatchEvent(new Event('change'));
    await settle(() => text().includes('New seal ready'));
    expect(fa.uploads[0].purpose).toBe('portrait');
    click('Save branding');
    await settle(() => text().includes('Branding saved.'));
    expect(calls('/staff/settings/branding', 'PUT')[0].body).toEqual({ app_name: 'Milagros', brand_line: 'Bayan ng Milagros, Masbate', primary_color: '#1D4ED8', seal_file_id: fa.uploads[0].id });
    expect(text()).toContain('The app keeps showing the official seal until this one is approved.');
  });

  it('checks the colour before saving, and stops on someone else\'s change', async () => {
    const { body, settle, text, click, type } = await open('sa', '/settings/branding');
    await settle(() => text().includes('Munisipalidad ng Milagros'));
    click('Edit branding');
    type('Main colour', 'blue');
    expect(text()).toContain('Write the colour as #');
    type('Main colour', '#0f766e');
    fa.branding.app_name = 'Milagros App';
    click('Save branding');
    await settle(() => !!body.querySelector('.note.warn'));
    expect(calls('/staff/settings/branding', 'PUT').length).toBe(0);
    expect(text()).toContain('Milagros App');
  });
});
