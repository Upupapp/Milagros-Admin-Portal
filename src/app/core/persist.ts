/**
 * Everything the portal changes is kept in this browser, under one prefix, so a reload keeps the
 * whole picture together: a status never survives without the record it belongs to, or the reverse.
 * There is no backend. "Reset sample data" on the sign-in screen clears it all.
 */
const PREFIX = 'milagros-admin.';

export function load<T>(name: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + name);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function save(name: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch {
    // Without storage, changes last for this visit only.
  }
}

/** Takes one saved thing away. */
export function drop(name: string) {
  try {
    localStorage.removeItem(PREFIX + name);
  } catch {
    // Without storage, nothing was saved.
  }
}

/** Removes every saved change, so the portal shows its sample data again. */
export function resetAll() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    sessionStorage.clear();
  } catch {
    // Nothing to clear.
  }
}
