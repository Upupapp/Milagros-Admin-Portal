import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ImageCropper } from '../../core/content-image';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeContent } from '../../../testing/fake-content';
import { until } from '../../../testing/until';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';

const cropper = { fit: async (file: File) => ({ file, cropped: { from: [1200, 900] as [number, number], to: [1200, 675] as [number, number] } }) };

describe('Balita compose (BALITA-SPEC §4-§5, BL-20 to BL-22, BL-26)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fc: ReturnType<typeof fakeContent>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }, { provide: ImageCropper, useValue: cropper }] });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const q = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(body.querySelectorAll<T>(sel));
    const btn = (label: string, sel = 'button, a') => q(sel).find((x) => x.textContent!.trim() === label);
    const click = (label: string, sel?: string) => { const b = btn(label, sel); if (!b) throw new Error('No ' + label + ' in ' + q('button').map((x) => x.textContent!.trim()).join(' | ')); b.click(); harness.detectChanges(); };
    const type = (sel: string, v: string) => { const el = body.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel)!; el.value = v; el.dispatchEvent(new Event('input')); harness.detectChanges(); };
    return { harness, body, settle, text, q, btn, click, type, router: TestBed.inject(Router) };
  }
  const calls = (path: string, method: string) => api.calls.filter((c) => c.path === path && c.method === method);

  beforeEach(() => { sessionStorage.clear(); api = fakeBackend(); fc = fakeContent(api); });
  afterEach(() => { TestBed.inject(AccessService).signOut(); api.restore(); sessionStorage.clear(); });

  it('a Write-only editor saves a draft (no Publish now) and the page opens it as Edit with the notice', async () => {
    // editor1 with Write but not Publish on Balita posts, for this test only.
    const items = (STAFF_ME.editor1.person.tabs as Record<string, { items: Record<string, string[]> }>)['balita'].items;
    const before = items['Balita posts'];
    items['Balita posts'] = ['View', 'Write'];
    const o = await open('editor1', '/balita/balita-posts/new').finally(() => (items['Balita posts'] = before));
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    expect(o.text()).toContain('Draft · not saved yet');
    expect(o.btn('Publish now')).toBeUndefined();
    expect(o.text()).toContain('Scheduling needs Publish access.');
    o.type('#bl-title', 'Sample water interruption (test only)');
    o.type('#bl-text', 'SAMPLE TEXT. Water is off from 8 to 10 AM.');
    expect(o.text()).toContain('Save it as a draft; someone with Publish access publishes it.');
    o.click('Save as draft');
    await o.settle(() => calls('/staff/posts', 'POST').length === 1 && o.text().includes('The post was saved as a draft.'));
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({ title: 'Sample water interruption (test only)', body: 'SAMPLE TEXT. Water is off from 8 to 10 AM.', kind: 'Abiso', category: null, barangay: null, media: [] });
    // allow_comments is not sent until the server supports it (BL-23).
    expect(calls('/staff/posts', 'POST')[0].body).not.toHaveProperty('allow_comments');
    await o.settle(() => o.router.url.startsWith('/balita/balita-posts/new-'));
  });

  it('Publish now asks first, then saves and publishes with the version', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample fiesta schedule (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    o.click('Publish now');
    expect(o.text()).toContain('Publish now?');
    expect(calls('/staff/posts', 'POST')).toHaveLength(0);
    o.click('Publish now', 'app-confirm-dialog button');
    await o.settle(() => api.calls.some((c) => /\/staff\/posts\/new-\d+\/publish$/.test(c.path)));
    expect(api.calls.find((c) => /\/publish$/.test(c.path))!.search).toContain('expected_version=1');
  });

  it('not ready: Publish now stays focusable, says what is missing and moves focus to the title', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Ab');
    const main = o.btn('Publish now')!;
    expect(main.getAttribute('aria-disabled')).toBe('true');
    main.click(); o.harness.detectChanges();
    expect(o.text()).toContain('At least 3 characters.');
    expect(o.text()).toContain('Write the text residents will read.');
    expect(o.text()).toContain('Add a title (3 characters or more) and the text to publish.');
    expect(document.activeElement?.id).toBe('bl-title');
    expect(o.text()).not.toContain('Publish now?');
    expect(o.q('.check .mk').map((m) => m.textContent!.trim()).slice(0, 2)).toEqual(['!', '!']);
  });

  it('a live post: Save changes asks first and sends the version; a conflict reloads with the message', async () => {
    const o = await open('sa', '/balita/balita-posts/p1');
    await o.settle(() => (o.body.querySelector<HTMLInputElement>('#bl-title')?.value ?? '') === 'Coastal cleanup this Saturday');
    expect(o.text()).toContain('Published 20 Sept · live in the app');
    expect(o.text()).toContain('This post is live. Saving changes updates it in the app at once.');
    o.type('#bl-title', 'Coastal cleanup this Sunday');
    fc.touch('posts', 'p1', { body: 'Someone else changed it.' });
    o.click('Save changes');
    expect(o.text()).toContain('Update the live post?');
    o.click('Save changes', 'app-confirm-dialog button');
    await o.settle(() => o.text().includes('Someone else changed this post while you had it open.'));
    expect(calls('/staff/posts/p1', 'PATCH')[0].body).toMatchObject({ title: 'Coastal cleanup this Sunday', expected_version: 1 });
  });

  it('a view-only person opens a post read-only: no action bar, the preview stays', async () => {
    const o = await open('viewer', '/balita/balita-posts/p1');
    await o.settle(() => o.text().includes('Coastal cleanup this Saturday'));
    expect(o.q('h1')[0].textContent!.trim()).toBe('Post');
    expect(o.btn('Save changes')).toBeUndefined();
    expect(o.btn('Save as draft')).toBeUndefined();
    expect(o.text()).toContain('Editing a live post needs Publish access.');
    expect(o.body.querySelector('app-balita-phone')).not.toBeNull();
  });

  it('the preview mirrors the app in three modes; comments and scheduling say they wait for the server', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample advisory (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    const phone = () => o.body.querySelector('app-balita-phone')!.textContent!.replace(/\s+/g, ' ');
    expect(o.q('app-balita-phone .chips span').map((s) => s.textContent!.trim()).slice(0, 3)).toEqual(['Lahat', 'Abiso', 'Programa']);
    expect(phone()).toContain('Your post · preview');
    expect(o.q('app-balita-phone .bar > span').map((s) => s.textContent!.trim())).toEqual(['Home', 'Tulong', 'Balita', 'Events', 'Menu']);
    const sel = o.body.querySelector<HTMLSelectElement>('select[aria-label="Preview"]')!;
    sel.value = 'notification'; sel.dispatchEvent(new Event('change')); o.harness.detectChanges();
    expect(phone()).toContain('Abiso: Sample advisory (test only)');
    expect(o.text()).toContain('Only residents who turned on Balita notifications get this.');
    expect(o.text()).toContain('Turning comments off needs the next server update');
    expect(o.text()).toContain('Scheduling needs the next server update');
    expect(o.q<HTMLButtonElement>('button[role=switch]').every((b) => b.disabled)).toBe(true);
    expect(o.body.querySelector('app-balita-phone .stage')!.getAttribute('aria-hidden')).toBe('true');
    expect(o.text()).toContain('Preview: Abiso post "Sample advisory (test only)", Whole LGU, no photo, comments on, goes out now.');
  });

  it('adds one photo, cropped to 16:9 with the crop note, and removes it', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    const input = o.body.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'hall.png', { type: 'image/png' })] });
    input.dispatchEvent(new Event('change'));
    await o.settle(() => o.text().includes('hall.png'));
    expect(o.text()).toContain('cropped to 16:9 in the app');
    expect(o.text()).toContain('This picture was 1200 × 900 px (wide).');
    o.click('Remove');
    expect(o.text()).toContain('Add photo');
  });

  it('leaving with unsaved changes asks; Stay keeps the page, Leave goes', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Unsaved sample');
    let done = o.router.navigateByUrl('/balita/balita-posts');
    await o.settle(() => o.text().includes('Leave without saving?'));
    o.click('Stay');
    expect(await done).toBe(false);
    done = o.router.navigateByUrl('/balita/balita-posts');
    await o.settle(() => o.text().includes('Leave without saving?'));
    o.click('Leave', 'app-confirm-dialog button');
    expect(await done).toBe(true);
  });

  it('a 403 on save says the access does not allow it', async () => {
    api.on((c) => (c.method === 'POST' && c.path === '/staff/posts' ? envelope(403, 'MISSING_ACTION', 'Needs Write') : undefined), true);
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample notice'); o.type('#bl-text', 'SAMPLE TEXT.');
    o.click('Save as draft');
    await o.settle(() => o.text().includes('Your access does not allow this here.'));
  });
});
