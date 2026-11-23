import { Bus, RefreshSync, SyncMessage } from '../app/core/refresh-sync';

/** Tabs of one browser: one localStorage, one BroadcastChannel name. Delivery is async, as in a browser. */
export function browser() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const buses: Bus[] = [];
  const bus = (): Bus => {
    const b: Bus = {
      onmessage: null,
      postMessage: (m: SyncMessage) => {
        for (const o of buses) if (o !== b) setTimeout(() => o.onmessage?.({ data: structuredClone(m) }), 5);
      },
      close: () => void buses.splice(buses.indexOf(b), 1),
    };
    buses.push(b);
    return b;
  };
  const tab = (o: { bus?: boolean } = {}) =>
    new RefreshSync({ storage, bus: o.bus === false ? null : bus(), stepMs: 5, lockMs: 1_000, handoffMs: 300 });
  return { data, tab };
}
