import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService, can } from '../core/access';
import { StaffNoticesApi } from '../core/staff-notices-api';
import { toCsv } from '../core/csv';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { RequestStore, appealDeadline } from '../core/request-store';
import { DUPLICATE_PAIRS, ResidentStore, ageOf, isPast, parseBirthdate } from '../core/resident-store';
import { SearchService } from '../core/search-service';
import {
  ROLES,
  SERVER_ADVISORY_ACTIONS,
  SERVER_CASUALTY_ACTIONS,
  SERVER_DISASTER_ACTIONS,
  SERVER_EVACUEE_ACTIONS,
  SERVER_SAKUNA_SUBS,
  SERVER_EVACUEE_WORK,
  SERVER_RELIEF_ACTIONS,
  roleByKey,
} from '../core/roles';
import { TAB_ITEMS, subSlug, tabByKey } from '../core/nav';
import { blankService, ineligibleReason, isVisible, linkProblems, todayIso } from '../core/service-def';
import { ServiceStore } from '../core/service-store';
import { nextReference } from '../core/reference';

/** Standards batch 4: a counter payment takes the next PAY number this Manila year after the sample rows. */
const payRefs = (pageFor('payments', 'transactions')?.rows ?? []).map((r) => String(r[0]));
const PAY_1 = nextReference('PAY', payRefs);
const PAY_2 = nextReference('PAY', [...payRefs, PAY_1]);

/**
 * Holds the defects found by the sweep of 3 October 2026 (docs/SWEEP-2026-10-03.md).
 * Each test names the finding it keeps fixed.
 */
async function start(as = 'sa', keep = false) {
  if (!keep) {
    localStorage.clear();
    sessionStorage.clear();
  }
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  const router = TestBed.inject(Router);
  access.signIn(as);
  const body = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body().querySelectorAll<T>('main ' + sel));
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 40));
    for (let i = 0; i < 800 && router.currentNavigation(); i++) await new Promise((r) => setTimeout(r, 25));
    harness.detectChanges();
  };
  const click = (el: Element) => {
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  const type = (el: Element, value: string) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  const pick = (el: Element, value: string) => {
    (el as HTMLSelectElement).value = value;
    el.dispatchEvent(new Event('change'));
    harness.detectChanges();
  };
  const go = async (u: string) => {
    await harness.navigateByUrl(u);
    harness.detectChanges();
  };
  const button = (label: string) => q<HTMLButtonElement>('button').find((b) => text(b).startsWith(label))!;
  const row = (name: string) => q('tbody tr').find((r) => text(r).includes(name))!;
  // FE-13: Approve, Reject, Flag a requirement and the appeal decisions are confirmed in a dialog.
  const confirm = () => click(q('[role=dialog] button.go')[0]);
  return {
    harness,
    q,
    click,
    type,
    pick,
    go,
    settle,
    button,
    row,
    confirm,
    access,
    router,
    residents: TestBed.inject(ResidentStore),
    requests: TestBed.inject(RequestStore),
    services: TestBed.inject(ServiceStore),
    data: TestBed.inject(PageData),
  };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const rows = (t: Awaited<ReturnType<typeof start>>, tab: string, sub: string) => t.data.rows(tab, sub).map((r) => r.cells.map(String));

describe('after a reload, a decision is whole (R1, S10, S21)', () => {
  it('keeps a verification, its card and its history together', async () => {
    let t = await start();
    const nic = t.residents.byName('Sample Resident 20')!;
    t.residents.decide(nic, 'Verified', 'Super Admin');
    t = await start('sa', true); // a reload: new services, same browser storage
    const after = t.residents.byName('Sample Resident 20')!;
    expect(after).toMatchObject({ status: 'Verified', queue: 'Verified' });
    expect(after.card.status).toBe('Active');
    expect(after.history.filter((h) => h.what.startsWith('Verified'))).toHaveLength(1);
    expect(rows(t, 'digital-id', 'resident-ids').some((r) => r[0] === 'Sample Resident 20')).toBe(true);
  });

  it('keeps a settled duplicate settled, so a confirmed duplicate can never be verified', async () => {
    let t = await start();
    t.residents.settleDuplicate(DUPLICATE_PAIRS[0], true, 'Super Admin');
    t = await start('sa', true);
    expect(t.residents.outcomeOf(DUPLICATE_PAIRS[0])).toBe('Same person: verified account kept');
    const second = t.residents.byName('Sample Resident 19 (second sign-up)')!;
    expect(second).toMatchObject({ queue: 'Rejected', blocked: true });
    t.residents.settleDuplicate(DUPLICATE_PAIRS[0], false, 'Super Admin'); // refused: it is not open
    t.residents.decide(second, 'Verified', 'Super Admin'); // refused: it is not under review
    expect(t.residents.byName(second.name)!.status).toBe('Rejected');
  });

  it('numbers payments from what is saved, and the queue agrees with the request', async () => {
    let t = await start();
    await t.go('/requests/dokyu/DOK-2026-1190');
    const rec = t.requests.ensure('dokyu', {
      id: 'DOK-2026-1190',
      item: 'Live Birth copy',
      resident: 'Sample Resident 05',
      barangay: 'Jamorawon',
      status: 'Under Verification',
    });
    t.requests.recordPayment(rec, 'Onsite', 'Super Admin');
    t.requests.change(t.requests.find('dokyu', 'DOK-2026-1190')!, {}, { to: 'Approved', actor: 'Super Admin', remarks: '' });
    t = await start('sa', true);
    expect(rows(t, 'dokyu', 'request-queue').find((r) => r[1] === 'DOK-2026-1190')![5]).toBe('Approved');
    expect(rows(t, 'payments', 'transactions')[0][0]).toBe(PAY_1);
    const other = t.requests.ensure('dokyu', {
      id: 'DOK-2026-1188',
      item: 'Death Certificate copy',
      resident: 'Sample Resident 09',
      barangay: 'Bacolod',
      status: 'Under Review',
    });
    expect(t.requests.recordPayment(other, 'Onsite', 'Super Admin').payment.reference).toBe(PAY_2);
  });
});

describe('lists are limited to the person’s barangays and items (G1, G12, G16, R12)', () => {
  it('shows MSWDO Staff 2 only Tawad and Bacolod documents for release, and refuses the rest by address', async () => {
    // FE-19 gave them Release on the two certified copies; since 25 Dec 2026 those are the Civil Registrar's, so the
    // barangay-scoped sample (Tawad and Bacolod) is given them here.
    const t = await start('mswdo2');
    t.access.update('mswdo2', (p) => {
      p.tabs['dokyu'] = {
        subs: ['release-and-pickup'],
        items: { 'Live Birth copy': ['View', 'Release'], 'Death Certificate copy': ['View', 'Release'] },
      };
      return p;
    });
    const seen = rows(t, 'dokyu', 'release-and-pickup');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => ['Tawad', 'Bacolod'].includes(t.residents.byName(r[0])?.barangay ?? ''))).toBe(true);
    expect(seen.some((r) => r[1].includes('DOK-2026-1171'))).toBe(false); // a Matanglad document
    await t.go('/dokyu/release-and-pickup/' + encodeURIComponent('Live Birth copy · DOK-2026-1171'));
    expect(text(t.q('h1')[0])).toBe('That record is not here');
  });

  it('limits the scan log, privacy requests and the wallet list the same way', async () => {
    const t = await start('tawad1');
    t.access.update('tawad1', (p) => {
      p.tabs['digital-id'] = { subs: ['qr-scan-log', 'government-id-wallet'], items: { PhilSys: ['View'] } };
      p.tabs['support'] = { subs: ['privacy-requests'], items: { 'Privacy requests': ['View'] } };
      return p;
    });
    expect(rows(t, 'digital-id', 'qr-scan-log').every((r) => t.residents.byName(r[0])?.barangay === 'Tawad')).toBe(true);
    expect(rows(t, 'digital-id', 'government-id-wallet').map((r) => r[0])).toEqual(['PhilSys']);
    expect(rows(t, 'support', 'privacy-requests').every((r) => t.residents.byName(r[0])?.barangay === 'Tawad')).toBe(true);
  });

  it('lists a document on Release & pickup as soon as it is marked for release', async () => {
    const t = await start();
    expect(rows(t, 'dokyu', 'release-and-pickup').some((r) => r[1].includes('DOK-2026-1188'))).toBe(false);
    const rec = t.requests.ensure('dokyu', {
      id: 'DOK-2026-1188',
      item: 'Death Certificate copy',
      resident: 'Sample Resident 09',
      barangay: 'Bacolod',
      status: 'Under Review',
    });
    t.requests.change(rec, {}, { to: 'Mark to Release', actor: 'Super Admin', remarks: '' });
    expect(rows(t, 'dokyu', 'release-and-pickup').find((r) => r[1].includes('DOK-2026-1188'))![4]).toBe('Mark to Release');
  });
});

