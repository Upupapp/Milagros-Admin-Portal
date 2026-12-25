import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Toasts } from '../../core/toast';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { FakeComment, fakeBalita } from '../../../testing/fake-balita';
import { fakeContent } from '../../../testing/fake-content';
import { until } from '../../../testing/until';
import { CommentReply } from './comment-reply';
import type { StaffComment } from './post-comments';

type Served = FakeComment & Pick<StaffComment, 'version' | 'reply' | 'post_status'>;
const comment = (over: Partial<Served> = {}): Served => ({
  id: 'k1',
  post_id: 'p1',
  post_title: 'Coastal cleanup this Saturday',
  author: 'Sample Resident 12',
  body: 'What time does it start?',
  status: 'Visible',
  created_at: '2026-11-08T01:00:00Z',
  moderated_by: null,
  moderated_at: null,
  moderation_reason: null,
  version: 3,
  reply: null,
  ...over,
});
const REPLY = { body: 'A sample reply.', by: 'Content Editor 1', at: '2026-11-08T02:00:00Z', edited_by: null, edited_at: null };

@Component({
  imports: [CommentReply],
  template: `<app-comment-reply [comment]="c()" [canPublish]="can()" [source]="source()" (changed)="c.set($event)"
    ><button type="button">Hide</button></app-comment-reply
  >`,
})
class Host {
  readonly c = signal(comment() as StaffComment);
  readonly can = signal(true);
  readonly source = signal('Milagros, Masbate LGU');
}

