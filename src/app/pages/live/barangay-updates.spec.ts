import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { BarangayUpdate, BarangayUpdateDetail, BarangayUpdatesApi } from '../../core/barangay-updates-api';
import { BarangayIds } from '../../core/incident-register-api';
import { ResidentsApi } from '../../core/residents-api';
import { WhoCanApi } from '../../core/who-can';
import { BarangayUpdateForm } from './barangay-update-form';
import { LiveBarangayUpdatePage } from './barangay-update-page';
import { LiveBarangayUpdates } from './barangay-updates';
import { LiveResidentPage } from './resident-page';

/** Synthetic people and records only. */
const sender: Person = {
  id: 'syn-sender',
  name: 'Synthetic barangay secretary',
  role: 'Barangay Secretary',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { residents: { subs: ['barangay-updates'], items: { 'Barangay updates': ['View', 'Submit barangay updates'] } } },
};
const viewer: Person = {
  ...sender,
  id: 'syn-viewer',
  tabs: { residents: { subs: ['barangay-updates'], items: { 'Barangay updates': ['View'] } } },
};

const update = (over: Partial<BarangayUpdate> = {}): BarangayUpdate => ({
  id: 'u-1',
  version: 1,
  kind: 'died',
  status: 'Pending Review',
  barangay_id: 'id-tawad',
  barangay: 'Tawad',
  event_on: '2026-11-18',
  person: { kind: 'member', id: 'm-1', name: 'Synthetic Member One' },
  family_id: null,
  child: null,
  moved_to: null,
  arrival: null,
  proof_kind: 'death_certificate',
  supporting_kind: null,
  proof_file_ids: ['f-1'],
  note: '',
  submitted_by_name: 'Synthetic barangay secretary',
  submitted_at: '2026-11-19T01:00:00Z',
  reviewed_by_name: null,
  reviewed_at: null,
  decision_reason: null,
  effect: null,
  can_decide: true,
  ...over,
});
const detail = (over: Partial<BarangayUpdateDetail> = {}): BarangayUpdateDetail => ({
  ...update(),
  subject: {
    person: {
      kind: 'member',
      id: 'm-1',
      name: 'Synthetic Member One',
      family_id: 'fam-1',
      family_name: 'Sintetiko',
      birthdate: '1950-01-01',
      deceased_on: null,
      moved_out_on: null,
      barangay: 'Tawad',
      sex: 'Male',
      moved_to: null,
    },
    family: null,
  },
  proof: [{ id: 'f-1', name: 'synthetic-certificate.pdf', mime: 'application/pdf', size: 2048 }],
  ...over,
});
const COUNTS = { all: 4, born: 1, died: 2, moved_in: 0, moved_out: 1 };

