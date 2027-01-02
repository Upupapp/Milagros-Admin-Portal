import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { CombineHome, CombinePreview } from '../../core/residents-api';
import { Toasts } from '../../core/toast';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeResidents } from '../../../testing/fake-residents';
import { until } from '../../../testing/until';
import { supportBundle } from '../../../testing/vulnerability.fixtures';

const RESIDENT20 = '78712fa9-7646-478f-bec3-31e610f9b5ab';
const RESIDENT19 = 'a824a0ef-f27e-446e-a23b-d8eaea101021';
const RESIDENT20_VER = '95872a11-756a-4b8e-912c-4f37fae60766';
const HOUSEHOLD = 'db0b3091-5f76-43f2-85d3-d1d530561f22';

describe('residents from the server (API mode, A2)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let db: ReturnType<typeof fakeResidents>;

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const buttons = () => Array.from(body.querySelectorAll<HTMLElement>('main button, main a.btn')).map((b) => b.textContent!.trim());
    const click = (label: string | RegExp) => {
      const b = Array.from(body.querySelectorAll<HTMLElement>('button, a.btn')).find((x) =>
        typeof label === 'string' ? x.textContent!.trim() === label : label.test(x.textContent!.trim()),
      );
      if (!b) throw new Error('No button ' + label + ' in: ' + buttons().join(' | '));
      b.click();
      harness.detectChanges();
    };
    return { access, harness, router, body, settle, text, buttons, click };
  }
  const calls = (path: string) => api.calls.filter((c) => c.path === path);
  const query = (path: string) => new URLSearchParams(calls(path).pop()?.search ?? '');

  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
    db = fakeResidents(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('lists the registry from the server, without a word about the data, and sends search, status and the barangay filter', async () => {
    const { access, settle, text, body, click } = await open('sa', '/residents/resident-registry');
    await settle(() => text().includes('Sample Resident 20'));
    expect(text()).not.toMatch(/(Live|Sample) data/);
    expect(text()).not.toContain('Sample data');
    expect(text()).toContain('3 people');
    expect(query('/staff/registry/people').get('limit')).toBe('25');
    const status = body.querySelector<HTMLSelectElement>('app-live-resident-registry select:has(option[value="Verified"])')!;
    status.value = 'Verified';
    status.dispatchEvent(new Event('change'));
    await settle(() => query('/staff/registry/people').get('status') === 'Verified' && !text().includes('Sample Resident 20'));
    expect(body.querySelectorAll('app-live-resident-registry .pc')).toHaveLength(1);
    status.value = '';
    status.dispatchEvent(new Event('change'));
    const input = body.querySelector<HTMLInputElement>('app-live-resident-registry input[type=search]')!;
    input.value = 'resident 20';
    input.dispatchEvent(new Event('input'));
    await settle(() => query('/staff/registry/people').get('q') === 'resident 20');
    await settle(() => body.querySelectorAll('app-live-resident-registry .pc').length === 1);
    access.scopeFilter.set('Matanglad');
    await settle(() => query('/staff/registry/people').get('barangay') === 'Matanglad');
    await settle(() => text().includes('No one matches these filters.'));
  });

  it('opens on the barangay of the link, for this page only, and leaves out one that doesn’t exist', async () => {
    const { access, settle, text } = await open('sa', '/residents/resident-registry?barangay=Matanglad');
    await settle(() => query('/staff/registry/people').get('barangay') === 'Matanglad');
    expect(access.scopeFilter()).toBe('Matanglad');
    await settle(() => !!document.querySelector('app-live-resident-registry .pc') && !text().includes('Sample Resident 20'));
    TestBed.resetTestingModule();
    const other = await open('sa', '/residents/resident-registry?barangay=Nowhere');
    await other.settle(() => other.text().includes('Sample Resident 20'));
    expect(query('/staff/registry/people').get('barangay')).toBeNull();
  });

  it('shows loading, then an error with Try again, then the rows', async () => {
    let fail = true;
    api.on((c) => (fail && c.path.startsWith('/staff/registry/people') ? envelope(500, 'INTERNAL', 'Boom') : undefined), true);
    const { settle, text, click } = await open('sa', '/residents/resident-registry');
    await settle(() => !!document.querySelector('app-list-state [role=alert]'));
    expect(text()).toContain('Try again');
    fail = false;
    click('Try again');
    await settle(() => text().includes('Sample Resident 19'));
  });

  it('shows a scoped person only their barangays: an empty list says so', async () => {
    const { settle, text } = await open('mswdo2', '/residents/resident-registry');
    await settle(() => text().includes('No one is in the registry for your barangays yet.'));
  });

  it('corrects details with only the changed field and the version, and the change stays after a reload', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Correct details'));
    click('Correct details');
    const occ = body.querySelector<HTMLInputElement>('input[name=occupation]')!;
    occ.value = 'Boat captain';
    occ.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save corrections');
    await settle(() => text().includes('Saved. Changed: occupation.'));
    const patch = calls('/staff/residents/' + RESIDENT20).find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ occupation: 'Boat captain', expected_version: 1 });
    expect(db.details[RESIDENT20].occupation).toBe('Boat captain');
    await harness.navigateByUrl('/residents/resident-registry');
    await harness.navigateByUrl('/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Boat captain'));
  });

  it('reloads the latest details when someone else saved first', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Correct details'));
    click('Correct details');
    db.details[RESIDENT20].version = 7; // another staff member saved meanwhile
    db.details[RESIDENT20].email = 'their.change@example.com'; // FE-30: the mobile has its own form now
    const occ = body.querySelector<HTMLInputElement>('input[name=occupation]')!;
    occ.value = 'Farmer';
    occ.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save corrections');
    await settle(() => !!body.querySelector('form [role=alert]'));
    expect(text()).toContain('The form now has their changes, with yours kept.');
    expect(body.querySelector<HTMLInputElement>('input[type=email]')!.value).toBe('their.change@example.com');
    expect(body.querySelector<HTMLInputElement>('input[name=occupation]')!.value).toBe('Farmer');
    // Saving again goes through with the new version.
    click('Save corrections');
    await settle(() => text().includes('Saved. Changed: occupation.'));
    expect(db.details[RESIDENT20].version).toBe(8);
  });

  it('hides actions from someone with View only', async () => {
    const { settle, text, buttons, body } = await open('viewer', '/residents/resident/' + RESIDENT19);
    await settle(() => text().includes('MM-RES-2024-9002'));
    expect(buttons()).not.toContain('Correct details');
    expect(buttons()).not.toContain('Revoke verification');
    expect(buttons()).not.toContain('Move to another barangay');
    // Resident record B (owner's pick, 10 Dec 2026): no More actions and no number control either; the page no longer
    // says in a sentence what the person's access leaves out (STYLE.md round 6).
    expect(body.querySelector('main details.more')).toBeNull();
    expect(buttons().filter((b) => /mobile number|Remove number/.test(b))).toEqual([]);
  });

  it('lists the verification queue with open ones first and sends the status', async () => {
    const { settle, text, click } = await open('sa', '/residents/verification-queue');
    await settle(() => text().includes('Sample Resident 20'));
    expect(query('/staff/verification-queue').get('status')).toBe('open');
    click('Approved');
    await settle(() => query('/staff/verification-queue').get('status') === 'Approved' && !text().includes('Sample Resident 20'));
  });

  it('30 Dec 2026: a queue that could not be read is not "0 shown"', async () => {
    let fail = true;
    api.on((c) => (fail && c.path.startsWith('/staff/verification-queue') ? envelope(500, 'INTERNAL', 'Boom') : undefined), true);
    const { settle, text, body, click } = await open('sa', '/residents/verification-queue');
    await settle(() => text().includes('Try again'));
    expect(body.querySelector('.count')!.textContent).not.toMatch(/\b0\b/);
    fail = false;
    click('Try again');
    await settle(() => text().includes('Sample Resident 20'));
    expect(body.querySelector('.count')!.textContent).toContain('shown');
  });

  it('shows To review as compact cards, with the waiting bands and the count in the toolbar above the cards', async () => {
    Object.assign(db.queue[0], { waiting_days: 3, id_scan_file_id: 'f-id' }); // Sample Resident 20, waiting three days, ID photo sent
    const { settle, text, body, click } = await open('sa', '/residents/verification-queue');
    await settle(() => body.querySelectorAll('.vcard').length === 2);
    const card = (name: string) => Array.from(body.querySelectorAll<HTMLElement>('.vcard')).find((c) => c.textContent!.includes(name))!;
    const words = (el: Element): string =>
      (el.children.length
        ? Array.from(el.childNodes)
            .map((n) => (n instanceof Element ? words(n) : n.nodeType === Node.TEXT_NODE ? n.textContent : ''))
            .join(' ')
        : el.textContent!
      )
        .replace(/\s+/g, ' ')
        .trim();
    // The bands count the open rows the server sent; this page holds the whole queue.
    expect(words(body.querySelector('.bands')!)).toBe('Waiting 1 today 0 for 1 day 1 for 2+ days');
    expect(words(body.querySelector('.count')!)).toContain('2 shown of 2 · oldest first');
    // The count ends the toolbar row, above the cards.
    const count = body.querySelector('.bar .count')!;
    expect(count.compareDocumentPosition(body.querySelector('.cards')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const r20 = card('Sample Resident 20');
    expect(words(r20)).toContain('3 days');
    expect(words(r20)).toContain('MM-RES-2024-9001 · attempt 1');
    expect(Array.from(r20.querySelectorAll('.tag')).map(words)).toEqual(['Jamorawon', "Driver's license"]);
    expect(Array.from(r20.querySelectorAll('.slot')).map((s) => s.getAttribute('aria-label'))).toEqual(['ID photo sent', 'No selfie yet']);
    const review = r20.querySelector<HTMLAnchorElement>('a.btn')!;
    expect(review.textContent!.trim()).toBe('Review');
    expect(review.classList).toContain('primary');
    expect(review.getAttribute('href')).toBe('/residents/verification/' + RESIDENT20_VER);
    expect(words(card('MM-RES-2024-9003'))).toContain('Today');
    // All: the decided one is a receded card with View and its status.
    click('All');
    await settle(() => body.querySelectorAll('.vcard').length === 3);
    const decided = Array.from(body.querySelectorAll<HTMLElement>('.vcard.done'));
    expect(decided).toHaveLength(1);
    expect(words(decided[0])).toContain('Approved');
    expect(decided[0].querySelector('a.btn')!.textContent!.trim()).toBe('View');
    expect(words(body.querySelector('.bands')!)).toBe('Waiting 1 today 0 for 1 day 1 for 2+ days');
    // No open rows, no bands.
    click('Approved');
    await settle(() => body.querySelectorAll('.vcard').length === 1);
    expect(body.querySelector('.bands')).toBeNull();
    expect(text()).not.toContain('You can view the queue');
  });

  it('puts the queue pager at the end of the toolbar row, and says the bands are this page’s when there are more', async () => {
    for (let i = 0; i < 24; i++)
      db.queue.push({ ...structuredClone(db.queue[0]), id: 'q-' + i, resident_no: 'MM-RES-2024-8' + String(i).padStart(3, '0') });
    const { settle, body, click } = await open('sa', '/residents/verification-queue');
    await settle(() => body.querySelectorAll('.vcard').length === 20);
    const pager = body.querySelector('.bar app-cursor-pager')!;
    expect(pager.textContent).toContain('1–20 of 26');
    // With a pager the count no longer repeats how many.
    expect(body.querySelector('.bar .count')!.textContent!.trim()).toBe('Oldest first');
    expect(body.querySelector('.bands')!.textContent).toContain('Waiting, on this page');
    click('Next');
    await settle(() => body.querySelectorAll('.vcard').length === 6);
    expect(query('/staff/verification-queue').get('cursor')).toBe('20');
  });

  it('shows View, never Review, to someone without Verify', async () => {
    const { settle, body, text } = await open('viewer', '/residents/verification-queue');
    await settle(() => body.querySelectorAll('.vcard').length === 2);
    const actions = Array.from(body.querySelectorAll<HTMLElement>('.vcard a.btn'));
    expect(actions.map((a) => a.textContent!.trim())).toEqual(['View', 'View']);
    expect(actions.some((a) => a.classList.contains('primary'))).toBe(false);
    expect(text()).toContain('You can read this list, but not decide. Who can approve or reject a resident:');
  });

  it('waits for the ID photo and selfie: no ID or face checks and no Approve, but Reject stays', async () => {
    const { settle, text, body, click } = await open('sa', '/residents/verification/' + RESIDENT20_VER);
    await settle(() => text().includes('Approve'));
    expect(text()).toContain('Waiting for the ID photo and selfie. You can ask the resident to upload them, or reject.');
    const approve = Array.from(body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Approve')!;
    for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('label.tick input[type=checkbox]'))) box.click();
    expect(approve.disabled).toBe(true);
    const disabledSteps = Array.from(body.querySelectorAll<HTMLFieldSetElement>('fieldset'))
      .filter((f) => f.disabled)
      .map((f) => f.querySelector('legend')!.textContent!.trim());
    expect(disabledSteps).toEqual(['Valid ID', 'Face check']);
    click('Reject');
    expect(body.querySelector('[aria-label="Reject this verification"]')).not.toBeNull();
  });

  it('approves only with every check ticked, and the decision stays after a reload', async () => {
    Object.assign(
      db.queue.find((q) => q.id === RESIDENT20_VER)!,
      { id_scan_file_id: 'f-id', selfie_file_id: 'f-selfie' },
    );
    const { settle, text, body, click, harness } = await open('sa', '/residents/verification/' + RESIDENT20_VER);
    await settle(() => text().includes('Approve'));
    const approve = () => Array.from(body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Approve')!;
    expect(approve().disabled).toBe(true);
    for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('label.tick input[type=checkbox]'))) box.click();
    harness.detectChanges();
    expect(approve().disabled).toBe(false);
    click('Approve');
    await settle(() => db.queue.find((q) => q.id === RESIDENT20_VER)!.status === 'Approved');
    const post = calls('/staff/verification/' + RESIDENT20_VER + '/decision')[0];
    expect(post.body).toEqual({
      decision: 'approve',
      checks: { details: true, id_photo: true, id_matches: true, face: true, residency: true, no_duplicate: true },
    });
    await harness.navigateByUrl('/residents/verification-queue');
    await harness.navigateByUrl('/residents/verification/' + RESIDENT20_VER);
    await settle(() => text().includes('Approved'));
    expect(Array.from(body.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Approve')).toBe(false);
  });

  it('rejects with a reason from the server’s list and what to fix', async () => {
    const { settle, text, body, click, harness, buttons } = await open('sa', '/residents/verification/' + RESIDENT20_VER);
    await settle(() => buttons().includes('Reject'));
    click('Reject');
    // No checks are needed to reject, and the final button is the danger style.
    expect(body.querySelectorAll('label.tick input[type=checkbox]')).toHaveLength(0);
    expect(Array.from(body.querySelectorAll('button')).find((b) => /^Reject and tell/.test(b.textContent!.trim()))!.classList).toContain(
      'danger',
    );
    const select = body.querySelector<HTMLSelectElement>('[aria-label="Reject this verification"] select')!;
    select.value = 'Valid ID photo is unclear or cropped.';
    select.dispatchEvent(new Event('change'));
    harness.detectChanges();
    click(/^Reject and tell/);
    await settle(() => db.queue.find((q) => q.id === RESIDENT20_VER)!.status === 'Rejected');
    const post = calls('/staff/verification/' + RESIDENT20_VER + '/decision')[0].body as Record<string, string>;
    expect(post['decision']).toBe('reject');
    expect(post['reason']).toBe('Valid ID photo is unclear or cropped.');
    expect(post['fixes']).toMatch(/^Retake a sharp front photo/);
  });

  it('lists households a page at a time and opens one with its members', async () => {
    const { settle, text, body, router } = await open('sa', '/residents/households');
    await settle(() => text().includes('Sample 19 household'));
    expect(query('/staff/households').get('limit')).toBe('20');
    // The first card is selected and its household opens in the panel: the actions at the top, then the members.
    const card = body.querySelector<HTMLButtonElement>('.cards .pick')!;
    expect(card.getAttribute('aria-current')).toBe('true');
    expect(card.textContent).toContain('Head Sample Resident 19 · Brgy. Matanglad');
    expect(card.textContent).not.toContain('Needs validation');
    await settle(() => body.querySelectorAll('.panel tbody tr').length === 3 && text().includes('Age'));
    expect(Array.from(body.querySelectorAll('.panel .panel-head .btn')).map((b) => b.textContent!.trim())).toEqual([
      'Add a member',
      'Edit the household',
      'Open the head of household',
    ]);
    expect(body.querySelector('.panel a.link')!.getAttribute('href')).toBe('/residents/household/' + HOUSEHOLD);
    // The head comes first, so the rows add up to "3 people"; the age comes from the head's record.
    const cells = (tr: Element) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent!.trim());
    expect(cells(body.querySelectorAll('.panel tbody tr')[0]).slice(0, 4)).toEqual(['S1Sample Resident 19', 'Head', '25', 'Student']);
    expect(calls('/staff/households/' + HOUSEHOLD)).toHaveLength(1);
    // The full household page still opens from the panel.
    body.querySelector<HTMLAnchorElement>('.panel a.link')!.click();
    await settle(() => body.querySelectorAll('.mlist .mrow').length === 3 && text().includes('Head · 25 · Female'));
    const first = body.querySelectorAll('.mlist .mrow')[0];
    expect(first.querySelector('.nm')!.textContent!.trim()).toBe('Sample Resident 19');
    expect(first.querySelector('.job')!.textContent!.trim()).toBe('Student');
    expect(router.url).toBe('/residents/household/' + HOUSEHOLD);
  });

  it('adds a member and removes one from the households panel, with the household page’s versions and confirmation', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/households');
    await settle(() => body.querySelectorAll('.panel tbody tr').length === 3);
    click('Add a member');
    const form = body.querySelector('.panel form.mform')!;
    const field = (label: string) => Array.from(form.querySelectorAll('label')).find((l) => l.textContent!.startsWith(label))!;
    const name = field('Full name').querySelector('input')!;
    name.value = 'Sample Member 19-3';
    name.dispatchEvent(new Event('input'));
    const rel = field('Relationship').querySelector('select')!;
    rel.value = 'Sibling';
    rel.dispatchEvent(new Event('change'));
    form.querySelector<HTMLInputElement>('input[value="walk_in"]')!.dispatchEvent(new Event('change'));
    harness.detectChanges();
    click('Add the member');
    await settle(() => text().includes('Member added.') && body.querySelectorAll('.panel tbody tr').length === 4);
    expect(api.calls.find((c) => c.method === 'POST' && c.path.endsWith('/members'))!.body).toEqual({
      relationship_to_head: 'Sibling',
      full_name: 'Sample Member 19-3',
      registration_channel: 'walk_in',
      expected_version: 1,
    });
    const row = Array.from(body.querySelectorAll('.panel tbody tr')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    Array.from(row.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Remove')!
      .click();
    harness.detectChanges();
    expect(body.querySelector('[role=alertdialog]')!.textContent).toContain('Sample Member 19-1 leaves this household.');
    click('Remove from the household');
    await settle(() => text().includes('Sample Member 19-1 was removed from the household.'));
    expect(db.household.families[0].members.some((m) => m.full_name === 'Sample Member 19-1')).toBe(false);
    click('Edit the household');
    expect(body.querySelector('.panel form #he-h')!.textContent).toBe('Edit the household');
  });

  it('the household page: a member who could not be added, the reason at the top is brought into view (26 Dec 2026)', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1'));
    click('Add a member');
    const form = body.querySelector('form.mform')!;
    const field = (label: string) => Array.from(form.querySelectorAll('label')).find((l) => l.textContent!.startsWith(label))!;
    const name = field('Full name').querySelector('input')!;
    name.value = 'Sample Member 19-1';
    name.dispatchEvent(new Event('input'));
    const rel = field('Relationship').querySelector('select')!;
    rel.value = 'Sibling';
    rel.dispatchEvent(new Event('change'));
    form.querySelector<HTMLInputElement>('input[value="walk_in"]')!.dispatchEvent(new Event('change'));
    harness.detectChanges();
    click('Add the member');
    await settle(() => document.activeElement?.getAttribute('role') === 'alert');
    expect(document.activeElement!.textContent).toContain('That person is already listed in this family');
    // The form stays open with what was typed.
    expect(field('Full name').querySelector('input')!.value).toBe('Sample Member 19-1');
  });

  it('shows the households panel read-only without Edit on Households', async () => {
    const { settle, text, body } = await open('viewer', '/residents/households');
    await settle(() => body.querySelectorAll('.panel tbody tr').length === 3);
    const head = body.querySelector('.panel .panel-head')!.textContent!;
    expect(head).not.toContain('Add a member');
    expect(head).not.toContain('Edit the household');
    expect(head).toContain('You can read this household, but not change it. Who can correct it: the Super Admin.');
    expect(Array.from(body.querySelectorAll('.panel tbody button')).map((b) => b.textContent!.trim())).toEqual([]);
    // 29 Dec 2026: the home itself (house, water, power) stands under the members, also beside the list.
    expect(body.querySelectorAll('.panel section[aria-label="Home"] .htiles li').length).toBe(8);
    expect(text()).toContain('Open the full household page');
  });

  it('marks a member recorded as deceased or moved out by a barangay update (Kim 20 Nov 2026)', async () => {
    const [member1, member2] = db.household.families[0].members as Array<Record<string, unknown>>;
    Object.assign(member1, { deceased_on: '2026-11-18', moved_out_on: null, moved_to: null });
    Object.assign(member2, { deceased_on: null, moved_out_on: '2026-11-10', moved_to: 'Masbate City' });
    const { settle, body } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => body.querySelectorAll('.mlist .mrow').length === 3);
    const row = (name: string) => Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes(name))!;
    expect(row('Sample Member 19-1').querySelector('.pill.tone-slate')?.textContent?.trim()).toBe('Deceased · 18 Nov 2026');
    expect(row('Sample Member 19-2').querySelector('.pill.tone-slate')?.textContent?.trim()).toBe(
      'Moved out · 10 Nov 2026 · to Masbate City',
    );
    expect(row('Sample Resident 19').querySelector('.pill.tone-slate')).toBeNull();
  });

  it('settles a duplicate pair with its version, then reopens it with a reason', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/duplicate-accounts');
    await settle(() => text().includes('DUP-2026-0001'));
    click(/DUP-2026-0001/);
    await settle(() => text().includes('Same person: keep first account'));
    click('Same person: keep first account');
    const dialog = body.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('Block the second sign-up from verification');
    expect(dialog.textContent).toContain('Neither account is deleted. Requests sent from a second sign-up stay with it.');
    expect(dialog.textContent).toContain('the family listed on it joins the account that is kept.');
    expect(document.activeElement!.textContent!.trim()).toBe('Cancel');
    click('Yes, same person');
    await settle(() => db.duplicates[0].status === 'settled');
    expect(calls('/staff/duplicates/1265e250-65a2-4677-bbc6-bf875ef0708e/resolve')[0].body).toEqual({
      decision: 'same',
      merge_requests: false,
      expected_version: 1,
    });
    await settle(() => !text().includes('Saving…'));
    click('Settled');
    await settle(() => query('/staff/duplicates').get('status') === 'settled' && text().includes('DUP-2026-0001'));
    // The first settled pair is selected: Reopen sits at the top of its panel.
    await settle(() => text().includes('Reopen this pair'));
    expect(body.querySelector('.panel-head')!.textContent).toContain('Reopen this pair');
    click('Reopen this pair');
    expect(body.querySelector('[role=alertdialog]')!.textContent).toContain('Family members who joined the kept account stay there');
    const why = body.querySelector<HTMLTextAreaElement>('textarea')!;
    why.value = 'Wrong pair, checked again';
    why.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Yes, reopen it');
    await settle(() => db.duplicates[0].status === 'open');
    expect(calls('/staff/duplicates/1265e250-65a2-4677-bbc6-bf875ef0708e/reopen')[0].body).toEqual({ reason: 'Wrong pair, checked again' });
  });

  it('shows the viewer duplicates without the decision buttons', async () => {
    const { settle, text, buttons } = await open('viewer', '/residents/duplicate-accounts');
    await settle(() => text().includes('DUP-2026-0001'));
    expect(buttons()).not.toContain('Same person: keep first account');
    expect(buttons()).not.toContain('Different people');
  });

  it('blocks a person from a live page they were not given', async () => {
    const { router } = await open('mswdo2', '/residents/verification-queue');
    expect(router.url).toBe('/no-access');
  });

  it('tags the second sign-up of an open pair as a possible duplicate in the registry', async () => {
    const { settle, body } = await open('sa', '/residents/resident-registry');
    await settle(() => body.querySelectorAll('.dup').length > 0);
    const rows = Array.from(body.querySelectorAll('.dup')).map((d) => d.closest('.pc')!.textContent!);
    expect(rows.some((t) => t.includes('MM-RES-2024-9003'))).toBe(true); // from the row's has_open_duplicate (v1.1.2)
    expect(api.calls.some((c) => c.path === '/staff/duplicates')).toBe(false); // no separate read any more
  });

  it('writes dates one way, never as ISO dates', async () => {
    const r = await open('sa', '/residents/resident/' + RESIDENT20);
    await r.settle(() => r.text().includes('8 Jun 1990'));
    expect(r.text()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    await r.harness.navigateByUrl('/residents/duplicate-accounts');
    await r.settle(() => r.text().includes('DUP-2026-0001'));
    r.click(/DUP-2026-0001/);
    await r.settle(() => r.text().includes('Date of birth'));
    expect(r.text()).toContain('Date of birth');
    expect(r.text()).not.toContain('Birthday');
    expect(r.text()).toContain('4 Feb 2001');
    expect(r.text()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('hides the read-only details while the correction form is open', async () => {
    const { settle, text, click, body } = await open('sa', '/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Correct details'));
    // Resident record B (owner's pick, 10 Dec 2026): the details are the Overview cards, under the record's tabs.
    const details = () => body.querySelector('[role=tabpanel] #ab-h');
    expect(details()).not.toBeNull();
    click('Correct details');
    expect(details()).toBeNull();
    expect(body.querySelector('[role=tablist]')).toBeNull();
    click('Cancel');
    expect(details()).not.toBeNull();
  });

  // v1.1.1

  it('pages duplicate pairs with the server cursor and sends the search and barangay filter', async () => {
    const base = db.duplicates[0];
    for (let i = 2; i <= 12; i++)
      db.duplicates.push({ ...structuredClone(base), id: 'pair-' + i, ref: 'DUP-2026-' + String(i).padStart(4, '0') });
    const { access, settle, text, click } = await open('sa', '/residents/duplicate-accounts');
    await settle(() => text().includes('1–10 of 12'));
    expect(query('/staff/duplicates').get('limit')).toBe('10');
    click('Next');
    await settle(() => query('/staff/duplicates').get('cursor') === '10' && text().includes('DUP-2026-0012'));
    access.scopeFilter.set('Matanglad');
    await settle(() => query('/staff/duplicates').get('barangay') === 'Matanglad');
    const input = document.querySelector<HTMLInputElement>('app-live-duplicates input[type=search]')!;
    input.value = 'DUP-2026-0003';
    input.dispatchEvent(new Event('input'));
    await settle(() => query('/staff/duplicates').get('q') === 'DUP-2026-0003' && !text().includes('DUP-2026-0004'));
  });

  it('uses the history in the save reply instead of reading the resident again', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Correct details'));
    const reads = () => calls('/staff/residents/' + RESIDENT20).filter((c) => c.method === 'GET').length;
    const before = reads();
    click('Correct details');
    const occ = body.querySelector<HTMLInputElement>('input[name=occupation]')!;
    occ.value = 'Boat captain';
    occ.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save corrections');
    await settle(() => text().includes('Saved. Changed: occupation.'));
    await settle(() => text().includes('Details corrected: occupation'));
    expect(reads()).toBe(before);
  });

  it('links to the latest verification by its id, and asks for more info with a reason and message', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Review the verification'));
    expect(calls('/staff/verification/' + RESIDENT20_VER).length).toBe(1);
    expect(calls('/staff/verification-queue')).toHaveLength(0);
    click('Review the verification');
    await settle(() => text().includes('Ask for more info'));
    click('Ask for more info');
    const group = body.querySelector('[aria-label="Ask the resident for more information"]')!;
    expect(text()).toContain('No checks are needed to ask for more information.');
    const reason = group.querySelector<HTMLInputElement>('input')!;
    reason.value = 'ID photo is blurry';
    reason.dispatchEvent(new Event('input'));
    const msg = group.querySelector<HTMLTextAreaElement>('textarea')!;
    msg.value = 'Please upload a clearer photo of your ID.';
    msg.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Ask the resident');
    await settle(() => text().includes('Asked the resident for more information.'));
    const post = calls('/staff/verification/' + RESIDENT20_VER + '/decision')[0];
    expect(post.body).toMatchObject({
      decision: 'request_info',
      reason: 'ID photo is blurry',
      message: 'Please upload a clearer photo of your ID.',
    });
    await settle(() => text().includes('Info requested'));
    expect(body.querySelector('.pill')!.textContent).toContain('Info requested');
    await harness.navigateByUrl('/residents/verification-queue');
    click('Rejected');
    await settle(() => text().includes('Sample Resident 20') && text().includes('Info requested'));
  });

  it('edits a member with the member version and adds one with the household version', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1') && text().includes('Edit the household'));
    const row = Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    Array.from(row.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Edit')!
      .click();
    harness.detectChanges();
    const occ = Array.from(body.querySelectorAll<HTMLLabelElement>('form.mform label'))
      .find((l) => l.textContent!.startsWith('Occupation'))!
      .querySelector('input')!;
    occ.value = 'Fisherman';
    occ.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save the member');
    await settle(() => text().includes('Sample Member 19-1 saved.'));
    const patch = api.calls.find((c) => c.method === 'PATCH' && c.path.includes('/members/'))!;
    expect(patch.body).toEqual({ occupation: 'Fisherman', expected_version: 1 });
    await settle(() => text().includes('Fisherman'));
    click('Add a member');
    const form = body.querySelector('form.mform')!;
    const name = Array.from(form.querySelectorAll('label'))
      .find((l) => l.textContent!.startsWith('Full name'))!
      .querySelector('input')!;
    name.value = 'Sample Member 19-3';
    name.dispatchEvent(new Event('input'));
    const rel = Array.from(form.querySelectorAll('label'))
      .find((l) => l.textContent!.startsWith('Relationship'))!
      .querySelector('select')!;
    rel.value = 'Sibling';
    rel.dispatchEvent(new Event('change'));
    harness.detectChanges();
    // Q-53: a person added by staff without an account needs Walk-in or Outreach first.
    const add = Array.from(form.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === 'Add the member')!;
    expect(add.disabled).toBe(true);
    expect(form.textContent).toContain('How did this resident register?');
    form.querySelector<HTMLInputElement>('input[value="walk_in"]')!.dispatchEvent(new Event('change'));
    harness.detectChanges();
    click('Add the member');
    await settle(() => text().includes('Member added.') && text().includes('Sample Member 19-3'));
    const post = api.calls.find((c) => c.method === 'POST' && c.path.endsWith('/members'))!;
    expect(post.body).toEqual({
      relationship_to_head: 'Sibling',
      full_name: 'Sample Member 19-3',
      registration_channel: 'walk_in',
      expected_version: 2,
    });
  });

  it('says clearly when someone else changed the member first, and reloads the household', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1') && text().includes('Edit the household'));
    db.household.families[0].members[0].version = 5; // someone else saved it meanwhile
    db.household.families[0].members[0].occupation = 'Carpenter';
    const row = Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    Array.from(row.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Remove')!
      .click();
    harness.detectChanges();
    const confirmBtn = body.querySelector<HTMLButtonElement>('[role=alertdialog] button:last-child')!;
    expect(confirmBtn.textContent!.trim()).toBe('Remove from the household');
    expect(confirmBtn.classList.contains('danger') && confirmBtn.classList.contains('solid')).toBe(true);
    click('Remove from the household');
    await settle(() => text().includes('Someone else changed Sample Member 19-1 while you had it open.'));
    await settle(() => text().includes('Carpenter'));
    const note = Array.from(body.querySelectorAll('p.note[role=alert]')).find((n) => n.textContent!.includes('Someone else changed'))!;
    expect(note.classList.contains('warn')).toBe(true);
    expect(note.classList.contains('bad')).toBe(false);
    const member1 = Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    expect(member1.querySelector('.job')!.textContent!.trim()).toBe('Carpenter');
    expect(member1.querySelector('.nm')!.textContent).toContain('Updated');
    expect(member1.querySelectorAll('.upd').length).toBe(1);
    expect(db.household.families[0].members.some((m) => m.full_name === 'Sample Member 19-1')).toBe(true);
  });

  it('shows no household edit buttons without Edit on Households', async () => {
    const { settle, text, body } = await open('viewer', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1'));
    expect(text()).not.toContain('Edit the household');
    expect(text()).not.toContain('Add a member');
    // Reading is enough to print; combining changes two households, so it needs Edit (2 Jan 2027).
    expect(Array.from(body.querySelectorAll('.hhead .acts .btn')).map((b) => b.textContent!.trim())).toEqual([
      'Open the head of household',
      'Print this household',
    ]);
    // The history is a page of the Audit log, which this person can't open.
    expect(body.querySelector('a[href*="/access/audit-log"]')).toBeNull();
    // Owner (7 Dec 2026): no helper paragraph under the header.
    expect(text()).not.toContain('correcting them needs Edit on Households');
    expect(text()).not.toContain('The head keeps these details in the app');
  });

  // The household page (owner-approved redesign, 7 Dec 2026): figures from the record and the members' applications.
  it('shows the household page: header, figures with text alternatives, the members list and the Home strip', async () => {
    Object.assign(db.household.info, {
      housing_ownership: 'Owned',
      electricity_source: 'Grid-Connected (Meralco/Coop)',
      number_of_rooms: 2,
    });
    Object.assign(db.household.families[0].members[0], { sex: 'Male', birthdate: '1958-02-01', classes: ['Person with Disability (PWD)'] });
    const { settle, text, body, buttons, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Tulong received') && body.querySelectorAll('.mlist .mrow').length === 3);
    expect(body.querySelector('h1')!.textContent!.trim()).toBe('Sample 19 household');
    expect(body.querySelector('.hhead .sub')!.textContent!.trim()).toBe(
      'Barangay Matanglad · Purok 2 · 1 family · 3 people · updated 4 Oct 2026',
    );
    expect(Array.from(body.querySelectorAll('.hhead .acts .btn')).map((b) => b.textContent!.trim())).toEqual([
      'Open the head of household',
      'History',
      'Edit the household',
      'Add a member',
      'Combine with another household',
      'Print this household',
    ]);
    // Removed on the owner's word: the head's name in the button, "· head …" and "Channel not recorded".
    expect(text()).not.toContain('Channel not recorded');
    expect(text()).not.toContain('· head');
    expect(buttons().some((b) => b.includes(','))).toBe(false);
    // Age and sex: the head (25, Female from her record) and the father (68, Male); the mother has no age or sex.
    const ages = Array.from(body.querySelectorAll('app-age-cards .ages li')).map((x) => x.textContent!.replace(/\s+/g, ' ').trim());
    expect(ages).toEqual([
      '0 Under 5 0–4',
      '0 Children 5–17',
      '1 Adults 18–59M 00 maleF 11 female',
      '1 Seniors 60 and overM 11 maleF 00 female',
      '1 No age No birth date 1 no sex',
    ]);
    expect(text()).toContain('Ages 25 to 68 · median 47');
    expect(body.querySelector('app-age-cards .who')!.textContent).toContain('3');
    // Sectors: senior by age, PWD and 4Ps from the records; the vulnerability record opens for this person.
    const tiles = Array.from(body.querySelectorAll('.tiles li')).map((t) => t.textContent!.replace(/\s+/g, ' ').trim());
    expect(tiles).toEqual(['1 Senior citizen', '0 Solo parent', '1 4Ps beneficiary', '1 PWD']);
    expect(body.querySelector('a[href^="/residents/household-vulnerability/profile/"]')).not.toBeNull();
    // On the app: only the head has an account.
    expect(body.querySelector('app-ring-gauge svg')!.getAttribute('aria-label')).toBe('1 of 3 members have an account in the app');
    expect(text()).toContain('2 without the app');
    expect(text()).toContain('Head verified');
    // Applications: the donut's sentence and table, the cash released, and each mark opens its request.
    const donut = body.querySelector('app-donut-chart svg')!.getAttribute('aria-label')!;
    expect(donut).toBe('Applications in the last 12 months by status: Pending Review 1, Processing 1, Released 2, 4 applications in all');
    expect(body.querySelector('app-donut-chart table caption')!.textContent).toContain('Applications in the last 12 months by status');
    expect(text()).toContain('Tulong received ₱5,000.00');
    const marks = Array.from(body.querySelectorAll<HTMLAnchorElement>('app-household-timeline a.mk'));
    expect(marks.map((a) => a.getAttribute('href'))).toEqual([
      '/requests/tulong/ha-1',
      '/requests/dokyu/ha-2',
      '/requests/dokyu/ha-3',
      '/requests/tulong/ha-4',
    ]);
    expect(marks[0].getAttribute('aria-label')).toBe('Tulong · Medical Assistance (AICS) · Released · 12 Mar 2026 · Sample Resident 19');
    expect(body.querySelectorAll('app-household-timeline .sr-only > table tbody tr')).toHaveLength(4);
    click('See all 4 applications');
    expect(body.querySelectorAll('app-household-timeline ul.all li')).toHaveLength(4);
    click('Show the timeline');
    harness.detectChanges();
    expect(body.querySelectorAll('app-household-timeline a.mk')).toHaveLength(4);
    // Education and work: a bar each, with the same numbers in a table.
    expect(body.querySelector('app-segment-bar .bar')!.getAttribute('aria-label')).toContain('Senior high school 1');
    // Members as cards (Proposal B, owner, 10 Dec 2026): relationship, age and sex on one line, the sector chips as flags.
    const father = Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    expect(father.querySelector('.ln')!.textContent!.trim()).toBe('Father · 68 · Male');
    expect(Array.from(father.querySelectorAll('.flags .pill')).map((c) => c.textContent!.trim())).toEqual(['Senior', 'PWD']);
    // No vulnerability record for this family: no need marks on the cards and no Need help tile.
    expect(father.querySelector('.needs')).toBeNull();
    expect(Array.from(body.querySelectorAll('.hcard .counts li .kv')).map((t) => t.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      '3 Members',
      '4 Applications',
      '1 4Ps',
    ]);
    expect(body.querySelector('.hhead .pill')!.textContent!.trim()).toBe('Head verified');
    // The rail: the two open applications first, then the blank home details; each leads somewhere.
    expect(body.querySelector('app-action-rail .nba h2')!.textContent!.trim()).toBe('Follow up 2 applications');
    expect(Array.from(body.querySelectorAll('app-action-rail .also li .t')).map((t) => t.textContent!.trim())).toEqual([
      'Update home details',
    ]);
    click('View');
    expect(body.querySelectorAll('app-household-timeline ul.all li')).toHaveLength(4);
    click('Show the timeline');
    // Home: a short word on the tile, the full option as the app words it as its title and accessible name; blanks read
    // "Not recorded". E2E 10 Dec 2026: the stored "Grid-Connected (Meralco/Coop)" reads "Grid-connected (electric
    // cooperative)", as in the app (Meralco does not serve Masbate).
    const tile = (k: string) => Array.from(body.querySelectorAll('.htiles li')).find((t) => t.querySelector('.k')!.textContent === k)!;
    expect(tile('Power').querySelector('b')!.textContent).toBe('Grid');
    expect(tile('Power').getAttribute('title')).toBe('Power: Grid-connected (electric cooperative)');
    expect(tile('Power').querySelector('.sr-only')!.textContent).toBe('Power: Grid-connected (electric cooperative)');
    expect(text()).not.toContain('Meralco');
    expect(tile('Water').classList.contains('blank')).toBe(true);
    expect(tile('Water').querySelector('b')!.textContent).toBe('Not recorded');
    expect(text()).not.toContain('Not given');
    // The strip's Edit opens the household form.
    Array.from(body.querySelectorAll<HTMLButtonElement>('.homes button'))
      .find((b) => b.textContent!.trim() === 'Edit')!
      .click();
    harness.detectChanges();
    expect(body.querySelector('form #he-h')!.textContent).toBe('Edit the household');
    // Every home option reads as the app shows it (`optionLabel` in the app's value_text.dart); the value sent stays the stored one.
    const choices = (label: string) =>
      Array.from(
        Array.from(body.querySelectorAll('form label.field'))
          .find((l) => l.firstChild!.textContent!.trim() === label)!
          .querySelectorAll('option'),
      ).map((o) => [o.textContent!.trim(), o.value]);
    expect(choices('Electricity')).toEqual([
      ['Not known', ''],
      ['Grid-connected (electric cooperative)', 'Grid-Connected (Meralco/Coop)'],
      ['Solar', 'Solar'],
      ['Shared / informal connection', 'Shared / Informal Connection'],
      ['None', 'None'],
    ]);
    expect(choices('Housing').map((c) => c[0])).toEqual(['Not known', 'Owned', 'Renting', 'Rent-free with consent', 'Informal settler']);
    expect(choices('House type').map((c) => c[0])).toEqual(['Not known', 'Concrete', 'Semi-concrete', 'Wood', 'Mixed / light materials']);
    expect(choices('Water').map((c) => c[0])).toEqual([
      'Not known',
      'Piped / communal system',
      'Deep well',
      'Shallow well',
      'Bottled / refilled',
      'Other',
    ]);
    expect(choices('Toilet').map((c) => c[0])).toEqual([
      'Not known',
      'Water-sealed (own use)',
      'Water-sealed (shared)',
      'Open pit',
      'None',
    ]);
    expect(body.querySelector('form')!.textContent).not.toContain('Meralco');
  });

  it('marks each member card with the family’s needs and the head’s selfie, and puts the support review first (Proposal B)', async () => {
    const fam = db.household.families[0];
    const [m1, m2] = fam.members;
    const base = supportBundle();
    const need = (status: 'unknown' | 'none' | 'required') => ({ status, help: status === 'required' ? 'Synthetic help' : '' });
    const member = (id: string, medical: 'unknown' | 'none' | 'required', other: 'unknown' | 'none') => ({
      ...base.state.members[0],
      individual_id: id,
      medical: need(medical),
      mobility: need(other),
      assisted: need(other),
    });
    const bundle = {
      ...base,
      state: {
        ...base.state,
        family_id: fam.id,
        members: [member('ind-head-19', 'required', 'none'), member(m1.id, 'none', 'none'), member(m2.id, 'unknown', 'unknown')],
      },
      member_ids: ['ind-head-19', m1.id, m2.id],
      identity: { ...base.identity, head_individual_id: 'ind-head-19' },
    };
    api.on(
      (c) => (c.method === 'GET' && c.path === '/staff/families/' + fam.id + '/vulnerability' ? { status: 200, body: bundle } : undefined),
      true,
    );
    for (const v of db.queue.filter((q) => q.resident_id === RESIDENT19)) v.selfie_file_id = 'selfie-19';
    const { settle, body } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => body.querySelectorAll('.mlist .mrow .needs').length === 3 && !!body.querySelector('.mlist app-member-avatar img'));
    const card = (name: string) => Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes(name))!;
    const marks = (name: string) => Array.from(card(name).querySelectorAll('.need')).map((n) => n.getAttribute('aria-label'));
    expect(marks('Sample Resident 19')).toEqual([
      'Medical support: help needed',
      'Mobility support: none needed',
      'Assisted evacuation: none needed',
    ]);
    expect(marks('Sample Member 19-2')).toEqual([
      'Medical support: not recorded',
      'Mobility support: not recorded',
      'Assisted evacuation: not recorded',
    ]);
    // The head's photo is her latest verification selfie, signed by the server; members without an account show initials.
    expect(card('Sample Resident 19').querySelector('app-member-avatar img')).not.toBeNull();
    expect(api.calls.some((c) => c.path === '/files/selfie-19/url')).toBe(true);
    expect(card('Sample Member 19-1').querySelector('app-member-avatar img')).toBeNull();
    expect(card('Sample Member 19-1').querySelector('app-member-avatar')!.textContent!.trim()).toBe('SM');
    // The head card counts who needs help; the rail opens the family's vulnerability profile first.
    expect(body.querySelector('.hcard .counts li.alert .kv')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('1 Need help');
    expect(body.querySelector('app-action-rail .nba h2')!.textContent!.trim()).toBe('Review support needs');
    expect(body.querySelector('app-action-rail .nba .why')!.textContent!.trim()).toBe('Vulnerability profile awaits validation');
    expect(body.querySelector('app-action-rail .nba a.btn')!.getAttribute('href')).toBe(
      '/residents/household-vulnerability/profile/' + fam.id,
    );
  });

  it('says which part of a household could not be read, instead of counting the head as not recorded (30 Dec 2026)', async () => {
    const fam = db.household.families[0];
    let down = true;
    api.on(
      (c) =>
        down &&
        c.method === 'GET' &&
        (c.path === '/staff/families/' + fam.id + '/vulnerability' || c.path === '/staff/residents/' + RESIDENT19)
          ? { status: 503, body: { error: { code: 'SERVICE_UNAVAILABLE', message: 'Down.' } } }
          : undefined,
      true,
    );
    const { settle, text, body } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Who needs help couldn’t be read either.'));
    expect(text()).toContain(
      'The age, sex and work of the head of household couldn’t be read just now, so they show as not recorded. Who needs help couldn’t be read either.',
    );
    down = false;
    const before = calls('/staff/households/' + HOUSEHOLD).length;
    Array.from(body.querySelectorAll('p[role="status"]'))
      .find((p) => p.textContent!.includes('head of household'))!
      .querySelector('button')!
      .click();
    await settle(() => !text().includes('couldn’t be read'));
    // Only the missing parts are read again: the household itself stays as it was opened.
    expect(calls('/staff/households/' + HOUSEHOLD).length).toBe(before);
  });

  it('leaves out an application kind the person cannot open', async () => {
    const reply = (withheld: string[]) =>
      api.on(
        (c) =>
          c.path.endsWith('/applications')
            ? {
                status: 200,
                body: {
                  household_id: HOUSEHOLD,
                  months: 12,
                  from: '2026-01-01',
                  as_of: '2026-12-07T02:00:00.000Z',
                  accounts: 1,
                  items: withheld.includes('dokyu') ? [] : db.applications.filter((a) => a.kind === 'dokyu'),
                  counts: { dokyu: withheld.includes('dokyu') ? null : { Released: 1, 'Pending Review': 1 }, tulong: null },
                  released_centavos: null,
                  withheld,
                },
              }
            : undefined,
        true,
      );
    reply(['tulong']);
    const one = await open('sa', '/residents/household/' + HOUSEHOLD);
    await one.settle(() => one.text().includes('Tulong applications are not in your access.'));
    expect(one.text()).not.toContain('Tulong received');
    expect(one.body.querySelectorAll('app-household-timeline a.mk')).toHaveLength(2);
  });
  it('shows the applications as not in the person’s access when neither kind is', async () => {
    api.on(
      (c) =>
        c.path.endsWith('/applications')
          ? {
              status: 200,
              body: {
                household_id: HOUSEHOLD,
                months: 12,
                from: '2026-01-01',
                as_of: '2026-12-07T02:00:00.000Z',
                accounts: 1,
                items: [],
                counts: { dokyu: null, tulong: null },
                released_centavos: null,
                withheld: ['dokyu', 'tulong'],
              },
            }
          : undefined,
      true,
    );
    const both = await open('sa', '/residents/household/' + HOUSEHOLD);
    await both.settle(() => both.text().includes('Dokyu requests and Tulong applications are not in your access.'));
    expect(both.body.querySelector('app-donut-chart')).toBeNull();
    expect(both.body.querySelector('app-household-timeline')).toBeNull();
  });

  // Sakuna step 5 (Kim, 19 Nov 2026): Farmer and Fisherfolk sectors, with optional RSBSA and FishR numbers.
  const field = (body: HTMLElement, label: string) =>
    Array.from(body.querySelectorAll<HTMLLabelElement>('label'))
      .find((l) => l.textContent!.trim().startsWith(label))
      ?.querySelector('input') ?? null;
  const tick = (body: HTMLElement, label: string) => {
    const box = Array.from(body.querySelectorAll<HTMLLabelElement>('label.tick'))
      .find((l) => l.textContent!.trim() === label)!
      .querySelector('input')!;
    box.click();
  };
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  it('ticks Farmer on a resident and sends the RSBSA number; FishR shows only for Fisherfolk; unticking clears the number', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/resident/' + RESIDENT20);
    await settle(() => text().includes('Correct details'));
    click('Correct details');
    const labels = Array.from(body.querySelectorAll('label.tick')).map((l) => l.textContent!.trim());
    expect(labels.slice(-3)).toEqual(['4Ps beneficiary', 'Farmer', 'Fisherfolk']);
    expect(field(body, 'RSBSA number')).toBeNull();
    expect(field(body, 'FishR number')).toBeNull();
    tick(body, 'Farmer');
    harness.detectChanges();
    expect(text()).toContain('RSBSA number (Optional)');
    expect(field(body, 'FishR number')).toBeNull();
    type(field(body, 'RSBSA number')!, '  05-41-12-001  ');
    harness.detectChanges();
    click('Save corrections');
    await settle(() => text().includes('Saved. Changed: sectors, RSBSA number.'));
    const patch = calls('/staff/residents/' + RESIDENT20).find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ classes: ['Farmer'], rsbsa_no: '05-41-12-001', expected_version: 1 });
    const fact = (dt: string) =>
      Array.from(body.querySelectorAll('dl.facts dt'))
        .find((x) => x.textContent!.trim() === dt)
        ?.nextElementSibling?.textContent!.trim();
    await settle(() => fact('RSBSA number') === '05-41-12-001');
    // Resident record B shows the sectors as chips under About.
    expect(body.querySelector('ul[aria-label="Sectors"]')!.textContent!.trim()).toBe('Farmer');
    expect(fact('FishR number')).toBeUndefined();

    // An empty FishR number is not sent; unticking Farmer sends the RSBSA number as null.
    click('Correct details');
    expect(field(body, 'RSBSA number')!.value).toBe('05-41-12-001');
    tick(body, 'Fisherfolk');
    harness.detectChanges();
    expect(text()).toContain('FishR number (Optional)');
    tick(body, 'Farmer');
    harness.detectChanges();
    expect(field(body, 'RSBSA number')).toBeNull();
    click('Save corrections');
    await settle(
      () =>
        text().includes('Saved. Changed: sectors, RSBSA number.') &&
        calls('/staff/residents/' + RESIDENT20).filter((c) => c.method === 'PATCH').length === 2,
    );
    expect(calls('/staff/residents/' + RESIDENT20).filter((c) => c.method === 'PATCH')[1].body).toEqual({
      classes: ['Fisherfolk'],
      rsbsa_no: null,
      expected_version: 2,
    });
  });

  it('adds and edits a household member with the Farmer and Fisherfolk sectors and their numbers', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1') && text().includes('Edit the household'));
    const row = Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    Array.from(row.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Edit')!
      .click();
    harness.detectChanges();
    const form = () => body.querySelector<HTMLElement>('form.mform')!;
    expect(Array.from(form().querySelectorAll('label.tick')).map((l) => l.textContent!.trim())).toContain('Fisherfolk');
    expect(field(form(), 'FishR number')).toBeNull();
    tick(form(), 'Fisherfolk');
    harness.detectChanges();
    type(field(form(), 'FishR number')!, 'FR-0001');
    harness.detectChanges();
    click('Save the member');
    await settle(() => text().includes('Sample Member 19-1 saved.'));
    const patch = api.calls.find((c) => c.method === 'PATCH' && c.path.includes('/members/'))!;
    expect(patch.body).toEqual({ is_fisherfolk: true, fishr_no: 'FR-0001', expected_version: 1 });
    expect(db.household.families[0].members[0].classes).toEqual(['Fisherfolk']);

    // Editing again shows the saved sector and number; nothing changed sends only the version.
    const again = Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes('Sample Member 19-1'))!;
    Array.from(again.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Edit')!
      .click();
    harness.detectChanges();
    expect(field(form(), 'FishR number')!.value).toBe('FR-0001');

    click('Cancel');
    click('Add a member');
    type(
      Array.from(form().querySelectorAll('label'))
        .find((l) => l.textContent!.startsWith('Full name'))!
        .querySelector('input')!,
      'Sample Member 19-3',
    );
    const rel = Array.from(form().querySelectorAll('label'))
      .find((l) => l.textContent!.startsWith('Relationship'))!
      .querySelector('select')!;
    rel.value = 'Sibling';
    rel.dispatchEvent(new Event('change'));
    form().querySelector<HTMLInputElement>('input[value="walk_in"]')!.dispatchEvent(new Event('change'));
    harness.detectChanges();
    tick(form(), 'Farmer');
    harness.detectChanges();
    expect(text()).toContain('RSBSA number (Optional)');
    click('Add the member');
    await settle(() => text().includes('Member added.'));
    const post = api.calls.find((c) => c.method === 'POST' && c.path.endsWith('/members'))!;
    expect(post.body).toEqual({
      relationship_to_head: 'Sibling',
      full_name: 'Sample Member 19-3',
      registration_channel: 'walk_in',
      is_farmer: true,
      expected_version: 2,
    });
  });

  const change = (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const memberRow = (body: HTMLElement, name: string) =>
    Array.from(body.querySelectorAll('.mlist .mrow')).find((r) => r.textContent!.includes(name))!;

  it('a member’s sex has a third choice, and "4Ps member since" is asked while 4Ps is ticked (2 Jan 2027)', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1') && text().includes('Edit the household'));
    const form = () => body.querySelector<HTMLElement>('form.mform')!;
    const edit = () => {
      Array.from(memberRow(body, 'Sample Member 19-1').querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent!.trim() === 'Edit')!
        .click();
      harness.detectChanges();
    };
    const sex = () =>
      Array.from(form().querySelectorAll('label'))
        .find((l) => l.textContent!.startsWith('Sex'))!
        .querySelector('select')!;
    const choices = () => Array.from(sex().options).map((o) => o.textContent!.trim());
    const since = (part: 'year' | 'month') => form().querySelector<HTMLSelectElement>(`select[name="four-ps-${part}"]`);

    edit();
    // Nothing is recorded yet: "Choose" stands there, never "Not recorded".
    expect(choices()).toEqual(['Choose', 'Male', 'Female', 'Prefer not to say']);
    change(sex(), 'Prefer not');
    expect(since('year')).toBeNull();
    tick(form(), '4Ps beneficiary');
    harness.detectChanges();
    expect(text()).toContain('4Ps member since: year (Optional)');
    expect(since('month')!.disabled).toBe(true);
    change(since('year')!, '2019');
    harness.detectChanges();
    change(since('month')!, '03');
    harness.detectChanges();
    click('Save the member');
    await settle(() => text().includes('Sample Member 19-1 saved.'));
    const patches = () => api.calls.filter((c) => c.method === 'PATCH' && c.path.includes('/members/')).map((c) => c.body);
    expect(patches()).toEqual([{ sex: 'Prefer not', is_four_ps_beneficiary: true, four_ps_since: '2019-03', expected_version: 1 }]);
    await settle(() => memberRow(body, 'Sample Member 19-1').textContent!.includes('4Ps member since'));
    expect(memberRow(body, 'Sample Member 19-1').querySelector('.ln')!.textContent!.trim()).toBe(
      'Father · Prefer not to say · 4Ps member since March 2019',
    );
    // Never counted as male or female.
    expect(body.querySelector('app-age-cards')!.textContent).toContain('1 prefers not to say');

    // Once something is recorded, the empty choice is gone. Taking 4Ps away takes the date with it.
    edit();
    expect(choices()).toEqual(['Male', 'Female', 'Prefer not to say']);
    expect([since('year')!.value, since('month')!.value]).toEqual(['2019', '03']);
    tick(form(), '4Ps beneficiary');
    harness.detectChanges();
    expect(since('year')).toBeNull();
    click('Save the member');
    await settle(() => patches().length === 2);
    expect(patches()[1]).toEqual({ is_four_ps_beneficiary: false, four_ps_since: null, expected_version: 2 });
  });

  it('a member’s civil status reads "Choose" only while nothing is recorded (2 Jan 2027)', async () => {
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1') && text().includes('Edit the household'));
    const edit = () => {
      Array.from(memberRow(body, 'Sample Member 19-1').querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent!.trim() === 'Edit')!
        .click();
      harness.detectChanges();
    };
    const civil = () =>
      Array.from(body.querySelectorAll('form.mform label'))
        .find((l) => l.textContent!.startsWith('Civil status'))!
        .querySelector('select')!;
    const choices = () => Array.from(civil().options).map((o) => o.textContent!.trim());
    edit();
    expect(choices()).toEqual(['Choose', 'Single', 'Married', 'Widowed', 'Separated', 'Divorced']);
    change(civil(), 'Married');
    harness.detectChanges();
    click('Save the member');
    await settle(() => text().includes('Sample Member 19-1 saved.'));
    expect(api.calls.find((c) => c.method === 'PATCH' && c.path.includes('/members/'))!.body).toEqual({
      civil_status: 'Married',
      expected_version: 1,
    });
    edit();
    expect(choices()).toEqual(['Single', 'Married', 'Widowed', 'Separated', 'Divorced']);
    expect(civil().value).toBe('Married');
  });

  it('prints one sheet with the home and everybody listed, also for somebody who may only look (2 Jan 2027)', async () => {
    Object.assign(db.details[RESIDENT19], { fourPsSince: '2019-03' });
    Object.assign(db.household.info, { housing_ownership: 'Owned', number_of_rooms: 2 });
    Object.assign(db.household.families[0].members[0], { sex: 'Prefer not', age: 68, deceased_on: '2026-11-18' });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    try {
      const { settle, body, click } = await open('viewer', '/residents/household/' + HOUSEHOLD);
      // It waits for the head's own record, or the paper would say "Not recorded" for them.
      const button = () =>
        Array.from(body.querySelectorAll<HTMLButtonElement>('.hhead .acts button')).find(
          (b) => b.textContent!.trim() === 'Print this household',
        );
      await settle(() => button()?.disabled === false);
      click('Print this household');
      expect(print).toHaveBeenCalledOnce();
      const sheet = body.querySelector('.print-sheet')!;
      expect(sheet.querySelector('h1')!.textContent).toBe('Sample 19 household');
      expect(sheet.querySelector('.ps-org')!.textContent).toBe('Milagros, Masbate · People & services');
      expect(Array.from(sheet.querySelectorAll('.ps-head .ps-line')).map((p) => p.textContent)).toEqual([
        'Barangay Matanglad · Purok 2 · 1 family · 3 people · updated 4 Oct 2026',
        'Address: Purok 2, Barangay Matanglad, Milagros, Masbate',
      ]);
      const [home, family] = Array.from(sheet.querySelectorAll('.ps-section'));
      const rows = (part: Element) =>
        Array.from(part.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent));
      // Two facts beside each other, so the paper is used.
      expect(rows(home)).toContainEqual(['Housing', 'Owned', 'Water', 'Not recorded']);
      expect(rows(home)).toContainEqual(['Rooms', '2', 'Internet', 'Not recorded']);
      expect(family.querySelector('h2')!.textContent).toBe('Sample 19 family');
      expect(Array.from(family.querySelectorAll('th')).map((t) => t.textContent)).toEqual([
        'Name',
        'Relationship',
        'Sex',
        'Age',
        'Work',
        'Sectors',
      ]);
      expect(rows(family)).toEqual([
        ['Sample Resident 19', 'Head', 'Female', '25', 'Student', '4Ps beneficiary since March 2019'],
        ['Sample Member 19-1 (deceased 18 Nov 2026)', 'Father', 'Prefer not to say', '68', 'Construction Worker', 'Senior citizen'],
        ['Sample Member 19-2', 'Mother', 'Not recorded', 'Not recorded', 'Sari-Sari Store Vendor', 'None recorded'],
      ]);
      expect(sheet.querySelector('.ps-foot')!.textContent).toMatch(/ — confidential$/);
      window.dispatchEvent(new Event('afterprint'));
      expect(body.querySelector('.print-sheet')).toBeNull();
    } finally {
      print.mockRestore();
    }
  });

  // Combine two households into one (testers, 2 Jan 2027). The card has its own tests; these are the page around it.
  const CRUZ = '5f0f6a3e-1111-4222-8333-0000000000c2';
  const wasCombined = {
    household_id: CRUZ,
    family_name: 'Cruz Family',
    head_name: 'Maria Cruz',
    head_account_id: 'acct-maria',
    at: '2027-01-02T01:00:00.000Z',
  };
  /** What the server would say about this household and the Cruz one, with one of the two heads. */
  function combineAnswer(maria: boolean): CombinePreview {
    const home = (id: string, family_name: string, account_id: string, name: string, resident_no: string, people: number): CombineHome => ({
      id,
      family_name,
      head: { account_id, name, resident_no, uses_app: true, verified: false, available: true },
      barangay: 'Matanglad',
      purok: 'Purok 2',
      address: null,
      people,
    });
    return {
      households: [
        home(HOUSEHOLD, 'Sample 19', RESIDENT19, 'Sample Resident 19', 'MM-RES-2024-9002', 3),
        home(CRUZ, 'Cruz Family', 'acct-maria', 'Maria Cruz', 'MM-RES-2024-9113', 1),
      ],
      head: maria ? 'acct-maria' : RESIDENT19,
      staying_id: maria ? CRUZ : HOUSEHOLD,
      staying: [{ id: 's1', name: maria ? 'Maria Cruz' : 'Sample Resident 19', relationship: 'Head', state: null }],
      joining: [
        {
          person: 'head',
          name: maria ? 'Sample Resident 19' : 'Maria Cruz',
          age: null,
          sex: null,
          relationship_now: null,
          state: null,
          already_listed: false,
          match: null,
        },
      ],
      named_only: [],
      people_after: 4,
      blocks: [],
      warnings: [],
      seen: 'seen-1',
    };
  }
  /** Types the other family's name in the open card, chooses it and gives the one who joins a relationship. */
  async function fillIn(p: Awaited<ReturnType<typeof open>>) {
    const q = p.body.querySelector<HTMLInputElement>('input[name="hcb-q"]')!;
    type(q, 'cruz');
    p.harness.detectChanges();
    p.click('Find');
    await p.settle(() => !!p.body.querySelector('.cmb-hits button'));
    p.click('Choose');
    await p.settle(() => !!p.body.querySelector('.cmb-names select'));
    change(p.body.querySelector<HTMLSelectElement>('.cmb-names select')!, 'Sibling');
    p.harness.detectChanges();
  }

  it('the list’s link opens the card once; after the save the page stays here and says what happened', async () => {
    const url = '/residents/household/' + HOUSEHOLD;
    db.households.push({ ...db.households[0], id: CRUZ, family_name: 'Cruz Family', head_name: 'Maria Cruz', members: 1 });
    db.combine = { preview: combineAnswer(false), after: { counts: { families: 1, residents: 4 }, combined: [wasCombined] } };
    const p = await open('sa', url + '?combine=1');
    // The address loses it, so loading the page again doesn't open the card again.
    await p.settle(() => !!p.body.querySelector('#hcb-h') && p.router.url === url);
    await fillIn(p);
    // Something was chosen: another form asks before it takes the place.
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    p.click('Edit the household');
    expect(ask).toHaveBeenCalledWith('This isn’t saved yet. Leave it and discard what you entered?');
    ask.mockRestore();
    expect(p.body.querySelector('#hcb-h')).not.toBeNull();

    p.click('Combine the households');
    p.click('Combine');
    const said =
      'The Cruz household was combined with the Sample 19 household. 4 people are in it now, and Sample Resident 19 is the head.';
    await p.settle(() => p.text().includes(said));
    expect(calls(url.replace('/residents/household', '/staff/households') + '/combine').pop()!.body).toEqual({
      other_id: CRUZ,
      head_account_id: RESIDENT19,
      seen: 'seen-1',
      people: [{ person: 'head', relationship_to_head: 'Sibling' }],
      remove_named: [],
    });
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text)
        .join(' '),
    ).toContain(said);
    expect(p.body.querySelector('#hcb-h')).toBeNull();
    expect(p.router.url).toBe(url);
    expect(p.body.querySelector('.hhead .sub')!.textContent).toContain('4 people');
    // The line that stays on the page says the same: it waits until the green one is gone.
    expect(p.text()).not.toContain('was combined with this one on 2 Jan 2027.');
  });

  it('when the other household is the one that stays, the page moves over to it', async () => {
    db.households.push({ ...db.households[0], id: CRUZ, family_name: 'Cruz Family', head_name: 'Maria Cruz', members: 1 });
    db.combine = {
      preview: combineAnswer(true),
      after: {
        id: CRUZ,
        head: { account_id: 'acct-maria', resident_no: 'MM-RES-2024-9113', name: 'Maria Cruz' },
        families: db.household.families.map((f) => ({ ...f, family_name: 'Cruz Family', head_name: 'Maria Cruz' })),
        counts: { families: 1, residents: 4 },
      },
    };
    const p = await open('sa', '/residents/household/' + HOUSEHOLD);
    await p.settle(() => p.text().includes('Combine with another household'));
    p.click('Combine with another household');
    await fillIn(p);
    p.click('Combine the households');
    p.click('Combine');
    await p.settle(() => p.router.url === '/residents/household/' + CRUZ && calls('/staff/households/' + CRUZ).length > 0);
    await p.settle(() => p.text().includes('The Sample 19 household was combined with the Cruz household.'));
    expect(p.body.querySelector('h1')!.textContent!.trim()).toBe('Cruz Family household');
    expect(p.body.querySelector('#hcb-h')).toBeNull();
  });

  it('after a lost answer, leaving asks with its own words, also when there was nothing to choose', async () => {
    db.households.push({ ...db.households[0], id: CRUZ, family_name: 'Cruz Family', head_name: 'Maria Cruz', members: 1 });
    const preview = combineAnswer(false);
    // Maria is listed here already, so nobody has to be given a relationship.
    db.combine = { preview: { ...preview, joining: [{ ...preview.joining[0], already_listed: true }] }, after: {} };
    api.on((c) => (c.method === 'POST' && c.path.endsWith('/combine') ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const p = await open('sa', '/residents/household/' + HOUSEHOLD);
    await p.settle(() => p.text().includes('Combine with another household'));
    p.click('Combine with another household');
    type(p.body.querySelector<HTMLInputElement>('input[name="hcb-q"]')!, 'cruz');
    p.harness.detectChanges();
    p.click('Find');
    await p.settle(() => !!p.body.querySelector('.cmb-hits button'));
    p.click('Choose');
    await p.settle(() => p.text().includes('Maria Cruz is already listed here.'));
    p.click('Combine the households');
    p.click('Combine');
    await p.settle(() => p.text().includes('We don’t know if the households were combined. Press Combine again'));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      p.click('Cancel');
      expect(ask.mock.calls).toEqual([['We don’t know if the households were combined. Leave anyway? Open the household again to check.']]);
      expect(p.body.querySelector('#hcb-h')).not.toBeNull();
      // Left all the same: the household is read again, because it may have been combined.
      ask.mockReturnValue(true);
      const read = () => calls('/staff/households/' + HOUSEHOLD).filter((c) => c.method === 'GET').length;
      const before = read();
      p.click('Cancel');
      await p.settle(() => read() > before);
      expect(p.body.querySelector('#hcb-h')).toBeNull();
    } finally {
      ask.mockRestore();
    }
  });

  it('a change refused because the household was combined meanwhile links to it, and keeps what was typed', async () => {
    const message = 'The Sample 19 household was already combined with the Cruz household. Open that household to make the change there.';
    let refuse = true;
    api.on(
      (c) =>
        refuse && c.method === 'PATCH' && c.path.includes('/members/')
          ? envelope(409, 'HOUSEHOLD_COMBINED', message, { details: { household_id: CRUZ } })
          : undefined,
      true,
    );
    const { settle, text, body, click, harness } = await open('sa', '/residents/household/' + HOUSEHOLD);
    await settle(() => text().includes('Sample Member 19-1') && text().includes('Edit the household'));
    Array.from(memberRow(body, 'Sample Member 19-1').querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === 'Edit')!
      .click();
    harness.detectChanges();
    const work = () => field(body.querySelector<HTMLElement>('form.mform')!, 'Occupation')!;
    type(work(), 'Fisherman');
    harness.detectChanges();
    click('Save the member');
    await settle(() => text().includes(message));
    const link = () => body.querySelector('p.note[role=alert] a');
    expect([link()!.textContent, link()!.getAttribute('href')]).toEqual(['Open that household', '/residents/household/' + CRUZ]);
    expect(work().value).toBe('Fisherman');
    // The link belongs to that refusal only.
    refuse = false;
    click('Save the member');
    await settle(() => text().includes('Sample Member 19-1 saved.'));
    expect(link()).toBeNull();
  });

  it('when the open household was combined by somebody else, "Choose another household" moves the page to the one that stays', async () => {
    const url = '/residents/household/' + HOUSEHOLD;
    db.households.push({ ...db.households[0], id: CRUZ, family_name: 'Cruz Family', head_name: 'Maria Cruz', members: 1 });
    const p = await open('sa', url);
    await p.settle(() => p.text().includes('Combine with another household'));
    const message = 'The Sample 19 household was already combined with the Cruz household. Maria Cruz is the head.';
    const now = {
      ...structuredClone(db.household),
      id: CRUZ,
      head: { account_id: 'acct-maria', resident_no: 'MM-RES-2024-9113', name: 'Maria Cruz' },
      combined: [
        {
          household_id: HOUSEHOLD,
          family_name: 'Sample 19',
          head_name: 'Sample Resident 19',
          head_account_id: RESIDENT19,
          at: '2027-01-02T01:00:00.000Z',
        },
      ],
    };
    api.on(
      (c) =>
        c.path === '/staff/households/' + HOUSEHOLD + '/combine'
          ? envelope(409, 'HOUSEHOLD_COMBINED', message, { details: { household_id: CRUZ } })
          : c.method === 'GET' && ['/staff/households/' + HOUSEHOLD, '/staff/households/' + CRUZ].includes(c.path)
            ? { status: 200, body: now }
            : undefined,
      true,
    );
    p.click('Combine with another household');
    type(p.body.querySelector<HTMLInputElement>('input[name="hcb-q"]')!, 'cruz');
    p.harness.detectChanges();
    p.click('Find');
    await p.settle(() => !!p.body.querySelector('.cmb-hits button'));
    p.click('Choose');
    await p.settle(() => p.text().includes(message));
    p.click('Choose another household');
    await p.settle(() => p.router.url === '/residents/household/' + CRUZ && !p.body.querySelector('#hcb-h'));
    expect(p.text()).toContain('The Sample 19 household (Sample Resident 19) was combined with this one on 2 Jan 2027.');
  });

  it('an old link to a household that was combined opens the one that stays, under its own address', async () => {
    Object.assign(db.household, { combined: [wasCombined] });
    api.on((c) => (c.path === '/staff/households/' + CRUZ ? { status: 200, body: db.household } : undefined), true);
    const { settle, text, router } = await open('sa', '/residents/household/' + CRUZ);
    await settle(() => router.url === '/residents/household/' + HOUSEHOLD && text().includes('Sample Member 19-1'));
    expect(text()).toContain('The Cruz household (Maria Cruz) was combined with this one on 2 Jan 2027.');
  });
});
