import { clockOf, timeWords } from '../../core/dates';
import { By } from '@angular/platform-browser';
import { AREAS } from './content-areas';
import { LiveContentBoard } from './content-board';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ContentApi, ContentItem, changedFields, stamp } from '../../core/content-api';
import { Fitted, ImageCropper } from '../../core/content-image';
import { Toasts } from '../../core/toast';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeContent } from '../../../testing/fake-content';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';

/** Stands in for the browser crop step (no real picture is decoded or drawn in specs). */
let fitted: Fitted | null = null;
const cropper = { fit: async (file: File) => fitted ?? { file, cropped: null } };

describe('A4 content pages from the server (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fc: ReturnType<typeof fakeContent>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '_test/legacy-advisories',
            data: { area: 'advisories' },
            loadComponent: () => import('./content-board').then((m) => m.LiveContentBoard),
          },
          {
            path: '_test/legacy-hotlines',
            data: { tab: 'sakuna', sub: 'hotlines', area: 'hotlines' },
            loadComponent: () => import('./content-board').then((m) => m.LiveContentBoard),
          },
          ...routes,
        ]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
        { provide: ImageCropper, useValue: cropper },
      ],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const all = (sel = 'button, a.btn') => Array.from(body.querySelectorAll<HTMLElement>(sel));
    const find = (label: string | RegExp, sel = 'button, a.btn') =>
      all(sel).find((x) => (typeof label === 'string' ? x.textContent!.trim() === label : label.test(x.textContent!.trim())));
    const click = (label: string | RegExp, sel?: string) => {
      const b = find(label, sel);
      if (!b)
        throw new Error(
          'No button ' +
            label +
            ' in: ' +
            all('main button')
              .map((x) => x.textContent!.trim())
              .join(' | '),
        );
      b.click();
      harness.detectChanges();
    };
    const field = (label: string) =>
      all('label')
        .find((l) => l.textContent!.includes(label))
        ?.querySelector<HTMLInputElement>('input, textarea, select') ?? null;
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
    fitted = null;
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('refreshes support queue row and counters after one Reply', async () => {
    let replied = false;
    const row = () => ({
      id: 'support-one',
      ref: 'PR-SYNTHETIC',
      category: 'App issue',
      text: 'Synthetic report',
      name: 'Synthetic citizen',
      barangay: 'Tawad',
      status: replied ? 'Replied' : 'New',
      replies: replied ? [{ text: 'Synthetic reviewed reply', by: 'Assigned staff' }] : [],
      created_at: '2026-10-30T01:00:00Z',
    });
    api.on((c) => {
      if (c.path === '/staff/problem-reports' && c.method === 'GET')
        return { status: 200, body: { items: [row()], counts: { all: 1, new: replied ? 0 : 1, replied: replied ? 1 : 0, closed: 0 } } };
      if (c.path === '/staff/problem-reports/support-one' && c.method === 'GET') return { status: 200, body: row() };
      if (c.path === '/staff/problem-reports/support-one/reply' && c.method === 'POST') {
        replied = true;
        return { status: 200, body: row() };
      }
      return undefined;
    }, true);
    const ui = await open('sa', '/support/problem-reports');
    await ui.settle(() => ui.text().includes('PR-SYNTHETIC'));
    ui.click('PR-SYNTHETIC');
    await ui.settle(() => !!ui.find('Reply'));
    ui.click('Reply');
    ui.type('Reply to the resident', 'Synthetic reviewed reply');
    ui.click('Reply', '[role=alertdialog] button');
    await ui.settle(() => ui.text().includes('Reply sent.'));
    expect(calls('/staff/problem-reports/support-one/reply', 'POST')).toHaveLength(1);
    expect(ui.body.querySelector('tbody tr')?.textContent).toContain('Replied');
    expect(ui.text()).toContain('New · 0');
    expect(ui.text()).toContain('Replied · 1');
  });

  it('26 Dec 2026: another tab pressed while the answered report is read again leaves no grey buttons, and says the reply was sent', async () => {
    let replied = false;
    let letGo: () => void = () => undefined;
    const slow = new Promise<void>((go) => (letGo = go));
    const row = () => ({
      id: 'support-one',
      ref: 'PR-SYNTHETIC',
      category: 'App issue',
      text: 'Synthetic report',
      name: 'Synthetic citizen',
      barangay: 'Tawad',
      status: replied ? 'Replied' : 'New',
      replies: replied ? [{ text: 'Synthetic reviewed reply', by: 'Assigned staff' }] : [],
      created_at: '2026-10-30T01:00:00Z',
    });
    api.on((c) => {
      if (c.path === '/staff/problem-reports' && c.method === 'GET')
        return { status: 200, body: { items: [row()], counts: { all: 1, new: replied ? 0 : 1, replied: replied ? 1 : 0, closed: 0 } } };
      if (c.path === '/staff/problem-reports/support-one' && c.method === 'GET')
        return { status: 200, body: row(), ...(replied ? { after: slow } : {}) };
      if (c.path === '/staff/problem-reports/support-one/reply' && c.method === 'POST') {
        replied = true;
        return { status: 200, body: row() };
      }
      return undefined;
    }, true);
    const ui = await open('sa', '/support/problem-reports');
    const toast = vi.spyOn(TestBed.inject(Toasts), 'success');
    await ui.settle(() => ui.text().includes('PR-SYNTHETIC'));
    ui.click('PR-SYNTHETIC');
    await ui.settle(() => !!ui.find('Reply'));
    const before = calls('/staff/problem-reports/support-one').length;
    ui.click('Reply');
    ui.type('Reply to the resident', 'Synthetic reviewed reply');
    ui.click('Reply', '[role=alertdialog] button');
    // It is sent, and the report is being read again on a slow line. The clerk goes on to another tab.
    await ui.settle(() => calls('/staff/problem-reports/support-one').length > before && !ui.body.querySelector('[role=alertdialog]'));
    ui.click(/^Replied/, '.segbar button');
    letGo();
    await ui.settle(() => toast.mock.calls.length === 1);
    expect(String(toast.mock.calls[0][0])).toContain('Reply sent');
    await ui.settle(() => !!ui.find('Reply') && !ui.find('Reply')!.hasAttribute('disabled'));
  });

  it('FE-26: Close shows only to someone with Close, and sends the closing note', async () => {
    let status = 'New';
    let note: string | null = null;
    const row = () => ({
      id: 'support-two',
      ref: 'PR-2026-0002',
      category: 'App issue',
      text: 'Synthetic report',
      name: 'Synthetic citizen',
      barangay: 'Tawad',
      status,
      replies: status === 'New' ? [] : [{ text: 'Synthetic reviewed reply', by: 'Assigned staff' }],
      closing_note: note,
      closed_by: note ? 'Super Admin' : null,
      created_at: '2026-10-30T01:00:00Z',
    });
    api.on((c) => {
      if (c.path === '/staff/problem-reports' && c.method === 'GET')
        return {
          status: 200,
          body: {
            items: [row()],
            counts: { New: status === 'New' ? 1 : 0, Replied: status === 'Replied' ? 1 : 0, Closed: status === 'Closed' ? 1 : 0 },
          },
        };
      if (c.path === '/staff/problem-reports/support-two' && c.method === 'GET') return { status: 200, body: row() };
      if (c.path === '/staff/problem-reports/support-two/close' && c.method === 'POST') {
        status = 'Closed';
        note = String((c.body as { note: string }).note);
        return { status: 200, body: row() };
      }
      return undefined;
    }, true);
    status = 'Replied';
    let ui: Awaited<ReturnType<typeof open>>;
    // View only: Close is not shown at all (Reply stays, locked, as on every board).
    ui = await open('viewer', '/support/problem-reports');
    await ui.settle(() => ui.text().includes('PR-2026-0002'));
    ui.click('PR-2026-0002');
    await ui.settle(() => ui.text().includes('Synthetic reviewed reply'));
    expect(ui.find('Close report')).toBeUndefined();
    expect(ui.find('Reply')?.hasAttribute('disabled')).toBe(true);
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    ui = await open('sa', '/support/problem-reports');
    await ui.settle(() => ui.text().includes('PR-2026-0002'));
    ui.click('PR-2026-0002');
    await ui.settle(() => !!ui.find('Close report'));
    // SUP-13: a reply too short to send says why its button is off.
    const dialog = () => ui.body.querySelector('[role=alertdialog]')!.textContent!;
    ui.click('Reply');
    expect(dialog()).toContain('Write at least 10 characters.');
    ui.type('Reply to the resident', 'Too short');
    expect(dialog()).toContain('Write at least 10 characters.');
    ui.type('Reply to the resident', 'Long enough now.');
    expect(dialog()).not.toContain('Write at least');
    // Typed words are asked about before the box closes.
    const discard = vi.spyOn(window, 'confirm').mockReturnValue(true);
    ui.click('Cancel', '[role=alertdialog] button');
    expect(discard).toHaveBeenCalledWith('Close and discard what you typed?');
    discard.mockRestore();
    ui.click('Close report');
    ui.type('Closing note for the resident', 'Fixed in the latest app update.');
    ui.click('Close report', '[role=alertdialog] button');
    await ui.settle(() => ui.text().includes('The report is closed.'));
    expect(calls('/staff/problem-reports/support-two/close', 'POST').map((c) => c.body)).toEqual([
      { note: 'Fixed in the latest app update.' },
    ]);
    await ui.settle(() => ui.text().includes('Fixed in the latest app update. (Super Admin)'));
  });

  it('FE-29: a new report can be closed before anyone replied; the dialog says the note is the answer, and a refused note names the field', async () => {
    let status = 'New';
    let note: string | null = null;
    let refuse = true;
    const row = () => ({
      id: 'support-three',
      ref: 'PR-2026-0003',
      category: 'App issue',
      text: 'Synthetic report',
      name: 'Synthetic citizen',
      barangay: 'Tawad',
      status,
      replies: [],
      closing_note: note,
      closed_by: note ? 'Super Admin' : null,
      created_at: '2026-10-30T01:00:00Z',
    });
    api.on((c) => {
      if (c.path === '/staff/problem-reports' && c.method === 'GET')
        return {
          status: 200,
          body: { items: [row()], counts: { New: status === 'New' ? 1 : 0, Replied: 0, Closed: status === 'Closed' ? 1 : 0 } },
        };
      if (c.path === '/staff/problem-reports/support-three' && c.method === 'GET') return { status: 200, body: row() };
      if (c.path === '/staff/problem-reports/support-three/close' && c.method === 'POST') {
        if (refuse) {
          refuse = false;
          return {
            status: 400,
            body: {
              error: {
                code: 'VALIDATION_FAILED',
                message: 'x',
                details: [
                  {
                    path: '/note',
                    message: 'Write a closing note (5 to 500 characters); nobody has replied, so it is the answer the resident reads',
                  },
                ],
              },
            },
          };
        }
        status = 'Closed';
        note = String((c.body as { note: string }).note);
        return { status: 200, body: row() };
      }
      return undefined;
    }, true);
    // View only: no Close on a new report either.
    let ui = await open('viewer', '/support/problem-reports');
    await ui.settle(() => ui.text().includes('PR-2026-0003'));
    ui.click('PR-2026-0003');
    await ui.settle(() => !!ui.find('Reply'));
    expect(ui.find('Close report')).toBeUndefined();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    ui = await open('sa', '/support/problem-reports');
    await ui.settle(() => ui.text().includes('PR-2026-0003'));
    ui.click('PR-2026-0003');
    await ui.settle(() => !!ui.find('Close report'));
    ui.click('Close report');
    await ui.settle(() => !!ui.body.querySelector('[role=alertdialog]'));
    expect(ui.body.querySelector('[role=alertdialog]')!.textContent).toContain('your note is the answer the resident reads');
    ui.type('Closing note for the resident', 'Duplicate of PR-2026-0002.');
    ui.click('Close report', '[role=alertdialog] button');
    await ui.settle(() =>
      ui
        .text()
        .includes(
          'Closing note for the resident: write a closing note (5 to 500 characters); nobody has replied, so it is the answer the resident reads.',
        ),
    );
    ui.click('Close report');
    ui.type('Closing note for the resident', 'Duplicate of PR-2026-0002.');
    ui.click('Close report', '[role=alertdialog] button');
    await ui.settle(() => ui.text().includes('The report is closed.'));
    expect(calls('/staff/problem-reports/support-three/close', 'POST').map((c) => c.body)).toEqual([
      { note: 'Duplicate of PR-2026-0002.' },
      { note: 'Duplicate of PR-2026-0002.' },
    ]);
    await ui.settle(() => ui.text().includes('Duplicate of PR-2026-0002. (Super Admin)'));
  });

  it('does not publish a delayed queue result after captured context changes', async () => {
    const ui = await open('sa', '/balita/balita-posts/manage');
    await ui.settle(() => ui.text().includes('Coastal cleanup'));
    const page = ui.harness.routeDebugElement!.query(By.directive(LiveContentBoard)).componentInstance as {
      load: (cursor: null, guard: () => boolean) => Promise<void>;
      items: () => ContentItem[];
      counts: () => Record<string, number>;
    };
    const before = JSON.stringify(page.items()),
      counts = JSON.stringify(page.counts());
    let current = true;
    let release!: (result: { items: ContentItem[]; counts: Record<string, number> }) => void;
    vi.spyOn(TestBed.inject(ContentApi), 'list').mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const pending = page.load(null, () => current);
    current = false;
    release({ items: [{ id: 'late-private', status: 'Replied' }], counts: { all: 99, replied: 99 } });
    await pending;
    expect(JSON.stringify(page.items())).toBe(before);
    expect(JSON.stringify(page.counts())).toBe(counts);
  });

  it('the Content editor (editor1) writes a draft but cannot publish it (FE-21, QA-03 L3)', async () => {
    const { settle, text, click, type, find } = await open('editor1', '/balita/balita-posts/manage');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
    click('New post');
    type('Title', 'Water interruption on Monday');
    type('Text', 'From 8 AM to 5 PM in Poblacion.');
    click('Save as draft');
    await settle(() => text().includes('The post was saved as a draft.'));
    // No author typed and no official: the post goes out under the LGU, never blank and never a person's name.
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({ official: '', author: 'Milagros, Masbate LGU' });
    const publish = find('Publish') as HTMLButtonElement | undefined;
    expect(!publish || publish.disabled).toBe(true);
    publish?.click();
    expect(api.calls.filter((c) => c.path.endsWith('/publish')).length).toBe(0);
  });

  it('writes a Balita post as a draft, then publishes it (Super Admin)', async () => {
    const { settle, text, click, type, find } = await open('sa', '/balita/balita-posts/manage');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
    expect(text()).not.toMatch(/(Live|Sample) data/);
    click('New post');
    expect((find('Save as draft') as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain('Still needed: Title, Text.');
    type('Title', 'Water interruption on Monday');
    type('Text', 'From 8 AM to 5 PM in Poblacion.');
    click('Save as draft');
    await settle(() => text().includes('The post was saved as a draft.'));
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({
      title: 'Water interruption on Monday',
      kind: 'Abiso',
      body: 'From 8 AM to 5 PM in Poblacion.',
      barangay: null,
      category: null,
    });
    expect(text()).toContain('Draft');
    click('Publish');
    await settle(() => text().includes('The post is published.'));
    const id = fc.db['posts'].find((x) => x['title'] === 'Water interruption on Monday')!.id;
    expect(calls('/staff/posts/' + id + '/publish', 'POST').length).toBe(1);
    expect(fc.db['posts'].find((x) => x.id === id)!.status).toBe('Published');
  });

  it('sends the version it saw and, on a conflict, reloads the post with the yellow warning and Updated tags (v1.1.3)', async () => {
    const { settle, text, click, type, body } = await open('editor1', '/balita/balita-posts/manage');
    await settle(() => text().includes('Free rabies shots'));
    click('Free rabies shots');
    click('Edit');
    type('Title', 'Free rabies shots for dogs and cats');
    fc.touch('posts', 'p2', { title: 'Free anti-rabies shots', category: 'pets' });
    click('Save changes');
    await settle(() => text().includes('Someone else changed this post while you had it open.'));
    expect(calls('/staff/posts/p2', 'PATCH')[0].body).toMatchObject({ expected_version: 1 }); // refused: 409 VERSION_CONFLICT
    expect(fc.db['posts'].find((x) => x.id === 'p2')!['title']).toBe('Free anti-rabies shots'); // nothing overwritten
    expect(calls('/staff/posts/p2').length).toBe(1); // reloaded through the single GET, not the list
    expect(body.querySelector('.note.warn')).toBeTruthy();
    const tagged = Array.from(body.querySelectorAll('.upd')).map((t) => t.closest('td, dd')!.textContent!.replace(/\s+/g, ' ').trim());
    expect(tagged.some((t) => t.startsWith('Free anti-rabies shots'))).toBe(true);
    expect(tagged.some((t) => t.startsWith('Pets'))).toBe(true);
    // Making the change again on the fresh copy works.
    click('Edit');
    type('Title', 'Free anti-rabies shots for pets');
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/posts/p2', 'PATCH')[1].body).toMatchObject({
      title: 'Free anti-rabies shots for pets',
      category: 'pets',
      expected_version: 2,
    });
  });

  it('deletes a draft only after the danger confirm', async () => {
    const { settle, text, click, body } = await open('editor1', '/balita/balita-posts/manage');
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
    const { settle, text, click, find } = await open('viewer', '/balita/balita-posts/manage');
    await settle(() => text().includes('Free rabies shots'));
    expect(find('New post')).toBeUndefined();
    click('Free rabies shots');
    const publish = find('Publish') as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    expect(publish.querySelector('app-icon')).toBeTruthy();
    expect(find('Edit')).toBeUndefined();
    expect(text()).toMatch(/You can look at this, but not press .*Publish.*\. Who can do that: the Super Admin\./);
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

  it('events: New opens in a box; the time is picked with the clock and kept in words', async () => {
    const { settle, text, click, body, harness } = await open('sa', '/balita/events');
    await settle(() => text().includes('Eye screening'));
    click('Eye screening');
    click('Edit');
    const box = () => body.querySelector<HTMLElement>('.ebox:not(.pbox)[role=dialog]');
    expect(box()).toBeTruthy();
    // Kim, 27 Dec 2026: the picture and the summary share the left side; dates, time and category sit two to a row.
    expect(box()!.querySelector('.eleft')!.textContent).toContain('Summary');
    expect([...box()!.querySelectorAll('.efields .half .lbl')].map((x) => x.textContent!.replace('*', '').trim())).toEqual([
      'Starts on',
      'Ends on (Optional)',
      'Time',
      'Category',
    ]);
    const time = box()!.querySelector<HTMLInputElement>('input[type=time]')!;
    time.value = '13:30';
    time.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save changes');
    await settle(() => !box());
    expect(calls('/staff/events/e1', 'PATCH').at(-1)!.body).toMatchObject({ time_label: '1:30 PM' });
    expect([clockOf('8:00 AM'), clockOf('12:05 pm'), clockOf('12:00 AM'), clockOf('8:00 AM to 12:00 NN')]).toEqual([
      '08:00',
      '12:05',
      '00:00',
      '',
    ]);
    expect([timeWords('00:15'), timeWords('12:00'), timeWords('')]).toEqual(['12:15 AM', '12:00 PM', '']);
  });

  it('says no number before the list was read, and takes nothing away when it can’t be read again (S26, S27)', async () => {
    let down = true;
    api.on((c) => (down && c.method === 'GET' && c.path === '/staff/posts' ? envelope(500, 'INTERNAL', 'Server error') : undefined), true);
    const { settle, text, click, type, body } = await open('editor1', '/balita/balita-posts/manage');
    const names = () => [...body.querySelectorAll('main tbody td.main')].map((td) => td.textContent!.trim());
    await settle(() => text().includes('Try again'));
    expect(body.querySelector('main .tcount')).toBeNull();
    down = false;
    click('Try again');
    await settle(() => names().length === 2);
    expect(body.querySelector('main .tcount')!.textContent).toContain('2 posts');
    click('Free rabies shots');
    click('Edit');
    type('Title', 'Free rabies shots for dogs');
    down = true;
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    // It was saved: the list and the panel show it, and the page says from when the rest is.
    expect(names()).toEqual(['Coastal cleanup this Saturday', 'Free rabies shots for dogs']);
    expect(body.querySelector('.side h2')!.textContent).toContain('Free rabies shots for dogs');
    expect(text()).toContain('What you see is from');
    // Another tab is another question: these rows are no answer to it.
    click(/^Published/);
    await settle(() => !names().length);
    expect(text()).not.toContain('What you see is from');
    expect(body.querySelector('main .tcount')).toBeNull();
  });

  it('names the facts of a row, so it reads as a card in a narrow window (S30)', async () => {
    const { settle, text, body } = await open('sa', '/balita/events');
    await settle(() => text().includes('Eye screening'));
    const cells = [...body.querySelector('main table.as-cards tbody tr')!.querySelectorAll('td')];
    expect(cells.map((td) => td.getAttribute('data-label'))).toEqual([null, null, 'Date', 'Venue', 'Interested', 'Status']);
  });

  it('says so when a link names a record that isn’t there (S31)', async () => {
    const { settle, text } = await open('sa', '/balita/events?id=e9');
    await settle(() => text().includes("This event can't be opened. It may have been removed, or it is outside your access."));
    expect(text()).toContain('Eye screening');
  });
  it('doesn’t call a record removed when it only couldn’t be read (S31)', async () => {
    api.on((c) => (c.path === '/staff/events/e9' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const { settle, text } = await open('sa', '/balita/events?id=e9');
    await settle(() => text().includes("The event in this link couldn't be read."));
    expect(text()).not.toContain('It may have been removed');
  });

  it('marks a banner with unpublished changes, and discards them with the danger confirm', async () => {
    const { settle, text, click, body } = await open('sa', '/app-content/home-banners');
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

  it('events: Edit and Delete follow the server rules, and Archive tells of the alert (content-06, 07, 10, 11)', async () => {
    fc.db['events'][0]['starts_on'] = '2099-10-07';
    fc.db['events'].push(
      { ...fc.db['events'][0], id: 'e2', title: 'Old bazaar', status: 'Archived' },
      { ...fc.db['events'][0], id: 'e3', title: 'Clean-up drive', status: 'Draft' },
    );
    let ui = await open('editor1', '/balita/events');
    await ui.settle(() => ui.text().includes('Old bazaar'));
    ui.click('Eye screening');
    expect((ui.find('Edit') as HTMLButtonElement).disabled).toBe(true);
    expect(ui.text()).toContain('Residents already see this event, so changing it needs Publish.');
    expect(ui.find('Delete')).toBeUndefined();
    ui.click('Clean-up drive');
    expect((ui.find('Edit') as HTMLButtonElement).disabled).toBe(false);
    expect((ui.find('Delete') as HTMLButtonElement).disabled).toBe(false);
    ui.click('Old bazaar');
    expect(ui.find('Edit')).toBeUndefined();
    expect(ui.find('Delete')).toBeUndefined();
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    ui = await open('sa', '/balita/events');
    await ui.settle(() => ui.text().includes('Eye screening'));
    ui.click('Eye screening');
    ui.click('Edit');
    expect(ui.text()).toContain(
      'Residents see this change right away. Those who marked it Interested get an alert when its date, time or venue changes.',
    );
    ui.click('Cancel');
    ui.click('Archive');
    expect(ui.body.querySelector('[role=alertdialog]')!.textContent).toContain(
      'Those who marked it Interested get an alert that it was removed.',
    );
  });

  it('events: the counts on the filter buttons follow an archive made under Published (C16)', async () => {
    fc.db['events'].push({ ...fc.db['events'][0], id: 'e2', title: 'Old bazaar', status: 'Archived' });
    const ui = await open('sa', '/balita/events');
    await ui.settle(() => ui.text().includes('Published · 1') && ui.text().includes('Archived · 1'));
    ui.click(/^Published/);
    await ui.settle(() => !ui.text().includes('Old bazaar') && ui.text().includes('Eye screening'));
    ui.click('Eye screening');
    ui.click('Archive');
    ui.click('Archive', '[role=alertdialog] button');
    await ui.settle(() => ui.text().includes('Published · 0'));
    expect(ui.text()).toContain('Archived · 2');
  });

  it('pop-ups: New offers only the tabs without one, and says so when every tab has one (C19)', async () => {
    const poster = (tab: string) => ({
      id: 'p-' + tab,
      key: tab,
      status: 'Live',
      live: { tab, title: 'Poster ' + tab, audience: 'everyone' },
      draft: null,
      edited_by: 'Seed',
      edited_at: null,
      version: 1,
    });
    let tabs = ['home', 'tulong', 'balita', 'events', 'dokyu'];
    api.on(
      (c) => (c.path === '/staff/posters' && c.method === 'GET' ? { status: 200, body: { items: tabs.map(poster) } } : undefined),
      true,
    );
    let ui = await open('sa', '/app-content/tab-pop-up-posters');
    await ui.settle(() => ui.text().includes('Poster dokyu'));
    ui.click(/New pop-up/);
    expect(ui.text()).toContain('All app tabs already have a pop-up');
    expect(ui.text()).toContain('open its current pop-up in the list and press Edit.');
    expect(ui.field('App tab')).toBeFalsy();
    const buttons = Array.from(document.querySelectorAll('[role=alertdialog] button')).map((b) => b.textContent!.trim());
    expect(buttons).toEqual(['OK']);
    ui.click('OK', '[role=alertdialog] button');
    expect(ui.text()).not.toContain('All app tabs already have a pop-up');
    ui.click('Poster dokyu');
    expect(ui.text()).toContain('Not edited yet');
    expect(ui.text()).not.toContain('by Seed');
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    tabs = ['home', 'tulong', 'dokyu'];
    ui = await open('sa', '/app-content/tab-pop-up-posters');
    await ui.settle(() => !!ui.find(/New pop-up/));
    ui.click(/New pop-up/);
    expect(ui.text()).not.toContain('All app tabs already have a pop-up');
    const labels = (f: string) => Array.from(ui.field(f)!.querySelectorAll('option')).map((o) => o.textContent!.trim());
    expect(labels('App tab')).toEqual(['Balita', 'Events']);
    expect(ui.field('App tab')!.value).toBe('balita');
    expect(labels('Shown to')).toEqual(['Everyone', 'Verified residents']);
    // A new one is made in a box over the page (Kim, 26 Dec 2026); Escape closes it.
    const box = () => document.querySelector('[role=dialog][aria-labelledby=ed-h]');
    expect(box()!.contains(ui.field('App tab')!)).toBe(true);
    expect(document.querySelectorAll('#ed-h').length).toBe(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await ui.settle(() => !box());
    // An existing one is edited in the same box, and shows its own tab, which cannot change.
    ui.click('Poster home');
    ui.click('Edit');
    expect(ui.field('App tab')!.value).toBe('home');
    expect(box()!.contains(ui.field('App tab')!)).toBe(true);
    // Something was typed: Escape asks first, and "No" keeps the box with the words in it (26 Dec 2026).
    ui.type('Title', 'Typhoon notice');
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    escape();
    expect(ask).toHaveBeenCalledExactlyOnceWith('Close and discard what you typed?');
    expect(ui.field('Title')!.value).toBe('Typhoon notice');
    escape();
    await ui.settle(() => !box());
    ui.click('Edit');
    expect(ui.field('Title')!.value).toBe('Poster home');
    ui.click('Cancel', '[role=dialog] button');
    await ui.settle(() => !box());
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ui.find('Edit')).toBeTruthy();
  });

  it('events: publishing one that is already over asks first; one still to come does not (content-30)', async () => {
    fc.db['events'].push(
      { ...fc.db['events'][0], id: 'e2', title: 'Past drive', status: 'Draft', starts_on: '2020-12-02', ends_on: null },
      { ...fc.db['events'][0], id: 'e3', title: 'Coming drive', status: 'Draft', starts_on: '2099-12-02', ends_on: null },
    );
    const ui = await open('sa', '/balita/events');
    await ui.settle(() => ui.text().includes('Past drive'));
    const publishes = () => ui.body.querySelectorAll('[role=alertdialog]').length;
    ui.click('Past drive');
    ui.click('Publish');
    expect(ui.body.querySelector('[role=alertdialog]')!.textContent).toContain('This event is already over. Publish it anyway?');
    expect(calls('/staff/events/e2/publish', 'POST')).toHaveLength(0);
    ui.click('Publish', '[role=alertdialog] button');
    await ui.settle(() => ui.text().includes('The event is published.'));
    ui.click('Coming drive');
    ui.click('Publish');
    expect(publishes()).toBe(0);
    await ui.settle(() => calls('/staff/events/e3/publish', 'POST').length === 1);
  });

  it('events: asks who it is for, checks the dates before sending, and says a refusal beside Save (content-14, X01)', async () => {
    const ui = await open('sa', '/balita/events');
    await ui.settle(() => ui.text().includes('Eye screening'));
    ui.click('New event');
    ui.type('Title', 'Libreng konsulta');
    ui.type('Venue', 'Covered court');
    ui.type('Starts on', '2099-01-10');
    ui.type('Ends on', '2099-01-08');
    const save = () => ui.find('Save as draft') as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    expect(ui.text()).toContain('Ends on: this is before the start date.');
    ui.type('Ends on', '2099-01-12');
    expect(save().disabled).toBe(false);
    ui.type('Who is it for', 'Tawad');
    let refuse = true;
    api.on((c) => {
      if (!refuse || c.path !== '/staff/events' || c.method !== 'POST') return undefined;
      refuse = false;
      return envelope(400, 'VALIDATION_FAILED', 'Check the fields', {
        details: [{ path: '/venue', message: 'Too big: expected string to have <=200 characters' }],
      });
    }, true);
    ui.click('Save as draft');
    await ui.settle(() => !!ui.body.querySelector('.side .notice.bad'));
    expect(ui.body.querySelector('.side .notice.bad')!.textContent!.trim()).toBe('Venue: use 200 characters or fewer.');
    expect(ui.field('Title')!.value).toBe('Libreng konsulta'); // what was typed stays
    ui.click('Save as draft');
    await ui.settle(() => ui.text().includes('The event was saved as a draft.'));
    expect(calls('/staff/events', 'POST')[1].body).toMatchObject({ barangay: 'Tawad', ends_on: '2099-01-12' });
  });

  it('banners: the editor discards but does not delete, and a link is a website or an app screen (content-08, 13)', async () => {
    let ui = await open('editor1', '/app-content/home-banners');
    await ui.settle(() => ui.text().includes('Park Naton at dusk'));
    ui.click('Park Naton at dusk');
    expect((ui.find('Discard changes') as HTMLButtonElement).disabled).toBe(false);
    ui.click('Edit');
    ui.type('When tapped, it opens', 'web');
    ui.type('Web address', 'example.com');
    expect(ui.text()).toContain('Web address: type the full address, starting with https://.');
    expect((ui.find('Save changes') as HTMLButtonElement).disabled).toBe(true);
    ui.type('Web address', 'https://example.com/news');
    expect((ui.find('Save changes') as HTMLButtonElement).disabled).toBe(false);
    ui.type('When tapped, it opens', 'milagros://events');
    ui.click('Save changes');
    await ui.settle(() => ui.text().includes('Changes saved.'));
    expect(calls('/staff/banners/b2', 'PATCH')[0].body).toMatchObject({ link: 'milagros://events' });
    fc.db['banners'][1].status = 'Hidden';
    TestBed.inject(AccessService).signOut();
    TestBed.resetTestingModule();
    ui = await open('editor1', '/app-content/home-banners');
    await ui.settle(() => ui.text().includes('Park Naton at dusk'));
    ui.click('Park Naton at dusk');
    expect((ui.find('Delete') as HTMLButtonElement).disabled).toBe(true);
    expect(ui.text()).toContain('Events');
  });

  it('takes an uploaded picture off (content-16)', async () => {
    const ui = await open('sa', '/app-content/home-banners');
    await ui.settle(() => ui.text().includes('Park Naton at dusk'));
    ui.click('The MILAGROS letters');
    ui.click('Edit');
    expect(ui.find('Remove picture')).toBeUndefined(); // nothing uploaded: the app's own picture
    ui.click('Park Naton at dusk');
    ui.click('Edit');
    ui.click('Remove picture');
    expect(ui.text()).toContain('The picture is taken off when you save.');
    ui.click('Save changes');
    await ui.settle(() => ui.text().includes('Changes saved.'));
    expect(calls('/staff/banners/b2', 'PATCH')[0].body).toMatchObject({ photo_file_id: null });
  });

  it('goes to the panel when it sits below the list (content-15)', async () => {
    const ui = await open('sa', '/balita/balita-posts/manage');
    await ui.settle(() => ui.text().includes('Coastal cleanup'));
    const went: string[] = [];
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const below = this.classList.contains('side');
      return { top: below ? 1500 : 100, bottom: below ? 1900 : 1400, height: 400 } as DOMRect;
    });
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      went.push(this.getAttribute('aria-labelledby') ?? '');
    };
    try {
      ui.click('Coastal cleanup this Saturday');
      await ui.settle(() => went.includes('pk-h'));
      expect(document.activeElement?.id).toBe('pk-h');
      ui.click('Edit');
      await ui.settle(() => went.includes('ed-h'));
      expect(document.activeElement?.id).toBe('ed-h');
    } finally {
      rect.mockRestore();
      // Taken away again when it wasn't there before: left behind, it hid the one another file puts on Element.
      if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scroll);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });

  it('events and problem reports open in a box over the page, and Close or Escape leaves it', async () => {
    const ui = await open('sa', '/balita/events');
    await ui.settle(() => ui.text().includes('Eye screening'));
    const box = () => ui.body.querySelector<HTMLElement>('.pbox[role=dialog]');
    expect(box()).toBeNull();
    ui.click('Eye screening');
    expect(box()!.textContent).toContain('Venue');
    box()!.querySelector<HTMLButtonElement>('.x')!.click();
    await ui.settle(() => !box());
    ui.click('Eye screening');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await ui.settle(() => !box());
  });

  it('a banner opens, is edited and is made in a box over the page (Kim, 27 Dec 2026)', async () => {
    const ui = await open('sa', '/app-content/home-banners');
    await ui.settle(() => ui.text().includes('The MILAGROS letters'));
    ui.click('The MILAGROS letters');
    const box = () => ui.body.querySelector<HTMLElement>('.veil [role=dialog]');
    expect(box()!.classList).toContain('pbox');
    ui.click('Edit');
    await ui.settle(() => !!box() && !box()!.classList.contains('pbox'));
    expect(box()!.querySelector('#ed-h')!.textContent).toBe('Edit banner');
    ui.click('Cancel');
    // Back to the banner itself, then out.
    await ui.settle(() => !!box()?.classList.contains('pbox'));
    box()!.querySelector<HTMLButtonElement>('.x')!.click();
    await ui.settle(() => !box());
    ui.click('New banner');
    await ui.settle(() => !!box());
    expect(box()!.querySelector('#ed-h')!.textContent).toBe('New banner');
    expect(ui.body.querySelectorAll('section.side')).toHaveLength(1);
  });

  it('opens the report the queue named, shows the thread, and says who answered first (IMP-01, SUP-05, 09, 12)', async () => {
    const replies = [{ text: 'First answer', by: 'Information staff', at: '2026-10-30T02:00:00Z' }];
    let status = 'Replied';
    const row = () => ({
      id: 'support-four',
      ref: 'PR-2026-0004',
      category: 'App issue',
      text: 'Synthetic report',
      name: 'Synthetic citizen',
      barangay: 'Tawad',
      status,
      version: replies.length + (status === 'Closed' ? 5 : 0),
      replies: [...replies],
      messages: [
        ...replies.map((r) => ({ from: 'office', text: r.text, at: r.at })),
        { from: 'you', text: 'It still fails', at: '2026-10-30T03:00:00Z' },
      ],
      created_at: '2026-10-30T01:00:00Z',
    });
    const seen = row();
    api.on((c) => {
      if (c.path === '/staff/problem-reports' && c.method === 'GET') return { status: 200, body: { items: [row()], counts: {} } };
      if (c.path === '/staff/problem-reports/support-four' && c.method === 'GET') return { status: 200, body: row() };
      if (c.path === '/staff/problem-reports/support-four/reply')
        return status === 'Closed'
          ? envelope(409, 'REPORT_CLOSED', 'This report is already closed')
          : envelope(409, 'VERSION_CONFLICT', 'Changed');
      return undefined;
    }, true);
    const ui = await open('sa', '/support/problem-reports?open=support-four');
    await ui.settle(() => !!ui.body.querySelector('.side .hist li'));
    const said = Array.from(ui.body.querySelectorAll('.side .hist li')).map((l) => l.textContent!.trim());
    expect(said[0]).toMatch(/^First answer.*Information staff · 30 Oct 2026/);
    expect(said[1]).toMatch(/^It still fails.*Synthetic citizen · 30 Oct 2026/);
    const reply = () => {
      ui.click('Reply');
      ui.type('Reply to the resident', 'My late answer to you');
      ui.click('Reply', '[role=alertdialog] button');
    };
    replies.push({ text: 'Second answer', by: 'Another colleague', at: '2026-10-30T04:00:00Z' });
    reply();
    await ui.settle(() => ui.text().includes('Someone else answered this report first. Your reply was not sent.'));
    expect(calls('/staff/problem-reports/support-four/reply', 'POST')[0].body).toMatchObject({ expected_version: seen.version });
    expect(ui.text()).toContain('You wrote: "My late answer to you"');
    expect(ui.text()).toContain('Second answer');
    status = 'Closed'; // closed by a colleague while this page still shows it open
    reply();
    await ui.settle(() => ui.text().includes('This report was closed by a colleague. Your reply was not sent.'));
    expect(ui.text()).not.toContain('Current report read');
  });

  it('Resident IDs: after a suspension every choice has its new number, also the ones not opened; the box says what is missing', async () => {
    const card = (n: number, status: string) => ({
      id: 'card-' + n,
      version: 1,
      number: 'MM-RES-2024-930' + n,
      holder_name: 'Synthetic Holder ' + n,
      barangay: 'Tawad',
      status,
      generation: 1,
      valid_until: '2029-01-01',
      issued_at: '2026-01-01T00:00:00Z',
    });
    const cards = [card(1, 'Active'), card(2, 'Active')];
    api.on((c) => {
      if (c.path === '/staff/resident-ids/card-1/suspend' && c.method === 'POST') {
        cards[0] = { ...cards[0], status: 'Suspended', version: 2 };
        return { status: 200, body: cards[0] };
      }
      if (c.path === '/staff/resident-ids/card-1' && c.method === 'GET') return { status: 200, body: cards[0] };
      if (c.path !== '/staff/resident-ids' || c.method !== 'GET') return undefined;
      const status = new URLSearchParams(c.search).get('status');
      const items = cards.filter((x) => !status || x.status === status);
      const n = (st: string) => cards.filter((x) => x.status === st).length;
      return {
        status: 200,
        body: { items, counts: { Active: n('Active'), Suspended: n('Suspended'), Expired: n('Expired') }, next_cursor: null },
      };
    }, true);
    const { settle, text, click, type, find } = await open('sa', '/digital-id/resident-ids');
    await settle(() => text().includes('Active · 2'));
    click('Active · 2');
    await settle(() => text().includes('MM-RES-2024-9301'));
    click('MM-RES-2024-9301');
    // Testers, 2 Jan 2027: Reissue was hard to find, so each button says beside it what it does.
    expect(text()).toContain('Scans of the card show it as not valid until it is reinstated.');
    expect(text()).toContain('The resident gets a new card, and the old one stops scanning as valid.');
    click('Suspend');
    expect(text()).toContain('Still needed: your answer to “Why is it suspended?” (at least 10 characters).');
    expect(find('Suspend', '[role=alertdialog] button')!.hasAttribute('disabled')).toBe(true);
    type('Why is it suspended?', 'Reported lost by the holder.');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    click('Cancel', '[role=alertdialog] button');
    expect(ask).toHaveBeenCalledWith('Close and discard what you typed?');
    expect(text()).toContain('Why is it suspended?');
    ask.mockRestore();
    click('Suspend', '[role=alertdialog] button');
    await settle(() => text().includes('Suspended · 1') && text().includes('Active · 1'));
  });

  // The older-app incident board moved to its own register and record page (Sakuna v2 §2): incident-register.spec.ts.
  it('suspends a Resident ID with a reason (sa); an ID changed meanwhile is reloaded instead', async () => {
    const { settle, text, click, type } = await open('sa', '/digital-id/resident-ids');
    await settle(() => text().includes('MM-RES-2024-9101'));
    // Tester, 28 Dec 2026: Reissue was hard to find.
    expect(text()).toContain('Click an ID to suspend, reinstate or reissue it.');
    click('MM-RES-2024-9101');
    click('Suspend');
    type('Why is it suspended?', 'Reported lost by the holder.');
    fc.touch('ids', 'r1', { valid_until: '2030-01-01' });
    click('Suspend', '[role=alertdialog] button');
    await settle(() => text().includes('Someone else changed this Resident ID'));
    expect(calls('/staff/resident-ids/r1/suspend', 'POST')[0].body).toEqual({
      reason: 'Reported lost by the holder.',
      expected_version: 1,
    }); // refused
    expect(text()).toContain('1 Jan 2030');
    click('Suspend');
    type('Why is it suspended?', 'Reported lost by the holder.');
    click('Suspend', '[role=alertdialog] button');
    await settle(() => text().includes('The ID is suspended.'));
    expect(text()).toContain('To reissue this ID, reinstate it first.');
    expect(calls('/staff/resident-ids/r1/suspend', 'POST')[1].body).toEqual({
      reason: 'Reported lost by the holder.',
      expected_version: 2,
    });
    expect(text()).toContain('Reinstate');
  });

  // Testers, 2 Jan 2027: staff with one of the two rights saw no line at all, and Reinstate asked for the wrong right.
  it('the help lines name only what this person may do, and Reinstate goes with Suspend, as on the server', async () => {
    const saved = structuredClone(STAFF_ME.viewer);
    const may = (...actions: string[]) => {
      STAFF_ME.viewer.person.tabs['digital-id'].items['Milagros Resident ID'] = ['View', ...actions];
    };
    const off = (b: HTMLElement | undefined) => (b as HTMLButtonElement).disabled;
    try {
      fc.touch('ids', 'r1', { status: 'Suspended', suspended_reason: 'Lost by the holder.' });
      may('Suspend');
      const stops = await open('viewer', '/digital-id/resident-ids');
      await stops.settle(() => stops.text().includes('MM-RES-2024-9101'));
      expect(stops.text()).toContain('Click an ID to suspend or reinstate it.');
      stops.click('MM-RES-2024-9101');
      expect(stops.text()).not.toContain('To reissue this ID, reinstate it first.');
      expect(off(stops.find('Reinstate'))).toBe(false);
      stops.click('Reinstate');
      stops.click('Reinstate', '[role=alertdialog] button');
      await stops.settle(() => stops.text().includes('The ID is valid again.'));
      TestBed.inject(AccessService).signOut();
      TestBed.resetTestingModule();

      fc.touch('ids', 'r1', { status: 'Suspended', suspended_reason: 'Lost by the holder.' });
      may('Issue');
      const issues = await open('viewer', '/digital-id/resident-ids');
      await issues.settle(() => issues.text().includes('MM-RES-2024-9101'));
      expect(issues.text()).toContain('Click an ID to reissue it.');
      issues.click('MM-RES-2024-9101');
      expect(issues.text()).toContain('To reissue this ID, reinstate it first.');
      expect(off(issues.find('Reinstate'))).toBe(true);
      TestBed.inject(AccessService).signOut();
      TestBed.resetTestingModule();

      may();
      const looks = await open('viewer', '/digital-id/resident-ids');
      await looks.settle(() => looks.text().includes('MM-RES-2024-9101'));
      looks.click('MM-RES-2024-9101');
      expect(looks.text()).not.toMatch(/Click an ID to|To reissue this ID/);
    } finally {
      STAFF_ME.viewer = saved;
    }
  });

  it('guards hotline edits by version (v1.1.3)', async () => {
    // FE-02 (owner ruling (c)): /sakuna/hotlines now manages the coordination contacts the app shows; the legacy
    // /staff/hotlines list keeps its content-board editor and its version guard, tested here on a test route.
    const { settle, text, click, type, find } = await open('sa', '/_test/legacy-hotlines');
    await settle(() => !!find('Emergency'));
    click('Emergency');
    click('Edit');
    type('Number', '112');
    fc.touch('hotlines', 'h1', { number: '911 / 117' });
    click('Save changes');
    await settle(() => text().includes('Someone else changed this hotline'));
    expect(calls('/staff/hotlines/h1', 'PATCH')[0].body).toMatchObject({ number: '112', expected_version: 1 });
    expect(fc.db['hotlines'][0]['number']).toBe('911 / 117');
    expect(text()).toContain('911 / 117');
  });
});

describe('A4 review fixes (Ericson)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fc: ReturnType<typeof fakeContent>;
  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '_test/legacy-advisories',
            data: { area: 'advisories' },
            loadComponent: () => import('./content-board').then((m) => m.LiveContentBoard),
          },
          ...routes,
        ]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } },
        { provide: ImageCropper, useValue: cropper },
      ],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const find = (label: string, sel = 'button') =>
      Array.from(body.querySelectorAll<HTMLButtonElement>(sel)).find((x) => x.textContent!.trim() === label);
    const click = (label: string, sel?: string) => {
      const b = find(label, sel);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    const field = (label: string) =>
      Array.from(body.querySelectorAll('label'))
        .find((l) => l.textContent!.trim().startsWith(label))
        ?.querySelector<HTMLInputElement>('input, textarea, select') ?? null;
    return { harness, body, settle, text, find, click, field };
  }
  const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fc = fakeContent(api);
    fitted = null;
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
  });

  it("shows banner thumbnails at 16:9, the app's built-in picture where none was uploaded, and live next to pending in the panel", async () => {
    const { settle, body, click, text, find } = await open('sa', '/app-content/home-banners');
    await settle(() => body.querySelectorAll('td.pic img').length === 2);
    const thumbs = Array.from(body.querySelectorAll<HTMLElement>('td.pic app-content-thumb'));
    expect(thumbs.map((t) => t.style.aspectRatio.replace(/\s/g, ''))).toEqual(['16/9', '16/9']);
    // b1 (key 1) has no picture: the portal shows the LGU photo the app bundles for banner 1 (QA-03 L4), marked as such.
    expect(thumbs[0].querySelector('img')!.getAttribute('src')).toBe('img/banner1.jpg');
    expect(thumbs[0].querySelector('img')!.title).toContain('Built-in picture');
    expect(thumbs[0].textContent).not.toContain('No image yet');
    expect(thumbs[1].querySelector('img')!.src).toBe('http://files.test/signed/f-new'); // photo.draft.url (v1.1.3)
    expect(thumbs[1].querySelector('img')!.title).toBe('');
    click('The MILAGROS letters');
    await settle(() => !!body.querySelector('.side .preview .tag'));
    expect(body.querySelector('.side .preview .tag')!.textContent!.trim()).toBe('Built-in picture');
    click('Park Naton at dusk');
    await settle(() => body.querySelectorAll('.pair img').length === 2);
    expect(text()).toContain('Live in the app');
    expect(text()).toContain('Not published yet');
    const imgs = Array.from(body.querySelectorAll<HTMLImageElement>('.pair img')).map((i) => i.src);
    expect(imgs[0]).toContain('/api/v1/public-files/f-live'); // live picture of a Live banner: its public path
    expect(imgs[1]).toContain('f-new');
    expect(find('Publish')!.classList.contains('primary')).toBe(true); // unpublished changes: the main step
    const title = body.querySelector('.side .title')!;
    expect(getComputedStyle(title).flexDirection).toBe('column'); // status pill under the title
  });

  it("shows the app's built-in picture beside the live one when the unpublished copy has none", async () => {
    fc.db['banners'][1]['draft'] = { alt: 'Park Naton at dusk', caption: '', photo_file_id: null, link: null };
    const { settle, body, click } = await open('sa', '/app-content/home-banners');
    await settle(() => !!body.querySelector('td.pic img'));
    click('Park Naton at dusk');
    await settle(() => body.querySelectorAll('.pair img').length === 2);
    const draft = body.querySelectorAll('.pair figure')[1];
    expect(draft.querySelector('img')!.getAttribute('src')).toBe('img/banner2.jpg');
    expect(draft.textContent).toContain('Built-in picture');
    expect(draft.textContent).not.toContain('Image not available yet');
  });

  it('uploads a new picture in the editor and saves it on the banner', async () => {
    const { settle, body, click, text, field } = await open('editor1', '/app-content/home-banners');
    await settle(() => text().includes('The MILAGROS letters'));
    click('The MILAGROS letters');
    click('Edit');
    expect(text()).toContain('16:9');
    const input = field('Picture')!;
    // Byte stubs only: the crop step is stubbed to report a 1200 × 900 picture trimmed to 16:9.
    const croppedFile = new File([new Uint8Array(4)], 'b.jpg', { type: 'image/jpeg' });
    fitted = { file: croppedFile, cropped: { from: [1200, 900], to: [1200, 675] } };
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(10)], 'b.jpg', { type: 'image/jpeg' })] });
    input.dispatchEvent(new Event('change'));
    await settle(() => calls('/files', 'POST').length === 1 && !find2(body, 'Save changes')!.disabled);
    const form = calls('/files', 'POST')[0].body as FormData;
    expect(form.get('purpose')).toBe('banner');
    expect((form.get('file') as File).size).toBe(4); // the cropped file is what goes up
    expect(body.querySelector('.note.warn')!.textContent!.trim()).toBe(
      'This picture was 1200 × 900 px (wide). The app shows a wide 16:9 picture, so the top and bottom were trimmed to 1200 × 675 px. Check the preview.',
    );
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/banners/b1', 'PATCH')[0].body).toMatchObject({ photo_file_id: fc.files[0].id });
  });

  it('shows the details of a 422 IMAGE_ASPECT_RATIO in the editor and keeps the old picture (v1.1.4)', async () => {
    const { settle, body, click, text, field } = await open('editor1', '/app-content/home-banners');
    await settle(() => text().includes('The MILAGROS letters'));
    click('The MILAGROS letters');
    click('Edit');
    fc.state.rejectRatio = true;
    const input = field('Picture')!;
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(10)], 'b.jpg', { type: 'image/jpeg' })] });
    input.dispatchEvent(new Event('change'));
    await settle(() => !!body.querySelector('.upload .notice.bad'));
    expect(body.querySelector('.upload .notice.bad')!.textContent!.trim()).toBe(
      'The server did not take this picture: it must be 16:9 (a wide 16:9 picture), and this one is 1.33:1 (1200 × 900 px). Crop it to 16:9 and upload it again.',
    );
    click('Save changes');
    await settle(() => text().includes('Changes saved.'));
    expect(calls('/staff/banners/b1', 'PATCH')[0].body).not.toHaveProperty('photo_file_id');
  });

  it('says when a picture cannot be read for cropping, without uploading', async () => {
    const { settle, body, click, text, field } = await open('editor1', '/app-content/home-banners');
    await settle(() => text().includes('The MILAGROS letters'));
    click('The MILAGROS letters');
    click('Edit');
    cropper.fit = async () => {
      throw new Error('decode');
    };
    try {
      const input = field('Picture')!;
      Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(3)], 'x.jpg', { type: 'image/jpeg' })] });
      input.dispatchEvent(new Event('change'));
      await settle(() => !!body.querySelector('.upload .notice.bad'));
      expect(body.querySelector('.upload .notice.bad')!.textContent).toContain('could not be read');
      expect(calls('/files', 'POST').length).toBe(0);
    } finally {
      cropper.fit = async (file: File) => fitted ?? { file, cropped: null };
    }
  });

  it('opens canonical S04 operations from the actual sidebar entry without legacy fan-out', async () => {
    api.on(
      (c) =>
        c.path === '/staff/alert-context'
          ? {
              status: 200,
              body: {
                offices: [],
                barangays: [],
                provider: 'unavailable',
                server_time: new Date().toISOString(),
                notice: 'Canonical scope',
              },
            }
          : ['/staff/alert-communities', '/staff/alert-advisories'].includes(c.path)
            ? { status: 200, body: { items: [], next_cursor: null } }
            : undefined,
      true,
    );
    const { settle, text } = await open('sa', '/sakuna/advisories-and-alerts');
    // FE-01: the sidebar entry opens the advisories board; the full register is /operations (same canonical source).
    await settle(() => text().includes('No advisory is in effect') && !text().includes('Canonical'));
    expect(calls('/staff/alert-advisories').length).toBe(1);
    expect(calls('/staff/advisories/audience-count').length).toBe(0);
    expect(calls('/staff/advisories', 'POST').length).toBe(0);
  });
  it('asks before publishing an advisory, in red, naming the level and the audience; Level is a colored pill; chips have counts', async () => {
    const { settle, body, click, text } = await open('sa', '/_test/legacy-advisories');
    await settle(() => text().includes('Gale warning'));
    expect(body.querySelector('td .pill.tone-gold')!.textContent!.trim()).toBe('Warning');
    expect(text()).toContain('Draft · 1');
    expect(text()).toContain('1 advisory');
    click('Gale warning');
    click('Edit');
    const level = Array.from(body.querySelectorAll('label'))
      .find((l) => l.textContent!.trim().startsWith('Level'))!
      .querySelector('select')!;
    expect(Array.from(level.options).map((o) => [o.value, o.text])).toEqual([
      ['info', 'Information advisory'],
      ['warning', 'Warning'],
      ['danger', 'Danger alert'],
    ]);
    expect(level.value).toBe('warning');
    click('Cancel');
    click('Publish');
    const dlg = body.querySelector('[role=alertdialog]')!;
    // v1.1.4: the count comes from GET /staff/advisories/audience-count (plain wording until it arrives).
    await settle(() => dlg.textContent!.includes('1,234'));
    expect(dlg.textContent).toContain(
      'Send a Warning to 1,234 residents in the Whole LGU? All get it in their app inbox; 1,100 also get a phone notification.',
    );
    expect(new URLSearchParams(fc.state.audienceQueries[0]).get('level')).toBe('warning');
    expect(new URLSearchParams(fc.state.audienceQueries[0]).get('barangays')).toBe('');
    expect(calls('/staff/advisories/a1/publish', 'POST').length).toBe(0);
    dlg.querySelector<HTMLButtonElement>('.btn.danger.solid')!.click();
    await settle(() => text().includes('The advisory is published.'));
    expect(calls('/staff/advisories/a1/publish', 'POST').length).toBe(1);
  });

  it('offers the server categories and "Whole LGU" in the post editor', async () => {
    const { settle, click, text, field } = await open('editor1', '/balita/balita-posts/manage');
    await settle(() => text().includes('Free rabies shots'));
    click('New post');
    await settle(() => (field('Category') as unknown as HTMLSelectElement).options.length > 1);
    expect(Array.from((field('Category') as unknown as HTMLSelectElement).options).map((o) => o.text)).toEqual([
      'No category',
      'Health',
      'Notice',
    ]);
    const brgy = field('Barangay') as unknown as HTMLSelectElement;
    expect(brgy.options[0].text).toBe('Whole LGU');
    expect(text()).not.toContain('blank for the whole LGU');
  });

  it('shows category display names (or title case) and plural counts', async () => {
    const { settle, text } = await open('editor1', '/balita/balita-posts/manage');
    await settle(() => text().includes('Free rabies shots') && text().includes('Health'));
    expect(text()).toContain('Environment'); // not offered by the server: title case
    expect(text()).toContain('2 posts');
  });

  it('sends expected_version in the query on bodiless verbs, pages the list, and refetches an item whose signed link expired (v1.1.3)', async () => {
    for (let i = 0; i < 55; i++)
      fc.db['posts'].push({
        id: 'pp' + i,
        kind: 'Abiso',
        title: 'Notice ' + i,
        body: 'x',
        category: null,
        barangay: null,
        status: 'Draft',
        updated_at: '2026-09-20T01:00:00.000Z',
        version: 1,
      });
    fc.expireLinks('2000-01-01T00:00:00.000Z');
    const { settle, body, click, text, harness } = await open('sa', '/balita/balita-posts/manage');
    await settle(() => text().includes('Show more'));
    expect(body.querySelectorAll('tbody tr').length).toBe(50);
    click('Show more');
    await settle(() => body.querySelectorAll('tbody tr').length === 57);
    expect(text()).not.toContain('Show more');
    click('Free rabies shots');
    click('Publish');
    await settle(() => text().includes('The post is published.'));
    expect(calls('/staff/posts/p2/publish', 'POST')[0].search).toContain('expected_version=1');
    // Banners: the draft picture's signed link has already expired, so the banner is fetched again.
    await harness.navigateByUrl('/app-content/home-banners');
    await settle(() => calls('/staff/banners/b2').length > 0);
  });

  it('keeps Suspend off until a reason is typed', async () => {
    const { settle, body, click, text, harness } = await open('sa', '/digital-id/resident-ids');
    await settle(() => text().includes('MM-RES-2024-9101'));
    click('MM-RES-2024-9101');
    click('Suspend');
    const confirm = body.querySelector<HTMLButtonElement>('[role=alertdialog] .btn.danger.solid')!;
    expect(confirm.disabled).toBe(true);
    const ta = body.querySelector<HTMLTextAreaElement>('[role=alertdialog] textarea')!;
    ta.value = 'Lost';
    ta.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(confirm.disabled).toBe(true); // too short
    ta.value = 'Lost by the holder.';
    ta.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(confirm.disabled).toBe(false);
  });

  // The server takes only its own reasons; the box for free text was refused every time (checklist walk, 27 Dec 2026).
  it('lets staff choose the reason of a reissue from the ones the server takes', async () => {
    const { settle, body, click, text, harness } = await open('sa', '/digital-id/resident-ids');
    await settle(() => text().includes('MM-RES-2024-9101'));
    click('MM-RES-2024-9101');
    click('Reissue');
    const confirm = [...body.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find(
      (b) => b.textContent!.trim() === 'Reissue',
    )!;
    expect(confirm.disabled).toBe(true); // nothing is chosen for them
    const why = body.querySelectorAll<HTMLSelectElement>('[role=alertdialog] select')[1];
    expect([...why.options].map((o) => o.textContent!.trim())).toEqual([
      'Choose the reason',
      'The card was lost or damaged',
      'The resident changed phones',
      'A detail on the card was corrected',
    ]);
    why.value = 'The card was lost or damaged';
    why.dispatchEvent(new Event('change'));
    harness.detectChanges();
    expect(confirm.disabled).toBe(false);
    confirm.click();
    await settle(() => calls('/staff/resident-ids/r1/reissue', 'POST').length > 0);
    expect(calls('/staff/resident-ids/r1/reissue', 'POST')[0].body).toEqual({
      years: 3,
      reason: 'The card was lost or damaged',
      expected_version: 1,
    });
  });

  it("shows residents' comments on a Balita post and hides one with a reason", async () => {
    let hidden = false;
    const comment = (id: string, body: string, at: string, mine = false) => ({
      id,
      post_id: 'p1',
      post_title: 'Coastal cleanup this Saturday',
      author: 'Synthetic citizen',
      body,
      status: mine && hidden ? 'Hidden' : 'Visible',
      created_at: at,
      moderated_by: mine && hidden ? 'Super Admin' : null,
      moderated_at: null,
      moderation_reason: mine && hidden ? 'Off-topic synthetic text' : null,
    });
    const rows = () => [
      comment('c2', 'Second synthetic comment', '2026-11-08T02:00:00Z', true),
      comment('c1', 'First synthetic comment', '2026-11-08T01:00:00Z'),
    ];
    api.on((c) => {
      if (c.path === '/staff/comments' && c.method === 'GET') return { status: 200, body: { items: rows() } };
      if (c.path === '/staff/comments/c2/moderate' && c.method === 'POST') {
        hidden = true;
        return { status: 200, body: rows()[0] };
      }
      return undefined;
    }, true);
    const { settle, text, click, body, harness } = await open('sa', '/balita/balita-posts/manage');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
    click('Coastal cleanup this Saturday');
    await settle(() => text().includes('Comments (2)'));
    // Newest first when none has a reply ("Most relevant").
    expect(text().indexOf('Second synthetic comment')).toBeLessThan(text().indexOf('First synthetic comment'));
    const hide = Array.from(body.querySelectorAll<HTMLButtonElement>('app-post-comments button')).filter((b) =>
      b.textContent!.trim().startsWith('Hide the comment by'),
    );
    expect(hide).toHaveLength(2);
    hide[0].click();
    harness.detectChanges();
    const confirm = Array.from(body.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')).find(
      (b) => b.textContent!.trim() === 'Hide',
    )!;
    expect(confirm.disabled).toBe(true); // a reason is required
    const ta = body.querySelector<HTMLTextAreaElement>('[role=alertdialog] textarea')!;
    ta.value = 'Off-topic synthetic text';
    ta.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(confirm.disabled).toBe(false);
    confirm.click();
    harness.detectChanges();
    await settle(() => text().includes('Hidden by Super Admin'));
    expect(calls('/staff/comments/c2/moderate', 'POST')[0].body).toEqual({ action: 'hide', reason: 'Off-topic synthetic text' });
    expect(text()).toContain('Restore');
  });
});

