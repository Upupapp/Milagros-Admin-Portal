import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService } from '../../core/access';
import { Clock } from '../../core/clock';
import { BarangayIds } from '../../core/incident-register-api';
import { ServerClock } from '../../core/server-clock';
import { until } from '../../../testing/until';
import { OverviewController } from './overview-controller';

/** The days each read asked for. */
let asked: string[] = [];
@Component({ template: '' })
class Page {
  readonly ctl = new OverviewController('sakuna');
  readonly figures = this.ctl.reader(async (q) => {
    asked.push(q['from'] + ' to ' + q['to']);
    return {};
  });
}

/** Shared by the five overviews: on a wall screen the page stays open through the night of a typhoon. */
describe('an overview left open past midnight (O6, 25 Dec 2026)', () => {
  afterEach(() => vi.useRealTimers());

  async function open(url: string) {
    asked = [];
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T15:50:00Z') }); // 24 Dec, 11:50 PM in Milagros
    const person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {} };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'overview', component: Page }]),
        { provide: AccessService, useValue: { current: signal(person), scopeFilter: signal('ALL'), mode: 'api' } },
        { provide: BarangayIds, useValue: { byName: async () => new Map() } },
      ],
    });
    const h = await RouterTestingHarness.create(url),
      reads = (days: string) =>
        until(
          () => asked.includes(days),
          () => h.detectChanges(),
        );
    /** Twenty minutes later, on the portal's own clock. */
    const midnight = () => {
      vi.setSystemTime(new Date('2026-12-24T16:10:00Z'));
      TestBed.inject(Clock).tick();
    };
    return { h, reads, midnight, address: () => TestBed.inject(Router).url };
  }

  it('the last 7 days take in the new day', async () => {
    const { reads, midnight } = await open('/overview');
    await reads('2026-12-18 to 2026-12-24');
    midnight();
    await reads('2026-12-19 to 2026-12-25');
  });

  it('a period picked on the page moves on with its dates in the address; dates of their own stay', async () => {
    const today = await open('/overview?from=2026-12-24&to=2026-12-24');
    await today.reads('2026-12-24 to 2026-12-24');
    today.midnight();
    await today.reads('2026-12-25 to 2026-12-25');
    expect(today.address()).toContain('from=2026-12-25&to=2026-12-25');

    TestBed.resetTestingModule();
    const typhoon = await open('/overview?from=2026-12-01&to=2026-12-20');
    await typhoon.reads('2026-12-01 to 2026-12-20');
    typhoon.midnight();
    typhoon.h.detectChanges();
    await typhoon.h.fixture.whenStable();
    expect(typhoon.address()).toContain('from=2026-12-01&to=2026-12-20');
    expect(asked).toEqual(['2026-12-01 to 2026-12-20']);
  });

  // Practice run, 26 Dec 2026: on a computer two days fast, "Last 7 days" went on to 28 Dec and left two days of reports out.
  it('on a computer whose date is wrong, the last 7 days and today are the server’s', async () => {
    const { h, reads } = await open('/overview');
    await reads('2026-12-18 to 2026-12-24');
    // An answer says the time: there it is still 22 Dec.
    TestBed.inject(ServerClock).learn({ server_time: '2026-12-22T15:50:00Z' }, Date.now());
    await reads('2026-12-16 to 2026-12-22');
    (h.routeDebugElement!.componentInstance as Page).ctl.set({ preset: 'today' });
    await reads('2026-12-22 to 2026-12-22');
  });
});