describe('who may change what (G3, G5, G7, G9, G10)', () => {
  it('lets staff edit only the programs they hold an action on', async () => {
    const t = await start('mswdo2');
    await t.go('/tulong/windows-and-eligibility');
    // They see only their two programs, and can change those.
    expect(t.q('tbody tr').map((r) => text(r.querySelector('td')!))).toEqual(['Medical Assistance (AICS)', 'Burial Assistance (AICS)']);
    expect(t.q('tbody tr').every((r) => !!r.querySelector('td:last-child button'))).toBe(true);
  });

  it('always starts a new advisory as a draft; sending it is its own confirmed step', async () => {
    const t = await start();
    await t.go('/sakuna/advisories-and-alerts');
    t.click(t.q('.toolbar .btn.primary')[0]);
    const status = t.q<HTMLSelectElement>('.editor select').find((s) => Array.from(s.options).some((o) => o.value === 'Draft'))!;
    expect(Array.from(status.options).map((o) => o.value)).toEqual(['Draft']);
    t.type(t.q('.editor input')[0], 'Sample: river level rising');
    t.type(t.q('.editor textarea')[0], 'Stay away from the riverbank tonight.');
    t.click(t.q('.editor .btn.primary')[0]);
    expect(text(t.row('Sample: river level rising'))).toContain('Draft');
    // The message is on the page where it is sent, and the row can still be corrected.
    expect(t.row('Sample: river level rising').querySelector('td:last-child button')!.textContent).toContain('Edit');
    await t.go('/sakuna/advisories-and-alerts/' + encodeURIComponent('Sample: river level rising'));
    expect(text(t.q('.facts')[0])).toContain('Stay away from the riverbank tonight.');
  });

  it('sends "Send advisory" on Incident reports to the advisories page, not to an add-incident form', async () => {
    const t = await start();
    await t.go('/sakuna/incident-reports');
    t.click(t.q('.toolbar .btn.primary')[0]);
    await t.settle();
    expect(t.router.url).toBe('/sakuna/advisories-and-alerts');
  });

  it('needs Grant or Revoke to change access, never lets a person edit themselves, and signs out a removed person', async () => {
    const t = await start();
    const id = t.access.invite();
    t.access.update(id, (p) => {
      p.tabs['access'] = { subs: ['permissions', 'admin-users'], items: { Permissions: ['View'], 'Admin users': ['View'] } };
      return p;
    });
    t.access.signIn(id);
    await t.go('/access/permissions');
    expect(Array.from(t.q<HTMLSelectElement>('select.select')[0].options).map((o) => o.value)).not.toContain(id);
    expect(text(t.q('.hint.warn')[0])).toContain('does not include Grant or Revoke');
    const before = JSON.stringify(t.access.person('editor1'));
    t.click(t.q('.tabrow input')[0]);
    t.click(t.q('.choice')[1]);
    expect(JSON.stringify(t.access.person('editor1'))).toBe(before);
    expect(t.button('Reset sample access')).toBeUndefined(); // the Super Admin's alone
    await t.go('/access/admin-users');
    expect(t.q('.banner .btn.gold')).toHaveLength(0); // no Invite without Grant

    // Removed while signed in: signed out, with no access left behind.
    t.access.remove(id);
    expect(t.access.signedIn()).toBeNull();
  });

  it('gives a person whose account is gone no access at all', async () => {
    const t = await start();
    const id = t.access.invite();
    t.access.signIn(id);
    t.access.reset();
    expect(t.access.signedIn()).toBeNull();
  });

  it('downloads a report only from a page the person can open, and only with Export', async () => {
    const t = await start();
    const id = t.access.invite();
    t.access.update(id, (p) => {
      p.tabs['dashboard'] = { subs: ['reports-and-exports'], items: { 'Reports & exports': ['View', 'Export'] } };
      return p;
    });
    t.access.signIn(id);
    await t.go('/dashboard/reports-and-exports');
    t.click(t.row('Residents by barangay').querySelector('td:last-child button')!);
    expect(text(t.q('.did-note')[0])).toContain('not in your access');
    // The Auditor has View only: no export of the registry.
    t.access.signIn('viewer');
    await t.go('/residents/resident-registry');
    expect(t.button('Export CSV')).toBeUndefined();
  });
});

