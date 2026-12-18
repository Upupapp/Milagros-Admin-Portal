/**
 * Sakuna FAQ (FE-17, owner decision of 13 Nov 2026): how staff read Sakuna figures and records without misreading them
 * during a disaster. The notes that used to sit on each Sakuna screen ("Unknown is not zero", "A reservation is not an
 * arrival", "Empty is not an all-clear" …) were moved here, merged and written plainly. Their meaning must stay exact.
 *
 * This is for staff only. It is not the residents' Help & FAQ (Support › Help & FAQ), which the app shows to residents.
 * Edit the text here; the page (`pages/sakuna-faq.ts`) renders whatever this file holds.
 */

export interface FaqItem {
  /** Stable anchor: `/sakuna/faq#<id>` opens this answer. */
  id: string;
  q: string;
  /** One paragraph per entry. */
  a: string[];
  /** The Sakuna screens the answer is about. */
  where: string;
}

export interface FaqGroup {
  /** Stable anchor: `/sakuna/faq#<id>` opens this group. */
  id: string;
  title: string;
  items: FaqItem[];
}

export const SAKUNA_FAQ: FaqGroup[] = [
  {
    id: 'figures',
    title: 'Reading figures',
    items: [
      {
        id: 'unknown-not-zero',
        q: 'Is a blank, "Unknown" or withheld figure the same as zero?',
        a: [
          'No. Unknown is not zero, and a blank count means unknown. A count is zero only when someone recorded a zero from a source, such as a counted empty batch or a sourced head count. Nothing is assumed: not an empty list, not a zero opening, not a decision. Missing support details mean unknown, not none, and a restriction that is not recorded is no proof that there is none.',
          'When details are withheld from your access, or are offline or not loaded, that says nothing about what exists. There may still be records, original files, history events, sources, people in a center, a policy or an approval.',
        ],
        where:
          'Command overview, Center readiness, Center configuration, Original evidence, Relief stock, Stock correction, Damage & needs, the sample tools',
      },
      {
        id: 'empty-list',
        q: 'A list is empty or shows one page. Does that mean there is nothing else?',
        a: [
          'No. A list shows only what your offices, barangays and assignment let you see, and what has loaded so far. An empty list does not mean there are no incidents, history events, needs or ledger movements: there may be records outside your access, private drafts, or a read that failed.',
          'A loaded page is not a municipality-wide total. Use Load more for the next page.',
        ],
        where: 'Incident queue, Submitted relief needs, Relief stock ledger, Damage & needs, Center administrative review',
      },
      {
        id: 'as-of',
        q: 'Are the counts on these screens live?',
        a: [
          'No. Each count is what the server held when it was read ("Last checked", "Server checked", "As of"). It is not a live head count or a fresh physical observation, and it may already be out of date. A recorded status is not someone checking the person now.',
          'A lookup or a comparison shows one moment. It is no guarantee that it still holds, and it gives no authority or approval to act. Read again before you rely on a figure, and check the physical records again before any physical action.',
        ],
        where: 'Family registry, Record departures, relief QR lookup, the sample tools',
      },
      {
        id: 'drafts',
        q: 'Does a saved draft count as done?',
        a: [
          'No. A saved draft is not a submitted request, a check-in or validated evidence. Saving or opening a draft does not send a command, record an arrival, or approve, reserve, promise or deliver relief. Draft history is not a stock movement ledger.',
          'In the sample tools, only recorded arrivals change presence and counts. A draft, a confirmation, a planning fit or an unknown result is not a check-in.',
        ],
        where: 'Relief references & family drafts, Check in, Damage & needs, Sample arrival',
      },
      {
        id: 'history',
        q: 'Does a past decision, review or event show where things stand now?',
        a: [
          'No. A past event is not the current status. A previous review kept as history does not approve a closure now, and old decision text alone does not show that a decision still applies. Open the record to see its current state.',
        ],
        where: 'Incident closure, Center readiness, Center administrative review',
      },
      {
        id: 'summed',
        q: 'Do summed counts tell me how many households or people are affected?',
        a: [
          'No. Reported household and people counts are summed across reports. Reports can overlap and their references are not deduplicated or verified, so a sum is not a count of unique households or people.',
          'When identity coverage is incomplete, the identified count is not the total affected population, and no claim is made that every barangay has reported. Incident counts are recorded cases, not population or hazard coverage.',
        ],
        where: 'Command overview, Damage & needs summary, the command practice screen',
      },
      {
        id: 'overview-charts',
        q: 'How do I read the Sakuna overview charts?',
        a: [
          'Incident trend: reports from Command & response and from the older app are drawn as separate layers. The number over each day is the two together.',
          "Evacuation movements: arrivals and transfers in sit above the line; check-outs and transfers out sit below it. The label is the day's net change.",
          'Response times: each row has its own scale. Older-app cases adopted into Command & response are left out. The steps are a breakdown; they do not add up to the times above them.',
        ],
        where: 'Sakuna overview',
      },
      // UI review FE-07 (3 Dec 2026): the two notes moved here from the Sakuna overview's Incident pipeline.
      {
        id: 'older-app-counted-apart',
        q: 'Why are older-app incident reports counted apart?',
        a: [
          'Reports filed in the older app keep their own statuses (New, Acknowledged, Closed). They are not command cases, so they are never added to the command phases. The overview names them on their own line, and only when there are any.',
          'An older-app report that staff adopt into Command & response becomes a command case under the same incident number and is counted with the command phases from then on.',
        ],
        where: 'Sakuna overview, Incident reports',
      },
      {
        id: 'pipeline-open-now',
        q: 'Why does the Incident pipeline count open cases now but Closed only in the date range?',
        a: [
          'Received, Validated, Dispatched, Responding and Closure review are the incidents open now, whatever the dates. They are the same incidents as the Incident queue, the map and the "active now" figure, so the numbers agree.',
          'Closed counts the cases from the dates chosen above that are closed now, so it changes when you change the range.',
        ],
        where: 'Sakuna overview',
      },
      {
        id: 'overview-filters',
        q: 'Which Sakuna overview blocks ignore the filters?',
        a: [
          'The incident type filter does not apply to the evacuation centers block (approved centers, fullest first), to evacuation movements, or to relief (releases, low stock and requests waiting for review).',
          'Advisories show their states as stored: neither the barangay nor the incident type filter applies.',
        ],
        where: 'Sakuna overview',
      },
    ],
  },
  {
    id: 'incidents',
    title: 'Incidents & response',
    items: [
      {
        id: 'resource-ready',
        q: 'A response resource shows as ready or available. Is it assigned and fit for the job?',
        a: [
          'Not necessarily. A current readiness check does not certify that a resource is physically suitable, and a resource whose readiness is unknown is not available.',
          'Showing as available is not the same as being assigned: all resources and people are checked together when you dispatch. Resource units assigned to incidents are not a count of responders.',
        ],
        where: 'Teams & assets, Dispatch, the command practice screen',
      },
      {
        id: 'destination',
        q: 'Does a proposed destination or an office hand-off mean evacuees are admitted to a center?',
        a: [
          'No. A proposed destination is not a center reservation, not admission to a center and not an approved route. Typing one does not mean the center has room; its capacity and accessibility still need confirming.',
          "Office coordination, including the receiving office's acknowledgment, is never center admission.",
        ],
        where: 'Dispatch, Incident queue, Transport manifest and admission evidence, Family registry',
      },
      {
        id: 'admission-evidence',
        q: 'What shows that transported people were admitted?',
        a: [
          'Only a completed physical admission (a recorded arrival or destination receipt) linked to the recorded trip. A dispatch, an office acknowledgment or a family registration does not establish physical admission.',
          'Linking evidence does not admit people again or change occupancy, and later movement does not erase an admission already recorded. If current movement is unavailable, that does not mean the people departed or that the center is empty.',
          'Registrations have no event field, so a missing event does not mean a match.',
        ],
        where: 'Transport manifest and admission evidence',
      },
      {
        id: 'caller',
        q: 'A caller gave a name or an ID. Is that family now linked?',
        a: [
          'No. What a caller says does not create or link a family record. Looking up a resident and verifying them are separate steps. A reported ID does not link or copy a family, and gives no access to household or medical details.',
        ],
        where: 'Add a report, the command practice screen',
      },
      {
        id: 'location',
        q: 'Can I plan a route from the coordinates on a report?',
        a: [
          'Not on their own. The staff form records where a location came from; it does not request GPS or confirm a device fix, and a manual location stays unverified until checked. No route is worked out for you: map and navigation need authoritative location services. Do not infer a safe route from coordinates.',
        ],
        where: 'Add a report, the command practice screen',
      },
      {
        id: 'evidence',
        q: "Does a file's name, size or check code mean the evidence was checked?",
        a: [
          "No. File details alone do not count as checking or reviewing evidence; open the original. A file's identity does not establish its authenticity or safety, an assessor's qualification or any authority to admit people, and a file on its own is not a qualification. A virus scan result does not prove that a file is clean.",
          'Original files stay private and their history is kept. Copies from the older app are labeled as copies. Saved proposal inputs and original files are administrative evidence only.',
        ],
        where: 'Incident evidence, Original evidence, Center administrative review',
      },
    ],
  },
  {
    id: 'centres',
    title: 'Evacuation centers & evacuees',
    items: [
      {
        id: 'centre-profile',
        q: 'What does a center profile confirm?',
        a: [
          'Only what an administrator reported. Declared status and capacity do not confirm safe admission, current occupancy, usable space or navigation: reported capacity is a claim. A supplied location or map point is not a reviewed destination: it does not confirm safety, open admissions, available space or a safe route, and does not authorize navigation or admission.',
          'Uploading or sharing a profile does not verify its coordinates, confirm safe admission, establish usable capacity, or approve admission, safety or navigation. Facilities and services are reported by staff, not independently verified or certified: "not confirmed" stays unknown, and a service reported unavailable is a gap, not a measure of capacity.',
        ],
        where: 'Center profiles, Upload center profiles, Centers, Center configuration',
      },
      {
        id: 'readiness-config',
        q: 'Does an approved readiness declaration or a saved configuration open a center for admission?',
        a: [
          'No. Approving a readiness declaration does not admit, move or reserve anyone; arrivals are still recorded in the arrival screen. Center configuration is administrative only: it is not official approval or certification, and usable capacity and physical admission are not part of it.',
          'Saving or binding evidence does not certify a claim or verify its authority. A practice administrative review does not open a center, admit people, reserve capacity, place members, or change stock or the app.',
        ],
        where: 'Center readiness, Center configuration, Center administrative review',
      },
      {
        id: 'capacity',
        q: 'How much space is really left in a center?',
        a: [
          'Capacity residual is not a guarantee of assignable beds: room and support requirements may be tighter. On the Command overview, the capacity quantities cover only the comparable centers it counts.',
          'Bed and family counts are not limits on people, and a center without a known unsupported need is not thereby suitable for every person. No placements, rooms or zones on record does not mean the center is empty or that space is available: a sourced head count is still needed.',
        ],
        where: 'Command overview, Center readiness, Center configuration, Evacuation planning',
      },
      {
        id: 'registration',
        q: 'A family is registered or found in the registry. Have they arrived?',
        a: [
          'No. Registration, finding a family, identity verification, a QR check, saved preparation, a readiness approval or a planning fit does not record an arrival or change occupancy. Only the arrival screen records who is in a center. A departure preparation does not prove that the family is present or that a valid transfer exists, and missing center authority is not a placement.',
          'The family registry lists registered identities. It is not an evacuation head count, and an empty registry does not mean there are no evacuees.',
        ],
        where: 'Family registry, Check in, Family transfer, Sample arrival',
      },
      {
        id: 'family-reference',
        q: 'What does a family record reference or its QR prove?',
        a: [
          'Only which record to open. It is not a signed Resident ID, proof of identity, physical presence, a check-in or approval to admit. Verify each person and record the admission separately.',
        ],
        where: 'Family registry, Check in',
      },
      {
        id: 'reservations',
        q: 'Are reserved places counted as people in the center?',
        a: [
          'No. A reservation is not an arrival. Reserved people may still be at their origin or in transit; never add them to admitted occupancy.',
        ],
        where: 'Receiving inbox, Evacuee monitoring',
      },
      {
        id: 'people-families',
        q: "Why don't the people and family counts move together?",
        a: [
          'They are separate counts, as are reserved arrivals and zone capacities. A family counts as present while at least one member is present, and members who have not arrived are not counted. One member leaving does not remove the family from the count, and a room can lose its last family member while the family is still elsewhere in the center.',
        ],
        where: 'Record departures, Family transfer, Evacuee monitoring, Centers',
      },
      {
        id: 'no-stay',
        q: 'A person has no recorded stay. Does that mean they are not in the center?',
        a: [
          '"No recorded stay" means the registry has no stay record for that person; it does not prove physical absence. An archived or expired admission source does not by itself require anyone to remain, and when a departure is blocked until the records are reconciled, that does not mean the people must stay.',
          'Admission warnings are separate from the exit rules.',
        ],
        where: 'Check in, Record departures, Sample checkout',
      },
      {
        id: 'assistance',
        q: 'Does recorded assistance mean the family received help or goods?',
        a: [
          "No. An assistance record is administrative: it does not prove delivery or stock delivery, and it does not close, fulfill or link to a resident's request. Residents' requests stay Requested; they are not reservations or deliveries. An empty assistance list is not a count of deliveries.",
        ],
        where: 'Family registry',
      },
    ],
  },
  {
    id: 'relief',
    title: 'Relief & stock',
    items: [
      {
        id: 'eligibility',
        q: 'What makes a family eligible for relief?',
        a: [
          "The system's evaluation of the published program rules, followed by a person's decision. A request, the requested quantity, the family's identity, a catalog choice, a relief cycle, a saved draft, an administrative recommendation or the stock on hand does not establish eligibility or entitlement, and unknown rules do not mean eligible.",
          'A relief QR only reads a request reference. It does not establish eligibility, verify the person presenting it, approve relief or record a handover. Scanning it or opening a page never creates assistance.',
        ],
        where: 'Relief drafts, Submitted relief needs, Relief assessment, QR distribution lookup, Program rules',
      },
      {
        id: 'approval',
        q: 'Does an "Eligible" result, a started review or published rules mean relief is approved?',
        a: [
          'No. An eligible result is not a manual approval, a stock reservation or a handover. Starting an assessment records who began the review; it is not an exclusive claim, an eligibility decision or an approved allocation, and it does not move stock.',
          'Review records do not approve entitlement or reserve stock, and a coverage review is not proof of handover. Publishing program rules does not approve a request or move stock.',
        ],
        where: 'Submitted relief needs, Relief assessment, Relief coverage, Relief decision, Staff draft reviews, Program rules',
      },
      {
        id: 'handover',
        q: 'Approved, reserved, released: when have the goods reached the family?',
        a: [
          'Only when the receipt is recorded. Approval, a stock hold, warehouse release, delivery and verified receipt are separate records. A reservation holds stock apart from what is on hand; it is not an issue or a handover.',
          "Warehouse release does not prove delivery to the destination, and a planned carrier, a route, an identity match or an approval does not prove the goods were handed over. A consignment to a center is not an individual family's confirmed distribution.",
        ],
        where: 'Relief decision, Physical relief records, Relief operations',
      },
      {
        id: 'coverage',
        q: 'No coverage entries show for a family. Have they had no assistance?',
        a: [
          'Not necessarily. An empty coverage list, page or source is not proof that no assistance was given, unless the full authorized check is complete. Loading pages is not a completed source review, and a mapping does not establish complete coverage or a current eligibility result.',
        ],
        where: 'Relief assessment, Relief coverage, Relief distribution',
      },
      {
        id: 'stock-levels',
        q: 'How do I read stock balances?',
        a: [
          'Unknown balances are not zero. Available is the recorded balance after reservations and quarantine; it does not make anyone eligible for relief.',
          "On the Command overview, ledger unheld is not issuable stock: check each lot's expiry, unit and reference first. Quantities keep their recorded unit and precision, and quantities in different units are never added together.",
        ],
        where: 'Relief stock, Command overview, Relief operations',
      },
      {
        id: 'stock-changes',
        q: 'Does a new batch, a stock count or a cancelled release change what is on hand?',
        a: [
          'A new batch is an empty reference: it records no delivery, count, eligibility or usable stock, and a past or unknown expiry does not become usable when the batch is created. Current stock can still change through later recorded movements.',
          'A stock correction is a physical count, not a receipt, return, replacement or distribution. Counting never renews an expiry or makes stock issuable. Receipts at a destination do not add warehouse stock, and expiry after release is not a stock return.',
        ],
        where: 'Create inventory batch, Physical stock correction, Program rules, Relief operations',
      },
    ],
  },
  {
    id: 'damage',
    title: 'Damage & needs',
    items: [
      {
        id: 'preliminary',
        q: 'Which damage figures go into situation reports?',
        a: ['Validated figures only. Preliminary figures are always kept apart from validated ones.'],
        where: 'Damage & needs',
      },
      {
        id: 'proposed',
        q: 'Does a proposed resource on an assessment mean help was sent?',
        a: [
          'No. Proposed resources and references stay pending and unverified. They never prove that resources were approved, allocated, reserved or delivered.',
        ],
        where: 'Damage & needs',
      },
      {
        id: 'needs',
        q: 'No needs are listed. Are all needs met?',
        a: ['No. An empty needs list, or missing data, does not establish that all needs are met.'],
        where: 'Damage & needs, Reports',
      },
      {
        id: 'damage-summary',
        q: 'What does the damage summary cover?',
        a: [
          'The current records. It is not a report for a past date, and older submission snapshots are not extra assessments. Selecting families on an assessment is not an admission or a household verification.',
        ],
        where: 'Damage & needs',
      },
    ],
  },
  {
    id: 'preparedness',
    title: 'Preparedness & household support',
    items: [
      {
        id: 'planning',
        q: 'Does a completed planning check mean transport, center space or stock is available?',
        a: [
          "No. Planning checks do not prove that transport, center capacity, stock or delivery is available. Completing a check, confirming readiness or saving an assistance plan never reserves resources or a vehicle, and never dispatches a team. Staff planning checks are separate from residents' tasks.",
        ],
        where: 'Barangay preparedness, Household support',
      },
      {
        id: 'publish-risk',
        q: "Does validating a barangay's assessment show its risk to residents?",
        a: [
          'No. Validation alone does not publish risk to residents; publishing is a separate step. Private counts, references and staff checks are not the risk residents see.',
        ],
        where: 'Barangay preparedness',
      },
      {
        id: 'hazard-order',
        q: 'Is the order of barangays an official hazard ranking?',
        a: [
          'No. It is not an official hazard score: barangays are sorted by their recorded categories, and pending and unassessed records are kept apart. The household support link opens the households you may see, not a list of exposed households.',
        ],
        where: 'Barangay preparedness',
      },
      {
        id: 'readiness',
        q: 'How is a barangay’s readiness counted on Risk profiles?',
        a: [
          'Readiness is the number of the five planning checks marked Complete: 5 reads Ready, 3 or 4 Partly ready, 0 to 2 Needs support. It counts only for a validated assessment whose review date has not passed. A pending assessment reads Not official yet, and an expired review reads Review expired; neither is counted. Open and Not reviewed checks are shown apart, and Not reviewed is never read as zero.',
          'Population, incidents and reported center capacity never enter readiness. Registry counts and incidents show only with Residents or incident access; without it the panel says so. A count of 1 to 4 people in one barangay shows as <5.',
        ],
        where: 'Barangay preparedness › Risk profiles',
      },
      {
        id: 'preferences',
        q: "Does a family's preferred pickup, transport or center reserve anything?",
        a: ["No. Residents' preferences are kept apart from the staff proposal and never reserve resources."],
        where: 'Household support',
      },
    ],
  },
  {
    id: 'advisories',
    title: 'Advisories',
    items: [
      {
        id: 'all-clear',
        q: 'No advisory is listed. Is that an all-clear?',
        a: ['No. An empty advisory list is not an all-clear.'],
        where: 'Advisories & alerts',
      },
      {
        id: 'delivery',
        q: 'An advisory is published or sent. Did residents get it?',
        a: [
          'Not necessarily. Publishing, outreach and message delivery are separate steps. Publication does not prove delivery or acknowledgment. A municipality-wide advisory is counted separately and does not mark every community as covered.',
          "Queued means waiting to be processed; sent means handed to a provider; delivered needs the provider's receipt. Failed and unknown stay separate. A queued message, prepared text, an inbox notice from an older advisory, or no provider attempts is not proof of delivery, and a community focal person's confirmation never turns a provider status into delivered. While the message provider is not connected, nothing proves that a phone got the message.",
        ],
        where: 'Advisories & alerts, Command overview',
      },
      {
        id: 'targeting',
        q: 'How do I read community targeting?',
        a: [
          'Each targeted community is counted once across the current advisories. The figures are not a resident or barangay coverage percentage: the whole population and the actual reach are unknown. "Without community-targeted publication" means no current advisory targets that community in your scope.',
          'Listed communities and their members are kept apart from typed-in purok names. A typed purok does not confirm who lives there.',
        ],
        where: 'Command overview, Advisories & alerts',
      },
      {
        id: 'no-office',
        q: 'Advisories & alerts says no advisory office is assigned to me. Is anything live?',
        a: [
          'You may not be seeing it. The advisory list shows only the advisories of the offices assigned to you, so with none it lists nothing, even while advisories are reaching residents. An administrator assigns offices under Access control › Admin users › Office assignments.',
        ],
        where: 'Advisories & alerts, Sakuna overview',
      },
      {
        id: 'older-way',
        q: 'Why does the summary leave out some advisories that are in effect?',
        a: [
          'The figures count the advisories the advisory list shows. An advisory sent the older way is not in that list, so it is named on its own line and not added to the counts.',
        ],
        where: 'Advisories & alerts, Sakuna overview',
      },
      {
        id: 'not-recorded',
        q: 'Why is there no figure for scheduled advisories, advisory categories or confirmed delivery?',
        a: ['They are not recorded, so they are not shown.'],
        where: 'Advisories & alerts',
      },
      {
        id: 'sms',
        q: 'The SMS text fits the length. Does it say the same as the full advisory?',
        a: [
          "Not on that basis. Whether it says the same needs a person's review. Its length or character count proves neither that, nor provider certification, nor actual reach.",
        ],
        where: 'Advisories & alerts',
      },
    ],
  },
  {
    id: 'directory',
    title: 'Hotlines & directory',
    items: [
      {
        id: 'contact-verified',
        q: 'Is every contact in the coordination directory verified?',
        a: ['No. Verification and publication are separate steps. An internal proposal on the list is not a publicly verified contact.'],
        where: 'Coordination directory',
      },
      {
        id: 'contact-availability',
        q: "What does a contact's availability tell me?",
        a: [
          'Only what was reported. Availability, its source and its expiry are kept apart from verification, and availability expires on its own. Unknown availability does not confirm that the service can respond, and finding no matching contacts does not mean emergency services are unavailable.',
        ],
        where: 'Coordination directory',
      },
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    items: [
      {
        id: 'report-ready',
        q: 'Does a report, a validated stage or a finished plan mean operations are ready?',
        a: ['No. None of these means operations are ready or checked.'],
        where: 'Reports',
      },
      {
        id: 'report-period',
        q: 'What period do report figures cover?',
        a: [
          'Damage indicators are snapshots: the latest observation up to the end of the period that was known at the cutoff. They can include observations from before the period start, so they are not only the damage that happened in the period. Flows over a period include its first and last day.',
          'With a past cutoff, it is not known whether past files and memberships were current at that time, and recorded values stay Preliminary even if their past stage says validated. Current mode reads the sources when the report is generated; saved values and downloads stay locked until you generate a new report.',
        ],
        where: 'Reports',
      },
      {
        id: 'report-totals',
        q: 'Can I add up the figures in a report?',
        a: [
          'No. Reported population sums can overlap and are not deduplicated totals. Separate peso loss categories are not added together, statuses and units are never merged, and each status, unit and qualification stays with its value. A relief stock ledger group is not distributed aid.',
          'Missing coverage is not zero. No figure rows does not mean zero impact, and an empty report list does not mean there was no disaster activity.',
        ],
        where: 'Reports',
      },
      {
        id: 'report-sources',
        q: 'Why can a saved report differ from what a source shows now?',
        a: [
          'A saved report is locked at its cutoff. Each source keeps its own authority and the scope it was evaluated in: partial figures cover only the part you were allowed to evaluate, and a denied source shows no counts or hidden scope.',
          'Opening a source now checks it against your current access. It does not change the saved report or show what was current then. Source references do not open private household or incident records.',
        ],
        where: 'Reports',
      },
      {
        id: 'report-compare',
        q: 'Two reports differ. Does that show what caused the change?',
        a: ['No. Differences between comparable reports do not establish cause or performance.'],
        where: 'Reports',
      },
    ],
  },
  {
    // FE-27 (owner, 18 Nov 2026): staff keep working on paper when the portal cannot be reached.
    id: 'storm',
    title: 'Before a storm',
    items: [
      {
        id: 'print-before-storm',
        q: 'What should I print before a storm?',
        a: [
          'Print the evacuation center list, the roster of each center you run, the hotlines and coordination contacts, and the advisories in effect, while the portal can still be reached. Each of those pages has a Print button for those who can open it. A printed list is as of the time at its foot; a printed roster is confidential, so keep it safe and destroy it when it is no longer needed.',
          "The residents' app keeps the hotlines, the evacuation centers, the advisories in effect and the family's QR on the phone, so residents can still open them without a connection.",
        ],
        where: 'Evacuation centers, Evacuee family profiling, Hotlines, Coordination directory, Advisories & alerts',
      },
    ],
  },
];

/** Every answer, with its group, in page order. */
export const FAQ_ITEMS = SAKUNA_FAQ.flatMap((g) => g.items.map((item) => ({ group: g, item })));

/** Lower-case words of a text, for search. */
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The answers whose question, answer or screens contain every word of the query (all of them for an empty query). */
export function searchFaq(query: string): Set<string> {
  const q = words(query).split(' ').filter(Boolean);
  return new Set(
    FAQ_ITEMS.filter(({ item }) => {
      const hay = ' ' + words([item.q, ...item.a, item.where].join(' ')) + ' ';
      return q.every((w) => hay.includes(' ' + w));
    }).map(({ item }) => item.id),
  );
}

/** One search result: the answer, its topic, and, when the question lacks the words, the line where they appear. */
export interface FaqHit {
  group: FaqGroup;
  item: FaqItem;
  snippet: string;
}

const queryWords = (query: string) => words(query).split(' ').filter(Boolean);
const holds = (text: string, q: string[]) => {
  const hay = ' ' + words(text) + ' ';
  return q.every((w) => hay.includes(' ' + w));
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first answer line (or "Applies to") holding a word typed, cut to about 150 characters around it. */
function snippetOf(item: FaqItem, q: string[]): string {
  const lines = [...item.a, 'Applies to: ' + item.where];
  const line = lines.find((l) => q.some((w) => (' ' + words(l) + ' ').includes(' ' + w))) ?? lines[0];
  const at = Math.max(0, line.search(new RegExp('(?<![\\p{L}\\p{N}])(?:' + q.map(escapeRe).join('|') + ')', 'iu')));
  const from = at > 60 ? line.lastIndexOf(' ', at - 60) + 1 : 0;
  const cut = line.slice(from, from + 150);
  const end = from + 150 < line.length ? cut.slice(0, cut.lastIndexOf(' ')) + ' …' : cut;
  return (from > 0 ? '… ' : '') + end.trim();
}

/**
 * Owner (18 Dec 2026): a search lists the answers whose question holds every word typed first, then the others that
 * mention them in the answer or "Applies to", each in page order. The same answers as `searchFaq`, only ordered.
 */
export function rankFaq(query: string): { inQuestion: FaqHit[]; also: FaqHit[] } {
  const q = queryWords(query);
  const inQuestion: FaqHit[] = [];
  const also: FaqHit[] = [];
  if (!q.length) return { inQuestion, also };
  for (const { group, item } of FAQ_ITEMS) {
    if (!holds([item.q, ...item.a, item.where].join(' '), q)) continue;
    if (holds(item.q, q)) inQuestion.push({ group, item, snippet: '' });
    else also.push({ group, item, snippet: snippetOf(item, q) });
  }
  return { inQuestion, also };
}

/** A text split into plain and marked parts: every word that starts with a word typed is marked. */
export function markFaq(text: string, query: string): { t: string; m: boolean }[] {
  const q = queryWords(query);
  if (!q.length) return [{ t: text, m: false }];
  const re = new RegExp('(?<![\\p{L}\\p{N}])(?:' + q.map(escapeRe).join('|') + ')[\\p{L}\\p{N}]*', 'giu');
  const out: { t: string; m: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index), m: false });
    out.push({ t: m[0], m: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last), m: false });
  return out;
}

/** The group a page anchor names: a group id, or the id of one of its answers. */
export function groupOfAnchor(anchor: string | null | undefined): FaqGroup | null {
  if (!anchor) return null;
  return SAKUNA_FAQ.find((g) => g.id === anchor || g.items.some((i) => i.id === anchor)) ?? null;
}
