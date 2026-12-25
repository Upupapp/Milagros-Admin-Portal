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
    const input = (label: string) => {
      const l = Array.from(body.querySelectorAll('label')).find((x) => x.textContent!.includes(label))!;
      return (l.htmlFor ? body.querySelector<HTMLInputElement>('#' + l.htmlFor) : l.querySelector('input'))!;
    };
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

  it('locks the seal to the official file: no picker, no upload, seal_file_id never sent', async () => {
    const { body, settle, text, click, type } = await open('sa', '/settings/branding');
    await settle(() => text().includes('Munisipalidad ng Milagros'));
    expect(body.querySelector<HTMLImageElement>('.seal img')!.getAttribute('src')).toBe('img/seal.png');
    expect(text()).toContain('Official seal (locked)');
    click('Edit branding');
    expect(body.querySelector('input[type=file]')).toBeNull();
    expect(text()).toContain("Only the LGU's official seal file is used");
    type('Line under the name', 'Bayan ng Milagros, Masbate');
    const picker = body.querySelector<HTMLInputElement>('input[type=color]')!;
    picker.value = '#0f766e';
    picker.dispatchEvent(new Event('input'));
    click('Save branding');
    await settle(() => text().includes('Branding saved.'));
    expect(calls('/staff/settings/branding', 'PUT')[0].body).toEqual({
      app_name: 'Milagros',
      brand_line: 'Bayan ng Milagros, Masbate',
      primary_color: '#0F766E',
    });
    expect(fa.uploads.length).toBe(0);
  });

  it("checks the color before saving, and stops on someone else's change", async () => {
    const { body, settle, text, click, type } = await open('sa', '/settings/branding');
    await settle(() => text().includes('Munisipalidad ng Milagros'));
    click('Edit branding');
    type('Main color', 'blue');
    expect(text()).toContain('Write the color as #');
    type('Main color', '#0f766e');
    fa.branding.app_name = 'Milagros App';
    click('Save branding');
    await settle(() => !!body.querySelector('.note.warn'));
    expect(calls('/staff/settings/branding', 'PUT').length).toBe(0);
    expect(text()).toContain('Milagros App');
  });
});
