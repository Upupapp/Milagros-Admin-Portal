import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ServicesApi, RequestDetail } from '../../core/services-api';
import { LiveRequestPage } from './request-page';
import { ApiError } from '../../core/api-client';
const person: Person = {
  id: 'staff',
  name: 'Synthetic',
  role: 'Descriptive',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { tulong: { subs: ['applications'], items: { 'Food AICS': ['View', 'Process'] } } },
};
const row = (id = 'request-a') =>
  ({
    id,
    kind: 'tulong',
    item: 'Food AICS',
    status: 'Submitted',
    version: 1,
    steps: [{ label: 'Start verification', action: 'Process', to: 'Under Verification', danger: false, allowed: true, blocked: '' }],
    requirements: [],
    payment: { required: false },
    history: [],
    answers: [],
  }) as unknown as RequestDetail;
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
function setup() {
  localStorage.clear();
  const current = signal(person),
    signedIn = signal<Person | null>(person),
    params = new BehaviorSubject(convertToParamMap({ tab: 'tulong', id: 'request-a' }));
  const api = { request: vi.fn().mockResolvedValue(row()), transition: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: AccessService, useValue: { current, signedIn } },
      { provide: ActivatedRoute, useValue: { paramMap: params } },
      { provide: ServicesApi, useValue: api },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  TestBed.overrideComponent(LiveRequestPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(LiveRequestPage);
  fixture.detectChanges();
  const page = fixture.componentInstance as any;
  return { fixture, page, current, signedIn, params, api };
}
async function ready(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
it('drops old route results after the canonical request changes', async () => {
  const s = setup();
  await ready(s);
  const old = deferred<RequestDetail>();
  s.api.request.mockReturnValueOnce(old.promise);
  const pending = s.page.load();
  s.api.request.mockResolvedValue(row('request-b'));
  s.params.next(convertToParamMap({ tab: 'tulong', id: 'request-b' }));
  await ready(s);
  old.resolve(row());
  await pending;
  expect(s.page.r()?.id).toBe('request-b');
});
it('clears a loaded request when a current reread fails', async () => {
  const s = setup();
  await ready(s);
  s.api.request.mockRejectedValueOnce(new Error('offline'));
  await s.page.load();
  expect(s.page.r()).toBeNull();
});
it('does not adopt a command result after the signed-in actor changes', async () => {
  const s = setup();
  await ready(s);
  const old = deferred<RequestDetail>();
  s.api.transition.mockReturnValueOnce(old.promise);
  s.page.choose(row().steps[0]);
  const pending = s.page.submit();
  s.signedIn.set({ ...person, id: 'other-actor' });
  await ready(s);
  old.resolve({ ...row(), status: 'Under Verification', version: 2 });
  await pending;
  expect(s.page.r()?.status).not.toBe('Under Verification');
  expect(s.page.notice()).toBe('');
});
it('sends the actual version once and blocks another transition until uncertain state is explicitly read and reviewed', async () => {
  const s = setup();
  await ready(s);
  s.api.transition.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost response'));
  s.page.choose(row().steps[0]);
  await s.page.submit();
  expect(s.api.transition).toHaveBeenCalledTimes(1);
  expect(s.api.transition.mock.calls[0][1]).toEqual({ to: 'Under Verification', version: 1 });
  expect(s.page.uncertain()).toBe(true);
  s.page.choose(row().steps[0]);
  await s.page.submit();
  expect(s.api.transition).toHaveBeenCalledTimes(1);
  s.api.request.mockRejectedValueOnce(new Error('offline'));
  await s.page.load();
  s.page.reviewUncertain();
  expect(s.page.uncertain()).toBe(true);
  s.api.request.mockResolvedValue({ ...row(), status: 'Under Verification', version: 2 });
  await s.page.load();
  expect(s.page.uncertain()).toBe(true);
  expect(s.page.uncertainRead()).toBe(true);
  s.page.reviewUncertain();
  expect(s.page.uncertain()).toBe(false);
  expect(s.api.transition).toHaveBeenCalledTimes(1);
});
it('says why the step that was open is gone when the person’s access was changed meanwhile (26 Dec 2026)', async () => {
  const s = setup();
  await ready(s);
  const approve = { label: 'Approve', action: 'Approve', to: 'Approved', danger: false, allowed: true, blocked: '' };
  s.api.request.mockResolvedValue({ ...row(), status: 'Under Review', steps: [approve] });
  await s.page.load();
  s.page.openDecision(approve);
  expect(s.page.decision()).not.toBeNull();
  s.current.set({ ...person });
  await ready(s);
  expect(s.page.decision()).toBeNull();
  expect(s.page.problem()).toContain('Your access was changed just now');
  // Nothing was open: nothing to say.
  s.page.problem.set('');
  s.current.set({ ...person });
  await ready(s);
  expect(s.page.problem()).toBe('');
  // A step that is not this person's to take: not sent, and said.
  await s.page.load();
  s.page.openDecision(approve);
  await s.page.decide({ text: '' });
  expect(s.api.transition).not.toHaveBeenCalled();
  expect(s.page.decision()).toBeNull();
  expect(s.page.problem()).toContain('can’t be taken any more');
});
it('says that a fee or a receipt number typed under Payment was cleared when the person’s access was changed (26 Dec 2026)', async () => {
  const s = setup();
  await ready(s);
  const again = async (payment: object, typed: () => void) => {
    s.api.request.mockResolvedValue({ ...row(), payment: { required: true, status: 'pending', ...payment } });
    await s.page.load();
    typed();
    s.page.problem.set('');
    s.current.set({ ...person });
    await ready(s);
    return s.page.problem() as string;
  };
  const gone = 'so what you typed under Payment was cleared. It wasn’t saved.';
  expect(await again({ paid: false, needs_fee: true }, () => s.page.amount.set('150'))).toContain(gone);
  expect(s.page.amount()).toBe('');
  expect(await again({ paid: false, needs_fee: false }, () => s.page.orNumber.set('OR-1001'))).toContain(gone);
  expect(await again({ paid: false, needs_fee: false }, () => s.page.changingFee.set(true))).toContain(gone);
  // Nothing typed, or only spaces, or the payment is recorded already: nothing to say.
  expect(await again({ paid: false, needs_fee: true }, () => {})).toBe('');
  expect(await again({ paid: false, needs_fee: false }, () => s.page.orNumber.set('  '))).toBe('');
  expect(await again({ paid: true, needs_fee: false }, () => s.page.orNumber.set('OR-1001'))).toBe('');
});
it('says that a save was on its way when the person’s access was changed, not that nothing was sent (26 Dec 2026)', async () => {
  const s = setup();
  await ready(s);
  const answer = deferred<RequestDetail>();
  s.api.transition.mockReturnValueOnce(answer.promise);
  s.page.choose(row().steps[0]);
  const pending = s.page.submit();
  s.current.set({ ...person });
  await ready(s);
  answer.resolve({ ...row(), status: 'Under Verification', version: 2 });
  await pending;
  expect(s.page.problem()).toContain('while this was being saved');
  expect(s.page.busy()).toBe(false);
});
it('does not fetch without queue access or keep a removed item visible', async () => {
  const s = setup();
  await ready(s);
  s.current.set({ ...person, tabs: {} });
  await ready(s);
  expect(s.page.r()).toBeNull();
  expect(s.page.missing()).toContain('current access');
  expect(s.api.request).toHaveBeenCalledTimes(1);
});
