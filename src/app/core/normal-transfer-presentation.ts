import type { Current, ExistingTransferSelection, Options, Phase, Reason, TransferState } from './normal-transfer-types';
import { canonicalCheckoutJSON } from './normal-checkout-model';
import { ApiError } from './api-client';

export interface TransferMemberChoice {
  id: string;
  name: string;
  isHead: boolean;
  selected: boolean;
  eligible: boolean;
  state: 'unrecorded' | 'present' | 'in_transit' | 'departed';
  reason: string;
}

/** Local form guidance only. A checked box never grants server transfer authority. */
export function transferMemberChoices(current: Current, selectedIds: readonly string[]): TransferMemberChoice[] {
  const selected = new Set(selectedIds);
  const stays = current.aggregate.state.stays;
  const source = stays.find((stay) => selected.has(stay.member_id) && stay.state === 'present')?.placement;
  return current.display.members.map((member) => {
    const stay = stays.find((candidate) => candidate.member_id === member.member_id);
    const locked = current.aggregate.state.transfers.some(
      (transfer) => (transfer.state === 'reserved' || transfer.state === 'in_transit') && transfer.member_ids.includes(member.member_id),
    );
    const sameRoom =
      !source || (!!stay?.placement && stay.placement.centre_id === source.centre_id && stay.placement.room_id === source.room_id);
    const eligible = stay?.state === 'present' && !!stay.placement && !locked && sameRoom;
    return {
      id: member.member_id,
      name: member.name,
      isHead: member.is_head,
      selected: selected.has(member.member_id),
      eligible,
      state: stay?.state ?? 'unrecorded',
      reason: locked
        ? 'Already part of an active transfer'
        : !stay || stay.state !== 'present' || !stay.placement
          ? 'Not currently recorded present'
          : !sameRoom
            ? 'Choose people from one recorded source room'
            : '',
    };
  });
}

/**
 * `reads`: 'arriving' for the Receiving inbox, which the staff of the new center read; else the names of the two centers, on
 * the page that both read (a fresh reader, 29 Dec 2026: the inbox told the new center's staff to call themselves).
 */
export function transferStateText(state: TransferState, reads: 'arriving' | { from: string; to: string }): string {
  const here = reads === 'arriving';
  switch (state) {
    case 'reserved':
      return here
        ? 'A place here is kept for them. They count at the other center until they leave it.'
        : `A place is kept for them at ${reads.to}. They count at ${reads.from} until they leave.`;
    case 'in_transit':
      return here
        ? 'They are on their way here. Record their arrival when they come in.'
        : `They have left ${reads.from}. The staff at ${reads.to} write down the arrival next, in their Receiving inbox. Call them if it takes long.`;
    case 'received':
      return here ? 'They arrived here.' : `They arrived at ${reads.to}.`;
    case 'cancelled':
      return 'Reservation cancelled. This cancellation recorded no departure.';
  }
}

export function physicalStageText(phase: 'depart' | 'receive'): string {
  return phase === 'depart' ? 'Confirm physical departure' : 'Confirm physical receipt';
}

export function counterText(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Unknown' : String(value);
}

