import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { envelope, fakeBackend } from '../../../testing/fake-api';
import { fakeRetention } from '../../../testing/fake-settings';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fmtDate } from '../../core/dates';
import { deletedText, periodDays, periodOf, periodText } from '../../core/retention';
import { Toasts } from '../../core/toast';

const DAY = 86_400_000;
const LAW = 'SB Resolution 12-2027';

describe('Data retention in words and days', () => {
  it('sends days that are never shorter than what was typed', () => {
    expect([1, 2, 3, 4, 10].map((n) => periodDays(n, 'years'))).toEqual([366, 731, 1096, 1461, 3653]);
    expect([1, 6, 11, 12, 18].map((n) => periodDays(n, 'months'))).toEqual([31, 184, 337, 366, 550]);
    expect(periodDays(45, 'days')).toBe(45);
  });
  it('says days the way people do, also those an older rule was typed in', () => {
    const said = {
      1: '1 day',
      30: '30 days',
      184: '6 months (184 days)',
      365: '1 year',
      366: '1 year',
      400: '400 days',
      3650: '10 years',
      3653: '10 years',
      36160: '99 years',
    };
    for (const [days, text] of Object.entries(said)) expect(periodText(Number(days))).toBe(text);
    expect(periodText(1234)).toBe('1,234 days');
    for (let n = 1; n < 100; n++) expect(periodOf(periodDays(n, 'years'))).toEqual({ n, unit: 'years' });
    for (let n = 1; n < 12; n++) expect(periodOf(periodDays(n, 'months'))).toEqual({ n, unit: 'months' });
  });
  it('names what a clean-up deleted, and nothing when it deleted nothing', () => {
    const run = (deleted: Record<string, number>) => deletedText({ at: '', files_expired: 0, deleted, skipped: [] });
    expect(run({ document_requests: 12, payments: 1, verification_documents: 0 })).toBe('12 document requests and 1 payment');
    expect(run({ document_requests: 0 })).toBe('');
  });
});