describe('Resident ID (R2, R3, R9, R14)', () => {
  it('does not let a reissue lift a suspension, and shows the new validity in the list', async () => {
    const t = await start();
    await t.go('/digital-id/issue?for=MM-RES-2025-0412'); // suspended
    expect(text(t.q('.note.warn')[0])).toContain('Reinstate it');
    expect(t.button('Next').disabled).toBe(true);
    const expired = t.residents.byName('Sample Resident 14')!;
    t.residents.setCard(expired, { status: 'Active', until: 'Oct 2029' }, 'Resident ID issued again', 'Super Admin');
    const listed = rows(t, 'digital-id', 'resident-ids').find((r) => r[0] === 'Sample Resident 14')!;
    expect(listed.slice(3)).toEqual(['Oct 2029', 'Active']);
  });

  it('applies the card template to every ID, and keeps it', async () => {
    let t = await start();
    await t.go('/digital-id/id-card-templates');
    const barangay = t.q<HTMLInputElement>('.row input').find((i) => text(i.parentElement!).startsWith('Barangay'))!;
    t.click(barangay);
    await t.go('/digital-id/card/MM-RES-2024-9002');
    expect(text(t.q('.idcard')[0])).not.toContain('Barangay');
    t = await start('sa', true);
    await t.go('/digital-id/card/MM-RES-2024-9002');
    expect(text(t.q('.idcard')[0])).not.toContain('Barangay');
  });
});

describe('services (S2, S4, S5, S6, S11, S15)', () => {
  const def = (name: string) => ({
    ...blankService('dokyu', 'Super Admin', 'Barangay'),
    name,
    days: 'Same day',
    requirements: ['One (1) valid government-issued ID'],
    status: 'Published' as const,
  });

  it('gives two services with look-alike names their own keys', async () => {
    const t = await start();
    const a = t.services.uniqueKey('dokyu', 'Certificate of Residency for Senior Citizens (Barangay)');
    t.services.save({ ...def('Certificate of Residency for Senior Citizens (Barangay)'), key: a });
    const b = t.services.uniqueKey('dokyu', 'Certificate of Residency for Senior Citizens (Municipal)');
    expect(b).not.toBe(a);
    expect(t.services.uniqueName('dokyu', 'Barangay Clearance')).toBe('Barangay Clearance 2');
    t.services.remove(a);
  });

  it('makes staff access match the staff step: unticking takes it away, pausing changes nothing, a rename carries it over', async () => {
    const t = await start();
    const key = t.services.uniqueKey('dokyu', 'Sample Permit');
    const held = () => t.access.person('tawad1')!.tabs['dokyu'].items;
    t.services.save({ ...def('Sample Permit'), key, staff: [{ personId: 'tawad1', actions: ['Process'] }] }, { grant: true });
    expect(held()['Sample Permit']).toEqual(['View', 'Process']);
    // Revoked in Access control, then paused and resumed: it does not come back.
    t.access.update('tawad1', (p) => {
      delete p.tabs['dokyu'].items['Sample Permit'];
      return p;
    });
    t.services.setStatus(key, 'Paused', 'Super Admin');
    t.services.setStatus(key, 'Published', 'Super Admin');
    expect(held()['Sample Permit']).toBeUndefined();
    // Ticked again, renamed, then unticked.
    t.services.save({ ...t.services.byKey(key)!, staff: [{ personId: 'tawad1', actions: ['Process', 'Approve'] }] }, { grant: true });
    t.services.save({ ...t.services.byKey(key)!, name: 'Sample Permit (renamed)' }, { grant: true });
    expect(held()['Sample Permit']).toBeUndefined();
    expect(held()['Sample Permit (renamed)']).toEqual(['View', 'Process', 'Approve']);
    t.services.save({ ...t.services.byKey(key)!, staff: [] }, { grant: true });
    expect(held()['Sample Permit (renamed)']).toBeUndefined();
    t.services.remove(key);
  });

  it('DOKYU-TWO-SERVICES: only the Super Admin changes a Dokyu service, and only Access control chooses its staff', async () => {
    const t = await start();
    const key = t.services.uniqueKey('dokyu', 'Sample Permit');
    t.services.save({ ...def('Sample Permit'), key, staff: [{ personId: 'tawad1', actions: ['Process'] }] }, { grant: true });
    t.access.signIn('tawad1');
    await t.go('/dokyu/add-service?edit=' + key);
    expect(text(t.q('main')[0] ?? document.body)).toContain("You don't have access to this page");
    expect(t.q('.nav')).toHaveLength(0);
    t.access.signIn('sa');
    await t.go('/dokyu/request-queue');
    await t.go('/dokyu/add-service?edit=dokyu_no_such_service');
    expect(text(t.q('p.card')[0])).toContain('That service is not here');
    t.services.remove(key);
  });

  it('checks age, counts "once a year" from January, and counts slots for the current window only', () => {
    const d = {
      ...blankService('tulong', 'Super Admin', 'Education'),
      eligibility: { minAge: 18, maxAge: null, barangays: [], oncePer: 'year' as const },
    };
    expect(ineligibleReason(d, { barangay: 'Tawad', age: 15, verified: true, already: false })).toContain('at least 18');
    expect(todayIso(new Date(2026, 9, 3, 1, 0))).toBe('2026-10-03'); // 1 AM local is still today
  });

  it('finds a question that depends on a removed, later or changed one, and hides a chain when its first link is hidden', () => {
    const a = { key: 'a', label: 'A', type: 'select' as const, required: true, options: ['Yes', 'No'] };
    const b = {
      key: 'b',
      label: 'B',
      type: 'select' as const,
      required: true,
      options: ['X', 'Y'],
      visibleWhenKey: 'a',
      visibleWhenValueIn: ['Yes'],
    };
    const c = { key: 'c', label: 'C', type: 'text' as const, required: true, visibleWhenKey: 'b', visibleWhenValueIn: ['X'] };
    expect(linkProblems([{ label: 'S', fields: [a, b, c] }])).toEqual([]);
    expect(linkProblems([{ label: 'S', fields: [b, a] }])[0]).toContain('comes after it');
    expect(linkProblems([{ label: 'S', fields: [b] }])[0]).toContain('no longer in the form');
    expect(linkProblems([{ label: 'S', fields: [{ ...a, options: ['No', 'Maybe'] }, b] }])[0]).toContain('no longer has');
    // A changed from Yes to No: B is hidden, and C with it, whatever B held before.
    expect(isVisible(c, { a: 'No', b: 'X' }, [a, b, c])).toBe(false);
    expect(isVisible(c, { a: 'Yes', b: 'X' }, [a, b, c])).toBe(true);
  });
});

