import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';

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

describe('my work queue', () => {
  /** Every card on the lanes, after opening each lane in full. */
  const allCards = (q: <T extends Element>(sel: string) => T[], click: (el: Element) => void) => {
    for (const more of q<HTMLButtonElement>('.lane .more').filter((b) => text(b).startsWith('Show all'))) click(more);
    return q('li.card-item');
  };
  const kindSelect = (q: <T extends Element>(sel: string) => T[]) =>
    q<HTMLLabelElement>('.filters label.fl')
      .find((l) => text(l).startsWith('Kind'))!
      .querySelector('select')!;

  it('gathers open records from every queue, and opens the chosen one', async () => {
    const { q, go, body, click, harness } = await open('/dashboard/my-work-queue');
    // By phase: one lane each, five cards before "Show all", so the page stays about one scroll.
    expect(q('.lane h3').map(text).slice(0, 4)).toEqual(['To check', 'To approve', 'In progress', 'Ready to release']);
    expect(q('.lane').every((l) => l.querySelectorAll('li.card-item').length <= 5)).toBe(true);
    const only = (kind: string) => {
      const sel = kindSelect(q);
      sel.value = kind;
      sel.dispatchEvent(new Event('change'));
      harness.detectChanges();
      return allCards(q, click).map(text);
    };
    expect(only('Verification').some((r) => r.includes('Resident verification'))).toBe(true);
    const dokyu = only('Dokyu');
    expect(dokyu.some((r) => r.includes('DOK-2026-1188'))).toBe(true);
    expect(dokyu.every((r) => r.startsWith('Dokyu'))).toBe(true);
    const tulong = only('Tulong');
    expect(tulong.some((r) => r.includes('TUL-2026-0231'))).toBe(true);
    const sakuna = only('Sakuna');
    expect(sakuna.some((r) => r.includes('IR-2026-0007'))).toBe(true);
    // Finished records are not work.
    expect(sakuna.some((r) => r.includes('IR-2026-0002'))).toBe(false);
    expect(
      q('li.card-item')
        .find((r) => text(r).includes('IR-2026-0007'))!
        .querySelector('a')!
        .getAttribute('href'),
    ).toBe('/sakuna/incident-reports/IR-2026-0007');
    only('Tulong');
    const href = q('li.card-item')
      .find((r) => text(r).includes('TUL-2026-0229'))!
      .querySelector('a')!
      .getAttribute('href')!;
    expect(href).toBe('/requests/tulong/TUL-2026-0229');
    await go(href);
    expect(text(body.querySelector('main .banner h1')!)).toBe('Educational AICS');
  });

  it('shows a scoped person only their own work', async () => {
    const { q } = await open('/residents/resident-registry', 'mswdo2');
    void q;
    const access = TestBed.inject(AccessService);
    access.update('mswdo2', (p) => ({
      ...p,
      tabs: { ...p.tabs, dashboard: { subs: ['my-work-queue'], items: { 'My work queue': ['View'] } } },
    }));
    const q2 = <T extends Element>(sel: string) => Array.from(document.querySelectorAll<T>('main ' + sel));
    await TestBed.inject(Router).navigateByUrl('/dashboard/my-work-queue');
    TestBed.tick();
    const rows = allCards(q2, (el) => {
      (el as HTMLElement).click();
      TestBed.tick();
    }).map(text);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => /Tawad|Bacolod/.test(r))).toBe(true);
    expect(rows.every((r) => /Tulong|Dokyu/.test(r))).toBe(true);
  });
});

describe('purpose-built form fields', () => {
  it('saves an event date and details, and shows them on the card', async () => {
    const { q, click, type } = await open('/balita/events');
    click(q('.tile')[0].querySelector('button.btn')!);
    const date = q<HTMLInputElement>('.editor input[type=date]')[0];
    expect(date).toBeTruthy();
    type(date, '2027-05-17');
    type(q('.editor textarea')[0], 'Free concert on the boulevard.');
    click(q('.editor .btn.primary')[0]);
    expect(text(q('.tile')[0])).toContain('17 May 2027');
    expect(text(q('.tile')[0])).toContain('Free concert on the boulevard.');
  });

  it('keeps a FAQ answer with its question', async () => {
    const { q, click, type } = await open('/support/help-and-faq');
    click(q('tbody .btn')[0]);
    type(q('.editor textarea')[0], 'Sign up, then wait for your barangay to check your ID.');
    click(q('.editor .btn.primary')[0]);
    click(q('tbody .btn')[0]);
    expect(q<HTMLTextAreaElement>('.editor textarea')[0].value).toContain('wait for your barangay');
  });
});

describe('computed pages', () => {
  it('counts scoped staff per barangay from the live access settings', async () => {
    const { q, go, type } = await open('/access/scopes');
    const tawad = () => {
      type(q('.search input')[0], 'Tawad');
      return text(q('tbody tr').find((r) => text(r).startsWith('Tawad'))!);
    };
    expect(tawad()).toContain('2'); // MSWDO Staff 2 and Brgy. Tawad Staff 1
    expect(q('tbody .btn')).toHaveLength(0); // computed rows cannot be edited
    TestBed.inject(AccessService).update('tawad1', (p) => ({ ...p, scope: ['Bangad'] }));
    await go('/access/scopes');
    expect(tawad()).toContain('1');
  });

  it('downloads a report limited to what the person can open', async () => {
    const made: Blob[] = [];
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => {
      made.push(b);
      return 'blob:x';
    };
    (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => undefined;
    const { q, click, body } = await open('/dashboard/reports-and-exports');
    click(
      q('tbody tr')
        .find((r) => text(r).includes('Dokyu requests'))!
        .querySelector('.btn')!,
    );
    expect(made).toHaveLength(1);
    const csv = await made[0].text();
    expect(csv.split('\n')[0]).toBe('Service,Reference,Resident,Barangay,Age,Status');
    expect(csv).toContain('DOK-2026-1188');
    expect(text(body.querySelector('.notice.ok')!)).toContain('Downloaded "Dokyu requests": 8 rows');
  });
});

describe('addresses', () => {
  it('tells a mistyped address apart from one the person may not open', async () => {
    const { go } = await open('/dokyu/no-such-page');
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/not-found');
    TestBed.inject(AccessService).signIn('editor1');
    await go('/dokyu/request-queue');
    expect(router.url).toBe('/no-access');
  });
});
