/** Public deployment configuration only. Never accepts credentials or a local-mode fallback. */
export interface PortalConfig { schemaVersion: 1; apiBaseUrl: string; }
export const CONFIG_MAX_BYTES = 4096;

export function validatePortalConfig(value: unknown): PortalConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('CONFIG_INVALID');
  const object = value as Record<string, unknown>;
  if (Object.keys(object).sort().join(',') !== 'apiBaseUrl,schemaVersion' || object['schemaVersion'] !== 1) throw Error('CONFIG_INVALID');
  const input = object['apiBaseUrl'];
  if (typeof input !== 'string' || input.length > 2048) throw Error('CONFIG_INVALID');
  if (input === '/api/v1') return { schemaVersion: 1, apiBaseUrl: input };
  // Reject normalization tricks, userinfo, encoded/extra paths and ambiguous whitespace.
  if (!/^https:\/\/[^\s\\/%?#@]+\/api\/v1$/.test(input)) throw Error('CONFIG_INVALID');
  let url: URL;
  try { url = new URL(input); } catch { throw Error('CONFIG_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/api/v1') throw Error('CONFIG_INVALID');
  return { schemaVersion: 1, apiBaseUrl: url.origin + '/api/v1' };
}

export async function loadPortalConfig(configUrl: URL, fetchFn: typeof fetch, timeoutMs = 5000): Promise<PortalConfig> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 5000) throw Error('CONFIG_INVALID');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    const response = await fetchFn(configUrl.href, { cache: 'no-store', credentials: 'omit', redirect: 'error', mode: 'same-origin', signal: controller.signal });
    if (response.status !== 200 || response.redirected || response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') throw Error('CONFIG_UNAVAILABLE');
    const declared = response.headers.get('content-length');
    if (declared && (!/^\d+$/.test(declared) || Number(declared) > CONFIG_MAX_BYTES)) throw Error('CONFIG_INVALID');
    if (!response.body) throw Error('CONFIG_INVALID');
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > CONFIG_MAX_BYTES) { await reader.cancel(); throw Error('CONFIG_INVALID'); }
        parts.push(chunk.value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.byteLength; }
    return validatePortalConfig(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  };
  try {
    return await Promise.race([read(), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(Error('CONFIG_UNAVAILABLE')); }, timeoutMs); })]);
  } finally { clearTimeout(timer); controller.abort(); }
}

/** Only the validated callback may import/bootstrap Angular or construct API/session services. */
export async function startConnectedPortal(options: {
  baseURI: string; portalOrigin: string; fetchFn: typeof fetch;
  bootstrap: (config: PortalConfig, apiIdentity: string) => Promise<unknown>;
  showError: () => void; timeoutMs?: number;
}): Promise<boolean> {
  try {
    const url = new URL('portal-config.json', options.baseURI);
    if (url.origin !== options.portalOrigin || !['https:', 'http:'].includes(url.protocol)) throw Error('CONFIG_INVALID');
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('CONFIG_INVALID');
    const config = await loadPortalConfig(url, options.fetchFn, options.timeoutMs);
    const identity = new URL(config.apiBaseUrl, options.portalOrigin).href;
    await options.bootstrap(config, identity);
    return true;
  } catch { options.showError(); return false; }
}

function connectionState(doc: Document, failed: boolean): HTMLElement {
  const main = doc.createElement('main');
  main.className = 'portal-configuration-state';
  main.setAttribute('role', failed ? 'alert' : 'status');
  const brand = doc.createElement('p'); brand.className = 'portal-configuration-brand'; brand.textContent = 'MILAGROS ADMIN';
  const heading = doc.createElement('h1'); heading.textContent = failed ? 'Portal connection unavailable' : 'Connecting to Milagros Admin';
  const message = doc.createElement('p'); message.textContent = failed ? 'The portal cannot start with its current connection settings. Ask your administrator to check the configuration, then reload this page.' : 'Checking the portal connection. Please wait.';
  main.append(brand, heading, message);
  return main;
}

export function showPortalConfigurationLoading(doc: Document): void {
  doc.querySelector('app-root')?.replaceChildren(connectionState(doc, false));
}

export function showPortalConfigurationError(doc: Document): void {
  // Fixed text nodes only: never echo configuration, URLs, credentials or exception text.
  doc.body.replaceChildren(connectionState(doc, true));
  doc.title = 'Connection unavailable · Milagros Admin';
}