/** Check completeness and exact server bindings before presenting a commit review. */
export function selectionMatchesOptions(options: Options, selection: ExistingTransferSelection, phase: Phase, current: Current): boolean {
  if (
    options.contract !== 'S06-TRANSFER-1' ||
    options.phase !== phase ||
    selection.phase !== phase ||
    !options.counters_complete ||
    options.authority.status !== 'available' ||
    !current.counters_complete ||
    selection.aggregate_id !== options.aggregate_id ||
    selection.aggregate_version !== options.aggregate_version ||
    current.aggregate.id !== options.aggregate_id ||
    current.aggregate.version !== options.aggregate_version ||
    selection.source.centre_id === selection.destination.centre_id ||
    selection.member_ids.length < 1 ||
    selection.member_ids.length > 31 ||
    new Set(selection.member_ids).size !== selection.member_ids.length ||
    JSON.stringify(selection.member_ids) !== JSON.stringify(options.member_ids)
  )
    return false;
  if (
    !/^[a-f0-9]{64}$/.test(selection.identity_fingerprint) ||
    !/^[a-f0-9]{64}$/.test(selection.stay_fingerprint) ||
    !Number.isSafeInteger(selection.needs_revision) ||
    selection.needs_revision < 0 ||
    selection.member_ids.some((id, index) => index > 0 && id <= selection.member_ids[index - 1])
  )
    return false;

  if (
    (phase === 'reserve' || phase === 'receive') &&
    (!selection.destination_authority || selection.destination.label_source !== 'current_lookup')
  )
    return false;
  if ((phase === 'depart' || phase === 'cancel') && selection.destination_authority !== null) return false;
  if (phase === 'reserve' && (selection.transfer_id !== null || selection.transfer_state !== null)) return false;
  if (phase === 'receive' && selection.transfer_state !== 'in_transit') return false;
  if ((phase === 'depart' || phase === 'cancel') && selection.transfer_state !== 'reserved') return false;

  if (
    selection.family_id !== current.aggregate.family_id ||
    selection.source.readonly !== true ||
    !selection.source.centre_label?.trim() ||
    !selection.source.room_label?.trim() ||
    !selection.destination.centre_label?.trim() ||
    !selection.destination.room_label?.trim()
  )
    return false;
  if (phase === 'reserve') {
    if (
      selection.member_ids.some(
        (id) => !transferMemberChoices(current, selection.member_ids).some((member) => member.id === id && member.eligible),
      )
    )
      return false;
    if (
      selection.member_ids.some((id) => {
        const stay = current.aggregate.state.stays.find((item) => item.member_id === id);
        return stay?.placement?.centre_id !== selection.source.centre_id || stay.placement.room_id !== selection.source.room_id;
      })
    )
      return false;
  } else {
    const transfer = current.aggregate.state.transfers.find((item) => item.id === selection.transfer_id);
    if (
      !transfer ||
      transfer.state !== selection.transfer_state ||
      JSON.stringify(transfer.member_ids) !== JSON.stringify(selection.member_ids) ||
      transfer.source.centre_id !== selection.source.centre_id ||
      transfer.source.room_id !== selection.source.room_id ||
      transfer.destination.centre_id !== selection.destination.centre_id ||
      transfer.destination.room_id !== selection.destination.room_id
    )
      return false;
  }
  if (selection.destination_authority) {
    const authority = selection.destination_authority,
      binding = selection.sources.find((item) => item.centre_id === selection.destination.centre_id);
    if (
      !binding ||
      authority.centre_id !== binding.centre_id ||
      authority.counter_id !== binding.counter_id ||
      authority.counter_version !== binding.counter_version ||
      authority.population_hash !== binding.population_hash ||
      authority.opening_generation !== binding.opening_generation
    )
      return false;
  }

  const bindings = selection.sources;
  const affected = new Set([selection.source.centre_id, selection.destination.centre_id]);
  const alreadyAffected = new Set<string>();
  for (const stay of current.aggregate.state.stays)
    if (stay.placement) {
      affected.add(stay.placement.centre_id);
      alreadyAffected.add(stay.placement.centre_id);
    }
  for (const transfer of current.aggregate.state.transfers)
    if (transfer.state === 'reserved' || transfer.state === 'in_transit') {
      affected.add(transfer.source.centre_id);
      affected.add(transfer.destination.centre_id);
      alreadyAffected.add(transfer.source.centre_id);
      alreadyAffected.add(transfer.destination.centre_id);
    }
  if (
    !bindings.length ||
    bindings.length > 100 ||
    new Set(bindings.map((binding) => binding.centre_id)).size !== bindings.length ||
    bindings.length !== affected.size ||
    bindings.some((binding) => !affected.has(binding.centre_id)) ||
    options.counter_reads.some((read) => !bindings.some((binding) => binding.centre_id === read.centre_id)) ||
    options.counters.length !== options.counter_reads.length
  )
    return false;
  return bindings.every((binding) => {
    const read = options.counter_reads.find((candidate) => candidate.centre_id === binding.centre_id);
    const result = options.counters.find((candidate) => candidate.centre_id === binding.centre_id);
    const currentRead = current.counter_reads.find((candidate) => candidate.centre_id === binding.centre_id);
    // Current covers the family's existing references. Options additionally binds a newly chosen destination.
    const currentMatches =
      !alreadyAffected.has(binding.centre_id) ||
      (currentRead?.status === 'current' &&
        currentRead.binding.counter_id === binding.counter_id &&
        currentRead.binding.opening_generation === binding.opening_generation &&
        currentRead.binding.counter_version === binding.counter_version &&
        currentRead.binding.population_hash === binding.population_hash);
    if (!read) {
      // Reserve options' CounterView covers existing family references. Each candidate's exact
      // positive admission binding and scoped displayed counts cover its additional destination.
      if (
        phase !== 'reserve' ||
        alreadyAffected.has(binding.centre_id) ||
        binding.centre_id !== selection.destination.centre_id ||
        !currentMatches
      )
        return false;
      const centre = options.items.find((item) => item.centre_id === binding.centre_id),
        room = centre?.rooms.find((item) => item.room_id === selection.destination.room_id),
        counts = centre?.counts,
        roomCounts = counts?.rooms.find((item) => item.room_id === selection.destination.room_id);
      return (
        !!centre?.available &&
        !!room?.available &&
        !!room.selection &&
        !!counts &&
        !!roomCounts &&
        canonicalCheckoutJSON(room.selection) === canonicalCheckoutJSON(selection) &&
        ['present', 'present_families', 'reserved', 'reserved_families'].every((key) => {
          const name = key as 'present' | 'present_families' | 'reserved' | 'reserved_families';
          return (
            Number.isSafeInteger(counts[name]) &&
            counts[name] >= 0 &&
            Number.isSafeInteger(roomCounts[name]) &&
            roomCounts[name] >= 0 &&
            room[name] === roomCounts[name]
          );
        })
      );
    }
    return (
      read?.status === 'current' &&
      currentMatches &&
      !!result &&
      read.binding.counter_id === binding.counter_id &&
      read.binding.opening_generation === binding.opening_generation &&
      read.binding.counter_version === binding.counter_version &&
      read.binding.population_hash === binding.population_hash &&
      result.opening_generation === binding.opening_generation &&
      result.counter_version === binding.counter_version
    );
  });
}