describe('requests (S8, S9, S16, S18, S19)', () => {
  it('brings back only the flagged requirement, locks ticks after approval, and can still withdraw the approval', async () => {
    const t = await start();
    const rec = t.requests.create(
      {
        tab: 'dokyu',
        item: 'Barangay Clearance',
        resident: 'Sample Resident 19',
        barangay: 'Matanglad',
        serviceKey: '',
        version: 1,
        answers: [],
        requirements: [
          { label: 'ID', received: true, flag: '' },
          { label: 'Proof', received: false, flag: '' },
          { label: 'Photo', received: false, flag: '' },
        ],
        payment: { required: false, fee: 'Free', method: '', reference: '' },
      },
      'Super Admin',
    );
    await t.go('/requests/dokyu/' + rec.id);
    t.click(t.button('Start verification'));
    t.click(t.button('Flag a requirement'));
    t.type(t.q('[role=dialog] textarea')[0], 'The ID is expired.');
    t.confirm();
    t.click(t.button('Resident resubmitted'));
    expect(t.requests.find('dokyu', rec.id)!.requirements.map((q) => q.received)).toEqual([true, false, false]);
    t.click(t.button('Start verification'));
    expect(t.button('Approve').disabled).toBe(true); // two documents were never handed over

    t.click(t.button('Requirements 1/3'));
    // E2E 24 Dec 2026: a file is ticked only after it was opened in Preview.
    expect((t.q('.req input')[1] as HTMLInputElement).disabled).toBe(true);
    for (const label of ['Proof', 'Photo']) {
      t.click(t.q(`button[aria-label="Preview ${label}"]`)[0]);
      t.click(t.q('[role=dialog] button[aria-label=Close]')[0]);
    }
    t.click(t.q('.req input')[1]);
    t.click(t.q('.req input')[2]);
    t.click(t.button('Approve'));
    t.confirm();
    // FE-15: after the approval the list shows each state with no checkbox left to press.
    expect(t.q('.req input')).toHaveLength(0);
    expect(t.q('.req .mark').map((m) => m.getAttribute('aria-label'))).toEqual(['Received', 'Received', 'Received']);
    expect(t.button('Withdraw approval').disabled).toBe(false);
    expect(t.button('Reject')).toBeUndefined();
  });

  it('takes only whole pesos for an assessed fee, and lets it be corrected before payment', async () => {
    const t = await start();
    const rec = t.requests.create(
      {
        tab: 'dokyu',
        item: 'Business Permit (New)',
        resident: 'Sample Resident 05',
        barangay: 'Jamorawon',
        serviceKey: '',
        version: 1,
        answers: [],
        requirements: [],
        payment: { required: true, fee: 'Assessed by the office', method: '', reference: '' },
      },
      'Super Admin',
    );
    expect(t.requests.setFee(rec, 0.4, 'Super Admin').payment.fee).toBe('Assessed by the office');
    const set = t.requests.setFee(rec, 5000, 'Super Admin');
    expect(t.requests.setFee(set, 500, 'Super Admin').payment.fee).toBe('₱500.00');
    expect(
      t.requests
        .find('dokyu', rec.id)!
        .history.map((h) => h.remarks)
        .slice(-2),
    ).toEqual(['Fee assessed at ₱5,000.00.', 'Fee corrected to ₱500.00.']);
  });
});

describe('small things (R15, G41)', () => {
  it('reads a date of birth strictly and counts age to the day', () => {
    expect(parseBirthdate('31 Feb 1990')).toBeNull();
    expect(parseBirthdate('12345678')).toBeNull();
    expect(ageOf('x 3000')).toBeNull();
    const d = new Date();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const tomorrow = new Date(d.getFullYear() - 30, d.getMonth(), d.getDate() + 1);
    expect(ageOf(tomorrow.getDate() + ' ' + months[tomorrow.getMonth()] + ' ' + tomorrow.getFullYear())).toBe(29); // the birthday is tomorrow
  });

  it('writes a CSV that a spreadsheet will not run as a formula', () => {
    expect(toCsv(['Name'], [['=HYPERLINK("x")'], [12]])).toBe('Name\n"\'=HYPERLINK(""x"")"\n12\n');
  });

  it('keeps every page reachable by someone who can open it', () => {
    expect(pageFor('sakuna', 'advisories-and-alerts')!.form![0].key).toBe('body');
    expect(can({ id: 'x', name: 'x', role: '', superAdmin: false, scope: 'lgu', tabs: {} }, 'dokyu', 'Indigency', 'View')).toBe(false);
  });
});

