import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { TABS } from '../core/nav';

async function open(url: string, as = 'sa') {
  localStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn(as);
  await harness.navigateByUrl(url);
  harness.detectChanges();
  const body = harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body.querySelectorAll<T>('main ' + sel));
  const click = (el: Element) => {
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  const type = (el: Element, value: string) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  return {
    harness,
    body,
    q,
    click,
    type,
    go: async (u: string) => {
      await harness.navigateByUrl(u);
      harness.detectChanges();
    },
  };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

// One test per sub function page: each gets its own time limit, so a busy machine can't push a tab with
// many pages (Sakuna has ten) past it.
describe('every sub function page', () => {
  for (const tab of TABS) {
    for (const sub of tab.subs) {
      // Dokyu › Fees opens Services for anyone who can open it (Kim, 25 Dec 2026).
      const at = sub.slug === 'fees' ? 'services-catalogue' : sub.slug;
      it(`opens for the Super Admin with a heading and content: ${tab.label} › ${sub.label}`, async () => {
        const { body } = await open('/' + tab.key + '/' + sub.slug);
        expect(TestBed.inject(Router).url, sub.label).toBe('/' + tab.key + '/' + at);
        expect(body.querySelector('main h1'), sub.label).not.toBeNull();
        expect(body.querySelectorAll('main section, main article').length, sub.label).toBeGreaterThan(1);
      });
    }
  }
});

describe('a table page', () => {
  it('DOKYU-TWO-SERVICES: lists the two services in the app, the others under "Switched off", and searches both', async () => {
    const { q, type } = await open('/dokyu/services-catalogue');
    const main = () => q('[aria-labelledby="t-h"] tbody tr'),
      off = () => q('[aria-labelledby="off-h"] tbody tr');
    expect(main().map(text)).toEqual([
      expect.stringContaining('Certificate of Live Birth (Certified Copy)'),
      expect.stringContaining('Death Certificate (Certified Copy)'),
    ]);
    expect(text(q('#off-h')[0])).toBe('Switched off');
    expect(off()).toHaveLength(19);
    expect(text(off()[0])).toContain('Switched off');
    // Switched-off services stay readable (their name opens them) but offer no request action.
    expect(off()[0].querySelectorAll('a.btn, button.btn')).toHaveLength(0);
    type(q('.search input')[0], 'cedula');
    expect(main()).toHaveLength(0);
    expect(off()).toHaveLength(1);
    expect(text(off()[0])).toContain('Cedula');
  });

  it('filters by status', async () => {
    const { q, click } = await open('/dokyu/request-queue');
    click(q('.filter').find((b) => text(b) === 'Under Verification')!);
    expect(q('tbody tr')).toHaveLength(2);
    expect(q('tbody tr').every((r) => text(r).includes('Under Verification'))).toBe(true);
  });

  it('adds, edits and removes a row, and logs it for the audit log', async () => {
    const { q, click, type, go, body } = await open('/tulong/programs');
    expect(q('tbody tr')).toHaveLength(10);
    click(q('tbody .btn')[0]); // Edit Medical AICS
    const who = q('.editor input')[2];
    type(who, 'Hospital and medicine costs');
    click(q('.editor .btn.primary')[0]);
    expect(text(q('tbody tr')[0])).toContain('Hospital and medicine costs');
    expect(text(body.querySelector('.did-note')!)).toContain('Saved Medical AICS');

    click(q('tbody .btn')[0]);
    click(q('.editor .btn.danger')[0]);
    expect(q('tbody tr')).toHaveLength(9);

    await go('/access/audit-log');
    expect(text(q('tbody tr')[0])).toContain('removed Medical AICS from Programs');
    expect(text(q('tbody tr')[1])).toContain('changed Medical AICS in Programs');
  });

  it('offers a barangay-scoped person only their barangays when adding', async () => {
    const { q, click, go } = await open('/residents/resident-registry', 'tawad1');
    expect(q('tbody tr').every((r) => text(r).includes('Tawad'))).toBe(true);
    // Give them a page with an add form that asks for a barangay.
    TestBed.inject(AccessService).update('tawad1', (p) => {
      p.tabs['sakuna'].subs.push('evacuation-centres');
      p.tabs['sakuna'].items['Evacuation centres'] = ['View', 'Respond'];
      return p;
    });
    await go('/sakuna/evacuation-centres');
    click(q('.toolbar .btn.primary')[0]);
    const options = q<HTMLSelectElement>('.editor select')
      .map((sel) => Array.from(sel.options).map((o) => o.value))
      .find((o) => o.includes('Tawad'));
    expect(options).toEqual(['Tawad']);
  });

  it('lets a view-only person search and export, but not add or edit', async () => {
    const { q } = await open('/dokyu/services-catalogue', 'viewer');
    expect(q('.search input')).toHaveLength(1);
    expect(q('.toolbar .btn').map(text)).toEqual(['Export CSV']);
    expect(q('tbody .btn')).toHaveLength(0);
  });
});

describe('a card page', () => {
  it('reorders the Home banners and replaces an image', async () => {
    const { q, click, body } = await open('/app-content/home-banners');
    const titles = () => q('.tile h2').map(text);
    expect(titles()).toEqual(['Home banner 1', 'Home banner 2', 'Home banner 3']);
    click(q('.tile')[0].querySelectorAll('.btn')[2]); // Later
    expect(titles()).toEqual(['Home banner 2', 'Home banner 1', 'Home banner 3']);
    expect(text(body.querySelector('.did-note')!)).toContain('Residents see this order');
    click(q('.tile')[0].querySelectorAll('.btn')[0]); // Replace image
    const photo = q<HTMLSelectElement>('.editor select').find((s) => Array.from(s.options).some((o) => o.value === 'img/park.jpg'))!;
    photo.value = 'img/park.jpg';
    photo.dispatchEvent(new Event('change'));
    click(q('.editor .btn.primary')[0]);
    // Original photos are never shown (Paul's rule): the tile keeps the "No image yet" state at 16:9.
    expect(q<HTMLImageElement>('.tile img').length).toBe(0);
    expect(text(q('.tile')[0])).toContain('No image yet');
  });
});

describe('inviting an admin', () => {
  it('adds a person with no access and opens their permissions', async () => {
    const { q, click, body } = await open('/access/admin-users');
    const before = q('tbody tr').length;
    click(body.querySelector('.banner .btn')!);
    // The permissions page loads lazily: wait for the navigation itself.
    await until(() => TestBed.inject(Router).url.includes('/access/permissions'));
    expect(TestBed.inject(Router).url).toContain('/access/permissions?person=invited-');
    const access = TestBed.inject(AccessService);
    expect(access.all()).toHaveLength(before + 1);
    expect(Object.keys(access.all().at(-1)!.tabs)).toEqual([]);
  });
});
