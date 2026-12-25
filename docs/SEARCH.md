# Search

`core/search.ts` is the matching (pure functions, tested in `search.spec.ts`). `core/search-service.ts` builds
the index for the current person. `pages/search.ts` is the results page; the top bar in `layout/shell.ts`
suggests as you type.

**What is searched**, only among what the person can open:

| Kind | What |
|---|---|
| Pages | Every sub function, with its tab, cluster and description |
| Things to do | Each page's main action, such as "Invite an admin" or "New event" (sample-data build only) |
| Records | Every row and card on every page, including session edits and extra form fields (sample-data build only) |
| Services and programs | The Dokyu services, Tulong programs and ID types the person can view |
| People | Admin users, if the person can open Access control |
| Barangays | The person's barangays; choosing one filters the whole portal to it |

**How it matches**

- Every word of the query must match somewhere in a result.
- Case, accents and punctuation are ignored, so `DOK-2026-1188`, `dok 2026 1188` and `1188` find the same request.
- A whole word beats the start of a word, which beats a match inside a word. A match in the title counts
  three times a match in the details.
- Spelling slips are forgiven: one in a 4 to 7 letter word, two in longer words, none in short words or numbers.
- Words that mean the same are searched together, in English and Filipino (`ayuda` and `tulong`, `docs` and
  `dokyu`, `funeral` and `burial`). The groups are in `GROUPS` in `core/search.ts`.
- Pages rank first; a queue record that can be opened and worked on ranks above a row in a list.
- When nothing matches, the closest spelling is offered.

Ctrl+K or Cmd+K focuses the search box. Arrow keys move through suggestions. Recent searches can be a person's name and the
computers are shared, so they are held in memory only (25 Dec 2026): a reload, signing out, another person signing in or
viewing the portal as someone else forgets them.

Search runs in the browser. In the sample-data build it covers everything above. An API build never passes sample
data off as live (owner, 23 Nov 2026), so it indexes only what is live: pages (not the ones an API build hides,
`API_HIDDEN_SUBS` and `API_HIDDEN_PAGES` in `core/access.ts`), the services and programs a grant names, the server's admin
users and the barangays. It has no records and no "Things to do" (their names come from the sample pages), and the
results page shows no sample notice. Searching the server's records needs a server search, which does not exist yet.