describe('roles by office and position (G34)', () => {
  it('names only tabs, sub functions, items and actions that exist', () => {
    expect(ROLES.length).toBeGreaterThan(40);
    expect(new Set(ROLES.map((r) => r.key)).size).toBe(ROLES.length);
    for (const r of ROLES) {
      for (const [key, g] of Object.entries(r.grant)) {
        const tab = tabByKey(key)!;
        expect(tab, r.key + ' ' + key).toBeTruthy();
        // Sakuna also has the sub functions and actions the backend registers (SERVER_SAKUNA_SUBS, SERVER_ADVISORY_ACTIONS, SERVER_EVACUEE_ACTIONS).
        const server = key === 'sakuna';
        const subs = [...tab.subs, ...(server ? Object.keys(SERVER_SAKUNA_SUBS).map((label) => ({ label, slug: subSlug(label) })) : [])];
        const known = [
          ...tab.actions,
          ...(server
            ? [
                ...Object.values(SERVER_SAKUNA_SUBS).flat(),
                ...SERVER_ADVISORY_ACTIONS,
                ...SERVER_EVACUEE_ACTIONS,
                ...SERVER_DISASTER_ACTIONS,
                ...SERVER_EVACUEE_WORK,
                ...SERVER_RELIEF_ACTIONS,
                ...SERVER_CASUALTY_ACTIONS,
                'Check dead and injured',
                'Certify missing people',
              ]
            : []),
        ];
        expect(g.subs.length, r.key + ' ' + key).toBeGreaterThan(0);
        expect(
          g.subs.every((s) => subs.some((x) => x.slug === s)),
          r.key + ' ' + key + ' subs',
        ).toBe(true);
        const items = TAB_ITEMS[key] ? TAB_ITEMS[key].flatMap((x) => x.items) : subs.map((x) => x.label);
        for (const [item, actions] of Object.entries(g.items)) {
          expect(items, r.key + ' ' + key).toContain(item);
          expect(actions[0], r.key + ' ' + item).toBe('View');
          expect(
            actions.every((a) => known.includes(a)),
            r.key + ' ' + item + ' ' + actions.join(),
          ).toBe(true);
          expect(new Set(actions).size, r.key + ' ' + item + ' repeats an action').toBe(actions.length);
        }
        // Where access is per sub function, every opened sub function has View and nothing else is granted.
        if (!TAB_ITEMS[key])
          expect(Object.keys(g.items).sort()).toEqual(
            subs
              .filter((x) => g.subs.includes(x.slug))
              .map((x) => x.label)
              .sort(),
          );
      }
    }
    // The staff of an office never decide: no Approve, Refund or Publish. FE-26 (owner, 18 Nov 2026): MSWDO staff are the
    // one exception for now (head only later, PENDING.md); the PDAO's staff show the rule.
    expect(
      Object.values(roleByKey('pdao-staff')!.grant['tulong'].items).every((a) => !a.includes('Approve') && a.includes('Process')),
    ).toBe(true);
    expect(
      Object.values(roleByKey('mswdo-staff')!.grant['tulong'].items).every((a) => a.includes('Approve') && a.includes('Process')),
    ).toBe(true);
    expect(roleByKey('mswdo')!.grant['tulong'].items['Medical AICS']).toContain('Approve');
    expect(roleByKey('punong-barangay')!.scope).toBe('barangay');
  });

  // Proposed 17 Nov 2026 (QA-04), approved by the owner, 19 Nov 2026; every Sakuna page and action, owner, 15 Dec 2026.
  it('gives the MDRRMO all of Sakuna: the head decides and publishes, its staff prepare and process', () => {
    const head = roleByKey('mdrrmo')!.grant['sakuna'],
      staff = roleByKey('mdrrmo-staff')!.grant['sakuna'];
    const opens = [
      'incident-reports',
      'hotlines',
      'evacuation-centres',
      'advisories-and-alerts',
      'barangay-preparedness',
      'command-and-response',
      'evacuee-monitoring',
      'relief-and-logistics',
      'damage-and-needs',
      'reports-and-executive',
      ...Object.keys(SERVER_SAKUNA_SUBS).map(subSlug),
    ];
    expect(head.subs).toEqual(opens);
    expect(staff.subs).toEqual(opens);
    expect(head.items['Command & response']).toEqual(['View', 'Edit', 'Verify', 'Dispatch', 'Respond', 'Close']);
    expect(staff.items['Command & response']).toEqual(['View', 'Edit', 'Verify', 'Dispatch', 'Respond']);
    expect(head.items['Advisories & alerts']).toEqual(['View', 'Respond', 'Publish', ...SERVER_ADVISORY_ACTIONS]);
    expect(staff.items['Advisories & alerts']).toEqual([
      'View',
      'Respond',
      'Edit advisory',
      'Review advisory',
      'Manage advisory targeting',
      'Record outreach',
      'Manage advisory followup',
    ]);
    // Every backend sub function: the head holds all its actions, the staff all but the deciding ones.
    for (const [sub, actions] of Object.entries(SERVER_SAKUNA_SUBS)) expect(head.items[sub], sub).toEqual(['View', ...actions]);
    expect(staff.items['Coordination directory']).toEqual([
      'View',
      'Edit coordination contacts',
      'Verify coordination contacts',
      'Report contact availability',
      'View coordination private',
      'View coordination audit',
    ]);
    expect(staff.items['Centre readiness']).toEqual([
      'View',
      'View readiness private',
      'Prepare centre readiness',
      'Submit centre readiness',
      'View readiness history',
    ]);
    expect(staff.items['Centre configuration']).toEqual(head.items['Centre configuration']);
    expect(staff.items['Centre administrative review']).not.toContain('Decide administrative review');
    expect(staff.items['Relief & logistics']).not.toContain('Approve relief');
    expect(staff.items['Reports & executive']).toEqual([
      'View',
      'Generate reports',
      'Export reports',
      'Edit improvements',
      'Import records',
      'Record casualties',
      'View casualty names',
    ]);
    expect(staff.items['Evacuee monitoring']).toEqual(head.items['Evacuee monitoring']);
    // The rest of the office's access, and its scope, stay as they were.
    expect(head.items['Hotlines']).toEqual(['View', 'Respond', 'Publish']);
    expect(staff.items['Incident reports']).toEqual(['View', 'Respond']);
    expect(roleByKey('mdrrmo')!.scope).toBe('lgu');
    expect(roleByKey('mdrrmo')!.grant['notifications'].items['Broadcasts']).toEqual(['View', 'Send']);
  });

  it('lists the roles by kind of office, opens one, and gives it to a person', async () => {
    const t = await start();
    await t.go('/access/roles');
    t.click(t.q<HTMLButtonElement>('.filter').find((b) => text(b) === 'Finance')!);
    expect(t.q('tbody tr').map((r) => text(r.querySelector('a.name')!))).toContain('Municipal Treasurer');
    t.type(t.q('input[type=search]')[0], 'punong');
    expect(t.q('tbody tr')).toHaveLength(1);
    await t.go('/access/roles/punong-barangay');
    // Owner, 18 Dec 2026: the law behind the position is kept in docs/ROLES.md, not shown on the role.
    expect(text(t.q('.banner')[0])).not.toContain('RA 7160');
    const id = t.access.invite();
    t.harness.detectChanges();
    t.pick(t.q('[aria-labelledby="g-h"] select')[0], id);
    t.click(t.button('Give this role'));
    expect(t.access.person(id)!.roleKey).toBeUndefined(); // it asks first: it replaces their access
    t.click(t.button('Click again'));
    const p = t.access.person(id)!;
    expect(p).toMatchObject({ role: 'Punong Barangay', roleKey: 'punong-barangay', scope: [] });
    expect(can(p, 'dokyu', 'Barangay Clearance', 'Approve')).toBe(true);
    expect(can(p, 'tulong', 'Medical AICS', 'View')).toBe(false);
    expect(text(t.q('[aria-labelledby="g-h"]')[0])).toContain('New admin 1');

    // Without both Grant and Revoke a role cannot be given.
    t.access.signIn('viewer');
    t.access.update('viewer', (x) => {
      x.tabs['access'] = { subs: ['roles'], items: { Roles: ['View'] } };
      return x;
    });
    await t.go('/access/roles/municipal-treasurer-x');
    expect(text(t.q('h1')[0])).toBe('That role is not here');
    await t.go('/access/roles/treasurer');
    expect(text(t.q('[aria-labelledby="g-h"]')[0])).toContain('needs both Grant and Revoke');
  });
});

