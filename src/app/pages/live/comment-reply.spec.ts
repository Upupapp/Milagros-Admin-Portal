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

type Served = FakeComment & Pick<StaffComment, 'version' | 'replies' | 'post_status'>;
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
  replies: [],
  ...over,
});
const REPLY = { id: 'r1', body: 'A sample reply.', by: 'Content Editor 1', at: '2026-11-08T02:00:00Z', edited_by: null, edited_at: null };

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
    // The reply calls, as the contract writes them.
    api.on((c) => {
      if (c.path === '/staff/comments' && c.method === 'GET')
        return { status: 200, body: { items: [{ ...row }], next_cursor: null, total: 1 } };
      const m = /^\/staff\/comments\/k1\/replies(?:\/(.+))?$/.exec(c.path);
      if (!m) return undefined;
      const b = c.body as { body?: string; expected_version?: number } | undefined;
      const seen = c.method !== 'DELETE' ? b!.expected_version : Number(new URLSearchParams(c.search).get('expected_version'));
      if (seen !== row.version) return envelope(409, 'VERSION_CONFLICT', 'x', { details: { expected: seen, actual: row.version } });
      row.version! += 1;
      const all = row.replies!;
      row.replies =
        c.method === 'DELETE'
          ? all.filter((r) => r.id !== m[1])
          : c.method === 'PUT'
            ? all.map((r) => (r.id === m[1] ? { ...r, body: b!.body!, edited_by: 'Super Admin', edited_at: '2026-11-08T04:00:00Z' } : r))
            : [...all, { ...REPLY, id: 'r' + (all.length + 1), body: b!.body! }];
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
  const sent = (method: string) => api.calls.filter((c) => c.path.startsWith('/staff/comments/k1/replies') && c.method === method);
  const toasts = () =>
    TestBed.inject(Toasts)
      .list()
      .map((t) => t.text);

  it('offers no reply under a post that left the app; an old reply can still be removed', () => {
    const p = make((h) => h.c.set(comment({ post_status: 'Archived' }) as StaffComment));
    expect(p.labels()).toEqual(['Hide']);
    expect(p.text()).toContain('Not in the app now, so no replies.');
    p.host.c.set(comment({ post_status: 'Archived', replies: [REPLY] }) as StaffComment);
    p.click('Hide'); // renders the change
    expect(p.labels()).toEqual(['Hide', 'Remove']);
  });

  it('posts several replies, edits one and removes one, each with the version read', async () => {
    const p = make();
    expect(p.labels()).toEqual(['Hide', 'Reply']);
    p.click('Reply');
    expect(p.text()).toContain('Your name is not shown to residents.');
    expect(p.text()).toContain('0 / 1000');
    expect(p.button('Post reply').disabled).toBe(true);
    p.type('   ');
    expect(p.button('Post reply').disabled).toBe(true);
    p.type('x'.repeat(1001));
    expect(p.text()).toContain('1001 / 1000');
    expect(p.button('Post reply').disabled).toBe(true);
    p.type(' A sample answer. ');
    p.click('Post reply');
    await p.settle(() => p.text().includes('By Content Editor 1'));
    expect(sent('POST')[0].body).toEqual({ body: 'A sample answer.', expected_version: 3 });
    expect(toasts()).toContain('Reply posted.');
    expect(p.text()).not.toContain('Edited by');
    expect(p.labels()).toEqual(['Hide', 'Reply', 'Edit', 'Remove']);

    // A second reply goes after the first.
    p.click('Reply');
    p.type('And one more thing.');
    p.click('Post reply');
    await p.settle(() => p.el.querySelectorAll('.replies li').length === 2);
    expect(sent('POST')[1].body).toEqual({ body: 'And one more thing.', expected_version: 4 });
    expect(p.text().indexOf('A sample answer.')).toBeLessThan(p.text().indexOf('And one more thing.'));

    p.click('Edit');
    expect(p.el.querySelector('textarea')!.value).toBe('A sample answer.');
    p.type('A better sample answer.');
    p.click('Save reply');
    await p.settle(() => p.text().includes('Edited by Super Admin'));
    expect(sent('PUT')[0].body).toEqual({ body: 'A better sample answer.', expected_version: 5 });
    expect(toasts()).toContain('Reply saved.');

    expect(sent('PUT')[0].path).toBe('/staff/comments/k1/replies/r1');
    p.click('Remove');
    expect(p.text()).toContain('The reply leaves the app. The comment stays.');
    expect(sent('DELETE')).toHaveLength(0);
    p.click('Remove', true);
    await p.settle(() => p.labels().includes('Reply') && !p.el.querySelector('[role=alertdialog]'));
    expect(sent('DELETE')[0].search).toBe('?expected_version=6');
    expect(toasts()).toContain('Reply removed.');
    expect(p.text()).not.toContain('A better sample answer.');
    expect(p.text()).toContain('And one more thing.');
  });

  it('keeps what was typed when someone else changed the comment, and saves on the second try', async () => {
    const p = make();
    p.click('Reply');
    p.type('My own answer.');
    row.version = 7;
    row.replies = [{ ...REPLY, body: 'Their answer.' }];
    p.click('Post reply');
    await p.settle(() => p.text().includes('Someone else changed this comment. Check it, then save again.'));
    expect(p.text()).toContain('Their answer.');
    expect(p.el.querySelector('textarea')!.value).toBe('My own answer.');
    expect(api.calls.find((c) => c.path === '/staff/comments')!.search).toBe('?post_id=p1&limit=50');
    p.click('Post reply');
    await p.settle(() => p.text().includes('My own answer.') && !p.el.querySelector('textarea'));
    expect(sent('POST').at(-1)!.body).toEqual({ body: 'My own answer.', expected_version: 7 });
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
    await p.settle(() => at() === 'Reply');
    p.click('Remove');
    p.click('Remove', true);
    await p.settle(() => at() === 'Reply');
  });

  it('offers only removal on a hidden comment, nothing without Publish, and nothing on an older server', () => {
    const p = make((h) => h.c.set(comment({ status: 'Hidden', replies: [REPLY] }) as StaffComment));
    expect(p.text()).toContain('Hidden with the comment.');
    expect(p.labels()).toEqual(['Hide', 'Remove']);
    p.host.can.set(false);
    TestBed.tick();
    return p
      .settle(() => p.labels().length === 0)
      .then(() => {
        expect(p.text()).toContain('A sample reply.');
        p.host.can.set(true);
        p.host.c.set({ ...comment(), version: undefined, replies: undefined } as StaffComment);
        return p.settle(() => p.labels().length === 1);
      })
      .then(() => expect(p.labels()).toEqual(['Hide']));
  });

  it('says the reply comes from the Municipality when the post source is not on hand, and why a reply is refused', async () => {
    api.on(
      (c) =>
        c.method === 'POST' && c.path.endsWith('/replies')
          ? envelope(409, 'POST_NOT_PUBLISHED', 'This post is not in the app.')
          : undefined,
      true,
    );
    const p = make((h) => h.source.set(''));
    p.click('Reply');
    expect(p.el.querySelector('textarea')!.placeholder).toBe('Reply as the Municipality…');
    p.type('A sample answer.');
    p.click('Post reply');
    await p.settle(() => !!p.el.querySelector('[role=alert]'));
    expect(p.el.querySelector('[role=alert]')!.textContent).toContain('This post is not in the app');
    expect(p.el.querySelector('textarea')!.value).toBe('A sample answer.');
  });

  it('All comments: posts as a grid; one opens like on Facebook, and the LGU comments and replies there', async () => {
    const fc = fakeContent(api);
    Object.assign(
      fc.db['posts'].find((x) => x.id === 'p1')!,
      { status: 'Published', like_count: 4, share_count: 2 },
    );
    const fb = fakeBalita(api, fc, [
      row,
      comment({ id: 'k2', author: 'Sample Resident 30', body: 'Thank you!', created_at: '2026-11-09T01:00:00Z' }),
    ]);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/balita/balita-posts/comments');
    const p = kit(harness.routeNativeElement!, () => harness.detectChanges());
    const tile = () => [...p.el.querySelectorAll<HTMLElement>('.tile')].find((t) => t.textContent!.includes('Coastal cleanup'))!;
    await p.settle(() => !!tile());
    expect(tile().querySelector('.nums')!.textContent!.replace(/\s+/g, ' ')).toContain('4 likes2 comments2 shares');
    tile().click();
    await p.settle(() => p.text().includes('What time does it start?'));
    const box = p.el.querySelector<HTMLElement>('[role=dialog]')!;
    expect(box.textContent).toContain('Comments (2)');
    const order = () => [...box.querySelectorAll('.cmts > li .bub .body')].map((x) => x.textContent!.trim());
    expect(order()).toEqual(['Thank you!', 'What time does it start?']);
    const b = kit(box, () => harness.detectChanges());
    // The first comment in the list is the newer one: reply to the older.
    const older = kit([...box.querySelectorAll<HTMLElement>('.cmts > li')][1]!, () => harness.detectChanges());
    older.click('Reply');
    older.type('A sample answer.');
    older.click('Post reply');
    await p.settle(() => box.textContent!.includes('Comments (3)'));
    // Most relevant: the comment with a reply first.
    await p.settle(() => order()[0] === 'What time does it start?');
    const sort = box.querySelector<HTMLSelectElement>('select')!;
    const pick = (v: string) => {
      sort.value = v;
      sort.dispatchEvent(new Event('change'));
      harness.detectChanges();
    };
    pick('Newest');
    expect(order()[0]).toBe('Thank you!');
    pick('Not replied yet');
    expect(order()).toEqual(['Thank you!']);
    pick('Newest');
    const write = box.querySelector<HTMLTextAreaElement>('.write textarea')!;
    write.value = 'See you there.';
    write.dispatchEvent(new Event('input'));
    harness.detectChanges();
    b.click('Comment');
    await p.settle(() => box.textContent!.includes('Comments (4)'));
    expect(order()[0]).toBe('See you there.');
    expect(fb.comments.at(-1)).toMatchObject({ post_id: 'p1', body: 'See you there.', by_lgu: true });
    // The LGU's own comment is edited or removed, never hidden.
    const mine = kit(box.querySelector<HTMLElement>('.cmts > li')!, () => harness.detectChanges());
    expect(mine.labels()).toEqual(['Edit', 'Remove', 'Reply']);
    mine.click('Remove');
    [...p.el.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find((x) => x.textContent!.trim() === 'Remove')!.click();
    await p.settle(() => box.textContent!.includes('Comments (3)'));
    p.el.querySelector<HTMLButtonElement>('[role=dialog] .x')!.click();
    await p.settle(() => !p.el.querySelector('[role=dialog]'));
    expect(tile().querySelector('.nums')!.textContent!.replace(/\s+/g, ' ')).toContain('3 comments');
  });
});
