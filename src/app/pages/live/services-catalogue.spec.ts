import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { ServicesApi } from '../../core/services-api';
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

async function setup(opts: { canAdd?: boolean; create?: () => Promise<unknown> } = {}) {
  const api = {
    services: vi.fn().mockResolvedValue({
      items: [
        row('tulong_food', 'Sample food relief (synthetic)', 'AICS', 'Municipal Social Welfare and Development Office'),
        row('tulong_drill', 'Sample relief drill (synthetic)', 'Drill', 'Municipal Disaster Risk Reduction and Management Office'),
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
      { provide: AccessService, useValue: { current: signal({ id: 'p', tabs: {} }) } },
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

  it('offers no Add a program without the right to add', async () => {
    const x = await setup({ canAdd: false });
    expect([...x.el().querySelectorAll('button')].some((b) => b.textContent!.includes('Add a program'))).toBe(false);
  });
});
