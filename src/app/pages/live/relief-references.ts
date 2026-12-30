import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub, visibleBarangays } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { checkAgainState } from '../../core/relief-check-again';
import { reliefLocalTime, reliefNowToMinute, reliefTimeFromPHT } from '../../core/relief-time';
import { ReliefStockApi, exactDecimalValid, readAllLots } from '../../core/relief-stock-api';
import {
  HOLDS_STOCK_TEXT,
  REMOVE_WAREHOUSE_TEXT,
  lotHoldsStock,
  warehouseActiveEdit,
  warehouseActiveError,
  warehouseHoldsStock,
  warehouseInUse,
} from '../../core/relief-warehouse-remove';
import { STOCK_STATUS } from '../../core/relief-stock-status';
import { itemStock, tallyRows, type ItemStock } from '../../core/relief-stock-tally';
import { RELIEF_ITEM_CATEGORIES, type ReliefItemCategory, ReliefApi, reliefOfficeChoices, reliefStageB } from '../../core/relief-api';
import type {
  ReliefBarangayOption,
  ReliefContext,
  ReliefCycle,
  ReliefCycleData,
  ReliefContextInventory,
  ReliefItem,
  ReliefItemData,
  ReliefOfficeOption,
  ReliefReferenceKind,
  ReliefWarehouse,
  ReliefWarehouseData,
} from '../../core/relief-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { dateTime, shownFrom } from '../../core/dates';
import { isRefused } from '../../core/refused-read';
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { revealAlert, revealPart } from '../reveal-alert';
import { ConfirmDialog } from './live-bits';
import { RELIEF_STYLES, officeShortName } from './relief-kit';

/** Everything the three forms can hold. Each kind sends only its own fields. */
export interface ReferenceDraft {
  office_id: string;
  barangay_id: string;
  name: string;
  unit_code: string;
  precision: string;
  low_buffer: string;
  code: string;
  opens_at: string;
  closes_at: string;
  event_id: string;
  active: boolean;
  source: string;
  checked_at: string;
  expires_at: string;
  /** Relief stage B (21 Dec 2026): warehouse address and description, item category; all optional. */
  address: string;
  description: string;
  category: string;
}
export type DraftField = keyof ReferenceDraft;
/** A list page opened as New warehouse or New item, or to edit one record (master table, 22 Dec 2026). */
export type ReferenceOpen = { op: 'new' } | { op: 'edit'; id: string };
export type ReferenceData = ReliefWarehouseData | ReliefItemData | ReliefCycleData;
export type ReferenceRecord = ReliefWarehouse | ReliefItem | ReliefCycle;
/**
 * A create or an edit whose outcome is not known yet. It keeps its UUID: for a create the UUID is also the new
 * record's ID, for an edit the server binds it to the command, so resending it can never apply twice.
 */
export type ReferencePending =
  | { kind: ReliefReferenceKind; op: 'create'; id: string; body: { client_uuid: string; data: ReferenceData } }
  | { kind: ReliefReferenceKind; op: 'edit'; id: string; body: { client_uuid: string; expected_version: number; data: ReferenceData } };
/** A warehouse as the relief context lists it. */
type WarehouseRow = ReliefContextInventory['warehouses'][number];
/** The Items page shows this many items, at most, as cards with their stock; more are a plain list. */
const FEW_ITEMS = 6;
/** A card names this many warehouses; the item's own page has them all. */
const PLACES_SHOWN = 4;
/** Fields the server keeps fixed while other records use this one. */
export interface ReferenceLock {
  fields: DraftField[];
  referenced_by: string[];
}

export const blankReferenceDraft = (): ReferenceDraft => ({
  office_id: '',
  barangay_id: '',
  name: '',
  unit_code: '',
  precision: '0',
  low_buffer: '0',
  code: '',
  opens_at: '',
  closes_at: '',
  event_id: '',
  active: true,
  source: '',
  checked_at: '',
  expires_at: '',
  address: '',
  description: '',
  category: '',
});
const referenceKindLabel: Record<ReliefReferenceKind, string> = { warehouse: 'Warehouse', item: 'Item', cycle: 'Relief operation' };
const referenceFieldLabel: Record<DraftField, string> = {
  office_id: 'Office',
  barangay_id: 'Barangay',
  name: 'Name',
  unit_code: 'Unit',
  precision: 'Decimal places',
  low_buffer: 'Low-stock level',
  code: 'Operation code',
  opens_at: 'Opens',
  closes_at: 'Closes',
  event_id: 'Damage event ID',
  active: 'Active',
  source: 'Where these details come from',
  checked_at: 'Details checked',
  expires_at: 'Check again by',
  address: 'Address',
  description: 'Description',
  category: 'Category',
};
/** Item categories in plain words. */
export const categoryLabel: Record<ReliefItemCategory, string> = {
  food: 'Food',
  water: 'Water',
  hygiene: 'Hygiene',
  shelter: 'Shelter',
  medical: 'Medical',
  clothing: 'Clothing',
  other: 'Other',
};
/**
 * An optional text the server added in stage B: sent when filled in; when emptied on a record that had one, sent as
 * null (which clears it); otherwise left out, so an older server that does not know the field is never sent it.
 */
function optional(key: 'address' | 'description' | 'category', v: string, was?: ReferenceRecord): Record<string, string | null> {
  if (v.trim()) return { [key]: v.trim() };
  return was && (was as unknown as Record<string, unknown>)[key] ? { [key]: null } : {};
}
/**
 * R2 (25 Dec 2026): what a change to an item does to the packs already approved with it. An older server refuses all of them
 * after any change, even of the low-stock level; a newer one only when the item is taken out of use. So a change says "may".
 */
const itemChangeText = {
  off: 'This takes the item out of use. Packs already approved with it can’t be handed out after that.',
  edit: 'Packs already approved with this item may be refused at the hand-out after this change. Those families would have to ask again, and the allowance may have to be published again.',
};
const usedByLabel: Record<string, string> = {
  stock_batches: 'stock batches',
  stock_movements: 'stock movements',
  relief_requests: 'relief request drafts',
  coverage_entries: 'coverage entries',
  coverage_claims: 'coverage claims',
  rule_publications: 'published relief rules',
  staff_assignments: 'staff relief assignments',
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: string, max = 2000) => !!v.trim() && v.length <= max;
/** Ends a message with a full stop so joined messages read as separate sentences. */
export const sentence = (s: string) => {
  const t = s.trim();
  return !t || /[.!?]$/.test(t) ? t : t + '.';
};
const join = (...parts: string[]) => parts.map(sentence).filter(Boolean).join(' ');
const list = (words: string[]) => (words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1]);

type Problem = { problem: string; fields: DraftField[] };
/**
 * Builds the create or edit body for one kind from the shared draft, or says what is wrong and which field. It
 * mirrors the server's checks so most mistakes are caught before sending; the server still has the last word.
 */
