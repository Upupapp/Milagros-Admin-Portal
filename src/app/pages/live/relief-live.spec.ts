import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { ReliefApi, ReliefRequestRecord, emptyReliefFields } from '../../core/relief-api';
import { LiveReliefPage } from './relief-live';
const actor = (actions: string[] = []): Person => ({
  id: 'staff',
  name: 'Synthetic',
  role: 'test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(actions: string[] = []) {
  const current = signal(actor(actions)),
    api = {
      context: vi.fn().mockResolvedValue({
        office_ids: [],
        warehouse_ids: [],
        policy: 'unavailable',
        submission: 'unavailable',
        stock: 'unavailable',
        centre_dependency: 'unavailable',
        server_time: 'now',
      }),
      get: vi.fn(),
      history: vi.fn(),
      create: vi.fn(),
    };
  TestBed.configureTestingModule({
    imports: [LiveReliefPage],
    providers: [
      { provide: AccessService, useValue: { current } },
      { provide: ReliefApi, useValue: api },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'request' } }, paramMap: of(convertToParamMap({})) } },
    ],
  }).overrideComponent(LiveReliefPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(LiveReliefPage);
  fixture.detectChanges();
  await fixture.whenStable();
  return { page: fixture.componentInstance, fixture, current, api };
}
describe('S07 protected server drafts', () => {
  it('blocks a second write after an immutable receipt until explicit current reload', async () => {
    const { page, api } = await setup(['View', 'Request relief']);
    api.create.mockResolvedValue({ entity_id: 'draft', version: 1, kind: 'request', command_uuid: 'key', recorded_at: 'now' });
    page.fields.set({ ...emptyReliefFields(), quantity: '1.125' });
    await page.save();
    expect(page.receipt()?.version).toBe(1);
    expect(page.record()).toBeNull();
    expect(page.requiresReload()).toBe(true);
    expect(page.fields().quantity).toBe('1.125');
    await page.save();
    expect(api.create).toHaveBeenCalledTimes(1);
  });
  it('rejects malformed/zero decimal text without converting or writing it', async () => {
    const { page, api } = await setup(['View', 'Request relief']);
    for (const quantity of ['1e3', '1.0000001', '0.000', '-1']) {
      page.fields.set({ ...emptyReliefFields(), quantity });
      await page.save();
    }
    expect(api.create).not.toHaveBeenCalled();
  });
  it('keeps a stable retry UUID for the same uncertain draft and changes it with payload', async () => {
    const { page, api } = await setup(['View', 'Request relief']);
    api.create.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    page.fields.set({ ...emptyReliefFields(), quantity: '1.125' });
    await page.save();
    await page.save();
    expect(api.create.mock.calls[0][0].client_uuid).toBe(api.create.mock.calls[1][0].client_uuid);
    page.setField('quantity', '1.250');
    await page.save();
    expect(api.create.mock.calls[2][0].client_uuid).not.toBe(api.create.mock.calls[1][0].client_uuid);
  });
  it('ignores late record reads after actor authority is lost', async () => {
    const { page, fixture, current, api } = await setup(['View']);
    let resolve!: (r: ReliefRequestRecord) => void;
    api.get.mockReturnValue(new Promise<ReliefRequestRecord>((r) => (resolve = r)));
    page.lookupId.set('draft');
    const pending = page.reload();
    current.set(actor());
    fixture.detectChanges();
    resolve({ id: 'draft', version: 1, ...emptyReliefFields(), private_note: 'Private' } as ReliefRequestRecord);
    await pending;
    expect(page.record()).toBeNull();
    expect(page.fields().quantity).toBe('');
    expect(page.history()).toEqual([]);
  });
});
