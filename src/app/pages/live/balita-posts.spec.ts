import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeContent } from '../../../testing/fake-content';
import { until } from '../../../testing/until';
import { age, dots, edited, shortDate } from './balita-data';

const NOW = new Date();
const ago = (h: number) => new Date(NOW.getTime() - h * 3600000).toISOString();
const COMMENTS = () => [
  { id: 'k1', post_id: 'p1', post_title: 'Coastal cleanup this Saturday', author: 'Sample Resident 12', body: 'What time does it start?', status: 'Visible', created_at: ago(2), moderated_by: null, moderated_at: null, moderation_reason: null },
  { id: 'k2', post_id: 'p1', post_title: 'Coastal cleanup this Saturday', author: 'Sample Resident 30', body: 'See you there.', status: 'Visible', created_at: ago(30), moderated_by: null, moderated_at: null, moderation_reason: null },
  { id: 'k3', post_id: 'p1', post_title: 'Coastal cleanup this Saturday', author: 'Sample Resident 07', body: 'Spam text', status: 'Hidden', created_at: ago(5), moderated_by: 'Super Admin', moderated_at: ago(4), moderation_reason: 'Not about the post' },
];

describe('Balita posts page (BALITA-SPEC §2-§3, BL-10/BL-11)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let comments: ReturnType<typeof COMMENTS>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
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

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    fakeContent(api);
    comments = COMMENTS();
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/comments') return { status: 200, body: { items: comments } };
      const m = /^\/staff\/comments\/([^/]+)\/moderate$/.exec(c.path);
      if (c.method === 'POST' && m) {
        const x = comments.find((k) => k.id === m[1])!;
        const b = c.body as { action: string; reason?: string };
        Object.assign(x, b.action === 'hide' ? { status: 'Hidden', moderated_by: 'Super Admin', moderation_reason: b.reason } : { status: 'Visible', moderated_by: null, moderation_reason: null });
        return { status: 200, body: x };
      }
      return undefined;
    }, true);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('draws the banner, the four figures, the Posts card and the two panels from the stored records', async () => {
    const { settle, text, q } = await open('sa', '/balita/balita-posts');
    await settle(() => text().includes('Coastal cleanup this Saturday') && text().includes('Sample Resident 12'));
    expect(text()).toContain('1 post is live and 1 draft is not published yet. Write a post and see how it will look');
    expect(text()).toContain('Live data');
    // Visible comments in the last 24 hours: k1 only (k2 is older, k3 hidden).
    expect(q('.fval').map((x) => x.textContent!.trim())).toEqual(['1', '1', '1', '0']);
    expect(q('.fsub').map((x) => x.textContent!.trim())).toEqual(["Live in the app's Balita tab", 'Not published yet', 'In the last 24 hours', 'In the Events tab']);
    // No invented change: the 30-day history needs the server's summary (B0).
    expect(q('.fchg')[0].textContent).toContain('not available yet');
    expect(q('.tabs .tab').map((x) => x.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['All 2', 'Published 1', 'Draft 1', 'Archived 0']);
    expect(text()).toContain('Published 20 Sept by Seed · 2 comments');
    expect(text()).toContain('Not published · last edited');
    expect(q('.cms li')).toHaveLength(2);
    expect(text()).toContain('Hiding a comment needs Publish access; residents see “Hidden by the LGU”.');
    expect(q('.cats li').map((x) => x.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['environment1']);
  });

  it('filters by kind from the web address; counts follow, and an empty result offers Clear filters', async () => {
    let o = await open('sa', '/balita/balita-posts?kind=Programa');
    await o.settle(() => o.text().includes('Free rabies shots'));
    expect(o.text()).not.toContain('Coastal cleanup this Saturday Abiso');
    expect(o.q('.tabs .tab').map((x) => x.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['All 1', 'Published 0', 'Draft 1', 'Archived 0']);
    expect(o.text()).toContain('From all posts');
    TestBed.resetTestingModule();
    o = await open('sa', '/balita/balita-posts?kind=Barangay&barangay=Tawad');
    await o.settle(() => o.text().includes('No posts match these filters.'));
    expect(o.text()).toContain('No posts are live in Tawad.');
    o.click('Clear filters');
    await o.settle(() => o.text().includes('Free rabies shots'));
  });

  it('hides a comment only with a reason of at least 5 characters', async () => {
    const { settle, text, q, click, harness } = await open('sa', '/balita/balita-posts');
    await settle(() => text().includes('Sample Resident 12'));
    click('Hide', '.cms button');
    const area = q('app-confirm-dialog textarea')[0] as HTMLTextAreaElement;
    area.value = 'Off'; area.dispatchEvent(new Event('input')); harness.detectChanges();
    expect((q('app-confirm-dialog button').find((b) => b.textContent!.trim() === 'Hide') as HTMLButtonElement).disabled).toBe(true);
    area.value = 'Not about the post'; area.dispatchEvent(new Event('input')); harness.detectChanges();
    click('Hide', 'app-confirm-dialog button');
    await settle(() => comments[0].status === 'Hidden' && !text().includes('What time does it start?'));
    expect(api.calls.find((c) => c.path === '/staff/comments/k1/moderate')!.body).toEqual({ action: 'hide', reason: 'Not about the post' });
  });

  it('a view-only person sees no Write a post, Open instead of Edit, and the plain hiding note', async () => {
    const { settle, text, q } = await open('viewer', '/balita/balita-posts');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
    expect(text()).not.toContain('Write a post');
    expect(q('.rows .btn').map((b) => b.textContent!.trim().split(' ')[0])).toEqual(['Open', 'Open']);
    expect(q('.cms button')).toHaveLength(0);
    expect(text()).toContain('Hiding a comment needs Publish access.');
  });

  it('a failed posts read says so with Try again; the figures say Could not load', async () => {
    let fail = true;
    api.on((c) => (fail && c.method === 'GET' && c.path === '/staff/posts' ? envelope(500, 'INTERNAL', 'Boom') : undefined), true);
    const { settle, text, click, q } = await open('sa', '/balita/balita-posts');
    await settle(() => text().includes('Could not load posts.'));
    expect(q('.fsay')[0].textContent).toBe('Could not load');
    // No counts on the tabs while the list could not be read.
    expect(q('.tabs .tab').map((x) => x.textContent!.trim())).toEqual(['All', 'Published', 'Draft', 'Archived']);
    fail = false;
    click('Try again');
    await settle(() => text().includes('Coastal cleanup this Saturday'));
  });

  it('All comments lists hidden ones with who hid them and why, and restores one', async () => {
    const { settle, text, click } = await open('sa', '/balita/balita-posts/comments');
    await settle(() => text().includes('All comments') && text().includes('What time does it start?'));
    click('Hidden', '.tabs button');
    await settle(() => text().includes('Hidden by Super Admin · Not about the post'));
    click('Restore');
    await settle(() => comments[2].status === 'Visible');
  });

  it('words dates, ages and category dots as the spec says', () => {
    const now = new Date('2026-11-11T08:00:00.000Z');
    expect(shortDate('2026-11-06T01:00:00.000Z', now)).toBe('6 Nov');
    expect(shortDate('2025-11-06T01:00:00.000Z', now)).toBe('6 Nov 2025');
    expect(edited('2026-11-11T06:00:00.000Z', now)).toBe('2 hours ago');
    expect(edited('2026-11-10T02:00:00.000Z', now)).toBe('yesterday');
    expect(age('2026-11-11T03:00:00.000Z', now)).toEqual({ short: '5h', words: '5 hours ago' });
    expect([dots(3, 3), dots(2, 3), dots(1, 3), dots(0, 3)]).toEqual([3, 2, 1, 0]);
  });
});
