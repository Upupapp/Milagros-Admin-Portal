/**
 * Sakuna FAQ (FE-17, owner decision of 13 Nov 2026): how staff read Sakuna figures and records without misreading them
 * during a disaster. The notes that used to sit on each Sakuna screen ("Unknown is not zero", "A reservation is not an
 * arrival", "Empty is not an all-clear" …) were moved here, merged and written plainly. Their meaning must stay exact.
 *
 * This is for staff only. It is not the residents' Help & FAQ (Support › Help & FAQ), which the app shows to residents.
 * Edit the text here; the page (`pages/sakuna-faq.ts`) renders whatever this file holds.
 */

import { holdsAll, holdsAny, lineAround, markWords, queryWords, searchWords } from './text-match';

export interface FaqItem {
  /** Stable anchor: `/sakuna/faq#<id>` opens this answer. */
  id: string;
  q: string;
  /** One paragraph per entry. `[[Name]]` names a page of `FAQ_PAGES`: it is a link for those who can open it (FI-58). */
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

const FAQ_GROUPS: FaqGroup[] = [
  {
    // FI-58 (24 Dec 2026): what to do in the first hour, for every kind of disaster, not only a storm. Each answer names
    // who starts the disaster record, how often a SitRep is due, centers or staying outside, and the first relief.
    id: 'first-hour',
    title: 'First hour, by hazard',
    items: [
      {
        id: 'first-hour-any',
        q: 'What comes first in any disaster?',
        a: [
          'Start the disaster record on [[Disasters]] with Start a disaster record: its name, kind, the day it started, and Active or Monitoring. Only staff who manage disasters for the whole municipality can start one. Incident reports, damage reports, SitReps and relief operations are then tied to it.',
          'Then: link the incoming reports to it on [[Incident reports]] (open a report, choose the disaster in its Disaster box, press Save); tell residents what to do on [[Advisories & alerts]]; see which centers are open and have room on [[Evacuation centers]]; and press Generate SitRep on the disaster page for the first situation report.',
          'How often a SitRep is due follows the signal level, set in the SitRep schedule. A disaster without a PAGASA signal is on the slowest pace ("No signal or monitoring"). A SitRep does not have to be due: make one whenever the figures change.',
        ],
        where: 'Disasters, Incident reports, Advisories & alerts, Evacuation centers',
      },
      {
        id: 'first-hour-typhoon',
        q: 'A typhoon is coming. What do I do in the first hour?',
        a: [
          'Start the record on [[Disasters]] with the kind Typhoon and the PAGASA signal for Milagros. Change the signal on the disaster page each time PAGASA changes it: Signal no. 3 to 5 is the fastest SitRep pace in the schedule, Signal no. 1 and 2 the middle one.',
          'Print the lists you need on paper while the portal can still be reached (see "What should I print before a storm?"). Check-in needs a center whose readiness is approved, so check the centers you will open on [[Center readiness]]. Families are counted when they are checked in at a center.',
          'Relief: start an operation for the typhoon on [[Relief & logistics]] (Operations, New operation) once you know which barangays need packs.',
        ],
        where: 'Disasters, Center readiness, Relief & logistics',
      },
      {
        id: 'first-hour-flood',
        q: 'A flood is rising. What is different?',
        a: [
          'Start the record on [[Disasters]] with the kind Flood. A flood has no PAGASA signal, so its SitRep falls due at the slowest pace in the schedule. While the water rises, press Generate SitRep on the disaster page whenever the figures change.',
          'Reports from residents come in on the [[Incident queue]]; link each one to the flood. Check families in at centers away from the water: [[Evacuation centers]] shows which are open and have room. Families staying with relatives are not counted by check-in, so count them as families affected in the barangay’s [[Damage & needs]] report.',
        ],
        where: 'Disasters, Incident queue, Evacuation centers, Damage & needs',
      },
      {
        id: 'first-hour-earthquake',
        q: 'An earthquake just hit. What do I do in the first hour?',
        a: [
          'There is no warning, so start the record on [[Disasters]] at once, with the kind Earthquake and the state Active. An earthquake has no PAGASA signal, so its SitRep falls due at the slowest pace in the schedule: press Generate SitRep on the disaster page as soon as the first figures are in, and again whenever they change.',
          'Many reports arrive at once: open the [[Incident queue]], validate the urgent ones first, and link each one to the earthquake. A center damaged by the earthquake should take no one: close it on its page in [[Evacuation centers]].',
          'Barangays record damaged houses and the families affected in [[Damage & needs]]; relief follows on [[Relief & logistics]].',
        ],
        where: 'Disasters, Incident queue, Evacuation centers, Damage & needs, Relief & logistics',
      },
      {
        id: 'first-hour-fire',
        q: 'A fire burned houses in one barangay. What do I do?',
        a: [
          'Start the record on [[Disasters]] with the kind Fire, named for the barangay and the day, so others see where it is. A fire has no PAGASA signal; press Generate SitRep on the disaster page once the families are known.',
          'Families who lost their house often stay with relatives, and check-in counts only families at a center. Record them as families affected, with the houses damaged, in the barangay’s [[Damage & needs]] report. If some need a place tonight, check them in at an open center on [[Evacuation centers]].',
          'Relief: start an operation for the fire on [[Relief & logistics]] for the families affected.',
        ],
        where: 'Disasters, Damage & needs, Evacuation centers, Relief & logistics',
      },
      {
        id: 'first-hour-landslide',
        q: 'There is a landslide warning for one area. What do I do?',
        a: [
          'Start the record on [[Disasters]] with the kind Landslide and the state Monitoring while it is a warning, named for the barangay or sitio at risk: a disaster record does not hold an area of its own. Press Mark as active on the disaster page if the slope fails or families must leave.',
          'Tell the residents at risk on [[Advisories & alerts]]. If families must leave, check them in at a center outside the area at risk on [[Evacuation centers]].',
        ],
        where: 'Disasters, Advisories & alerts, Evacuation centers',
      },
      {
        id: 'first-hour-drought',
        q: 'A drought is declared. How do I run a long event?',
        a: [
          'Start the record on [[Disasters]] with the kind Drought and the state Monitoring. A drought has no PAGASA signal, and its SitRep falls due at the slowest pace for as long as the record stays open, so make one at that pace even when little changes.',
          'A drought rarely fills centers. Barangays record the families affected in [[Damage & needs]]; relief goes out in rounds, each an operation on [[Relief & logistics]]. Press Mark as completed on the disaster page when the drought is over.',
        ],
        where: 'Disasters, Damage & needs, Relief & logistics',
      },
    ],
  },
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
        where: 'Command overview, Center readiness, Center configuration, Evidence files, Relief stock, Stock correction, Damage & needs',
      },
      {
        id: 'empty-list',
        q: 'A list is empty or shows one page. Does that mean there is nothing else?',
        a: [
          'No. A list shows only what your offices, barangays and assignment let you see, and what has loaded so far. An empty list does not mean there are no incidents, history events, needs or ledger movements: there may be records outside your access, private drafts, or a read that failed.',
          'A loaded page is not a municipality-wide total. Use Load more for the next page.',
        ],
        where: 'Incident queue, Submitted relief needs, Relief stock ledger, Damage & needs',
      },
      {
        id: 'as-of',
        q: 'Are the counts on these screens live?',
        a: [
          'No. Each count is what the server held when it was read ("Last checked", "Server checked", "As of"). It is not a live head count or a fresh physical observation, and it may already be out of date. A recorded status is not someone checking the person now.',
          'A lookup or a comparison shows one moment. It is no guarantee that it still holds, and it gives no authority or approval to act. Read again before you rely on a figure, and check the physical records again before any physical action.',
        ],
        where: 'Family registry, Record departures, relief QR lookup',
      },
      {
        id: 'drafts',
        q: 'Does a saved draft count as done?',
        a: [
          'No. A saved draft is not a submitted request, a check-in or validated evidence. Saving or opening a draft does not send a command, record an arrival, or approve, reserve, promise or deliver relief. Draft history is not a stock movement ledger.',
        ],
        where: 'Relief references & family drafts, Check in, Damage & needs',
      },
      {
        id: 'history',
        q: 'Does a past decision, review or event show where things stand now?',
        a: [
          'No. A past event is not the current status. A previous review kept as history does not approve a closure now, and old decision text alone does not show that a decision still applies. Open the record to see its current state.',
        ],
        where: 'Incident closure, Center readiness',
      },
      {
        id: 'summed',
        q: 'Do summed counts tell me how many households or people are affected?',
        a: [
          'No. The household and people counts of all the reports are added together. Two reports can count the same family, and nobody has taken out the doubles, so the sum is not the number of households or people affected.',
          'When identity coverage is incomplete, the identified count is not the total affected population, and no claim is made that every barangay has reported. Incident counts are recorded cases, not population or hazard coverage.',
        ],
        where: 'Command overview, Damage & needs summary',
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
          'Received, Validated, Dispatched, Responding and Closure review are the incidents open now, whatever the dates. They are the same incidents as the [[Incident queue]], the map and the "active now" figure, so the numbers agree.',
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
        id: 'check-and-send',
        q: 'How do I check a new report and send a team?',
        a: [
          'Open the report: it opens on Check the report. Choose Validate, say who confirmed it, write a note, and tick the team that goes. A team without a current readiness check has a short check right there. Then press "Check and send the team".',
          'To choose the team later, or to look for one in other barangays, press "Check only, send later". If the report is saved but the team can’t be sent, Send a team opens with what you entered and says why.',
        ],
        where: 'Incident queue, Dispatch',
      },
      {
        id: 'resource-ready',
        q: 'A response resource shows as ready or available. Is it assigned and fit for the job?',
        a: [
          'Not necessarily. A current readiness check does not certify that a resource is physically suitable, and a resource whose readiness is unknown is not available.',
          'Showing as available is not the same as being assigned: all resources and people are checked together when you dispatch. Resource units assigned to incidents are not a count of responders.',
          'At the start of a shift, open Teams & assets: it lists the teams of all barangays. Press "Check teams for this shift", tick what was checked for each team, say who confirmed it and save them in one go.',
        ],
        where: 'Teams & assets, Dispatch',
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
          'A check-in does not say which disaster it was for, so check that yourself.',
        ],
        where: 'Transport manifest and admission evidence',
      },
      {
        id: 'caller',
        q: 'A caller gave a name or an ID. Is that family now linked?',
        a: [
          'No. What a caller says does not create or link a family record. Looking up a resident and verifying them are separate steps. A reported ID does not link or copy a family, and gives no access to household or medical details.',
        ],
        where: 'Add a report',
      },
      {
        id: 'location',
        q: 'Can I plan a route from the coordinates on a report?',
        a: [
          'Not on their own. The form records where a location came from. It does not read the phone’s own location, and a location typed by hand stays unconfirmed until someone checks it. The portal works out no route: ask people who know the area which way is safe.',
        ],
        where: 'Add a report',
      },
      {
        id: 'evidence',
        q: "Does a file's name, size or check code mean the evidence was checked?",
        a: [
          "No. File details alone do not count as checking or reviewing evidence; open the original. A file's identity does not establish its authenticity or safety, an assessor's qualification or any authority to admit people, and a file on its own is not a qualification. A virus scan result does not prove that a file is clean.",
          'Original files stay private and their history is kept. Copies from the older app are labeled as copies. Saved proposal inputs and original files are administrative evidence only.',
        ],
        where: 'Incident evidence, Evidence files',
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
          'The manager written in the profile is the contact person at the center. Who sends the center for approval, and who approves it, are staff accounts chosen under Manager and approver on the center’s page.',
          'A new center is saved as Standby. Once it is approved and its doors open, set it to Open on its page: check-in then lists it with the open centers.',
        ],
        where: 'Center profiles, Upload center profiles, Centers, Center configuration',
      },
      {
        id: 'readiness-config',
        q: 'Does an approved readiness declaration or a saved configuration open a center for admission?',
        a: [
          'No. Approving a readiness declaration does not admit, move or reserve anyone; arrivals are still recorded in the arrival screen. [[Center configuration]] is administrative only: it is not official approval or certification, and usable capacity and physical admission are not part of it.',
          'Saving a file as evidence does not mean that what it says is true or official. Someone still has to check it.',
          'Sending an open center for approval again can stop its check-in until someone else approves it. The box says so, and who approves it, before you send.',
        ],
        where: 'Center readiness, Center configuration',
      },
      {
        id: 'capacity',
        q: 'How much space is really left in a center?',
        a: [
          'Capacity residual is not a guarantee of assignable beds: room and support requirements may be tighter. On the [[Command overview]], the capacity quantities cover only the comparable centers it counts.',
          'Bed and family counts are not limits on people, and a center without a known unsupported need is not thereby suitable for every person. No placements, rooms or zones on record does not mean the center is empty or that space is available: a sourced head count is still needed.',
        ],
        where: 'Command overview, Center readiness, Center configuration',
      },
      {
        id: 'registration',
        q: 'A family is registered or found in the registry. Have they arrived?',
        a: [
          'No. Registration, finding a family, identity verification, a QR check, saved preparation or a readiness approval does not record an arrival or change occupancy. Only the arrival screen records who is in a center. A departure preparation does not prove that the family is present or that a valid transfer exists, and missing center authority is not a placement.',
          'The family registry lists registered identities. It is not an evacuation head count, and an empty registry does not mean there are no evacuees.',
        ],
        where: 'Family registry, Check in, Family transfer',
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
        where: 'Check in, Record departures',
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
    // Beginner-clear pass (Ella, 22 Dec 2026): the answers match the screens' words; short, one task each.
    items: [
      {
        id: 'relief-steps',
        q: 'What are the steps of relief?',
        a: [
          '1 Stock in: Inventory › Receive stock. 2 Open an operation: Operations › New operation. 3 Approve requests: Requests. 4 Hand out: Hand out.',
          'The Overview shows these four steps, and what needs you now.',
        ],
        where: 'Relief & logistics › Overview',
      },
      {
        id: 'relief-words',
        q: 'What do the relief words mean?',
        a: [
          'Operation: one period of giving relief. Program: the kind of relief. Allowance: what each family gets, and how often.',
          'Batch: goods of one item received together. Held: kept for an approved family. Free to give: on hand, minus held.',
          'A request reads To review, Waiting, Approved, Ready to hand out, Being handed out, Handed out or Declined, on every tab.',
        ],
        where: 'Every Relief & logistics tab',
      },
      {
        id: 'goods-from',
        q: 'Where do I set which warehouse the goods come from?',
        a: [
          'In New operation, step 2, Where goods come from: for each barangay, pick the warehouse, the item and how many. Free to give now shows what each warehouse has; Use fills a row.',
          'Without a plan, staff choose the batch on hand-out day. An operation’s page shows where its goods come from.',
        ],
        where: 'Operations › New operation, an operation’s page',
      },
      {
        id: 'allowance',
        q: 'How often can a family get relief?',
        a: [
          'The program’s allowance says it, in the app’s words, for example "1 family food pack every 7 days". It counts from the family’s last pack; a new operation does not reset it.',
          'To change it, open the operation in Operations and choose Change beside the program.',
        ],
        where: 'Operations, an operation’s page',
      },
      {
        id: 'eligibility',
        q: 'What makes a family eligible for relief?',
        a: [
          'The program’s allowance and rules, checked by the system, then a person’s decision on step 4.',
          'A relief QR only finds the request. It approves nothing.',
        ],
        where: 'Requests, Hand out',
      },
      {
        id: 'waiting',
        q: 'A family asks before its next pack date. Do I decline?',
        a: [
          'No. Choose Put on the waiting list. It comes back to To review by itself on that date, and the family is told.',
          'If the family can’t wait (a missed hand-out, a lost pack), choose Make-up pack with a reason. A second person approves it.',
        ],
        where: 'Requests › Waiting, a request’s step 4',
      },
      {
        id: 'appeal',
        q: 'A family appealed a decline. What do I do?',
        a: [
          'It comes back to To review with an Appeal tag and the family’s reason. Approve on appeal, or Keep the decline with a reason the family reads.',
          'A family can appeal once, within 30 days.',
        ],
        where: 'Requests › To review, a request’s step 4',
      },
      {
        id: 'operations',
        q: 'When do I start or close a relief operation?',
        a: [
          'Start one after a disaster, or when regular relief ends: Operations › New operation. Close it when it ends; the page shows the requests it affects and asks why.',
          'Packs approved in a closed operation can still be handed out.',
        ],
        where: 'Operations',
      },
      {
        id: 'handover',
        q: 'When has a family really got its relief?',
        a: [
          'Only when the receipt is recorded, on the request’s step 5, Hand out. Approving, holding the stock and releasing it from the warehouse come before.',
          'With the family at the counter, Hand out now does all of it at once: check the batch it chose, tick once and press Hand over now.',
          'To hold the pack for later, or to record damaged items, use the link under that button.',
        ],
        where: 'A request’s step 5, Hand out',
      },
      {
        id: 'coverage',
        q: 'No past relief shows for a family. Have they had none?',
        a: [
          'Not always. Past relief is checked when you save what to give, in this system and in other lists. If a paper list shows relief that is not there, open step 3, Past relief, and add it before you decide.',
        ],
        where: 'A request’s step 3, Past relief',
      },
      {
        id: 'stock-levels',
        q: 'How do I read stock balances?',
        a: [
          'On hand: counted in the warehouse. Free to give: on hand, minus held.',
          'A dash means not counted yet, not zero. Check the expiry before handing out.',
        ],
        where: 'Inventory',
      },
      {
        id: 'stock-changes',
        q: 'Does a new batch, a stock count or a cancelled release change what is on hand?',
        a: [
          'A new batch is empty: add goods to it with Receive stock.',
          'Correct a count records what is really on the shelf. It is not a delivery, and it never renews an expiry.',
        ],
        where: 'Inventory › Receive stock, Inventory › More › Correct a count',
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
        id: 'approve-own',
        q: 'Why can’t I approve this advisory?',
        a: [
          'Nobody approves what they wrote, and changing a word or a time counts as writing it. Another person with approval access approves it.',
          'If you only changed it, you can approve it again after its writer saves another change. So if you are the only one on duty who can approve, ask the writer to make the correction.',
        ],
        where: 'Advisories & alerts',
      },
      {
        id: 'delivery',
        q: 'An advisory is published or sent. Did residents get it?',
        a: [
          'Not necessarily. Publishing, outreach and message delivery are separate steps. Publication does not prove delivery or acknowledgment. A municipality-wide advisory is counted separately and does not mark every community as covered.',
          "Queued means waiting to be processed; sent means handed to a provider; delivered needs the provider's receipt. Failed and unknown stay separate. A queued message, prepared text, an inbox notice from an older advisory, or no provider attempts is not proof of delivery, and a community focal person's confirmation never turns a provider status into delivered. While the message provider is not connected, nothing proves that a phone got the message.",
          'When an advisory can’t reach everyone in a community, its page says so and asks for a follow-up: who tells them in person, and by when. Create the follow-up opens it filled in. Until then the advisory stays under Needs follow-up on [[Advisories & alerts]].',
        ],
        where: 'Advisories & alerts, Command overview',
      },
      {
        // WA2 (25 Dec 2026): publishing ends no older advisory, and residents read "prepare to evacuate" beside "evacuate now".
        id: 'signal-changed',
        q: 'The signal changed. What do I do with the advisory for the old one?',
        a: [
          'Open it on [[Advisories & alerts]] and press Write its replacement. The new one starts as a copy: choose the ready-made draft for the new signal, or change what is different, then save it and send it for review as usual.',
          'Publishing the new one does not end the old one. Residents have both until someone who can publish ends it: the new advisory’s page lists the older ones still in effect, each with Replace it with this one. An advisory about something else, such as drinking water or a closed road, can stay.',
        ],
        where: 'Advisories & alerts',
      },
      {
        id: 'withdraw-wrong',
        q: 'An advisory went out with a mistake. How do I take it back?',
        a: [
          'The words of a published advisory can’t be changed, so it is withdrawn and written again. Someone who can publish opens it on [[Advisories & alerts]], opens Withdraw or replace, writes the reason and presses Withdraw advisory. The app marks it as withdrawn at once and stops showing its message.',
          'Then press Write a corrected one on the same page. It starts as a copy, so change only what was wrong, save it and send it for review as usual.',
        ],
        where: 'Advisories & alerts',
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
          'You may not be seeing it. The advisory list shows only the advisories of the offices assigned to you, so with none it lists nothing, even while advisories are reaching residents. The Super Admin gives offices on your page: Access control › Admin users › your name › Offices.',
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
      {
        // WA1 (25 Dec 2026): a hotline left the app without a word when somebody corrected its spelling.
        id: 'contact-gone',
        q: "Why did a hotline disappear from the residents' app?",
        a: [
          'Saving any change to a contact, even its spelling, and pressing Verify again both take it out of the app at once, so residents never get a number nobody has checked since. It also leaves the app when its check runs out.',
          'To put it back, open it in the [[Coordination directory]], check the number against its source, press Verify, then Put in the app. The last step is for the MDRRMO head, or someone else who can put contacts in the app: it shows in their “Waiting for me” list on the Sakuna overview.',
          'On a disaster day, change a contact only when its number is wrong, and make sure someone who can put it back is on duty.',
        ],
        where: 'Hotlines, Coordination directory',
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
          'A report on what was recorded by a past time can’t tell whether the files and family members on record then were up to date, so its figures stay Preliminary, even those validated back then. A report on what the system knows now reads the records when you generate it; its figures and downloads do not change until you generate a new one.',
        ],
        where: 'Reports',
      },
      {
        id: 'report-totals',
        q: 'Can I add up the figures in a report?',
        a: [
          'No. The same people can be in more than one figure, so adding them counts some of them twice. Keep the kinds of peso loss apart, and never add figures with different statuses or units. Relief stock moved in or out of a warehouse is not relief given to families.',
          'Missing coverage is not zero. No figure rows does not mean zero impact, and an empty report list does not mean there was no disaster activity.',
        ],
        where: 'Reports',
      },
      {
        id: 'report-sources',
        q: 'Why can a saved report differ from what a source shows now?',
        a: [
          'A saved report keeps the figures as they were at its date and time. A figure marked partial covers only the part your access reached when the report was made, and a part you can’t open shows no counts.',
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
          'Print the evacuation center list ([[Evacuation centers]]), the roster of each center you run ([[Evacuee family profiling]]), the [[Hotlines]] and the [[Coordination directory]] contacts, and the advisories in effect ([[Advisories & alerts]]), while the portal can still be reached. Each of those pages has a Print button for those who can open it. A printed list is as of the time at its foot; a printed roster is confidential, so keep it safe and destroy it when it is no longer needed.',
          "The residents' app keeps the hotlines, the evacuation centers, the advisories in effect and the family's QR on the phone, so residents can still open them without a connection.",
        ],
        where: 'Evacuation centers, Evacuee family profiling, Hotlines, Coordination directory, Advisories & alerts',
      },
    ],
  },
];

