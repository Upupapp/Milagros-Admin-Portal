# Deploying the portal

**A push does not deploy.** The Netlify site `milagros-admin` is not linked to this repository: its Deploys page reads
"Last deployed from Netlify Drop". The live site changes only when someone uploads a build there. `netlify.toml`'s
`[build]` section and `scripts/netlify-ignore.mjs` are used only if the site is ever linked to the repository.

Decision (team, on the owner's behalf, 11 Dec 2026): keep manual uploads. Linking the repository would build on every
push to `main`, and several sessions push many times a day; each build costs Netlify credits. Revisit if pushes slow
down or a person is named to own deploys.

## One command: portal, then staging (25 Dec 2026)

Whoever holds the staging deploy token may release `main` without asking first. That covers the portal on Netlify and
the backend on **staging** only.

Once: sign in to Netlify with your own account (`npx netlify-cli login`), and have access to both GitHub repositories.

```sh
git checkout main && git pull && npm ci
npm run release -- --check     # says what would change, and changes nothing
npm run release                # puts it live
```

It builds `main`, uploads the portal if it changed (one deploy, no build minutes), checks that it is live, and only
then updates staging to the backend's `main`. It asks for the token without showing it. In a terminal where that does
not work (Git Bash on Windows), first run `read -rs MILAGROS_DEPLOY_TOKEN && export MILAGROS_DEPLOY_TOKEN`.

So that this is always safe:

- **Only push to `main` what may go live.** Work that still waits for an approval stays off `main`.
- **Push the portal before the backend** when a change needs both, so a release never finds only the backend half.
- Update staging with this command, not with the deploy hook alone: the hook does not look at the portal.
- If it stops, read the message. Staging goes back to the previous version by itself when a new one does not start.

The steps below do the portal part by hand.

## Steps

1. On `main`, with a clean tree at the commit you want live: `npm run check` (it ends with the build).
2. `npm run drop`. It copies `dist/milagros-admin-portal/browser` to `dist/netlify-drop/` and adds a `netlify.toml`
   with only the `[[redirects]]` and `[[headers]]` blocks. With `[build]` left in, Netlify tries to build the upload
   and the deploy fails.
3. On app.netlify.com › milagros-admin › Deploys, upload `dist/netlify-drop` ("choose a folder", or drag it in).
   For a zip instead, zip the folder's contents with forward slashes (Windows: `tar.exe -a -cf drop.zip *` from inside
   the folder; PowerShell's Compress-Archive writes backslashes, which Netlify refuses). Stay on the page until it
   reads Published: leaving while it uploads cancels it.
4. Check the live site from outside, not only the Deploys page:
   - a string from your change is in the served JavaScript,
   - `/api/v1/health/live` answers (the API forward works),
   - a missing `/chunk-*.js` answers 404, a deep link such as `/residents/registry` answers 200,
   - the security headers are present (Content-Security-Policy, Strict-Transport-Security, X-Frame-Options,
     Referrer-Policy, Permissions-Policy).

The deploy summary should read "6 redirect rules processed" and "6 header rules processed" (as many as
`netlify.toml` has).
