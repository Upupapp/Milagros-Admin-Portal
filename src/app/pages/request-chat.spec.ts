import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { AccessService, Person } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { ApiClient, ApiError } from '../core/api-client';
import { ChatMessage, StaffChatThread, chatDay, dayLabel } from '../core/chat';
import { sampleChats } from '../core/chat-sample';
import { FilesApi } from '../core/files-api';
import { until } from '../../testing/until';
import { RequestChat } from './request-chat';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The sample-data build, through the real routes, as one of the sample people. */
async function local(who: string, url: string) {
  TestBed.resetTestingModule();
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn(who);
  await harness.navigateByUrl(url);
  const body = document.body;
  const tick = () => harness.detectChanges();
  const log = () => body.querySelector('main [role=log]');
  const button = (label: string) => Array.from(body.querySelectorAll<HTMLButtonElement>('main button')).find((b) => text(b) === label);
  await until(() => !!log() || !!body.querySelector('main .note.bad') || /not here/.test(text(body.querySelector('main h1'))), tick);
  return { harness, body, tick, log, button, router: TestBed.inject(Router) };
}

describe('the Chat tab on a request (sample-data build)', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('shows the resident on the left, staff on the right with their role, the automatic reply apart, photos and Read', async () => {
    const t = await local('mswdo2', '/requests/tulong/TUL-2026-0236?panel=chat');
    const tabs = Array.from(t.body.querySelectorAll('main [role=tab]')).map(text);
    expect(tabs).toContain('Chat');
    expect(t.body.querySelector('main [role=tab][aria-selected=true]')!.textContent).toContain('Chat');
    const msgs = Array.from(t.log()!.querySelectorAll('.msg'));
    const resident = msgs.filter((m) => !m.classList.contains('mine'));
    const staff = msgs.filter((m) => m.classList.contains('mine') && !m.classList.contains('auto'));
    const auto = msgs.filter((m) => m.classList.contains('auto'));
    expect(resident.length).toBe(3);
    expect(text(resident[0].querySelector('.who'))).toBe('Sample Resident 08');
    expect(staff.map((m) => text(m.querySelector('.who')))).toEqual(['MSWDO Staff 2', 'MSWDO Staff 2']);
    expect(auto).toHaveLength(1);
    expect(text(auto[0].querySelector('.who'))).toBe('Automatic reply');
    // A photo is a thumbnail that opens; the sample build has no file behind it.
    const thumb = t.log()!.querySelector<HTMLButtonElement>('.thumb')!;
    expect(text(thumb)).toBe('Sample photo');
    thumb.click();
    t.tick();
    expect(text(t.body.querySelector('main [role=dialog]'))).toContain('Sample data: there is no real photo to open.');
    // Messages are grouped by day; "Read" marks the office's last message the resident has seen.
    expect(Array.from(t.log()!.querySelectorAll('.day')).map(text)).toEqual(expect.arrayContaining(['Yesterday', 'Today']));
    expect(Array.from(t.log()!.querySelectorAll('.meta b')).map(text)).toEqual(['Read']);
    expect(text(staff[1].querySelector('.meta'))).toContain('Read');
    // The note about chat photos and requirements (owner decision 3).
    expect(text(t.body.querySelector('main'))).toContain('Do not send full ID numbers. A photo here does not replace a requirement.');
  });

  it("sends a reply under the person's role label and keeps it across a reload", async () => {
    const t = await local('mswdo2', '/requests/tulong/TUL-2026-0236?panel=chat');
    const box = t.body.querySelector<HTMLTextAreaElement>('main textarea')!;
    expect(t.button('Send')!.disabled).toBe(true);
    box.value = 'It is usually ready in 3 working days.';
    box.dispatchEvent(new Event('input'));
    t.tick();
    t.button('Send')!.click();
    await until(() => text(t.log()).includes('It is usually ready in 3 working days.') && !text(t.log()).includes('Sending'), t.tick);
    const mine = Array.from(t.log()!.querySelectorAll('.msg.mine')).at(-1)!;
    expect(text(mine.querySelector('.who'))).toBe('MSWDO Staff 2');
    expect(box.value).toBe('');
    const saved = JSON.parse(localStorage.getItem('milagros-admin.request-chats.v1')!);
    expect(saved.threads['tulong/TUL-2026-0236'].messages.at(-1).body).toBe('It is usually ready in 3 working days.');
  });

  it('inserts a quick reply into the message box, ready to change before sending', async () => {
    const t = await local('mswdo2', '/requests/tulong/TUL-2026-0236?panel=chat');
    t.button('Quick replies')!.click();
    await until(() => text(t.body.querySelector('main .picker')).includes('Bring the original'), t.tick);
    expect(text(t.body.querySelector('main .picker'))).toContain('Municipal Social Welfare and Development Office');
    Array.from(t.body.querySelectorAll<HTMLButtonElement>('main .pick'))
      .find((b) => text(b).startsWith('Bring the original'))!
      .click();
    t.tick();
    const box = t.body.querySelector<HTMLTextAreaElement>('main textarea')!;
    expect(box.value).toBe('Please bring the original document when you come to the office so we can check it.');
    expect(t.body.querySelector('main .picker')).toBeNull();
    // Nothing is sent until the person presses Send.
    expect(Array.from(t.log()!.querySelectorAll('.msg.mine:not(.auto)')).length).toBe(2);
  });

  it('shows a closed chat with its banner and no message box', async () => {
    const t = await local('mswdo2', '/requests/tulong/TUL-2026-0198?panel=chat');
    expect(text(t.body.querySelector('main .note.closed'))).toContain('This chat is closed.');
    expect(text(t.log())).toContain('Received po. Thank you very much.');
    expect(t.body.querySelector('main textarea')).toBeNull();
    expect(t.button('Quick replies')).toBeUndefined();
  });

  it('lets a view-only person read the chat but not reply', async () => {
    const t = await local('viewer', '/requests/tulong/TUL-2026-0236?panel=chat');
    expect(text(t.log())).toContain('Salamat po.');
    expect(t.body.querySelector('main textarea')).toBeNull();
    expect(text(t.body.querySelector('main'))).toContain(
      'You can read this chat. Replying needs the Process, Approve or Release action on Burial AICS',
    );
  });

  it("is not there for a request outside the person's barangays", async () => {
    const t = await local('mswdo2', '/requests/tulong/TUL-2026-0231?panel=chat');
    expect(text(t.body.querySelector('main h1'))).toContain('is not here');
    expect(t.log()).toBeNull();
  });
});