describe('Settings › Data retention (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;

  async function open(who = 'sa', url = '/settings/data-retention') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    /** What is read there, with a space between two elements as the page shows them apart. */
    const words = (el: Element | null | undefined) => {
      const out: string[] = [];
      const walk = el ? document.createTreeWalker(el, NodeFilter.SHOW_TEXT) : null;
      while (walk?.nextNode()) out.push(walk.currentNode.textContent ?? '');
      return out.join(' ').replace(/\s+/g, ' ').trim();
    };
    const page = () => words(body.querySelector('main'));
    const row = (name: string) => {
      const tr = [...body.querySelectorAll<HTMLElement>('main tbody tr')].find((x) => words(x.querySelector('.what b')) === name);
      if (!tr) throw new Error('No row ' + name + ' in: ' + page());
      return { tr, text: words(tr), press: (label: string) => press(label, tr) };
    };
    const press = (label: string, within: Element = body) => {
      const b = [...within.querySelectorAll<HTMLButtonElement>('button')].find((x) => words(x) === label);
      if (!b) throw new Error('No button ' + label + ' in: ' + [...within.querySelectorAll('button')].map(words).join(' | '));
      b.click();
      harness.detectChanges();
      return b;
    };
    const box = () => body.querySelector<HTMLElement>('main .panel');
    const heads = () => [...body.querySelectorAll('main thead th')].map(words);
    const choose = (value: 'keep' | 'delete') => {
      const el = box()!.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
      el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      el.click();
      harness.detectChanges();
    };
    const type = (sel: string, v: string) => {
      const el = box()!.querySelector<HTMLInputElement>(sel)!;
      el.dispatchEvent(new Event('keydown', { bubbles: true }));
      el.value = v;
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      harness.detectChanges();
    };
    const fill = (n: string, unit: string, basis = LAW) => {
      choose('delete');
      type('.line input', n);
      type('.line select', unit);
      type('textarea', basis);
    };
    await settle(() => !!body.querySelector('main tbody tr') || !!body.querySelector('main [role="alert"]'));
    return { harness, body, settle, words, page, row, press, box, heads, choose, type, fill, boxText: () => words(box()) };
  }
  const puts = () => api.calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/staff/settings/retention/'));
  const dues = () => api.calls.filter((c) => c.path.endsWith('/due'));

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('says plainly that nothing is deleted without a rule, and what each kind holds (S5, S19, S20, W66)', async () => {
    fakeRetention(api);
    const { page, row, body, words, heads } = await open();
    expect(page()).toContain('None of these is deleted: each one is kept until a rule is set here.');
    expect(words(body.querySelector('main table'))).not.toMatch(/Default|Always,|To be set|Basis|Nobody yet/);
    expect(body.querySelector('main table .pill')).toBeNull();
    expect(heads()).toEqual(['Records', 'How many', 'Oldest from', 'Rule', 'Change']);
    expect(row('Payments').text).toContain('1,204 3 Nov 2025 Kept, no rule yet Set a rule');
    expect(row('Document requests').text).toContain('None yet – Kept, no rule yet');
    expect(row('Audit log').text).toContain('Not counted');
    expect(row('Verification documents').text).toContain('The ID photo and the selfie a resident sends to be verified.');
    expect(row('Incident reports from the older app').text).toContain('Today’s reports have no rule yet and are always kept.');
    expect(row('Resident profiles').text).toContain('Kept, no rule yet Also when the resident asks to have the account deleted.');
    expect(page()).toContain('Staff notices 90 days');
    expect(page()).toContain('Relief requests, evacuation records, advisories sent');
  });

  it('opens a rule beside the list with one press anywhere on its row, and gives the keys back to its button (W67)', async () => {
    fakeRetention(api);
    const { harness, row, box, boxText, press } = await open();
    row('Payments').tr.querySelector<HTMLElement>('.what')!.click();
    harness.detectChanges();
    expect(boxText()).toContain('How long to keep payments What residents paid, with receipt numbers and refunds.');
    expect(box()!.contains(document.activeElement)).toBe(true);
    press('Cancel');
    expect(box()).toBeNull();
    expect(row('Payments').tr.contains(document.activeElement)).toBe(true);
  });

  it('keeps the period that was typed: it is saved, sent and shown (S2)', async () => {
    const server = fakeRetention(api);
    const { row, box, boxText, fill, press, settle, page } = await open();
    row('Payments').press('Set a rule');
    expect(boxText()).toContain('How long to keep payments');
    // Nothing is chosen for them, and the period is only asked with Delete.
    expect(box()!.querySelectorAll('input:checked')).toHaveLength(0);
    expect(box()!.querySelector('.line')).toBeNull();
    fill('10', 'years');
    press('Next');
    await settle(() => boxText().includes('41 payments are that old by then, the oldest counted from 4 Mar 2022.'));
    expect(dues()[0].search).toBe('?keep_days=3653');
    expect(puts()).toHaveLength(0);
    press(boxText().match(/Save, start on \d+ \w+ \d+/)![0]);
    await settle(() => !box());
    expect(puts()[0].body).toEqual({ action: 'delete', keep_days: 3653, basis: LAW, expected_version: 0 });
    const starts = fmtDate(server.rules['payments'].starts_at!);
    expect(row('Payments').text).toContain(`Deleted 10 years after they are finished Starts on ${starts}. Until then nothing is deleted.`);
    expect(row('Payments').text).toContain(LAW + ' · Super Admin');
    expect(row('Payments').text).toContain('1,204 3 Nov 2025');
    expect(page()).toContain('Saved. Payments: deleted 10 years after they are finished. Starts on ' + starts);
    expect(page()).toContain('1 of 7 has a rule. The others are kept until one is set.');
  });

  it('asks before anything can be deleted: how many, the oldest, from when, and that it is for good (S1, S9)', async () => {
    fakeRetention(api);
    const { row, boxText, fill, press, settle, box } = await open();
    row('Assistance applications').press('Set a rule');
    fill('3', 'years');
    press('Next');
    await settle(() => boxText().includes('41 assistance applications'));
    const said = boxText();
    expect(said).toContain('Delete assistance applications 3 years after they are finished?');
    expect(said).toContain('3 more are that old but stay for now: an appeal is still possible, or money is still owed back');
    expect(said).toContain('Of help that was given, who got it and when stays on record, so nobody gets it twice.');
    expect(said).toContain('Overviews and reports of those years then count fewer rejected and cancelled applications.');
    expect(said).toMatch(/This starts on .+\. Until then nothing changes, and you can stop it on this page\./);
    expect(said).toContain('What is deleted can’t be brought back.');
    // Back keeps what was typed; nothing was sent.
    press('Back');
    expect(box()!.querySelector<HTMLInputElement>('.line input')!.value).toBe('3');
    expect(box()!.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(LAW);
    expect(puts()).toHaveLength(0);
  });

  it('says so when no record is that old, and saves nothing while the number is not known', async () => {
    const server = fakeRetention(api);
    server.due = { count: 0, oldest_at: null, kept_back: 0 };
    let down = true;
    api.on((c) => (down && c.path.endsWith('/due') ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const { row, boxText, fill, press, settle, box } = await open();
    row('Document requests').press('Set a rule');
    fill('5', 'years');
    press('Next');
    await settle(() => boxText().includes('We couldn’t count how many records this would delete.'));
    expect([...box()!.querySelectorAll('.end button')].map((b) => b.textContent!.trim())).toEqual(['Back', 'Try again']);
    down = false;
    press('Try again');
    await settle(() => boxText().includes('None is that old yet.'));
    expect(boxText()).not.toContain('more');
  });

  it('counts a paid request that stays as long as its payment is kept on its own', async () => {
    const server = fakeRetention(api);
    server.due = { count: 4, oldest_at: null, kept_back: 13, kept_for_payment: 12 };
    const { row, boxText, fill, press, settle } = await open();
    row('Document requests').press('Set a rule');
    fill('3', 'years');
    press('Next');
    await settle(() => boxText().includes('4 document requests are that old'));
    expect(boxText()).toContain('1 more is that old but stays for now: an appeal is still possible, or money is still owed back');
    expect(boxText()).toContain('12 more are that old but stay as long as their payments are kept.');
  });

  it('keeps for good without a question or a period', async () => {
    fakeRetention(api);
    const { row, choose, type, press, settle, box } = await open();
    row('Document requests').press('Set a rule');
    choose('keep');
    type('textarea', LAW);
    press('Save');
    await settle(() => !box());
    expect(puts()[0].body).toEqual({ action: 'keep', keep_days: null, basis: LAW, expected_version: 0 });
    expect(dues()).toHaveLength(0);
    expect(row('Document requests').text).toContain('Kept for good');
    expect(row('Document requests').text).not.toContain('Stop it');
  });

  it('names what is missing before anything is sent, and the smallest period (S18, S21)', async () => {
    fakeRetention(api);
    const { row, box, boxText, choose, type, fill, press, settle } = await open();
    row('Verification documents').press('Set a rule');
    expect(box()!.querySelectorAll('.req-mark')).toHaveLength(2);
    press('Save');
    expect(boxText()).toContain('Choose what happens to them.');
    expect(boxText()).toContain('Write the legal basis or the LGU’s decision, in at least 5 characters.');
    choose('delete');
    for (const [n, problem] of [
      ['', 'Write a whole number, for example 3.'],
      ['1.5', 'Write a whole number, for example 3.'],
      ['0', 'Write a whole number, for example 3.'],
      ['29', 'Keep verification documents for at least 30 days.'],
      ['40000', 'The longest period is 99 years.'],
    ]) {
      fill(n, 'days', 'RA 1');
      expect(boxText()).toContain(problem);
      expect(boxText()).toContain('in at least 5 characters.');
    }
    press('Next');
    expect(dues()).toHaveLength(0);
    fill('30', 'days', 'RA 10');
    press('Next');
    await settle(() => dues().length === 1);
    expect(dues()[0].search).toBe('?keep_days=30');
  });

  it('a year is enough where a year is the least, eleven months are not', async () => {
    fakeRetention(api);
    const { row, boxText, fill, press, settle } = await open();
    row('Payments').press('Set a rule');
    fill('11', 'months');
    press('Next');
    expect(boxText()).toContain('Keep payments for at least 1 year.');
    fill('1', 'years');
    press('Next');
    await settle(() => dues().length === 1);
    expect(dues()[0].search).toBe('?keep_days=366');
  });

  it('never offers Delete for the audit log, and says why (S18)', async () => {
    fakeRetention(api);
    const { row, box, boxText, type, press, settle } = await open();
    row('Audit log').press('Set a rule');
    expect(box()!.querySelector('input[value="delete"]')).toBeNull();
    expect(boxText()).toContain('Audit entries are never deleted. They show who did what.');
    type('textarea', LAW);
    press('Save');
    await settle(() => !box());
    expect(puts()[0].body).toMatchObject({ action: 'keep', keep_days: null });
  });

  it('a profile is only deleted when the resident asks for it (S4)', async () => {
    const server = fakeRetention(api);
    server.set('resident_profiles', { action: 'delete', keep_days: 1827 });
    const { row, boxText, fill, press, settle } = await open();
    expect(row('Resident profiles').text).toContain('Deleted when the resident asks for it, from 5 years after they registered');
    row('Resident profiles').press('Change');
    fill('2', 'years');
    press('Next');
    await settle(() => boxText().includes('Delete a resident’s profile when they ask for it? Only from 2 years after they registered'));
    expect(boxText()).not.toMatch(/that old/);
  });

  it('a longer period needs no question; a shorter one does', async () => {
    const server = fakeRetention(api);
    server.set('payments', { action: 'delete', keep_days: 3653, basis: LAW });
    const { row, box, fill, press, settle } = await open();
    row('Payments').press('Change');
    fill('12', 'years');
    press('Save');
    await settle(() => !box());
    expect(dues()).toHaveLength(0);
    expect(puts()[0].body).toMatchObject({ keep_days: 4383 });
    expect(row('Payments').text).not.toContain('Starts on');
    row('Payments').press('Change');
    fill('11', 'years');
    press('Next');
    await settle(() => dues().length === 1);
  });

  it('sends nothing when nothing was changed (S24)', async () => {
    const server = fakeRetention(api);
    // Typed as 3,650 days on the older page: it reads 10 years, and saving it unchanged doesn't make it 3,653.
    server.set('payments', { action: 'delete', keep_days: 3650, basis: LAW });
    const { row, box, press, page, type, settle } = await open();
    expect(row('Payments').text).toContain('Deleted 10 years after they are finished');
    row('Payments').press('Change');
    press('Save');
    expect(box()).toBeNull();
    expect(page()).toContain('Nothing was changed.');
    expect(puts()).toHaveLength(0);
    row('Payments').press('Change');
    type('textarea', LAW + ', section 4');
    press('Save');
    await settle(() => puts().length === 1);
    expect(puts()[0].body).toMatchObject({ keep_days: 3650, basis: LAW + ', section 4' });
  });

  it('an old Archive rule reads as what it does, and asks for a choice at the next change (S3)', async () => {
    const server = fakeRetention(api);
    server.set('document_requests', { action: 'archive', keep_days: 1825, basis: LAW });
    const { row, box, boxText } = await open();
    expect(row('Document requests').text).toContain('Kept, nothing is deleted');
    row('Document requests').press('Change');
    expect(box()!.querySelectorAll('input:checked')).toHaveLength(0);
    expect(boxText()).not.toContain('Archive');
  });

  it('on a server that doesn’t delete safely yet Delete is shown with the reason, and Keep still works', async () => {
    const server = fakeRetention(api, false);
    server.set('incident_reports', { action: 'delete', keep_days: 1825, basis: LAW });
    const { row, box, boxText, choose, type, press, settle, page, heads } = await open();
    // It doesn't say how many there are, so the page doesn't either.
    expect(heads()).toEqual(['Records', 'Rule', 'Change']);
    // What such a server really does: it counts from the day the report was sent.
    expect(row('Incident reports from the older app').text).toContain('Deleted 5 years after they were sent');
    row('Payments').press('Set a rule');
    expect(box()!.querySelector<HTMLInputElement>('input[value="delete"]')!.disabled).toBe(true);
    expect(boxText()).toContain('Deleting by itself comes with the next update of the server.');
    choose('keep');
    type('textarea', LAW);
    press('Save');
    await settle(() => !box());
    expect(row('Payments').text).toContain('Kept for good');
    // An old Delete rule counts today, so it never reads as something still to come. It can only be turned into Keep.
    row('Incident reports from the older app').press('Change');
    expect(boxText()).toContain('This rule counts already. To stop it, choose Keep for good.');
    expect(boxText()).not.toContain('comes with the next update');
    type('textarea', LAW + ', section 2');
    press('Save');
    expect(boxText()).toContain('Choose Keep for good to stop it. Cancel leaves it as it is.');
    choose('keep');
    press('Save');
    await settle(() => !box());
    expect(puts().map((c) => (c.body as { action: string }).action)).toEqual(['keep', 'keep']);
    expect(page()).not.toContain('It runs once a day');
  });

  it('stops a new rule in one press while it waits: the one before is back (S1)', async () => {
    const server = fakeRetention(api);
    const later = new Date(Date.now() + 5 * DAY).toISOString();
    server.set('payments', { action: 'delete', keep_days: 3653, basis: 'COA Circular 2012-001' });
    const { version: _v, record: _r, label: _l, ...before } = server.rules['payments'];
    server.set('payments', { action: 'delete', keep_days: 1096, basis: LAW, starts_at: later, previous: before });
    server.set('document_requests', {
      action: 'delete',
      keep_days: 1096,
      basis: LAW,
      starts_at: later,
      previous: { ...before, action: 'keep', keep_days: null, basis: null, status: 'To be set', set_by: null, set_at: null },
    });
    const { row, page, settle } = await open();
    expect(row('Payments').text).toContain(`Starts on ${fmtDate(later)}. Until then: deleted 10 years after they are finished.`);
    row('Payments').press('Stop it');
    await settle(() => page().includes('Stopped. Payments, as before: deleted 10 years after they are finished.'));
    expect(row('Payments').text).toContain('COA Circular 2012-001');
    expect(row('Payments').text).not.toContain('Stop it');
    row('Document requests').press('Stop it');
    await settle(() => page().includes('Stopped. Document requests, as before: nothing is deleted.'));
    expect(row('Document requests').text).toContain('Kept, no rule yet');
    const stops = api.calls.filter((c) => c.path.endsWith('/stop'));
    expect(stops.map((c) => c.body)).toEqual([{ expected_version: 2 }, { expected_version: 1 }]);
  });

  it('says so when the rule already started, and shows how it is now', async () => {
    const server = fakeRetention(api);
    const soon = new Date(Date.now() + DAY).toISOString();
    server.set('payments', { action: 'delete', keep_days: 1096, basis: LAW, starts_at: soon, previous: null });
    const { row, page, settle } = await open();
    server.rules['payments'].starts_at = null;
    row('Payments').press('Stop it');
    await settle(() => page().includes('This rule has already started, so it can’t be stopped any more.'));
    expect(row('Payments').text).not.toContain('Stop it');
  });

  it('after a lost answer it looks before it says anything (S24)', async () => {
    const server = fakeRetention(api);
    const { row, box, boxText, choose, type, press, settle, page } = await open();
    // Saved, only the answer got lost.
    server.lose = true;
    row('Payments').press('Set a rule');
    choose('keep');
    type('textarea', LAW);
    press('Save');
    await settle(() => !box());
    expect(page()).toContain('Saved. Payments: kept for good.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toEqual(['The rule for payments is saved.']);
    expect(puts()).toHaveLength(1);
    // Never arrived: nothing was changed, and what was typed is still there.
    let down = true;
    api.on((c) => (down && c.method === 'PUT' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    row('Document requests').press('Set a rule');
    choose('keep');
    type('textarea', LAW);
    press('Save');
    await settle(() => boxText().includes('Nothing was changed; press the button again.'));
    expect(box()!.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(LAW);
    down = false;
    press('Save');
    await settle(() => !box());
    expect(server.rules['document_requests'].version).toBe(1);
  });

  it('a second press after a lost answer finds its own first one, not "someone else" (S24)', async () => {
    const server = fakeRetention(api);
    const { row, box, boxText, choose, type, press, settle, page } = await open();
    let down = true;
    api.on((c) => (down && c.method === 'GET' && c.path === '/staff/settings/retention' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    server.lose = true;
    row('Payments').press('Set a rule');
    choose('keep');
    type('textarea', LAW);
    press('Save');
    await settle(() => boxText().includes('We don’t know if it was saved'));
    down = false;
    press('Save');
    await settle(() => !box());
    expect(page()).toContain('Saved. Payments: kept for good.');
    expect(page()).not.toContain('Somebody else');
    expect(server.rules['payments'].version).toBe(1);
  });

  it('somebody else’s rule is named, and what was typed stays (S32)', async () => {
    const server = fakeRetention(api);
    const { row, box, boxText, choose, type, press, settle } = await open();
    row('Payments').press('Set a rule');
    server.set('payments', { action: 'delete', keep_days: 1827, basis: 'COA Circular 2012-001' });
    choose('keep');
    type('textarea', LAW);
    press('Save');
    await settle(() => boxText().includes('MSWDO Staff 2 changed this rule while you had it open.'));
    expect(boxText()).toContain('It now says: deleted 5 years after they are finished (COA Circular 2012-001).');
    expect(box()!.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(LAW);
    press('Save');
    await settle(() => !box());
    expect(puts().map((c) => (c.body as { expected_version: number }).expected_version)).toEqual([0, 1]);
  });

  it('asks before something typed is lost, on Cancel and on the way out (S36)', async () => {
    fakeRetention(api);
    const { row, box, type, press, harness } = await open();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    row('Payments').press('Set a rule');
    press('Cancel');
    expect(ask).not.toHaveBeenCalled(); // nothing typed, nothing asked
    row('Payments').press('Set a rule');
    type('textarea', LAW);
    press('Cancel');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(box()).not.toBeNull();
    await harness.navigateByUrl('/settings/branding').catch(() => undefined);
    expect(TestBed.inject(Router).url).toBe('/settings/data-retention');
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockReturnValue(true);
    press('Cancel');
    expect(box()).toBeNull();
  });

  it('a rule typed when the sign-in ended stands there again for the same person, not saved (26 Dec 2026)', async () => {
    fakeRetention(api);
    const { row, box, boxText, fill, settle } = await open();
    row('Document requests').press('Set a rule');
    fill('3', 'years');
    const access = TestBed.inject(AccessService);
    access.signOut();
    await settle(() => !box());
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await settle(() => !!box());
    expect(box()!.querySelector<HTMLInputElement>('.line input')!.value).toBe('3');
    expect(box()!.querySelector<HTMLSelectElement>('.line select')!.value).toBe('years');
    expect(box()!.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(LAW);
    expect(boxText()).toContain('What you typed before is back. It isn’t saved yet.');
    expect(puts()).toHaveLength(0);
  });

  it('it also comes back when the first read after the sign-in fails and Try again works (26 Dec 2026)', async () => {
    fakeRetention(api);
    let down = false;
    api.on((c) => (down && c.path === '/staff/settings/retention' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const { row, box, boxText, fill, press, page, settle } = await open();
    row('Document requests').press('Set a rule');
    fill('3', 'years');
    const access = TestBed.inject(AccessService);
    access.signOut();
    await settle(() => !box());
    down = true;
    await access.signInWithPassword('sa@milagros-admin.test', 'demo');
    await settle(() => page().includes('Try again'));
    expect(box()).toBeNull();
    down = false;
    press('Try again');
    await settle(() => !!box());
    expect(box()!.querySelector<HTMLInputElement>('.line input')!.value).toBe('3');
    expect(boxText()).toContain('What you typed before is back. It isn’t saved yet.');
    expect(puts()).toHaveLength(0);
  });

  it('somebody who may only look reads everything and gets no buttons', async () => {
    const server = fakeRetention(api);
    server.set('payments', { action: 'keep', basis: LAW });
    const { harness, body, page, row, box, heads } = await open('viewer');
    expect(page()).toContain('You can look only. Ask the Super Admin if you need to change this.');
    expect(heads()).toEqual(['Records', 'How many', 'Oldest from', 'Rule']);
    expect([...body.querySelectorAll('main tbody button')]).toHaveLength(0);
    expect(row('Payments').text).toContain('Kept for good ' + LAW + ' · MSWDO Staff 2');
    row('Payments').tr.click();
    harness.detectChanges();
    expect(box()).toBeNull();
  });

  it('a failed first read offers Try again and claims nothing; a failed refresh keeps the rows (S26, S27)', async () => {
    fakeRetention(api);
    let down = true;
    api.on((c) => (down && c.path === '/staff/settings/retention' ? envelope(503, 'UNAVAILABLE') : undefined), true);
    const { body, page, press, settle, row } = await open();
    expect(page()).not.toMatch(/of 7|0 of/);
    expect(body.querySelector('main tbody')).toBeNull();
    down = false;
    press('Try again');
    await settle(() => !!body.querySelector('main tbody'));
    down = true;
    body.querySelector<HTMLButtonElement>('main [aria-label="Refresh the rules"]')!.click();
    await settle(() => page().includes('What you see is from'));
    expect(row('Payments').text).toContain('Kept, no rule yet');
  });

  it('says when the clean-up last ran, what it deleted, and when it is late (S10)', async () => {
    const server = fakeRetention(api);
    const { body, page, settle } = await open();
    const again = async (last: typeof server.last_sweep, text: string) => {
      server.last_sweep = last;
      body.querySelector<HTMLButtonElement>('main [aria-label="Refresh the rules"]')!.click();
      await settle(() => page().includes(text));
    };
    expect(page()).toContain('It runs once a day. No clean-up has run yet.');
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    await again({ at, files_expired: 0, deleted: { payments: 0 }, skipped: [] }, 'Nothing on this list was old enough to delete.');
    await again(
      { at, files_expired: 2, deleted: { document_requests: 12, payments: 3 }, skipped: [] },
      'Deleted: 12 document requests and 3 payments.',
    );
    expect(page()).not.toContain('It should run once a day');
    await again(
      { at, finished: false, files_expired: 0, deleted: { payments: 3 }, skipped: [] },
      'Deleted: 3 payments. It hasn’t finished: it is still running, or it stopped and the next one goes on from there.',
    );
    await again({ at, finished: false, files_expired: 0, deleted: {}, skipped: [] }, 'Nothing was deleted so far. It hasn’t finished');
    await again(
      { at: new Date(Date.now() - 3 * DAY).toISOString(), files_expired: 0, deleted: {}, skipped: [] },
      'It should run once a day: tell the system administrator.',
    );
  });

  it('a link opens on its rule, and says so when there is none by that name (S31)', async () => {
    fakeRetention(api);
    const { body, words } = await open('sa', '/settings/data-retention?id=payments');
    expect(words(body.querySelector('main tr.at .what b'))).toBe('Payments');
  });
  it('a link to a rule that isn’t on the list says so', async () => {
    fakeRetention(api);
    const { page, settle } = await open('sa', '/settings/data-retention?id=selfies');
    await settle(() => page().includes('The rule in this link isn’t on the list.'));
  });

  it('leads to Privacy requests, only for who may open them (S22)', async () => {
    fakeRetention(api);
    const { body } = await open('viewer');
    expect(body.querySelector('main a[href="/support/privacy-requests"]')).not.toBeNull();
  });
  it('has no link to Privacy requests for somebody who can’t open them', async () => {
    fakeRetention(api);
    const me = structuredClone(STAFF_ME.viewer) as unknown as { person: { tabs: Record<string, unknown> } };
    delete me.person.tabs['support'];
    api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: me } : undefined), true);
    const { body, page } = await open('viewer');
    expect(page()).toContain('When a resident asks to have the account deleted');
    // The server never deletes these and doesn't name them on the request (26 Dec 2026).
    expect(page()).toContain('Also families and households with the help they need, and problem reports.');
    expect(page()).toContain('The family, the household and the problem reports stay too.');
    expect(body.querySelector('main a[href="/support/privacy-requests"]')).toBeNull();
  });
});
