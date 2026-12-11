# Deploying the portal

**A push does not deploy.** The Netlify site `milagros-admin` is not linked to this repository: its Deploys page reads
"Last deployed from Netlify Drop". The live site changes only when someone uploads a build there. `netlify.toml`'s
`[build]` section and `scripts/netlify-ignore.mjs` are used only if the site is ever linked to the repository.

Decision (team, on the owner's behalf, 11 Dec 2026): keep manual uploads. Linking the repository would build on every
push to `main`, and several sessions push many times a day; each build costs Netlify credits. Revisit if pushes slow
down or a person is named to own deploys.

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