/** API builds: the component against a stand-in ApiClient, so the contract's paths and bodies are checked exactly. */
describe('the Chat tab against the API (BE-10 contract)', () => {
  const person: Person = {
    id: 'mswdo2',
    name: 'MSWDO Staff 2',
    role: 'MSWDO staff',
    superAdmin: false,
    scope: ['Tawad'],
    tabs: { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Process'] } } },
  };
  const msg = (id: string, from: ChatMessage['from'], body: string, at: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    request_id: 'req-1',
    from,
    author_label: from === 'staff' ? 'MSWDO Staff 2' : from === 'auto' ? 'Automatic reply' : 'Synthetic Resident',
    body,
    photo: null,
    at,
    client_uuid: null,
    ...extra,
  });
  const thread = (messages: ChatMessage[], open = true, read: string | null = null, canReply = true): StaffChatThread => ({
    request: {
      request_id: 'req-1',
      reference: 'TUL-2026-0099',
      type_name: 'Burial AICS',
      kind: 'tulong',
      status: 'Under Verification',
      office_name: 'Municipal Social Welfare and Development Office',
    },
    state: { open, closes_at: null, closed_reason: open ? null : 'request_closed' },
    messages,
    has_more: false,
    resident_read_up_to: read,
    can_reply: canReply,
  });

  function setup(
    get: (path: string, opts?: { query?: Record<string, unknown> }) => unknown,
    post: (path: string, body: unknown) => unknown,
  ) {
    const api = {
      enabled: true,
      get: vi.fn(async (p: string, o?: { query?: Record<string, unknown> }) => get(p, o)),
      post: vi.fn(async (p: string, b: unknown) => post(p, b)),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
        { provide: AccessService, useValue: { mode: 'api', current: signal(person), signedIn: signal(person), viewingAs: signal(false) } },
        { provide: ApiClient, useValue: api },
        { provide: FilesApi, useValue: { sample: false, bytes: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })) } },
      ],
    });
    const f = TestBed.createComponent(RequestChat);
    f.componentRef.setInput('requestId', 'req-1');
    f.componentRef.setInput('kind', 'tulong');
    f.componentRef.setInput('item', 'Burial AICS');
    const el = f.nativeElement as HTMLElement;
    const tick = () => f.detectChanges();
    const button = (label: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => text(b) === label);
    const type = (v: string) => {
      const box = el.querySelector<HTMLTextAreaElement>('textarea')!;
      box.value = v;
      box.dispatchEvent(new Event('input'));
      tick();
    };
    return { f, el, tick, button, type, api, chat: f.componentInstance };
  }

  it('reads the thread, asks only for newer messages when it polls, and marks what it showed as read', async () => {
    let calls = 0;
    const t = setup(
      () =>
        ++calls === 1
          ? thread([msg('m1', 'resident', 'Is my application complete?', '2026-11-12T01:00:00Z')])
          : thread([msg('m2', 'resident', 'I also sent the receipt.', '2026-11-12T01:05:00Z')]),
      () => undefined,
    );
    await until(() => text(t.el).includes('Is my application complete?'), t.tick);
    expect(t.api.get).toHaveBeenCalledWith('/staff/requests/req-1/chat', { query: { after: undefined } });
    await until(() => t.api.post.mock.calls.length === 1, t.tick);
    expect(t.api.post).toHaveBeenCalledWith('/staff/requests/req-1/chat/read', { up_to: 'm1' });
    await t.chat.poll();
    await until(() => text(t.el).includes('I also sent the receipt.'), t.tick);
    expect(t.api.get).toHaveBeenLastCalledWith('/staff/requests/req-1/chat', { query: { after: 'm1' } });
    await until(() => t.api.post.mock.calls.some((c) => (c[1] as { up_to?: string }).up_to === 'm2'), t.tick);
    expect(t.el.querySelectorAll('.msg')).toHaveLength(2);
  });

  it('sends again with the same client_uuid when the reply was lost, and shows the message once', async () => {
    let posts = 0;
    const t = setup(
      () => thread([msg('m1', 'resident', 'Hello po', '2026-11-12T01:00:00Z')]),
      (path, body) => {
        if (path.endsWith('/read')) return undefined;
        posts++;
        if (posts === 1) throw new ApiError(0, 'NETWORK', 'Network error');
        const b = body as { client_uuid: string; body: string };
        return msg('m2', 'staff', b.body, '2026-11-12T01:10:00Z', { client_uuid: b.client_uuid });
      },
    );
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    t.type('Good morning. We are checking it now.');
    t.button('Send')!.click();
    await until(() => text(t.el).includes('Not sent.'), t.tick);
    expect(text(t.el)).toContain("The server can't be reached.");
    t.button('Try again')!.click();
    await until(
      () => !text(t.el).includes('Not sent.') && text(t.el.querySelector('[role=log]')).includes('Good morning. We are checking it now.'),
      t.tick,
    );
    const sends = t.api.post.mock.calls.filter((c) => (c[0] as string).endsWith('/chat/messages'));
    expect(sends).toHaveLength(2);
    expect((sends[0][1] as { client_uuid: string }).client_uuid).toBe((sends[1][1] as { client_uuid: string }).client_uuid);
    expect(sends[0][1]).toEqual({ client_uuid: expect.any(String), body: 'Good morning. We are checking it now.' });
    expect(t.el.querySelectorAll('.msg.mine')).toHaveLength(1);
  });

  it('names the field a VALIDATION_FAILED points at, and keeps the text to fix', async () => {
    const t = setup(
      () => thread([]),
      (path) => {
        if (path.endsWith('/read')) return undefined;
        throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
          { path: '/body', message: 'Too big: expected string to have <=2000 characters' },
        ]);
      },
    );
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    expect(text(t.el)).toContain('No messages yet.');
    t.type('A reply');
    t.button('Send')!.click();
    await until(() => text(t.el).includes('Message: use 2000 characters or fewer.'), t.tick);
    expect(t.el.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('A reply');
  });

  it('turns to the closed state when the server says the chat closed (409 CHAT_CLOSED)', async () => {
    let closed = false;
    const t = setup(
      () => thread([msg('m1', 'resident', 'Hello po', '2026-11-12T01:00:00Z')], !closed),
      (path) => {
        if (path.endsWith('/read')) return undefined;
        closed = true;
        throw new ApiError(409, 'CHAT_CLOSED', 'Chat closed');
      },
    );
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    t.type('One more thing');
    t.button('Send')!.click();
    await until(() => !!t.el.querySelector('.note.closed'), t.tick);
    expect(text(t.el)).toContain('This chat is closed, so no more messages can be sent.');
    expect(t.el.querySelector('textarea')).toBeNull();
  });

  it('follows the server when it says this person cannot reply (can_reply: false), and does not move the read marker', async () => {
    const t = setup(
      () => thread([msg('m1', 'resident', 'Hello po', '2026-11-12T01:00:00Z')], true, null, false),
      () => undefined,
    );
    await until(() => text(t.el).includes('Hello po'), t.tick);
    expect(t.el.querySelector('textarea')).toBeNull();
    expect(text(t.el)).toContain('You can read this chat.');
    expect(t.api.post).not.toHaveBeenCalled();
  });

  it('reads a long chat page by page (has_more), then shows it whole', async () => {
    const t = setup(
      (_p, o) => {
        const after = o?.query?.['after'];
        return after
          ? { ...thread([msg('m2', 'resident', 'Second page', '2026-11-12T01:05:00Z')]), has_more: false }
          : { ...thread([msg('m1', 'resident', 'First page', '2026-11-12T01:00:00Z')]), has_more: true };
      },
      () => undefined,
    );
    await until(() => text(t.el).includes('Second page'), t.tick);
    expect(text(t.el)).toContain('First page');
    expect(t.api.get).toHaveBeenNthCalledWith(2, '/staff/requests/req-1/chat', { query: { after: 'm1' } });
  });

  it("refuses a full ID number with the chat's own words", async () => {
    const t = setup(
      () => thread([]),
      (path) => {
        if (path.endsWith('/read')) return undefined;
        throw new ApiError(400, 'FULL_ID_NOT_ALLOWED', 'Do not enter the full ID number');
      },
    );
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    t.type('Your PhilSys is 1234-5678-9012-3456');
    t.button('Send')!.click();
    await until(() => text(t.el).includes('Do not send a full ID number in the chat.'), t.tick);
  });

  it('loads a photo through a fresh file link, never from a stored one', async () => {
    const keep = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:http://localhost/synthetic-chat-photo'), revokeObjectURL: vi.fn() });
    try {
      const t = setup(
        () => thread([msg('m1', 'resident', '', '2026-11-12T01:00:00Z', { body: null, photo: { file_id: 'f-1', url: '' } })]),
        () => undefined,
      );
      const files = TestBed.inject(FilesApi) as unknown as { bytes: ReturnType<typeof vi.fn> };
      await until(() => !!t.el.querySelector('.thumb img'), t.tick);
      expect(files.bytes).toHaveBeenCalledWith('f-1', expect.any(AbortSignal));
      expect(t.el.querySelector<HTMLImageElement>('.thumb img')!.getAttribute('src')).toBe('blob:http://localhost/synthetic-chat-photo');
    } finally {
      Object.assign(URL, { createObjectURL: keep.create, revokeObjectURL: keep.revoke });
    }
  });
});

