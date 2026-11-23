import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { NORMAL_TRANSFER_CONTRACT } from './normal-transfer-types';
import type * as Transfer from './normal-transfer-types';

/** Coordinated fixture proposal; backend readiness is a separate delivery gate. */
@Injectable({ providedIn: 'root' })
export class NormalTransferApi {
  private readonly client = inject(ApiClient);
  private readonly root = '/staff/normal-transfer';

  context(signal?: AbortSignal) {
    return this.client.get<Transfer.Context>(this.root + '/context', { query: { contract: NORMAL_TRANSFER_CONTRACT }, signal });
  }

  current(aggregateId: string, signal?: AbortSignal) {
    return this.client.get<Transfer.Current>(this.root + '/families/' + encodeURIComponent(aggregateId), {
      query: { contract: NORMAL_TRANSFER_CONTRACT },
      signal,
    });
  }

  options(aggregateId: string, query: Transfer.OptionsQuery, signal?: AbortSignal) {
    return this.client.get<Transfer.Options>(this.root + '/families/' + encodeURIComponent(aggregateId) + '/options', {
      query: { ...query },
      signal,
    });
  }

  inbox(query: Transfer.InboxQuery, signal?: AbortSignal) {
    return this.client.get<Transfer.Inbox>(this.root + '/receiving-inbox', { query: { ...query }, signal });
  }

  reserve(body: Transfer.ReserveBody, dispatchGuard?: () => boolean) {
    return this.mutate('/reservations', body, dispatchGuard);
  }
  draft(body: Transfer.DraftBody, dispatchGuard?: () => boolean) {
    return this.mutate('/drafts', body, dispatchGuard);
  }
  confirm(body: Transfer.ConfirmBody, dispatchGuard?: () => boolean) {
    return this.mutate('/confirmations', body, dispatchGuard);
  }
  depart(body: Transfer.DepartBody, dispatchGuard?: () => boolean) {
    return this.mutate('/departures', body, dispatchGuard);
  }
  receive(body: Transfer.ReceiveBody, dispatchGuard?: () => boolean) {
    return this.mutate('/receipts', body, dispatchGuard);
  }
  cancel(body: Transfer.CancelBody, dispatchGuard?: () => boolean) {
    return this.mutate('/cancellations', body, dispatchGuard);
  }

  receipt(uuid: string, signal?: AbortSignal) {
    return this.client.get<Transfer.Outcome>(this.root + '/commands/' + encodeURIComponent(uuid), {
      query: { contract: NORMAL_TRANSFER_CONTRACT },
      signal,
    });
  }

  private mutate(
    path: string,
    body: Transfer.ReserveBody | Transfer.DraftBody | Transfer.ConfirmBody | Transfer.PhysicalBody | Transfer.CancelBody,
    dispatchGuard?: () => boolean,
  ) {
    // An expired login cannot silently redispatch a physical or reservation command.
    return this.client.post<Transfer.Outcome>(this.root + path, body, { retryUnauthorized: false, dispatchGuard });
  }
}
