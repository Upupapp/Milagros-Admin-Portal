import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { RequestStore } from '../core/request-store';
import { until } from '../../testing/until';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

async function open(who: string, url: string) {
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn(who);
  await harness.navigateByUrl(url);
  harness.detectChanges();
  const body = harness.routeNativeElement!.ownerDocument.body;
  const q = <T extends Element = HTMLElement>(sel: string) => Array.from(body.querySelectorAll<T>('main ' + sel));
  const one = <T extends Element = HTMLElement>(sel: string) => body.querySelector<T>('main ' + sel);
  const tab = (start: string) => q<HTMLButtonElement>('[role=tab]').find((b) => text(b).startsWith(start));
  const button = (label: string, within = 'main') =>
    Array.from(body.querySelectorAll<HTMLButtonElement>(within + ' button')).find((b) => text(b) === label);
  const press = (el: HTMLElement) => {
    el.focus();
    el.click();
    harness.detectChanges();
  };
  const key = (k: string) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    harness.detectChanges();
  };
  return { harness, body, q, one, tab, button, press, key };
}

/** A walk-in Tulong application with one requirement in each state, opened by the Super Admin. */
async function fourStates(who = 'sa') {
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  TestBed.inject(AccessService).signIn('sa');
  const rec = TestBed.inject(RequestStore).create(
    {
      tab: 'tulong',
      item: 'Medical AICS',
      resident: 'Sample Resident 04',
      barangay: 'Tawad',
      serviceKey: '',
      version: 1,
      answers: [],
      requirements: [
        { label: 'Valid ID', received: true, flag: '' },
        { label: 'Medical certificate', received: false, flag: '' },
        { label: 'Hospital bill', received: false, flag: 'The bill is cut off at the bottom.' },
        { label: 'Certificate of Indigency', received: true, flag: '', replaced: true },
      ],
      payment: { required: false, fee: 'Free', method: '', reference: '' },
    },
    'Super Admin',
  );
  TestBed.inject(AccessService).signOut();
  TestBed.resetTestingModule();
  const t = await open(who, '/requests/tulong/' + rec.id);
  return { ...t, rec, store: () => TestBed.inject(RequestStore).find('tulong', rec.id)! };
}

