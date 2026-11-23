/** SOURCE-ONLY additive receipt/accountability correction to B2 R1, not implementation authorization. */
import type {
  B2Reservation as Reservation1,
  B2Context as Context1,
  B2Original as Original1,
  B2History as History1,
} from './relief-physical-types';
import type { OwnTracking } from './relief-operations-types';
export type {
  B2Kind,
  B2Balance,
  B2Lot,
  B2Release,
  B2Delivery,
  B2Recipient,
  B2Receipt,
  B2Variance,
  B2StockOptions,
  B2Reserve,
  B2Cancel,
  B2Expire,
  B2ReleaseBody,
  B2Deliver,
  B2Receive,
  B2ResolveVariance,
  B2StockEffect,
  B2Rejection,
} from './relief-physical-types';

/** R4: only an actual successful expiry emits this safe citizen history event. */
export type B2OwnHistoryKind = OwnTracking['history'][number]['kind'] | 'reservation_expired';
export type B2OwnTracking = Omit<OwnTracking, 'history'> & {
  history: (Omit<OwnTracking['history'][number], 'kind'> & { kind: B2OwnHistoryKind })[];
};
type Actor = { user_id: string; person_id: string };
export type B2Cancellation = {
  id: string;
  version: number;
  actor: Actor;
  reason: string;
  citizen_reason: string;
  reservation_id: string | null;
  recorded_at: string;
};
export type B2Reservation = Reservation1 & {
  created_source: string;
  created_by: Actor;
  closure: {
    kind: 'cancel' | 'expire' | 'release';
    actor: Actor;
    source: string | null;
    reason: string | null;
    recorded_at: string;
  } | null;
};
export type B2Context = Omit<Context1, 'reservation'> & { reservation: B2Reservation | null; cancellation: B2Cancellation | null };
export type B2Original = Omit<Original1, 'reservation'> & {
  reservation: B2Reservation | null;
  cancellation: B2Cancellation | null;
  request_hash: string;
};
export type B2Outcome = { original: B2Original; current: B2Context };
export type B2History = Omit<History1, 'items'> & { items: (Omit<History1['items'][number], 'original'> & { original: B2Original })[] };