describe('the Chat screen of a Sakuna incident report (API builds, 23 Nov 2026)', () => {
  const MDRRMO = 'Municipal Disaster Risk Reduction Management Office';
  const responder: Person = {
    id: 'mdrrmo1',
    name: 'MDRRMO Staff 1',
    role: 'MDRRMO staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond'] } } },
  };
  const reader: Person = {
    ...responder,
    id: 'reader',
    name: 'Synthetic reader',
    tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } },
  };
  const msg = (id: string, from: ChatMessage['from'], body: string, at: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    request_id: 'inc-1',
    from,
    author_label: from === 'staff' ? 'MDRRMO staff' : 'Synthetic Resident',
    body,
    photo: null,
    at,
    client_uuid: null,
    ...extra,
  });
  const thread = (messages: ChatMessage[], opts: { open?: boolean; canReply?: boolean } = {}): StaffChatThread => ({
    request: {
      request_id: 'inc-1',
      reference: 'IR-2026-0001',
      type_name: 'Flooding',
      kind: 'incident',
      status: 'Submitted',
      office_name: MDRRMO,
    },
    state: { open: opts.open ?? true, closes_at: null, closed_reason: opts.open === false ? 'request_closed' : null },
    messages,
    has_more: false,
    resident_read_up_to: null,
    can_reply: opts.canReply ?? true,
  });

  function setup(
    person: Person,
    get: (path: string, opts?: { query?: Record<string, unknown> }) => unknown,
    post: (path: string, body: unknown) => unknown = () => undefined,
    noResident = false,
  ) {
    const api = {
      enabled: true,
      get: vi.fn(async (p: string, o?: { query?: Record<string, unknown> }) => get(p, o)),
      post: vi.fn(async (p: string, b: unknown) => post(p, b)),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
        { provide: AccessService, useValue: { mode: 'api', current: signal(person), signedIn: signal(person), viewingAs: signal(false) } },
        { provide: ApiClient, useValue: api },
        { provide: FilesApi, useValue: { sample: false, bytes: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })) } },
      ],
    });
    const f = TestBed.createComponent(RequestChat);
    f.componentRef.setInput('requestId', 'inc-1');
    f.componentRef.setInput('kind', 'incident');
    f.componentRef.setInput('item', 'Command & response');
    f.componentRef.setInput('noResident', noResident);
    const el = f.nativeElement as HTMLElement;
    const tick = () => f.detectChanges();
    const button = (label: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => text(b) === label);
    const type = (v: string) => {
      const box = el.querySelector<HTMLTextAreaElement>('textarea')!;
      box.value = v;
      box.dispatchEvent(new Event('input'));
      tick();
    };
    return { f, el, tick, button, type, api, chat: f.componentInstance };
  }

  it("reads, marks read and answers under the report's own chat routes, and says it is not an emergency line", async () => {
    const t = setup(
      responder,
      () => thread([msg('m1', 'resident', 'The road near our purok is still flooded (sample).', '2026-11-22T19:00:00Z')]),
      (path, body) => {
        if (path.endsWith('/read')) return undefined;
        const b = body as { client_uuid: string; body: string };
        return msg('m2', 'staff', b.body, '2026-11-22T20:00:00Z', { client_uuid: b.client_uuid });
      },
    );
    await until(() => text(t.el).includes('still flooded'), t.tick);
    expect(t.api.get).toHaveBeenCalledWith('/staff/command-incidents/inc-1/chat', { query: { after: undefined } });
    expect(text(t.el.querySelector('.note.sos'))).toContain('For emergencies call 911.');
    await until(() => t.api.post.mock.calls.length === 1, t.tick);
    expect(t.api.post).toHaveBeenCalledWith('/staff/command-incidents/inc-1/chat/read', { up_to: 'm1' });
    expect(text(t.el)).toContain("A photo here is not added to the report's evidence.");
    expect(text(t.el)).not.toContain('{{');
    t.type('A team will check the area today.');
    t.button('Send')!.click();
    await until(
      () => text(t.el.querySelector('[role=log]')).includes('A team will check the area today.') && !text(t.el).includes('Sending'),
      t.tick,
    );
    expect(t.api.post).toHaveBeenCalledWith('/staff/command-incidents/inc-1/chat/messages', {
      client_uuid: expect.any(String),
      body: 'A team will check the area today.',
    });
    expect(t.api.get.mock.calls.every((c) => (c[0] as string).startsWith('/staff/command-incidents/'))).toBe(true);
    // Polling asks the same route for what is newer.
    await t.chat.poll();
    expect(t.api.get).toHaveBeenLastCalledWith('/staff/command-incidents/inc-1/chat', { query: { after: 'm2' } });
  });

  it('lets a View-only reader read without a message box, naming Respond, and leaves the read marker alone', async () => {
    const t = setup(reader, () => thread([msg('m1', 'resident', 'Hello po', '2026-11-22T19:00:00Z')], { canReply: false }));
    await until(() => text(t.el).includes('Hello po'), t.tick);
    expect(t.el.querySelector('textarea')).toBeNull();
    expect(text(t.el)).toContain('Replying needs the Respond action on Command & response');
    expect(t.api.post).not.toHaveBeenCalled();
  });

  it('shows a short line and no chat for a report with no resident account', async () => {
    const t = setup(responder, () => thread([]), undefined, true);
    t.tick();
    expect(text(t.el)).toContain('There is no resident to chat with');
    expect(t.el.querySelector('textarea')).toBeNull();
    expect(t.el.querySelector('[role=log]')).toBeNull();
    expect(t.api.get).not.toHaveBeenCalled();
  });

  it("reads like the request chat's closed state when the report's chat closed, in the report's own words", async () => {
    let closed = false;
    const t = setup(
      responder,
      () => thread([msg('m1', 'resident', 'Hello po', '2026-11-22T19:00:00Z')], { open: !closed }),
      (path) => {
        if (path.endsWith('/read')) return undefined;
        closed = true;
        throw new ApiError(409, 'CHAT_CLOSED', 'Chat closed');
      },
    );
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    t.type('One more thing');
    t.button('Send')!.click();
    await until(() => !!t.el.querySelector('.note.closed'), t.tick);
    expect(text(t.el.querySelector('.note.closed'))).toContain('The report was closed more than 30 days ago');
    expect(text(t.el)).toContain('This chat is closed, so no more messages can be sent. The report was closed more than 30 days ago.');
    expect(t.el.querySelector('textarea')).toBeNull();
  });

  it("explains the server's refusals in the report's terms", async () => {
    const t = setup(
      responder,
      () => thread([]),
      (path) => {
        if (path.endsWith('/read')) return undefined;
        throw new ApiError(409, 'NO_RESIDENT_ACCOUNT', 'No resident account');
      },
    );
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    expect(text(t.el)).toContain('The resident can write to the office from this report in the app.');
    t.type('Hello');
    t.button('Send')!.click();
    await until(() => text(t.el).includes('This report has no resident account, so there is no one to send a message to.'), t.tick);
  });
});

