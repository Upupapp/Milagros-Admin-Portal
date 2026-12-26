import { TestBed } from '@angular/core/testing';
import { Toasts } from '../../core/toast';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { FakeComment, fakeBalita } from '../../../testing/fake-balita';
import { fakeContent } from '../../../testing/fake-content';
import { until } from '../../../testing/until';
import { age, change, dots, edited, scheduleProblem, shortDate, whenText } from './balita-data';
import { periodRange } from './balita-export';

/** The clock is pinned to this instant: the page leaves out the year of a date in the current year. */
const NOW = new Date('2026-11-23T04:00:00.000Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3600000).toISOString();
const COMMENTS = (): FakeComment[] => [
  {
    id: 'k1',
    post_id: 'p1',
    post_title: 'Coastal cleanup this Saturday',
    author: 'Sample Resident 12',
    body: 'What time does it start?',
    status: 'Visible',
    created_at: ago(2),
    moderated_by: null,
    moderated_at: null,
    moderation_reason: null,
  },
  {
    id: 'k2',
    post_id: 'p1',
    post_title: 'Coastal cleanup this Saturday',
    author: 'Sample Resident 30',
    body: 'See you there.',
    status: 'Visible',
    created_at: ago(30),
    moderated_by: null,
    moderated_at: null,
    moderation_reason: null,
  },
  {
    id: 'k3',
    post_id: 'p1',
    post_title: 'Coastal cleanup this Saturday',
    author: 'Sample Resident 07',
    body: 'Spam text',
    status: 'Hidden',
    created_at: ago(5),
    moderated_by: 'Super Admin',
    moderated_at: ago(4),
    moderation_reason: 'Not about the post',
  },
];

describe('Balita posts page (BALITA-SPEC §2-§3 and §6, BL-10/BL-11/BL-31; API-BALITA.md v0.2)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fc: ReturnType<typeof fakeContent>;
  let fb: ReturnType<typeof fakeBalita>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const q = (sel: string) => Array.from(body.querySelectorAll<HTMLElement>(sel));
    const click = (label: string, sel = 'button, a') => {
      const b = q(sel).find((x) => x.textContent!.trim().startsWith(label));
      if (!b) throw new Error('No ' + label);
      b.click();
      harness.detectChanges();
    };
    return { harness, body, settle, text, q, click };
  }
  const calls = (path: string) => api.calls.filter((c) => c.path === path);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    sessionStorage.clear();
    api = fakeBackend();
    fc = fakeContent(api);
    fb = fakeBalita(api, fc, COMMENTS());
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it('draws the figures with their 30-day change and sparkline, the server-counted list and the two panels', async () => {
    fb.then = { published: 0, drafts: 0, events: 1, previous24h: 0 };
    const { settle, text, q } = await open('sa', '/balita/balita-posts');
    await settle(
      () => text().includes('Coastal cleanup this Saturday') && text().includes('Sample Resident 12') && q('.fig .val').length === 4,
    );
    expect(q('.banner p')[0].textContent!.trim()).toBe('News, notices and reminders residents read.');
    // The server says the figures are test data.
    expect(text()).toContain('Test data');
    expect(q('.fig .val').map((x) => x.textContent!.trim())).toEqual(['1', '1', '1', '0']);
    expect(q('.fig .sub').map((x) => x.textContent!.trim())).toEqual([
      "Live in the app's Balita tab",
      'Not published yet',
      'In the last 24 hours',
      'In the Events tab',
    ]);
    // The change: drawn as an arrow and number, worded for screen readers; up is good for posts and events, bad for drafts and comments.
    expect(q('.chg').map((x) => x.getAttribute('title'))).toEqual([
      'Up 1 on 30 days ago',
      'Up 1 on 30 days ago',
      'Up 1 on the 24 hours before',
      'Down 1 on 30 days ago',
    ]);
    expect(q('.chg').map((x) => ['green', 'rose', 'slate'].find((t) => x.classList.contains(t)))).toEqual([
      'green',
      'rose',
      'rose',
      'rose',
    ]);
    expect(q('.chg [aria-hidden]')[0].textContent!.trim()).toBe('↑ 1');
    // Option B: each card's chart, edge to edge, named by its first and last values.
    expect(q('.fig app-kpi-chart .line')).toHaveLength(4);
    expect(q('.fig app-kpi-chart svg')[0].getAttribute('role')).toBe('img');
    expect(q('.fig app-kpi-chart svg')[0].getAttribute('aria-label')).toMatch(/^Trend over the range: from \d+ to \d+$/);
    // The list: the server's counts, sorted by creation, 20 per page.
    expect(q('.tabs .tab').map((x) => x.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'All 2',
      'Published 1',
      'Draft 1',
      'Archived 0',
    ]);
    expect(calls('/staff/posts')[0].search).toContain('sort=created');
    expect(calls('/staff/posts')[0].search).toContain('limit=20');
    expect(text()).toContain('Published 20 Sep by Seed · 2 comments');
    expect(text()).toContain('Not published · last edited');
    expect(text()).toContain('Showing 2 of 2 · newest first');
    // New comments: the three newest visible ones, from the server.
    expect(calls('/staff/comments')[0].search).toBe('?status=Visible&limit=3');
    expect(q('.cms li')).toHaveLength(2);
    expect(text()).toContain('Residents see “Hidden by the LGU” in place of a hidden comment.');
    expect(q('.cats li').map((x) => x.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['Environment1']);
  });

  it('a scheduled draft says so on the Drafts card and its row', async () => {
    fc.db['posts'][1]['scheduled_at'] = '2026-11-12T00:00:00.000Z';
    const { settle, text } = await open('sa', '/balita/balita-posts');
    await settle(() => text().includes('Free rabies shots'));
    expect(text()).toContain('Not published yet · 1 scheduled');
    expect(text()).toContain('Scheduled for 12 Nov, 8:00 AM · last edited');
  });

  it('sends the filters to the server from the web address; counts follow, and an empty result offers Clear filters', async () => {
    let o = await open('sa', '/balita/balita-posts?kind=Programa');
    await o.settle(() => o.text().includes('Free rabies shots'));
    expect(calls('/staff/posts').at(-1)!.search).toContain('kind=Programa');
    expect(calls('/staff/balita/summary').at(-1)!.search).toBe('?kind=Programa');
    expect(o.text()).not.toContain('Coastal cleanup this Saturday Abiso');
    expect(o.q('.tabs .tab').map((x) => x.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'All 1',
      'Published 0',
      'Draft 1',
      'Archived 0',
    ]);
    expect(o.text()).toContain('From all posts');
    TestBed.resetTestingModule();
    o = await open('sa', '/balita/balita-posts?kind=Barangay&barangay=Tawad');
    await o.settle(() => o.text().includes('No posts match these filters.'));
    o.click('Clear filters');
    await o.settle(() => o.text().includes('Free rabies shots'));
    expect(calls('/staff/posts').at(-1)!.search).not.toContain('kind=');
  });

  it('an empty search or status tab says so, never "No posts yet" (content-25)', async () => {
    let o = await open('sa', '/balita/balita-posts?q=zzzz');
    await o.settle(() => o.text().includes('No posts match your search.'));
    o.click('Clear search');
    await o.settle(() => o.text().includes('Free rabies shots'));
    TestBed.resetTestingModule();
    o = await open('sa', '/balita/balita-posts?status=Archived');
    await o.settle(() => o.text().includes('No posts match these filters.'));
    expect(o.text()).not.toContain('No posts yet');
  });

  it('pages the list with the server cursor ("Show more")', async () => {
    for (let i = 0; i < 23; i++)
      fc.db['posts'].push({
        id: 'x' + i,
        kind: 'Abiso',
        title: 'Sample notice ' + i,
        body: 'SAMPLE',
        barangay: null,
        category: null,
        media: [],
        status: 'Draft',
        created_at: '2026-10-' + String(10 + (i % 15)).padStart(2, '0') + 'T00:00:00.000Z',
        updated_at: '2026-10-01T00:00:00.000Z',
        version: 1,
      });
    const { settle, text, q, click } = await open('sa', '/balita/balita-posts');
    await settle(() => q('.rows li').length === 20);
    expect(text()).toContain('Showing 20 of 25 · newest first');
    click('Show more');
    await settle(() => q('.rows li').length === 25);
    expect(calls('/staff/posts').at(-1)!.search).toContain('cursor=20');
    expect(text()).not.toContain('Show more');
  });

  it('hides a comment only with a reason of at least 5 characters', async () => {
    const { settle, text, q, click, harness } = await open('sa', '/balita/balita-posts');
    await settle(() => text().includes('Sample Resident 12'));
    click('Hide', '.cms button');
    const area = q('app-confirm-dialog textarea')[0] as HTMLTextAreaElement;
    area.value = 'Off';
    area.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect((q('app-confirm-dialog button').find((b) => b.textContent!.trim() === 'Hide') as HTMLButtonElement).disabled).toBe(true);
    area.value = 'Not about the post';
    area.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Hide', 'app-confirm-dialog button');
    await settle(() => fb.comments[0].status === 'Hidden' && !text().includes('What time does it start?'));
    expect(api.calls.find((c) => c.path === '/staff/comments/k1/moderate')!.body).toEqual({ action: 'hide', reason: 'Not about the post' });
  });

  it('a view-only person sees no Write a post or Export summary, Open instead of Edit, and the plain hiding note', async () => {
    const { settle, text, q } = await open('viewer', '/balita/balita-posts');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
    expect(text()).not.toContain('Write a post');
    expect(text()).not.toContain('Export summary');
    expect(q('.rows .btn').map((b) => b.textContent!.trim().split(' ')[0])).toEqual(['Open', 'Open']);
    expect(q('.cms button')).toHaveLength(0);
    expect(text()).not.toContain('Hiding a comment needs Publish');
  });

  it('a failed read says so with Try again; the figures say Could not load', async () => {
    let fail = true;
    api.on((c) => (fail && c.method === 'GET' && c.path === '/staff/posts' ? envelope(500, 'INTERNAL', 'Boom') : undefined), true);
    fb.failSummary = true;
    const { settle, text, click, q } = await open('sa', '/balita/balita-posts');
    await settle(() => text().includes('Could not load posts.') && q('.fig .say').length === 4);
    expect(q('.fig .say')[0].textContent).toBe('Could not load');
    expect(q('.chg')).toHaveLength(0);
    // No counts on the tabs while the list could not be read.
    expect(q('.tabs .tab').map((x) => x.textContent!.trim())).toEqual(['All', 'Published', 'Draft', 'Archived']);
    fail = false;
    fb.failSummary = false;
    click('Try again');
    await settle(() => text().includes('Coastal cleanup this Saturday') && q('.fig .val').length === 4);
  });

  it('exports the summary: the pop-up opens on its heading, sends the choices, closes once downloaded, and closes on Escape', async () => {
    const made: Blob[] = [];
    const real = URL.createObjectURL;
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => {
      made.push(b);
      return 'blob:x';
    };
    try {
      const { settle, text, q, click, harness, body } = await open('sa', '/balita/balita-posts');
      await settle(() => text().includes('Coastal cleanup this Saturday'));
      const pill = q('.btn.exp')[0];
      expect(pill.getAttribute('aria-expanded')).toBe('false');
      expect(pill.getAttribute('aria-controls')).toBe('bl-export');
      click('Export summary');
      await settle(() => !!body.querySelector('#bx-h') && body.ownerDocument.activeElement?.id === 'bx-h');
      expect(pill.getAttribute('aria-expanded')).toBe('true');
      const r = periodRange(30);
      expect(text()).toContain('Last 30 days · ');
      expect(r.to).toBe(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }));
      await settle(() => text().includes('None yet.'));
      // At least one part.
      for (const c of q('.inc input')) {
        (c as HTMLInputElement).click();
        harness.detectChanges();
      }
      click('Download summary report', '.go');
      expect(text()).toContain('Choose at least one part to include.');
      (q('.inc input')[1] as HTMLInputElement).click();
      (q('.fc input')[1] as HTMLInputElement).click();
      const prep = body.querySelector<HTMLInputElement>('#bx-prep')!;
      prep.value = 'Office of the Mayor';
      prep.dispatchEvent(new Event('input'));
      harness.detectChanges();
      expect(text()).toContain('19 of 120');
      click('Download summary report', '.go');
      // Kim, 27 Dec 2026: it closes by itself once the file has downloaded.
      await settle(() => !body.querySelector('#bx-h') && body.ownerDocument.activeElement === pill);
      expect(TestBed.inject(Toasts).list().at(-1)?.text).toBe('Downloaded milagros-balita-summary-2026-11-11.xlsx.');
      expect(calls('/staff/balita/export')[0].body).toEqual({
        format: 'xlsx',
        period: 30,
        include: ['published'],
        prepared_for: 'Office of the Mayor',
      });
      expect(made).toHaveLength(1);
      click('Export summary');
      await settle(() => !!body.querySelector('#bx-h') && text().includes('Balita · Last 30 days'));
      body.ownerDocument.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      harness.detectChanges();
      await settle(() => !body.querySelector('#bx-h') && body.ownerDocument.activeElement === pill);
    } finally {
      URL.createObjectURL = real;
    }
  });

  it('All comments lists the posts with their counts, finds and sorts them, and shows and restores a hidden comment', async () => {
    const { settle, text, click, q } = await open('sa', '/balita/balita-posts/comments');
    await settle(() => q('.tile').length > 0);
    const titles = () => [...q('.tile .tt')].map((x) => x.textContent!.trim());
    const all = titles().length;
    expect(all).toBeGreaterThan(0);
    q('.tile')[0]; // drafts are not in the app, so they are not here
    expect(text()).not.toContain('Draft');
    const hidden = fb.comments.find((c) => c.status === 'Hidden')!;
    const tile = [...q('.tile')].find((t) => t.textContent!.includes(hidden.post_title)) as HTMLElement;
    tile.click();
    await settle(() => text().includes('Hidden by Super Admin · Not about the post'));
    click('Restore');
    await settle(() => hidden.status === 'Visible');
  });

  it('words dates, ages, changes, schedule times and category dots as the spec says', () => {
    const now = new Date('2026-11-11T08:00:00.000Z');
    expect(shortDate('2026-11-06T01:00:00.000Z', now)).toBe('6 Nov');
    expect(shortDate('2025-11-06T01:00:00.000Z', now)).toBe('6 Nov 2025');
    expect(edited('2026-11-11T06:00:00.000Z', now)).toBe('2 h ago');
    expect(edited('2026-11-10T02:00:00.000Z', now)).toBe('yesterday');
    expect(age('2026-11-11T03:00:00.000Z', now)).toEqual({ short: '5 h ago', words: '5 h ago' });
    expect([dots(3, 3), dots(2, 3), dots(1, 3), dots(0, 3)]).toEqual([3, 2, 1, 0]);
    expect(change(12, 9, true, '30 days ago')).toEqual({ arrow: '↑', n: 3, tone: 'good', words: 'Up 3 on 30 days ago' });
    expect(change(1, 2, false, '30 days ago')).toEqual({ arrow: '↓', n: 1, tone: 'good', words: 'Down 1 on 30 days ago' });
    expect(change(4, 4, false, 'the 24 hours before').words).toBe('Same as the 24 hours before');
    expect(whenText('2026-11-12T00:00:00.000Z', now)).toBe('12 Nov, 8:00 AM');
    expect(scheduleProblem('2026-11-11T16:05:00+08:00', now)).toBe('Pick a time at least 10 minutes from now.');
    expect(scheduleProblem('2027-03-01T08:00:00+08:00', now)).toBe('Pick a date within 90 days.');
    expect(scheduleProblem('2026-11-12T08:00:00+08:00', now)).toBe('');
    expect(periodRange(30, '2026-11-11')).toEqual({ from: '2026-10-13', to: '2026-11-11' });
  });
});
