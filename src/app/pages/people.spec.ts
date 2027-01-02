import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { ResidentStore } from '../core/resident-store';
import { until } from '../../testing/until';

async function start(as = 'sa') {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  const router = TestBed.inject(Router);
  access.signIn(as);
  const body = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body().querySelectorAll<T>('main ' + sel));
  const click = (el: Element) => {
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  // Waits until the navigation the click started has finished (lazy pages load at their own pace), never a fixed time.
  const nav = async (el: Element) => {
    const before = router.url;
    click(el);
    await until(
      () => router.url !== before && !router.currentNavigation(),
      () => harness.detectChanges(),
    );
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
  const link = (label: string) => q<HTMLAnchorElement>('a').find((b) => text(b).startsWith(label))!;
  const row = (name: string) => q('tbody tr').find((r) => text(r).includes(name))!;
  return { harness, q, click, nav, type, pick, go, button, link, row, access, router, residents: TestBed.inject(ResidentStore) };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('a resident', () => {
  it('opens from the registry with every part of the record, and takes a correction', async () => {
    const t = await start();
    await t.go('/residents/resident-registry');
    await t.nav(t.row('Sample Resident 19').querySelector('a.btn')!);
    expect(t.router.url).toBe('/residents/resident/MM-RES-2024-9002');
    expect(text(t.q('.banner')[0])).toContain('Sample Resident 19');
    expect(text(t.q('.banner .pill')[0])).toBe('Verified');
    expect(t.q('.tabs button').map((b) => text(b).replace(/ \(\d+\)/, ''))).toEqual([
      'Profile',
      'Verification',
      'Household',
      'Requests',
      'Resident ID',
      'History',
    ]);

    // Correcting details: the name is locked, and the app's own checks apply.
    t.click(t.button('Correct details'));
    expect(text(t.q('section.card .note')[0])).toContain('The name is locked');
    const mobile = t.q<HTMLInputElement>('.field input')[1];
    t.type(mobile, '');
    t.click(t.button('Save the correction'));
    expect(text(t.q('[role=alert]')[0])).toBe('Please enter your mobile number.');
    t.type(mobile, '09XX XXX 0000');
    t.click(t.button('Save the correction'));
    expect(text(t.q('.facts')[0])).toContain('09XX XXX 0000');
    t.click(t.button('History'));
    expect(text(t.q('.line')[0])).toContain('Details corrected: mobile');

    // Her request leads to the request page; her ID to the ID page.
    t.click(t.button('Requests'));
    expect(t.q<HTMLAnchorElement>('a.line')[0].getAttribute('href')).toMatch(/^\/requests\/dokyu\/DOK-/);
    t.click(t.button('Resident ID'));
    expect(t.link('Open the ID').getAttribute('href')).toBe('/digital-id/card/MM-RES-2024-9002');
    t.click(t.button('Household'));
    await t.nav(t.link('Open the household'));
    expect(t.router.url).toMatch(/^\/residents\/household\/HH-2026-\d+$/);
    expect(text(t.q('.fhead h1')[0])).toContain('19 household');
    t.click(t.button('Residence and utilities'));
    expect(text(t.q('.facts')[0])).toContain('Housing ownership');
  });

  it('is hidden from someone scoped to other barangays, and read-only without the Edit action', async () => {
    const t = await start('tawad1');
    await t.go('/residents/resident/MM-RES-2024-9002'); // Matanglad
    expect(text(t.q('h1')[0])).toBe('That resident is not here');
    await t.go('/residents/resident-registry');
    await t.nav(t.row('Sample Resident 08').querySelector('a.btn')!);
    expect(text(t.q('.banner')[0])).toContain('Brgy. Tawad');
    expect(t.button('Correct details').disabled).toBe(true);
    expect(text(t.q('section.card')[0])).toContain('does not include: Edit');
  });

  it('records the Farmer and Fisherfolk sectors, with an RSBSA number only while Farmer is ticked (Sakuna step 5)', async () => {
    const t = await start();
    // A sample fisherman is in the Fisherfolk sector, as the app records it.
    expect(t.residents.byName('Sample Resident 20')!.classes).toContain('Fisherfolk');
    await t.go('/residents/resident/MM-RES-2024-9002');
    t.click(t.button('Correct details'));
    const ticks = t.q<HTMLLabelElement>('label.tick');
    expect(ticks.map(text).slice(-3)).toEqual(['4Ps beneficiary', 'Farmer', 'Fisherfolk']);
    const field = (label: string) =>
      t
        .q<HTMLLabelElement>('label.field')
        .find((l) => text(l).startsWith(label))
        ?.querySelector('input') ?? null;
    expect(field('RSBSA number')).toBeNull();
    t.click(ticks.find((l) => text(l) === 'Farmer')!.querySelector('input')!);
    expect(field('FishR number')).toBeNull();
    t.type(field('RSBSA number (Optional)')!, ' 05-41-12-001 ');
    t.click(t.button('Save the correction'));
    const facts = text(t.q('.facts')[0]);
    expect(facts).toContain('Farmer');
    expect(facts).toContain('RSBSA number05-41-12-001');
    expect(facts).not.toContain('FishR number');
    t.click(t.button('History'));
    expect(text(t.q('.line')[0])).toContain('Details corrected: classifications, RSBSA number');
  });

  it('takes "Prefer not to say", and since when somebody is a 4Ps member while 4Ps is ticked (2 Jan 2027)', async () => {
    const t = await start();
    await t.go('/residents/resident/MM-RES-2024-9002');
    t.click(t.button('Correct details'));
    const sex = t
      .q<HTMLLabelElement>('label.field')
      .find((l) => text(l).startsWith('Sex'))!
      .querySelector('select')!;
    expect(Array.from(sex.options).map((o) => o.textContent!.trim())).toEqual(['Male', 'Female', 'Prefer not to say']);
    t.pick(sex, 'Prefer not');
    const four = () =>
      t
        .q<HTMLLabelElement>('label.tick')
        .find((l) => text(l) === '4Ps beneficiary')!
        .querySelector('input')!;
    if (!four().checked) {
      expect(t.q('select[name=four-ps-year]').length).toBe(0);
      t.click(four());
    }
    t.pick(t.q('select[name=four-ps-year]')[0], '2019');
    t.pick(t.q('select[name=four-ps-month]')[0], '03');
    t.click(t.button('Save the correction'));
    expect(text(t.q('.facts')[0])).toContain('Prefer not to say ·');
    expect(text(t.q('.facts')[0])).toContain('4Ps member sinceMarch 2019');
    // The tick taken away takes the date with it.
    t.click(t.button('Correct details'));
    t.click(four());
    expect(t.q('select[name=four-ps-year]').length).toBe(0);
    t.click(t.button('Save the correction'));
    expect(text(t.q('.facts')[0])).not.toContain('4Ps member since');
    expect(t.residents.byName('Sample Resident 19')!.fourPsSince).toBe('');
  });
});

describe('verifying a resident', () => {
  it('goes through the review, rejects with a reason, takes the resubmission, then approves and issues the ID', async () => {
    const t = await start();
    await t.go('/residents/verification-queue');
    t.click(t.row('Sample Resident 16'));
    // No one-click approval: the queue leads to the review.
    expect(t.q('[aria-labelledby="d-h"] button.btn').map(text)).not.toContain('Approve');
    await t.nav(t.link('Start the review'));
    const id = t.residents.byName('Sample Resident 16')!.id;
    expect(t.router.url).toBe('/residents/resident/' + id + '/review');
    expect(t.q('.stepper li').map((l) => text(l).replace(/^\d ?/, ''))).toEqual([
      'Personal details',
      'Valid ID',
      'Face check',
      'Residency',
      'Decision',
    ]);

    // Straight to the decision without ticking: approve is closed, reject needs a reason.
    for (let i = 0; i < 4; i++) t.click(t.button('Next'));
    expect(t.q<HTMLInputElement>('input[name=dec]')[0].disabled).toBe(true);
    t.click(t.q('input[name=dec]')[1]);
    expect(t.button('Reject the verification').disabled).toBe(true);
    t.pick(t.q('.field select')[0], '0');
    expect(t.q<HTMLTextAreaElement>('.field textarea')[0].value).toBe('Valid ID photo is unclear or cropped.');
    await t.nav(t.button('Reject the verification'));
    expect(t.router.url).toBe('/residents/resident/' + id + '?view=verification');
    expect(text(t.q('.banner .pill')[0])).toBe('Rejected');
    expect(text(t.q('.note.bad')[0])).toContain('Valid ID photo is unclear or cropped.');
    expect(text(t.q('.note.bad')[0])).toContain('Keep all four corners in the frame');

    // The rejection is listed with its reason.
    await t.go('/residents/rejected-and-appeals');
    expect(text(t.row('Sample Resident 16'))).toContain('Valid ID photo is unclear or cropped.');
    await t.nav(t.row('Sample Resident 16').querySelector('a.btn')!);
    t.click(t.button('Resident resubmitted'));
    expect(text(t.q('[aria-labelledby="rv-h"] .pill')[0])).toBe('Resubmitted');

    // Second review: every check ticked, then approve.
    await t.nav(t.link('Start the review'));
    t.click(t.q('.tick input')[0]);
    t.click(t.button('Next'));
    t.click(t.q('.tick input')[0]);
    t.click(t.q('.tick input')[1]);
    t.click(t.button('Next'));
    t.click(t.q('.tick input')[0]);
    t.click(t.button('Next'));
    t.click(t.q('.tick input')[0]);
    t.click(t.q('.tick input')[1]);
    t.click(t.button('Next'));
    t.click(t.q('input[name=dec]')[0]);
    await t.nav(t.button('Approve and issue the Resident ID'));
    expect(text(t.q('.banner .pill')[0])).toBe('Verified');
    expect(text(t.q('.banner')[0])).toContain(id);

    // The lists agree: verified in the registry, an active ID in Digital ID.
    await t.go('/residents/resident-registry');
    t.type(t.q('input[type=search]')[0], 'Sample Resident 16');
    expect(text(t.row('Sample Resident 16'))).toContain('Verified');
    await t.go('/digital-id/resident-ids');
    expect(text(t.row('Sample Resident 16'))).toContain(id);
    expect(text(t.row('Sample Resident 16'))).toContain('Active');
    expect(t.residents.byName('Sample Resident 16')!.history.map((h) => h.what.split(/[:.]/)[0])).toEqual([
      'Registered in the app and submitted for verification',
      'Rejected',
      'Resubmitted for verification',
      'Verified',
    ]);
  });

  it('is closed to someone without the Verify action', async () => {
    const t = await start('viewer');
    const id = t.residents.byName('Sample Resident 16')!.id;
    await t.go('/residents/resident/' + id + '/review');
    expect(text(t.q('p.card')[0])).toContain('does not include: Verify');
    expect(t.q('.stepper')).toHaveLength(0);
  });
});

describe('a possible duplicate', () => {
  it('keeps the second sign-up on hold, then blocks it for good when it is the same person', async () => {
    const t = await start();
    const second = t.residents.byName('Sample Resident 19 (second sign-up)')!;
    expect(second.queue).toBe('Under Review');
    // On hold: it is in the queue, but there is no review to start.
    await t.go('/residents/verification-queue');
    expect(text(t.row('Sample Resident 19 (second sign-up)'))).toContain('Under Review');
    await t.go('/residents/resident/' + second.id + '/review');
    expect(t.q('.stepper')).toHaveLength(0);
    await t.go('/residents/resident/' + second.id + '?view=verification');
    expect(text(t.q('[aria-labelledby="rv-h"]')[0])).toContain('On hold');

    await t.go('/residents/duplicate-accounts');
    t.click(t.q<HTMLButtonElement>('section[aria-label="DUP-2026-0019"] button.btn')[0]); // same person
    expect(text(t.q('section[aria-label="DUP-2026-0019"] .pill')[0])).toBe('Possible duplicate'); // not yet: it asks first
    t.click(t.button('Yes, same person'));
    expect(text(t.q('section[aria-label="DUP-2026-0019"] .pill')[0])).toBe('Same person: verified account kept');
    const after = t.residents.byName('Sample Resident 19 (second sign-up)')!;
    expect(after).toMatchObject({ status: 'Rejected', blocked: true });
    expect(after.rejection!.reason).toBe('Duplicate of a verified account.');
    // The verified account is untouched, and both histories say what happened.
    expect(t.residents.byName('Sample Resident 19')!.status).toBe('Verified');
    expect(t.residents.byName('Sample Resident 19')!.history.at(-1)!.what).toContain('DUP-2026-0019 settled');

    // It is listed with the rejections, and cannot be resubmitted.
    await t.go('/residents/rejected-and-appeals');
    expect(text(t.row('Sample Resident 19 (second sign-up)'))).toContain('Duplicate of a verified account.');
    await t.nav(t.row('Sample Resident 19 (second sign-up)').querySelector('a.btn')!);
    expect(text(t.q('[aria-labelledby="rv-h"]')[0])).toContain('cannot be verified');
    expect(t.button('Resident resubmitted')).toBeUndefined();
  });

  it('sends the second sign-up on to verification when they are different people', async () => {
    const t = await start();
    await t.go('/residents/duplicate-accounts');
    t.click(t.q<HTMLButtonElement>('section[aria-label="DUP-2026-0020"] button.btn')[1]); // different people
    t.click(t.button('Yes, different people'));
    expect(text(t.q('section[aria-label="DUP-2026-0020"] .pill')[0])).toBe('Different people');
    const second = t.residents.byName('Sample Resident 08 (second sign-up)')!;
    expect(second.queue).toBe('Pending Review');
    await t.go('/residents/verification-queue');
    expect(text(t.row('Sample Resident 08 (second sign-up)'))).toContain('Pending Review');
    // Now it can be reviewed like anyone else.
    await t.go('/residents/resident/' + second.id + '/review');
    expect(t.q('.stepper li')).toHaveLength(5);
  });
});

describe('a Resident ID', () => {
  it('shows the card, wallet and QR checks, and can be suspended, reinstated and issued again', async () => {
    const t = await start();
    await t.go('/digital-id/resident-ids');
    await t.nav(t.row('Sample Resident 19').querySelector('a.btn')!);
    expect(t.router.url).toBe('/digital-id/card/MM-RES-2024-9002');
    expect(text(t.q('.idcard')[0])).toContain('Resident ID');
    t.click(t.button('Show the back'));
    expect(text(t.q('.idcard')[0])).toContain('Emergency contact');

    // Suspending needs a reason.
    t.click(t.button('Suspend'));
    expect(t.button('Suspend the ID').disabled).toBe(true);
    t.type(t.q('[aria-labelledby="ia-h"] textarea')[0], 'The resident asked for it after losing their phone.');
    t.click(t.button('Suspend the ID'));
    expect(text(t.q('.banner .pill')[0])).toBe('Suspended');
    expect(text(t.q('.note.bad')[0])).toContain('losing their phone');
    await t.go('/digital-id/resident-ids');
    expect(text(t.row('Sample Resident 19'))).toContain('Suspended');
    await t.nav(t.row('Sample Resident 19').querySelector('a.btn')!);
    t.click(t.button('Reinstate'));
    expect(text(t.q('.banner .pill')[0])).toBe('Active');

    // Her one QR check opens with what the scanner read.
    t.click(t.button('QR checks (1)'));
    await t.nav(t.q('a.line')[0]);
    expect(t.router.url).toBe('/digital-id/scan/0');
    expect(text(t.q('.payload')[0])).toContain(
      'DEMO ONLY - NOT A VALID GOVERNMENT ID Resident number: MM-RES-2024-9002 Name: Sample Resident 19 Barangay: Matanglad, Milagros, Masbate',
    );

    // Issuing again: a stepper, with the details confirmed first.
    await t.go('/digital-id/resident-ids');
    await t.nav(t.q('.toolbar .btn.primary')[0]); // Issue an ID
    expect(t.router.url).toBe('/digital-id/issue');
    expect(t.button('Next').disabled).toBe(true);
    t.pick(t.q('.field select')[0], 'MM-RES-2023-0041'); // expired
    t.click(t.button('Next'));
    expect(t.button('Next').disabled).toBe(true);
    t.click(t.q('.tick input')[0]);
    t.click(t.button('Next'));
    expect(t.button('Issue the ID').disabled).toBe(true);
    t.click(t.q('input[name=why]')[0]);
    await t.nav(t.button('Issue the ID'));
    expect(t.router.url).toBe('/digital-id/card/MM-RES-2023-0041');
    expect(text(t.q('.banner .pill')[0])).toBe('Active');
    expect(text(t.q('.banner')[0])).toContain(
      'valid until ' +
        ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date().getMonth()] +
        ' ' +
        (new Date().getFullYear() + 3),
    );
  });

  it('gives a view-only person the record but no actions, and hides IDs that are not issued', async () => {
    const t = await start('viewer');
    await t.go('/digital-id/card/MM-RES-2024-9002');
    expect(t.button('Suspend').disabled).toBe(true);
    expect(text(t.q('[aria-labelledby="ia-h"]')[0])).toContain('does not include: Suspend, Issue');
    await t.go('/digital-id/issue');
    expect(text(t.q('p.card')[0])).toContain('does not include: Issue');
    // Someone still waiting for verification has no ID to open.
    await t.go('/digital-id/card/' + t.residents.byName('Sample Resident 20')!.id);
    expect(text(t.q('h1')[0])).toBe('That ID is not here');
  });

  it('opens each government ID type with what the app asks for and who added it', async () => {
    const t = await start();
    await t.go('/digital-id/government-id-wallet');
    await t.nav(t.row('PhilSys').querySelector('a.btn')!);
    expect(t.router.url).toBe('/digital-id/wallet/philsys');
    expect(text(t.q('.banner')[0])).toContain('PhilSys National ID');
    expect(text(t.q('.facts')[0])).toContain('PhilSys Card Number (PCN), 16 digits');
    await t.go('/digital-id/wallet/senior');
    expect(text(t.q('.facts')[0])).toContain('Residents 60 and older');
    // Every row of the wallet list and the scan log leads somewhere.
    await t.go('/digital-id/government-id-wallet');
    expect(t.q('tbody tr').every((r) => !!r.querySelector('a.btn'))).toBe(true);
    await t.go('/digital-id/qr-scan-log');
    expect(t.q('tbody tr').every((r) => !!r.querySelector('a.btn'))).toBe(true);
  });
});