function providers(me: Person, api: Partial<Record<keyof BarangayUpdatesApi, unknown>>, extra: unknown[] = []) {
  return [
    provideRouter([]),
    { provide: AccessService, useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL') } },
    { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
    { provide: BarangayUpdatesApi, useValue: api },
    {
      provide: BarangayIds,
      useValue: {
        byName: () =>
          Promise.resolve(
            new Map([
              ['Tawad', 'id-tawad'],
              ['Bacolod', 'id-bacolod'],
            ]),
          ),
      },
    },
    ...extra,
  ];
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');
const button = (el: HTMLElement, label: string) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === label);

const registrar: Person = {
  ...sender,
  id: 'syn-registrar',
  role: 'Municipal Civil Registrar',
  tabs: { residents: { subs: ['barangay-updates'], items: { 'Barangay updates': ['View', 'Approve births and deaths'] } } },
};
const baby = () =>
  update({
    id: 'u-2',
    kind: 'born',
    person: null,
    child: { full_name: 'Synthetic Baby', sex: 'Female', relationship_to_head: 'Daughter' },
    status: 'Approved',
    submitted_at: '2026-11-17T01:00:00Z',
    can_decide: false,
  });
const twoRows = () => ({ items: [update(), baby()], next_cursor: null, counts: COUNTS });
const rows = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('.timeline .row'));
const inPanel = (el: HTMLElement) => el.querySelector<HTMLElement>('.split-panel');

describe('Barangay updates list', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the kind tiles with counts and the rows by day, opens the first in the panel, and sends the filters', async () => {
    const list = vi.fn().mockResolvedValue(twoRows());
    const get = vi.fn().mockResolvedValue(detail({ can_decide: false }));
    TestBed.configureTestingModule({ providers: providers(sender, { list, get }) });
    const f = TestBed.createComponent(LiveBarangayUpdates);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => rows(el).length === 2 && !!inPanel(el)?.querySelector('h2'),
      () => f.detectChanges(),
    );
    expect(
      Array.from(el.querySelectorAll('.kind')).map(
        (b) => b.querySelector('b')!.textContent!.trim() + ' ' + b.querySelector('.klabel')!.textContent!.trim(),
      ),
    ).toEqual(['1 Born', '2 Died', '0 Moved in', '1 Moved out']);
    expect(text(el.querySelector('.count')!)).toBe('4 updates');
    expect(Array.from(el.querySelectorAll('.day')).map((d) => d.textContent!.trim())).toEqual(['19 Nov 2026', '17 Nov 2026']);
    expect(text(rows(el)[0])).toContain('Death · Synthetic Member One');
    expect(text(rows(el)[0])).toContain('Brgy. Tawad · sent by Synthetic barangay secretary');
    expect(rows(el)[0].querySelector('.pill')!.className).toContain('tone-gold');
    expect(text(rows(el)[1])).toContain('Birth · Synthetic Baby');
    // The first update opens in the panel, with a way to its full page.
    expect(rows(el)[0].getAttribute('aria-pressed')).toBe('true');
    expect(get).toHaveBeenCalledWith('u-1');
    expect(text(inPanel(el)!.querySelector('h2')!)).toBe('Death · Synthetic Member One');
    const full = Array.from(inPanel(el)!.querySelectorAll('a')).find((a) => a.textContent!.trim() === 'Open the full page')!;
    expect(full.getAttribute('href')).toBe('/residents/barangay-updates/u-1');
    // The sender holds no approve action: no strip, and the panel offers no decision.
    expect(el.querySelector('.waiting')).toBeNull();
    expect(button(inPanel(el)!, 'Approve')).toBeUndefined();
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenLastCalledWith({ status: undefined, kind: undefined, barangay_id: undefined, cursor: null, limit: 20 });

    el.querySelectorAll<HTMLButtonElement>('.kind')[1].click();
    await until(
      () => list.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(list.mock.calls[1][0]).toMatchObject({ kind: 'died' });
    expect(el.querySelectorAll('.kind')[1].getAttribute('aria-pressed')).toBe('true');
    const seg = Array.from(el.querySelectorAll<HTMLButtonElement>('.seg button'));
    expect(seg.map((b) => b.textContent!.trim())).toEqual(['All', 'Pending Review', 'Approved', 'Rejected']);
    seg[3].click();
    await until(
      () => list.mock.calls.length === 3,
      () => f.detectChanges(),
    );
    expect(list.mock.calls[2][0]).toMatchObject({ kind: 'died', status: 'Rejected' });
    (TestBed.inject(AccessService).scopeFilter as ReturnType<typeof signal<string>>).set('Tawad');
    await until(
      () => list.mock.calls.length === 4,
      () => f.detectChanges(),
    );
    expect(list.mock.calls[3][0]).toMatchObject({ barangay_id: 'id-tawad' });
  });

  it('offers Send an update only with Submit barangay updates', async () => {
    const list = vi
      .fn()
      .mockResolvedValue({ items: [], next_cursor: null, counts: { all: 0, born: 0, died: 0, moved_in: 0, moved_out: 0 } });
    TestBed.configureTestingModule({ providers: providers(viewer, { list }) });
    const f = TestBed.createComponent(LiveBarangayUpdates);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => text(el).includes('No barangay updates yet.'),
      () => f.detectChanges(),
    );
    expect(button(el, 'Send an update')).toBeUndefined();
    expect(inPanel(el)).toBeNull();
  });

  it('28 Dec 2026: after sending, the update itself is open and names who approves it; the page says who does what', async () => {
    const list = vi.fn().mockResolvedValue(twoRows()),
      get = vi.fn().mockResolvedValue(detail({ can_decide: false })),
      ana = { name: 'Synthetic Registrar', role: 'Municipal Civil Registrar', super_admin: false, barangays: null },
      record = vi.fn().mockResolvedValue({
        waiting: true,
        mine: true,
        needs: { item: 'Barangay updates', action: 'Approve births and deaths' },
        people: [ana],
        total: 1,
      }),
      rights = vi.fn(async (_tab: string, _item: string, actions: string[]) =>
        actions.map((action) => ({ action, people: [ana], total: 1 })),
      );
    TestBed.configureTestingModule({
      providers: providers(sender, { list, get }, [{ provide: WhoCanApi, useValue: { enabled: true, record, rights } }]),
    });
    const f = TestBed.createComponent(LiveBarangayUpdates),
      el = f.nativeElement as HTMLElement,
      look = () => f.detectChanges();
    await until(() => rows(el).length === 2 && !!el.querySelector('.whodoes .right'), look);
    // The short list leaves room below it: who can do what fills it.
    expect(text(el.querySelector('.whodoes')!)).toContain('Who does what');
    expect(text(el.querySelector('.whodoes')!)).toContain('Synthetic Registrar');
    f.componentInstance.sent(update());
    await until(() => text(inPanel(el) ?? el).includes('You sent this update'), look);
    expect(text(el.querySelector('.did-note')!)).toContain(
      'Death update sent for Barangay Tawad. Somebody else has to approve it now. It is open below, with who can do that.',
    );
    expect(rows(el)[0].getAttribute('aria-pressed')).toBe('true');
    expect(record).toHaveBeenCalledWith('barangay-update', 'u-1');
    expect(text(inPanel(el)!)).toContain(
      'You sent this update, so somebody else has to approve it. Who can approve or reject it: Synthetic Registrar (Municipal Civil Registrar).',
    );
  });

  it('28 Dec 2026: with a longer list "Who does what" stands under the chosen update instead, and only once', async () => {
    const items = [update(), baby(), ...['u-3', 'u-4', 'u-5', 'u-6', 'u-7'].map((id) => update({ id }))],
      list = vi.fn().mockResolvedValue({ items, next_cursor: null, counts: COUNTS }),
      get = vi.fn().mockResolvedValue(detail({ can_decide: false }));
    TestBed.configureTestingModule({ providers: providers(sender, { list, get }) });
    const f = TestBed.createComponent(LiveBarangayUpdates),
      el = f.nativeElement as HTMLElement,
      look = () => f.detectChanges();
    await until(() => rows(el).length === 7 && !!inPanel(el), look);
    expect(el.querySelectorAll('.whodoes')).toHaveLength(1);
    expect(el.querySelector('.split-side > .whodoes')).not.toBeNull();
    expect(el.querySelector('.split-list .whodoes')).toBeNull();
  });

  it('a decider sees what waits for them at the top; Decide opens it in the panel, decision first', async () => {
    const list = vi.fn().mockImplementation((q: { status?: string; limit?: number }) =>
      Promise.resolve(
        q.status === 'Pending Review' && q.limit === 50
          ? {
              items: [update(), update({ id: 'u-3', kind: 'moved_in', person: null, can_decide: false })],
              next_cursor: null,
              counts: COUNTS,
            }
          : { items: [baby(), update()], next_cursor: null, counts: COUNTS },
      ),
    );
    const get = vi
      .fn()
      .mockImplementation((id: string) =>
        Promise.resolve(id === 'u-2' ? detail({ ...baby(), subject: { person: null, family: null } }) : detail()),
      );
    const decide = vi
      .fn()
      .mockResolvedValue(update({ status: 'Approved', version: 2, can_decide: false, effect: 'Marked as deceased on 18 Nov 2026.' }));
    TestBed.configureTestingModule({ providers: providers(registrar, { list, get, decide }) });
    const f = TestBed.createComponent(LiveBarangayUpdates);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => rows(el).length === 2 && !!el.querySelector('.waiting') && !!inPanel(el)?.querySelector('h2'),
      () => f.detectChanges(),
    );
    // Only the updates the server lets this person decide are in the strip.
    const strip = el.querySelector<HTMLElement>('.waiting')!;
    expect(strip.querySelectorAll('li').length).toBe(1);
    expect(text(strip)).toContain('Waiting for your decision');
    expect(text(strip)).toContain('Death · Synthetic Member One · Brgy. Tawad · 19 Nov 2026');
    // The first row (a birth already approved) is in the panel, with nothing to decide.
    expect(text(inPanel(el)!.querySelector('h2')!)).toBe('Birth · Synthetic Baby');
    expect(button(inPanel(el)!, 'Approve')).toBeUndefined();

    button(strip, 'Decide')!.click();
    await until(
      () =>
        !!inPanel(el) &&
        text(inPanel(el)!.querySelector('h2') ?? el).includes('Death · Synthetic Member One') &&
        !!button(inPanel(el)!, 'Approve'),
      () => f.detectChanges(),
    );
    expect(get).toHaveBeenLastCalledWith('u-1');
    expect(rows(el)[1].getAttribute('aria-pressed')).toBe('true');
    const panel = inPanel(el)!;
    // Reason, Approve and Reject come before the details.
    expect(
      panel.querySelector('textarea')!.compareDocumentPosition(panel.querySelector('dl')!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(button(panel, 'Reject')!.disabled).toBe(true);
    button(panel, 'Approve')!.click();
    f.detectChanges();
    const calls = list.mock.calls.length;
    Array.from(el.querySelectorAll<HTMLButtonElement>('app-confirm-dialog button'))
      .find((b) => b.textContent!.trim() === 'Approve')!
      .click();
    await until(
      () => text(el).includes('Approved. Marked as deceased on 18 Nov 2026.') && list.mock.calls.length >= calls + 2,
      () => f.detectChanges(),
    );
    expect(decide).toHaveBeenCalledWith('u-1', { expected_version: 1, decision: 'approve' });
    // The list and the strip read again; the panel keeps the update.
    expect(
      list.mock.calls
        .slice(calls)
        .map((c) => c[0].limit)
        .sort(),
    ).toEqual([20, 50]);
    expect(rows(el)[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('choosing another row shows it in the panel', async () => {
    const list = vi.fn().mockResolvedValue(twoRows());
    const get = vi
      .fn()
      .mockImplementation((id: string) =>
        Promise.resolve(id === 'u-2' ? detail({ ...baby(), subject: { person: null, family: null } }) : detail({ can_decide: false })),
      );
    TestBed.configureTestingModule({ providers: providers(viewer, { list, get }) });
    const f = TestBed.createComponent(LiveBarangayUpdates);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => rows(el).length === 2 && !!inPanel(el)?.querySelector('h2'),
      () => f.detectChanges(),
    );
    rows(el)[1].click();
    await until(
      () => text(inPanel(el)!.querySelector('h2') ?? el).includes('Birth · Synthetic Baby'),
      () => f.detectChanges(),
    );
    expect(rows(el)[1].getAttribute('aria-pressed')).toBe('true');
    expect(rows(el)[0].getAttribute('aria-pressed')).toBe('false');
    expect(button(inPanel(el)!, 'Approve')).toBeUndefined();
  });
});

describe('Send an update', () => {
  afterEach(() => vi.restoreAllMocks());

  async function form(api: Record<string, unknown>) {
    TestBed.configureTestingModule({ providers: providers(sender, api) });
    const f = TestBed.createComponent(BarangayUpdateForm);
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement };
  }
  const pdf = (n: string) => new File(['SYNTHETIC'], n, { type: 'application/pdf' });

  it('a death: the only barangay is chosen, the person is picked, and the death certificate rule holds', async () => {
    const people = vi.fn().mockResolvedValue({
      items: [
        {
          kind: 'member',
          id: 'm-1',
          name: 'Synthetic Member One',
          family_id: 'fam-1',
          family_name: 'Sintetiko',
          birthdate: null,
          deceased_on: null,
          moved_out_on: null,
        },
      ],
    });
    const upload = vi
      .fn()
      .mockImplementation((file: File) =>
        Promise.resolve({ id: 'f-' + file.name, original_name: file.name, mime: file.type, size: file.size }),
      );
    const submit = vi.fn().mockResolvedValue(update());
    const { f, c, el } = await form({ people, upload, submit });
    expect(c.barangay()).toBe('Tawad');
    expect(text(el)).toContain(
      'A death needs proof: the registered death certificate, or a barangay certification of death with a medical certificate of death or a burial permit.',
    );
    c.eventOn.set('2026-11-18');
    c.q.set('member');
    await c.find();
    expect(people).toHaveBeenCalledWith('id-tawad', 'member');
    c.person.set(c.found()[0]);
    c.proofKind.set('death_certificate');
    f.detectChanges();
    expect(c.missing()).toBe('Still needed: the death certificate file.');
    await c.add({ target: { files: [pdf('cert.pdf')], value: '' } } as unknown as Event);
    expect(c.missing()).toBe('');
    const sent = vi.fn();
    c.sent.subscribe(sent);
    await c.send();
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'died',
        barangay_id: 'id-tawad',
        event_on: '2026-11-18',
        person: { kind: 'member', id: 'm-1' },
        proof_kind: 'death_certificate',
        proof_file_ids: ['f-cert.pdf'],
      }),
    );
    expect(submit.mock.calls[0][0].client_uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(submit.mock.calls[0][0]).not.toHaveProperty('supporting_kind');
    expect(sent).toHaveBeenCalledWith(update());
  });

  it('28 Dec 2026: a name nobody has is said, for a person and for a family; a full list asks for more of the name', async () => {
    const people = vi.fn().mockResolvedValue({ items: [] }),
      families = vi.fn().mockResolvedValue({ items: [] });
    const { f, c, el } = await form({ people, families });
    expect(text(el)).not.toContain('No one named');
    c.q.set('Nobody ');
    await c.find();
    f.detectChanges();
    expect(text(el)).toContain('No one named “Nobody” is on Tawad’s resident list. Check the spelling, or the barangay above.');
    // Typing goes on: nothing is claimed about a name that wasn't looked up yet.
    c.q.set('Nobody el');
    f.detectChanges();
    expect(text(el)).not.toContain('No one named');
    people.mockResolvedValue({
      items: Array.from({ length: 20 }, (_, i) => ({
        kind: 'member',
        id: 'm' + i,
        name: 'Synthetic ' + i,
        family_name: null,
        birthdate: null,
      })),
    });
    c.q.set('Synthetic');
    await c.find();
    f.detectChanges();
    expect(text(el)).toContain('These are the first 20. Type more of the name to find the others.');
    c.setKind('born');
    c.q.set('Nobody');
    await c.find();
    f.detectChanges();
    expect(text(el)).toContain('No family named “Nobody” is on Tawad’s list.');
  });

  it('a barangay certification of death needs the supporting document and both files', async () => {
    const upload = vi
      .fn()
      .mockImplementation((file: File) =>
        Promise.resolve({ id: 'f-' + file.name, original_name: file.name, mime: file.type, size: file.size }),
      );
    const submit = vi
      .fn()
      .mockRejectedValue(
        new ApiError(400, 'PROOF_REQUIRED', 'Attach both the barangay certification of death and the supporting document.'),
      );
    const { f, c, el } = await form({ upload, submit, people: vi.fn() });
    c.eventOn.set('2026-11-18');
    c.person.set({
      kind: 'individual',
      id: 'acct-1',
      name: 'Synthetic Resident',
      family_id: null,
      family_name: null,
      birthdate: null,
      deceased_on: null,
      moved_out_on: null,
    });
    c.proofKind.set('barangay_certification');
    f.detectChanges();
    expect(text(el)).toContain('Supporting document');
    expect(c.missing()).toBe('Still needed: the supporting document, both files (the barangay certification and the supporting document).');
    c.supporting.set('burial_permit');
    await c.add({ target: { files: [pdf('brgy.pdf')], value: '' } } as unknown as Event);
    expect(c.missing()).toBe('Still needed: both files (the barangay certification and the supporting document).');
    await c.add({ target: { files: [pdf('permit.pdf')], value: '' } } as unknown as Event);
    expect(c.missing()).toBe('');
    await c.send();
    f.detectChanges();
    expect(submit.mock.calls[0][0]).toMatchObject({
      person: { kind: 'individual', id: 'acct-1' },
      proof_kind: 'barangay_certification',
      supporting_kind: 'burial_permit',
      proof_file_ids: ['f-brgy.pdf', 'f-permit.pdf'],
    });
    expect(el.querySelector('[role=alert]')!.textContent).toContain(
      'Attach both the barangay certification of death and the supporting document.',
    );
  });

  it('a birth: the family, the child and the optional place in the family', async () => {
    const families = vi
      .fn()
      .mockResolvedValue({ items: [{ id: 'fam-1', family_name: 'Sintetiko', head_name: 'Synthetic Head', members: 3 }] });
    const submit = vi.fn().mockResolvedValue(update({ kind: 'born' }));
    const { f, c, el } = await form({ families, submit });
    c.setKind('born');
    f.detectChanges();
    expect(text(el)).toContain('Family the child joins');
    expect(text(el)).not.toContain('A death needs proof');
    c.q.set('sin');
    await c.find();
    expect(families).toHaveBeenCalledWith('id-tawad', 'sin');
    c.family.set(c.families()[0]);
    c.eventOn.set('2026-11-17');
    c.childName.set('Synthetic Baby');
    expect(c.missing()).toBe("Still needed: the child's sex.");
    c.childSex.set('Female');
    c.relationship.set('Grandchild');
    await c.send();
    expect(submit.mock.calls[0][0]).toMatchObject({
      kind: 'born',
      family_id: 'fam-1',
      event_on: '2026-11-17',
      child: { full_name: 'Synthetic Baby', sex: 'Female', relationship_to_head: 'Grandchild' },
    });
    expect(submit.mock.calls[0][0]).not.toHaveProperty('person');
    expect(submit.mock.calls[0][0]).not.toHaveProperty('proof_kind');
  });

  it('a move out: the person and where they moved to; a person already moved out is flagged', async () => {
    const submit = vi.fn().mockRejectedValue(new ApiError(409, 'ALREADY_RECORDED', 'Synthetic Resident is already recorded as moved out.'));
    const { f, c, el } = await form({ submit, people: vi.fn() });
    c.setKind('moved_out');
    c.eventOn.set('2026-11-10');
    c.person.set({
      kind: 'individual',
      id: 'acct-1',
      name: 'Synthetic Resident',
      family_id: null,
      family_name: null,
      birthdate: null,
      deceased_on: null,
      moved_out_on: '2026-10-01',
    });
    f.detectChanges();
    expect(text(el)).toContain('Already recorded as moved out on 1 Oct 2026.');
    expect(c.missing()).toBe('Still needed: where they moved to.');
    c.movedTo.set('Synthetic Town');
    await c.send();
    f.detectChanges();
    expect(submit.mock.calls[0][0]).toMatchObject({
      kind: 'moved_out',
      person: { kind: 'individual', id: 'acct-1' },
      moved_to: 'Synthetic Town',
    });
    expect(el.querySelector('[role=alert]')!.textContent).toContain('already recorded as moved out');
  });
});

