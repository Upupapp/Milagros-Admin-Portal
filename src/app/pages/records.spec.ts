import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { RECORD_SPECS } from '../core/records';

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
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 40));
    for (let i = 0; i < 800 && router.currentNavigation(); i++) await new Promise((r) => setTimeout(r, 25));
    harness.detectChanges();
  };
  const click = (el: Element) => {
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  const nav = async (el: Element) => {
    click(el);
    await settle();
  };
  const type = (el: Element, value: string) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  const go = async (u: string) => {
    await harness.navigateByUrl(u);
    harness.detectChanges();
  };
  const button = (label: string) => q<HTMLButtonElement>('button').find((b) => text(b).startsWith(label))!;
  const row = (name: string) => q('tbody tr').find((r) => text(r).includes(name))!;
  const answer = (value: string) => type(q('[aria-labelledby="rp-h"] textarea, [aria-labelledby="rp-h"] input')[0], value);
  return { harness, q, click, nav, type, go, button, row, answer, access, router };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const pill = (t: Awaited<ReturnType<typeof start>>) => text(t.q('.banner .pill')[0]);

describe('record pages', () => {
  it('open for every row of every list that has them', async () => {
    const t = await start();
    const data = TestBed.inject(PageData);
    for (const [key, spec] of Object.entries(RECORD_SPECS)) {
      const [tab, sub] = key.split('/');
      const col = pageFor(tab, sub)!.cols!.findIndex((c) => c.key === spec.id);
      const rows = data.rows(tab, sub);
      expect(rows.length, key).toBeGreaterThan(0);
      for (const r of rows) {
        await t.go('/' + tab + '/' + sub + '/' + encodeURIComponent(String(r.cells[col])));
        expect(t.q('.banner h1').length, key + ' ' + r.cells[col]).toBe(1);
        expect(text(t.q('h1')[0]), key).not.toBe('That record is not here');
        expect(t.q('.facts div').length, key).toBeGreaterThan(2);
      }
      // And the list links to them.
      await t.go('/' + key);
      const linked = pageFor(tab, sub)!.queue ? t.q('tbody tr').length > 0 : t.q('tbody tr').every((r) => !!r.querySelector('a.btn'));
      expect(linked, key).toBe(true);
    }
  });

  it('takes an incident from new to closed, with who responded and what was done', async () => {
    const t = await start();
    await t.go('/sakuna/incident-reports');
    t.click(t.row('IR-2026-0007'));
    await t.nav(t.q<HTMLAnchorElement>('[aria-labelledby="d-h"] a.btn').find((a) => text(a) === 'Open the full record')!);
    expect(t.router.url).toBe('/sakuna/incident-reports/IR-2026-0007');
    expect(t.q('.stepper li').map((l) => text(l).replace(/^\d ?/, ''))).toEqual(['New', 'Acknowledged', 'Closed']);
    t.click(t.button('Acknowledge'));
    expect(t.button('Acknowledge').disabled).toBe(true); // needs who is responding
    t.answer('MDRRMO team sent to the covered court');
    t.click(t.button('Acknowledge'));
    expect(pill(t)).toBe('Acknowledged');
    t.click(t.button('Close the report'));
    t.answer('Water receded by 7 AM. No one hurt.');
    t.click(t.button('Close the report'));
    expect(pill(t)).toBe('Closed');
    expect(text(t.q('[aria-labelledby="rp-h"]')[0])).toContain('Nothing more to do');
    t.click(t.button('Activity (3)'));
    expect(t.q('.line').map(text)[0]).toContain('Closed. Water receded by 7 AM. No one hurt.');
    // The list shows the same status.
    await t.go('/sakuna/incident-reports');
    expect(text(t.row('IR-2026-0007'))).toContain('Closed');
  });

  it('opens, fills and closes an evacuation center, and the list follows', async () => {
    const t = await start();
    await t.go('/sakuna/evacuation-centres');
    await t.nav(t.row('San Carlos covered court').querySelector('a.btn')!);
    expect(pill(t)).toBe('Standby');
    t.click(t.button('Open the center'));
    t.answer('Flood watch in San Carlos');
    t.click(t.button('Open the center'));
    expect(pill(t)).toBe('Open');
    t.click(t.button('Update how full it is'));
    t.answer('140');
    expect(t.button('Update how full it is').disabled).toBe(true); // 0 to 100 only
    t.answer('65');
    t.click(t.button('Update how full it is'));
    expect(text(t.q('.banner')[0])).toContain('65% occupied');
    await t.go('/sakuna/evacuation-centres');
    expect(text(t.row('San Carlos covered court'))).toContain('65%');
    expect(text(t.row('San Carlos covered court'))).toContain('Open');
  });

  it('refunds a payment only with a reason, and only with the Refund action', async () => {
    const t = await start();
    await t.go('/payments/transactions');
    await t.nav(t.row('PAY-2026-3120').querySelector('a.btn')!);
    expect(t.router.url).toBe('/payments/transactions/PAY-2026-3120');
    t.click(t.button('Refund'));
    t.answer('too short');
    expect(t.button('Refund').disabled).toBe(true);
    t.answer('The resident paid twice for the same request.');
    t.click(t.button('Refund'));
    expect(pill(t)).toBe('Refunded');
    await t.go('/payments/transactions/PAY-2026-3118');
    t.click(t.button('Mark as paid'));
    t.answer('OR 0012345');
    t.click(t.button('Mark as paid'));
    expect(pill(t)).toBe('Paid');

    t.access.signIn('viewer');
    await t.go('/payments/transactions/PAY-2026-3119');
    expect(t.button('Refund').disabled).toBe(true);
    expect(text(t.q('[aria-labelledby="rp-h"]')[0])).toContain('does not include: Refund');
  });

  it('releases a document from the pickup list, and the request shows it', async () => {
    const t = await start();
    await t.go('/dokyu/release-and-pickup');
    await t.nav(t.row('DOK-2026-1171').querySelector('a.btn')!);
    expect(text(t.q('.banner')[0])).toContain('Live Birth copy');
    // It links to the resident and to the full request.
    expect(t.q<HTMLAnchorElement>('a.line').map((a) => a.getAttribute('href'))).toEqual([
      '/residents/resident/MM-RES-2024-9002',
      '/requests/dokyu/DOK-2026-1171',
    ]);
    t.click(t.button('Release'));
    t.answer('Sample Resident 19');
    t.click(t.button('Release'));
    expect(pill(t)).toBe('Released');
    await t.go('/requests/dokyu/DOK-2026-1171');
    expect(pill(t)).toBe('Released');
  });

  it('replies to a problem report, closes it, and handles a privacy request', async () => {
    const t = await start();
    await t.go('/support/problem-reports');
    await t.nav(t.row('Sample Resident 19').querySelector('a.btn')!);
    expect(text(t.q('.facts')[0])).toContain('Hindi bumubukas ang Resident ID');
    t.click(t.button('Reply'));
    t.answer('Salamat po. Paki-update ang app at subukan muli.');
    t.click(t.button('Reply'));
    expect(pill(t)).toBe('Replied');
    t.click(t.button('Close the report'));
    expect(pill(t)).toBe('Closed');

    await t.go('/support/privacy-requests');
    await t.nav(t.row('Sample Resident 16').querySelector('a.btn')!);
    expect(text(t.q('.banner h1')[0])).toBe('Delete my account and data');
    t.click(t.button("Confirm the resident's identity"));
    t.answer('Resident ID checked at the municipal hall');
    t.click(t.button("Confirm the resident's identity"));
    expect(pill(t)).toBe('Under Verification');
    t.click(t.button('Record what was done'));
    t.answer('Account and data removed; the resident was told by email.');
    t.click(t.button('Record what was done'));
    expect(pill(t)).toBe('Released');
  });

  it('does not open a record outside the person’s barangays', async () => {
    const t = await start('tawad1');
    await t.go('/sakuna/incident-reports/IR-2026-0007'); // Tawad
    expect(text(t.q('.banner h1')[0])).toBe('Flooding');
    await t.go('/sakuna/incident-reports/IR-2026-0005'); // Calumpang
    expect(text(t.q('h1')[0])).toBe('That record is not here');
    await t.go('/payments/transactions/PAY-2026-3120'); // not in their access at all
    expect(t.router.url).toBe('/no-access');
  });

  it('FE-39: a sample payout links to its resident and request in the sample-data build; an API build has no sample record pages', async () => {
    const t = await start('mswdo-head');
    const data = TestBed.inject(PageData);
    const col = pageFor('tulong', 'payouts')!.cols!.findIndex((c) => c.key === 'program');
    const ids = data.rows('tulong', 'payouts').map((r) => String(r.cells[col]));
    const opens = () => t.q<HTMLAnchorElement>('.facts ~ a.line').map((a) => a.getAttribute('href') ?? '');
    // Local mode: the resident and request pages read the same sample data, so the links lead somewhere.
    let linked = 0;
    for (const id of ids) {
      await t.go('/tulong/payouts/' + encodeURIComponent(id));
      linked += opens().filter((h) => h.startsWith('/residents/resident/') || h.startsWith('/requests/')).length;
    }
    expect(linked).toBeGreaterThan(0);
    // API build (owner, 23 Nov 2026): sample data is never passed off as live, so a sample record's page is Not found there.
    Object.defineProperty(t.access, 'mode', { value: 'api' });
    for (const id of ids) {
      await t.go('/tulong/payouts/' + encodeURIComponent(id));
      expect(t.router.url, id).toBe('/not-found');
    }
  });
});
