import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Call, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';
import { BarangayFilterState } from './barangay-filter';
import { lapseReason, readinessNow, reapproval } from './sakuna-centres-board';

/**
 * FI-50 (24 Dec 2026): the Centers board says which centers can take people now, which approvals lapsed and which
 * centers aren't set up, keeps that filter in the URL, and leads from a card to the families inside. Synthetic rows only.
 */
const iso = (ms: number) => new Date(ms).toISOString();
const profile = (id: string, name: string, status: string, cap: number) => ({
  id,
  version: 1,
  created_at: iso(0),
  updated_at: iso(0),
  state: {
    profile: { name, barangay_id: 'b-tawad', address: '', manager: '', contact: '', reported_capacity: cap, reported_status: status },
    content_revision: 1,
    supplied_by: null,
    supplied_at: iso(0),
    sample_origin: false,
    sharing: null,
  },
  sharing_current: false,
  location_review: 'unconfirmed',
  operational_authority: 'unavailable',
  server_time: iso(0),
});
const counts = (present: number, reserved = 0) => ({
  present,
  present_families: present ? 1 : 0,
  reserved,
  reserved_families: reserved ? 1 : 0,
  rooms: [],
});
/** c1 approved and in force with room; c2 approved but its setup changed since; c3 never sent; c4 approved but full. */
const records: Record<string, unknown> = {
  c1: {
    basis: { counts: counts(12, 2) },
    declaration: { state: 'approved', decision: { kind: 'approved' } },
    counter: { counts: counts(12, 2), updated_at: iso(0) },
    applicability: { available: true, reasons: [] },
  },
  c2: {
    basis: { counts: counts(5) },
    declaration: { state: 'approved', decision: { kind: 'approved' } },
    counter: { counts: counts(5), updated_at: iso(0) },
    applicability: { available: false, reasons: ['APPROVED_MATERIAL_CHANGED'] },
    // Its manager may send it again (R13).
    capabilities: { prepare: true, submit: true, approve: false, view_private: true, view_history: true, assign: false },
  },
  c3: {
    basis: { counts: counts(0) },
    declaration: null,
    counter: null,
    applicability: { available: false, reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
  },
  c4: {
    basis: { counts: counts(20) },
    declaration: { state: 'approved', decision: { kind: 'approved' } },
    counter: { counts: counts(20), updated_at: iso(0) },
    applicability: { available: true, reasons: [] },
  },
};

describe('FI-50 Centers board: which centers can take people now', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  /**
   * `over` replaces a center's readiness record; null refuses it, as when a family inside is outside the reader's access.
   * `list` holds the centers themselves back until it resolves.
   */
  async function open(
    url: string,
    barangays = [{ id: 'b-tawad', name: 'Tawad' }],
    over: Record<string, unknown> = {},
    list?: Promise<void>,
  ) {
    const served: Record<string, unknown> = { ...records, ...over },
      /** A center's record that is held back until the promise resolves. */
      held: Record<string, Promise<void>> = {},
      /** Addresses that don't answer, and centers a colleague added while the page was open. */
      down = new Set<string>(),
      more: ReturnType<typeof profile>[] = [];
    api.on((c: Call) => {
      if ([...down].some((p) => c.path.startsWith(p))) return { status: 503, body: { error: { code: 'INTERNAL', message: 'x' } } };
      if (c.path === '/staff/centre-profiles')
        return {
          status: 200,
          after: list,
          body: {
            items: [
              profile('c1', 'TEST Center One', 'Open', 100),
              profile('c2', 'TEST Center Two', 'Standby', 100),
              profile('c3', 'TEST Center Three', 'Open', 100),
              profile('c4', 'TEST Center Four', 'Open', 20),
              ...more,
            ],
            next_cursor: null,
          },
        };
      if (c.path === '/barangays') return { status: 200, body: { items: barangays } };
      if (c.path === '/staff/centre-readiness-centres')
        return {
          status: 200,
          body: {
            items: ['c1', 'c2', 'c3', 'c4', ...more.map((x) => x.id)].map((id) => ({
              id,
              name: id,
              barangay: 'Tawad',
              profile_revision: 1,
            })),
            next_cursor: null,
          },
        };
      const m = /^\/staff\/centre-readiness\/(c\d)$/.exec(c.path);
      if (m && served[m[1]] === 'down') return { status: 503, body: { error: { code: 'INTERNAL', message: 'x' } } };
      if (m && served[m[1]] === null) return { status: 403, body: { error: { code: 'READINESS_MEMBER_SCOPE', message: 'x' } } };
      if (m)
        return {
          status: 200,
          after: held[m[1]],
          body: { centre: { id: m[1], name: m[1], profile_revision: 1, configuration_id: null }, ...(served[m[1]] as object) },
        };
      // c3 has no setup yet; the others have a room each.
      if (c.path === '/staff/centre-configuration-centres')
        return {
          status: 200,
          body: { items: ['c1', 'c2', 'c4'].map((id) => ({ id, configuration_id: 'cfg-' + id })), next_cursor: null },
        };
      if (c.path.startsWith('/staff/centre-configurations/cfg-'))
        return {
          status: 200,
          body: { id: c.path.split('/').pop(), inventory: { zones: [], rooms: [{ id: 'r1' }] }, evidence: [], policy: null },
        };
      return undefined;
    }, true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const names = () => Array.from(body.querySelectorAll('main .ccard h2')).map((h) => h.textContent!.trim());
    const select = () => body.querySelector('main select[aria-label="Filter by status"]') as HTMLSelectElement;
    return { harness, body, settle, names, select, served, held, down, more };
  }

  it('reads an approval as lapsed once its setup or count changed, or while it is approved again', () => {
    expect(readinessNow(records['c1'] as never)).toBe('now');
    expect(readinessNow(records['c2'] as never)).toBe('lapsed');
    expect(readinessNow(records['c3'] as never)).toBe('not-set-up');
    // Approved once (an opening count is on record), now sent again: still lapsed until the MDRRMO approves it.
    expect(readinessNow({ declaration: { state: 'submitted' }, counter: { generation: 1 } } as never)).toBe('lapsed');
    expect(readinessNow({ declaration: { state: 'submitted' }, counter: null } as never)).toBe('waiting');
    // Someone who can't see private details: the approval is taken as it stands.
    expect(
      readinessNow({
        declaration: { state: 'approved' },
        counter: null,
        applicability: { available: false, reasons: ['READINESS_PRIVATE_REQUIRED'] },
      } as never),
    ).toBe('now');
  });

  it('28 Dec 2026: a newer server goes on with the last approval while the next one waits; today’s stops', () => {
    const sent = (reasons: string[], in_force?: object | null) =>
      ({
        declaration: { state: 'submitted', decision: null },
        counter: { counts: counts(3) },
        applicability: { available: !reasons.length, reasons },
        ...(in_force === undefined ? {} : { in_force }),
      }) as never;
    expect(readinessNow(sent([], { centre_limit: 80, rooms: [] }))).toBe('now');
    expect(readinessNow(sent(['CENTRE_OVER_CAPACITY'], { centre_limit: 2, rooms: [] }))).toBe('stopped');
    expect(readinessNow(sent(['EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'SOURCE_ENDED'], { centre_limit: 80, rooms: [] }))).toBe('lapsed');
    expect(readinessNow(sent(['EXPLICIT_MDRRMO_APPROVAL_REQUIRED']))).toBe('lapsed');
    // Someone who isn't shown the private details: an approved version whose approval has ended isn't open, nor new.
    const ended = {
      declaration: { state: 'approved', decision: null },
      counter: null,
      in_force: null,
      applicability: { available: false, reasons: ['READINESS_PRIVATE_REQUIRED', 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
    } as never;
    expect(readinessNow(ended)).toBe('lapsed');
    expect(lapseReason(ended)).toBe('The approval no longer applies.');
  });
  it('R13: says why an approval lapsed, and who can get it back on the readiness page', () => {
    const lapsed = (reasons: string[], state = 'approved') =>
      ({
        declaration: { state, decision: { kind: 'approved' } },
        counter: { generation: 1 },
        applicability: { available: false, reasons },
      }) as never;
    expect(lapseReason(lapsed(['OPENING_GENERATION_CHANGED']))).toBe('The opening count changed after the approval.');
    expect(lapseReason(lapsed(['EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'APPROVED_MATERIAL_CHANGED'], 'draft'))).toBe(
      'The earlier approval no longer applies: newer details were saved.',
    );
    // A short first sentence keeps the rest, so it still says what is happening.
    expect(lapseReason(lapsed(['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'], 'submitted'))).toBe('Submitted. Waiting for the MDRRMO decision.');
    expect(lapseReason(lapsed(['READINESS_PRIVATE_REQUIRED']))).toBe('');
    expect(lapseReason(records['c1'] as never)).toBe('');
    const can = (prepare: boolean, approve: boolean) => ({
      prepare,
      submit: prepare,
      approve,
      view_private: true,
      view_history: true,
      assign: false,
    });
    expect(reapproval({ declaration: { state: 'approved' }, counter: null, capabilities: can(true, false) } as never)).toBe('send');
    expect(reapproval({ declaration: { state: 'submitted' }, counter: null, capabilities: can(true, false) } as never)).toBe('');
    expect(reapproval({ declaration: { state: 'submitted' }, counter: null, capabilities: can(false, true) } as never)).toBe('review');
    expect(reapproval({ declaration: { state: 'approved' }, counter: null } as never)).toBe('');
    // D1 (25 Dec 2026): the approver who sent it themselves gets no "Review approval": someone else decides it.
    const sent = (person: string, user: string) =>
      reapproval({
        actor: { user_id: 'my-account', person_id: 'me', viewing_as: false },
        declaration: { state: 'submitted', submission: { preparer_person_id: person, preparer_user_id: user } },
        counter: null,
        capabilities: can(true, true),
      } as never);
    expect(sent('me', 'my-account')).toBe('');
    expect(sent('someone-else', 'my-account')).toBe('');
    expect(sent('someone-else', 'other-account')).toBe('review');
  });

  it('EC-4 (25 Dec 2026): a need of someone inside reads as check-in stopped, with no approval to ask for again', async () => {
    const stopped = { ...(records['c2'] as object), applicability: { available: false, reasons: ['PERSON_SUPPORT_UNAVAILABLE'] } };
    expect(readinessNow(stopped as never)).toBe('stopped');
    const t = await open('/sakuna/evacuation-centres', undefined, { c2: stopped });
    const card = () => Array.from(t.body.querySelectorAll('main .ccard')).find((c) => c.querySelector('h2')!.textContent!.includes('Two'));
    await t.settle(() => !!card()?.textContent!.includes('Check-in stopped · Someone inside needs help their room can’t give.'));
    expect(card()!.textContent).not.toContain('Approval lapsed');
    expect(Array.from(card()!.querySelectorAll('.cacts a')).map((a) => a.textContent!.trim())).toEqual(['Open']);
  });
  it('EC-3 (25 Dec 2026): a center that changed after it was sent says so, and its manager can send it again', () => {
    const changed = (send: boolean, approve: boolean) =>
      ({
        actor: { user_id: 'my-account', person_id: 'me', viewing_as: false },
        declaration: { state: 'submitted', submission: { preparer_person_id: 'someone-else', basis_hash: 'then' } },
        counter: { generation: 1 },
        basis: { basis_hash: 'now' },
        applicability: { available: false, reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
        capabilities: { prepare: send, submit: send, approve },
      }) as never;
    expect(lapseReason(changed(true, false))).toBe('The center changed after it was sent, so it has to be sent again.');
    expect(reapproval(changed(true, false))).toBe('send');
    // Its approver reviews it: whoever sends it can't approve it.
    expect(reapproval(changed(true, true))).toBe('review');
    expect(reapproval(changed(false, false))).toBe('');
  });

  it('opens filtered from the URL: Can take people now leaves out lapsed, not set up and full centers', async () => {
    const t = await open('/sakuna/evacuation-centres?status=can-take');
    await t.settle(() => t.names().length > 0 && !t.body.querySelector('main [aria-busy="true"]') && t.select().value === 'can-take');
    await t.settle(() => t.names().join() === 'TEST Center One');
    const options = Array.from(t.select().querySelectorAll('optgroup[label="Taking people"] option')).map((o) => o.textContent!.trim());
    expect(options).toEqual(['Can take people now (1)', 'With people inside (3)', 'Approval lapsed (1)', 'Not set up (1)']);
    // "People inside (n)" opens the center's own page at the families inside.
    const inside = t.body.querySelector('main .ccard a.inlink') as HTMLAnchorElement;
    expect(inside.textContent!.trim()).toBe('People inside (12)');
    expect(inside.getAttribute('href')).toBe('/sakuna/evacuation-centres/profile/c1#inside');
  });

  it('Edge matrix O9 (25 Dec 2026): the sort and the ticked barangays are in the address, so a reload keeps them', async () => {
    const two = [
      { id: 'b-tawad', name: 'Tawad' },
      { id: 'b-bara', name: 'Bara' },
    ];
    const t = await open('/sakuna/evacuation-centres?sort=name&barangays=Bara', two);
    const router = TestBed.inject(Router),
      state = TestBed.inject(BarangayFilterState);
    await t.settle(() => t.body.textContent!.includes('No center in the chosen barangays.'));
    expect([...state.picked()!]).toEqual(['b-bara']);
    expect(router.url).toBe('/sakuna/evacuation-centres?sort=name&barangays=Bara');
    expect((t.body.querySelector('main select[aria-label="Sort"]') as HTMLSelectElement).value).toBe('name');
    // Every barangay is the plain list again; none of them is kept as an empty choice.
    state.picked.set(null);
    await t.settle(() => t.names().length === 4 && router.url === '/sakuna/evacuation-centres?sort=name');
    expect(t.names()).toEqual(['TEST Center Four', 'TEST Center One', 'TEST Center Three', 'TEST Center Two']);
    // The tab's figure and "All (n)" count the same centers: those of the ticked barangays.
    const counts = () => [
      t.body.querySelector('main app-board-tabs a.on')!.textContent!.replace(/\D+/g, ''),
      t.select().options[0].textContent!.replace(/\D+/g, ''),
    ];
    expect(counts()).toEqual(['4', '4']);
    state.picked.set(new Set());
    await t.settle(() => router.url === '/sakuna/evacuation-centres?sort=name&barangays=');
    expect(t.body.textContent).toContain('Choose at least one barangay.');
    expect(counts()).toEqual(['0', '0']);
  });

  it('a lapsed approval offers no Check in, says so, and the chosen filter goes into the URL', async () => {
    const t = await open('/sakuna/evacuation-centres');
    await t.settle(() => t.names().length === 4 && t.body.textContent!.includes('Approval lapsed'));
    t.select().value = 'lapsed';
    t.select().dispatchEvent(new Event('change'));
    await t.settle(() => t.names().join() === 'TEST Center Two');
    const card = t.body.querySelector('main .ccard')!;
    expect(card.textContent).toContain('Approval lapsed');
    expect(card.querySelector('a.soft')).toBeNull();
    // R13: the reason it lapsed, in the readiness page's words, and the way to get it approved again instead of Open.
    expect(card.textContent).toContain('Approval lapsed · The center’s details changed after it was approved.');
    const again = Array.from(card.querySelectorAll('.cacts a')).map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(again).toEqual([['Send for approval again', '/sakuna/centre-readiness/c2']]);
    await t.settle(() => TestBed.inject(Router).url.includes('status=lapsed'));
    t.select().value = 'not-set-up';
    t.select().dispatchEvent(new Event('change'));
    await t.settle(() => t.names().join() === 'TEST Center Three');
    // The Overview's "Centers in use" (FI-19) opens the centers with people inside.
    t.select().value = 'in-use';
    t.select().dispatchEvent(new Event('change'));
    await t.settle(() => t.names().length === 3 && !t.names().includes('TEST Center Three'));
  });

  it('EC-5 (25 Dec 2026): a center whose profile changed leads to its own page, where its Setup is linked again', async () => {
    const t = await open('/sakuna/evacuation-centres?status=lapsed', undefined, {
      c2: { ...(records['c2'] as object), basis: null, applicability: { available: false, reasons: ['READINESS_SOURCE_CHANGED'] } },
    });
    await t.settle(() => t.names().join() === 'TEST Center Two' && !!t.body.querySelector('main .ccard .cacts a'));
    const card = t.body.querySelector('main .ccard')!;
    expect(card.textContent).toContain('The center’s profile changed after its Setup was made.');
    const again = Array.from(card.querySelectorAll('.cacts a')).map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(again).toEqual([['Send for approval again', '/sakuna/evacuation-centres/profile/c2']]);
  });

  it('CG20g (25 Dec 2026): a count on its way reads so, and one that didn’t come can be tried again', async () => {
    const t = await open('/sakuna/evacuation-centres', undefined, { c4: 'down' });
    const card = (name: string) =>
      Array.from(t.body.querySelectorAll('main .ccard')).find((c) => c.querySelector('h2')!.textContent!.includes(name))!;
    const again = () =>
      Array.from(t.body.querySelectorAll('main button')).find((b) => b.textContent!.trim() === 'Try again') as HTMLButtonElement;
    await t.settle(() => !!again());
    expect(t.body.textContent).toContain('The count of 1 center could not be read, so the places used leave it out.');
    expect(card('Four').textContent).toContain('Not counted · 20 places');
    let arrives!: () => void;
    t.served['c4'] = records['c4'];
    t.held['c4'] = new Promise((r) => (arrives = r));
    again().click();
    await t.settle(() => t.names().length === 4 && card('Four').textContent!.includes('Reading the count…'));
    expect(card('Four').textContent).toContain('Reading its readiness…');
    expect(card('Four').textContent).not.toContain('not shown');
    arrives();
    await t.settle(() => card('Four').textContent!.includes('of 20 · 100%'));
    expect(again()).toBeUndefined();
    expect(t.body.textContent).not.toContain('could not be read');
  });

  it('while the counts are read, a filter that waits for them says so: never “no center” or “(0)”', async () => {
    const t = await open('/sakuna/evacuation-centres?status=can-take', undefined, { c1: 'down' });
    const taking = () =>
      Array.from(t.select().querySelectorAll('optgroup[label="Taking people"] option')).map((o) => o.textContent!.trim());
    const again = () =>
      Array.from(t.body.querySelectorAll('main button')).find((b) => b.textContent!.trim() === 'Try again') as HTMLButtonElement;
    const main = () => t.body.querySelector('main')!.textContent!,
      bare = ['Can take people now', 'With people inside', 'Approval lapsed', 'Not set up'];
    await t.settle(() => !!again());
    // Center One could not be read: "(0)" and "no center" would be as wrong as while it is read.
    expect(t.names()).toEqual([]);
    expect(taking()).toEqual(bare);
    expect(main()).toContain('Some centers could not be read, so none can be listed as “Can take people now” yet.');
    let arrives!: () => void;
    t.served['c1'] = records['c1'];
    t.held['c1'] = new Promise((r) => (arrives = r));
    again().click();
    await t.settle(() => t.names().length === 0 && main().includes('Reading the count of each center…'));
    expect(taking()).toEqual(bare);
    expect(main()).not.toContain('No center in the chosen barangays');
    arrives();
    await t.settle(() => t.names().join() === 'TEST Center One' && taking()[0] === 'Can take people now (1)');
  });

  it('before the centers are read, the Status list has no numbers: “All (0)” would be a guess', async () => {
    let arrives!: () => void;
    const t = await open('/sakuna/evacuation-centres', undefined, {}, new Promise((r) => (arrives = r)));
    const texts = () => Array.from(t.select().options).map((o) => o.textContent!.trim());
    await t.settle(() => !!t.select() && texts().includes('Can take people now'));
    expect(texts().slice(0, 2)).toEqual(['All', 'Open']);
    expect(texts().filter((x) => x.includes('('))).toEqual([]);
    arrives();
    await t.settle(() => texts()[0] === 'All (4)' && texts().includes('Can take people now (1)'));
    expect(texts()).toContain('Open (3)');
  });

  describe('P3-7 (26 Dec 2026): Refresh', () => {
    const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
    async function ready() {
      const t = await open('/sakuna/evacuation-centres');
      const main = () => t.body.querySelector('main')!,
        card = (name: string) =>
          words(Array.from(main().querySelectorAll('.ccard')).find((c) => words(c.querySelector('h2')).includes(name))),
        again = () => main().querySelector<HTMLButtonElement>('button[aria-label="Refresh the centers"]'),
        retry = () => Array.from(main().querySelectorAll('button')).filter((b) => words(b) === 'Try again'),
        note = () => words(main().querySelector('.notice.warn')),
        /** What must not change when a read is on its way or failed: the centers, a count, the meter and the filter's numbers. */
        seen = () => [
          t.names().join(),
          card('One'),
          words(t.body.querySelector('[aria-label="Places used"]')),
          Array.from(t.select().options).map(words).join(),
        ];
      await t.settle(() => again()?.disabled === false && card('One').includes('Setup'));
      return { ...t, main, card, again, retry, note, seen };
    }

    it('brings in a center a colleague added, and the counts stay while it reads', async () => {
      const t = await ready(),
        one = t.card('One');
      expect(words(t.main())).toMatch(/As of \d{1,2}:\d\d [AP]M/);
      let arrives!: () => void;
      t.more.push(profile('c5', 'TEST Center Five', 'Open', 50));
      t.served['c5'] = records['c3'];
      t.held['c5'] = new Promise((r) => (arrives = r));
      t.again()!.click();
      await t.settle(() => t.names().length === 5);
      expect(t.again()!.disabled).toBe(true);
      expect(t.card('One')).toBe(one);
      expect(t.card('Five')).toContain('Reading the count…');
      arrives();
      await t.settle(() => t.again()!.disabled === false);
      expect(t.card('Five')).toContain('of 50 · 0%');
      expect(t.retry()).toEqual([]);
    });

    it('that fails keeps every center with its count, and one message says from when they are', async () => {
      const t = await ready(),
        before = t.seen();
      t.down.add('/staff/centre-profiles');
      t.again()!.click();
      await t.settle(() => t.retry().length > 0);
      expect(t.seen()).toEqual(before);
      expect(t.retry()).toHaveLength(1);
      expect(words(t.main().querySelector('.state.bad'))).toMatch(/What you see is from .+ [AP]M\.\s?Try again$/);
      t.down.clear();
      t.retry()[0].click();
      await t.settle(() => t.again()!.disabled === false && !t.retry().length);
      expect(t.seen()).toEqual(before);
    });

    it('counts, setups and barangay names that can’t be read again stay, and one note says from when', async () => {
      const t = await ready(),
        before = t.seen();
      t.served['c1'] = 'down';
      t.down.add('/barangays');
      t.again()!.click();
      await t.settle(() => t.retry().length > 0);
      expect(t.seen()).toEqual(before);
      expect(t.note()).toMatch(/^The count of 1 center could not be read again\. What you see is from .+ [AP]M\.\s?Try again$/);
      t.down.add('/staff/centre-readiness-centres');
      t.down.add('/staff/centre-configuration');
      t.retry()[0].click();
      await t.settle(() => t.again()!.disabled === false);
      expect(t.seen()).toEqual(before);
      expect(t.retry()).toHaveLength(1);
      expect(t.note()).toMatch(
        /^The people inside could not be read again\. .+ The centers’ setup could not be read again\. What you see is from .+ [AP]M\.\s?Try again$/,
      );
    });

    it('a center that is no longer the person’s to count loses its count; the others keep theirs', async () => {
      const t = await ready();
      t.served['c1'] = null;
      t.again()!.click();
      await t.settle(() => t.card('One').includes('Not counted · 100 places') && t.again()!.disabled === false);
      expect(t.card('Two')).toContain('of 100 · 5%');
      expect(t.retry()).toEqual([]);
    });

    it('another area takes the centers away at once: no old rows, and no "0" or "no center" when its own can’t be read', async () => {
      const t = await ready();
      t.down.add('/staff/centre-profiles');
      TestBed.inject(AccessService).scopeFilter.set('Tawad');
      await t.settle(() => t.retry().length > 0);
      expect(t.names()).toEqual([]);
      expect(t.again()).toBeNull();
      expect(words(t.main())).not.toMatch(/What you see is from|No center|\(0\)/);
      expect(words(t.body.querySelector('[aria-label="Places used"]'))).toContain('The centers could not be read.');
    });
  });

  it('EC-2 (25 Dec 2026): people inside are counted from the saved count when the list can’t be read; an unread record says so', async () => {
    const t = await open('/sakuna/evacuation-centres?status=in-use', undefined, {
      // Its profile was changed with 60 people inside: the server withholds the list and still sends the saved count.
      c2: {
        ...(records['c2'] as object),
        basis: null,
        counter: { counts: { ...counts(60), present_families: 14 }, updated_at: iso(0) },
        applicability: { available: false, reasons: ['READINESS_SOURCE_CHANGED'] },
      },
      c4: null,
    });
    const card = (name: string) =>
      Array.from(t.body.querySelectorAll('main .ccard')).find((c) => c.querySelector('h2')!.textContent!.includes(name))!;
    await t.settle(() => t.names().join() === 'TEST Center Two,TEST Center One');
    const two = card('Two').textContent!.replace(/\s+/g, ' ');
    expect(two).toContain('60of 100 · 60%');
    expect(two).toContain('14 families · 0 places held for arrivals');
    expect(card('Two').querySelector('a.inlink')!.textContent!.trim()).toBe('People inside (60)');
    expect(t.body.textContent).toContain('The count of 1 center isn’t in your access, so it is left out of the places used.');
    // The meter adds up the centers that take families now, as Reports does, and says who is inside the others.
    const meter = t.body.querySelector('[aria-label="Places used"]')!.textContent!.replace(/\s+/g, ' ');
    expect(meter).toContain('12of 100');
    expect(meter).toContain('2 other centers aren’t counted: check-in isn’t open there. 60 people are inside.');
    // Center Four was refused: nothing is known about who is inside. Center Three was read and never had anyone.
    t.select().value = '';
    t.select().dispatchEvent(new Event('change'));
    await t.settle(() => t.names().length === 4);
    expect(card('Four').textContent).toContain('People inside not shown');
    expect(card('Four').textContent).not.toContain('No one checked in on record');
  });
});