describe('Barangay update decision', () => {
  afterEach(() => vi.restoreAllMocks());

  async function page(api: Record<string, unknown>) {
    TestBed.configureTestingModule({
      providers: providers(sender, api, [
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: 'u-1' })) } },
      ]),
    });
    const f = TestBed.createComponent(LiveBarangayUpdatePage);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('h1'),
      () => f.detectChanges(),
    );
    return { f, c: f.componentInstance, el };
  }

  it('shows the update, the record and the proof, and approves with the effect', async () => {
    const approved = update({
      status: 'Approved',
      version: 2,
      can_decide: false,
      effect: 'Marked as deceased on 18 Nov 2026.',
      reviewed_by_name: 'Synthetic registrar',
    });
    const get = vi
      .fn()
      .mockResolvedValueOnce(detail())
      .mockResolvedValue(
        detail({ ...approved, subject: { ...detail().subject, person: { ...detail().subject.person!, deceased_on: '2026-11-18' } } }),
      );
    const decide = vi.fn().mockResolvedValue(approved);
    const { f, el } = await page({ get, decide });
    expect(text(el.querySelector('h1')!)).toBe('Death · Synthetic Member One');
    expect(text(el)).toContain('Synthetic Member One · Sintetiko family · born 1 Jan 1950');
    expect(text(el)).toContain('synthetic-certificate.pdf · 2 KB');
    expect(text(el)).toContain('ProofDeath certificate');
    button(el, 'Approve')!.click();
    f.detectChanges();
    expect(text(el)).toContain('Synthetic Member One will be marked as deceased. Nothing is deleted.');
    Array.from(el.querySelectorAll<HTMLButtonElement>('app-confirm-dialog button'))
      .find((b) => b.textContent!.trim() === 'Approve')!
      .click();
    await until(
      () => text(el).includes('Approved. Marked as deceased on 18 Nov 2026.'),
      () => f.detectChanges(),
    );
    expect(decide).toHaveBeenCalledWith('u-1', { expected_version: 1, decision: 'approve' });
    await until(
      () => text(el).includes('Recorded as deceased on 18 Nov 2026.'),
      () => f.detectChanges(),
    );
    expect(button(el, 'Approve')).toBeUndefined();
  });

  it('says "Prefer not to say" for a person who chose that, and no sex at all when none is recorded (2 Jan 2027)', async () => {
    const who = (sex: string | null) => detail({ subject: { ...detail().subject, person: { ...detail().subject.person!, sex } } });
    const a = await page({ get: vi.fn().mockResolvedValue(who('Prefer not')), decide: vi.fn() });
    expect(text(a.el)).toContain('born 1 Jan 1950 · Prefer not to say');
    TestBed.resetTestingModule();
    const b = await page({ get: vi.fn().mockResolvedValue(who(null)), decide: vi.fn() });
    expect(text(b.el)).toMatch(/born 1 Jan 1950\s*· Brgy\. Tawad/);
  });

  it('rejects only with a reason', async () => {
    const get = vi.fn().mockResolvedValue(detail());
    const decide = vi
      .fn()
      .mockResolvedValue(update({ status: 'Rejected', version: 2, can_decide: false, decision_reason: 'Synthetic reason' }));
    const { f, c, el } = await page({ get, decide });
    expect(button(el, 'Reject')!.disabled).toBe(true);
    c.reason.set('Synthetic reason');
    f.detectChanges();
    expect(button(el, 'Reject')!.disabled).toBe(false);
    await c.decide('reject');
    expect(decide).toHaveBeenCalledWith('u-1', { expected_version: 1, decision: 'reject', reason: 'Synthetic reason' });
    expect(c.notice()).toBe('Rejected. Nothing in the registry changed.');
  });

  it('hides Approve and Reject when the person cannot decide it, and shows a refusal plainly', async () => {
    const get = vi.fn().mockResolvedValue(detail({ can_decide: false }));
    const { el } = await page({ get, decide: vi.fn() });
    expect(button(el, 'Approve')).toBeUndefined();
    expect(button(el, 'Reject')).toBeUndefined();
    // 28 Dec 2026: a tester was stuck here: who approves it is said, by role until the names are read.
    expect(text(el)).toContain(
      'This update is waiting for approval. Who can approve or reject it: the Civil Registrar’s office, or a Super Admin who didn’t send it.',
    );

    TestBed.resetTestingModule();
    const refused = vi
      .fn()
      .mockRejectedValue(new ApiError(403, 'SELF_REVIEW', 'You sent this update, so someone else must approve or reject it.'));
    const p = await page({ get: vi.fn().mockResolvedValue(detail()), decide: refused });
    await p.c.decide('approve');
    p.f.detectChanges();
    expect(p.el.querySelector('[role=alert]')!.textContent).toContain('someone else must approve or reject it');
  });
});