/** Where receiving centers are given: on the person's own page, tab Offices, part Evacuees (B17, 26 Dec 2026). */
export const RECEIVING_CENTRES_WHERE =
  'The Super Admin gives receiving centers on your page: Access control › Admin users › your name › Offices › Evacuees.';

/**
 * Said at the choice of a destination, and again before the departure, to someone who can't record the arrival there (practice
 * run, 26 Dec 2026: a desk read it only once the family had left, and then they stood in no center until somebody else was
 * found). `mayReceive`: their access has “Receive evacuation”, so only the center is missing.
 */
export const arrivalByOthersText = (centre: string, mayReceive: boolean): string =>
  `You can’t record their arrival at ${centre}: ` +
  (mayReceive ? 'it isn’t among your receiving centers.' : 'that needs “Receive evacuation” in your access.') +
  ' Before they leave, make sure someone who receives families there will record it. Nobody yet? ' +
  (mayReceive ? RECEIVING_CENTRES_WHERE : 'Ask the Super Admin.');

/**
 * A transfer reason in staff words. The server's `detail` is kept where it is already plain; office wording is replaced
 * (live test D5.6, 24 Dec 2026: "Destination receipt: Current explicit receiving-center assignment required").
 */
export function transferReasonText(reason: Pick<Reason, 'code' | 'detail'>): string {
  const detail = reason.detail ?? '';
  switch (reason.code) {
    case 'RECEIVING_ASSIGNMENT_REQUIRED':
      return 'Only staff who have this center among their receiving centers can record arrivals here. ' + RECEIVING_CENTRES_WHERE;
    case 'PERMISSION_REQUIRED':
      if (/^Receive evacuation\b/.test(detail))
        return (
          'Recording the arrival needs “Receive evacuation” in your access and this center among your receiving centers. ' +
          RECEIVING_CENTRES_WHERE
        );
      if (/^Manage evacuation\b/.test(detail))
        return 'This needs “Manage evacuation” in your access. Ask the Super Admin to add it to your role.';
      return detail;
    case 'ACTUAL_ACTOR_REQUIRED':
      return 'Sign in as yourself to do this. It can’t be done while viewing the portal as someone else.';
    case 'SCOPE_REQUIRED':
      return 'This family or center is outside the barangays and offices you work on.';
    case 'POPULATION_RECONCILIATION_REQUIRED':
      return 'The family’s placement records don’t match yet. Ask an administrator to check them, then refresh.';
    case 'IDENTITY_CHANGED':
      return 'The family’s members or needs changed. Refresh and choose again.';
    case 'TRANSFER_STATE_CHANGED':
      return 'This transfer changed. Refresh and review it again.';
    case 'DRAFT_CHANGED':
      return 'The saved draft changed. Save this draft again.';
    case 'CONFIRMATION_REQUIRED':
      return 'Record the in-person check first.';
    case 'CONFIRMATION_EXPIRED':
      return 'The in-person check has expired. Check the group again.';
    case 'COUNTER_CHANGED':
      return 'The center’s counts changed just now. Refresh and try again.';
    case 'DEPENDENCY_UNAVAILABLE':
      return 'Some center details can’t be read right now. Try again in a moment.';
    case 'SUPPORT_UNAVAILABLE':
      return 'The destination room can’t give the help these people need.';
    case 'DESTINATION_UNAVAILABLE':
      if (/^Current approved destination/.test(detail)) return 'Choose a room in use at a center whose readiness is approved.';
      if (/^Destination authority changed/.test(detail)) return 'The destination changed just now. Refresh and choose again.';
      return detail;
    default:
      return detail;
  }
}

/**
 * A refusal for missing access, naming what is missing (live test D5.9, 24 Dec 2026: the receiving inbox said only
 * "Your access does not include this action."). The server names the action in the 403's details; when it doesn't,
 * `needed` lists the actions the page itself needs, and `held` says which of them the person has.
 */
export function missingAccessText(
  error: unknown,
  needed: readonly string[] = [],
  held: (action: string) => boolean = () => true,
): string | null {
  if (!(error instanceof ApiError) || error.code !== 'MISSING_ACTION') return null;
  const d = error.details && typeof error.details === 'object' ? (error.details as { action?: unknown; item?: unknown }) : {};
  const item = typeof d.item === 'string' && d.item.trim() ? d.item.trim() : 'Evacuee monitoring';
  const named = typeof d.action === 'string' && d.action.trim() ? [d.action.trim()] : needed.filter((a) => !held(a));
  if (!named.length) return null;
  const list = named.map((a) => '“' + a + '”');
  const words = list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list.at(-1) : list[0];
  return 'This needs ' + words + ' in your ' + item + ' access. Ask the Super Admin to add it to your role.';
}
