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

describe('Barangay updates list', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the kind chips with counts, the rows, and sends the kind, status and top-bar barangay', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        update(),
        update({
          id: 'u-2',
          kind: 'born',
          person: null,
          child: { full_name: 'Synthetic Baby', sex: 'Female', relationship_to_head: 'Daughter' },
          status: 'Approved',
        }),
      ],
      next_cursor: null,
      counts: COUNTS,
    });
    TestBed.configureTestingModule({ providers: providers(sender, { list }) });
    const f = TestBed.createComponent(LiveBarangayUpdates);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('tbody tr').length === 2,
      () => f.detectChanges(),
    );
    expect(Array.from(el.querySelectorAll('.filter')).map((b) => b.textContent!.trim())).toEqual([
      'All (4)',
      'Born (1)',
      'Died (2)',
      'Moved in (0)',
      'Moved out (1)',
    ]);
    expect(Array.from(el.querySelectorAll('tbody tr')[0].querySelectorAll('td')).map((td) => td.textContent!.trim())).toEqual([
      'Death',
      'Synthetic Member One',
      'Tawad',
      'Synthetic barangay secretary',
      '18 Nov 2026',
      'Pending Review',
    ]);
    expect(text(el.querySelectorAll('tbody tr')[1])).toContain('BirthSynthetic Baby');
    expect(el.querySelector('tbody tr .pill')!.className).toContain('tone-gold');
    expect(list).toHaveBeenLastCalledWith({ status: undefined, kind: undefined, barangay_id: undefined, cursor: null, limit: 20 });

    button(el, 'Died (2)')!.click();
    await until(
      () => list.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(list.mock.calls[1][0]).toMatchObject({ kind: 'died' });
    const select = el.querySelector<HTMLSelectElement>('.status select')!;
    expect(Array.from(select.options).map((o) => o.textContent!.trim())).toEqual(['All', 'Pending Review', 'Approved', 'Rejected']);
    select.value = 'Rejected';
    select.dispatchEvent(new Event('change'));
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
    expect(text(el)).toContain('This update is waiting for review by the office that approves it.');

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
  });
});
