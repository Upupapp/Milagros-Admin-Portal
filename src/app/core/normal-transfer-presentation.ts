import type { Current, ExistingTransferSelection, Options, Phase, TransferState } from './normal-transfer-types';
import { canonicalCheckoutJSON } from './normal-checkout-model';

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

export function transferStateText(state: TransferState): string {
  switch (state) {
    case 'reserved':
      return 'Destination reserved; people remain recorded at the source.';
    case 'in_transit':
      return 'Departure recorded; destination receipt is pending.';
    case 'received':
      return 'Receipt recorded at the destination.';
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