describe('a resident marked by an approved update', () => {
  afterEach(() => vi.restoreAllMocks());

  const resident = (over: Record<string, unknown>) => ({
    id: 'r-1',
    residentNo: 'SYN-1',
    name: 'Synthetic Resident',
    barangay: 'Tawad',
    purok: '',
    address: '',
    birthdate: null,
    age: null,
    sex: null,
    civilStatus: null,
    mobile: null,
    email: null,
    occupation: null,
    education: null,
    classes: [],
    joined: '2026-01-01T00:00:00Z',
    completeness: 50,
    status: 'Verified',
    queue: 'Approved',
    blocked: false,
    source: 'Mobile App',
    version: 1,
    householdId: null,
    ...over,
  });
  async function open(over: Record<string, unknown>) {
    const api = { resident: vi.fn().mockResolvedValue(resident(over)), queue: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) };
    const me: Person = { ...sender, tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } } };
    TestBed.configureTestingModule({
      providers: providers(me, {}, [
        { provide: ResidentsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: 'r-1' })) } },
      ]),
    });
    const f = TestBed.createComponent(LiveResidentPage);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('h1'),
      () => f.detectChanges(),
    );
    return el;
  }

  it('says Deceased with the date', async () => {
    expect(text(await open({ deceasedOn: '2026-11-18', movedOutOn: null, movedTo: null }))).toContain('Deceased · 18 Nov 2026');
  });

  it('says Moved out with the date and the place', async () => {
    const el = await open({ deceasedOn: null, movedOutOn: '2026-11-10', movedTo: 'Synthetic Town' });
    expect(text(el)).toContain('Moved out · 10 Nov 2026 · to Synthetic Town');
    expect(text(el)).not.toContain('Deceased');
    expect(text(el)).not.toContain('Closed at');
  });

  it("says that the account was closed at the resident's request, with the date", async () => {
    expect(text(await open({ closed_at_request: '2026-12-20T02:00:00Z' }))).toContain("Closed at the resident's request · 20 Dec 2026");
  });
});
