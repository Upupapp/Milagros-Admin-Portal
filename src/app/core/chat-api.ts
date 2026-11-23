import { Injectable, Injector, inject } from '@angular/core';
import { AccessService, canOpenSub, canReadIncidentChat } from './access';
import { ApiClient } from './api-client';
import { CHAT_QUEUES, ChatMessage, ChatPost, ChatSettings, INCIDENT_KIND, QuickReply, QuickReplyList, StaffChatList, StaffChatRow, StaffChatThread, isChatKind } from './chat';
import { ChatSample } from './chat-sample';

/** The body of `PUT /staff/chat-settings`: the settings as read, with the version they were read at. */
export interface SettingsWrite {
  office: string;
  auto_reply: { enabled: boolean; message: string; hours: ChatSettings['auto_reply']['hours'] };
}

/**
 * Request chat for the staff side. API builds call the backend through `core/api-client.ts` (the BE-10 contract,
 * `/api/v1/staff/...`); the sample-data build answers from {@link ChatSample}, with the same shapes and refusals.
 * Nothing here decides access: the server refuses what the person may not do, and the pages only hide what they
 * cannot open. An incident report's chat (`kind` `incident`, owner 23 Nov 2026) is the same chat under
 * `/staff/command-incidents/:id/chat`; it exists in API builds only.
 */
@Injectable({ providedIn: 'root' })
export class RequestChats {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly injector = inject(Injector);
  /** True in an API build: every chat call goes to the server. */
  readonly live = this.access.mode === 'api';
  private get sample() {
    return this.injector.get(ChatSample);
  }
  private id(id: string) {
    return encodeURIComponent(id);
  }

  /** The chat's own path: a request's, or an incident report's (`kind` `incident`). */
  private chatPath(id: string, kind?: string) {
    return (kind === INCIDENT_KIND ? '/staff/command-incidents/' : '/staff/requests/') + this.id(id) + '/chat';
  }

  /**
   * A row this portal can open: a Dokyu or Tulong request in a queue the person opens, or (API builds, Command & response
   * readers) an incident report.
   */
  private opens(r: StaffChatRow): boolean {
    if (isChatKind(r.kind)) return canOpenSub(this.access.current(), r.kind, CHAT_QUEUES[r.kind]);
    return r.kind === INCIDENT_KIND && this.live && canReadIncidentChat(this.access.current());
  }

  /**
   * The chats the person can open, newest first. A row of a kind this portal cannot open (a later kind, or an incident
   * chat for someone who does not read Command & response) is left out, with its unread messages, so no row is a dead link.
   */
  async list(filter: 'all' | 'unread' = 'all', opts: { kind?: string; office?: string } = {}): Promise<StaffChatList> {
    if (!this.live) return this.sample.list(filter);
    const r = await this.api.get<StaffChatList>('/staff/request-chats', { query: { filter, kind: opts.kind, office: opts.office } });
    const items = r.items ?? [];
    const kept = items.filter((x) => this.opens(x));
    if (kept.length === items.length) return r;
    const dropped = items.filter((x) => !kept.includes(x)).reduce((n, x) => n + (x.unread_count || 0), 0);
    return { items: kept, unread_total: Math.max(0, (r.unread_total ?? 0) - dropped) };
  }

  /**
   * The whole conversation, or only what came after `after` (a message id). The server sends 500 at a time (`has_more`).
   * `kind` `incident` reads an incident report's chat (the sample-data build has none).
   */
  async thread(id: string, after?: string | null, kind?: string): Promise<StaffChatThread> {
    if (!this.live) return this.sample.thread(id, after);
    const get = (from: string | null | undefined) => this.api.get<StaffChatThread>(this.chatPath(id, kind), { query: { after: from ?? undefined } });
    const first = await get(after);
    let t = first;
    // A long chat comes in pages; a few at most, so a broken server cannot keep the page asking.
    for (let n = 0; t.has_more && t.messages.length && n < 10; n++) {
      t = await get(t.messages[t.messages.length - 1].id);
      first.messages = [...first.messages, ...t.messages];
      first.state = t.state;
      first.resident_read_up_to = t.resident_read_up_to;
    }
    return { ...first, has_more: false };
  }

  /** Sends one message. The same `client_uuid` again returns the same message, never a second one. */
  async send(id: string, post: ChatPost, kind?: string): Promise<ChatMessage> {
    if (!this.live) return this.sample.send(id, post);
    return this.api.post<ChatMessage>(this.chatPath(id, kind) + '/messages', post);
  }

  async read(id: string, upTo: string, kind?: string): Promise<void> {
    if (!this.live) return this.sample.read(id, upTo);
    await this.api.post<void>(this.chatPath(id, kind) + '/read', { up_to: upTo });
  }

  async quickReplies(office: string): Promise<QuickReplyList> {
    if (!this.live) return this.sample.quickReplies(office);
    return this.api.get<QuickReplyList>('/staff/chat-quick-replies', { query: { office } });
  }

  async addQuickReply(office: string, title: string, body: string): Promise<QuickReply> {
    if (!this.live) return this.sample.addQuickReply(office, title, body);
    return this.api.post<QuickReply>('/staff/chat-quick-replies', { office, title, body });
  }

  async editQuickReply(id: string, change: { title?: string; body?: string; expected_version: number }): Promise<QuickReply> {
    if (!this.live) return this.sample.editQuickReply(id, change);
    return this.api.patch<QuickReply>('/staff/chat-quick-replies/' + this.id(id), change);
  }

  async deleteQuickReply(id: string, expectedVersion: number): Promise<void> {
    if (!this.live) return this.sample.deleteQuickReply(id, expectedVersion);
    await this.api.delete<void>('/staff/chat-quick-replies/' + this.id(id), { query: { expected_version: expectedVersion } });
  }

  async settings(office: string): Promise<ChatSettings> {
    if (!this.live) return this.sample.settings(office);
    return this.api.get<ChatSettings>('/staff/chat-settings', { query: { office } });
  }

  /** `PUT /staff/chat-settings` with the settings and the version they were read at. Saving clears the sample flag. */
  async saveSettings(s: SettingsWrite, expectedVersion: number): Promise<ChatSettings> {
    if (!this.live) return this.sample.saveSettings(s, expectedVersion);
    return this.api.put<ChatSettings>('/staff/chat-settings', { office: s.office, auto_reply: { ...s.auto_reply, sample: false }, expected_version: expectedVersion });
  }

  /**
   * The offices whose chat tools this person may change. API builds ask the server (`GET /staff/chat-quick-replies`
   * without an office lists every office whose chats the person reads, each with `can_edit`).
   */
  async offices(): Promise<string[]> {
    if (!this.live) return this.sample.offices();
    const r = await this.api.get<QuickReplyList>('/staff/chat-quick-replies');
    return (r.offices ?? []).filter((o) => o.can_edit).map((o) => o.office).sort();
  }
}