export function referenceData(
  kind: ReliefReferenceKind,
  d: ReferenceDraft,
  now = Date.now(),
  was?: ReferenceRecord,
): { data: ReferenceData } | Problem {
  if (!uuid.test(d.office_id)) return { problem: 'Choose the office this record belongs to.', fields: ['office_id'] };
  if (!text(d.name)) return { problem: 'Enter a name.', fields: ['name'] };
  if (!text(d.source)) return { problem: 'Enter where these details come from.', fields: ['source'] };
  const checked = Date.parse(d.checked_at),
    expires = Date.parse(d.expires_at);
  if (!Number.isFinite(checked) || !Number.isFinite(expires))
    return {
      problem: 'Enter when the details were checked and when they need checking again.',
      fields: [...(Number.isFinite(checked) ? [] : ['checked_at' as const]), ...(Number.isFinite(expires) ? [] : ['expires_at' as const])],
    };
  if (checked > now) return { problem: 'The checked time cannot be in the future.', fields: ['checked_at'] };
  if (expires <= now || expires <= checked)
    return { problem: '“Check again by” has to be later than now and later than “Details checked”.', fields: ['expires_at'] };
  const provenance = { source: d.source.trim(), checked_at: d.checked_at, expires_at: d.expires_at },
    name = d.name.trim();
  if (kind === 'warehouse') {
    if (!uuid.test(d.barangay_id)) return { problem: 'Choose the warehouse barangay.', fields: ['barangay_id'] };
    if (d.address.trim().length > 300) return { problem: 'Keep the address to 300 characters.', fields: ['address'] };
    if (d.description.trim().length > 1000) return { problem: 'Keep the description to 1000 characters.', fields: ['description'] };
    return {
      data: {
        office_id: d.office_id,
        barangay_id: d.barangay_id,
        name,
        active: d.active,
        provenance,
        ...optional('address', d.address, was),
        ...optional('description', d.description, was),
      },
    };
  }
  if (kind === 'item') {
    const precision = Number(d.precision);
    if (!text(d.unit_code, 40)) return { problem: 'Enter the unit, for example kg or pack.', fields: ['unit_code'] };
    if (!/^[0-6]$/.test(d.precision)) return { problem: 'Choose 0 to 6 decimal places.', fields: ['precision'] };
    if (!exactDecimalValid(d.low_buffer, precision, true))
      return {
        problem: 'Enter the low-stock level as an exact number with up to ' + precision + ' decimal places.',
        fields: ['low_buffer'],
      };
    return {
      data: {
        office_id: d.office_id,
        name,
        unit_code: d.unit_code.trim(),
        precision,
        low_buffer: d.low_buffer,
        active: d.active,
        provenance,
        ...(d.category && !(RELIEF_ITEM_CATEGORIES as readonly string[]).includes(d.category) ? {} : optional('category', d.category, was)),
      },
    };
  }
  const opens = Date.parse(d.opens_at),
    closes = Date.parse(d.closes_at);
  if (!text(d.code, 80)) return { problem: 'Enter a short operation code.', fields: ['code'] };
  if (!Number.isFinite(opens) || !Number.isFinite(closes))
    return {
      problem: 'Enter when the operation opens and closes.',
      fields: [...(Number.isFinite(opens) ? [] : ['opens_at' as const]), ...(Number.isFinite(closes) ? [] : ['closes_at' as const])],
    };
  if (closes <= opens) return { problem: 'The operation must close after it opens.', fields: ['closes_at'] };
  if (d.event_id.trim() && !uuid.test(d.event_id.trim()))
    return { problem: 'The damage event ID must be a full record ID, or left empty.', fields: ['event_id'] };
  return {
    data: {
      office_id: d.office_id,
      code: d.code.trim(),
      name,
      opens_at: d.opens_at,
      closes_at: d.closes_at,
      event_id: d.event_id.trim() || null,
      active: d.active,
      provenance,
    },
  };
}

/** The draft that edits a record: every field as read, so an unchanged save sends the record back as it is. */
export function referenceDraftOf(kind: ReliefReferenceKind, r: ReferenceRecord): ReferenceDraft {
  const d = {
    ...blankReferenceDraft(),
    office_id: r.office_id,
    name: r.name,
    active: r.active,
    source: r.provenance.source,
    checked_at: r.provenance.checked_at,
    expires_at: r.provenance.expires_at,
  };
  if (kind === 'warehouse') {
    const w = r as ReliefWarehouse;
    return { ...d, barangay_id: w.barangay_id, address: w.address ?? '', description: w.description ?? '' };
  }
  if (kind === 'item') {
    const i = r as ReliefItem;
    return { ...d, unit_code: i.unit_code, precision: String(i.precision), low_buffer: i.low_buffer, category: i.category ?? '' };
  }
  const c = r as ReliefCycle;
  return { ...d, code: c.code, opens_at: c.opens_at, closes_at: c.closes_at, event_id: c.event_id ?? '' };
}

/** True when a record read from the server is the record `id` holding exactly `data`. */
export function referenceMatches(record: ReferenceRecord | null | undefined, id: string, data: ReferenceData): boolean {
  if (!record || record.id !== id) return false;
  const r = record as unknown as Record<string, unknown>;
  return Object.entries(data).every(([key, value]) => {
    if (key !== 'provenance') return r[key] === value;
    const got = r['provenance'] as Record<string, unknown> | undefined,
      want = value as unknown as Record<string, unknown>;
    return !!got && Object.keys(want).every((k) => got[k] === want[k]);
  });
}

const is = (e: unknown, status: number, ...codes: string[]): e is ApiError =>
  e instanceof ApiError && e.status === status && (!codes.length || codes.includes(e.code));
