# Pending

| # | Item | Why it is open |
|---|---|---|
| 1 | **No backend, no sign-in** | The portal runs on sample data in the browser. Access rules are a demonstration, not security. Needs a server, a database and authentication before real data. |
| 2 | **Netlify is not linked to GitHub** | The site https://milagros-admin.netlify.app is live from a manual upload of a local build, which uses no build minutes. A push does not deploy. To deploy: `npm run build`, then `npx netlify-cli deploy --prod --no-build --dir dist/milagros-admin-portal/browser`. Link the repo only if automatic deploys are worth the credits. |
| 8 | **The site is public** | Anyone with the address can open it; it is marked noindex. It holds sample data and public LGU information only. Add sign-in before any real data. |
| 3 | **Most buttons do nothing** | The four queues work (verification, Dokyu requests, Tulong applications, incident reports): a record can be opened and moved along, limited to the person's actions. Edit, Export, Invite and the rest are placeholders. Status changes are lost on reload. |
| 4 | **Some pages are still plain tables** | Duplicate comparison, the ID card preview and the broadcast composer are now built. The verification queue has no ID-photo checks panel, and Home banners cannot yet be replaced or reordered. |
| 5 | **Phone width below 500px unchecked** | Checked in a browser at 1440 and 500 wide. Headless Chrome cannot go narrower, so a real phone check is still needed. |
| 6 | **LGU decisions** | Fees, evacuation centres, retention periods, a Data Protection Officer (RA 10173), and approval to use the LGU's photos and seal. |
| 7 | **Access changes are saved in the browser only** | Edits in Permissions are kept in this browser's storage and can be reset there. They are not shared between people or devices. |

## Done

- Duplicate comparison, live ID card preview and the broadcast composer, each limited by the person's actions (2026-10-03).
- Working request detail and workflow on the four queues; access edits kept in the browser (2026-10-03).
- Private repo `Upupapp/Milagros-Admin-Portal` created and pushed; first manual deploy of `39c1857` to Netlify (2026-10-03).
- Scaffold, shell, dashboard, all 54 sub functions, the access model and its editor (2026-10-03).
- Netlify cost controls and the local pre-push gate.
