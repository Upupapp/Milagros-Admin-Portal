import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { DamageApi } from '../../core/damage-api';
import { API_CONFIG } from '../../core/api-config';
import { manilaDay } from '../../core/dates';
import { PinnedDisasters } from '../../core/disasters-api';
import { ServerClock } from '../../core/server-clock';
import { DamageEventForm } from './damage-event-form';
import { until } from '../../../testing/until';

// DR-1 (Sakuna data review, 24 Dec 2026): Damage & needs' New disaster asks what the Disasters page asks. Sample data only.
describe('DR-1: Damage & needs starts a disaster with the shared fields', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function setup() {
    const api = {
      createEvent: vi.fn(async (b: { name: string; started_on: string }) => ({
        id: '00000000-0000-4000-8000-0000000000e9',
        name: b.name,
        started_on: b.started_on,
      })),
    };
    TestBed.configureTestingModule({
      imports: [DamageEventForm],
      providers: [
        { provide: DamageApi, useValue: api },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: AccessService, useValue: { current: signal({ id: 'staff' }), signedIn: signal({ id: 'staff' }) } },
      ],
    });
    const fixture = TestBed.createComponent(DamageEventForm);
    const added = vi.fn(),
      closed = vi.fn();
    fixture.componentInstance.added.subscribe(added);
    fixture.componentInstance.closed.subscribe(closed);
    const el = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    const set = (id: string, v: string, ev = 'input') => {
      const i = el().querySelector<HTMLInputElement | HTMLSelectElement>('#' + id)!;
      i.value = v;
      i.dispatchEvent(new Event(ev, { bubbles: true }));
    };
    const submit = () => el().querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
    const cancel = () =>
      Array.from(el().querySelectorAll('button'))
        .find((b) => b.textContent!.trim() === 'Cancel')!
        .click();
    return { api, el, set, submit, added, closed, cancel, page: fixture.componentInstance };
  }

  it('asks Name, Kind (nothing chosen) and Started on, and sends nothing until the kind is chosen', async () => {
    const s = await setup();
    const text = s.el().textContent!;
    expect(text).toContain('Start a disaster record');
    expect(s.el().querySelector<HTMLSelectElement>('#ev-hazard')!.value).toBe('');
    expect(s.el().querySelector<HTMLInputElement>('#ev-start')!.value).toBe(manilaDay());
    // Matrix S S7.5 (25 Dec 2026): the first day is the day it began; damage reports can't be dated before it.
    expect(s.el().querySelector('#ev-start-h')!.textContent).toBe(
      'The day it began, even if it is declared later. Damage reports can’t be dated before it.',
    );
    expect(s.el().querySelector('#ev-start')!.getAttribute('aria-describedby')).toBe('ev-start-h');
    expect(s.el().querySelector('#ev-level')).toBeNull();
    s.set('ev-name', 'Sample flood');
    s.submit();
    await until(() => s.el().textContent!.includes('Choose what kind of disaster it is.'));
    expect(s.api.createEvent).not.toHaveBeenCalled();
    expect(s.el().querySelector('#ev-hazard')!.getAttribute('aria-invalid')).toBe('true');
  });

  it('goes by the server’s day where the computer’s clock is a day ahead, as the Disasters page does (26 Dec 2026)', async () => {
    const s = await setup(),
      there = Date.now() - 86_400_000;
    TestBed.inject(ServerClock).learn({}, Date.now(), Date.now(), new Date(there).toUTCString());
    const day = () => s.el().querySelector<HTMLInputElement>('#ev-start')!;
    expect([day().value, day().max]).toEqual([manilaDay(there), manilaDay(there)]);
    s.set('ev-name', 'Sample flood');
    s.set('ev-hazard', 'flood', 'change');
    s.set('ev-start', manilaDay());
    s.submit();
    await until(() => s.el().textContent!.includes('The start day can’t be after today.'));
    expect(s.api.createEvent).not.toHaveBeenCalled();
  });

  it('sends the kind and the signal level of a typhoon, and none for a flood', async () => {
    const s = await setup();
    s.set('ev-name', '  Bagyong Sample  ');
    s.set('ev-hazard', 'typhoon', 'change');
    s.set('ev-level', 'signal_2', 'change');
    s.submit();
    await until(() => s.added.mock.calls.length > 0);
    expect(s.api.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Bagyong Sample', hazard: 'typhoon', level: 'signal_2', started_on: manilaDay() }),
    );
    const first = s.api.createEvent.mock.calls[0]![0] as unknown as { client_uuid: string };
    s.set('ev-hazard', 'flood', 'change');
    expect(s.el().querySelector('#ev-level')).toBeNull();
    s.submit();
    await until(() => s.api.createEvent.mock.calls.length === 2);
    const second = s.api.createEvent.mock.calls[1]![0] as unknown as { client_uuid: string; level: string };
    expect(second.level).toBe('none');
    // Changed details are a new record, not a resend of the first.
    expect(second.client_uuid).not.toBe(first.client_uuid);
  });

  it('RG4g (25 Dec 2026): with no signal, says it isn’t clear whether it was started; the same details never start two', async () => {
    const s = await setup();
    s.set('ev-name', 'Sample flood');
    s.set('ev-hazard', 'flood', 'change');
    s.api.createEvent.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    s.submit();
    await until(() => s.el().textContent!.includes('it isn’t clear whether the disaster record was started. What you typed is kept.'));
    expect(s.el().querySelector<HTMLInputElement>('#ev-name')!.value).toBe('Sample flood');
    s.submit();
    await until(() => s.added.mock.calls.length > 0);
    const [first, second] = s.api.createEvent.mock.calls;
    expect(second).toEqual(first);
  });
  it('has the open disasters read again once it is started, so the menu and the overview know of it', async () => {
    const read = vi.spyOn(PinnedDisasters.prototype, 'refresh').mockResolvedValue();
    const s = await setup();
    s.set('ev-name', 'Sample flood');
    s.set('ev-hazard', 'flood', 'change');
    s.submit();
    await until(() => s.added.mock.calls.length > 0);
    expect(read).toHaveBeenCalledWith(true);
    read.mockRestore();
  });

  it('Cancel asks before a typed disaster is lost, and only then (25 Dec 2026)', async () => {
    const s = await setup(),
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    s.cancel();
    expect(s.closed).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
    s.set('ev-name', 'Sample flood');
    s.cancel();
    expect(ask).toHaveBeenCalledWith('The new disaster isn’t started yet. Close this and discard what you typed?');
    expect(s.closed).toHaveBeenCalledTimes(1);
    ask.mockReturnValue(true);
    s.cancel();
    expect(s.closed).toHaveBeenCalledTimes(2);
    ask.mockRestore();
  });
});