describe('appeal against a rejection (owner ruling)', () => {
  it('records one appeal, has someone else decide it, and reopens the request when granted', async () => {
    const t = await start();
    const rec = t.requests.create(
      {
        tab: 'tulong',
        item: 'Educational AICS',
        resident: 'Sample Resident 05',
        barangay: 'Jamorawon',
        serviceKey: '',
        version: 1,
        answers: [],
        requirements: [{ label: 'Certificate of Enrollment', received: true, flag: '' }],
        payment: { required: false, fee: 'Free', method: '', reference: '' },
      },
      'Super Admin',
    );
    t.requests.change(
      rec,
      { adminRemarks: 'The certificate is for last term.' },
      { to: 'Rejected', actor: 'MSWDO Staff 2', remarks: 'The certificate is for last term.' },
    );
    await t.go('/requests/tulong/' + rec.id);
    t.click(t.button('Record an appeal'));
    t.type(t.q('[aria-labelledby="n-h"] textarea')[0], 'The certificate was for the current term; a clearer copy is attached.');
    t.click(t.button('Record the appeal'));
    expect(text(t.q('.banner .pill')[0])).toBe('Under Review');
    expect(text(t.q('.facts')[0])).toContain('Waiting for a decision');
    // It shows in the queue as waiting, and a second appeal cannot be filed.
    expect(rows(t, 'tulong', 'applications').find((r) => r[1] === rec.id)![5]).toBe('Under Review');
    expect(t.button('Record an appeal')).toBeUndefined();
    t.click(t.button('Grant the appeal'));
    t.type(t.q('[role=dialog] textarea')[0], 'The new copy shows the current term.');
    t.confirm();
    expect(text(t.q('.banner .pill')[0])).toBe('Under Verification');
    expect(t.requests.find('tulong', rec.id)!.appeal).toMatchObject({
      state: 'Granted',
      decidedBy: 'Super Admin',
      rejectedBy: 'MSWDO Staff 2',
    });
    expect(t.button('Approve')).toBeTruthy();
  });

  it('does not let the person who rejected it decide the appeal, unless a Super Admin, and a denied appeal is final', async () => {
    const t = await start();
    const rec = t.requests.create(
      {
        tab: 'dokyu',
        item: 'Barangay Clearance',
        resident: 'Sample Resident 19',
        barangay: 'Matanglad',
        serviceKey: '',
        version: 1,
        answers: [],
        requirements: [],
        payment: { required: false, fee: 'Free', method: '', reference: '' },
      },
      'Super Admin',
    );
    const rejected = t.requests.change(rec, {}, { to: 'Rejected', actor: 'Super Admin', remarks: 'Not a resident.' });
    const appealed = t.requests.fileAppeal(rejected, 'I have lived in Matanglad since 2019.', 'Super Admin');
    await t.go('/requests/dokyu/' + rec.id);
    // Kim, 27 Dec 2026: a Super Admin may decide it, also when they rejected it themselves.
    expect(t.button('Grant the appeal').disabled).toBe(false);
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).not.toContain('cannot decide its appeal');
    expect(t.requests.decideAppeal(appealed, true, 'Granting my own rejection.', 'Super Admin').appeal!.state).toBe('Open');
    const denied = t.requests.decideAppeal(appealed, false, 'Barangay records show no residency.', 'Municipal Administrator');
    expect(denied.appeal!.state).toBe('Denied');
    expect(t.requests.statusOf(denied)).toBe('Rejected');
    expect(t.requests.fileAppeal(denied, 'Please look again at my papers.', 'Super Admin').appeal!.state).toBe('Denied'); // no second appeal
    t.harness.detectChanges();
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('the rejection is final');
  });
});

describe('the 30 days to appeal (owner ruling)', () => {
  it('takes an appeal up to the thirtieth day after the rejection, and refuses one after it', async () => {
    const t = await start();
    const make = (daysAgo: number) => {
      const rec = t.requests.create(
        {
          tab: 'dokyu',
          item: 'Barangay Clearance',
          resident: 'Sample Resident 19',
          barangay: 'Matanglad',
          serviceKey: '',
          version: 1,
          answers: [],
          requirements: [],
          payment: { required: false, fee: 'Free', method: '', reference: '' },
        },
        'Super Admin',
      );
      const rejected = t.requests.change(rec, {}, { to: 'Rejected', actor: 'MSWDO Staff 2', remarks: 'Not a resident.' });
      const d = new Date();
      d.setDate(d.getDate() - daysAgo);
      return t.requests.change(rejected, { rejectedIso: todayIso(d) });
    };
    expect(appealDeadline({ rejectedIso: '2026-10-03' })).toBe('2026-11-02');
    expect(appealDeadline({})).toBe(''); // a sample row with no rejection date
    expect(t.requests.fileAppeal(make(30), 'I have lived here since 2019.', 'Super Admin').appeal?.state).toBe('Open');
    const late = make(31);
    expect(t.requests.fileAppeal(late, 'I have lived here since 2019.', 'Super Admin').appeal).toBeUndefined();
    await t.go('/requests/dokyu/' + late.id);
    expect(t.button('Record an appeal').disabled).toBe(true);
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('The 30 days to appeal ended on');
    const fresh = make(0);
    await t.go('/requests/dokyu/' + fresh.id);
    expect(text(t.q('.note')[0])).toContain('Can be appealed until');
    expect(t.button('Record an appeal').disabled).toBe(false);
  });
});

