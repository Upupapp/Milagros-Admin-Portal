/** One step of a page's short tutorial: a heading and two or three lines. */
export interface GuideStep {
  title: string;
  body: string;
  /**
   * What the step talks about, as a CSS selector on the page. The pop-up points at it and the rest of the page dims.
   * Left out for a general step: the pop-up opens beside the "i" (Kim, 23 Dec 2026). A target the page is not showing
   * (a button the person's access hides) falls back to the "i".
   */
  target?: string;
}

/**
 * The "i" beside a banner title opens its page's tutorial, one step at a time (Kim, 23 Dec 2026). Keyed by the page's
 * address without the leading slash. A page with no entry shows no "i". Each step says what the page does as built; no
 * Milagros fact goes here without a source. The most used pages came first (Kim, 23 Dec 2026); the rest follow.
 */
export const PAGE_GUIDES: Record<string, GuideStep[]> = {
  'dashboard/overview': [
    {
      title: 'What this page is for',
      body: 'A first look at your work: the most urgent item, the key figures, and the records waiting for you. It only counts the sections your access includes.',
    },
    {
      title: 'Most urgent now',
      target: 'app-live-dashboard app-urgent-banner',
      body: 'The one item to open first. Safety reports come before overdue work, then documents ready for pickup, then the oldest open record. It changes on its own as the work moves.',
    },
    {
      title: 'Quick actions',
      target: 'app-live-dashboard nav.quick',
      body: 'Shortcuts to things staff do often, such as posting Balita or sending a broadcast. You only see the ones your access allows.',
    },
    {
      title: 'Key figures',
      target: 'app-live-dashboard section.kpis',
      body: 'Counts across your sections, with how long the oldest one has waited. Click a card to open the list behind it.',
    },
    {
      title: 'Needs action',
      target: 'app-live-dashboard section:has(#ovb-3)',
      body: 'The records waiting for you, oldest first. Open one from here, or use Open my work queue to see them all.',
    },
    {
      title: 'Drafts, posts and your pages',
      target: 'app-live-dashboard app-dashboard-home',
      body: 'Without figures to show, this has the drafts waiting, the latest posts and a button for each page in your menu.',
    },
  ],

  'dashboard/my-work-queue': [
    {
      title: 'What this page is for',
      body: 'Records waiting for an action from you: verifications, Dokyu, Tulong, Sakuna, Support and more. You only see the work your access allows.',
    },
    {
      title: 'Two tabs',
      target: 'app-live-work-queue .ntabs',
      body: 'Waiting for action lists the records. System notices has messages about the portal itself. The number on each tab says how many are waiting or new.',
    },
    {
      title: 'One lane per step',
      target: 'app-live-work-queue .lanes',
      body: 'Each record sits in the lane of its next step: To check, To approve, In progress, Ready to release, or Other. Work moves from left to right.',
    },
    {
      title: 'Find a record',
      target: 'app-live-work-queue [aria-label="Filter my work"]',
      body: 'Search by name, reference or barangay, or pick one Stage. Filters narrows by kind or waiting time, or shows only what is new since your last visit.',
    },
    {
      title: 'Keep it current',
      target: 'app-live-work-queue button.rf',
      body: 'The page checks for new work on its own and tells you when some arrives. Press Refresh to check right away.',
    },
  ],

  'residents/resident-registry': [
    {
      title: 'What this page is for',
      body: 'Everyone on record: registered residents and the members of their households. Pick a person to see their details beside the list.',
    },
    {
      title: 'Search and narrow the list',
      target: 'app-live-resident-registry .toolbar',
      body: 'Search by name or resident number, and narrow by status or barangay. Above it, show everyone, registered residents or household members. Export CSV or PDF saves the list as shown.',
    },
    {
      title: 'The list',
      target: 'app-live-resident-registry section.listcol',
      body: 'One card per person, with their status, and a mark when the record may be a duplicate. Click a card to see it on the right.',
    },
    {
      title: 'The selected person',
      target: 'app-live-resident-registry aside.panel',
      body: 'Their main details and any Dokyu or Tulong requests. Open the record to see or edit everything, or go to their verification.',
    },
    {
      title: 'Add or bring in residents',
      target: 'app-live-resident-registry app-page-frame .banner > .wrap',
      body: 'Add one resident, import a list of residents, or open the registry reports. You only see the buttons your access allows.',
    },
  ],

  'residents/verification-queue': [
    {
      title: 'What this page is for',
      body: 'New residents waiting for their ID and address to be checked. Each one stays here until someone approves or rejects them.',
    },
    {
      title: 'Find a resident',
      target: 'app-live-verification-queue .bar',
      body: 'Search by name or resident number, show Open, Approved, Rejected, Revoked or All, and pick a barangay. Waiting shows how many have waited less than a day, one day, or two days or more.',
    },
    {
      title: 'One card per resident',
      target: 'app-live-verification-queue ul.cards',
      body: 'Each card shows the ID photo and selfie when they were sent, the barangay, the ID type and how many days it has waited. The oldest come first.',
    },
    {
      title: 'Review',
      target: 'app-live-verification-queue ul.cards a.btn',
      body: "Opens the resident's details and documents, where you approve, reject and tell the resident why, or ask them for more information.",
    },
  ],

  'dokyu/request-queue': [
    {
      title: 'What this page is for',
      body: 'Every open document request, from the app and from the counter. Pick one to see where it stands without leaving the list.',
    },
    {
      title: 'At a glance',
      target: 'app-dokyu-queue-board .bfigs',
      body: 'How many requests are open, waiting to be opened, waiting on the resident, and ready for pickup.',
    },
    {
      title: 'Filter by status',
      target: 'app-dokyu-queue-board app-board-tabs',
      body: 'Each tab shows the requests at one status, with how many are there. More has the rest.',
    },
    {
      title: 'Search, or start a request',
      target: 'app-dokyu-queue-board section.bcard',
      body: 'Search by reference, resident or service. For someone at the counter, press Start a request: choose the document and the resident, and attach their papers.',
    },
    {
      title: 'The selected request',
      target: 'app-dokyu-queue-board aside.bpanel',
      body: 'Its progress, fee, payment, where it is claimed and which requirements are in. Open request to act on it; the next step is written beside the button.',
    },
  ],

  'tulong/applications': [
    {
      title: 'What this page is for',
      body: 'Every open assistance application across the Tulong programs, from the app and from the counter. Pick one to see where it stands.',
    },
    {
      title: 'At a glance',
      target: 'app-dokyu-queue-board .bfigs',
      body: 'How many applications are open, waiting to be opened, waiting on the resident, and ready for pickup.',
    },
    {
      title: 'Filter by status',
      target: 'app-dokyu-queue-board app-board-tabs',
      body: 'Each tab shows the applications at one status, with how many are there. More has the rest.',
    },
    {
      title: 'Search, or start an application',
      target: 'app-dokyu-queue-board section.bcard',
      body: 'Search by reference, resident or program. For someone at the counter, press Start an application: choose the program and the resident, and attach their papers.',
    },
    {
      title: 'The selected application',
      target: 'app-dokyu-queue-board aside.bpanel',
      body: 'Its progress, where it is released and which requirements are in. Open request to act on it; the next step is written beside the button.',
    },
  ],

  'dokyu/release-and-pickup': [
    {
      title: 'What this page is for',
      body: 'Documents that are ready for residents to claim, and the ones already released.',
    },
    {
      title: 'Waiting or released',
      target: 'app-dokyu-pickup-board app-board-tabs',
      body: 'Waiting for pickup is what residents still have to claim. Released is what they have claimed. All shows both.',
    },
    {
      title: 'Find a document',
      target: 'app-dokyu-pickup-board section.bcard',
      body: 'Search by reference, name or document.',
    },
    {
      title: 'Who claims it and where',
      target: 'app-dokyu-pickup-board aside.bpanel',
      body: 'Select a document to see who claims it and where. Record release when they claim it.',
    },
  ],

  'sakuna/incident-reports': [
    {
      title: 'What this page is for',
      body: 'Every incident report, newest first: the ones residents send from the app and the ones staff enter.',
    },
    {
      title: 'Record or export',
      target: 'app-sakuna-incidents-board app-page-frame .bact',
      body: 'Record a report enters one taken by phone or at the office. Export saves the reports. You only see the buttons your access allows.',
    },
    {
      title: 'The Sakuna response pages',
      target: 'app-sakuna-incidents-board app-board-tabs',
      body: 'Reports lists them all. Incident queue is the work to do, Command overview the whole picture, and Teams & assets who and what can respond.',
    },
    {
      title: 'Find reports',
      target: 'app-sakuna-incidents-board section.toolbar',
      body: 'Search by reference, title or barangay, and narrow by phase or source. Map and list puts the reports that have a location on a map.',
    },
    {
      title: 'The list',
      target: 'app-sakuna-incidents-board .mapsplit > section.bcard:last-child',
      body: 'Each report with its type, barangay and step. Click a reference to open it. It covers the last 90 days unless you choose other dates.',
    },
  ],

  'sakuna/command-and-response': [
    {
      title: 'What this page is for',
      body: 'The whole response on one page: incidents by phase, response resources, evacuation centers, relief stock and advisories.',
    },
    {
      title: 'Incidents by phase',
      target: 'app-live-command section.phasecard',
      body: 'How many incidents are at each phase, from Received to Closed. A +n shows on a phase that rose since you last looked.',
    },
    {
      title: 'Four summaries',
      target: 'app-live-command .overview-grid',
      body: 'Response resources, evacuation centers, relief stock and published advisories. Details opens more figures; the link at the bottom goes to that page.',
    },
    {
      title: 'Sent to you',
      target: 'app-live-command app-page-parts',
      body: 'Handovers other offices sent you to confirm. Show handovers lists them, and you can add a note when you confirm.',
    },
  ],

  'sakuna/evacuee-monitoring': [
    {
      title: 'What this page is for',
      body: 'The families in the evacuation centers: who is checked in, what support they need, and whether their details are up to date.',
    },
    {
      title: 'Centers now',
      target: 'app-live-evacuees section.tiles4',
      body: 'Centers in use, families sheltered, people present, and the places left across those centers.',
    },
    {
      title: 'Family support needs',
      target: 'app-live-evacuees app-evacuee-needs section.bcard',
      body: 'For each center, how many families need each kind of help, such as infant care or help to evacuate. A family can need more than one.',
    },
    {
      title: 'Registered families',
      target: 'app-live-evacuees .bsplit',
      body: 'Each family, its status and when it was last checked. Pick one to check it out or open the family.',
    },
    {
      title: 'Check in a family',
      target: 'app-live-evacuees app-page-frame .bact',
      body: 'Check in a family arriving at a center. You only see the button when your access allows.',
    },
  ],

  'payments/transactions': [
    {
      title: 'What this page is for',
      body: 'What residents paid for their requests, with the request, service, method and amount of each payment.',
    },
    {
      title: 'Filter the list',
      target: 'app-live-payments .viewrow',
      body: 'Show payments by status, from Pending to Expired, and by method. The line above the table adds up what was paid on the list.',
    },
    {
      title: 'Each payment',
      target: 'app-live-payments section.card',
      body: 'Its reference, the request it pays for, the barangay, method, amount, status and date. Refund shows on a paid payment when your access allows it.',
    },
  ],

  'support/problem-reports': [
    {
      title: 'What this page is for',
      body: "Problems residents report from the app. The resident sees your reply and the report's status in the app, under Help & Support.",
    },
    {
      title: 'Filter by status',
      target: 'app-live-content-board .toolbar',
      body: 'All, New, Replied or Closed, with how many are at each.',
    },
    {
      title: 'The reports',
      target: 'app-live-content-board section.card',
      body: 'Open a report to read it, then reply or close it. A new report can be closed without a reply; the closing note is then what the resident reads.',
    },
  ],

  // Residents and Resident ID.
  'residents/overview': [
    {
      title: 'What this page is for',
      body: 'Figures on residents: how many registered, who is waiting for verification, and how many have a Resident ID. Nothing here changes records.',
    },
    {
      title: 'Dates and filters',
      target: 'app-overview-frame .banner :has(> .datepill)',
      body: 'Choose the dates, a barangay, and all residents or one sector such as senior citizens. Every figure below follows these choices.',
    },
    {
      title: 'Open a section',
      target: 'app-overview-frame app-section-cards',
      body: 'Resident registry, Verification and Households, each with its main figure. Click a card to open that page.',
    },
    {
      title: 'The figures',
      target: 'app-overview-frame .blocks',
      body: 'Registrations over time, residents waiting for verification, the steps from sign-up to Resident ID, residents by barangay, who is on the app, and how residents registered.',
    },
    {
      title: 'Export summary',
      target: 'app-overview-frame app-page-frame .btn.gold',
      body: 'Saves these figures for the dates and filters you chose. You only see it when your access allows.',
    },
  ],

  'residents/duplicate-accounts': [
    {
      title: 'What this page is for',
      body: 'Pairs of accounts that may be the same person, flagged because their name and date of birth, mobile number or email match. Staff decide; neither account is deleted.',
    },
    {
      title: 'Find a pair',
      target: 'app-live-duplicates .lhead',
      body: 'Search by pair, name or resident number. Show open pairs, settled ones, or all.',
    },
    {
      title: 'Flagged pairs',
      target: 'app-live-duplicates ul.cards',
      body: 'Each pair with both names and how closely they match. Click one to compare the two accounts.',
    },
    {
      title: 'Compare and decide',
      target: 'app-live-duplicates section.panel',
      body: 'The two accounts side by side, with matching details marked. Choose Same person to keep the first account, or Different people. Deciding needs Verify in your access.',
    },
  ],

  'residents/households': [
    {
      title: 'What this page is for',
      body: 'Households and the families in them. Pick one to see its home, members and needs beside the list.',
    },
    {
      title: 'Find a household',
      target: 'app-live-households .lhead',
      body: 'Search by family name, by anybody who lives there or by resident number, and pick a barangay.',
    },
    {
      title: 'The list',
      target: 'app-live-households ul.cards',
      body: 'Each household with its head and barangay. The small number says how many more people live there.',
    },
    {
      title: 'The selected household',
      target: 'app-live-households section.panel',
      body: 'Its home and members. When your access allows, add a member, edit the household, or combine it with another household. The full household page shows everything and has a sheet to print.',
    },
    {
      title: 'Export the list',
      target: 'app-live-households app-page-frame .banner > .wrap',
      body: 'Export CSV or Export PDF saves the households as listed, with the names of the people in each one. You only see the buttons when your access allows.',
    },
  ],

  'residents/barangay-updates': [
    {
      title: 'What this page is for',
      body: 'Births, deaths and moves the barangays send. Each one waits here until someone approves or rejects it.',
    },
    {
      title: 'Four kinds of update',
      target: 'app-live-barangay-updates .kinds',
      body: 'How many of each kind there are: Born, Died, Moved in and Moved out. Click one to list only that kind.',
    },
    {
      title: 'The updates',
      target: 'app-live-barangay-updates section.split-list',
      body: 'Filter by status: All, Pending Review, Approved or Rejected. Updates are grouped by day. Click one to see it and who can approve it: never the person who sent it.',
    },
    {
      title: 'Send an update',
      target: 'app-live-barangay-updates app-page-frame .btn.gold',
      body: 'Sends a birth, death or move from your barangay for review. You only see it when your access allows.',
    },
  ],

  'residents/rejected-and-appeals': [
    {
      title: 'What this page is for',
      body: 'Rejected Dokyu requests and Tulong applications with their appeals, and verifications that were rejected. A rejection can be appealed once, within 30 days.',
    },
    {
      title: 'What to show',
      target: 'app-live-appeals .vfields',
      body: 'Appeals waiting, all appeals, or everything rejected. The number beside it counts what is shown.',
    },
    {
      title: 'Requests and appeals',
      target: 'app-live-appeals section.lane.appeals',
      body: 'Requests and applications with their appeal. Decide opens an appeal you can work on; Open shows the request.',
    },
    {
      title: 'Rejected verifications',
      target: 'app-live-appeals section.lane.rejected',
      body: 'Residents whose verification was rejected. They can send a new one from the app.',
    },
  ],

  'residents/waiting-for-resident': [
    {
      title: 'What this page is for',
      body: 'Residents asked for more information who have not answered yet. When they answer in the app, they go back to To review.',
    },
    {
      title: 'Who is waited for',
      target: 'app-live-waiting-resident ul.cards',
      body: 'The longest waiting comes first, with what was asked and when. Open shows the whole verification.',
    },
  ],

  'digital-id/resident-ids': [
    {
      title: 'What this page is for',
      body: 'The Resident ID of every verified resident. An ID is issued when a resident is verified.',
    },
    {
      title: 'Filter and search',
      target: 'app-live-content-board .toolbar',
      body: 'Show All, Active, Suspended or Expired IDs, or search for one.',
    },
    {
      title: 'The IDs',
      target: 'app-live-content-board .scroll-x',
      body: 'Each ID with its resident number, holder, barangay and valid-until date. Open one to suspend, reinstate or reissue it when your access allows.',
    },
  ],

  'digital-id/qr-scan-log': [
    {
      title: 'What this page is for',
      body: 'Check a Resident ID by its QR code. Every check is recorded here, newest first.',
    },
    {
      title: 'Check a Resident ID',
      target: 'app-live-id-scans section.card.cap',
      body: 'Type where you are checking, then scan the QR with the camera or upload a photo of it. The photo is read on this device; only the code is sent.',
    },
    {
      title: 'The result',
      target: 'app-live-id-scans section.card.res',
      body: 'A check says Valid, Expired, Suspended, Replaced or Invalid. The list here explains what each one means.',
    },
    {
      title: 'Recent checks',
      target: 'app-live-id-scans section.log',
      body: 'Every check, with the resident, where it was checked, who checked it and the result. Search by resident number or pick one result.',
    },
  ],

  // Dokyu, Tulong and Payments.
  'dokyu/overview': [
    {
      title: 'What this page is for',
      body: 'How document requests are doing over the dates you pick: what is open, what was released, and how long releases take.',
    },
    {
      title: 'Dates and filters',
      target: 'app-overview-frame app-page-frame .banner > .wrap',
      body: 'Pick the dates, a barangay and a document service; everything below follows them. Export summary saves the overview, when your access allows.',
    },
    {
      title: 'Key figures',
      target: 'app-overview-frame section.kpis',
      body: 'Open requests, released, Ready for pickup, turnaround, waiting on requirements and fees collected, each with its change from the period before. Click a card to open the list behind it.',
    },
    {
      title: 'Open a section',
      target: 'app-overview-frame app-section-cards',
      body: 'Shortcuts to Requests, Document services and Releases, each with its figure. You only see the pages your access allows.',
    },
    {
      title: 'Where open requests are',
      target: 'app-overview-frame .blocks > app-overview-block:first-child',
      body: 'How many open requests are at each step, with the oldest one. The blocks under it show each service against its published time, pickups waiting, requests by day and release times.',
    },
  ],

  'dokyu/services-catalogue': [
    {
      title: 'What this page is for',
      body: 'The documents residents can request in the app, with each one’s processing time, fee and how many requests are open.',
    },
    {
      title: 'At a glance',
      target: 'app-dokyu-catalogue-board .bfigs',
      body: 'How many services are in the app, taking requests, paused, and switched off.',
    },
    {
      title: 'Office groups',
      target: 'app-dokyu-catalogue-board app-board-tabs',
      body: 'Show all services, or only those of one office group.',
    },
    {
      title: 'Find a service',
      target: 'app-dokyu-catalogue-board section.list',
      body: 'Search by name, group or office, and filter by status. Switched off, at the bottom, lists the services residents cannot see.',
    },
    {
      title: 'The selected service',
      target: 'app-dokyu-catalogue-board aside.bpanel',
      body: 'Its details, the requirements residents send, and what residents see in the app. Edit service opens its own page. Pause new requests closes it in the app; requests already filed carry on.',
    },
  ],

  'dokyu/fees': [
    {
      title: 'What this page is for',
      body: 'Each document’s fee, processing time and the ways residents can pay. This page only shows them; a fee is changed in Services.',
    },
    {
      title: 'At a glance',
      target: 'app-dokyu-fees-board .bfigs',
      body: 'How many documents have a fee, how many are free, how many can be paid in the app, and how many are paid onsite only.',
    },
    {
      title: 'Find a document',
      target: 'app-dokyu-fees-board section.bcard',
      body: 'Search by document or office. Each row shows the fee, how it can be paid and the processing time. Click a row to see it on the right.',
    },
    {
      title: 'The selected fee',
      target: 'app-dokyu-fees-board aside.bpanel',
      body: 'The fee and the ways to pay. Requests already sent keep the fee they started with.',
    },
  ],

  'tulong/overview': [
    {
      title: 'What this page is for',
      body: 'How assistance is going over the dates you pick: applications, money released and budgets, and who was helped.',
    },
    {
      title: 'Dates and export',
      target: 'app-overview-frame app-page-frame .banner > .wrap',
      body: 'Pick the dates; everything below follows them. Export summary saves the overview, when your access allows.',
    },
    {
      title: 'Three parts',
      target: 'app-overview-frame .fbar',
      body: 'Applications, Money and budget, and Who we helped each have their own figures and blocks. Narrow any of them by barangay or program on the right.',
    },
    {
      title: 'Key figures',
      target: 'app-overview-frame section.kpis',
      body: 'Four figures for the part you picked, each with its change from the period before. Most cards open the list behind them.',
    },
    {
      title: 'Open a section',
      target: 'app-overview-frame app-section-cards',
      body: 'Shortcuts to Applications, Programs and Releases, each with its figure. You only see the pages your access allows.',
    },
  ],

  'tulong/programs': [
    {
      title: 'What this page is for',
      body: 'Every Tulong program, with its group, office, fee, processing time and status. Open one to see or manage it.',
    },
    {
      title: 'Find a program',
      target: 'app-live-services-catalogue .toolbar',
      body: 'Search the programs, and show All, Open, Paused, Draft or Archived.',
    },
    {
      title: 'The programs',
      target: 'app-live-services-catalogue section.card:has(#sc-h)',
      body: 'Click a name, or Manage, to open the program’s page. Programs you cannot change show View instead.',
    },
    {
      title: 'Relief goods',
      target: 'app-live-services-catalogue section.card:has(#sc-relief-h)',
      body: 'Relief goods programs are listed apart. Families ask for them through Family relief in the app; their requests, stock and hand-out are in Relief & logistics.',
    },
    {
      title: 'Add a program',
      target: 'app-live-services-catalogue app-page-frame .banner > .wrap',
      body: 'Add a program starts a new one as a draft, with its name, group and office. You only see it when your access allows.',
    },
  ],

  'tulong/windows-and-eligibility': [
    {
      title: 'What this page is for',
      body: 'When each program takes applications, how many, and who can apply. A change here applies to the live program straight away.',
    },
    {
      title: 'One card per program',
      target: 'app-live-windows .cards > section:first-child',
      body: 'Its status, when applications are open, the slots taken, who can apply and the assistance given. Updated marks a detail someone else changed while you had it open.',
    },
    {
      title: 'Change or close',
      target: 'app-live-windows .cards > section:first-child .wrap',
      body: 'Change the window sets the dates and slots. Close applications asks why; residents read your reason. You only see these when your access allows.',
    },
  ],

  'payments/overview': [
    {
      title: 'What this page is for',
      body: 'Payments over the dates you pick: what was collected, what is pending or failed, and whether it matches the payment provider’s records.',
    },
    {
      title: 'Dates and filters',
      target: 'app-overview-frame app-page-frame .banner > .wrap',
      body: 'Pick the dates, a barangay and a payment method; everything below follows them. Export summary saves the overview, when your access allows.',
    },
    {
      title: 'Key figures',
      target: 'app-overview-frame section.kpis',
      body: 'Collected, payments, pending, failed or expired, paid by e-wallet, and matched with the provider’s records, each with its change from the period before.',
    },
    {
      title: 'Open a section',
      target: 'app-overview-frame app-section-cards',
      body: 'Shortcuts to Transactions and Fees, each with its figure. You only see the pages your access allows.',
    },
    {
      title: 'The details',
      target: 'app-overview-frame .blocks',
      body: 'Collections by method, recent and pending payments, this range against the one before, reconciliation, and problems such as failed, expired or refunded payments.',
    },
  ],

  // Sakuna.
  'sakuna/overview': [
    {
      title: 'What this page is for',
      body: 'A first look at Sakuna: incidents, evacuation centers and advisories, for the period and barangays you choose.',
    },
    {
      title: 'Choose what to look at',
      target: 'app-overview-frame .fbar',
      body: 'Response, Trends and response times, or Evacuation and relief. Upkeep lists what is due, such as contacts and stock. Waiting for me lists what waits for you, with urgent reports to check on top. Narrow by barangay or incident type.',
    },
    {
      title: 'Key figures',
      target: 'app-overview-frame section.kpis',
      body: 'Figures for the part you chose. For Response: active incidents, reports awaiting validation, incidents with a team responding, and advisories in effect. Click a card to open its list.',
    },
    {
      title: 'The blocks',
      target: 'app-overview-frame div.blocks',
      body: 'The incident map, pipeline, queue and advisories for the part you chose. The link under each block opens its full page.',
    },
    {
      title: 'Period and export',
      target: 'app-overview-frame app-page-frame .banner > .wrap',
      body: 'Choose the period here. Export summary saves these figures. You only see Export summary when your access allows.',
    },
  ],

  'sakuna/disasters': [
    {
      title: 'What this page is for',
      body: 'Disasters that are active or being monitored, with their incidents, damage reports, families affected and when the next SitRep is due.',
    },
    {
      title: 'Start or import',
      target: 'app-disasters app-page-frame .bact',
      body: 'Start a disaster record opens a new one. Import past records brings in earlier ones. You only see the buttons your access allows.',
    },
    {
      title: 'Find a disaster',
      target: 'app-disasters section.dtools',
      body: 'Search by name, or show All, Active, Monitoring or Completed, with how many are in each.',
    },
    {
      title: 'Open disasters',
      target: 'app-disasters section:has(#dz-open-h)',
      body: 'Each disaster with its status, open incidents, validated damage reports, families and people affected, and whether its SitRep is due or overdue. Open shows its full record.',
    },
    {
      title: 'SitRep schedule',
      target: 'app-disasters section:has(#dz-sched-h)',
      body: 'How often a situation report is due while a disaster is open, by storm signal. Save schedule shows when your access allows changing it; hours you typed count only after you press it.',
    },
  ],

  'sakuna/hotlines': [
    {
      title: 'What this page is for',
      body: "The emergency contacts residents see in the app's Emergency contacts, in the same order.",
    },
    {
      title: 'Hotlines or directory',
      target: 'app-sakuna-hotlines-board app-board-tabs',
      body: 'Hotlines are the public contacts. Coordination directory is the full staff list of contacts.',
    },
    {
      title: 'The list',
      target: 'app-sakuna-hotlines-board section.list',
      body: 'The national emergency hotline is always first and always shown. The arrows change the order, Shown in app shows or hides a verified contact, and Edit opens it. You only see what your access allows.',
    },
    {
      title: 'Preview in the app',
      target: 'app-sakuna-hotlines-board aside.preview',
      body: 'How the contacts look in the resident app right now.',
    },
    {
      title: 'Add or print',
      target: 'app-sakuna-hotlines-board app-page-frame .bact',
      body: 'Add contact starts a new one; it shows in the app once it is verified and published. Print list prints the contacts.',
    },
  ],

  'sakuna/evacuation-centres': [
    {
      title: 'What this page is for',
      body: 'Every evacuation center, how full it is and how far its setup has got, in one place.',
    },
    {
      title: 'Places used',
      target: 'app-sakuna-centres-board app-page-frame .meter',
      body: 'Places used in the centers that can take families now, the families inside, and places held for families on their way. A line under it says which centers aren’t counted.',
    },
    {
      title: 'Add, upload or check in',
      target: 'app-sakuna-centres-board app-page-frame .bact',
      body: 'Add center, upload center profiles, or check in a family. You only see the buttons your access allows.',
    },
    {
      title: 'Narrow and arrange',
      target: 'app-sakuna-centres-board .vfields',
      body: 'Narrow by barangay or status, sort fullest first or A to Z, and switch between list, grid and map. Print prints the list as filtered.',
    },
    {
      title: 'One card per center',
      target: 'app-sakuna-centres-board div.grid',
      body: 'Its status, places used, families, and setup progress out of 4. Check in starts a check-in there; Open shows the center.',
    },
  ],

  'sakuna/advisories-and-alerts': [
    {
      title: 'What this page is for',
      body: 'Advisories and alerts that reach residents in the app: what is live now, drafts waiting for approval, and past ones.',
    },
    {
      title: 'Live by level',
      target: 'app-sakuna-advisories-board .bfigs',
      body: 'How many live advisories are Danger, Warning and Information.',
    },
    {
      title: 'The advisory views',
      target: 'app-sakuna-advisories-board app-board-tabs',
      body: 'Live now is what residents see. Compose writes one, Audiences sets who gets it, Approvals has the drafts to decide, and History the past ones. Needs follow-up shows while somebody must still tell residents whom an advisory can’t reach.',
    },
    {
      title: 'New or print',
      target: 'app-sakuna-advisories-board app-page-frame .bact',
      body: 'New advisory starts a draft for review. Print live advisories prints what is in effect now. You only see New advisory when your access allows.',
    },
  ],

  'sakuna/barangay-preparedness/risk': [
    {
      title: 'What this page is for',
      body: "Each barangay's recorded risk, assessment and planning checks, and how many have a validated, current assessment.",
    },
    {
      title: 'Season progress',
      target: 'app-risk-profiles-board app-page-frame .season',
      body: 'How many barangays have a validated assessment this season, and how many are not official yet, have an expired review, or are not assessed.',
    },
    {
      title: 'Key figures',
      target: 'app-risk-profiles-board section.cards',
      body: 'High risk, open planning checks, exposed households, and barangays not validated, with the breakdown beside each.',
    },
    {
      title: 'The barangays',
      target: 'app-risk-profiles-board section.tcard',
      body: 'Search by barangay or hazard, filter, and sort by Needs attention or A to Z. Needs attention puts high risk first. Click a barangay to open its profile.',
    },
    {
      title: 'Planning checks by area',
      target: 'app-risk-profiles-board section:has(#rc-h)',
      body: 'Checks per area from validated, current assessments, and barangays by readiness. Show barangays with open checks narrows the table. Reviews ending in 30 days are listed last.',
    },
  ],

  'sakuna/relief-and-logistics': [
    {
      title: 'What this page is for',
      body: 'What needs you now in relief, and how relief is going: requests, stock and what was handed out.',
    },
    {
      title: 'The relief pages',
      target: 'app-relief-board nav.rtabs',
      body: 'Overview is this page. Requests, Hand out, Inventory and Operations are where the work is done. Inventory shows how many items are low.',
    },
    {
      title: 'How relief works',
      target: 'app-relief-board nav.path',
      body: 'The four steps in order: stock in, open an operation, approve requests, hand out, with what is waiting at each. Click a step to go to it.',
    },
    {
      title: 'Needs you now',
      target: 'app-relief-board section:has(#ra-h)',
      body: 'What to deal with first, such as items running low.',
    },
    {
      title: 'Key figures',
      target: 'app-relief-board .kpis',
      body: 'Requests to review, ready to hand out, batches low, families waiting, and what was handed out in the period chosen at the top right. Click a card to open its list.',
    },
  ],

  'sakuna/damage-and-needs': [
    {
      title: 'What this page is for',
      body: 'Barangay damage and needs reports for one disaster, and how far each is in review.',
    },
    {
      title: 'View and filters',
      target: 'app-damage-board .viewrow',
      body: 'Overview shows the barangays; Summary adds up the reports. Pick the disaster and the report status.',
    },
    {
      title: 'Where the damage is',
      target: 'app-damage-board div.col',
      body: 'One tile per barangay, colored by families affected, with its report status. Click a tile to see it on the right.',
    },
    {
      title: 'The selected barangay',
      target: 'app-damage-board aside.bpanel',
      body: 'Families and houses damaged, needs reported and files attached. Review opens a submitted report for a decision; Open shows it.',
    },
    {
      title: 'Assessments',
      target: 'app-damage-board section:has(#dl-h)',
      body: 'Every report in a table. Search by barangay. Review shows on submitted reports when your access allows.',
    },
  ],

  'sakuna/reports-and-executive': [
    {
      title: 'What this page is for',
      body: 'One screen for the Mayor and council: incidents, people in centers, damage reports, preparedness, low stock and relief given.',
    },
    {
      title: 'Views and filters',
      target: 'app-reports-board .viewrow',
      body: 'Overview is these charts; Reports holds saved reports. Period and Barangay change the figures. Details says what the period covers and what is not known yet.',
    },
    {
      title: 'Incidents',
      target: 'app-reports-board section.strip',
      body: 'Active incidents by phase, from Received to Closing, and how many closed in the period.',
    },
    {
      title: 'The other cards',
      target: 'app-reports-board div.rx',
      body: 'People in centers, damage reports, preparedness and low stock as of now. Relief given follows the period and can be downloaded.',
    },
    {
      title: 'Make a report',
      target: 'app-reports-board app-page-frame .btn.light',
      body: 'Report starts a new saved report. You only see it when your access allows.',
    },
  ],

  'sakuna/faq': [
    {
      title: 'What this page is for',
      body: "How staff read Sakuna figures and records. It is for staff only; residents never see it. The residents' questions are in Support, Help & FAQ.",
    },
    {
      title: 'Topics',
      target: 'app-sakuna-faq nav.topics',
      body: 'Pick a topic to open its questions. One topic is open at a time.',
    },
    {
      title: 'Search the guide',
      target: 'app-sakuna-faq section.find',
      body: 'Type a word, such as stock or draft. Answers whose question holds the words come first, with the words marked. While searching, a topic narrows the results.',
    },
    {
      title: 'The questions',
      target: 'app-sakuna-faq details.group',
      body: 'Click a question to read its answer.',
    },
  ],

  // Balita, App content and Notifications.
  'balita/events': [
    {
      title: 'What this page is for',
      body: 'The events residents see in the app, with their date, venue and how many residents marked them Interested.',
    },
    {
      title: 'Add an event',
      target: 'app-live-content-board app-page-frame .btn.gold',
      body: 'New event opens the form: title, dates, time, venue, category, whether it is free, and a summary. You only see the button when your access allows.',
    },
    {
      title: 'Filter and search',
      target: 'app-live-content-board .toolbar',
      body: 'Show all events, or only Draft, Published or Archived ones, with how many are at each. Search finds an event by its words.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board .scroll-x',
      body: 'Click an event to see it beside the list. Publish a draft to show it in the app, or Archive a published one to take it off. Archived events stay on record.',
    },
  ],

  'balita/categories-and-tags': [
    {
      title: 'What this page is for',
      body: 'The categories that group Balita posts and events, so residents can filter them in the app.',
    },
    {
      title: 'Add a category',
      target: 'app-live-content-board app-page-frame .btn.gold',
      body: 'New category asks for a name, a short note for staff on what it is used for, and its order in the app. You only see the button when your access allows.',
    },
    {
      title: 'Hidden categories',
      target: 'app-live-content-board section.card > p.muted',
      body: 'Hiding a category keeps it on the posts and events that already have it, but it is no longer offered for new ones. Show again brings it back.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board .scroll-x',
      body: 'Each category with what it is used for and how many posts and events have it. Click one to see it, edit it, or hide it.',
    },
  ],

  'app-content/home-banners': [
    {
      title: 'What this page is for',
      body: "The pictures staff add to the app's Home slideshow. They come after the app's own three slides, in this order.",
    },
    {
      title: 'Add a banner',
      target: 'app-live-content-board app-page-frame .btn.gold',
      body: 'New banner opens a form that asks for a picture, a description that is read aloud, a caption, an optional link and its place in the order. You only see the button when your access allows.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board .scroll-x',
      body: 'Each banner with its caption, order and status: Draft, Live or Hidden. Click one to open it.',
    },
    {
      title: 'Publish, hide or delete',
      body: 'Edits to a live banner wait as changes until someone presses Publish; Discard changes keeps the live copy. Hide takes a banner out of the app. Only a banner that is not live can be deleted.',
    },
  ],

  'app-content/tab-pop-up-posters': [
    {
      title: 'What this page is for',
      body: 'The poster that pops up when a resident opens a tab in the app, such as Home, Balita or Events.',
    },
    {
      title: 'Add a pop-up',
      target: 'app-live-content-board app-page-frame .btn.gold',
      body: 'Press New pop-up for a tab that has none, and fill in the form. Each app tab can have only one. To change a pop-up, open it in the list and press Edit.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board .scroll-x',
      body: 'Each pop-up with its tab, who it is shown to (everyone or verified residents only) and its status. Click one to open it.',
    },
    {
      title: 'Publish, hide or delete',
      body: 'Edits to a live pop-up wait as changes until someone presses Publish; Discard changes keeps the live copy. Hide takes it out of the app. Only a pop-up that is not live can be deleted.',
    },
  ],

  'app-content/welcome-screens': [
    {
      title: 'What this page is for',
      body: 'The screens a resident swipes through when they first open the app: a picture and two lines of words on each.',
    },
    {
      title: 'The screens',
      target: 'app-live-content-board .scroll-x',
      body: 'Each screen with its first and second line and its status. There is a fixed set, so no screens are added or deleted here.',
    },
    {
      title: 'Change a screen',
      body: 'Click a screen, then Edit to change its picture or words. The change waits until someone presses Publish; Discard changes keeps what the app shows now.',
    },
  ],

  'notifications/broadcasts': [
    {
      title: 'What this page is for',
      body: "Notices sent to residents' phones and app inbox, now or at a set time, to the whole LGU or only some barangays.",
    },
    {
      title: 'Send a broadcast',
      target: 'app-live-broadcasts .acts > button.primary',
      body: 'New broadcast opens the form: title, message, where it shows in the app, its kind, the barangays, and when to send. You only see the button when your access allows.',
    },
    {
      title: 'The list',
      target: 'app-live-broadcasts section.card',
      body: 'Each broadcast with how many residents it reached. Click a title to read it or copy it. Balita and Events notices only reach residents who turned them on. Cancel stops one not sent yet.',
    },
    {
      title: 'Post a notice to all staff',
      target: 'app-live-broadcasts app-announce-notice',
      body: 'A notice for every staff person, such as planned maintenance. They see it under System updates in their notifications. Only the Super Admin sees this button.',
    },
  ],

  'notifications/templates': [
    {
      title: 'What this page is for',
      body: 'The messages the app sends by itself, such as when a request is approved or a payment is confirmed.',
    },
    {
      title: 'Active or paused',
      target: 'app-live-content-board .toolbar',
      body: 'Show all templates, or only Active or Paused ones. A paused template sends no phone alert, but the message still shows in the app. The Delivery log shows it as held.',
    },
    {
      title: 'The templates',
      target: 'app-live-content-board .scroll-x',
      body: 'Each template with when it is sent and when it was last changed. Click one to see what residents get, then Edit to change the words, go back to the standard wording, or pause it.',
    },
  ],

  'notifications/delivery-log': [
    {
      title: 'What this page is for',
      body: 'What happened to each phone notification the portal sent, newest first.',
    },
    {
      title: 'Filter by result',
      target: 'app-live-delivery-log .chips',
      body: 'Sent to a phone, No phone, Turned off by resident, Held because the template is paused, or Failed, with how many are at each.',
    },
    {
      title: 'Find a resident',
      target: 'app-live-delivery-log .search',
      body: 'Search by name or request number to see whether one resident got a notice. You only see this when you can open the resident registry.',
    },
    {
      title: 'Each notification',
      target: 'app-live-delivery-log section.card',
      body: 'When it was sent, what it was about, the barangay, the result, and how it went out. A failed one shows the reason under its result.',
    },
    {
      title: 'More pages',
      target: 'app-live-delivery-log app-pager',
      body: 'Move between pages of the log with the arrows.',
    },
  ],

  // Directory and Support.
  'directory/offices-and-heads': [
    {
      title: 'What this page is for',
      body: 'The municipal offices residents see in the app, with each office head, phone, and what the office handles.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board section.card',
      body: 'Each office with its head, phone, and whether the app shows it. Click a row to see all its details beside the list.',
    },
    {
      title: 'Change an office',
      body: 'Open an office, then Edit to change its details, what it handles, its order, or whether the app shows it. Delete removes it. You only see these when your access allows.',
    },
    {
      title: 'Add an office',
      target: 'app-live-content-board app-page-frame .banner > .wrap',
      body: 'New office adds one. The count beside it says how many offices are listed. You only see New office when your access allows.',
    },
  ],

  'directory/elected-officials': [
    {
      title: 'What this page is for',
      body: 'The elected officials listed in the app: executives, Sangguniang Bayan members and ex officio members.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board section.card',
      body: 'Each official with their position, kind, term, and whether the app shows them. Click a row to see the details beside the list.',
    },
    {
      title: 'Change an official',
      body: 'Open an official, then Edit to change their details, order, or whether the app shows them. Every official needs a source, such as the certificate of canvass. You only see Edit when your access allows.',
    },
    {
      title: 'Add an official',
      target: 'app-live-content-board app-page-frame .banner > .wrap',
      body: 'New official adds one. The count beside it says how many are listed. You only see New official when your access allows.',
    },
  ],

  'directory/office-hours': [
    {
      title: 'What this page is for',
      body: 'When offices are open. There are two schedules: the 4-day work week, and the 5-day work week for the offices marked "Open five days a week" in Offices & heads.',
    },
    {
      title: 'The two schedules',
      target: 'app-live-hours .cards',
      body: 'Each card lists the days of the week with their opening and closing times, or Closed.',
    },
    {
      title: 'Change hours',
      target: 'app-live-hours section.card button.btn',
      body: 'Tick the days that are open, set when each opens and closes, then Save hours. If someone else saved first, the page warns you and marks what changed.',
    },
  ],

  'directory/barangay-halls': [
    {
      title: 'What this page is for',
      body: 'One hall per barangay, as residents see it in the app. The count in the banner says how many are listed.',
    },
    {
      title: 'The list',
      target: 'app-live-content-board section.card',
      body: 'Each hall with its barangay, captain, contact, and whether the app shows it. Click a row to see the address and hours beside the list.',
    },
    {
      title: 'Change a hall',
      body: 'Open a hall, then Edit to change its name, address, captain, contact, hours note, or whether the app shows it. Halls are not added or deleted here. You only see Edit when your access allows.',
    },
  ],

  'support/help-and-faq': [
    {
      title: 'What this page is for',
      body: 'The questions and answers residents read in the app, under Help & Support. This is for residents, not the Sakuna staff guide.',
    },
    {
      title: 'Filter and search',
      target: 'app-live-content-board .toolbar',
      body: 'Show all questions, only Published ones, or Drafts, which the app does not show. Search looks through the questions, answers and sections.',
    },
    {
      title: 'The questions',
      target: 'app-live-content-board section.card',
      body: 'Each question with its section, when it was updated, and its status. Click a row to read the answer, then Edit or Delete it.',
    },
    {
      title: 'Add a question',
      target: 'app-live-content-board app-page-frame .banner > .wrap',
      body: 'New question adds one. Save it as Draft to keep it out of the app until it is ready. You only see New question when your access allows.',
    },
  ],

  'support/privacy-requests': [
    {
      title: 'What this page is for',
      body: "Residents' requests to see, correct or delete their data. Each one has a due date, and an overdue one is marked.",
    },
    {
      title: 'Filter by status',
      target: 'app-live-content-board .toolbar',
      body: 'All, Pending Review, Under Verification, Released or Rejected, with how many are listed.',
    },
    {
      title: 'Handle a request',
      target: 'app-live-content-board section.card',
      body: "Open a request. First record how the resident's identity was checked, then Complete it with what was done, or Decline it with a reason. The resident is told in the app.",
    },
    {
      title: 'Record a request',
      body: 'Use Record a request when a resident asks by e-mail or at the counter. It then follows the same steps.',
    },
  ],

  // Access control and System settings (the pages of 26 Dec 2026).
  'access/admin-users': [
    {
      title: 'What this page is for',
      body: 'Everybody with a staff account: their role, their barangays, what they can open, and what still has to be done for them.',
    },
    {
      title: 'Who needs something',
      target: 'app-live-admin-users .quick',
      body: 'Each choice shows only some people, with how many: no email yet, no barangay yet, opens nothing yet, needs an office. A choice with nobody in it is not shown.',
    },
    {
      title: 'Find somebody',
      target: 'app-live-admin-users .ttools',
      body: 'Search by name, email or role, or filter by office, role, barangay and status. Click a name to open that person.',
    },
    {
      title: 'One person',
      body: 'Here you change the role and the barangays in one step, open what they can do, or turn the account off. You only see what your access allows.',
    },
    {
      title: 'Create staff account',
      target: 'app-live-admin-users app-page-frame .banner > .wrap',
      body: 'Adds a new person who can sign in to the portal. You only see the button when your access allows.',
    },
  ],

  'access/roles': [
    {
      title: 'What this page is for',
      body: 'What each role can open and do, whose records its people see, and which emergency contacts. A person gets all of it when they are given the role.',
    },
    {
      title: 'Find a role',
      target: 'app-roles-list .ttools',
      body: 'Search by role or office. The choices in the green top show some of the roles. Click a role to open it on its own page.',
    },
    {
      title: 'Change a role',
      body: 'On a role, change any part and press Save once. New people get the change by themselves. The people who already hold the role keep what they have, until you give them the changed role.',
    },
    {
      title: 'Give a role to people',
      body: 'The tab People shows who holds the role. There you can give it to several people at once.',
    },
    {
      title: 'New role',
      target: 'app-roles-live app-page-frame .banner > .wrap',
      body: 'Makes a new role step by step. Start from a role that is nearly right, and only the title is left to fill in.',
    },
  ],

  'access/audit-log': [
    {
      title: 'What this page is for',
      body: 'Who did what in the portal and the app, newest first, day by day.',
    },
    {
      title: 'Which days',
      target: 'app-live-audit-log .quick',
      body: 'Today, yesterday, the last 7 days, or the days you choose. Personal files opened shows who looked at an ID photo or another private file.',
    },
    {
      title: 'Who and which record',
      target: 'app-live-audit-log .vfields',
      body: 'Pick one person under Who, or one kind of record under Record. Clear shows everything again.',
    },
    {
      title: 'The lines',
      target: 'app-live-audit-log section.card',
      body: "Click a line to see that record's whole history: what it was before and what it became.",
    },
  ],

  'settings/barangays': [
    {
      title: 'What this page is for',
      body: 'Who to call in each barangay, how many people are registered there, and whether it has staff of its own.',
    },
    {
      title: 'Find a barangay',
      target: 'app-live-barangays .ttools',
      body: 'Search by barangay or captain, show only some of them, or sort them.',
    },
    {
      title: 'One barangay',
      target: 'app-live-barangays section.bcard',
      body: 'Click a barangay to see its captain and hall, its staff, its evacuation centers and its registered residents, each with a link to the page behind it.',
    },
  ],

  'settings/status-labels': [
    {
      title: 'What this page is for',
      body: 'What each status means for the resident, who acts next, and how it goes on.',
    },
    {
      title: 'The way of a request',
      target: 'app-live-status-labels section.card',
      body: 'The steps of a request from the first one to the last.',
    },
    {
      title: 'All labels',
      target: 'app-live-status-labels section.bcard',
      body: 'Every status, with what it means and whether the resident can still cancel. The words are the same in the app and in the portal.',
    },
  ],

  'settings/branding': [
    {
      title: 'What this page is for',
      body: 'The names, the seal and the colors that the app and the portal show.',
    },
    {
      title: 'Names and seal',
      target: 'app-live-branding section.card',
      body: "The municipality's official seal and the names residents and staff read. Nothing is changed on this page.",
    },
  ],

  'settings/data-retention': [
    {
      title: 'What this page is for',
      body: 'How long each kind of record is kept, and when it is deleted.',
    },
    {
      title: 'The rules',
      target: 'app-live-retention section.rules',
      body: 'Each kind of record with its rule. Without a rule, the records are kept for good.',
    },
    {
      title: 'Change a rule',
      target: 'app-live-retention section.rules',
      body: 'Before you save, the page says what would be deleted and from when. Look at it well: what is deleted cannot be brought back.',
    },
    {
      title: 'The daily clean-up',
      target: 'app-live-retention .pair',
      body: 'When the last clean-up ran, what it always deletes after a fixed time, and what is always kept.',
    },
  ],
};
// The same page, opened from the account menu by staff without Settings (26 Dec 2026).
PAGE_GUIDES['account/status-labels'] = PAGE_GUIDES['settings/status-labels'];