const detail = <T>(e: ApiError, key: string) => (e.details as Record<string, unknown> | undefined)?.[key] as T | undefined;
/** A 409 that means a record with this exact ID already exists, so an earlier send of the same create may have worked. */
function alreadyExists(e: unknown) {
  if (is(e, 409, 'RELIEF_REFERENCE_EXISTS')) return true;
  const fields = e instanceof ApiError ? detail<unknown>(e, 'fields') : undefined;
  return is(e, 409, 'DUPLICATE') && Array.isArray(fields) && fields.length === 1 && fields[0] === 'id';
}
/** Plain words for the refusals this form can meet, with the fields they concern; everything else uses the shared wording. */
function referenceError(e: unknown): Problem {
  if (is(e, 409, 'RELIEF_CYCLE_CODE_EXISTS'))
    return { problem: 'This office already has a relief operation with that code. Use a different code.', fields: ['code'] };
  if (is(e, 409, 'DUPLICATE')) {
    const fields = detail<unknown>(e, 'fields');
    if (Array.isArray(fields) && fields.includes('code'))
      return { problem: 'This office already has a relief operation with that code. Use a different code.', fields: ['code'] };
  }
  if (is(e, 422, 'RELIEF_SOURCE_NOT_CURRENT'))
    return {
      problem: '“Details checked” can’t be later than now, and “Check again by” has to be later than now.',
      fields: ['checked_at', 'expires_at'],
    };
  if (is(e, 422, 'RELIEF_CYCLE_WINDOW')) return { problem: 'The operation must close after it opens.', fields: ['closes_at'] };
  if (is(e, 422, 'RELIEF_NEGATIVE_BUFFER')) return { problem: 'The low-stock level cannot be negative.', fields: ['low_buffer'] };
  if (is(e, 409, 'IDEMPOTENCY_CONFLICT')) return { problem: 'This request reference was already used for a different change.', fields: [] };
  const fields: DraftField[] = [];
  if (e instanceof ApiError && Array.isArray(e.details))
    for (const d of e.details as { path?: unknown }[]) {
      const last = typeof d?.path === 'string' ? d.path.split('/').pop() : '';
      if (last && last in referenceFieldLabel && !fields.includes(last as DraftField)) fields.push(last as DraftField);
    }
  return { problem: describeError(e), fields };
}
/** Outcomes where the server may have applied the command even though no clear answer arrived. */
function uncertain(e: unknown) {
  return !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
}
/** The in-use refusal of an edit: which fields stay fixed, and which kinds of record use this one. */
export function referenceLock(e: unknown): ReferenceLock | null {
  if (!is(e, 409, 'RELIEF_ITEM_IN_USE', 'RELIEF_WAREHOUSE_IN_USE', 'RELIEF_CYCLE_IN_USE')) return null;
  const fields = (detail<unknown[]>(e, 'fields') ?? []).filter((f): f is DraftField => typeof f === 'string' && f in referenceFieldLabel);
  const by = (detail<unknown[]>(e, 'referenced_by') ?? []).filter((f): f is string => typeof f === 'string');
  return { fields, referenced_by: by };
}
export function lockMessage(kind: ReliefReferenceKind, lock: ReferenceLock) {
  const used = lock.referenced_by.map((r) => usedByLabel[r] ?? r.replace(/_/g, ' '));
  return (
    'This ' +
    referenceKindLabel[kind].toLowerCase() +
    ' is in use' +
    (used.length ? ' by ' + list(used) : '') +
    ', so ' +
    list(lock.fields.map((f) => referenceFieldLabel[f])) +
    ' cannot change. Those fields are back to their saved values; everything else can still be edited.'
  );
}