const find2 = (body: HTMLElement, label: string) =>
  Array.from(body.querySelectorAll<HTMLButtonElement>('button')).find((x) => x.textContent!.trim() === label);

describe('content change detection', () => {
  it('compares app content on the text the editor shows (draft, else live)', () => {
    const a = { id: 'b', live: { alt: 'A', caption: 'x' }, draft: null, version: 1 };
    const b = { id: 'b', live: { alt: 'A', caption: 'x' }, draft: { alt: 'B', caption: 'x' }, version: 2, has_unpublished: true };
    expect([...changedFields(a, b)]).toEqual(['alt']);
    expect(stamp(a)).toBe('v1');
    expect(stamp({ id: 'h', updated_at: 't' })).toBe('t');
  });
});

describe('content form rules', () => {
  const field = (area: string, key: string) => AREAS[area].fields!.find((f) => f.key === key)!;

  it('categories: refuses a name without letters or numbers, or one another category has (content-14, 22)', () => {
    const items = [
      { id: 'c1', name: 'Health' },
      { id: 'c2', name: 'Roads' },
    ];
    const check = (name: string, item: (typeof items)[number] | null) =>
      field('categories', 'name').check!(name, { vals: {}, items, item });
    expect(check('!!!', null)).toBe('use letters or numbers');
    expect(check(' health ', items[1])).toContain('another category already has this name');
    expect(check('Health', items[0])).toBeNull(); // its own name
    expect(check('Schools', null)).toBeNull();
  });

  it('a record nobody edited says so, never "Not yet by Seed" (C19, C20)', () => {
    for (const area of ['posters', 'welcome']) {
      const last = AREAS[area].facts.find((f) => f.label === 'Last edit')!;
      expect(last.value({ id: 'x', edited_at: null, edited_by: 'Seed' })).toBe('Not edited yet');
      expect(last.value({ id: 'x', edited_at: '2026-12-03T01:00:00Z', edited_by: 'Content editor' })).toBe('3 Dec 2026 by Content editor');
    }
  });

  it('welcome lines stop at 25 characters with a counter, and a screen without a picture shows the built-in one (content-23, X03)', () => {
    for (const key of ['line_a', 'line_b']) expect(field('welcome', key)).toMatchObject({ max: 25, count: true });
    expect(AREAS['welcome'].builtIn!({ id: 'w2', key: '2', live: { n: 2 }, draft: null })).toBe('img/welcome2.webp');
  });

  it('a pop-up keeps its tab, and the caption says when residents see it (content-14, X02)', () => {
    expect(field('posters', 'tab').fixed).toContain('The tab cannot change.');
    expect(field('banners', 'caption').hint).toBe('Residents see it only when the banner has no picture.');
    expect(field('events', 'summary').max).toBe(500);
  });
});
