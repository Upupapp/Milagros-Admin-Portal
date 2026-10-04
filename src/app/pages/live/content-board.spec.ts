import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { changedFields, stamp } from '../../core/content-api';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeContent } from '../../../testing/fake-content';
import { until } from '../../../testing/until';

describe('A4 content pages from the server (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fc: ReturnType<typeof fakeContent>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const all = (sel = 'button, a.btn') => Array.from(body.querySelectorAll<HTMLElement>(sel));
    const find = (label: string | RegExp, sel = 'button, a.btn') => all(sel).find((x) => (typeof label === 'string' ? x.textContent!.trim() === label : label.test(x.textContent!.trim())));
    const click = (label: string | RegExp, sel?: string) => {
      const b = find(label, sel);
      if (!b) throw new Error('No button ' + label + ' in: ' + all('main button').map((x) => x.textContent!.trim()).join(' | '));
      b.click();
      harness.detectChanges();
    };
    const field = (label: string) => all('label').find((l) => l.textContent!.includes(label))?.querySelector<HTMLInputElement>('input, textarea, select') ?? null;
    const type = (label: string, v: string) => {
      const el = field(label);
      if (!el) throw new Error('No field ' + label);
      el.value = v;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
      harness.detectChanges();
    };
    return { harness, body, settle, text, find, click, field, type };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fc = fakeContent(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('writes a Balita post as a draft, then publishes it (editor1)', async () => {
    const { settle, text, click, type, find } = await open('editor1', '/balita/balita-posts');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
    expect(text()).toContain('Live data');
    click('New post');
    expect((find('Save as draft') as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain('Still needed: Title, Text.');
    type('Title', 'Water interruption on Monday');
    type('Text', 'From 8 AM to 5 PM in Poblacion.');
    click('Save as draft');
    await settle(() => text().includes('The post was saved as a draft.'));
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({ title: 'Water interruption on Monday', kind: 'Abiso', body: 'From 8 AM to 5 PM in Poblacion.', barangay: null, category: null });
    expect(text()).toContain('Draft');
    click('Publish');
    await settle(() => text().includes('The post is published.'));
    const id = fc.db['posts'].find((x) => x['title'] === 'Water interruption on Monday')!.id;
    expect(calls('/staff/posts/' + id + '/publish', 'POST').length).toBe(1);
    expect(fc.db['posts'].find((x) => x.id === id)!.status).toBe('Published');
  });

  it('re-reads before saving and stops with the yellow warning and Updated tags when someone else changed the post', async () => {
    const { settle, text, click, type, body } = await open('editor1', '/balita/balita-posts');
    await settle(() => text().includes('Free rabies shots'));
    click('Free rabies shots');
    click('Edit');
    type('Title', 'Free rabies shots for dogs and cats');
    fc.touch('posts', 'p2', { title: 'Free anti-rabies shots', category: 'pets' });
    click('Save changes');
    await settle(() => text().includes('Someone else changed this post while you had it open.'));
    expect(calls('/staff/posts/p2', 'PATCH').length).toBe(0); // nothing overwritten
    expect(body.querySelector('.note.warn')).toBeTruthy();
    const tagged = Array.from(body.querySelectorAll('.upd')).map((t) => t.closest('td, dd')!.textContent!.replace(/\s+/g, ' ').trim());
    expect(tagged.some((t) => t.startsWith('Free anti-rabies shots'))).toBe(true);
    expect(tagged.some((t) => t.startsWith('pets'))).toBe(true);
    // Making the change again on the fresh copy works.
    click('Edit');
    type('Title', 'Free anti-rabies shots for pets');
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/posts/p2', 'PATCH')[0].body).toMatchObject({ title: 'Free anti-rabies shots for pets', category: 'pets' });
  });

  it('deletes a draft only after the danger confirm', async () => {
    const { settle, text, click, body } = await open('editor1', '/balita/balita-posts');
    await settle(() => text().includes('Free rabies shots'));
    click('Free rabies shots');
    click('Delete');
    const confirm = body.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger.solid')!;
    expect(confirm.textContent!.trim()).toBe('Delete');
    expect(calls('/staff/posts/p2', 'DELETE').length).toBe(0);
    confirm.click();
    await settle(() => text().includes('The post was deleted.'));
    expect(calls('/staff/posts/p2', 'DELETE').length).toBe(1);
    expect(text()).not.toContain('Free rabies shots');
  });

  it('shows a view-only person the posts with locked actions and no New button', async () => {
    const { settle, text, click, find } = await open('viewer', '/balita/balita-posts');
    await settle(() => text().includes('Free rabies shots'));
    expect(find('New post')).toBeUndefined();
    click('Free rabies shots');
    const publish = find('Publish') as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    expect(publish.querySelector('app-icon')).toBeTruthy();
    expect(find('Edit')).toBeUndefined();
    expect(text()).toContain('your access does not include: Publish, Delete.');
  });

  it('shows the list error with Try again, then the rows', async () => {
    let fail = true;
    api.on((c) => (fail && c.path === '/staff/events' ? envelope(500, 'INTERNAL', 'Server error') : undefined), true);
    const { settle, text, click } = await open('editor1', '/balita/events');
    await settle(() => text().includes('Try again'));
    fail = false;
    click('Try again');
    await settle(() => text().includes('Eye screening'));
    expect(text()).toContain('7 Oct 2026'); // human date
  });

  it('marks a banner with unpublished changes, and discards them with the danger confirm', async () => {
    const { settle, text, click, body } = await open('editor1', '/app-content/home-banners');
    await settle(() => text().includes('Park Naton at dusk'));
    expect(text()).toContain('Live · changes not published');
    click('Park Naton at dusk');
    click('Discard changes');
    body.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger.solid')!.click();
    await settle(() => text().includes('The unpublished changes were discarded.'));
    expect(calls('/staff/banners/b2/discard', 'POST').length).toBe(1);
    expect(text()).toContain('Park Naton');
    expect(text()).not.toContain('Park Naton at dusk');
  });

  it('lets a Sakuna responder acknowledge and close a report in their barangay, sending the version', async () => {
    const { settle, text, click, type, find } = await open('tawad1', '/sakuna/incident-reports');
    await settle(() => text().includes('INC-2026-0001'));
    expect(text()).not.toContain('INC-2026-0002'); // Bacolod: outside Tawad
    click('INC-2026-0001');
    click('Acknowledge');
    await settle(() => text().includes('Acknowledged. The resident sees'));
    expect(calls('/staff/incidents/i1/transition', 'POST')[0].body).toEqual({ to: 'Acknowledged', version: 1 });
    expect(calls('/staff/incidents/i1').length).toBeGreaterThan(0); // re-read through its own GET
    click('Close');
    expect((find('Close', '[role=alertdialog] button') as HTMLButtonElement).disabled).toBe(true);
    type('What was done', 'Pumped out; road open again.');
    click('Close', '[role=alertdialog] button');
    await settle(() => text().includes('The report is closed.'));
    expect(calls('/staff/incidents/i1/transition', 'POST')[1].body).toEqual({ to: 'Closed', remarks: 'Pumped out; road open again.', version: 2 });
  });

  it('suspends a Resident ID with a reason (sa); an ID changed meanwhile is reloaded instead', async () => {
    const { settle, text, click, type } = await open('sa', '/digital-id/resident-ids');
    await settle(() => text().includes('MM-RES-2024-9101'));
    click('MM-RES-2024-9101');
    click('Suspend');
    type('Why is it suspended?', 'Reported lost by the holder.');
    fc.touch('ids', 'r1', { valid_until: '2030-01-01' });
    click('Suspend', '[role=alertdialog] button');
    await settle(() => text().includes('Someone else changed this Resident ID'));
    expect(calls('/staff/resident-ids/r1/suspend', 'POST').length).toBe(0);
    expect(text()).toContain('1 Jan 2030');
    click('Suspend');
    type('Why is it suspended?', 'Reported lost by the holder.');
    click('Suspend', '[role=alertdialog] button');
    await settle(() => text().includes('The ID is suspended.'));
    expect(calls('/staff/resident-ids/r1/suspend', 'POST')[0].body).toEqual({ reason: 'Reported lost by the holder.' });
    expect(text()).toContain('Reinstate');
  });

  it('guards hotline edits by their update time (no version on the server)', async () => {
    const { settle, text, click, type, find } = await open('sa', '/sakuna/hotlines');
    await settle(() => !!find('Emergency'));
    click('Emergency');
    click('Edit');
    type('Number', '112');
    fc.touch('hotlines', 'h1', { number: '911 / 117' });
    click('Save changes');
    await settle(() => text().includes('Someone else changed this hotline'));
    expect(calls('/staff/hotlines/h1', 'PATCH').length).toBe(0);
    expect(text()).toContain('911 / 117');
  });
});

describe('content change detection', () => {
  it('compares app content on the text the editor shows (draft, else live)', () => {
    const a = { id: 'b', live: { alt: 'A', caption: 'x' }, draft: null, version: 1 };
    const b = { id: 'b', live: { alt: 'A', caption: 'x' }, draft: { alt: 'B', caption: 'x' }, version: 2, has_unpublished: true };
    expect([...changedFields(a, b)]).toEqual(['alt']);
    expect(stamp(a)).toBe('v1');
    expect(stamp({ id: 'h', updated_at: 't' })).toBe('t');
  });
});
