import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { ServicesApi } from '../../core/services-api';
import { CurrentRound } from '../../core/relief-current-round';
import { until } from '../../../testing/until';
import { PageFrame } from '../page-frame';
import { LiveServicesCatalogue } from './services-catalogue';

@Component({ selector: 'app-page-frame', template: '<div class="frame"><ng-content select="[inBanner]" /></div>' })
class FrameStub {
  readonly tab = input<unknown>();
  readonly active = input<unknown>();
  readonly title = input<unknown>();
  readonly desc = input<unknown>();
  readonly live = input<unknown>();
}
@Component({ template: '<p class="service-page">service page</p>' })
class ServicePageStub {}

const row = (key: string, name: string, group: string, office: string) =>
  ({ key, name, group, office, status: 'Published', fee: 'Free', days: '1 day', can_manage: true, has_draft: false }) as never;

async function setup(
  opts: { canAdd?: boolean; create?: () => Promise<unknown>; reliefRules?: string[]; who?: Record<string, unknown>; more?: number } = {},
) {
  const more = Array.from({ length: opts.more ?? 0 }, (_, i) =>
    row('tulong_sample_' + (i + 1), 'Sample program ' + String(i + 1).padStart(2, '0'), 'AICS', 'Sample office'),
  );
  const api = {
    services: vi.fn().mockResolvedValue({
      items: [
        row('tulong_food', 'Sample food relief (synthetic)', 'AICS', 'Municipal Social Welfare and Development Office'),
        row('tulong_drill', 'Sample relief drill (synthetic)', 'Drill', 'Municipal Disaster Risk Reduction and Management Office'),
        ...more,
      ],
      can_add: opts.canAdd ?? true,
    }),
    create: vi.fn(opts.create ?? (() => Promise.resolve({ key: 'tulong_sample_new' }))),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'tulong/programs', component: LiveServicesCatalogue, data: { tab: 'tulong', sub: 'programs' } },
        { path: 'services/:key', component: ServicePageStub },
      ]),
      { provide: ServicesApi, useValue: api },
      { provide: AccessService, useValue: { current: signal(opts.who ?? { id: 'p', tabs: {} }) } },
      {
        provide: CurrentRound,
        useValue: {
          rows: signal([]),
          summaries: signal(
            (opts.reliefRules ?? []).map((key) => ({ key, label: key, state: 'published', summary: '', cycleId: null, hasRule: true })),
          ),
          complete: signal(true),
          load: vi.fn().mockResolvedValue(undefined),
        },
      },
    ],
  });
  TestBed.overrideComponent(LiveServicesCatalogue, { remove: { imports: [PageFrame] }, add: { imports: [FrameStub] } });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/tulong/programs', LiveServicesCatalogue);
  const el = () => harness.routeNativeElement as HTMLElement;
  const render = () => {
    harness.fixture.detectChanges();
    return el()?.textContent ?? '';
  };
  await until(
    () => api.services.mock.calls.length > 0 && render().includes('Sample food relief'),
    () => render(),
  );
  return { harness, api, el, render };
}
const type = (el: HTMLElement, name: string, value: string) => {
  const f = el.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name=${name}]`)!;
  f.value = value;
  f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input'));
};

describe('Tulong › Programs: Add a program (Ella’s relief redesign, 21 Dec 2026)', () => {
  it('adds a program as a draft with its name, group and office, then opens its page to finish and publish', async () => {
    const x = await setup();
    const add = [...x.el().querySelectorAll('button')].find((b) => b.textContent!.includes('Add a program'))!;
    add.click();
    x.render();
    // The form's fields join it a moment after it appears.
    await x.harness.fixture.whenStable();
    // The offices and groups offered are the ones the programs already use.
    expect([...x.el().querySelectorAll('select[name=poffice] option')].map((o) => o.textContent!.trim())).toEqual([
      'Choose the office',
      'Municipal Disaster Risk Reduction and Management Office',
      'Municipal Social Welfare and Development Office',
    ]);
    const save = () => [...x.el().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.includes('Save as a draft'))!;
    expect(save().disabled).toBe(true);
    type(x.el(), 'pname', 'Sample typhoon packs (synthetic)');
    type(x.el(), 'pgroup', 'AICS');
    type(x.el(), 'poffice', 'Municipal Social Welfare and Development Office');
    await until(
      () => !save().disabled,
      () => x.render(),
    );
    save().click();
    await until(
      () => TestBed.inject(Router).url === '/services/tulong_sample_new',
      () => x.render(),
    );
    expect(x.api.create).toHaveBeenCalledWith('tulong', {
      name: 'Sample typhoon packs (synthetic)',
      group: 'AICS',
      office: 'Municipal Social Welfare and Development Office',
      description: '',
    });
  });

  it('says plainly why a program could not be added, and keeps what was typed', async () => {
    const x = await setup({ create: () => Promise.reject(new ApiError(409, 'NAME_TAKEN', '"x" is already in use in tulong')) });
    [...x.el().querySelectorAll('button')].find((b) => b.textContent!.includes('Add a program'))!.click();
    x.render();
    // The form's fields join it a moment after it appears.
    await x.harness.fixture.whenStable();
    type(x.el(), 'pname', 'Sample food relief (synthetic)');
    type(x.el(), 'pgroup', 'AICS');
    type(x.el(), 'poffice', 'Municipal Social Welfare and Development Office');
    x.render();
    [...x.el().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.includes('Save as a draft'))!.click();
    await until(
      () => !!x.el().querySelector('.addp [role=alert]'),
      () => x.render(),
    );
    expect(x.el().querySelector<HTMLInputElement>('[name=pname]')!.value).toBe('Sample food relief (synthetic)');
  });

  it('a program that is saved but whose page can’t be loaded reads as saved, with the way to it (25 Dec 2026)', async () => {
    const x = await setup();
    [...x.el().querySelectorAll('button')].find((b) => b.textContent!.includes('Add a program'))!.click();
    x.render();
    // The form's fields join it a moment after it appears.
    await x.harness.fixture.whenStable();
    type(x.el(), 'pname', 'Sample typhoon packs (synthetic)');
    type(x.el(), 'pgroup', 'AICS');
    type(x.el(), 'poffice', 'Municipal Social Welfare and Development Office');
    x.render();
    const read = x.api.services.mock.calls.length;
    vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
    [...x.el().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.includes('Save as a draft'))!.click();
    await until(
      () => !!x.el().querySelector('.did-note'),
      () => x.render(),
    );
    const said = x.el().querySelector('.did-note')!;
    expect(said.textContent).toContain(
      'Sample typhoon packs (synthetic) is saved as a draft, but its page didn’t open. Don’t add it again.',
    );
    expect(said.querySelector('a')!.getAttribute('href')).toBe('/services/tulong_sample_new');
    // The form is gone, and the list is read again so the new program is on it.
    expect(x.el().querySelector('.addp')).toBeNull();
    expect(x.api.services.mock.calls.length).toBeGreaterThan(read);
    expect(x.api.create).toHaveBeenCalledTimes(1);
  });

  it('offers no Add a program without the right to add', async () => {
    const x = await setup({ canAdd: false });
    expect([...x.el().querySelectorAll('button')].some((b) => b.textContent!.includes('Add a program'))).toBe(false);
  });
});

describe('Tulong › Programs: relief goods listed apart (Ella, 22 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());
  const tables = (el: HTMLElement) => [...el.querySelectorAll('table')].map((t) => t.textContent ?? '');

  it('lists Food / Relief Assistance under Relief goods, not with the Tulong programs, with its program page', async () => {
    const x = await setup();
    const [main, relief] = tables(x.el());
    expect(main).toContain('Sample relief drill');
    expect(main).not.toContain('Sample food relief');
    expect(relief).toContain('Sample food relief');
    expect(x.render()).toContain('Families ask for these through Family relief in the app.');
    expect(x.render()).toContain('1 of 1');
    const page = [...x.el().querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent?.trim() === 'Program page');
    expect(page?.getAttribute('href')).toBe('/services/tulong_food');
  });

  it('moves a program with a relief allowance there too', async () => {
    const x = await setup({ reliefRules: ['tulong_drill'] });
    // Every sample program gives relief goods now, so the Tulong table is not drawn; Relief goods is the only table.
    const all = tables(x.el());
    expect(all.length).toBe(1);
    const relief = all[0];
    expect(relief).toContain('Sample relief drill');
    expect(relief).toContain('Sample food relief');
    expect(x.render()).toContain('0 of 0');
  });

  it('links to Relief & logistics › Operations (where allowances are set) only for someone who can open it', async () => {
    const link = (el: HTMLElement) =>
      [...el.querySelectorAll('a')].some((a) => a.textContent?.includes('Open Relief & logistics › Operations'));
    let x = await setup();
    expect(link(x.el())).toBe(false);
    TestBed.resetTestingModule();
    x = await setup({
      who: {
        id: 'p',
        superAdmin: false,
        scope: 'lgu',
        tabs: {
          sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } },
          tulong: { subs: ['programs'], items: {} },
        },
      },
    });
    expect(link(x.el())).toBe(true);
  });

  it('shows ten programs a page with a pager, each office on a line under its name (review at 1017 px, 22 Dec 2026)', async () => {
    const x = await setup({ more: 10 });
    const main = () => x.el().querySelector('table')!;
    const names = () => [...main().querySelectorAll('tbody td.nm a')].map((a) => a.textContent!.trim());
    expect(names().length).toBe(10);
    expect(x.render()).toContain('11 of 11');
    expect(main().querySelector('tbody td.nm small')!.textContent).toBe('Municipal Disaster Risk Reduction and Management Office');
    expect([...main().querySelectorAll('thead th')].map((th) => th.textContent!.trim())).toEqual([
      'Name · office',
      'Group',
      'Fee · processing',
      'Status',
      'Actions',
    ]);
    expect(main().querySelector('tbody td.fp')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Free 1 day');
    const next = x.el().querySelector<HTMLButtonElement>('app-pager button[title="Next page"]')!;
    next.click();
    await until(
      () => names().length === 1,
      () => x.render(),
    );
    expect(names()).toEqual(['Sample program 10']);
    // A new search starts again at the first page.
    const search = x.el().querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'Sample program';
    search.dispatchEvent(new Event('input'));
    await until(
      () => names().length === 10,
      () => x.render(),
    );
    expect(names()[0]).toBe('Sample program 01');
  });

  it('puts each red mark beside its label in Add a program', async () => {
    const x = await setup();
    const add = [...x.el().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Add a program'))!;
    add.click();
    x.render();
    const labels = [...x.el().querySelectorAll('.addgrid label.field')];
    expect(labels.length).toBe(4);
    expect(labels.filter((l) => l.querySelector(':scope > .req-mark')).length).toBe(3);
  });
});
