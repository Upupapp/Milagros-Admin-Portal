import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import type { ReliefContext, ReliefCycle, ReliefItem, ReliefWarehouse } from '../../core/relief-api';
import { ReliefApi } from '../../core/relief-api';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import {
  ReliefReferencesPanel,
  ReferenceDraft,
  blankReferenceDraft,
  lockMessage,
  referenceData,
  referenceDraftOf,
  referenceLock,
  referenceMatches,
  sentence,
} from './relief-references';

const office = '00000000-0000-4000-8000-0000000000a1',
  barangay = '00000000-0000-4000-8000-0000000000b1',
  other = '00000000-0000-4000-8000-0000000000a2';
const itemId = '00000000-0000-4000-8000-0000000000e1',
  cycleId = '00000000-0000-4000-8000-0000000000d1';
const now = Date.now(),
  HOUR = 3600_000,
  DAY = 24 * HOUR,
  at = (ms: number) => new Date(now + ms).toISOString();
const person = (actions = ['View', 'Manage relief catalogue'], extra: Partial<Person> = {}): Person => ({
  id: 'staff-person',
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
  ...extra,
});
const source = { source: 'Sample setup (synthetic)', checked_at: at(-HOUR), expires_at: at(365 * DAY) };
const draft = (over: Partial<ReferenceDraft> = {}): ReferenceDraft => ({
  ...blankReferenceDraft(),
  office_id: office,
  barangay_id: barangay,
  name: 'Sample warehouse (synthetic)',
  ...source,
  ...over,
});
const context = (over: Partial<ReliefContext> = {}): ReliefContext => ({
  offices: [{ id: office, name: 'Sample office' }],
  inventory: { warehouses: [], items: [] },
  office_ids: [office],
  warehouse_ids: [],
  policy: 'unavailable',
  submission: 'unavailable',
  stock: 'unavailable',
  centre_dependency: 'unavailable',
  server_time: at(0),
  ...over,
});
const row = { created_at: at(0), updated_at: at(0) };
const item = (over: Partial<ReliefItem> = {}): ReliefItem => ({
  id: itemId,
  version: 2,
  office_id: office,
  name: 'Sample item (synthetic)',
  unit_code: 'kg',
  precision: 3,
  low_buffer: '1.000',
  active: true,
  provenance: source,
  ...row,
  ...over,
});
const cycle = (over: Partial<ReliefCycle> = {}): ReliefCycle => ({
  id: cycleId,
  version: 1,
  office_id: office,
  code: 'SAMPLE-1',
  name: 'Sample cycle (synthetic)',
  opens_at: at(DAY),
  closes_at: at(30 * DAY),
  event_id: null,
  active: true,
  provenance: source,
  ...row,
  ...over,
});
const echo = async (b: { client_uuid: string; data: object }) => ({ ...b.data, ...row, version: 1, id: b.client_uuid });

async function setup(
  opts: {
    who?: Person;
    mode?: 'api' | 'local';
    ctx?: ReliefContext;
    viewingAs?: string | null;
    only?: 'warehouse' | 'item';
    /** What each warehouse holds, as the stock read answers it (Remove warehouse, 22 Dec 2026). */
    onHand?: Record<string, string>;
  } = {},
) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null);
  const api = {
    context: vi.fn().mockResolvedValue(opts.ctx ?? context()),
    barangays: vi.fn().mockResolvedValue([
      { id: barangay, name: 'Tawad' },
      { id: '00000000-0000-4000-8000-0000000000b2', name: 'Bacolod' },
    ]),
    offices: vi.fn().mockResolvedValue([
      { id: office, name: 'Directory office' },
      { id: other, name: 'Other office' },
    ]),
    cycles: vi.fn().mockResolvedValue({ items: [], next_cursor: null, server_time: at(0) }),
    createWarehouse: vi.fn(),
    createItem: vi.fn(),
    createCycle: vi.fn(),
    editWarehouse: vi.fn(),
    editItem: vi.fn(),
    editCycle: vi.fn(),
    warehouse: vi.fn(),
    item: vi.fn(),
    cycle: vi.fn(),
  };
  const stock = {
    inventory: vi.fn(async (w: string) => ({
      items: opts.onHand?.[w]
        ? [{ lot_id: 'lot-' + w, warehouse: { id: w }, balance: { on_hand: opts.onHand[w], reserved: '0', quarantined: '0' } }]
        : [],
      next_cursor: null,
      server_time: at(0),
    })),
  };
  TestBed.configureTestingModule({
    imports: [ReliefReferencesPanel],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: ReliefApi, useValue: api },
      { provide: ReliefStockApi, useValue: stock },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
    ],
  });
  const fixture = TestBed.createComponent(ReliefReferencesPanel);
  if (opts.only) fixture.componentRef.setInput('only', opts.only);
  fixture.detectChanges();
  await fixture.whenStable();
  const panel = fixture.componentInstance;
  await vi.waitFor(() => expect(panel.busy()).toBe(false));
  fixture.detectChanges();
  const emitted: string[] = [];
  panel.changed.subscribe((e) => emitted.push(e.kind + ':' + e.id));
  const el = () => fixture.nativeElement as HTMLElement,
    text = () => el().textContent ?? '';
  const render = () => {
    fixture.detectChanges();
    return text();
  };
  return { fixture, panel, api, stock, current, signedIn, viewingAs, emitted, text, render, el };
}
const fill = (panel: ReliefReferencesPanel, d: ReferenceDraft) => {
  for (const [k, v] of Object.entries(d)) panel.set(k as keyof ReferenceDraft, v as never);
};
const cycleDraft = () => draft({ name: 'Sample cycle (synthetic)', code: 'SAMPLE-1', opens_at: at(DAY), closes_at: at(30 * DAY) });