/**
 * Sakuna review (23 Dec 2026): the groups follow a disaster from start to finish, so a new staff member starts with what to
 * do first; how to read odd figures comes last. FI-58 (24 Dec 2026): the first hour of each kind of disaster comes first,
 * then what to print before a storm.
 */
const FAQ_ORDER = [
  'First hour, by hazard',
  'Before a storm',
  'Incidents & response',
  'Evacuation centers & evacuees',
  'Relief & stock',
  'Damage & needs',
  'Advisories',
  'Hotlines & directory',
  'Preparedness & household support',
  'Reports',
  'Reading figures',
];
export const SAKUNA_FAQ: FaqGroup[] = [...FAQ_GROUPS].sort((a, b) => FAQ_ORDER.indexOf(a.title) - FAQ_ORDER.indexOf(b.title));

/**
 * FI-58 (24 Dec 2026): the pages the guide names, with where each one opens (a page some people reach at another address
 * lists both). In an answer, `[[Name]]` is one of these; "Applies to" links the names it holds. The guide page shows a
 * name as a link only to someone who can open it.
 */
export const FAQ_PAGES: Record<string, string[]> = {
  Disasters: ['/sakuna/disasters'],
  'Incident reports': ['/sakuna/incident-reports'],
  'Incident queue': ['/sakuna/command-and-response/queue'],
  'Command overview': ['/sakuna/command-and-response'],
  'Teams & assets': ['/sakuna/command-and-response/resources'],
  'Add a report': ['/sakuna/command-and-response/intake'],
  Hotlines: ['/sakuna/hotlines'],
  'Coordination directory': ['/sakuna/coordination-directory', '/sakuna/hotlines/coordination'],
  'Evacuation centers': ['/sakuna/evacuation-centres'],
  Centers: ['/sakuna/evacuation-centres'],
  'Center readiness': ['/sakuna/centre-readiness'],
  'Center configuration': ['/sakuna/centre-configuration', '/sakuna/centre-configuration/overview'],
  'Evacuee monitoring': ['/sakuna/evacuee-monitoring'],
  'Receiving inbox': ['/sakuna/evacuee-monitoring/receiving'],
  'Evacuee family profiling': ['/sakuna/evacuation-centres/family-profiling'],
  // Evacuation planning and Administrative review are rehearsals with sample figures, not Sakuna tabs: neither is a link.
  'Advisories & alerts': ['/sakuna/advisories-and-alerts'],
  'Barangay preparedness': ['/sakuna/barangay-preparedness'],
  'Relief & logistics': ['/sakuna/relief-and-logistics'],
  'Damage & needs': ['/sakuna/damage-and-needs'],
  Reports: ['/sakuna/reports-and-executive'],
};
/** One part of an answer or an "Applies to" line: plain words, or a page name with where it can open. */
export interface FaqPart {
  t: string;
  pages?: string[];
}
const PAGE_MARK = /\[\[([^\]]+)\]\]/g;
/** An answer without the page marks: `[[Hotlines]]` reads "Hotlines" (search lines, snippets). */
export const plainFaq = (text: string) => text.replace(PAGE_MARK, '$1');
/** An answer in parts: its words, and each page it names. A `[[Name]]` the list does not hold stays plain words. */
export function faqParts(text: string): FaqPart[] {
  const out: FaqPart[] = [];
  let last = 0;
  for (const m of text.matchAll(PAGE_MARK)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index) });
    out.push(FAQ_PAGES[m[1]] ? { t: m[1], pages: FAQ_PAGES[m[1]] } : { t: m[1] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}
/** "Applies to: …" in parts, each listed page that the list holds with where it can open. */
export function whereParts(where: string): FaqPart[] {
  const out: FaqPart[] = [{ t: 'Applies to: ' }];
  where.split(', ').forEach((name, i) => {
    if (i) out.push({ t: ', ' });
    out.push(FAQ_PAGES[name] ? { t: name, pages: FAQ_PAGES[name] } : { t: name });
  });
  return out;
}

/** Every answer, with its group, in page order. */
export const FAQ_ITEMS = SAKUNA_FAQ.flatMap((g) => g.items.map((item) => ({ group: g, item })));

const words = searchWords;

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

/** The first answer line (or "Applies to") holding a word typed, cut to about 150 characters around it. */
function snippetOf(item: FaqItem, q: string[]): string {
  const lines = [...item.a.map(plainFaq), 'Applies to: ' + item.where];
  return lineAround(lines.find((l) => holdsAny(l, q)) ?? lines[0], q);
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
    if (!holdsAll([item.q, ...item.a, item.where].join(' '), q)) continue;
    if (holdsAll(item.q, q)) inQuestion.push({ group, item, snippet: '' });
    else also.push({ group, item, snippet: snippetOf(item, q) });
  }
  return { inQuestion, also };
}

/** A text split into plain and marked parts: every word that starts with a word typed is marked. */
export const markFaq = markWords;

/** The group a page anchor names: a group id, or the id of one of its answers. */
export function groupOfAnchor(anchor: string | null | undefined): FaqGroup | null {
  if (!anchor) return null;
  return SAKUNA_FAQ.find((g) => g.id === anchor || g.items.some((i) => i.id === anchor)) ?? null;
}
