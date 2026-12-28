import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ImageCropper } from '../../core/content-image';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeBalita } from '../../../testing/fake-balita';
import { fakeContent } from '../../../testing/fake-content';
import { until } from '../../../testing/until';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';

const cropper = {
  fit: async (file: File) => ({ file, cropped: { from: [1200, 900] as [number, number], to: [1200, 675] as [number, number] } }),
};

describe('Balita compose (BALITA-SPEC §4-§5, BL-20 to BL-22, BL-26)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fc: ReturnType<typeof fakeContent>;
  let fb: ReturnType<typeof fakeBalita>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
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
    const q = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(body.querySelectorAll<T>(sel));
    const btn = (label: string, sel = 'button, a') => q(sel).find((x) => x.textContent!.trim() === label);
    const click = (label: string, sel?: string) => {
      const b = btn(label, sel);
      if (!b)
        throw new Error(
          'No ' +
            label +
            ' in ' +
            q('button')
              .map((x) => x.textContent!.trim())
              .join(' | '),
        );
      b.click();
      harness.detectChanges();
    };
    const type = (sel: string, v: string) => {
      const el = body.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel)!;
      el.value = v;
      el.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    return { harness, body, settle, text, q, btn, click, type, router: TestBed.inject(Router) };
  }
  const calls = (path: string, method: string) => api.calls.filter((c) => c.path === path && c.method === method);

  // The clock is pinned: the page leaves out the year of a date in the current year.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T04:00:00.000Z'));
    sessionStorage.clear();
    api = fakeBackend();
    fc = fakeContent(api);
    fb = fakeBalita(api, fc);
  });
  /** A Manila date N days from today, as the date field holds it. */
  const day = (n: number) =>
    new Date(Date.parse(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) + 'T00:00:00Z') + n * 86400000)
      .toISOString()
      .slice(0, 10);
  const field = (o: Awaited<ReturnType<typeof open>>, sel: string, v: string) => {
    const el = o.body.querySelector<HTMLInputElement>(sel)!;
    el.value = v;
    el.dispatchEvent(new Event('input'));
    o.harness.detectChanges();
  };
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
    vi.useRealTimers();
  });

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
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({
      title: 'Sample water interruption (test only)',
      body: 'SAMPLE TEXT. Water is off from 8 to 10 AM.',
      kind: 'Abiso',
      category: null,
      barangay: null,
      media: [],
    });
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({ allow_comments: true });
    await o.settle(() => o.router.url.startsWith('/balita/balita-posts/new-'));
  });

  it("QA-03 M4: a new post's source is the writer's office or the LGU, never their name, and the preview words it as the app does", async () => {
    const person = STAFF_ME.editor1.person;
    const before = person.roleKey;
    try {
      // The MIO is not an office the LGU lists, so its staff write as the LGU.
      let o = await open('editor1', '/balita/balita-posts/new');
      await o.settle(() => !!o.body.querySelector('#bl-title'));
      const author = () =>
        o.q<HTMLInputElement>('label.field input').find((i) => i.closest('label')!.textContent!.trim().startsWith('Author'))!;
      expect(author().value).toBe('Milagros, Masbate LGU');
      expect(author().value).not.toContain('Content Editor');
      const select = o.body.querySelector<HTMLSelectElement>('select[aria-label=Preview]')!;
      select.value = 'opened';
      select.dispatchEvent(new Event('change'));
      o.harness.detectChanges();
      const source = () => o.body.querySelector('app-balita-phone .src')!.textContent!.replace(/\s+/g, ' ').trim();
      expect(source()).toContain('SourceMilagros, Masbate LGU');
      // The Official, when given, is what the app shows.
      o.type('label.field input[placeholder=Optional]', 'Office of the Mayor');
      expect(source()).toContain('SourceOffice of the Mayor');
      TestBed.inject(AccessService).signOut();
      TestBed.resetTestingModule();
      // A writer from an office the LGU lists starts with that office.
      person.roleKey = 'health-staff';
      o = await open('editor1', '/balita/balita-posts/new');
      await o.settle(() => !!o.body.querySelector('#bl-title'));
      expect(author().value).toBe('Municipal Health Office');
    } finally {
      person.roleKey = before;
    }
  });

  it('QA8-01: a Write-only editor without Categories & tags still picks a category', async () => {
    const tabs = STAFF_ME.editor1.person.tabs as Record<string, { subs: string[]; items: Record<string, string[]> }>;
    const before = structuredClone(tabs['balita']);
    tabs['balita'] = { subs: ['balita-posts'], items: { 'Balita posts': ['View', 'Write'] } };
    try {
      const o = await open('editor1', '/balita/balita-posts/new');
      await o.settle(() => o.q('option').some((x) => x.textContent!.trim() === 'Health'));
      expect(o.text()).not.toContain('Categories could not be loaded');
    } finally {
      tabs['balita'] = before;
    }
  });

  it("QA8-02: the preview's Earlier list shows only posts the chosen audience would see", async () => {
    fc.db['posts'][0]['barangay'] = 'Tawad';
    fc.db['posts'].push({
      id: 'p9',
      kind: 'Abiso',
      title: 'Sample whole-LGU notice',
      body: 'SAMPLE',
      barangay: null,
      category: null,
      media: [],
      status: 'Published',
      published_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
      version: 1,
    });
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title') && o.text().includes('Sample whole-LGU notice'));
    const phone = () => o.body.querySelector('app-balita-phone')!.textContent!;
    expect(phone()).not.toContain('Coastal cleanup this Saturday');
    const sel = o.body.querySelector<HTMLSelectElement>('section[aria-labelledby="c-to"] select')!;
    sel.value = 'Tawad';
    sel.dispatchEvent(new Event('change'));
    o.harness.detectChanges();
    expect(phone()).toContain('Coastal cleanup this Saturday');
    expect(phone()).toContain('Sample whole-LGU notice');
  });

  it("FE-41: an Earlier post with several photos shows the app's grid in the preview, not only its first photo", async () => {
    const media = ['ph1', 'ph2', 'ph3', 'ph4', 'ph5'].map((file_id) => ({ file_id, type: 'image' }));
    fc.db['posts'].push({
      id: 'p9',
      kind: 'Abiso',
      title: 'Sample five-photo notice',
      body: 'SAMPLE',
      barangay: null,
      category: null,
      media,
      status: 'Published',
      published_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      version: 1,
    });
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title') && o.text().includes('Sample five-photo notice'));
    const card = o.q('app-balita-phone article.card:not(.mine)').find((c) => c.textContent!.includes('Sample five-photo notice'))!;
    // Two on the left, three on the right, nothing left over: as the app's feed shows that post.
    expect(card.querySelectorAll('.mg.n5 .mt')).toHaveLength(5);
    expect(card.querySelector('.mmore')).toBeNull();
    // A post without several photos shows no grid.
    const one = o.q('app-balita-phone article.card:not(.mine)').find((c) => !c.textContent!.includes('Sample five-photo notice'))!;
    expect(one.querySelector('.n5')).toBeNull();
  });

  it('Publish now asks first, then saves and publishes with the version', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample fiesta schedule (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    // Who sees it, with the server's counts (BL-04).
    await o.settle(() => o.text().includes('Whole LGU · 10,359 registered residents · 2,140 get Balita notifications'));
    o.click('Publish now');
    expect(o.text()).toContain('Publish now?');
    expect(o.text()).toContain('Residents see it in the Balita tab now. 2,140 residents get a notification.');
    expect(calls('/staff/posts', 'POST')).toHaveLength(0);
    o.click('Publish now', 'app-confirm-dialog button');
    await o.settle(() => api.calls.some((c) => /\/staff\/posts\/new-\d+\/publish$/.test(c.path)));
    expect(api.calls.find((c) => /\/publish$/.test(c.path))!.search).toContain('expected_version=1');
    // Kim, 20 Nov 2026: a publish goes back to the Balita posts list, with the notice there.
    await o.settle(
      () => o.router.url === '/balita/balita-posts' && o.text().includes('The post is published. Residents see it in the app now.'),
    );
    expect(o.body.querySelector('#bl-title')).toBeNull();
  });

  it('not ready: Publish now stays focusable, says what is missing and moves focus to the title', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Ab');
    const main = o.btn('Publish now')!;
    expect(main.getAttribute('aria-disabled')).toBe('true');
    main.click();
    o.harness.detectChanges();
    expect(o.text()).toContain('At least 3 characters.');
    expect(o.text()).toContain('Write the text residents will read.');
    expect(o.text()).toContain('Add a title (3 characters or more) and the text.');
    expect(document.activeElement?.id).toBe('bl-title');
    expect(o.text()).not.toContain('Publish now?');
    expect(
      o
        .q('.check .mk')
        .map((m) => m.textContent!.trim())
        .slice(0, 2),
    ).toEqual(['!', '!']);
  });

  it('a live post: Save changes asks first and sends the version; a conflict reloads with the message', async () => {
    const o = await open('sa', '/balita/balita-posts/p1');
    await o.settle(() => (o.body.querySelector<HTMLInputElement>('#bl-title')?.value ?? '') === 'Coastal cleanup this Saturday');
    expect(o.text()).toContain('Published 20 Sep · live in the app');
    expect(o.text()).toContain('This post is live. Saving changes updates it in the app at once.');
    o.type('#bl-title', 'Coastal cleanup this Sunday');
    fc.touch('posts', 'p1', { body: 'Someone else changed it.' });
    o.click('Save changes');
    expect(o.text()).toContain('Update the live post?');
    o.click('Save changes', 'app-confirm-dialog button');
    await o.settle(() => o.text().includes('Someone else changed this post while you had it open.'));
    expect(calls('/staff/posts/p1', 'PATCH')[0].body).toMatchObject({ title: 'Coastal cleanup this Sunday', expected_version: 1 });
  });

  it('keeps what was typed to copy when someone else saved first (content-28)', async () => {
    const o = await open('sa', '/balita/balita-posts/p1');
    await o.settle(() => (o.body.querySelector<HTMLInputElement>('#bl-title')?.value ?? '') === 'Coastal cleanup this Saturday');
    o.type('#bl-title', 'Coastal cleanup this Sunday');
    fc.touch('posts', 'p1', { body: 'Someone else changed it.' });
    o.click('Save changes');
    o.click('Save changes', 'app-confirm-dialog button');
    await o.settle(() => o.text().includes('What you typed'));
    expect(o.q<HTMLInputElement>('input[readonly]').map((x) => x.value)).toContain('Coastal cleanup this Sunday');
    expect(o.body.querySelector<HTMLInputElement>('#bl-title')!.value).toBe('Coastal cleanup this Saturday');
    o.click('Close');
    expect(o.text()).not.toContain('What you typed');
  });

  it('an archived post is copied to a new draft, without its photos (content-27)', async () => {
    fc.touch('posts', 'p1', { status: 'Archived' });
    let o = await open('sa', '/balita/balita-posts/p1');
    await o.settle(() => o.text().includes("Archived posts can't be edited."));
    expect(o.btn('Copy to a new draft', 'a')!.getAttribute('href')).toBe('/balita/balita-posts/new?copy=p1');
    TestBed.resetTestingModule();
    o = await open('sa', '/balita/balita-posts/new?copy=p1');
    await o.settle(() => (o.body.querySelector<HTMLInputElement>('#bl-title')?.value ?? '') === 'Coastal cleanup this Saturday');
    expect(o.text()).toContain('Copied from "Coastal cleanup this Saturday". Nothing is saved yet.');
    expect(calls('/staff/posts', 'POST').length).toBe(0);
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

  it('the preview mirrors the app in three modes; Allow comments can be turned off and is sent', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample advisory (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    const phone = () => o.body.querySelector('app-balita-phone')!.textContent!.replace(/\s+/g, ' ');
    // The app's chips (balita_screen.dart, 14 Dec 2026): All, Advisories, the My barangay chip, then More.
    expect(
      o
        .q('app-balita-phone .chips span')
        .map((s) => s.textContent!.trim())
        .slice(0, 4),
    ).toEqual(['All', 'Advisories', 'My barangay', 'More']);
    expect(phone()).toContain('Your post · preview');
    expect(o.q('app-balita-phone .bar > span').map((s) => s.textContent!.trim())).toEqual(['Home', 'Tulong', 'Balita', 'Events', 'Menu']);
    const sel = o.body.querySelector<HTMLSelectElement>('select[aria-label="Preview"]')!;
    sel.value = 'notification';
    sel.dispatchEvent(new Event('change'));
    o.harness.detectChanges();
    expect(phone()).toContain('Abiso: Sample advisory (test only)');
    expect(o.text()).toContain('Only residents who turned on Balita notifications get this.');
    expect(o.text()).not.toContain('next server update');
    expect(o.q<HTMLButtonElement>('button[role=switch]').some((b) => b.disabled)).toBe(false);
    expect(o.body.querySelector('app-balita-phone .stage')!.getAttribute('aria-hidden')).toBe('true');
    expect(o.text()).toContain('Preview: Abiso post "Sample advisory (test only)", Whole LGU, no photo, comments on, goes out now.');
    const cm = o.body.querySelector<HTMLButtonElement>('button[aria-labelledby="bl-cm-l"]')!;
    cm.click();
    o.harness.detectChanges();
    expect(cm.getAttribute('aria-checked')).toBe('false');
    expect(o.text()).toContain('Turned off for this post');
    o.click('Save as draft');
    await o.settle(() => calls('/staff/posts', 'POST').length === 1);
    expect(calls('/staff/posts', 'POST')[0].body).toMatchObject({ allow_comments: false });
  });

  it('scheduling (mockup 8): the checks, "Schedule for …", the confirm, then save and schedule with the version', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample water notice (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    o.body.querySelector<HTMLButtonElement>('button[aria-labelledby="bl-sc-l"]')!.click();
    o.harness.detectChanges();
    expect(o.body.querySelector<HTMLInputElement>('input[type=date]')!.min).toBe(day(0));
    // Today at midnight is in the past: too soon. The main button names the time and stays focusable.
    field(o, 'input[type=date]', day(0));
    field(o, 'input[type=time]', '00:00');
    expect(o.q('.note.warn[role=alert]').map((x) => x.textContent!.trim())).toContain('Pick a time at least 10 minutes from now.');
    let main = o.q('.btn.main')[0];
    expect(main.textContent!.trim()).toMatch(/^Schedule for \d+ [A-Z][a-z]+, 12:00 AM$/);
    expect(main.getAttribute('aria-disabled')).toBe('true');
    field(o, 'input[type=date]', day(100));
    expect(o.text()).toContain('Pick a date within 90 days.');
    field(o, 'input[type=date]', day(2));
    field(o, 'input[type=time]', '08:00');
    expect(o.q('.note.warn[role=alert]')).toHaveLength(0);
    main = o.q('.btn.main')[0];
    const when = main.textContent!.trim().replace('Schedule for ', '');
    expect(main.getAttribute('aria-disabled')).toBeNull();
    expect(o.text()).toContain('Residents get it on ' + when + '.');
    main.click();
    o.harness.detectChanges();
    expect(o.text()).toContain('Schedule this post?');
    expect(o.text()).toContain('It goes live on ' + when + '. Until then it stays a draft.');
    o.click('Schedule', 'app-confirm-dialog button');
    await o.settle(() => api.calls.some((c) => /\/staff\/posts\/new-\d+\/schedule$/.test(c.path)));
    const sc = api.calls.find((c) => /\/schedule$/.test(c.path))!;
    expect(sc.method).toBe('POST');
    expect(sc.body).toEqual({ at: day(2) + 'T08:00:00+08:00', expected_version: 1 });
    // A confirmed schedule goes back to the Balita posts list, with the notice there.
    await o.settle(() => o.router.url === '/balita/balita-posts' && o.text().includes('The post is scheduled for ' + when + '.'));
    expect(o.body.querySelector('#bl-title')).toBeNull();
  });

  it('turning the schedule off on a scheduled draft and saving cancels it; a refused time is explained', async () => {
    fc.db['posts'][1]['scheduled_at'] = day(3) + 'T00:00:00.000Z';
    const o = await open('sa', '/balita/balita-posts/p2');
    await o.settle(() => o.text().includes('Draft · scheduled for'));
    const sw = o.body.querySelector<HTMLButtonElement>('button[aria-labelledby="bl-sc-l"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(o.body.querySelector<HTMLInputElement>('input[type=time]')!.value).toBe('08:00');
    sw.click();
    o.harness.detectChanges();
    o.click('Save as draft');
    await o.settle(() => o.text().includes('The schedule was cancelled. The post stays a draft.'));
    const del = api.calls.find((c) => c.method === 'DELETE' && c.path === '/staff/posts/p2/schedule')!;
    expect(del.search).toBe('?expected_version=2');
    // The server refuses a time (its clock may differ): the draft stays saved and the page says why.
    fb.refuseSchedule = 'SCHEDULE_TOO_SOON';
    o.body.querySelector<HTMLButtonElement>('button[aria-labelledby="bl-sc-l"]')!.click();
    o.harness.detectChanges();
    o.click(o.q('.btn.main')[0].textContent!.trim());
    o.click('Schedule', 'app-confirm-dialog button');
    await o.settle(() => o.q('.note.bad').some((x) => x.textContent!.includes('Pick a time at least 10 minutes from now.')));
  });

  it('an editor without Publish is told that saving cancels the schedule, and the notice confirms it', async () => {
    fc.db['posts'][1]['scheduled_at'] = day(3) + 'T00:00:00.000Z';
    const items = (STAFF_ME.editor1.person.tabs as Record<string, { items: Record<string, string[]> }>)['balita'].items;
    const before = items['Balita posts'];
    items['Balita posts'] = ['View', 'Write'];
    try {
      const o = await open('editor1', '/balita/balita-posts/p2');
      await o.settle(() => o.text().includes('Draft · scheduled for'));
      expect(o.text()).toContain('Scheduling needs Publish access.');
      expect(o.text()).toContain('Saving your changes cancels the schedule. Someone with Publish access needs to schedule it again.');
      o.click('Save as draft');
      await o.settle(() => o.text().includes('The schedule was cancelled. The post stays a draft.'));
      expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
    } finally {
      items['Balita posts'] = before;
    }
  });

  it('names the page once, in its own heading: "Create post", or "Edit post" (FE-16: no shell breadcrumb)', async () => {
    let o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    expect(o.body.querySelector('.crumbs')).toBeNull();
    expect(o.q('h1').map((x) => x.textContent!.trim())).toEqual(['Create post']);
    TestBed.resetTestingModule();
    o = await open('sa', '/balita/balita-posts/p1');
    await o.settle(() => o.text().includes('Coastal cleanup this Saturday'));
    expect(o.body.querySelector('nav.side ul a.active')?.textContent?.trim()).toBe('Balita posts');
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
    expect(o.text()).toContain('Add photos');
  });

  it('takes photos dropped on the box, as it takes chosen ones', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    const box = o.body.querySelector<HTMLElement>('.addph')!;
    expect(box.textContent).toContain('or drag and drop');
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    box.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    await o.settle(() => box.classList.contains('over'));
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [new File(['a'], 'parade.png', { type: 'image/png' }), new File(['b'], 'notes.txt', { type: 'text/plain' })] },
    });
    box.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    await o.settle(
      () =>
        o.text().includes('parade.png') &&
        o.text().includes('notes.txt: Use a JPG, PNG or WebP picture, an MP4 video, or a PDF or Word (.docx) document.'),
    );
    expect(o.body.querySelector('.addph.over')).toBeNull();
    expect(o.text()).toContain('Add more photos, videos or documents');
  });

  it('adds several photos at once, makes another one first, and saves them in that order', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample fiesta photos (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    const input = o.body.querySelector<HTMLInputElement>('input[type=file]')!;
    expect(input.multiple).toBe(true);
    Object.defineProperty(input, 'files', {
      value: [
        new File(['a'], 'parade.png', { type: 'image/png' }),
        new File(['b'], 'plaza.png', { type: 'image/png' }),
        new File(['c'], 'notes.txt', { type: 'text/plain' }),
      ],
    });
    input.dispatchEvent(new Event('change'));
    await o.settle(
      () =>
        o.text().includes('plaza.png') &&
        o.text().includes('notes.txt: Use a JPG, PNG or WebP picture, an MP4 video, or a PDF or Word (.docx) document.'),
    );
    expect(o.text()).toContain('2 of 10 files');
    expect(o.text()).toContain('2 pictures were trimmed');
    expect(o.text()).toContain('2 photos · shown as a grid');
    expect(o.text()).toContain('with 2 photos');
    // The preview phone shows them one above the other, as the app does.
    expect(o.q('.mg.n2 .mt')).toHaveLength(2);
    expect(o.q('.mmore')).toHaveLength(0);
    const ids = o.q('.fname b').map((x) => x.textContent!.trim());
    expect(ids).toEqual(['parade.png', 'plaza.png']);
    o.click('Make first');
    expect(o.q('.fname b').map((x) => x.textContent!.trim())).toEqual(['plaza.png', 'parade.png']);
    o.click('Save as draft');
    await o.settle(() => calls('/staff/posts', 'POST').length === 1);
    const media = (calls('/staff/posts', 'POST')[0].body as { media: { file_id: string }[] }).media;
    expect(media).toHaveLength(2);
    expect(media.map((m) => m.file_id)).toEqual([fc.files[1].id, fc.files[0].id]);
  });

  it('takes videos and documents beside photos, saves them after the photos, and shows them in the preview', async () => {
    const o = await open('sa', '/balita/balita-posts/new');
    await o.settle(() => !!o.body.querySelector('#bl-title'));
    o.type('#bl-title', 'Sample notice (test only)');
    o.type('#bl-text', 'SAMPLE TEXT.');
    const input = o.body.querySelector<HTMLInputElement>('input[type=file]')!;
    const big = new File(['x'], 'long.mp4', { type: 'video/mp4' });
    Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 });
    Object.defineProperty(input, 'files', {
      value: [
        new File(['v'], 'cleanup.mp4', { type: 'video/mp4' }),
        big,
        new File(['p'], 'ordinance.pdf', { type: 'application/pdf' }),
        new File(['a'], 'parade.png', { type: 'image/png' }),
      ],
    });
    input.dispatchEvent(new Event('change'));
    await o.settle(() => o.text().includes('parade.png') && o.text().includes('long.mp4: That video is over 25 MB.'));
    expect(o.q('.fname b').map((x) => x.textContent!.trim())).toEqual(['parade.png', 'cleanup.mp4', 'ordinance.pdf']);
    expect(o.text()).toContain('3 of 10 files');
    expect(o.q('app-balita-phone .pfile').map((x) => x.textContent!.trim())).toEqual(['ordinance.pdf']);
    // The video is a tile beside the photo; only the document stays a line.
    expect(o.q('app-balita-phone .mine .mg.n2 .play')).toHaveLength(1);
    o.click('Save as draft');
    await o.settle(() => calls('/staff/posts', 'POST').length === 1);
    const media = (calls('/staff/posts', 'POST')[0].body as { media: { file_id: string }[] }).media;
    expect(media.map((m) => m.file_id)).toEqual([fc.files[2].id, fc.files[0].id, fc.files[1].id]);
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
    o.type('#bl-title', 'Sample notice');
    o.type('#bl-text', 'SAMPLE TEXT.');
    o.click('Save as draft');
    await o.settle(() => o.text().includes('Your access does not allow this here.'));
  });
});