describe('relief reference body checks', () => {
  it('sends address, description and category only when filled in, and clears them with null (relief stage B, 21 Dec 2026)', () => {
    const w = referenceData('warehouse', draft({ address: ' Purok 2, Tawad ', description: '' }));
    expect('data' in w && w.data).toMatchObject({ address: 'Purok 2, Tawad' });
    expect('data' in w && 'description' in w.data).toBe(false);
    // A record that had an address: emptying it sends null, which clears it.
    const was = { address: 'Old address', description: null } as never;
    const cleared = referenceData('warehouse', draft({ address: '' }), Date.now(), was);
    expect('data' in cleared && (cleared.data as { address?: unknown }).address).toBeNull();
    expect('data' in cleared && 'description' in cleared.data).toBe(false);
    const i = referenceData('item', draft({ unit_code: 'pack', category: 'food' }));
    expect('data' in i && i.data).toMatchObject({ category: 'food' });
    const none = referenceData('item', draft({ unit_code: 'pack' }));
    expect('data' in none && 'category' in none.data).toBe(false);
    expect(referenceData('warehouse', draft({ address: 'x'.repeat(301) }))).toMatchObject({ fields: ['address'] });
  });

  it('builds each kind with only its own fields', () => {
    expect(referenceData('warehouse', draft(), now)).toEqual({
      data: { office_id: office, barangay_id: barangay, name: 'Sample warehouse (synthetic)', active: true, provenance: source },
    });
    expect(
      referenceData('item', draft({ name: 'Sample item (synthetic)', unit_code: 'kg', precision: '3', low_buffer: '1.500' }), now),
    ).toEqual({
      data: {
        office_id: office,
        name: 'Sample item (synthetic)',
        unit_code: 'kg',
        precision: 3,
        low_buffer: '1.500',
        active: true,
        provenance: source,
      },
    });
    expect(referenceData('cycle', cycleDraft(), now)).toEqual({
      data: {
        office_id: office,
        code: 'SAMPLE-1',
        name: 'Sample cycle (synthetic)',
        opens_at: at(DAY),
        closes_at: at(30 * DAY),
        event_id: null,
        active: true,
        provenance: source,
      },
    });
  });
  it('names the problem and the field instead of sending a body the server would refuse', () => {
    const problem = (kind: 'warehouse' | 'item' | 'cycle', over: Partial<ReferenceDraft>) => {
      const r = referenceData(kind, draft(over), now);
      return 'problem' in r ? r.fields.join(',') + ': ' + r.problem : '';
    };
    expect(problem('warehouse', { office_id: '' })).toBe('office_id: Choose the office this record belongs to.');
    expect(problem('warehouse', { barangay_id: '' })).toContain('barangay_id:');
    expect(problem('warehouse', { checked_at: at(DAY) })).toContain('checked_at: The checked time cannot be in the future');
    expect(problem('warehouse', { expires_at: at(-DAY) })).toContain('expires_at:');
    expect(problem('item', { unit_code: 'kg', precision: '2', low_buffer: '1.125' })).toContain(
      'low_buffer: Enter the low-stock level as an exact number with up to 2 decimal places',
    );
    expect(problem('cycle', { code: 'C', opens_at: at(30 * DAY), closes_at: at(DAY) })).toContain('closes_at:');
    expect(problem('cycle', { code: 'C', opens_at: at(DAY), closes_at: at(30 * DAY), event_id: 'event' })).toContain('event_id:');
  });
  it('matches a read-back record only when the ID and every sent field agree', () => {
    const data = (referenceData('warehouse', draft(), now) as { data: ReliefWarehouse }).data,
      id = '00000000-0000-4000-8000-0000000000c1';
    const record = { ...data, ...row, version: 1, id } as ReliefWarehouse;
    expect(referenceMatches(record, id, data)).toBe(true);
    expect(referenceMatches({ ...record, name: 'Other' }, id, data)).toBe(false);
    expect(referenceMatches(record, '00000000-0000-4000-8000-0000000000c2', data)).toBe(false);
    expect(referenceMatches({ ...record, provenance: { ...record.provenance, source: 'Other' } }, id, data)).toBe(false);
  });
  it('turns a record back into a draft that rebuilds the same data, so an unchanged edit sends the record as it is', () => {
    const i = item(),
      c = cycle();
    expect(referenceData('item', referenceDraftOf('item', i), now)).toEqual({
      data: {
        office_id: i.office_id,
        name: i.name,
        unit_code: i.unit_code,
        precision: i.precision,
        low_buffer: i.low_buffer,
        active: i.active,
        provenance: i.provenance,
      },
    });
    expect((referenceData('cycle', referenceDraftOf('cycle', c), now) as { data: object }).data).toMatchObject({
      code: 'SAMPLE-1',
      event_id: null,
    });
  });
  it('reads the in-use refusal and says plainly what is fixed and why', () => {
    const lock = referenceLock(
      new ApiError(409, 'RELIEF_ITEM_IN_USE', 'In use', {
        fields: ['unit_code', 'precision'],
        referenced_by: ['stock_batches', 'relief_requests'],
      }),
    )!;
    expect(lock).toEqual({ fields: ['unit_code', 'precision'], referenced_by: ['stock_batches', 'relief_requests'] });
    expect(lockMessage('item', lock)).toBe(
      'This item is in use by stock batches and relief request drafts, so Unit and Decimal places cannot change. Those fields are back to their saved values; everything else can still be edited.',
    );
    expect(referenceLock(new ApiError(409, 'VERSION_CONFLICT', 'Stale'))).toBeNull();
  });
  it('ends every joined message with a full stop', () => {
    expect(sentence('Server cannot be reached')).toBe('Server cannot be reached.');
    expect(sentence('Done.')).toBe('Done.');
  });
});

