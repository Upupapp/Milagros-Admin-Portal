import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient } from '../../core/api-client';
import { StaffChatThread } from '../../core/chat';
import { CommandApi, CommandBundle, CommandCase } from '../../core/command-api';
import { FilesApi } from '../../core/files-api';
import { LiveCommandPage } from './command-live';
import { until } from '../../../testing/until';

/** Incident report chat (owner, 23 Nov 2026): the report's Chat screen in Command & response, API builds. */

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const MDRRMO = 'Municipal Disaster Risk Reduction Management Office';
const files = { count: 1, per_file_bytes: 1, total_bytes: 1, mimes: ['image/jpeg'] };
const context = {
  person_id: 'staff',
  offices: [{ id: 'office', name: MDRRMO }],
  barangays: [{ id: 'b1', name: 'Matanglad' }],
  event_ids: null,
  server_time: '2026-11-23T00:00:00Z',
  media: {
    citizen: files,
    staff: files,
    video: { max_seconds: 1, max_pixels: 1, codec: 'h264', decoder: 'sample' },
    originals: 'private',
    malware_scan: 'sample',
  },
};
const location = { mode: 'manual', description: 'Sample reported area', lat: null, lng: null, accuracy_m: null, observed_at: null };
const fields = {
  type: 'flood',
  title: 'Sample flooded road',
  reported_urgency: 'high',
  description: 'Sample',
  people: null,
  households: null,
  location,
  relation: { kind: 'none', reported_id: '', source: '' },
  evidence_ids: [],
};
const report = (owner: string | null): CommandCase =>
  ({
    id: 'inc-1',
    version: 1,
    created_at: '2026-11-22T19:00:00Z',
    updated_at: '2026-11-22T19:00:00Z',
    incident_id: 'inc-1',
    ref: 'IR-2026-0001',
    owner_user_id: owner,
    office_id: 'office',
    barangay_id: 'b1',
    barangay: 'Matanglad',
    event_id: null,
    intake: fields,
    assessment: fields,
    reporter: 'Synthetic reporter',
    intake_source: owner ? 'citizen' : 'hotline',
    phase: 'received',
    legacy_origin: null,
    content_revision: 1,
    verified_revision: null,
    triage: null,
    response_revision: 0,
    receiving_status: 'not_requested',
    evacuees_transported: false,
    closure: null,
    active_assignment_id: null,
    response_evidence_ids: [],
    public_updates: [],
  }) as unknown as CommandCase;
const thread: StaffChatThread = {
  request: {
    request_id: 'inc-1',
    reference: 'IR-2026-0001',
    type_name: 'Flooding',
    kind: 'incident',
    status: 'Submitted',
    office_name: MDRRMO,
  },
  state: { open: true, closes_at: null, closed_reason: null },
  has_more: false,
  resident_read_up_to: null,
  can_reply: true,
  messages: [
    {
      id: 'm1',
      request_id: 'inc-1',
      from: 'resident',
      author_label: 'Synthetic Resident',
      body: 'The road near our purok is still flooded (sample).',
      photo: null,
      at: '2026-11-22T19:00:00Z',
      client_uuid: null,
    },
  ],
};

function open(owner: string | null, actions = ['View', 'Respond']) {
  localStorage.clear();
  const person: Person = {
    id: 'staff',
    name: 'MDRRMO Staff 1',
    role: 'MDRRMO staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['incident-reports', 'command-and-response'], items: { 'Command & response': actions } } },
  };
  const current = signal(person);
  const command = {
    context: vi.fn().mockResolvedValue(context),
    events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    get: vi
      .fn()
      .mockResolvedValue({ incident: report(owner), evidence: [], evidence_digest: 'd', dependencies: {} } as unknown as CommandBundle),
    history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    assignments: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    getHandoff: vi.fn().mockResolvedValue(null),
  };
  const api = { enabled: true, get: vi.fn(async () => structuredClone(thread)), post: vi.fn(async () => undefined) };
  TestBed.configureTestingModule({
    imports: [LiveCommandPage],
    providers: [
      provideRouter([]),
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
      { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
      { provide: CommandApi, useValue: command },
      { provide: ApiClient, useValue: api },
      { provide: FilesApi, useValue: { sample: false, bytes: vi.fn() } },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'chat' } }, paramMap: of(convertToParamMap({ id: 'inc-1' })) } },
    ],
  });
  const fixture = TestBed.createComponent(LiveCommandPage);
  return { fixture, el: fixture.nativeElement as HTMLElement, tick: () => fixture.detectChanges(), command, api };
}

describe("an incident report's Chat screen in Command & response", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("shows the resident's chat beside the selected report, marked as its own screen, without the workflow's history", async () => {
    const t = open('resident-user');
    await until(() => text(t.el).includes('still flooded'), t.tick);
    expect(t.api.get).toHaveBeenCalledWith('/staff/command-incidents/inc-1/chat', { query: { after: undefined } });
    // Redesign A (16 Dec 2026): Chat is a button in the header, marked while open; the steps list makes way for it.
    const chat = t.el.querySelector('.pagehead .phact a.on')!;
    expect(text(chat)).toBe('Chat');
    expect(chat.getAttribute('href')).toBe('/sakuna/command-and-response/chat/inc-1');
    expect(t.el.querySelector('ol.csteps')).toBeNull();
    expect(text(t.el.querySelector('.pagehead .csub'))).toContain('IR-2026-0001');
    expect(t.el.querySelector('aside.bpanel[aria-label="Selected report"]')).not.toBeNull();
    expect(text(t.el)).toContain('For emergencies call 911.');
    expect(t.el.querySelector('app-request-chat textarea')).not.toBeNull();
    // The chat screen is the chat: no evidence, timeline or history cards, and they are not read.
    expect(text(t.el)).not.toContain('Evidence and timeline');
    expect(t.command.history).not.toHaveBeenCalled();
  });

  it('says there is no resident to chat with on a report staff filed, with no message box', async () => {
    const t = open(null);
    await until(() => text(t.el).includes('There is no resident to chat with'), t.tick);
    expect(t.el.querySelector('app-request-chat textarea')).toBeNull();
    expect(t.api.get).not.toHaveBeenCalled();
  });
});