/**
 * The sample conversations are told in Manila days: "yesterday" and "a few minutes ago" stay on their Manila day at any
 * hour, so the day separators read the same whenever the suite runs (the Manila date turns at 16:00 UTC).
 */
describe('the sample chat keeps its Manila days at any hour', () => {
  const CLOCKS = [
    '2026-11-17T00:00:00Z',
    '2026-11-17T15:59:00Z',
    '2026-11-17T16:00:00Z',
    '2026-11-17T16:01:00Z',
    '2026-11-17T16:30:00Z',
    '2026-11-17T17:39:00Z',
    '2026-11-17T23:59:00Z',
  ];
  for (const iso of CLOCKS) {
    it('at ' + iso + ': TUL-2026-0236 reads two days ago, Yesterday, Today, in order and never in the future', () => {
      const now = Date.parse(iso);
      const msgs = sampleChats(now).threads['tulong/TUL-2026-0236'].messages;
      const labels = [...new Set(msgs.map((m) => dayLabel(chatDay(m.at), new Date(now))))];
      expect(labels).toHaveLength(3);
      expect(labels.slice(1)).toEqual(['Yesterday', 'Today']);
      const times = msgs.map((m) => Date.parse(m.at));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(Math.max(...times)).toBeLessThanOrEqual(now);
    });
    it('at ' + iso + ': the chats keep their newest-first order, each last message at its own time', () => {
      // At the very millisecond of Manila midnight today has no room yet: the recent messages share that instant.
      const now = Date.parse(iso) + (iso.endsWith('T16:00:00Z') ? 1000 : 0);
      const last = Object.values(sampleChats(now).threads).map((t) => ({ ref: t.ref, at: Date.parse(t.messages.at(-1)!.at) }));
      expect(last.sort((a, b) => b.at - a.at).map((x) => x.ref)).toEqual([
        'TUL-2026-0236',
        'TUL-2026-0241',
        'DOK-2026-1188',
        'DOK-2026-1192',
        'TUL-2026-0231',
        'TUL-2026-0198',
      ]);
      expect(new Set(last.map((x) => x.at)).size).toBe(last.length);
    });
  }
});

describe('the Chat tab groups the sample by Manila day whatever the clock says', () => {
  for (const iso of ['2026-11-17T15:59:00Z', '2026-11-17T16:01:00Z', '2026-11-17T23:59:00Z']) {
    it('at ' + iso + ": Yesterday, then Today, with Read on the office's last message", async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(iso));
      try {
        const t = await local('mswdo2', '/requests/tulong/TUL-2026-0236?panel=chat');
        const days = Array.from(t.log()!.querySelectorAll('.day')).map(text);
        expect(days.slice(-2)).toEqual(['Yesterday', 'Today']);
        expect(Array.from(t.log()!.querySelectorAll('.meta b')).map(text)).toEqual(['Read']);
      } finally {
        vi.useRealTimers();
        localStorage.clear();
        sessionStorage.clear();
      }
    });
  }
});