describe('ReliefReferencesPanel', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('says Sample data in the sample build and calls nothing', async () => {
    const x = await setup({ mode: 'local' });
    expect(x.text()).toContain('Sample data.');
    expect(x.api.context).not.toHaveBeenCalled();
    fill(x.panel, draft());
    await x.panel.save();
    expect(x.api.createWarehouse).not.toHaveBeenCalled();
  });

  it('needs Manage relief catalog: without it the panel shows nothing and reads nothing (relief plan 5.10)', async () => {
    const x = await setup({ who: person(['View']) });
    expect(x.text()).not.toContain('New warehouse');
    expect(x.api.context).not.toHaveBeenCalled();
    // 30 Dec 2026: lists that were not read are not "0 warehouses" and "0 items".
    expect([x.panel.countLine('warehouse'), x.panel.countLine('item')]).toEqual(['Warehouses', 'Items']);
    fill(x.panel, draft());
    await x.panel.save();
    expect(x.api.createWarehouse).not.toHaveBeenCalled();
  });

  it('sends nothing while viewing as someone else, even with a complete form', async () => {
    const x = await setup({ viewingAs: 'someone-else' });
    expect(x.panel.canManage()).toBe(false);
    fill(x.panel, draft());
    expect('data' in referenceData('warehouse', x.panel.draft())).toBe(true);
    await x.panel.save();
    expect(x.api.createWarehouse).not.toHaveBeenCalled();
    x.viewingAs.set(null);
    x.render();
    await vi.waitFor(() => expect(x.panel.context()).not.toBeNull());
    x.api.createWarehouse.mockImplementation(echo);
    fill(x.panel, draft());
    await x.panel.save();
    expect(x.api.createWarehouse).toHaveBeenCalledOnce();
  });

  it('shows one list at a time, and New opens the form inside the panel (board 33 B)', async () => {
    const x = await setup();
    const seg = () => [...x.el().querySelectorAll<HTMLButtonElement>('.seg button')];
    x.render();
    // Relief plan 5.10 (19 Dec 2026): relief operations are opened and closed on the Operations page only.
    expect(seg().map((b) => b.textContent!.trim().replace(/ ·.*$/, ''))).toEqual(['Warehouses', 'Items']);
    expect(seg()[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(x.el().querySelector('input[name=ref-name]')).toBeNull();
    seg()[1]!.click();
    x.render();
    expect(x.panel.list()).toBe('item');
    const add = [...x.el().querySelectorAll('button')].find((b) => b.textContent!.includes('New item'))!;
    add.click();
    const text = x.render();
    expect(x.panel.kind()).toBe('item');
    expect(text).toContain('New item');
    expect(x.el().querySelector('input[name=ref-unit]')).not.toBeNull();
    const cancel = [...x.el().querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Cancel')!;
    cancel.click();
    x.render();
    expect(x.panel.formShown()).toBe(false);
    expect(x.el().querySelector('input[name=ref-name]')).toBeNull();
  });

  it('asks for address and description only once the server takes them (relief stage B, 21 Dec 2026)', async () => {
    const open = async (ctx?: ReliefContext) => {
      const x = await setup(ctx ? { ctx } : {});
      x.render();
      [...x.el().querySelectorAll('button')].find((b) => b.textContent!.includes('New warehouse'))!.click();
      x.render();
      return x;
    };
    expect((await open()).el().querySelector('[name=ref-address]')).toBeNull();
    TestBed.resetTestingModule();
    const x = await open(context({ inventory: { warehouses: [], items: [], capabilities: { transfer_stock: false } } }));
    expect(x.el().querySelector('[name=ref-address]')).not.toBeNull();
    expect(x.el().querySelector('[name=ref-description]')).not.toBeNull();
  });

  it('on its own page shows only that list, named once, with no switch (Inventory › Warehouses / Items, 21 Dec 2026)', async () => {
    const x = await setup({ only: 'item' });
    x.render();
    expect(x.el().querySelector('.seg')).toBeNull();
    expect(x.panel.list()).toBe('item');
    expect(x.el().querySelector('h2')!.textContent!.trim()).toMatch(/^\d+ items?$/);
    expect([...x.el().querySelectorAll('button')].some((b) => b.textContent!.includes('New item'))).toBe(true);
    expect([...x.el().querySelectorAll('button')].some((b) => b.textContent!.includes('New warehouse'))).toBe(false);
  });

  it('names each warehouse and item as a link to its own page with its stock (review at 1017 px, 22 Dec 2026)', async () => {
    const warehouse = {
      id: 'w-synthetic',
      version: 1,
      office_id: office,
      barangay_id: barangay,
      name: 'Sample warehouse (synthetic)',
      active: true,
    };
    const ctx = context({ inventory: { warehouses: [warehouse as never], items: [item()] } });
    const links = async (only: 'warehouse' | 'item') => {
      const x = await setup({ only, ctx });
      x.render();
      return [...x.el().querySelectorAll<HTMLAnchorElement>('ul.records a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    };
    expect(await links('warehouse')).toEqual([['Sample warehouse (synthetic)', '/sakuna/relief-and-logistics/warehouses/w-synthetic']]);
    TestBed.resetTestingModule();
    expect(await links('item')).toEqual([['Sample item (synthetic)', '/sakuna/relief-and-logistics/items/' + itemId]]);
  });

  it('on a new system says "No warehouse yet." and where to add one; "assigned" only to staff with a warehouse list (review run 3)', async () => {
    const all = await setup({ ctx: context({ warehouse_ids: null, office_ids: null }) });
    expect(all.render()).toContain('No warehouse yet. Add one with New warehouse.');
    expect(all.text()).not.toContain('assigned to you');
    expect([...all.el().querySelectorAll('button')].some((b) => b.textContent!.includes('New warehouse'))).toBe(true);
    TestBed.resetTestingModule();
    const listed = await setup();
    expect(listed.render()).toContain('No warehouse is assigned to you yet.');
  });

  it('names offices from the relief context, without the fallback office list', async () => {
    const staff = await setup();
    expect(staff.panel.offices()).toEqual([{ id: office, name: 'Sample office' }]);
    expect(staff.api.offices).not.toHaveBeenCalled();
    expect(staff.panel.barangays().map((b) => b.name)).toEqual(['Tawad']);
    TestBed.resetTestingModule();
    const sa = await setup({
      who: person([], { superAdmin: true, scope: 'lgu', tabs: {} }),
      ctx: context({
        office_ids: null,
        warehouse_ids: null,
        offices: [
          { id: office, name: 'Sample office' },
          { id: other, name: 'Other office' },
        ],
      }),
    });
    expect(sa.panel.offices().map((o) => o.name)).toEqual(['Sample office', 'Other office']);
    expect(sa.panel.needsAssignment()).toBe(false);
    TestBed.resetTestingModule();
    const old = await setup({ ctx: { ...context(), offices: undefined } });
    expect(old.api.offices).toHaveBeenCalledOnce();
    expect(old.panel.offices()).toEqual([{ id: office, name: 'Directory office' }]);
  });

  it('creates a warehouse once, reports it, asks for an assignment and reads the lists again', async () => {
    const x = await setup();
    fill(x.panel, draft());
    x.api.createWarehouse.mockImplementation(echo);
    const reads = x.api.context.mock.calls.length;
    await x.panel.save();
    const body = x.api.createWarehouse.mock.calls[0][0];
    expect(body.data).toEqual({
      office_id: office,
      barangay_id: barangay,
      name: 'Sample warehouse (synthetic)',
      active: true,
      provenance: source,
    });
    expect(x.panel.saved()?.record.id).toBe(body.client_uuid);
    expect(x.emitted).toEqual(['warehouse:' + body.client_uuid]);
    expect(x.panel.notice()).toBe('Warehouse saved. Ask a Super Admin to add it to your relief access before you use it for stock.');
    await vi.waitFor(() => expect(x.api.context.mock.calls.length).toBe(reads + 1));
    expect(x.render()).toContain('Warehouse saved');
  });

  it('P3-7 (26 Dec 2026): when the list can’t be read again after a save, it says so and from when it is', async () => {
    const x = await setup();
    fill(x.panel, draft());
    x.api.createWarehouse.mockImplementation(echo);
    x.api.context.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    await x.panel.save();
    await until(
      () => x.text().includes('The list could not be read again.'),
      () => x.render(),
    );
    expect(x.text()).toContain('What you see is from');
    expect(x.text()).toContain('Warehouse saved');
  });

  it('marks the field at fault and sends nothing when the entries are incomplete', async () => {
    const x = await setup();
    x.panel.choose('item');
    fill(x.panel, draft({ name: 'Sample item (synthetic)' }));
    await x.panel.save();
    expect(x.api.createItem).not.toHaveBeenCalled();
    expect(x.panel.error()).toBe('Enter the unit, for example kg or pack. Nothing was sent.');
    x.render();
    const unit = x.el().querySelector('input[name=ref-unit]')!;
    expect(unit.getAttribute('aria-invalid')).toBe('true');
    expect(unit.getAttribute('aria-describedby')).toBe('ref-unit-help ref-error');
    expect(x.el().querySelector('#ref-error')?.textContent).toContain('Enter the unit');
    expect(x.el().querySelector('input[name=ref-name]')!.getAttribute('aria-invalid')).toBeNull();
    x.panel.set('unit_code', 'kg');
    x.render();
    expect(unit.getAttribute('aria-invalid')).toBeNull();
  });

  it('ties a server validation problem to its field', async () => {
    const x = await setup();
    fill(x.panel, draft());
    x.api.createWarehouse.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_FAILED', 'Name is required', [{ path: '/data/name', message: 'Too small' }]),
    );
    await x.panel.save();
    x.render();
    expect(x.panel.invalid()).toEqual(['name']);
    expect(x.el().querySelector('input[name=ref-name]')!.getAttribute('aria-describedby')).toBe('ref-error');
    expect(x.panel.error()).toMatch(/\. Nothing was saved\. Your entries are kept\.$/);
  });

  it('keeps the entries and uses a new UUID after a definite refusal', async () => {
    const x = await setup();
    x.panel.choose('item');
    fill(x.panel, draft({ name: 'Sample item (synthetic)', unit_code: 'kg', precision: '3', low_buffer: '1' }));
    x.api.createItem.mockRejectedValueOnce(new ApiError(422, 'RELIEF_NEGATIVE_BUFFER', 'Negative'));
    await x.panel.save();
    expect(x.panel.error()).toBe('The low-stock level cannot be negative. Nothing was saved. Your entries are kept.');
    expect(x.panel.invalid()).toEqual(['low_buffer']);
    expect(x.panel.pending()).toBeNull();
    expect(x.panel.draft().low_buffer).toBe('1');
    x.api.createItem.mockImplementation(echo);
    x.panel.set('low_buffer', '2');
    await x.panel.save();
    expect(x.api.createItem.mock.calls[1][0].client_uuid).not.toBe(x.api.createItem.mock.calls[0][0].client_uuid);
    expect(x.panel.saved()?.kind).toBe('item');
  });

  it('retains an unanswered create, confirms it by reading the same ID, and never sends a second UUID', async () => {
    const x = await setup();
    x.panel.choose('item');
    fill(x.panel, draft({ name: 'Sample item (synthetic)', unit_code: 'kg', precision: '3', low_buffer: '0' }));
    x.api.createItem.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'The server cannot be reached'));
    await x.panel.save();
    const sent = x.api.createItem.mock.calls[0][0];
    expect(x.panel.pending()?.body).toEqual(sent);
    expect(x.panel.error()).toBe(
      "The server can't be reached. Check your connection and try again. The record may or may not have been saved. Check it before sending again.",
    );
    x.panel.set('name', 'Changed while pending');
    expect(x.panel.draft().name).toBe('Sample item (synthetic)');
    await x.panel.save();
    expect(x.api.createItem).toHaveBeenCalledTimes(1);
    x.api.item.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Missing'));
    await x.panel.confirm();
    expect(x.panel.notice()).toContain('Not saved yet');
    expect(x.panel.pending()).not.toBeNull();
    x.api.createItem.mockRejectedValueOnce(new ApiError(409, 'DUPLICATE', 'Exists', { fields: ['id'] }));
    x.api.item.mockResolvedValueOnce({ ...sent.data, ...row, version: 1, id: sent.client_uuid } as ReliefItem);
    await x.panel.resend();
    expect(x.api.createItem.mock.calls[1][0]).toEqual(sent);
    expect(x.panel.pending()).toBeNull();
    expect(x.panel.saved()?.record.id).toBe(sent.client_uuid);
    expect(x.emitted).toEqual(['item:' + sent.client_uuid]);
  });

  it('treats a server error (5xx) as an outcome that may or may not have been saved', async () => {
    const x = await setup();
    fill(x.panel, draft());
    x.api.createWarehouse.mockRejectedValueOnce(new ApiError(502, 'BAD_GATEWAY', 'Upstream failed'));
    await x.panel.save();
    expect(x.panel.pending()).not.toBeNull();
    expect(x.panel.error()).toContain('The record may or may not have been saved. Check it before sending again.');
    x.api.createWarehouse.mockImplementation(echo);
    await x.panel.resend();
    expect(x.api.createWarehouse.mock.calls[1][0].client_uuid).toBe(x.api.createWarehouse.mock.calls[0][0].client_uuid);
    expect(x.panel.saved()).not.toBeNull();
  });

  it('accepts an existing warehouse from the conflict details when it is the one sent, without another read', async () => {
    const x = await setup();
    fill(x.panel, draft());
    x.api.createWarehouse.mockImplementationOnce(async (b: { client_uuid: string; data: object }) => {
      throw new ApiError(409, 'RELIEF_REFERENCE_EXISTS', 'Exists', { current: { ...b.data, ...row, version: 1, id: b.client_uuid } });
    });
    await x.panel.save();
    expect(x.api.warehouse).not.toHaveBeenCalled();
    expect(x.panel.pending()).toBeNull();
    expect(x.panel.saved()).not.toBeNull();
  });

  it('shows a real conflict from the details, and setting it aside clears the alert', async () => {
    const x = await setup();
    fill(x.panel, draft());
    x.api.createWarehouse.mockImplementationOnce(async (b: { client_uuid: string; data: object }) => {
      throw new ApiError(409, 'RELIEF_REFERENCE_EXISTS', 'Exists', {
        current: { ...b.data, ...row, version: 2, name: 'Edited elsewhere', id: b.client_uuid },
      });
    });
    await x.panel.save();
    expect(x.panel.saved()).toBeNull();
    expect(x.panel.existing()?.name).toBe('Edited elsewhere');
    expect(x.emitted).toEqual([]);
    expect(x.render()).toContain('Edited elsewhere');
    expect(x.el().querySelector('[role=alert]')).not.toBeNull();
    x.panel.discard();
    x.render();
    expect(x.panel.pending()).toBeNull();
    expect(x.panel.error()).toBe('');
    expect(x.el().querySelector('[role=alert]')).toBeNull();
  });

  it('look check (25 Dec 2026): Edit moves the page to the form it opens under the list', async () => {
    const x = await setup();
    x.api.item.mockResolvedValue(item());
    await x.panel.edit('item', itemId);
    await until(
      () => document.activeElement?.tagName === 'LEGEND',
      () => x.render(),
    );
    expect(document.activeElement!.textContent).toBe('Edit item');
  });

  it('edits an item at its read version with the full data, and a retry reuses the same UUID', async () => {
    const x = await setup();
    x.api.item.mockResolvedValue(item());
    await x.panel.edit('item', itemId);
    expect(x.panel.editing()?.record.version).toBe(2);
    expect(x.panel.draft().unit_code).toBe('kg');
    expect(x.render()).toContain('Edit item');
    expect(x.render()).not.toContain('version 2');
    x.panel.set('name', 'Sample item renamed (synthetic)');
    x.api.editItem.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Offline'));
    await x.panel.save(true);
    const first = x.api.editItem.mock.calls[0];
    expect(first[0]).toBe(itemId);
    expect(first[1]).toEqual({
      client_uuid: expect.any(String),
      expected_version: 2,
      data: {
        office_id: office,
        name: 'Sample item renamed (synthetic)',
        unit_code: 'kg',
        precision: 3,
        low_buffer: '1.000',
        active: true,
        provenance: source,
      },
    });
    expect(x.panel.pending()?.op).toBe('edit');
    expect(x.panel.error()).toContain('The change may or may not have been saved.');
    x.api.item.mockResolvedValueOnce(item());
    await x.panel.confirm();
    expect(x.panel.notice()).toBe('Not saved yet. Sending again uses the same reference, so it cannot apply twice.');
    x.api.editItem.mockResolvedValueOnce(item({ version: 3, name: 'Sample item renamed (synthetic)' }));
    await x.panel.resend();
    expect(x.api.editItem.mock.calls[1]).toEqual(first);
    expect(x.panel.editing()).toBeNull();
    expect(x.panel.notice()).toBe('Item saved.');
    expect(x.emitted).toEqual(['item:' + itemId]);
  });

  it('R2 (25 Dec 2026): asks before a change to an item, because packs already approved with it may be refused', async () => {
    const x = await setup();
    x.api.item.mockResolvedValue(item());
    x.api.editItem.mockImplementation(async (id: string, b: { data: object }) => ({ ...b.data, ...row, id, version: 3 }));
    const box = () => x.el().querySelector('[role=alertdialog]'),
      press = (label: string) => {
        [...x.el().querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!.click();
        x.render();
      };
    await x.panel.edit('item', itemId);
    x.panel.set('low_buffer', '12.000');
    await x.panel.save();
    x.render();
    expect(x.api.editItem).not.toHaveBeenCalled();
    expect(box()!.textContent).toContain('Save this change to Sample item (synthetic)?');
    expect(box()!.textContent).toContain('Packs already approved with this item may be refused at the hand-out after this change.');
    expect(box()!.textContent).toContain('If families are waiting for their packs, hand those out first.');
    press('Not now');
    expect(box()).toBeNull();
    expect(x.panel.draft().low_buffer).toBe('12.000');
    // Out of use: every server refuses the packs then, so it is said outright.
    x.panel.set('active', false);
    await x.panel.save();
    x.render();
    expect(box()!.textContent).toContain('Packs already approved with it can’t be handed out after that.');
    press('Not now');
    x.panel.set('active', true);
    await x.panel.save();
    x.render();
    press('Save anyway');
    await until(
      () => x.panel.notice() === 'Item saved.',
      () => x.render(),
    );
    expect(box()).toBeNull();
    expect(x.api.editItem).toHaveBeenCalledOnce();
    expect(x.api.editItem.mock.calls[0][1].data).toMatchObject({ low_buffer: '12.000', active: true });
  });

  it('R2: does not ask when nothing changed, or when an item out of use is put back', async () => {
    const x = await setup();
    x.api.editItem.mockImplementation(async (id: string, b: { data: object }) => ({ ...b.data, ...row, id, version: 3 }));
    x.api.item.mockResolvedValueOnce(item()).mockResolvedValue(item({ active: false }));
    await x.panel.edit('item', itemId);
    await x.panel.save();
    expect(x.panel.asking()).toBeNull();
    expect(x.api.editItem).toHaveBeenCalledTimes(1);
    await x.panel.edit('item', itemId);
    x.panel.set('active', true);
    await x.panel.save();
    expect(x.panel.asking()).toBeNull();
    expect(x.api.editItem).toHaveBeenCalledTimes(2);
  });

  it('live run L2.18 (25 Dec 2026): a record past its “Check again by” says so, offers it in one press, and saves the unit', async () => {
    const x = await setup();
    const due = { source: 'Sample source', checked_at: at(-40 * DAY), expires_at: at(-DAY) };
    x.api.item.mockResolvedValue(item({ provenance: due }));
    await x.panel.edit('item', itemId);
    expect(x.render()).toContain('and that time has passed');
    x.panel.set('unit_code', 'pack');
    // As before, nothing the server would refuse is sent; now the reason is beside Save, with the focus on it.
    await x.panel.save();
    await until(
      () => document.activeElement?.id === 'ref-error',
      () => x.render(),
    );
    expect(x.api.editItem).not.toHaveBeenCalled();
    expect(document.activeElement!.textContent).toContain('press “Still right today”, then save. Nothing was sent.');
    const save = [...x.el().querySelectorAll('button')].find((b) => /^Save/.test(b.textContent!.trim()))!,
      said = x.el().querySelector('#ref-error')!;
    expect(said.closest('form')).not.toBeNull();
    expect(said.closest('form')).toBe(save.closest('form'));
    [...x.el().querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Still right today')!.click();
    expect(x.render()).not.toContain('and that time has passed');
    expect(x.panel.error()).toBe('');
    x.api.editItem.mockResolvedValueOnce(item({ version: 3, unit_code: 'pack' }));
    // S10 (27 Dec 2026): a date that passed stops no pack any more, so a new unit can, and saving asks first (R2).
    await x.panel.save();
    expect(x.panel.asking()?.text).toContain('Packs already approved with this item may be refused');
    await x.panel.save(true);
    const sent = x.api.editItem.mock.calls[0][1].data;
    expect(sent.unit_code).toBe('pack');
    expect(Date.parse(sent.provenance.expires_at)).toBeGreaterThan(Date.now() + 300 * DAY);
    expect(Date.parse(sent.provenance.checked_at)).toBeLessThanOrEqual(Date.now());
  });

  it('N3 (25 Dec 2026): a record due within 60 days can be said to be still right before its day, one due later says nothing', async () => {
    const x = await setup(),
      still = () => [...x.el().querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Still right today');
    x.api.item
      .mockResolvedValueOnce(item({ provenance: { ...source, expires_at: at(90 * DAY) } }))
      .mockResolvedValue(item({ provenance: { ...source, expires_at: at(40 * DAY) } }));
    await x.panel.edit('item', itemId);
    expect(x.render()).toContain('Edit item');
    expect(still()).toBeUndefined();
    await x.panel.edit('item', itemId);
    expect(x.render()).toContain('. If they are still right, say so here, then save.');
    still()!.click();
    expect(x.render()).not.toContain('say so here, then save');
    expect(Date.parse(x.panel.draft().expires_at)).toBeGreaterThan(Date.now() + 300 * DAY);
    // Packs approved with it may be waiting, so saving still asks first (R2).
    await x.panel.save();
    expect(x.panel.asking()?.text).toContain('Packs already approved with this item may be refused');
    expect(x.api.editItem).not.toHaveBeenCalled();
  });

  it('live run L2.18: Cancel and leaving ask before a changed record is lost, and an unchanged one closes at once', async () => {
    const x = await setup(),
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    x.api.item.mockResolvedValue(item());
    await x.panel.edit('item', itemId);
    x.render();
    // A form's box answers to typing only once Angular has registered it, just after it is drawn.
    await x.fixture.whenStable();
    const name = () => x.el().querySelector<HTMLInputElement>('form input[name="ref-name"]')!;
    name().dispatchEvent(new Event('click', { bubbles: true }));
    expect(x.panel.typed.leave()).toBe(true);
    name().value = 'Sample item renamed (synthetic)';
    name().dispatchEvent(new Event('input', { bubbles: true }));
    expect(x.panel.typed.leave()).toBe(false);
    const cancel = () => [...x.el().querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Cancel')!.click();
    cancel();
    expect(x.panel.editing()).not.toBeNull();
    ask.mockReturnValue(true);
    cancel();
    expect(x.panel.editing()).toBeNull();
    ask.mockRestore();
  });

  it('A8 (25 Dec 2026): Edit on another row asks before what was typed on the open form is lost', async () => {
    const x = await setup(),
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      other = '00000000-0000-4000-8000-0000000000f9';
    x.api.item.mockResolvedValueOnce(item()).mockResolvedValue(item({ id: other, name: 'Second sample item (synthetic)' }));
    await x.panel.edit('item', itemId);
    x.render();
    await x.fixture.whenStable();
    const name = x.el().querySelector<HTMLInputElement>('form input[name="ref-name"]')!;
    name.value = 'Sample item renamed (synthetic)';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await x.panel.edit('item', other);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(x.api.item).toHaveBeenCalledTimes(1);
    expect(x.panel.draft().name).toBe('Sample item renamed (synthetic)');
    ask.mockReturnValue(true);
    await x.panel.edit('item', other);
    expect(x.panel.draft().name).toBe('Second sample item (synthetic)');
    // Nothing was typed on this one yet: the next Edit asks nothing.
    await x.panel.edit('item', other);
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockRestore();
  });

  it('confirms an unanswered edit that did apply by reading the record', async () => {
    const x = await setup();
    x.api.item.mockResolvedValue(item());
    await x.panel.edit('item', itemId);
    x.panel.set('low_buffer', '2.000');
    x.api.editItem.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'Down'));
    await x.panel.save(true);
    x.api.item.mockResolvedValueOnce(item({ version: 3, low_buffer: '2.000' }));
    await x.panel.confirm();
    expect(x.panel.pending()).toBeNull();
    expect(x.panel.saved()?.record.version).toBe(3);
    expect(x.api.editItem).toHaveBeenCalledOnce();
  });

  it("reloads after a stale version, keeps the user's changes, shows what changed and saves against the new version", async () => {
    const x = await setup();
    x.api.item.mockResolvedValueOnce(item());
    await x.panel.edit('item', itemId);
    x.panel.set('name', 'My new name (synthetic)');
    x.api.editItem.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'Stale', { expected: 2, actual: 3 }));
    x.api.item.mockResolvedValueOnce(item({ version: 3, active: false }));
    await x.panel.save(true);
    expect(x.panel.draft().name).toBe('My new name (synthetic)');
    expect(x.panel.editing()?.record.version).toBe(3);
    expect(x.panel.error()).toBe(
      'Someone else saved this item (now version 3) while you were editing. Your changes are kept. Check them against the current values below, then save again.',
    );
    expect(x.panel.conflictRows().map((r) => r.field)).toEqual(['Name', 'Active']);
    expect(x.render()).toContain('Changed by someone else');
    x.api.editItem.mockImplementationOnce(async (id: string, b: { data: object }) => ({ ...b.data, ...row, id, version: 4 }));
    await x.panel.save();
    expect(x.api.editItem.mock.calls[1][1].expected_version).toBe(3);
    expect(x.api.editItem.mock.calls[1][1].client_uuid).not.toBe(x.api.editItem.mock.calls[0][1].client_uuid);
    expect(x.panel.saved()?.record.version).toBe(4);
  });

  it('fixes the in-use fields at their saved values, explains why, and keeps the other changes', async () => {
    const x = await setup();
    x.api.item.mockResolvedValue(item());
    await x.panel.edit('item', itemId);
    x.panel.set('unit_code', 'sack');
    x.panel.set('name', 'Renamed (synthetic)');
    x.api.editItem.mockRejectedValueOnce(
      new ApiError(409, 'RELIEF_ITEM_IN_USE', 'In use', { fields: ['unit_code', 'precision'], referenced_by: ['stock_batches'] }),
    );
    await x.panel.save(true);
    expect(x.panel.draft().unit_code).toBe('kg');
    expect(x.panel.draft().name).toBe('Renamed (synthetic)');
    expect(x.panel.error()).toBe(
      'This item is in use by stock batches, so Unit and Decimal places cannot change. Those fields are back to their saved values; everything else can still be edited. Nothing was saved.',
    );
    x.panel.set('unit_code', 'box');
    expect(x.panel.draft().unit_code).toBe('kg');
    x.render();
    await x.fixture.whenStable();
    x.render();
    const unit = x.el().querySelector('input[name=ref-unit]') as HTMLInputElement;
    expect(unit.disabled).toBe(true);
    expect(unit.getAttribute('aria-describedby')).toBe('ref-unit-help ref-lock');
    expect(x.text()).toContain('Fixed while in use: Unit, Decimal places.');
    x.api.editItem.mockImplementationOnce(async (id: string, b: { data: object }) => ({ ...b.data, ...row, id, version: 3 }));
    await x.panel.save(true);
    expect(x.api.editItem.mock.calls[1][1].data).toMatchObject({ unit_code: 'kg', precision: 3, name: 'Renamed (synthetic)' });
    expect(x.panel.lock()).toBeNull();
  });

  it('creates no relief operation here and reads none (relief plan 5.10); Operations is a tab of its own (21 Dec 2026)', async () => {
    const x = await setup();
    const text = x.render();
    expect(x.api.cycles).not.toHaveBeenCalled();
    expect(text).not.toMatch(/Damage event ID|Operation code|Load more operations/);
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/operations"]')).toBeNull();
    await x.panel.refreshLists();
    expect(x.api.cycles).not.toHaveBeenCalled();
  });

  it('drops a late answer after the account changes', async () => {
    const x = await setup();
    fill(x.panel, draft());
    let resolve!: (w: ReliefWarehouse) => void;
    x.api.createWarehouse.mockReturnValue(new Promise<ReliefWarehouse>((r) => (resolve = r)));
    const pending = x.panel.save();
    x.current.set(person(['View']));
    x.fixture.detectChanges();
    const body = x.api.createWarehouse.mock.calls[0][0];
    resolve({ ...body.data, ...row, version: 1, id: body.client_uuid });
    await pending;
    expect(x.panel.saved()).toBeNull();
    expect(x.emitted).toEqual([]);
  });
});

describe('Remove warehouse on the Warehouses list (Ella, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());
  const wh = (id: string, name: string, active = true) => ({ id, version: 2, office_id: office, barangay_id: barangay, name, active });
  const full = (id: string, name: string, active = true): ReliefWarehouse => ({
    ...wh(id, name, active),
    version: 5,
    provenance: source,
    address: null,
    description: 'Ground floor',
    ...row,
  });
  const ctx = context({
    inventory: {
      warehouses: [wh('w-north', 'North warehouse'), wh('w-spare', 'Spare warehouse'), wh('w-old', 'Old warehouse', false)],
      items: [],
      capabilities: { view_inventory: true, transfer_stock: true },
    },
  });
  const rowOf = (x: Awaited<ReturnType<typeof setup>>, name: string) =>
    [...x.el().querySelectorAll<HTMLLIElement>('ul.records li')].find((li) => li.querySelector('b')!.textContent!.trim() === name);
  const buttonIn = (el: Element | undefined, label: string) =>
    [...(el?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent!.trim() === label);
  const ready = async (x: Awaited<ReturnType<typeof setup>>) => {
    await vi.waitFor(() => expect(x.panel.holding().size).toBe(2));
    x.render();
  };

  it('lists the warehouses in use, offers Remove only for an empty one, and keeps the removed ones under Removed', async () => {
    const x = await setup({ only: 'warehouse', ctx, onHand: { 'w-north': '10' } });
    await ready(x);
    expect(x.el().querySelector('h2')!.textContent!.trim()).toBe('2 warehouses');
    expect([...x.el().querySelectorAll('ul.records li b')].map((b) => b.textContent!.trim())).toEqual([
      'North warehouse',
      'Spare warehouse',
    ]);
    // Only the removed warehouse's stock is not read; the two in use are.
    expect(x.stock.inventory.mock.calls.map((c) => c[0]).sort()).toEqual(['w-north', 'w-spare']);
    const north = rowOf(x, 'North warehouse')!;
    expect(buttonIn(north, 'Remove')).toBeUndefined();
    expect(buttonIn(north, 'Edit')).toBeDefined();
    expect(north.textContent).toContain('Holds stock, so it can’t be removed yet');
    expect(north.querySelector('a.rlink')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-move?warehouse=w-north');
    expect(buttonIn(rowOf(x, 'Spare warehouse'), 'Remove')).toBeDefined();
    const chips = [...x.el().querySelectorAll<HTMLButtonElement>('.segbar button')];
    expect(chips.map((b) => b.textContent!.trim())).toEqual(['In use · 2', 'Removed · 1']);
    chips[1]!.click();
    x.render();
    expect(x.el().querySelector('h2')!.textContent!.trim()).toBe('1 removed warehouse');
    const old = rowOf(x, 'Old warehouse')!;
    expect(buttonIn(old, 'Bring back')).toBeDefined();
    expect(buttonIn(old, 'Edit')).toBeUndefined();
  });

  it('shows no Removed view while nothing is removed, and no Remove while the stock cannot be read', async () => {
    const none = context({ inventory: { warehouses: [wh('w-spare', 'Spare warehouse')], items: [] } });
    const x = await setup({ only: 'warehouse', ctx: none });
    x.render();
    expect(x.el().querySelector('.segbar')).toBeNull();
    expect(buttonIn(rowOf(x, 'Spare warehouse'), 'Remove')).toBeUndefined();
    expect(x.stock.inventory).not.toHaveBeenCalled();
  });

  it('P3-7 (26 Dec 2026): Refresh lists that fails keeps the list and says from when it is; Try again brings the new warehouse', async () => {
    const x = await setup({ only: 'warehouse', ctx, onHand: { 'w-north': '10' } });
    await ready(x);
    const names = () => [...x.el().querySelectorAll('ul.records li b')].map((b) => b.textContent!.trim());
    x.api.context.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    x.el().querySelector<HTMLButtonElement>('[aria-label="Refresh lists"]')!.click();
    await until(
      () => !!x.panel.listsNote() && !x.panel.busy(),
      () => x.render(),
    );
    const note = x.el().querySelector('.rnote.bad')!;
    expect(note.textContent).toContain('The list could not be read again.');
    expect(note.textContent).toContain('What you see is from');
    expect(names()).toEqual(['North warehouse', 'Spare warehouse']);
    x.api.context.mockResolvedValue(
      context({ inventory: { ...ctx.inventory!, warehouses: [...ctx.inventory!.warehouses, wh('w-new', 'New warehouse')] } }),
    );
    buttonIn(note, 'Try again')!.click();
    await until(
      () => names().includes('New warehouse') && !x.panel.busy(),
      () => x.render(),
    );
    expect(x.panel.listsNote()).toBe('');
  });

  it('P3-7: stock that can’t be read again keeps “Holds stock” with its time; stock never read says that none can be removed yet', async () => {
    const x = await setup({ only: 'warehouse', ctx, onHand: { 'w-north': '10' } });
    await ready(x);
    x.stock.inventory.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    await x.panel.refreshLists();
    x.render();
    expect(rowOf(x, 'North warehouse')!.textContent).toContain('Holds stock, so it can’t be removed yet');
    expect(x.text()).toContain('Which warehouses still hold stock could not be read again.');
    expect(x.text()).toContain('What you see is from');
    // Someone else signs in: nothing was read for them yet.
    x.current.set(person());
    await until(
      () => x.text().includes('so none can be removed yet'),
      () => x.render(),
    );
    expect(buttonIn(rowOf(x, 'Spare warehouse'), 'Remove')).toBeUndefined();
    expect(x.text()).not.toContain('What you see is from');
  });

  it('asks first, then reads the warehouse and its stock and sends active: false with the rest as read', async () => {
    const x = await setup({ only: 'warehouse', ctx, onHand: { 'w-north': '10' } });
    await ready(x);
    x.api.warehouse.mockResolvedValue(full('w-spare', 'Spare warehouse'));
    x.api.editWarehouse.mockImplementation(async (_id: string, b: { data: object }) => ({
      ...full('w-spare', 'Spare warehouse'),
      ...b.data,
      version: 6,
    }));
    buttonIn(rowOf(x, 'Spare warehouse'), 'Remove')!.click();
    x.render();
    const dialog = x.el().querySelector('[role=alertdialog]')!;
    expect(dialog.querySelector('h2')!.textContent!.trim()).toBe('Remove Spare warehouse?');
    expect(dialog.textContent).toContain('Its past records stay, and you can bring it back later.');
    expect(buttonIn(dialog, 'Cancel')).toBeDefined();
    x.api.context.mockResolvedValue(
      context({
        inventory: {
          ...ctx.inventory!,
          warehouses: [wh('w-north', 'North warehouse'), wh('w-spare', 'Spare warehouse', false), wh('w-old', 'Old warehouse', false)],
        },
      }),
    );
    buttonIn(dialog, 'Remove')!.click();
    await vi.waitFor(() => expect(x.panel.removedWarehouses().length).toBe(2));
    await vi.waitFor(() => expect(x.panel.busy()).toBe(false));
    x.render();
    expect(x.api.warehouse).toHaveBeenCalledWith('w-spare', expect.anything());
    expect(x.api.editWarehouse).toHaveBeenCalledOnce();
    const [id, body] = x.api.editWarehouse.mock.calls[0]!;
    expect(id).toBe('w-spare');
    expect(body).toEqual({
      client_uuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
      expected_version: 5,
      data: {
        office_id: office,
        barangay_id: barangay,
        name: 'Spare warehouse',
        active: false,
        provenance: source,
        description: 'Ground floor',
      },
    });
    expect(x.el().querySelector('[role=alertdialog]')).toBeNull();
    expect(x.el().querySelector('.did-note')!.textContent).toContain('Removed Spare warehouse.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('Spare warehouse is removed. You can bring it back under Removed.');
    expect([...x.el().querySelectorAll('ul.records li b')].map((b) => b.textContent!.trim())).toEqual(['North warehouse']);
    expect(x.el().querySelector('.segbar')!.textContent).toContain('Removed · 2');
  });

  it('does not remove a warehouse that took in stock since the list was read', async () => {
    const x = await setup({ only: 'warehouse', ctx, onHand: { 'w-north': '10' } });
    await ready(x);
    x.api.warehouse.mockResolvedValue(full('w-spare', 'Spare warehouse'));
    x.stock.inventory.mockResolvedValue({
      items: [{ lot_id: 'new', warehouse: { id: 'w-spare' }, balance: { on_hand: '4', reserved: '0', quarantined: '0' } }] as never,
      next_cursor: null,
      server_time: at(0),
    });
    buttonIn(rowOf(x, 'Spare warehouse'), 'Remove')!.click();
    x.render();
    buttonIn(x.el().querySelector('[role=alertdialog]')!, 'Remove')!.click();
    await vi.waitFor(() => expect(x.panel.error()).toContain('It still holds stock.'));
    expect(x.api.editWarehouse).not.toHaveBeenCalled();
  });

  it('brings a removed warehouse back with active: true', async () => {
    const x = await setup({ only: 'warehouse', ctx });
    await ready(x);
    x.api.warehouse.mockResolvedValue(full('w-old', 'Old warehouse', false));
    x.api.editWarehouse.mockImplementation(async (_id: string, b: { data: object }) => ({
      ...full('w-old', 'Old warehouse'),
      ...b.data,
      version: 6,
    }));
    [...x.el().querySelectorAll<HTMLButtonElement>('.segbar button')][1]!.click();
    x.render();
    buttonIn(rowOf(x, 'Old warehouse'), 'Bring back')!.click();
    await vi.waitFor(() => expect(x.api.editWarehouse).toHaveBeenCalledOnce());
    const body = x.api.editWarehouse.mock.calls[0]![1] as { expected_version: number; data: { active: boolean } };
    expect(body.expected_version).toBe(5);
    expect(body.data.active).toBe(true);
    await vi.waitFor(() => expect(x.panel.notice()).toBe('Brought back Old warehouse. It shows in Inventory and the pick-lists again.'));
  });
});

describe('A few items: each card says how much there is and where (28 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());
  const wh = (id: string, name: string, over: object = {}) => ({
    id,
    version: 2,
    office_id: office,
    barangay_id: barangay,
    name,
    active: true,
    ...over,
  });
  const north = wh('w-north', 'North warehouse'),
    south = wh('w-south', 'South warehouse');
  const packs = item({ id: 'i-packs', name: 'Family food pack', unit_code: 'pack', precision: 0 }),
    kits = item({ id: 'i-kits', name: 'Hygiene kit', unit_code: 'kit', precision: 0 });
  const lot = (id: string, w: typeof north, i: ReliefItem, on_hand: string, over: object = {}) => ({
    lot_id: id,
    warehouse: w,
    item: { id: i.id, name: i.name },
    unit: { unit_code: i.unit_code, precision: i.precision, item_version: 1 },
    expiry_kind: 'not_applicable',
    expires_on: null,
    opening: { state: 'declared', declaration: {} },
    balance: { on_hand, reserved: '0', quarantined: '0', available: on_hand, low_stock: false, ...over },
  });
  const ctx = (items: ReliefItem[] = [packs, kits], over: Partial<ReliefContext> = {}) =>
    context({
      warehouse_ids: null,
      inventory: { warehouses: [north, south], items, capabilities: { view_inventory: true, receive_stock: true } },
      ...over,
    });
  type Opened = Awaited<ReturnType<typeof setup>>;
  /** What each warehouse holds; the items' cards are read again with Refresh lists. */
  const stockIs = (x: Opened, lots: ReturnType<typeof lot>[]) =>
    x.stock.inventory.mockImplementation(
      async (w: string) => ({ items: lots.filter((l) => l.warehouse.id === w), next_cursor: null, server_time: at(0) }) as never,
    );
  const refresh = (x: Opened) => x.el().querySelector<HTMLButtonElement>('[aria-label="Refresh lists"]')!.click();
  const card = (x: Opened, name: string) =>
    [...x.el().querySelectorAll<HTMLLIElement>('ul.records li')].find((li) => li.querySelector('b')!.textContent!.trim() === name)!;
  const facts = (li: HTMLElement) =>
    [...li.querySelectorAll('.rrows > div')].map((d) => [
      d.querySelector('dt')!.textContent!.trim(),
      d.querySelector('dd')!.textContent!.replace(/\s+/g, ' ').trim(),
    ]);

  it('sums an item over its warehouses, names each with its amount, and leads to Receive stock and Edit', async () => {
    const x = await setup({ only: 'item', ctx: ctx() });
    stockIs(x, [
      lot('a', north, packs, '1200', { reserved: '20', available: '1180' }),
      lot('b', north, packs, '50'),
      lot('c', south, packs, '1', { low_stock: true }),
    ]);
    refresh(x);
    await until(
      () => facts(card(x, 'Family food pack')).length > 1,
      () => x.render(),
    );
    expect(x.el().querySelector('ul.records')!.classList.contains('few')).toBe(true);
    const food = card(x, 'Family food pack');
    expect(facts(food)).toEqual([
      ['In stock', '1,251 packs'],
      ['North warehouse', '1,250 packs 20 held for hand-out'],
      ['South warehouse', '1 pack Low'],
    ]);
    expect(food.querySelector('dt a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/warehouses/w-north');
    expect([...food.querySelectorAll('.racts a, .racts button')].map((b) => b.textContent!.trim())).toEqual([
      'Receive stock of it',
      'Edit',
    ]);
    expect(food.querySelector('.racts a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-receive?item=i-packs');
    expect(facts(card(x, 'Hygiene kit'))).toEqual([['In stock', 'None yet']]);
    // 30 Dec 2026: with nothing in stock the button stands where the words are, and not a second time at the foot.
    const kit = card(x, 'Hygiene kit');
    expect(kit.querySelector('.none a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/stock-receive?item=i-kits');
    expect([...kit.querySelectorAll('.racts a, .racts button')].map((b) => b.textContent!.trim())).toEqual(['Edit']);
  });

  it('says "None in your warehouses" to staff with their own warehouses, and offers no Receive stock without the right', async () => {
    const own = ctx([packs], {
      warehouse_ids: ['w-north'],
      inventory: { warehouses: [north], items: [packs], capabilities: { view_inventory: true, receive_stock: false } },
    });
    const x = await setup({ only: 'item', ctx: own });
    await until(
      () => facts(card(x, 'Family food pack')).length > 0,
      () => x.render(),
    );
    expect(facts(card(x, 'Family food pack'))).toEqual([['In stock', 'None in your warehouses']]);
    expect(x.text()).not.toContain('Receive stock of it');
  });

  it('keeps the figures and says since when, if the stock cannot be read again', async () => {
    const x = await setup({ only: 'item', ctx: ctx() });
    stockIs(x, [lot('a', north, packs, '40')]);
    refresh(x);
    await until(
      () => x.text().includes('40 packs'),
      () => x.render(),
    );
    x.stock.inventory.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    refresh(x);
    await until(
      () => !!x.panel.listsNote() && !x.panel.busy(),
      () => x.render(),
    );
    expect(x.panel.listsNote()).toContain('How much there is of each item could not be read again.');
    expect(facts(card(x, 'Family food pack'))[0]).toEqual(['In stock', '40 packs']);
  });

  it('an item whose stock was never read shows no figure, not "None yet"', async () => {
    const x = await setup({ only: 'item', ctx: ctx() });
    // An item a colleague added since, while the stock can't be read.
    x.stock.inventory.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    x.api.context.mockResolvedValue(ctx([packs, kits, item({ id: 'i-new', name: 'Blanket', unit_code: 'piece', precision: 0 })]));
    refresh(x);
    await until(
      () => !!x.panel.listsNote() && !x.panel.busy(),
      () => x.render(),
    );
    expect(facts(card(x, 'Blanket'))).toEqual([]);
    expect(card(x, 'Blanket').textContent).not.toContain('Reading its stock');
  });

  it('stays a plain list for more than six items, without reading any stock', async () => {
    const many = Array.from({ length: 7 }, (_, n) => item({ id: 'i-' + n, name: 'Item ' + n }));
    const x = await setup({ only: 'item', ctx: ctx(many) });
    x.render();
    expect(x.el().querySelector('ul.records')!.classList.contains('few')).toBe(false);
    expect(x.el().querySelectorAll('ul.records li').length).toBe(7);
    expect(x.stock.inventory).not.toHaveBeenCalled();
  });
});