@Component({
  selector: 'app-relief-references',
  imports: [DidNote, FormsModule, NgTemplateOutlet, Icon, RouterLink, ConfirmDialog],
  templateUrl: './relief-references.html',
  styles: [
    RELIEF_STYLES,
    `:host{display:block}p,code{overflow-wrap:anywhere}legend{padding:0;font-size:var(--fs-md);font-weight:600;color:var(--ink)}[aria-invalid=true]{border-color:var(--rose)}
    .rnote h3{margin:0 0 var(--s-1);font-size:var(--fs-sm);font-weight:600}.rnote{display:flex;flex-direction:column;gap:var(--s-2)}.rnote p{margin:0}
    .ibtn{width:var(--ctl-sm);height:var(--ctl-sm);flex:none;border-radius:50%;border:1px solid var(--line);background:var(--white);color:var(--brand-700);display:grid;place-items:center;cursor:pointer}
    .ibtn:disabled{opacity:.5;cursor:not-allowed}
    /* No dead space (Ella, 27 Dec 2026): the records stand side by side, so a name and its buttons are never a page's width apart. */
    ul.records{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:var(--s-2)}
    ul.records li{display:flex;gap:var(--s-2);justify-content:space-between;align-items:center;padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md)}
    ul.records li>span{display:flex;flex-direction:column;min-width:0}ul.records b{font-size:var(--fs-sm);font-weight:500;color:var(--ink)}ul.records small{font-size:var(--fs-xs);color:var(--muted)}
    ul.records .recname{color:inherit;text-decoration:none}ul.records .recname:hover{color:var(--brand-700);text-decoration:underline}
    ul.records .btn{display:inline-flex;align-items:center;gap:var(--s-1);flex:none}ul.records li>.racts{flex:none;flex-wrap:nowrap}
    /* 28 Dec 2026: a few items left a third of the screen blank. Each is a card with its stock, all in a row one height;
       a card alone in its row fills it, with its figures side by side. Four stand two by two. */
    ul.records.few{display:flex;flex-wrap:wrap;gap:var(--s-3)}
    ul.records.few li{flex:1 1 min(100%,17.5rem);box-sizing:border-box;min-width:0;flex-direction:column;align-items:stretch;justify-content:flex-start;padding:var(--s-4);container-type:inline-size}
    ul.records.few li:first-child:nth-last-child(4),ul.records.few li:first-child:nth-last-child(4)~li{flex-basis:max(min(100%,17.5rem),calc(50% - var(--s-3)))}
    ul.records.few b{font-size:var(--fs-md);font-weight:600}ul.records.few li>.racts{flex-wrap:wrap}
    /* 31 Dec 2026: the amounts stand at the card's right edge; beside the names they left the right half of it blank. */
    .few .rrows>div{grid-template-columns:minmax(0,1fr) fit-content(65%);align-items:baseline}.few .rrows dd{text-align:right}.few .none .rrows dd{text-align:center}
    .few .rrows .big{font-size:var(--fs-xl);font-weight:600;font-variant-numeric:tabular-nums}.few .rrows small{display:block}
    /* 30 Dec 2026: nothing in stock beside an item with a long list: the words stand in a box that fills the card. */
    .few .none{flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--s-3);text-align:center;padding:var(--s-3);border-radius:var(--r-md);background:var(--paper)}
    .few .none .rrows>div{display:flex;flex-direction:column;gap:var(--s-0);padding:0;border-top:0}
    @container (min-width: 38rem){.few .rrows{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:var(--s-2) var(--s-5)}.few .rrows>div{display:flex;flex-direction:column;gap:var(--s-0);padding:0;border-top:0}.few .rrows dd{text-align:left}}
    .sub{display:flex;flex-direction:column;gap:var(--s-3);padding:var(--s-3);border-radius:var(--r-md);background:var(--paper);border:1px solid var(--line);container-type:inline-size}
    /* 19 Dec 2026: beside the stock list the form is narrow, so each field takes the whole width there: the Office names and
       the date-and-time fields ("am" included) are no longer cut or wrapped. A wide form keeps two fields a row. */
    @container (max-width: 30rem){.sub .rgrid2{grid-template-columns:minmax(0,1fr)}}
    .wide{grid-column:1/-1}.grow{flex:1 1 10rem}
    .toggle{display:flex;align-items:center;gap:var(--s-2);align-self:end;min-height:var(--ctl);font-size:var(--fs-sm);font-weight:500;color:var(--text)}
    .toggle input{appearance:none;width:2.25rem;height:1.25rem;border-radius:var(--r-pill);background:var(--brand-200);position:relative;cursor:pointer;margin:0;border:0}
    .toggle input::after{content:'';position:absolute;top:2px;left:2px;width:1rem;height:1rem;border-radius:50%;background:var(--white);transition:left .15s ease}
    .toggle input:checked{background:var(--brand)}.toggle input:checked::after{left:calc(100% - 1rem - 2px)}
    /* The unit's note stands beside the decimal places, not on a row of its own that left half of two rows empty. */
    .rgrid2>.beside{align-self:center;margin:0}
    .rgrid2 .rfield textarea{min-height:var(--ctl-sm)}.sub .rfield input,.sub .rfield select{min-height:var(--ctl-sm);font-size:var(--fs-sm);padding:0 var(--s-2)}.sub .rfield textarea{font-size:var(--fs-sm);padding:var(--s-1) var(--s-2)}.sub .rfield{font-size:var(--fs-xs)}`,
  ],
})
export class ReliefReferencesPanel {
  readonly api = inject(ReliefApi);
  private readonly stock = inject(ReliefStockApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private config = inject(API_CONFIG);
  /** Fires after a record is saved, so the host page can read its lists again. */
  readonly changed = output<{ kind: ReliefReferenceKind; id: string; needsAssignment: boolean }>();
  /** Ella (21 Dec 2026): the Warehouses and Items pages each show one list, with no switch between them. */
  readonly only = input<'warehouse' | 'item' | null>(null);
  /** The form to open once the lists are read: a new record of the list's kind, or one record to edit. Opened once. */
  readonly open = input<ReferenceOpen | null>(null);
  private openedOnce = false;
  private readonly onlyList = effect(() => {
    const only = this.only();
    if (only)
      untracked(() => {
        this.list.set(only);
        this.kind.set(only);
        this.lookupKind.set(only);
      });
  });
  readonly sample = this.config.mode !== 'api' || !this.config.baseUrl;
  readonly kindLabel = referenceKindLabel;
  /** Each name opens its own page with its stock (review at 1017 px, 22 Dec 2026), for someone who can open Relief & logistics. */
  readonly stockBase = '/sakuna/relief-and-logistics';
  readonly fieldLabel = referenceFieldLabel;
  /** Relief plan 5.10 (19 Dec 2026): relief operations are opened and closed on the Operations page, not here. */
  readonly kinds: ReliefReferenceKind[] = ['warehouse', 'item'];
  readonly precisions = ['0', '1', '2', '3', '4', '5', '6'];
  readonly localTime = (iso: string) => reliefLocalTime(iso).slice(0, 16); // whole minutes, as on New operation
  readonly shownTime = dateTime;
  readonly fieldName = (f: DraftField) => referenceFieldLabel[f];
  readonly kind = signal<ReliefReferenceKind>('warehouse');
  readonly draft = signal<ReferenceDraft>(blankReferenceDraft());
  /** The record being edited, as last read from the server (its version is the one an edit sends). */
  readonly editing = signal<{ kind: ReliefReferenceKind; record: ReferenceRecord } | null>(null);
  readonly lock = signal<ReferenceLock | null>(null);
  readonly conflictWith = signal<ReferenceRecord | null>(null);
  readonly invalid = signal<DraftField[]>([]);
  readonly context = signal<ReliefContext | null>(null);
  readonly directory = signal<ReliefOfficeOption[] | null>(null);
  readonly barangayList = signal<ReliefBarangayOption[]>([]);
  readonly pending = signal<ReferencePending | null>(null);
  readonly existing = signal<ReferenceRecord | null>(null);
  readonly saved = signal<{ kind: ReliefReferenceKind; record: ReferenceRecord } | null>(null);
  /** Board 33 B: which saved list the panel shows, the form opened by New, and the Open by ID box. */
  readonly list = signal<ReliefReferenceKind>('warehouse');
  readonly formOpen = signal(false);
  readonly lookupOpen = signal(false);
  readonly categories = RELIEF_ITEM_CATEGORIES;
  /** Address, description and category show only once the server takes them (an older server refuses unknown fields). */
  readonly stageB = computed(() => reliefStageB(this.context()?.inventory?.capabilities));
  readonly categoryLabel = categoryLabel;
  readonly listLabel: Record<ReliefReferenceKind, string> = { warehouse: 'Warehouses', item: 'Items', cycle: 'Operations' };
  /** On a list's own page the tray above names it, so the heading counts instead of repeating the name (STYLE.md, Name once). */
  countLine(kind: 'warehouse' | 'item') {
    if (!this.context()) return kind === 'warehouse' ? 'Warehouses' : 'Items'; // not read yet: no "0 warehouses"
    const n = kind === 'warehouse' ? this.shownWarehouses().length : this.items().length,
      removed = kind === 'warehouse' && this.warehouseView() === 'removed' ? 'removed ' : '';
    return n + ' ' + removed + (kind === 'warehouse' ? (n === 1 ? 'warehouse' : 'warehouses') : n === 1 ? 'item' : 'items');
  }
  readonly lookupKind = signal<'warehouse' | 'item'>('warehouse');
  readonly lookupId = signal('');
  readonly found = signal<{ kind: ReliefReferenceKind; record: ReferenceRecord } | null>(null);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  /** The question before a change that can stop packs already approved (R2, 25 Dec 2026); null when none is open. */
  readonly asking = signal<{ name: string; text: string } | null>(null);
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly canManage = computed(
    () => this.canView() && this.actual() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Manage relief catalogue'),
  );
  /** Office names come with the relief context. Super Admin (office_ids null) chooses any office; others only their relief offices. */
  readonly offices = computed<ReliefOfficeOption[]>(() => reliefOfficeChoices(this.context(), this.directory()));
  readonly barangays = computed(() => {
    const allowed = visibleBarangays(this.access.current());
    return allowed === null ? this.barangayList() : this.barangayList().filter((b) => allowed.includes(b.name));
  });
  readonly warehouses = computed(() => this.context()?.inventory?.warehouses ?? []);
  readonly items = computed(() => this.context()?.inventory?.items ?? []);
  /**
   * Remove warehouse (Ella, 22 Dec 2026): the list shows the warehouses in use; a removed (archived) one is under
   * "Removed", shown only while there is one, where it can be brought back. Only an empty warehouse is offered for removal.
   */
  readonly inUseWarehouses = computed(() => this.warehouses().filter(warehouseInUse));
  readonly removedWarehouses = computed(() => this.warehouses().filter((w) => !warehouseInUse(w)));
  readonly view = signal<'in-use' | 'removed'>('in-use');
  /** The view on show: back to the warehouses in use once nothing is removed any more. */
  readonly warehouseView = computed(() => (this.removedWarehouses().length ? this.view() : 'in-use'));
  readonly shownWarehouses = computed(() => (this.warehouseView() === 'removed' ? this.removedWarehouses() : this.inUseWarehouses()));
  /** Whether each warehouse in use still holds stock, once read; one not read yet is not offered for removal. */
  readonly holding = signal<ReadonlyMap<string, boolean>>(new Map());
  /**
   * The Items page with a few items (28 Dec 2026): each is a card that says how much there is and where, read as Inventory
   * reads it. More than six stay a plain list, to find one at a glance.
   */
  readonly fewItems = computed(() => this.only() === 'item' && this.items().length > 0 && this.items().length <= FEW_ITEMS);
  /** Each item's stock on those cards, once read: null when no warehouse has any; an item not read yet is not in it. */
  private readonly itemStocks = signal<ReadonlyMap<string, ItemStock | null>>(new Map());
  readonly stockOf = (id: string) => this.itemStocks().get(id);
  readonly stockReading = computed(() => !!this.context()?.inventory?.capabilities?.['view_inventory'] && !this.holdingError());
  readonly stockPill = STOCK_STATUS;
  readonly placesShown = PLACES_SHOWN;
  /** Receive stock of it: for someone who can receive, once its office has a warehouse in use (goods stay in one office). */
  canReceive(i: ReliefContextInventory['items'][number]) {
    const may = !!this.context()?.inventory?.capabilities?.['receive_stock'] && !this.access.viewingAs();
    return may && i.active && this.inUseWarehouses().some((w) => w.office_id === i.office_id);
  }
  /** When the lists, and the stock behind Remove, were last read (ISO; '' before that), and why not again since. */
  private readonly listsAt = signal('');
  private readonly listsError = signal('');
  private readonly holdingAt = signal('');
  private readonly holdingError = signal('');
  /**
   * P3-7 (26 Dec 2026): Refresh lists said nothing when it failed, so old rows passed for new ones; the same after a save.
   * One message for both readings.
   */
  readonly listsNote = computed(() => {
    if (this.listsError()) return 'The list could not be read again. ' + this.listsError() + shownFrom(this.listsAt());
    if (!this.holdingError()) return '';
    if (this.only() === 'item')
      return this.holdingAt()
        ? 'How much there is of each item could not be read again. ' + this.holdingError() + shownFrom(this.holdingAt())
        : 'How much there is of each item could not be read. ' + this.holdingError();
    return this.holdingAt()
      ? 'Which warehouses still hold stock could not be read again. ' + this.holdingError() + shownFrom(this.holdingAt())
      : 'Which warehouses still hold stock could not be read, so none can be removed yet. ' + this.holdingError();
  });
  readonly removing = signal<WarehouseRow | null>(null);
  protected readonly removeText = REMOVE_WAREHOUSE_TEXT;
  /** Move stock, the way to empty a warehouse, for someone who can move stock. */
  readonly canMoveOut = computed(() => !!this.context()?.inventory?.capabilities?.['transfer_stock'] && !this.access.viewingAs());
  holds(id: string) {
    return this.holding().get(id) === true;
  }
  removable(id: string) {
    return this.holding().get(id) === false;
  }
  /** Staff with an explicit warehouse list cannot use a new warehouse until it is added to their relief access. */
  readonly needsAssignment = computed(() => this.context()?.warehouse_ids !== null);
  readonly formLocked = computed(() => this.writing() || !!this.pending());
  /** The form shows when opened, while editing or unconfirmed, and while it holds entries or a problem. */
  readonly formShown = computed(
    () =>
      this.formOpen() ||
      !!this.editing() ||
      !!this.pending() ||
      this.invalid().length > 0 ||
      JSON.stringify(this.draft()) !== JSON.stringify(blankReferenceDraft()),
  );
  /** What was typed on the form: Cancel and leaving the page ask before it is lost (live run L2.18, 25 Dec 2026). */
  readonly typed = typedWork({
    read: () => ({ form: this.draft() }),
    ask: () => 'This ' + this.kindLabel[this.kind()].toLowerCase() + ' isn’t saved. Discard what you typed?',
  });
  /** L2.18: a problem with the form is said beside its Save button; the rest (a change by someone else) with its own part. */
  readonly besideSave = computed(() => this.formShown() && !this.pending() && !this.existing() && !this.conflictWith());
  /**
   * L2.18: the server takes no change, not even to the unit, to a record whose "Check again by" has passed (422
   * RELIEF_SOURCE_NOT_CURRENT). When the record on the form was due: then the form says so and offers it in one press.
   */
  recheckDue(): string {
    const e = this.editing();
    return e && Date.parse(this.draft().expires_at) <= this.serverClock.now() ? dateTime(this.draft().expires_at) : '';
  }
  /** N3 (25 Dec 2026): due within 60 days. Upkeep sends people here before the day comes, so it can be said early too. */
  recheckSoon(): string {
    const e = this.editing(),
      d = this.draft();
    if (!e || e.kind === 'cycle' || !d.active || checkAgainState(d.expires_at) !== 'soon') return '';
    return 'These details are to be checked again by ' + dateTime(d.expires_at) + '. If they are still right, say so here, then save.';
  }
  /** The person says the details are still right: checked now, and again in a year, as a new record starts. */
  stillRight() {
    if (this.formLocked()) return;
    const now = this.serverClock.now();
    this.draft.update((d) => ({ ...d, checked_at: reliefNowToMinute(0, now), expires_at: reliefNowToMinute(365, now) }));
    this.error.set('');
    this.invalid.update((all) => all.filter((f) => f !== 'checked_at' && f !== 'expires_at'));
  }
  private reveal() {
    if (this.error()) revealAlert(this.host, this.injector);
  }
  count(kind: ReliefReferenceKind) {
    return String(kind === 'warehouse' ? this.inUseWarehouses().length : this.items().length);
  }
  /** New for the list on show. */
  startNew() {
    if (this.formLocked() || this.editing()) return;
    this.choose(this.list());
  }
  closeForm() {
    if (this.formLocked() || !this.typed.leave()) return;
    if (this.editing()) this.cancelEdit();
    else {
      this.draft.set(blankReferenceDraft());
      this.invalid.set([]);
      this.error.set('');
    }
    this.typed.settled();
    this.formOpen.set(false);
  }
  /** The office's short name in a list row: the acronym in brackets if the name has one, else the name. */
  officeShort(id: string) {
    return officeShortName(this.officeLabel(id));
  }

  private epoch = 0;
  private controller: AbortController | null = null;
  private key: { scope: string; payload: string; uuid: string } | null = null;

  constructor() {
    effect(() => {
      JSON.stringify([this.access.signedIn()?.id, this.access.current(), this.access.viewingAs()]);
      this.canManage();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  officeName(o: ReliefOfficeOption) {
    return o.name ?? 'An office with no name recorded';
  }
  /** `aria-invalid` and `aria-describedby` for one field: the error, or the in-use note for a fixed field. */
  bad(f: DraftField) {
    return this.invalid().includes(f) ? 'true' : null;
  }
  described(f: DraftField, help?: string) {
    const ids = [help, this.invalid().includes(f) ? 'ref-error' : '', this.fixed(f) ? 'ref-lock' : ''].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }
  fixed(f: DraftField) {
    return !!this.editing() && !!this.lock()?.fields.includes(f);
  }
  private fail(problem: string, fields: DraftField[] = []) {
    this.error.set(sentence(problem));
    this.invalid.set(fields);
  }
  private reset() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.key = null;
    this.context.set(null);
    this.directory.set(null);
    this.barangayList.set([]);
    this.draft.set(blankReferenceDraft());
    this.editing.set(null);
    this.lock.set(null);
    this.conflictWith.set(null);
    this.invalid.set([]);
    this.pending.set(null);
    this.existing.set(null);
    this.saved.set(null);
    this.found.set(null);
    this.lookupId.set('');
    this.list.set(this.only() ?? 'warehouse');
    this.view.set('in-use');
    this.holding.set(new Map());
    this.itemStocks.set(new Map());
    this.listsAt.set('');
    this.listsError.set('');
    this.holdingAt.set('');
    this.holdingError.set('');
    this.removing.set(null);
    this.asking.set(null);
    this.formOpen.set(false);
    this.lookupOpen.set(false);
    this.busy.set(false);
    this.writing.set(false);
    this.error.set('');
    this.notice.set('');
    if (!this.sample && this.canManage()) void this.load();
  }
  async load() {
    if (this.busy() || this.sample || !this.canManage()) return;
    const epoch = this.epoch,
      signal = this.controller?.signal;
    this.busy.set(true);
    try {
      const [context, barangays] = await Promise.all([this.api.context(signal), this.api.barangays(signal)]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.listsAt.set(new Date().toISOString());
      this.barangayList.set(barangays);
      this.error.set('');
      void this.readHolding(this.newRead());
      // Older servers send no office names: fall back to the canonical office list, and to IDs if that is refused.
      if (!context.offices) {
        try {
          const offices = await this.api.offices(signal);
          if (epoch === this.epoch) this.directory.set(offices);
        } catch {
          if (epoch === this.epoch) this.directory.set(null);
        }
      }
    } catch (e) {
      if (epoch === this.epoch) this.fail(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    const o = this.open();
    if (o && !this.openedOnce && epoch === this.epoch && this.context()) {
      this.openedOnce = true;
      if (o.op === 'new') this.choose(this.only() ?? 'warehouse');
      else await this.edit(this.only() ?? 'warehouse', o.id);
    }
  }
  private listRead = 0;
  /** Says whether a reading of the lists is still the last one: after a save they are read again, and only that answer counts. */
  private newRead(): () => boolean {
    const epoch = this.epoch,
      n = ++this.listRead;
    return () => epoch === this.epoch && n === this.listRead;
  }
  private async readContext() {
    const last = this.newRead();
    this.listsError.set('');
    this.holdingError.set('');
    try {
      const c = await this.api.context(this.controller?.signal);
      if (!last()) return;
      this.context.set(c);
      this.listsAt.set(new Date().toISOString());
    } catch (e) {
      if (!last()) return;
      // Refused: the lists aren't this person's to see any more. Anything else leaves them as they were, and says so.
      if (isRefused(e)) {
        this.context.set(null);
        return this.fail(describeError(e));
      }
      this.listsError.set(describeError(e));
    }
    await this.readHolding(last);
  }
  /**
   * Which warehouses in use still hold stock or, on the Items page, how much there is of each item and where (only while
   * the items are few enough for cards). Never read: no warehouse is offered for removal. What was read before stays when
   * it can't be read again: Remove reads the warehouse's stock once more before it removes anything.
   */
  private async readHolding(last: () => boolean) {
    const inv = this.context()?.inventory,
      cards = this.fewItems();
    if ((this.only() === 'item' && !cards) || !inv?.capabilities?.['view_inventory']) {
      this.itemStocks.set(new Map());
      return this.holding.set(new Map());
    }
    try {
      // A removed warehouse that still holds stock counts too, as in Inventory's table.
      const ids = (cards ? inv.warehouses : inv.warehouses.filter(warehouseInUse)).map((w) => w.id),
        lots = await Promise.all(ids.map((id) => readAllLots(this.stock, id, undefined, this.controller?.signal)));
      if (!last()) return;
      if (cards) {
        const rows = tallyRows(inv.warehouses, lots.flat(), this.serverClock.near());
        this.itemStocks.set(new Map(inv.items.map((i) => [i.id, itemStock(rows, i.id)])));
      } else this.holding.set(new Map(ids.map((id, i) => [id, lots[i]!.some(lotHoldsStock)])));
      this.holdingAt.set(new Date().toISOString());
    } catch (e) {
      if (!last()) return;
      if (isRefused(e)) {
        this.holding.set(new Map());
        this.itemStocks.set(new Map());
        this.holdingAt.set('');
      }
      this.holdingError.set(describeError(e));
    }
  }
  /**
   * Removes a warehouse (archives it) or brings it back: reads its record for the current version and, to remove, its stock
   * again, then sends every other field as it is. Any refusal reads the lists again, so they show what is saved now.
   */
  async setActive(w: WarehouseRow, active: boolean) {
    if (this.sample || !this.canManage() || this.busy() || this.formLocked()) return;
    const epoch = this.epoch,
      signal = this.controller?.signal;
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    this.saved.set(null);
    try {
      const record = await this.api.warehouse(w.id, signal);
      if (epoch !== this.epoch) return;
      if (!active && (await warehouseHoldsStock(this.stock, w.id, signal))) {
        if (epoch !== this.epoch) return;
        this.removing.set(null);
        this.fail(HOLDS_STOCK_TEXT);
      } else {
        await this.api.editWarehouse(w.id, warehouseActiveEdit(record, active));
        if (epoch !== this.epoch) return;
        this.removing.set(null);
        this.notice.set(
          active
            ? 'Brought back ' + record.name + '. It shows in Inventory and the pick-lists again.'
            : 'Removed ' + record.name + '. It no longer shows in Inventory or the pick-lists. You can bring it back under Removed.',
        );
        this.toasts.success(record.name + (active ? ' is back in use.' : ' is removed. You can bring it back under Removed.'));
      }
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.removing.set(null);
      this.fail(warehouseActiveError(e));
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
    if (epoch === this.epoch) await this.guarded(() => this.readContext());
  }
  async refreshLists() {
    if (this.busy() || this.writing()) return;
    await this.guarded(() => this.readContext());
  }
  private async guarded(work: () => Promise<void>) {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      await work();
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  choose(kind: ReliefReferenceKind) {
    if (this.formLocked() || this.editing()) return;
    this.kind.set(kind);
    this.list.set(kind);
    this.formOpen.set(true);
    this.error.set('');
    this.notice.set('');
    this.invalid.set([]);
    this.fillCommon();
  }
  /**
   * Owner (17 Dec 2026, "bakit kailangan ko pa magfill up kung saan saan nang paulit ulit"): a new warehouse or item
   * starts filled in where it can: the office when there is one to choose, where the details come from (this person,
   * in the portal), checked now, and check again in a year. All stay editable.
   */
  private fillCommon() {
    const offices = this.offices(),
      office = offices.length === 1 ? offices[0]!.id : '',
      name = this.access.signedIn()?.name || this.access.current().name,
      now = this.serverClock.now();
    this.draft.update((d) => ({
      ...d,
      office_id: d.office_id || office,
      source: d.source || 'Entered in the admin portal by ' + name,
      checked_at: d.checked_at || reliefNowToMinute(0, now),
      expires_at: d.expires_at || reliefNowToMinute(365, now),
    }));
    this.typed.settled();
  }
  set<K extends DraftField>(key: K, value: ReferenceDraft[K]) {
    if (this.formLocked() || this.fixed(key)) return;
    this.draft.update((d) => ({ ...d, [key]: value }));
    this.error.set('');
    this.invalid.set(this.invalid().filter((f) => f !== key));
  }
  time(key: 'checked_at' | 'expires_at' | 'opens_at' | 'closes_at', value: string) {
    this.set(key, reliefTimeFromPHT(value));
  }
  /** One UUID per target and body. A retry of the same command reuses it; a changed body or version gets a new one. */
  private uuidFor(scope: string, data: ReferenceData) {
    const payload = JSON.stringify(data);
    if (this.key?.scope === scope && this.key.payload === payload) return this.key.uuid;
    const id = crypto.randomUUID();
    this.key = { scope, payload, uuid: id };
    return id;
  }
  private send(p: ReferencePending): Promise<ReferenceRecord> {
    const b = p.body as never;
    if (p.op === 'edit')
      return p.kind === 'warehouse'
        ? this.api.editWarehouse(p.id, b)
        : p.kind === 'item'
          ? this.api.editItem(p.id, b)
          : this.api.editCycle(p.id, b);
    return p.kind === 'warehouse' ? this.api.createWarehouse(b) : p.kind === 'item' ? this.api.createItem(b) : this.api.createCycle(b);
  }
  private read(kind: ReliefReferenceKind, id: string, signal?: AbortSignal): Promise<ReferenceRecord> {
    return kind === 'warehouse' ? this.api.warehouse(id, signal) : kind === 'item' ? this.api.item(id, signal) : this.api.cycle(id, signal);
  }

  /**
   * Whether this change can stop packs already approved: a real change to an item in use. An item out of use has its packs
   * refused already, so saving it can only help.
   */
  private stopsPacks(e: { kind: ReliefReferenceKind; record: ReferenceRecord }, data: ReferenceData): boolean {
    const r = e.record;
    return e.kind === 'item' && r.active && !referenceMatches(r, r.id, data);
  }
  /**
   * Saves the form: a create, or an edit of the record being edited at its last-read version. A change that can stop packs
   * already approved is asked about first; `sure` is the answer.
   */
  async save(sure = false) {
    if (this.sample || !this.canManage() || this.busy() || this.formLocked()) return;
    this.asking.set(null);
    const kind = this.kind(),
      editing = this.editing(),
      checked = referenceData(kind, this.draft(), this.serverClock.now(), editing?.record);
    if ('problem' in checked) {
      const due = checked.fields.includes('expires_at') && this.recheckDue();
      this.fail(
        due
          ? 'These details were to be checked again by ' +
              due +
              '. If they are still right, press “Still right today”, then save. Nothing was sent.'
          : join(checked.problem, 'Nothing was sent'),
        checked.fields,
      );
      this.reveal();
      return;
    }
    this.invalid.set([]);
    if (editing && !sure && this.stopsPacks(editing, checked.data))
      return this.asking.set({ name: editing.record.name, text: this.draft().active ? itemChangeText.edit : itemChangeText.off });
    if (editing) {
      const version = editing.record.version,
        id = editing.record.id;
      await this.dispatch({
        kind,
        op: 'edit',
        id,
        body: {
          client_uuid: this.uuidFor('edit:' + kind + ':' + id + ':' + version, checked.data),
          expected_version: version,
          data: checked.data,
        },
      });
    } else {
      const client_uuid = this.uuidFor('create:' + kind, checked.data);
      await this.dispatch({ kind, op: 'create', id: client_uuid, body: { client_uuid, data: checked.data } });
    }
    this.reveal();
  }
  /** Kept for callers of the create-only panel. */
  create() {
    return this.save();
  }
  /** Sends exactly the retained command again (same UUID, same body). */
  async resend() {
    const p = this.pending();
    if (p && this.canManage() && !this.busy() && !this.writing()) await this.dispatch(p);
    this.reveal();
  }
  private async dispatch(p: ReferencePending) {
    const epoch = this.epoch;
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    this.saved.set(null);
    this.existing.set(null);
    try {
      const record = await this.send(p);
      if (epoch !== this.epoch) return;
      if (!referenceMatches(record, p.id, p.body.data)) {
        this.pending.set(p);
        this.fail('The saved record does not match what was sent. Check the saved record before sending anything else.');
        return;
      }
      this.accept(p, record);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (p.op === 'create' && alreadyExists(e)) {
        const current = e instanceof ApiError ? detail<ReferenceRecord>(e, 'current') : undefined;
        this.pending.set(p);
        if (!current) {
          this.writing.set(false);
          await this.confirm();
          return;
        }
        if (referenceMatches(current, p.id, p.body.data)) {
          this.accept(p, current);
          return;
        }
        this.existing.set(current);
        this.fail('A different record already uses this reference. Compare it below; set your entry aside to start again.');
        return;
      }
      if (p.op === 'edit' && is(e, 409, 'VERSION_CONFLICT')) {
        this.pending.set(null);
        this.key = null;
        this.writing.set(false);
        await this.reloadAfterConflict(p);
        return;
      }
      const lock = p.op === 'edit' ? referenceLock(e) : null;
      if (lock && p.op === 'edit') {
        this.applyLock(p.kind, lock);
        return;
      }
      if (uncertain(e)) {
        this.pending.set(p);
        this.fail(
          join(
            describeError(e),
            'The ' + (p.op === 'edit' ? 'change' : 'record') + ' may or may not have been saved',
            'Check it before sending again',
          ),
        );
        return;
      }
      // A definite refusal saved nothing: keep the entries and use a new UUID next time.
      this.pending.set(null);
      this.key = null;
      const r = referenceError(e);
      this.fail(join(r.problem, 'Nothing was saved', 'Your entries are kept'), r.fields);
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  /** In use: put the fixed fields back to their saved values and keep them fixed, keep every other change. */
  private applyLock(kind: ReliefReferenceKind, lock: ReferenceLock) {
    const editing = this.editing();
    this.pending.set(null);
    this.key = null;
    if (editing) {
      const saved = referenceDraftOf(kind, editing.record);
      this.draft.update((d) => {
        const next = { ...d };
        for (const f of lock.fields) (next as Record<string, unknown>)[f] = saved[f];
        return next;
      });
    }
    this.lock.set(lock);
    this.fail(join(lockMessage(kind, lock), 'Nothing was saved'));
    this.invalid.set([]);
  }
  /** Stale version: read the current record, keep the user's changes, and show what changed on the server. */
  private async reloadAfterConflict(p: ReferencePending) {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const current = await this.read(p.kind, p.id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.editing.set({ kind: p.kind, record: current });
      this.conflictWith.set(current);
      this.fail(
        'Someone else saved this ' +
          referenceKindLabel[p.kind].toLowerCase() +
          ' (now version ' +
          current.version +
          ') while you were editing. Your changes are kept. Check them against the current values below, then save again.',
      );
    } catch (e) {
      if (epoch === this.epoch)
        this.fail(join('This record was changed elsewhere and could not be reloaded', describeError(e), 'Your changes are kept'));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private accept(p: ReferencePending, record: ReferenceRecord) {
    const kind = p.kind;
    this.pending.set(null);
    this.existing.set(null);
    this.key = null;
    this.saved.set({ kind, record });
    this.formOpen.set(false);
    this.draft.set(blankReferenceDraft());
    this.typed.settled();
    this.editing.set(null);
    this.lock.set(null);
    this.conflictWith.set(null);
    this.invalid.set([]);
    this.error.set('');
    // End-to-end run (22 Dec 2026): staff need no version number, only that it was saved.
    this.toasts.success(referenceKindLabel[kind] + ' saved.');
    this.notice.set(
      join(
        referenceKindLabel[kind] + ' saved',
        kind === 'warehouse' && p.op === 'create' && this.needsAssignment()
          ? 'Ask a Super Admin to add it to your relief access before you use it for stock'
          : '',
      ),
    );
    this.changed.emit({
      kind,
      id: record.id,
      needsAssignment: kind === 'warehouse' && p.op === 'create' && this.needsAssignment(),
    });
    void this.readContext();
  }
  /**
   * Reads the retained target back. A create found with the same data, or an edit whose data is now saved: it worked.
   * A create not found, or an edit still at the version it was sent against: it did not, and resending is safe.
   */
  async confirm() {
    const p = this.pending();
    if (!p || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const record = await this.read(p.kind, p.id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      if (referenceMatches(record, p.id, p.body.data)) {
        this.accept(p, record);
        return;
      }
      if (p.op === 'edit' && record.version === p.body.expected_version) {
        this.notice.set('Not saved yet. Sending again uses the same reference, so it cannot apply twice.');
        return;
      }
      if (p.op === 'edit') {
        this.pending.set(null);
        this.key = null;
        this.busy.set(false);
        await this.reloadAfterConflict(p);
        return;
      }
      this.existing.set(record);
      this.fail('A different record already uses this reference. Compare it below; set your entry aside to start again.');
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (p.op === 'create' && is(e, 404))
        this.notice.set('Not saved yet. Sending again uses the same reference, so it cannot make a second record.');
      else if (is(e, 403))
        this.fail(join(describeError(e), 'The record may exist outside your relief access; ask a Super Admin to check it'));
      else this.fail(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Drops the retained command without sending it. The entries stay for review. */
  discard() {
    if (this.writing() || this.busy()) return;
    this.pending.set(null);
    this.existing.set(null);
    this.key = null;
    this.error.set('');
    this.invalid.set([]);
    this.notice.set('We couldn’t confirm your last change. Check the list before saving it again.');
  }

  /** Opens a record for editing from its current server copy. */
  async edit(kind: ReliefReferenceKind, id: string) {
    if (this.sample || !this.canManage() || this.busy() || this.formLocked()) return;
    // A8 (25 Dec 2026): Edit on another row replaces the open form, so it asks first, as Cancel does.
    if (!this.typed.leave()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const record = await this.read(kind, id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.key = null;
      this.kind.set(kind);
      this.list.set(kind);
      this.editing.set({ kind, record });
      this.draft.set(referenceDraftOf(kind, record));
      this.typed.settled();
      this.lock.set(null);
      this.conflictWith.set(null);
      this.invalid.set([]);
      this.saved.set(null);
      this.notice.set(
        'Editing ' +
          referenceKindLabel[kind].toLowerCase() +
          ' "' +
          record.name +
          '". Update "Details checked" if you checked the details again.',
      );
      // The form opens under the list, off a phone's screen (look check, 25 Dec 2026).
      revealPart(this.host, this.injector, 'form.sub legend');
    } catch (e) {
      if (epoch === this.epoch) this.fail(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  cancelEdit() {
    if (this.formLocked()) return;
    this.editing.set(null);
    this.lock.set(null);
    this.conflictWith.set(null);
    this.invalid.set([]);
    this.key = null;
    this.draft.set(blankReferenceDraft());
    this.error.set('');
    this.notice.set('');
  }
  /** Server values that differ from the user's kept changes, after a stale-version conflict. */
  readonly conflictRows = computed(() => {
    const current = this.conflictWith(),
      editing = this.editing();
    if (!current || !editing) return [];
    const server = referenceDraftOf(editing.kind, current),
      mine = this.draft();
    return (Object.keys(server) as DraftField[])
      .filter((f) => String(server[f]) !== String(mine[f]))
      .map((f) => ({ field: referenceFieldLabel[f], server: this.show(f, server[f]), mine: this.show(f, mine[f]) }));
  });
  private show(f: DraftField, v: string | boolean) {
    if (typeof v === 'boolean') return v ? 'Active' : 'Inactive';
    if (f === 'office_id') return this.officeLabel(v);
    if (f === 'barangay_id') return this.barangayName(v);
    if (f === 'category') return v ? (categoryLabel[v as ReliefItemCategory] ?? v) : '(empty)';
    if (['opens_at', 'closes_at', 'checked_at', 'expires_at'].includes(f)) return dateTime(v);
    return v || '(empty)';
  }
  async lookup() {
    const kind = this.lookupKind(),
      id = this.lookupId().trim();
    if (this.busy() || this.writing() || this.sample || !this.canManage()) return;
    if (!uuid.test(id)) {
      this.fail('Enter a full record ID.');
      return;
    }
    const epoch = this.epoch;
    this.busy.set(true);
    this.found.set(null);
    this.error.set('');
    try {
      const record = await this.read(kind, id, this.controller?.signal);
      if (epoch === this.epoch) this.found.set({ kind, record });
    } catch (e) {
      if (epoch === this.epoch) this.fail(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  asWarehouse(r: ReferenceRecord) {
    return r as ReliefWarehouse;
  }
  asItem(r: ReferenceRecord) {
    return r as ReliefItem;
  }
  barangayName(id: string) {
    return this.barangayList().find((b) => b.id === id)?.name ?? 'A barangay not in the list';
  }
  officeLabel(id: string) {
    const o =
      this.offices().find((o) => o.id === id) ??
      this.context()?.offices?.find((o) => o.id === id) ??
      this.directory()?.find((o) => o.id === id);
    return o ? this.officeName(o) : 'An office not in the office list';
  }
}