describe('previews of Balita posts and events (owner ruling)', () => {
  it('shows a post as residents see it, publishes a draft, and shows an event only once it has a date', async () => {
    const t = await start();
    await t.go('/balita/balita-posts');
    const draft = t.q('article').find((a) => text(a).includes('Nutrition Month'))!;
    const link = Array.from(draft.querySelectorAll('a')).find((a) => text(a) === 'Preview in the app')!;
    t.click(link);
    await t.settle();
    expect(decodeURIComponent(t.router.url)).toBe('/balita/balita-posts/Nutrition Month celebration at Park Naton');
    expect(text(t.q('.phone')[0])).toContain('Nutrition Month celebration at Park Naton');
    expect(text(t.q('.banner .pill')[0])).toBe('Draft');
    t.click(t.button('Publish'));
    expect(text(t.q('.banner .pill')[0])).toBe('Published');
    await t.go('/balita/events/' + encodeURIComponent('Fiesta Bazaar'));
    expect(text(t.q('.phone')[0])).toContain('Date to be announced');
    expect(text(t.q('.facts')[0])).toContain('Not yet: it has no date');
    // A view-only person sees the preview but cannot publish.
    t.access.signIn('viewer');
    await t.go('/balita/balita-posts/' + encodeURIComponent('Milagros Fiesta Bazaar is now officially open'));
    expect(t.button('Take it back to draft').disabled).toBe(true);
  });
});

describe('my work queue covers every list with open work (G32, G39)', () => {
  it('lists problem reports, privacy requests, unmatched days, pending payments, pickups and open duplicates, each once', async () => {
    const t = await start();
    const work = t.data.workQueue();
    const has = (slug: string, id: string) => work.some((w) => w.slug === slug && w.id === id);
    expect(has('problem-reports', 'Sample Resident 19')).toBe(true);
    expect(has('privacy-requests', 'Sample Resident 16')).toBe(true);
    expect(has('reconciliation', 'Yesterday')).toBe(true);
    expect(has('transactions', 'PAY-2026-3118')).toBe(true);
    expect(has('duplicate-accounts', 'DUP-2026-0019')).toBe(true);
    expect(has('release-and-pickup', 'DOK-2026-1160')).toBe(true);
    // DOK-2026-1171 is in the request queue and on the pickup list: it is counted once.
    expect(work.filter((w) => w.id === 'DOK-2026-1171')).toHaveLength(1);
    // Finished or answered records are not work.
    expect(has('problem-reports', 'Sample Resident 05')).toBe(false);
    expect(has('reconciliation', 'Today')).toBe(false);
    // Every one opens on a page.
    await t.go('/dashboard/my-work-queue');
    // Five a lane before "Show all", so the page stays about one scroll; then every record, each with its link.
    expect(t.q('.lane').every((l) => l.querySelectorAll('li.card-item').length <= 5)).toBe(true);
    for (const more of t.q('.lane .more').filter((b) => text(b).startsWith('Show all'))) t.click(more);
    expect(t.q('li.card-item')).toHaveLength(work.length);
    expect(t.q('li.card-item').every((r) => !!r.querySelector('a[href]'))).toBe(true);
    // A settled pair leaves the queue.
    t.residents.settleDuplicate(DUPLICATE_PAIRS[0], false, 'Super Admin');
    expect(t.data.workQueue().some((w) => w.id === 'DUP-2026-0019')).toBe(false);
  });

  it('shows the same "for me" number on the bell and the dashboard, the bell adding unread system notices', async () => {
    const t = await start();
    await t.go('/dashboard/overview');
    const mine = t.data.workQueue().filter((w) => w.canAct).length;
    // Owner, 27 Nov 2026: the bell's count is the records not yet seen plus the system notices not yet read.
    const unread = TestBed.inject(StaffNoticesApi).summary()!.unread;
    expect(unread).toBeGreaterThan(0);
    const page = t.harness.routeNativeElement!.ownerDocument.body;
    expect(text(page.querySelector('header .bell span')!)).toBe(String(mine + unread));
    expect(text(t.q('a.more')[0])).toContain(mine + ' for me');
  });
});

describe('revoking a verification and moving a resident (R20)', () => {
  it('takes a verification back with a reason: unverified, no ID, and able to submit again', async () => {
    const t = await start();
    await t.go('/residents/resident/MM-RES-2025-0117?view=verification'); // Sample Resident 04, verified
    t.click(t.button('Revoke verification'));
    expect(t.button('Revoke the verification').disabled).toBe(true);
    t.type(t.q('[aria-labelledby="rv-h"] textarea')[0], 'Moved out of Milagros in September.');
    t.click(t.button('Revoke the verification'));
    const r = t.residents.byName('Sample Resident 04')!;
    expect(r).toMatchObject({ status: 'Rejected', queue: 'Rejected' });
    expect(r.card.status).toBe('Not issued');
    expect(r.rejection!.reason).toBe('Verification revoked: Moved out of Milagros in September.');
    expect(rows(t, 'digital-id', 'resident-ids').some((x) => x[0] === 'Sample Resident 04')).toBe(false);
    expect(rows(t, 'residents', 'rejected-and-appeals').find((x) => x[0] === 'Sample Resident 04')![4]).toBe('Rejected');
    expect(t.button('Resident resubmitted')).toBeTruthy();
    // Not a walk-in candidate any more.
    expect(
      t.residents
        .forResidents()
        .filter((x) => x.status === 'Verified')
        .some((x) => x.name === 'Sample Resident 04'),
    ).toBe(false);
  });

  it("moves a resident to another barangay: every list follows, and the old barangay's staff no longer see them", async () => {
    const t = await start();
    await t.go('/residents/resident/MM-RES-2025-0412'); // Sample Resident 08, Tawad
    t.click(t.button('Correct details'));
    t.pick(
      t.q<HTMLSelectElement>('.field select').find((x) => Array.from(x.options).some((o) => o.value === 'Bangad'))!,
      'Bangad',
    );
    t.click(t.button('Save the correction'));
    expect(text(t.q('.banner')[0])).toContain('Brgy. Bangad');
    expect(rows(t, 'residents', 'resident-registry').find((x) => x[0] === 'Sample Resident 08')![1]).toBe('Bangad');
    expect(rows(t, 'digital-id', 'resident-ids').find((x) => x[0] === 'Sample Resident 08')![2]).toBe('Bangad');
    expect(t.residents.byName('Sample Resident 08')!.history.at(-1)!.what).toContain('moved from Tawad to Bangad');
    t.access.signIn('tawad1');
    expect(rows(t, 'residents', 'resident-registry').some((x) => x[0] === 'Sample Resident 08')).toBe(false);
    // A barangay-scoped person with Edit cannot move anyone.
    t.access.update('tawad1', (p) => {
      p.tabs['residents'].items['Resident registry'] = ['View', 'Edit'];
      return p;
    });
    await t.go('/residents/resident/' + t.residents.byName('Sample Resident 20')!.id);
    t.click(t.button('Correct details'));
    expect(t.q<HTMLSelectElement>('.field select').find((x) => Array.from(x.options).some((o) => o.value === 'Bangad'))!.disabled).toBe(
      true,
    );
  });

  it('treats an ID past its month as expired, and keeps only open verifications in the queue', async () => {
    expect(isPast('Dec 2025')).toBe(true);
    expect(isPast('Dec 2099')).toBe(false);
    expect(isPast('Sample date')).toBe(false);
    const t = await start();
    t.residents.decide(t.residents.byName('Sample Resident 20')!, 'Verified', 'Super Admin');
    expect(rows(t, 'residents', 'verification-queue').some((x) => x[0] === 'Sample Resident 20')).toBe(false);
    expect(rows(t, 'residents', 'verification-queue').every((x) => ['Pending Review', 'Resubmitted', 'Under Review'].includes(x[4]))).toBe(
      true,
    );
  });
});