describe('the LGU reply under a comment', () => {
  let api: ReturnType<typeof fakeBackend>;
  let row: Served;
  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    row = comment();
    // The two reply calls, as the contract writes them.
    api.on((c) => {
      if (c.path === '/staff/comments' && c.method === 'GET')
        return { status: 200, body: { items: [{ ...row }], next_cursor: null, total: 1 } };
      if (c.path !== '/staff/comments/k1/reply') return undefined;
      const b = c.body as { body?: string; expected_version?: number } | undefined;
      const seen = c.method === 'PUT' ? b!.expected_version : Number(new URLSearchParams(c.search).get('expected_version'));
      if (seen !== row.version) return envelope(409, 'VERSION_CONFLICT', 'x', { details: { expected: seen, actual: row.version } });
      row.version! += 1;
      row.reply =
        c.method === 'DELETE'
          ? null
          : row.reply
            ? { ...row.reply, body: b!.body!, edited_by: 'Super Admin', edited_at: '2026-11-08T04:00:00Z' }
            : { ...REPLY, body: b!.body! };
      return { status: 200, body: { ...row } };
    });
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  const kit = (el: HTMLElement, detect: () => void) => {
    const buttons = () => [...el.querySelectorAll<HTMLButtonElement>('button')];
    const label = (b: HTMLElement) => b.childNodes[0]?.textContent?.trim() ?? '';
    return {
      el,
      labels: () => buttons().map(label),
      button: (l: string) => buttons().find((b) => label(b) === l)!,
      click(l: string, last = false) {
        const all = buttons().filter((b) => label(b) === l);
        (last ? all.at(-1) : all[0])!.click();
        detect();
      },
      type(v: string) {
        const t = el.querySelector('textarea')!;
        t.value = v;
        t.dispatchEvent(new Event('input'));
        detect();
      },
      text: () => el.textContent!.replace(/\s+/g, ' '),
      settle: (ready: () => boolean) => until(ready, detect),
    };
  };
  function make(setup: (h: Host) => void = () => {}) {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    const f = TestBed.createComponent(Host);
    setup(f.componentInstance);
    f.detectChanges();
    return { host: f.componentInstance, ...kit(f.nativeElement, () => f.detectChanges()) };
  }
  // The stand-in server wants a signed-in caller only for its own routes; the reply route above answers first.
  const sent = (method: string) => api.calls.filter((c) => c.path === '/staff/comments/k1/reply' && c.method === method);
  const toasts = () =>
    TestBed.inject(Toasts)
      .list()
      .map((t) => t.text);

  it('offers no reply under a post that left the app; an old reply can still be removed', () => {
    const p = make((h) => h.c.set(comment({ post_status: 'Archived' }) as StaffComment));
    expect(p.labels()).toEqual(['Hide']);
    expect(p.text()).toContain('Not in the app now, so no replies.');
    p.host.c.set(comment({ post_status: 'Archived', reply: REPLY }) as StaffComment);
    p.click('Hide'); // renders the change
    expect(p.labels()).toEqual(['Hide', 'Remove reply']);
  });

  it('posts, edits and removes the one reply, each with the version read', async () => {
    const p = make();
    expect(p.labels()).toEqual(['Hide', 'Reply']);
    p.click('Reply');
    expect(p.text()).toContain('Residents see it under the comment, from Milagros, Masbate LGU. Your name is not shown to them.');
    expect(p.text()).toContain('0 / 1000');
    expect(p.button('Post reply').disabled).toBe(true);
    p.type('   ');
    expect(p.button('Post reply').disabled).toBe(true);
    p.type('x'.repeat(1001));
    expect(p.text()).toContain('1001 / 1000');
    expect(p.button('Post reply').disabled).toBe(true);
    p.type(' A sample answer. ');
    p.click('Post reply');
    await p.settle(() => p.text().includes('By Content Editor 1 · 8 Nov 2026, 10:00 AM'));
    expect(sent('PUT')[0].body).toEqual({ body: 'A sample answer.', expected_version: 3 });
    expect(toasts()).toContain('Reply posted.');
    expect(p.text()).not.toContain('Edited by');
    expect(p.labels()).toEqual(['Hide', 'Edit reply', 'Remove reply']);

    p.click('Edit reply');
    expect(p.el.querySelector('textarea')!.value).toBe('A sample answer.');
    p.type('A better sample answer.');
    p.click('Save reply');
    await p.settle(() => p.text().includes('Edited by Super Admin · 8 Nov 2026, 12:00 PM'));
    expect(sent('PUT')[1].body).toEqual({ body: 'A better sample answer.', expected_version: 4 });
    expect(toasts()).toContain('Reply saved.');

    p.click('Remove reply');
    expect(p.text()).toContain('The reply leaves the app. The comment stays.');
    expect(sent('DELETE')).toHaveLength(0);
    p.click('Remove');
    await p.settle(() => p.labels().includes('Reply') && !p.el.querySelector('[role=alertdialog]'));
    expect(sent('DELETE')[0].search).toBe('?expected_version=5');
    expect(toasts()).toContain('Reply removed.');
    expect(p.text()).not.toContain('A better sample answer.');
  });

  it('keeps what was typed when someone else changed the comment, and saves on the second try', async () => {
    const p = make();
    p.click('Reply');
    p.type('My own answer.');
    row.version = 7;
    row.reply = { ...REPLY, body: 'Their answer.' };
    p.click('Post reply');
    await p.settle(() => p.text().includes('Someone else changed this comment. Check it, then save again.'));
    expect(p.text()).toContain('Their answer.');
    expect(p.el.querySelector('textarea')!.value).toBe('My own answer.');
    expect(api.calls.find((c) => c.path === '/staff/comments')!.search).toBe('?post_id=p1&limit=50');
    p.click('Save reply');
    await p.settle(() => p.text().includes('My own answer.') && !p.el.querySelector('textarea'));
    expect(sent('PUT').at(-1)!.body).toEqual({ body: 'My own answer.', expected_version: 7 });
  });

  it('keeps the keyboard on the reply: into the box, and back to its button', async () => {
    const p = make();
    const at = () => document.activeElement?.childNodes[0]?.textContent?.trim();
    p.button('Reply').focus();
    p.click('Reply');
    await p.settle(() => document.activeElement === p.el.querySelector('textarea'));
    p.button('Cancel').focus();
    p.click('Cancel');
    await p.settle(() => at() === 'Reply');
    p.click('Reply');
    p.type('A sample answer.');
    p.click('Post reply');
    await p.settle(() => at() === 'Edit reply');
    p.click('Remove reply');
    p.click('Remove');
    await p.settle(() => at() === 'Reply');
  });

  it('offers only removal on a hidden comment, nothing without Publish, and nothing on an older server', () => {
    const p = make((h) => h.c.set(comment({ status: 'Hidden', reply: REPLY }) as StaffComment));
    expect(p.text()).toContain('Hidden with the comment.');
    expect(p.labels()).toEqual(['Hide', 'Remove reply']);
    p.host.can.set(false);
    TestBed.tick();
    return p
      .settle(() => p.labels().length === 0)
      .then(() => {
        expect(p.text()).toContain('A sample reply.');
        p.host.can.set(true);
        p.host.c.set({ ...comment(), version: undefined, reply: undefined } as StaffComment);
        return p.settle(() => p.labels().length === 1);
      })
      .then(() => expect(p.labels()).toEqual(['Hide']));
  });

  it('says the reply comes from the Municipality when the post source is not on hand, and why a reply is refused', async () => {
    api.on((c) => (c.method === 'PUT' ? envelope(409, 'POST_NOT_PUBLISHED', 'This post is not in the app.') : undefined), true);
    const p = make((h) => h.source.set(''));
    p.click('Reply');
    expect(p.text()).toContain('from the Municipality.');
    p.type('A sample answer.');
    p.click('Post reply');
    await p.settle(() => !!p.el.querySelector('[role=alert]'));
    expect(p.el.querySelector('[role=alert]')!.textContent).toContain('This post is not in the app');
    expect(p.el.querySelector('textarea')!.value).toBe('A sample answer.');
  });

  it('All comments: the new intro and Reply for people who can Publish; others read as before', async () => {
    const fb = fakeBalita(api, fakeContent(api), [row]);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/balita/balita-posts/comments');
    const p = kit(harness.routeNativeElement!, () => harness.detectChanges());
    await p.settle(() => p.text().includes('What time does it start?'));
    expect(fb.comments).toHaveLength(1);
    expect(p.text()).toContain('newest first. You can reply as the LGU or hide a comment.');
    p.click('Reply');
    p.type('A sample answer.');
    p.click('Post reply');
    await p.settle(() => p.text().includes('LGU reply') && !p.el.querySelector('textarea'));
    expect(p.text()).toContain('By Content Editor 1');
  });
});