describe('FE-15 request page, sample build', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('opens on a compact band with the way back, the progress, and the last step said beside it', async () => {
    const t = await open('mswdo2', '/requests/tulong/TUL-2026-0236');
    const back = t.one<HTMLAnchorElement>('a.back')!;
    expect([text(back), back.getAttribute('href')]).toEqual(['Applications', '/tulong/applications']);
    expect(text(t.one('h1'))).toBe('Burial AICS');
    expect(text(t.one('.band p'))).toBe('TUL-2026-0236 · Sample Resident 08 · Brgy. Tawad · filed in the mobile app');
    expect(text(t.one('.band .pill.state'))).toBe('Pending Review');
    expect(t.button('Back to the queue')).toBeUndefined();
    expect(text(t.one('.miles [aria-current=step]'))).toBe('1 Submitted');
    expect(text(t.one('.said[role=status]'))).toBe('');

    t.press(t.button('Start verification')!);
    expect(text(t.one('.said[role=status]'))).toBe('Under Verification. The resident sees it in the app.');
    expect(text(t.one('.miles [aria-current=step]'))).toBe('2 Under Verification');
    expect(t.q('.miles li').map((l) => l.classList.contains('done'))).toEqual([true, false, false, false, false]);
    expect(text(t.q('.miles li')[0])).toBe('Done: Submitted');
    expect(text(t.one('.band .pill.state'))).toBe('Under Verification');
    // Owner, 26 Nov 2026: a toast in the shell's lower-right stack, in its polite live region.
    expect(t.body.querySelectorAll('app-toasts [role=status] .toast p').length).toBe(1);
    expect(text(t.body.querySelector('app-toasts [role=status] .toast p'))).toBe('Application TUL-2026-0236 moved to Under Verification.');
  });

  it('leads a Dokyu request back to the request queue and keeps its payment', async () => {
    const t = await open('sa', '/requests/dokyu/DOK-2026-1188');
    const back = t.one<HTMLAnchorElement>('a.back')!;
    expect([text(back), back.getAttribute('href')]).toEqual(['Request queue', '/dokyu/request-queue']);
    expect(text(t.one('h1'))).toBe('Death Certificate copy');
    t.press(t.tab('Payment')!);
    expect(text(t.one('.main'))).toContain('Fee');
    t.press(t.tab('Requirements')!);
    expect(t.q('.req').length).toBe(2);
  });

  it('lists each requirement with its state and reason, with a checkbox only where it can be ticked now', async () => {
    const t = await fourStates();
    expect(text(t.tab('Requirements'))).toBe('Requirements 2/4');
    t.press(t.tab('Requirements')!);
    const rows = t.q('.req');
    expect(rows.map((r) => text(r.querySelector('.pill.state')))).toEqual(['Received', 'Missing', 'Flagged', 'Replaced']);
    expect(text(rows[2].querySelector('.why'))).toBe('Flagged: The bill is cut off at the bottom.');
    expect(text(t.one('.sum .got'))).toBe('2 of 4 received');
    expect(text(t.one('.sum .how'))).toBe('Sample data: there is no real file to open.');
    // The sample build's files are placeholders, named as such.
    expect(text(rows[0].querySelector('.file'))).toBe('Sample valid-id.jpg · JPEG image · 84 KB');
    expect(
      rows.map(
        (r) => r.querySelector('input[type=checkbox]')?.getAttribute('aria-label') ?? r.querySelector('.mark')?.getAttribute('aria-label'),
      ),
    ).toEqual(['Received: Valid ID', 'Received: Medical certificate', 'Not received', 'Received: Certificate of Indigency']);
    expect(t.q('.req button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Preview Valid ID',
      'Preview Medical certificate',
      'Preview Hospital bill',
      'Preview Certificate of Indigency',
    ]);
    expect(text(t.one('app-request-requirements > p.muted'))).toBe(
      'Open each file before you tick it. Requirements are ticked while the request is under verification.',
    );

    const box = rows[1].querySelector<HTMLInputElement>('input[type=checkbox]')!;
    // E2E 24 Dec 2026: off until the file was opened in Preview.
    expect(box.disabled).toBe(true);
    rows[1].querySelector<HTMLButtonElement>('button[aria-label="Preview Medical certificate"]')!.click();
    t.harness.detectChanges();
    t.one<HTMLButtonElement>('[role=dialog] button[aria-label=Close]')!.click();
    t.harness.detectChanges();
    expect(box.disabled).toBe(false);
    box.click();
    t.harness.detectChanges();
    expect(t.store().requirements[1]).toMatchObject({ label: 'Medical certificate', received: true });
    expect(text(t.one('.sum'))).toContain('3 of 4 received');
    expect(text(t.tab('Requirements'))).toBe('Requirements 3/4');
  });

  it('offers Flag per requirement once it can be taken, opened on that requirement (FE-13)', async () => {
    const t = await fourStates();
    t.press(t.button('Start verification')!);
    t.press(t.tab('Requirements')!);
    expect(t.q('.req button[aria-label^="Flag"]').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Flag Valid ID',
      'Flag Medical certificate',
      'Flag Certificate of Indigency',
    ]);
    t.press(t.one<HTMLButtonElement>('.req button[aria-label="Flag Certificate of Indigency"]')!);
    const d = t.one('app-action-dialog [role=dialog]')!;
    expect(text(d.querySelector('h2'))).toBe('Flag a requirement');
    expect(d.querySelector<HTMLSelectElement>('select')!.value).toBe('Certificate of Indigency');
  });

  it('shows View-only staff the state with no checkbox and no Flag', async () => {
    const t = await fourStates('viewer');
    t.press(t.tab('Requirements')!);
    expect(t.q('.req input[type=checkbox]').length).toBe(0);
    expect(t.q('.req .mark').map((m) => m.getAttribute('aria-label'))).toEqual(['Received', 'Not received', 'Not received', 'Received']);
    expect(t.q('.req button[aria-label^="Flag"]').length).toBe(0);
    expect(text(t.one('app-request-requirements > p.muted'))).toBe('Your access does not include ticking requirements here.');
  });

  it('previews the sample placeholder honestly, steps through requirements, and closes back to Preview', async () => {
    const fetch = vi.fn(() => Promise.reject(new TypeError('no network in sample mode')));
    vi.stubGlobal('fetch', fetch);
    const t = await fourStates();
    t.press(t.tab('Requirements')!);
    const opener = t.one<HTMLButtonElement>('.req button[aria-label="Preview Medical certificate"]')!;
    t.press(opener);
    const m = () => t.one('app-file-preview [role=dialog]');
    expect(m()!.getAttribute('aria-modal')).toBe('true');
    expect(text(m()!.querySelector('.eyebrow'))).toBe('Requirement 2 of 4');
    expect(text(m()!.querySelector('h2'))).toBe('Medical certificate');
    expect(text(m()!.querySelector('.stage'))).toBe('Sample data: there is no real file to open.');
    expect(m()!.querySelector('.stage img, .tools')).toBeNull();
    expect(m()!.querySelector('.ttl')).toBeNull(); // no signed link in the sample build
    expect(text(m()!.querySelector('.foot .meta'))).toBe('Sample medical-certificate.pdf · PDF · 139 KB');
    expect(Array.from(m()!.querySelectorAll('.foot .pill')).map(text)).toEqual(['Sample data', 'Missing']);
    t.key('ArrowRight');
    expect(text(m()!.querySelector('.eyebrow'))).toBe('Requirement 3 of 4');
    expect(text(m()!.querySelector('.foot'))).toContain('Flagged');
    t.press(t.button('Next file', 'main app-file-preview')!);
    expect(text(m()!.querySelector('.eyebrow'))).toBe('Requirement 4 of 4');
    t.key('ArrowRight');
    expect(text(m()!.querySelector('.eyebrow'))).toBe('Requirement 1 of 4');
    t.key('ArrowLeft');
    expect(text(m()!.querySelector('.eyebrow'))).toBe('Requirement 4 of 4');
    t.key('Escape');
    expect(m()).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads Replaced after the resident resubmits a flagged requirement', async () => {
    const t = await open('mswdo2', '/requests/tulong/TUL-2026-0236');
    t.press(t.button('Start verification')!);
    t.press(t.tab('Requirements')!);
    t.press(t.one<HTMLButtonElement>('.req button[aria-label^="Flag Barangay"]')!);
    const d = t.one('app-action-dialog [role=dialog]')!;
    t.press(t.button('Expired', 'main app-action-dialog')!);
    t.press(d.querySelector<HTMLButtonElement>('button.go')!);
    await until(
      () => !t.one('app-action-dialog'),
      () => t.harness.detectChanges(),
    );
    expect(t.q('.req .pill.state').map(text)).toEqual(['Received', 'Flagged']);
    t.press(t.button('Resident resubmitted')!);
    t.press(t.tab('Requirements')!);
    expect(t.q('.req .pill.state').map(text)).toEqual(['Received', 'Replaced']);
    expect(text(t.one('.said[role=status]'))).toBe('Resubmitted. The resident sees it in the app.');
  });
});
