# Connected portal artifact preparation

This target prepares an optimized API-connected **frontend artifact**. It does not deploy or certify an operational LGU service. Backend0471 supports mock/none authentication and memory/file storage; mock authentication is rejected in production. A real production identity/storage/provider setup and a consolidated compatible release still need their own implementation and acceptance. Do not point this artifact at demo credentials as a production service.

## Build from a reviewed revision

Use Node.js24 or newer and the repository lockfile (`npm ci`). Keep the source worktree committed and clean. In PowerShell:

```powershell
$env:MILAGROS_API_BASE_URL = '/api/v1'
npm run build:connected
```

An approved separate HTTPS API can instead use `https://YOUR-APPROVED-API-HOST/api/v1`; replace the example with the actual approved destination. The setting is public and must contain no credentials or secrets. No host is selected by this repository. The script rejects a missing or invalid setting before invoking Angular. Exact `/api/v1` or an HTTPS origin with that exact path is accepted; HTTP absolute URLs, credentials, queries, fragments, encoded/extra paths and whitespace are rejected.

Output: `dist/production-connected/browser/`. The target enables optimization, hashed application assets and license extraction; source maps are disabled. The existing default/demo production and development API targets retain their behavior. The connected target compiles the API-mode environment to keep local-only prototypes disabled, then provides the validated runtime API URL explicitly to Angular. A raw `ng build --configuration production-connected` does not generate connection configuration; use the wrapper for a complete artifact.

`portal-config.json` contains only schemaVersion1 and apiBaseUrl. `portal-build.json` records source revision/tree, Node version, lockfile/config hashes and every other browser artifact hash. The manifest does not contain credentials, does not grant access and does not attest a live backend. Preserve it with the UI/QA certificates. Rebuild when changing the connection setting so the recorded config hash remains accurate; do not relabel a modified configuration as the original artifact.

## Serve and verify locally or in approved staging

The browser directory includes the extracted `3rdpartylicenses.txt`; its bytes are part of the artifact manifest and must stay with the distributed files. Startup enforces HTTPS for the portal origin. HTTP is permitted only for literal localhost,127.0.0.1 or[::1] for local artifact checks; a nonloopback HTTP host is rejected before configuration fetch or app startup, even when the API URL uses HTTPS.

Serve the complete browser directory over HTTP for a loopback test or HTTPS for the approved host. Configure SPA fallback for portal routes. Route `/api/v1/*` to the approved backend **before** applying SPA fallback when using the relative URL. Serve `portal-config.json` as application/json, without redirects and with Cache-Control:no-store; a missing file must remain an error rather than masquerading as a successful API or HTML page. HTML/config/build metadata must not be held in immutable caches; content-hashed application assets may be cached. The Netlify header examples cover config/build metadata, but its default build command is still the existing demo build; no hosting destination or deployment command is changed automatically.

On a subpath, use the correct Angular base href for the served artifact. Configuration resolves from document.baseURI on the same portal origin. The relative API root `/api/v1` intentionally remains at the host root, so configure that proxy separately. Cross-origin HTTPS APIs need an approved backend CORS policy and hosting connect-src policy. No bypass proxy or generic credential-forwarding gateway is provided by the static artifact.

Before Angular construction, the connected entry fetches this same-origin public configuration with no credentials, no cache and no redirects, a five-second limit and a4096-byte cap. Missing, invalid, oversized or unavailable config shows an accessible connection-unavailable notice and does not bootstrap the portal or restore a session. It never falls back to sample data. Valid startup may then make the existing sign-in page's removed-development-account probe; that ordinary portal behavior is distinct from configuration loading.

Connected sessions use a key scoped to the canonical absolute API identity, and refresh channels/locks/rotation markers use the same scope. Legacy unbound sessions and sessions for a different API are not read, migrated or deleted. The operator may need to sign in again after moving from the older artifact. Same-backend reload preserves the new scoped session. Changing the backend URL cannot transfer the old backend's access/refresh tokens. Repointing an unchanged proxy URL is a server-side identity change: coordinate normal sign-out/revocation/session/key policy and record the release; URL scoping cannot identify a hidden proxy destination change.

## Acceptance and release boundary

Verify config failures and valid startup from the compiled artifact, API/session isolation, actual artifact hashes, relevant regression tests and UI review of the error notice. Backend compatibility review must distinguish a relative API origin/proxy requirement from an implemented production identity adapter. Submit the exact frontend revision and artifact evidence to Milagros QA and fix/retest until explicit acceptance. Deployment, provider use, operational data, UAT and the unified LGU release remain separate gates. This runbook does not authorize those actions.