describe('remaining sweep items (G11, G30, G37, S14, S24, S26, S31)', () => {
  it('ties a sample payment to its request both ways', async () => {
    const t = await start();
    await t.go('/requests/dokyu/DOK-2026-1188'); // paid by PAY-2026-3120
    t.click(t.button('Payment'));
    expect(text(t.q('.facts')[0])).toContain('Paid · GCash · PAY-2026-3120');
    await t.go('/payments/transactions/PAY-2026-3120');
    expect(t.q<HTMLAnchorElement>('a.line').map((a) => a.getAttribute('href'))).toContain('/requests/dokyu/DOK-2026-1188');
    // DOK-2026-1185 waits on PAY-2026-3118; marking it paid under Payments shows on the request.
    await t.go('/requests/dokyu/DOK-2026-1185');
    t.click(t.button('Payment'));
    expect(text(t.q('.facts')[0])).toContain('Not yet paid');
    await t.go('/payments/transactions/PAY-2026-3118');
    t.click(t.button('Mark as paid'));
    t.type(t.q('[aria-labelledby="rp-h"] textarea')[0], 'OR 0012345');
    t.click(t.button('Mark as paid'));
    await t.go('/requests/dokyu/DOK-2026-1185');
    t.click(t.button('Payment'));
    expect(text(t.q('.facts')[0])).toContain('PAY-2026-3118');
  });

  it('sends search results to a page that has the thing', async () => {
    const t = await start();
    const svc = TestBed.inject(SearchService);
    const hit = (q: string, title: string) => svc.search(q).find((h) => h.title === title)!;
    expect(hit('resident id', 'Resident ID').link).toEqual(['/digital-id/resident-ids']);
    expect(hit('philsys', 'PhilSys').link).toEqual(['/digital-id/wallet', 'philsys']);
    expect(hit('PAY-2026-3120', 'PAY-2026-3120').link).toEqual(['/', 'payments', 'transactions', 'PAY-2026-3120']);
    expect(svc.search('publish changes').some((h) => h.type === 'action' && h.title === 'Publish changes')).toBe(false);
  });

  it('says so when a link asks for a record that is not in the list', async () => {
    const t = await start();
    await t.go('/dokyu/request-queue?open=DOK-2026-0000');
    expect(text(t.q('.notice')[0])).toContain('DOK-2026-0000 is not in this list');
  });

  it("keeps a draft out of Permissions, counts a program's applications, and asks before discarding", async () => {
    const t = await start();
    const key = t.services.uniqueKey('tulong', 'Sample Livelihood Grant');
    t.services.save({
      ...blankService('tulong', 'Super Admin', 'Livelihood & skills'),
      key,
      name: 'Sample Livelihood Grant',
      days: '5 days',
      status: 'Draft',
    });
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).not.toContain('Sample Livelihood Grant');
    t.services.save({ ...t.services.byKey(key)!, status: 'Published' });
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).toContain('Sample Livelihood Grant');
    t.requests.create(
      {
        tab: 'tulong',
        item: 'Sample Livelihood Grant',
        resident: 'Sample Resident 19',
        barangay: 'Matanglad',
        serviceKey: key,
        version: 1,
        answers: [],
        requirements: [],
        payment: { required: false, fee: 'Free', method: '', reference: '' },
      },
      'Super Admin',
    );
    expect(rows(t, 'tulong', 'programs').find((r) => r[0] === 'Sample Livelihood Grant')![3]).toBe('1');

    await t.go('/tulong/add-program');
    t.click(t.q('.way')[2]);
    t.click(t.q('.nav .btn.primary')[0]);
    t.type(t.q('.field.wide input')[0], 'Something half typed');
    t.click(t.button('Cancel'));
    expect(t.router.url).toBe('/tulong/add-program'); // still here: it asked first
    expect(text(t.q('.banner a.btn')[0])).toBe('Discard what I entered');
    t.services.remove(key);
  });

  it('does not let a barangay role act on a service the municipal office handles', async () => {
    const t = await start();
    const key = t.services.uniqueKey('dokyu', 'Sample Municipal Permit');
    t.services.save(
      {
        ...blankService('dokyu', 'Super Admin', 'Business & tax'),
        key,
        name: 'Sample Municipal Permit',
        days: '3 days',
        status: 'Published',
        handledBy: 'lgu',
        staff: [{ personId: 'tawad1', actions: ['Process', 'Approve'] }],
      },
      { grant: true },
    );
    const rec = t.requests.create(
      {
        tab: 'dokyu',
        item: 'Sample Municipal Permit',
        resident: 'Sample Resident 08',
        barangay: 'Tawad',
        serviceKey: key,
        version: 1,
        answers: [],
        requirements: [],
        payment: { required: false, fee: 'Free', method: '', reference: '' },
      },
      'Super Admin',
    );
    t.access.signIn('tawad1'); // a Barangay Secretary
    await t.go('/requests/dokyu/' + rec.id);
    expect(t.q('[aria-labelledby="n-h"] button')).toHaveLength(0);
    expect(text(t.q('[aria-labelledby="n-h"]')[0])).toContain('The municipal office handles this service');
    t.services.remove(key);
  });
});
