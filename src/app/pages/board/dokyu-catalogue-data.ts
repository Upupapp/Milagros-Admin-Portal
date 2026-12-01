import { DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ApiClient, describeError } from '../../core/api-client';
import { sampleOnce } from '../../core/services-api';
import type { CatalogService } from '../live/dokyu-catalogue-reference';

/**
 * FE-01: the published Dokyu catalogue (`GET /catalog?kind=dokyu`, public, the same one the app shows residents) for the
 * Requirements & forms and Fees boards, sorted by name, with the service the address names (`?service=<key>`, from the
 * Services catalogue's shortcuts) picked first. Call from a component's injection context.
 */
export function dokyuCatalogue() {
  const api = inject(ApiClient);
  const items = signal<CatalogService[]>([]);
  const loading = signal(false);
  const error = signal('');
  const selected = signal(inject(ActivatedRoute).snapshot?.queryParamMap?.get('service') ?? '');
  let abort: AbortController | null = null;
  inject(DestroyRef).onDestroy(() => abort?.abort());

  async function load() {
    abort?.abort();
    const mine = (abort = new AbortController());
    loading.set(true);
    error.set('');
    try {
      // A 304 (the browser's cached copy is current) comes back empty: keep what is shown.
      const r = await api.get<{ dokyu: CatalogService[] } | undefined>('/catalog', {
        query: { kind: 'dokyu' },
        anonymous: true,
        signal: mine.signal,
      });
      if (r?.dokyu)
        items.set(
          r.dokyu.map((s) => ({ ...s, fee: sampleOnce(s.fee), days: sampleOnce(s.days) })).sort((a, b) => a.name.localeCompare(b.name)),
        );
    } catch (e) {
      if (mine.signal.aborted) return;
      items.set([]);
      error.set(describeError(e));
    } finally {
      if (!mine.signal.aborted) loading.set(false);
    }
  }
  void load();
  return { items, loading, error, selected, load };
}

/** "Free", or the catalogue's fee words. */
export function feeText(s: CatalogService): string {
  return s.payment?.required ? s.fee || 'Assessed by the office' : 'Free';
}
