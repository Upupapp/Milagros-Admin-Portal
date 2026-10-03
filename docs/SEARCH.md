# Search

`core/search.ts` is the matching (pure functions, tested in `search.spec.ts`). `core/search-service.ts` builds
the index for the current person. `pages/search.ts` is the results page; the top bar in `layout/shell.ts`
suggests as you type.

**What is searched**, only among what the person can open:

| Kind | What |
|---|---|
| Pages | Every sub function, with its tab, cluster and description |
| Things to do | Each page's main action, such as "Invite an admin" or "New event" |
| Records | Every row and card on every page, including session edits and extra form fields |
| Services and programs | The Dokyu services, Tulong programs and ID types the person can view |
| People | Admin users, if the person can open Access control |
| Barangays | The person's barangays; choosing one filters the whole portal to it |

**How it matches**

- Every word of the query must match somewhere in a result.
- Case, accents and punctuation are ignored, so `DOK-1188`, `dok 1188` and `1188` find the same request.
- A whole word beats the start of a word, which beats a match inside a word. A match in the title counts
  three times a match in the details.
- Spelling slips are forgiven: one in a 4 to 7 letter word, two in longer words, none in short words or numbers.
- Words that mean the same are searched together, in English and Filipino (`ayuda` and `tulong`, `docs` and
  `dokyu`, `funeral` and `burial`). The groups are in `GROUPS` in `core/search.ts`.
- Pages rank first; a queue record that can be opened and worked on ranks above a row in a list.
- When nothing matches, the closest spelling is offered.

Ctrl+K or Cmd+K focuses the search box. Arrow keys move through suggestions. Recent searches are kept in the browser.

Search runs in the browser over sample data. With a backend, the same access rules must be applied on the server.
