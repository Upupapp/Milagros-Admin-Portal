import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ServicesApi } from '../../core/services-api';
import { LiveRequestQueue } from './request-queue';

@Component({ template: '<h1>Request detail route reached</h1>' })
class DetailProbe {}

const id = '7006e064-1fc2-497b-adb1-bdf5278b35ec';
const person: Person = {
  id: 'staff',
  name: 'Synthetic',
  role: 'Descriptive',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { tulong: { subs: ['applications'], items: { 'Food AICS': ['View', 'Process'] } } },
};

it.each(['AR-2026-0002', 'Open'])('real queue template %s link activates the exact request route', async (label) => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'tulong/applications', component: LiveRequestQueue, data: { tab: 'tulong' } },
        { path: 'requests/:tab/:id', component: DetailProbe },
      ]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      {
        provide: ServicesApi,
        useValue: {
          catalogue: vi.fn().mockResolvedValue({ tulong: [], dokyu: [] }),
          requests: vi.fn().mockResolvedValue({
            items: [
              {
                id,
                reference_no: 'AR-2026-0002',
                kind: 'tulong',
                applicant_name: 'Synthetic FoodApplicantR3',
                type_name: 'Food / Relief Assistance',
                barangay: 'Tawad',
                submitted_at: '2026-11-03T03:00:00Z',
                status: 'Submitted',
                can_work: true,
              },
            ],
            total: 1,
            next_cursor: null,
          }),
        },
      },
    ],
  });
  const harness = await RouterTestingHarness.create('/tulong/applications');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const links = Array.from(harness.routeNativeElement!.querySelectorAll('a'));
  const link = links.find((a) => a.textContent?.trim() === label)!;
  expect(link).toBeTruthy();
  expect(link.getAttribute('href')).toBe('/requests/tulong/' + id);
  link.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(TestBed.inject(Router).url).toBe('/requests/tulong/' + id);
  expect(harness.routeNativeElement!.textContent).toContain('Request detail route reached');
});
