import { TABS } from './nav';

/**
 * Plain wording for server errors that the portal has no copy of its own for (owner, 20 Dec 2026: "rephrase the texts
 * from server … to a more understandable way"). Keyed by the error code, never by the server's message. A `template`
 * names something from the error's `details` (`{field}`: a top-level string or number); when a field is missing, `else`
 * is shown. A code that isn't here shows the server's message as it is: it is already plain.
 */
export type ServerCopy = string | { template: string; else: string };

export const SERVER_COPY: Record<string, ServerCopy> = {
  ACCOUNT_BLOCKED: "This resident account is blocked or turned off, so this can't go ahead.",
  ACCOUNT_CLOSED: 'This account is already closed.',
  ACCOUNT_EXISTS: 'An account with this email or mobile number already exists. Use a different one, or open the existing account.',
  ACCOUNT_NOT_VERIFIED: 'This needs a verified account. The resident must finish verification first.',
  ACTUAL_FOLLOWUP_ACTOR_REQUIRED: 'A follow-up is completed under your own account. Stop viewing as someone else, then complete it.',
  ACTUAL_MDRRMO_REVIEWER_REQUIRED: 'The MDRRMO review is recorded under your own account. Stop viewing as someone else, then try again.',
  ACTUAL_RECEIVER_REQUIRED: 'Only the staff member receiving this handoff, signed in as themselves, can acknowledge it.',
  ADMISSION_ACTUAL_RECORDER_REQUIRED: "Return to your own account to record this. It can't be done while viewing as someone else.",
  ADMISSION_ANCHOR_UNAVAILABLE:
    "This incident's evacuee transport was saved without its disaster details, so arrivals can't be linked to it. Tell the Super Admin.",
  ADMISSION_MOVEMENT_UNAVAILABLE: "The movement for this case changed or can't be read. Reload the case and choose the movement again.",
  ADMISSION_REVIEW_REQUIRED:
    "This admission can't be confirmed as it is: the arrival it uses or the staff member who recorded it changed. Reload the case, review it and confirm again.",
  ADMISSION_SOURCE_UNAVAILABLE:
    'That arrival or transfer was not recorded under your account, or it is not finished. Choose one you recorded, then try again.',
  ADVISORY_APPROVAL_STALE:
    "This advisory can't be published now. Check that it is within its issue and expiry times and that its audience is still approved.",
  ADVISORY_CHANNEL_SUPPRESSED:
    "This advisory can't be sent this way: the channel is off, the contact is missing, or the resident turned these messages off.",
  ADVISORY_CONTENT_LOCKED: "An advisory that was ever published, withdrawn or replaced can't be changed. Write a replacement advisory.",
  ADVISORY_OFFICE_IMMUTABLE: "An advisory's issuing office can't be changed. Make a new advisory for the other office.",
  ADVISORY_PROVIDER_TEXT_LIMIT:
    "The SMS text is too long to send, so nothing was sent. A published advisory can't be changed: write its replacement with a shorter SMS text.",
  ADVISORY_PROVIDER_UNAVAILABLE: "Advisories can't be sent out from this server right now. Try again later, or ask the Super Admin.",
  ADVISORY_RETRY_UNSAFE: "Only sends that clearly failed can be sent again. Reload the advisory to see each send's status.",
  ADVISORY_SEND_DEPENDENCY_CHANGED: 'This advisory or its audience changed just before sending. Reload it and send it again.',
  ADVISORY_SEND_NOT_CURRENT:
    'This advisory must be approved, with its current audience, before it can be sent. Reload it and check its status.',
  // Live test 24 Dec 2026 (B5.12, F2.5): whoever wrote an advisory may review it; another person approves it.
  ADVISORY_SELF_APPROVAL:
    'You wrote this advisory, so someone else approves it. You can still review it; another person with Approve advisory approves it next.',
  ADVISORY_TERMINAL: "This advisory was withdrawn or replaced, so it can't be brought back. Write a new advisory.",
  ALERT_ALREADY_ADOPTED: 'This advisory is already handled in Advisories & alerts. Open it there.',
  ALERT_ENDPOINT_REQUIRED: 'This advisory is handled in Advisories & alerts. Open it there.',
  ALERT_LOCAL_SCAN_LIMIT: 'There are too many advisories to read at once. Ask the system administrator for help.',
  ALERT_OFFICE_UNASSIGNED:
    'No advisory office is assigned to you. Ask the Super Admin to add one on your page: Admin users › your name › Offices › Advisories & alerts.',
  ALLOCATION_INCONSISTENT:
    "This resource's assignment records don't agree, so it can't be changed now. Reload the page; if it still fails, ask the Super Admin.",
  ALREADY_ANSWERED: 'You already answered this alert.',
  ALREADY_REGISTERED: 'This sign-in already has an account. Sign in instead of signing up.',
  AMOUNT_INVALID: 'Enter an amount greater than zero.',
  AMOUNT_REQUIRED: 'Enter the cash amount released.',
  APPROVED_ADVISORY_REQUIRED: 'This advisory must be approved before it can be published.',
  ARRIVAL_BASELINE_DRIFT: "The sample arrival records don't add up any more, so sample actions are paused. Start a new sample set.",
  ARRIVAL_BASELINE_UNKNOWN: 'Sample arrivals need a new, empty sample center whose records add up. Start a new sample set.',
  ARRIVAL_COMMAND_UNRESOLVED: 'The result is not known yet. It may still have been recorded; check the list before you send it again.',
  ARRIVAL_DRAFT_CHANGED: 'The arrival changed after you reviewed it. Reload it, check the people again, then confirm.',
  ARRIVAL_DRAFT_REQUIRED: 'This arrival draft is no longer open. Reload the page and start the arrival again.',
  ARRIVAL_HISTORY_SCOPE: "This arrival record is not linked to your family's account, so it can't be shown.",
  ARRIVAL_HISTORY_UNAVAILABLE: "This arrival history can't be shown because the records don't agree. Ask the Super Admin to check them.",
  // FA-1 (25 Dec 2026): the server's own words send the desk to reload, which never helps.
  ARRIVAL_IDENTITY_CHANGED:
    'This family’s record no longer matches its earlier stay at a center, so they can’t be checked in here yet. Reloading won’t help. Write down who came, and ask the Super Admin to have the record corrected.',
  ARRIVAL_LEGACY_COMMAND: 'This was already sent as a different kind of record. Reload the page and start the arrival again.',
  ARRIVAL_NEEDS_CHANGED: "The family's needs changed. Reload the family and check them again.",
  ARRIVAL_OFFICE_SCOPE: 'No evacuation office is assigned to you for this. Ask the Super Admin to assign you one.',
  ARRIVAL_SELECTION_CHANGED:
    'The family, its needs or the center changed since you chose them. Reload, check the arrival again and confirm.',
  ARRIVAL_SELECTION_SCOPE: 'Someone you selected is no longer a member of this family. Reload the family and select the members again.',
  ARRIVAL_SOURCE: 'The sources changed, or a room was chosen twice. Reload the page and choose them again.',
  ARRIVAL_SOURCE_UNSAFE: "The records this sample set came from can't be confirmed. Start a new sample set.",
  ASSESSMENT_ALREADY_EXISTS: 'This disaster already has an assessment for this barangay. Open that assessment instead.',
  ASSESSMENT_EVIDENCE_REQUIRED:
    'This assessment is missing its hazard, source, method or risk level, or it has expired. Complete it and set a current expiry date first.',
  ASSESSMENT_LOCKED: 'This assessment was already submitted or validated. Request a correction before you change it.',
  ASSESSMENT_STAGE_REQUIRED: 'Start the assessment before you match this request to a program item.',
  ASSIGNMENT_PROGRAM_UNAVAILABLE: 'That relief program is not published now. Choose a current program.',
  ASSIGNMENT_TARGET_DISABLED: 'This staff account is turned off, so it can only have offices taken away. Turn the account on first.',
  ASSIGNMENT_VERSION_CONFLICT: 'This assignment changed or no longer exists. Reload the page and try again.',
  BAD_SIGNATURE: 'This file link is not valid. Open the file again from its page.',
  BARANGAY_LOCKED: "A verified resident's barangay can't be edited here. Use Move to another barangay instead.",
  BASIS_REQUIRED: 'Write the legal basis or LGU decision behind this, in at least 5 characters.',
  BUDGET_PERIOD_OVERLAP:
    'Another budget of this program already covers part of these dates. Change the dates, or edit that budget instead.',
  CENTRE_ADMISSION_DEPENDENCY_UNAVAILABLE:
    'The evacuation center admission linked to this incident changed or is not confirmed yet. Reload the incident and try again.',
  CENTRE_CSV_COLUMNS: {
    template: 'Line {line} of the file has more or fewer columns than the template. Fix that line and upload the file again.',
    else: 'A row has more or fewer columns than the template. Fix that row and upload the file again.',
  },
  CENTRE_DUPLICATE: 'Another center already has this name. Give this one a different name, or open that center and edit it instead.',
  CENTRE_IMPORT_OWNER: 'This import was started by someone else. Start your own import.',
  CENTRE_MANAGED: 'This evacuation center has a managed profile. Open it from Center profiles and make the change there.',
  CENTRE_ORIGINAL_ROUTE_REQUIRED: "Original files for this record are uploaded and opened from the record's own page.",
  CENTRE_SAMPLE_DEMO_ONLY: 'Sample evacuation center profiles are only available in the sample version.',
  CENTRE_SHARING_CHECKED_IN_FUTURE: 'Details checked on: it can’t be later than now. Nothing was saved.',
  CENTRE_SHARING_ENDED: 'Share until: choose a time after now. Nothing was saved.',
  CENTRE_SHARING_TOO_LONG: {
    template: 'Share until: {max_days} days from now at most. Check the year. Nothing was saved.',
    else: 'Share until: 366 days from now at most. Check the year. Nothing was saved.',
  },
  // An older server gives this one answer for all three.
  CENTRE_SHARING_WINDOW:
    'Check the two dates: Details checked on can’t be later than now, and Share until must be after now. Nothing was saved.',
  CHECKOUT_COHORT_UNAVAILABLE: "The sample check-outs don't match the current sample arrivals. Start a new sample set.",
  CHECKOUT_COMMAND_UNRESOLVED:
    'The result of your earlier check-out is not known yet. It may already be saved; check the list before you send it again.',
  CHECKOUT_CONFIRMATION_REQUIRED:
    'The departure has not been confirmed, or it changed since. Start the check-out again and confirm the departure.',
  CHECKOUT_DRAFT_CHANGED: 'This check-out changed since you opened it. Reload, review it again and confirm.',
  CHECKOUT_EXIT_POLICY_UNAVAILABLE: 'No current check-out policy applies to this record. Set up a current check-out policy first.',
  CHECKOUT_HISTORY_SCOPE: "This check-out record is not linked to your family's account, so it can't be shown.",
  CHECKOUT_HISTORY_UNAVAILABLE: "This check-out history can't be shown right now. Try again later.",
  CHECKOUT_MAPPING_UNKNOWN: "The evacuation center or room of this record can't be found. Ask the Super Admin to check it.",
  CHECKOUT_OFFICE_SCOPE: "You aren't assigned to this family's evacuation office. Ask the Super Admin to assign you.",
  CHECKOUT_OUTCOME_INCONSISTENT:
    'The saved result of this request cannot be read. It may still have been recorded; check the list before you send it again.',
  CHECKOUT_POLICY:
    "This check-out rule can't be set up as given. It needs a valid period and must belong to the right office and evacuation center.",
  CHECKOUT_POLICY_UNSAFE: "The check-out rules for this center don't add up, so check-outs are paused. Ask the Super Admin.",
  CHECKOUT_RECONCILIATION_REQUIRED:
    "This family's recorded stay and counts need correcting before check-out. Ask the staff in charge of this evacuation center.",
  CHECKOUT_SELECTION_CHANGED:
    'Who can be checked out has changed. Reload, choose members present in one room with no transfer under way, and try again.',
  CHECKOUT_SELECTION_SCOPE: 'Someone you chose is no longer a member of this family. Reload the page and choose again.',
  CITIZEN_ONLY: 'This is only for resident accounts in the Milagros app.',
  CLOCK_FIXED: "The date and time on this server can't be changed.",
  CLOSURE_DEPENDENCY_CHANGED: 'The response changed after this closure was proposed. Reload the incident and check the closure again.',
  CLOSURE_ORIGINAL_UNAVAILABLE:
    "Some original photos or files from the response are missing, so this closure can't be approved. Return it for correction so they can be added or the reason for having none explained.",
  CLOSURE_PROPOSAL_REQUIRED: 'Propose closing this incident first. Another staff member then reviews the closure.',
  CLOSURE_REVIEW_ATTESTATION:
    'Confirm that you checked the photos and files, or the reason given for having none, before you approve the closure.',
  // Combining two households (2 Jan 2027). The card itself shows the server's own sentences, which name the families; these
  // are for anywhere else. HOUSEHOLD_COMBINED has no line here on purpose: the server says who the head is now, on every page.
  COMBINE_SAME_HOUSEHOLD: 'Choose another household. This is the one you have open.',
  COMBINE_OTHER_BARANGAY:
    'The two households are recorded in different barangays. Somebody whose access covers all barangays has to move one family first.',
  COMBINE_HEAD_UNAVAILABLE: 'The person chosen as the head can’t be the head now. Choose the other head, or settle that account first.',
  COMBINE_HEAD_LEAVING:
    'The person chosen as the head has asked to close the account. Choose the other head, or settle that request first.',
  COMBINE_DUPLICATE: 'One person in these households has two accounts. Settle them in Duplicate accounts first.',
  COMBINE_INSIDE_CENTER: 'Somebody of the family that joins is inside an evacuation center. Combine the households after they check out.',
  COMBINE_RELIEF_OPEN: 'One of the two families has an open relief request. Finish or decline it first.',
  COMBINE_RELIEF_LIST:
    'One of the two families is on a relief list and did not get its pack yet. Hand out their pack, or ask somebody who approves relief to take them off the list.',
  COMBINE_UPDATE_WAITING: 'An update of one of these families waits for review. Settle it in Barangay updates first.',
  COMMAND_ENDPOINT_REQUIRED: 'This incident is handled in Command & response. Open it there.',
  COMMAND_EVENT_OUT_OF_SCOPE: 'This incident is part of a disaster you are not assigned to. Ask the Super Admin to assign you to it.',
  COMMAND_LOCAL_HISTORY_LIMIT: "This incident's history is full on this server, so nothing more can be added. Ask the Super Admin.",
  COMMAND_OFFICE_OUT_OF_SCOPE:
    'This belongs to a response office you are not assigned to. Ask the Super Admin to assign you to that office.',
  COMMAND_OFFICE_UNASSIGNED: 'No Command & response office is assigned to you. Ask the Super Admin to assign you one.',
  COMMAND_SCOPE_REQUIRED: 'This incident is in a barangay outside your access.',
  COMMAND_UPLOAD_FORBIDDEN: 'Adding photos or files needs Edit, Respond or Close access and an assigned office. Ask the Super Admin.',
  COMMENT_HIDDEN: 'Restore the comment before you reply.',
  COMMUNITY_OFFICE_MISMATCH: 'Every audience you choose must belong to the office issuing this advisory.',
  CONFIG_ACTUAL_ACTOR:
    "Changes to an evacuation center's setup are saved under your own account. Stop viewing as someone else, then try again.",
  CONFIG_EXISTS: 'This evacuation center already has a setup. Edit the existing setup instead.',
  CONFIG_FIELDS:
    "Some details of this center's zones, rooms or evidence can't be saved as they are. Check that names are not repeated, each room has its zone, and the dates are in order, then save again.",
  CONFIG_INCOMPLETE: 'Add at least one active room and at least one piece of evidence before you submit this setup.',
  CONFIG_NOT_SUBMITTED: 'Only a submitted setup can be withdrawn. This one is not waiting for review.',
  CONFIG_PROFILE_CHANGED: 'The evacuation center profile changed since you opened it. Reload it and check your changes again.',
  CORRECTION_REASON_REQUIRED: 'Write the reason for the correction, saying what needs fixing.',
  COVERAGE_ASSISTANCE_KEY:
    'The assistance you chose is no longer current or is for a different program. Reload and choose the recorded assistance.',
  COVERAGE_AUTHORITY_UNAVAILABLE:
    "Coverage can't be recorded or reviewed right now because the needed access is not set up. Ask the Super Admin.",
  COVERAGE_CHANGED: 'This record changed since you opened it. Reload the page and try again.',
  COVERAGE_CLAIM_OFFICE_SCOPE: "You don't have access to the office that recorded this claim. Ask the Super Admin for access to it.",
  COVERAGE_CORRECTION_REQUIRED:
    'Without new details, a correction can only remove the record. Under What to do, choose Remove this record, or enter the correct details.',
  COVERAGE_CORRECTION_TARGET:
    "A correction can't move a record to another assistance. Correct it within the same assistance, or add a new record.",
  COVERAGE_CURSOR_CHANGED: 'The register changed while you were paging through it. Reload it from the first page.',
  COVERAGE_DUPLICATE_CANDIDATE: 'This assistance is already recorded. Correct the existing record instead of adding another.',
  COVERAGE_ENTRY_CHANGED: 'This record changed since you opened it. Reload it and make your correction again.',
  COVERAGE_EVAC_OFFICE_SCOPE: "You don't have access to the evacuation office of this record. Ask the Super Admin for access to it.",
  COVERAGE_EVIDENCE_INTERVAL: "Check the dates: they must fall within the source's relief operation and can't be in the future.",
  COVERAGE_EXISTING_CLAIM: "This assistance is already counted from its relief record. Don't add it again by hand.",
  COVERAGE_FACT_OFFICE_SCOPE: "You don't have access to the office of a related record. Ask the Super Admin for access to it.",
  COVERAGE_FACT_SOURCE_CHANGED: 'A source record changed after it was matched. Match it again before the review.',
  COVERAGE_FACT_SOURCE_REQUIRED:
    "Record this in a reviewed family or evacuation center register. Relief records themselves can't be changed here.",
  COVERAGE_HISTORICAL_OFFICE_SCOPE: "You don't have access to the office that recorded this. Ask the Super Admin for access to it.",
  COVERAGE_MAPPING_REQUIRED: 'Match this request to a current program item before you review its coverage.',
  COVERAGE_OPERATIONAL_OCCURRENCE: 'Use the exact date and time the assistance was recorded. Reload the record and try again.',
  COVERAGE_RECORDS_EXIST:
    "This family has recorded assistance, so you can't mark it as having none. Match the recorded assistance instead.",
  COVERAGE_SOURCE_UNAVAILABLE: 'The source record you chose is no longer current. Reload the page and choose it again.',
  COVERAGE_STAGE_REQUIRED: 'Coverage can be recorded only while the request is Under review.',
  CURRENT_PASSWORD_WRONG: 'The current password is not right.',
  PASSWORD_CHANGE_REQUIRED: 'Sign in again and choose your own password first.',
  ONE_TIME_PASSWORD_EXPIRED: 'This one-time password no longer works. Ask the Super Admin for a new one.',
  RESET_EXPIRED: 'This link no longer works, because it was made more than 24 hours ago. Ask the Super Admin for a new one.',
  RESET_USED: 'This link was already used, or a newer password was set. Try to sign in, or ask the Super Admin for a new link.',
  RESET_INVALID: 'This link no longer works. Ask the Super Admin for a new one.',
  ACCOUNT_OFF: 'This account is turned off. Turn it on first.',
  MAIL_UNAVAILABLE: 'The email could not be sent. Try again, or give a one-time password.',
  NO_MAILBOX: 'This account’s email can’t receive messages. Give a one-time password instead.',
  SUPER_ADMIN_LINK_ONLY: 'A Super Admin gets a link by email, never a password that someone else has seen.',
  CURRENT_REPORT_SOURCE_REVOKED:
    "Your access to part of this report has changed, so it can't be shown. Reload the page; if it still fails, ask the Super Admin about your offices and barangays.",
  CURRENT_SOURCE_SCOPE_DENIED:
    'None of the barangays or offices you chose for this report are in your access. Choose ones you are assigned to.',
  DAMAGE_OFFICE_UNASSIGNED: 'No damage office is assigned to you. Ask the Super Admin to assign you one.',
  // Live test 24 Dec 2026 (C1.7): a second person validates or returns a damage report.
  DAMAGE_SELF_REVIEW:
    'You sent this damage report, so someone else validates it or returns it for correction. Ask another reviewer to open it.',
  DECISION_BINDING_CHANGED: "This request's eligibility check changed, or it is no longer eligible. Reload the request and check it again.",
  DECISION_CHANGED: 'This request changed since you opened it. Reload it and decide again.',
  DECISION_CONFIGURATION_CHANGED:
    'The program rules for this request changed or are no longer published. Reload the request and try again.',
  DECISION_LINE_CHANGED: 'The item, unit or quantity changed since you opened this. Reload the request and approve what it shows now.',
  DECISION_STAGE_REQUIRED: "This request isn't at the right stage for that. Reload the page to see its current status.",
  DEVICE_LOCATION_EVIDENCE:
    'A location from the device needs both coordinates, its accuracy and the time it was taken. Fill these in, or choose another location type.',
  DIRECTORY_ACTUAL_ACTOR_REQUIRED:
    "Verifying, publishing or updating a contact's availability is recorded under your own account. Stop viewing as someone else, then try again.",
  DIRECTORY_ALREADY_MANAGED: 'This hotline is already in the Coordination directory. Open it there instead.',
  // Live test 24 Dec 2026 (E6.4): only a number someone can call can be marked Working.
  DIRECTORY_AVAILABILITY_NO_PHONE:
    'This contact has no phone number, so its line can’t be marked Working. Add a number under Phone, save, then test the line.',
  DIRECTORY_AVAILABILITY_SOURCE:
    'Availability needs where it was reported from and when it was checked, and that check must still be current. Fill these in and save again.',
  DIRECTORY_CHANNEL_CONFLICT:
    'Another contact in the Coordination directory already has this phone number. Correct the number here, or change it on that contact first.',
  DIRECTORY_CHANNEL_REQUIRED: 'Give at least one way to reach this contact: a phone number or a website that starts with https.',
  DIRECTORY_MUNICIPAL_WRITE:
    'A contact for the whole municipality needs access to the whole municipality. Choose the barangays it serves, or ask the Super Admin.',
  DIRECTORY_NOT_VERIFIED_PUBLIC:
    'Only a contact with a current check that is set to Public can be published. Verify it and set it to Public first.',
  DIRECTORY_OBJECT_SCOPE:
    "This contact's barangays, disasters or evacuation centers are outside your access. Choose only ones you are assigned to, or ask the Super Admin.",
  DIRECTORY_OFFICE_SCOPE: 'This contact belongs to an office outside your access.',
  DIRECTORY_PHONE_UNSAFE:
    'Check the phone number. Write it like 0917 123 4567 or (056) 578-2035, or as a 3- to 6-digit hotline such as 911.',
  DIRECTORY_SOURCE_NOT_CURRENT:
    'Check the dates. The source must still be current, and this check must start after the source was checked and end no later than the source expires.',
  DIRECTORY_SOURCE_WINDOW: "The source's expiry must be after the date it was checked. Check both dates.",
  DIRECTORY_WEBSITE_UNSAFE: 'Check the website address. It must start with https:// and name a public website.',
  DUPLICATE: 'One with this name already exists. Use another name, or open the existing one and edit it.',
  DUPLICATE_CAPABILITY: 'The same capability and unit are listed twice. Remove the repeated line and save again.',
  DUPLICATE_CAPABILITY_REQUIREMENT: 'The same need is listed more than once. Remove the repeated line and save again.',
  DUPLICATE_CHAIN_LIMIT: 'That incident is at the end of a long chain of duplicates. Choose the original incident instead.',
  DUPLICATE_CYCLE: 'That incident is already marked as a duplicate of this one. Choose the original incident instead.',
  DUPLICATE_EVENT_MISMATCH:
    "These incidents belong to different disasters, so one can't be a duplicate of the other. Choose another incident.",
  DUPLICATE_OFFICE: 'Choose each office only once.',
  DUPLICATE_REFERENCE_STATE: 'Only a Duplicate decision can name another incident. Clear the duplicate incident, then save.',
  DUPLICATE_RESOURCE: 'Select each team or vehicle only once, with the quantity you need.',
  DUPLICATE_RESOURCE_REFERENCE: 'A member or a barangay is listed twice. Remove the repeated entry and save again.',
  EVAC_ACTIVE_IDENTITY:
    'This person is still checked in at an evacuation center. Check them out first, then delete them or move them to another family.',
  EVAC_ACTUAL_ACTOR_REQUIRED:
    'Arrivals, check-outs and transfers are recorded by staff signed in as themselves, with the room chosen. Return to your own account, choose the room, and try again.',
  EVAC_ALREADY_ACTIVE: 'This person already has an active stay at an evacuation center. Check them out or transfer them first.',
  EVAC_ASSISTANCE_INCOMPLETE: "Your assistance records can't all be shown right now. Ask the evacuation center staff.",
  EVAC_CENTRE_AUTHORITY_UNAVAILABLE: "Evacuation center details or your center assignments can't be checked right now. Try again shortly.",
  EVAC_CLIENT_UPDATE_REQUIRED: 'This page needs updating to show these records. Reload the page and try again.',
  EVAC_CONFIRMATION_REQUIRED: 'Confirm the draft before you record it. Reload, check the family and confirm again.',
  EVAC_DRAFT_CONSUMED: "This draft has already been used, so it can't be changed. Start a new one.",
  EVAC_FAMILY_EXISTS: 'This family already has an evacuation record. Open that record instead.',
  EVAC_FAMILY_UNAVAILABLE: 'No family or evacuation record is on file for this person. Add the family in the household record first.',
  EVAC_FOLLOWUP_COMPLETED: 'This follow-up is already completed.',
  EVAC_FUTURE_ASSISTANCE: "The time the assistance was given can't be in the future.",
  EVAC_IDENTITY_INCONSISTENT:
    'This household record needs correcting first: a member is listed twice or is no longer linked to an account. Fix the household record, then try again.',
  EVAC_MEMBER_IDENTITY_CHANGED: 'The family or a member changed. Reload the family and check the members again.',
  EVAC_OFFICE_OUT_OF_SCOPE: 'You are not assigned to the office handling this evacuation record. Ask the Super Admin to assign you.',
  EVAC_OFFICE_UNASSIGNED: 'No evacuation office is assigned to you. Ask the Super Admin to assign you one.',
  EVAC_PLACEMENT_REQUIRED: "An arrival needs a room, and it can't be part of a transfer. Choose a room, or record the transfer instead.",
  EVAC_QR_INVALID: "This QR code is not a valid Resident ID. Scan the resident's own Resident ID QR, or look up the family by hand.",
  EVAC_QR_NOT_CURRENT:
    "This Resident ID QR code can't be used: it was replaced, suspended or expired, or the resident isn't verified. Ask for the resident's current ID.",
  EVAC_QR_UNAVAILABLE: "Scanning a Resident ID QR isn't available here yet. Look up and confirm the family by hand instead.",
  EVAC_RECEIVING_SCOPE: "You are not assigned to the receiving evacuation center, so you can't receive this transfer.",
  EVAC_REGISTRY_REQUIRED:
    "Your family isn't registered at an evacuation center yet, so a request can't be sent. Ask the evacuation center staff to register your family.",
  EVAC_REQUEST_RATE_LIMIT: 'Several requests were sent just now. Wait a minute before you send another.',
  EVAC_SCOPE: 'This must be recorded under your own staff account. Sign in as yourself and try again.',
  EVAC_SOURCE_CHANGED: "The family's details or needs changed. Edit the draft and confirm it again.",
  EVAC_TRANSFER_SELECTION:
    "The members you confirmed don't match the people in this transfer. Select exactly the people being transferred.",
  EVAC_TRANSFER_TRANSITION:
    "This draft is for a transfer, so it can't be used to check the family out. Record it as a transfer departure instead.",
  EVENT_ENDED: 'This event has already ended.',
  EVIDENCE_COUNT: 'Too many photos or files for this step, or the same file twice. Remove the extra ones and try again.',
  EVIDENCE_UNAVAILABLE:
    "A photo or file for this record can't be read right now. Try again in a moment; if it still fails, upload the file again.",
  EXPORT_NOT_GRANTED: "Your access doesn't include exporting this report. Ask the Super Admin to add Export reports for this page.",
  EXPORT_TOO_LARGE: 'There are too many rows to export at once. Choose a shorter period, a barangay or more filters, and export again.',
  FIELD_LOCKED: "Some fields are always shown on the Resident ID card and can't be turned off. Turn them back on and save again.",
  FILE_FORBIDDEN: "You can't use this file: it was uploaded by someone else, or it belongs to a record outside your access.",
  FILE_INVALID:
    "That file can't be used here: it is missing, was uploaded by someone else, or is the wrong kind of file. Upload it again from this form.",
  FILE_INFECTED: 'The safety check found a problem in this file, so it was not saved. Choose another file.',
  FILE_MISSING: 'No file was attached, or the file is empty. Choose the file again and upload it.',
  FILE_NOT_CHECKED:
    'This file could not be checked for viruses, so it was not saved. If it has a password, remove it, then upload it again.',
  FILE_SCAN_UNAVAILABLE: 'Files cannot be checked for viruses right now, so this one was not saved. Try again in a few minutes.',
  FILE_TOO_LARGE: 'This file is too large. Make it smaller, or split it into parts, and upload it again.',
  FILE_TYPE_NOT_ALLOWED:
    "This kind of file isn't accepted here. Use a photo (JPEG, PNG or WebP), or a PDF or MP4 video where the form allows one.",
  FOLLOWUP_COMPLETION_IMMUTABLE:
    "This follow-up was already completed another way, and that can't be changed. Record a new follow-up instead.",
  FOLLOWUP_OWNER_OUT_OF_SCOPE: 'Choose a follow-up owner who is assigned to this response office and barangay.',
  FOLLOWUP_OWNER_REQUIRED: 'A response that is not resolved needs a follow-up owner. Choose who will follow it up.',
  FOLLOWUP_TARGET_MISMATCH: 'Choose one of the audiences this advisory was sent to.',
  FORM_OUTDATED: 'This form changed since you opened it. Reload the page and fill it in again.',
  HANDOFF_DEPENDENCY_CHANGED:
    'This handoff changed or was replaced after it was sent. Reload the incident and acknowledge the current handoff.',
  HAS_REQUESTS: "This service already has requests, so it can't be deleted. Archive it instead.",
  HEADS_HOUSEHOLD: 'This person is the head of a household with other people. Open that household and use Combine with another household.',
  HEAD_CANNOT_BE_MEMBER: "The head of the household is already part of it, so don't add them as a member.",
  IDEMPOTENCY_CONFLICT: 'This was already sent once with different details. Start again from the page.',
  IDENTITY_ALIAS_LIMIT: "The resident's full record history is needed and is not available. Try again shortly.",
  IMAGE_ASPECT_RATIO: {
    template:
      'This picture must have the shape {expected} (width to height), but it is {width} by {height} pixels. Crop it to {expected} and upload it again.',
    else: 'This picture is not the right shape. Crop it to the shape asked for and upload it again.',
  },
  IMPROVEMENT_ALREADY_COMPLETED:
    'This improvement is already completed. Edit or reopen the plan before you replace its completion evidence.',
  IMPROVEMENT_OUT_OF_SCOPE: 'A finding must be for one of the offices and barangays this report covers. Choose from those.',
  INCIDENT_CONTENT_LOCKED:
    "This incident's details can only be changed while it is Received or Validated. Cancel the current step or reopen the incident first.",
  INCIDENT_EVIDENCE_LIMIT: 'This incident already keeps 100 photos and files, the most allowed, so no more can be added.',
  INCIDENT_NOT_OWNED: 'Only the person who filed this report can open it.',
  ARRIVAL_PLACES_REVIEW_REQUIRED: 'Check with each place that the people are there, tick that you did, then approve again.',
  RELIEF_LIST_OPERATION: 'A list needs an open relief operation of a disaster that has not ended.',
  RELIEF_LIST_PROGRAM: 'This program gives nothing per family in this operation now. Choose another one.',
  RELIEF_LIST_EMPTY:
    'No family was found that isn’t on another list already. Choose another source, or make an empty list and add families by hand.',
  RELIEF_LIST_STATUS: 'This list was approved or taken away meanwhile. It is read again: look at it before you go on.',
  RELIEF_LIST_CHANGED: 'Families were added or taken off after this page was opened. The list is read again: check it, then approve it.',
  RELIEF_LIST_USED: 'Relief was handed out from it already, so it stays.',
  RELIEF_LIST_FAMILY_LISTED: {
    template: 'This family waits for this relief on a list already: {list}.',
    else: 'This family waits for this relief on another list already.',
  },
  RELIEF_LIST_GIVEN: {
    template: 'This family got its relief already, from {by}.',
    else: 'This family got its relief already.',
  },
  RELIEF_LIST_STOPPED: 'Nothing can be handed out from this list now. The list is read again, and says why.',
  RELIEF_LIST_NOT_NOW: 'This family can’t get a pack now. Press Try again to see why.',
  RELIEF_LIST_BATCH: 'This batch has too little left or can’t be used now. Close this, choose another batch, then hand out.',
  RELIEF_LIST_UNDO_LATE: 'A hand-out can be undone only on its own day. Correct the stock with a count instead.',
  PHYSICAL_RECIPIENT_MISMATCH: 'Choose somebody of this family.',
  CASUALTY_ALREADY_LISTED: 'Somebody with this name is already on this list. Look whether it is the same person before you save.',
  CASUALTY_SELF_CHECK: 'You recorded this person, so somebody else checks it.',
  CASUALTY_NOT_WAITING: 'This person doesn’t wait to be checked any more. A colleague was first, or the entry changed.',
  CASUALTY_NOT_LISTED: 'This person was taken off the list meanwhile.',
  CASUALTY_NOT_MISSING: 'Only a missing person can be marked as found alive.',
  CASUALTY_LIST_CHANGED: 'The list changed after this page was opened. The numbers are read again: look at them, then approve.',
  CASUALTY_LIST_SAME: 'Nothing changed since the last approved list, so there is nothing to approve.',
  INVALID_CASUALTY_DATE: 'The day has to be between the start of the disaster and today.',
  INDEPENDENT_ADMISSION_REVIEW_REQUIRED: "Someone else from the MDRRMO must review this. You can't review an admission you recorded.",
  INTAKE_ACTUAL_ACTOR_REQUIRED: 'Do this as yourself, not while viewing as someone else.',
  INTAKE_ASSIGNMENT_REQUIRED:
    "You aren't assigned to this program. Choose a program you are assigned to, or ask the Super Admin to assign you.",
  INTAKE_CATALOGUE_CHOICE_UNAVAILABLE: 'There are no relief items to choose from right now. Describe the need without choosing an item.',
  INTAKE_CATALOGUE_INCOMPLETE: "This relief program's published details can't be loaded right now. Try again shortly.",
  INTAKE_DECISION_LINEAGE_UNAVAILABLE: "The decision on this request and its items can't be confirmed right now. Try again shortly.",
  INTAKE_HISTORY_INCOMPLETE: "This request's history can't be confirmed, so it is paused. Ask the Super Admin to check it.",
  INTAKE_NOT_DRAFT: "Only your own draft requests can be edited or submitted. This one was already submitted or is someone else's.",
  INTAKE_NOT_REQUESTED:
    'Assessment can start only once, on a submitted request. This one is not submitted, or its assessment has already started.',
  INTAKE_PROGRAM_UNAVAILABLE: 'That relief program is not open now. Choose a current program, or describe the need without one.',
  INVALID_ADVISORY_RECEIPT: "The delivery receipt couldn't be read. Check it and try again.",
  INVALID_ADVISORY_RECEIPT_SIGNATURE: "The delivery receipt couldn't be confirmed, so it wasn't recorded.",
  INVALID_ADVISORY_RECEIPT_TIME: "The delivery receipt has a time before the send or in the future, so it wasn't recorded.",
  INVALID_ADVISORY_VALIDITY: 'The advisory must expire after it is issued, and within 366 days.',
  INVALID_ASSESSMENT_DATES: "Check the dates: the assessment date can't be in the future, and the expiry date can't be before it.",
  INVALID_COMMAND_EVIDENCE: "This file can't be attached here. Upload it again from this incident, then attach it.",
  INVALID_COMMAND_PHASE: 'Only a Received or Validated incident can be triaged. Reload the incident to see where it is now.',
  INVALID_DAMAGE_CONTENT:
    'Some details of this damage report need fixing. Check the families and people you chose, the counts, the sources of estimates and the observation date, then save again.',
  INVALID_FAMILY_MEMBER: 'Choose members of this family, each only once.',
  INVALID_FOLLOWUP_DATE: "The due date can't be before today. Choose today or a later date.",
  INVALID_HOUSEHOLD_REFERENCE:
    'Each household can be listed only once, and only households of this barangay. Check the list and try again.',
  INVALID_IMAGE: 'This picture could not be read. Choose another picture and try again.',
  INVALID_IMPROVEMENT_DATE:
    "Check the dates: the observation can't be in the future or before the disaster started, and the due date can't be before the observation.",
  INVALID_ORIGINAL: "This file can't be read. It may be damaged, password-protected or too large. Use another copy and upload it again.",
  INVALID_OUTREACH_TIME: "Check when the outreach happened: it can't be in the future or before the advisory was issued.",
  INVALID_PDF: "This PDF can't be opened or has a password. Upload a PDF without a password.",
  INVALID_READINESS_CHECK: 'Some readiness checks are not part of this assessment, or are listed twice. Reload the page and try again.',
  INVALID_REOPEN: 'Only a closed incident can be reopened.',
  INVALID_REPORT_PERIOD:
    'Check the report period: it must start before it ends, end no later than now, not end before the disaster started, and cover 366 days or less.',
  INVALID_RESPONSE_TIME: "Check the time: it can't be in the future, before the report came in, or before the last recorded step.",
  INVALID_SIGNATURE: "The payment provider's notice could not be verified, so it was ignored.",
  INVALID_SUPERSESSION: "An advisory can't replace itself. Choose another advisory as the replacement.",
  INVALID_TRANSITION: "This can't be done at its current status. Reload the page to see where it stands now.",
  INVALID_VIDEO: "This video can't be played. Upload it again as an MP4 file.",
  INVALID_WEBHOOK: 'The payment provider sent a notice the server could not read. Nothing was changed.',
  KEY_TAKEN: 'Another service already uses this name. Change the name and save again.',
  LEGACY_CONTENT_REVIEW_REQUIRED:
    "This older report's type or details need correcting before it can be adopted. Correct them on the report first, then adopt it.",
  LEGACY_INCIDENT_LIST_LIMIT:
    'There are too many incident reports to show in this list. Open them from Command & response, which shows them page by page.',
  LGU_SCOPE_REQUIRED: 'This needs access to the whole LGU, not only some barangays. Ask the Super Admin.',
  LOCATION_COORDINATE_PAIR: 'Enter both the latitude and the longitude, or leave both empty.',
  LOCATION_FUTURE: "The time the location was taken can't be in the future. Check the date and time.",
  LOCATION_REQUIRED:
    "Record the resident's barangay and address first. For a pickup, also confirm where they are now and give the pickup point.",
  LOCATION_STATE_MISMATCH: 'The location was refused or not available, so leave the coordinates empty.',
  MANAGED_DIRECTORY_CHANNEL: 'This number belongs to a contact in the Coordination directory. Change it there instead of in Hotlines.',
  MANAGED_DIRECTORY_CONTACT: 'This contact is managed in the Coordination directory. Change it there instead of in Hotlines.',
  MANUAL_LOCATION_NOT_GPS: 'Accuracy is only for a location taken from the device. Clear the accuracy, or choose the device location type.',
  MAPPING_COMMAND_UNRESOLVED: 'Your earlier request has no result yet. Keep the page open and check again shortly; do not send it again.',
  MAPPING_HISTORY_INCONSISTENT:
    "The history of this request's assistance must be checked before this can continue. Ask the Super Admin to check it.",
  MAPPING_QUANTITY_RULE:
    "That quantity doesn't follow the program's published rules. Check the quantity the rules allow and enter it again.",
  MAPPING_REFERENCE_REQUIRED: "Use the relief operation and item from the program's published rules. Reload the page and choose again.",
  MDRRMO_ASSIGNMENT_REQUIRED: 'This needs an assignment to the MDRRMO, even for administrators. Ask the Super Admin to assign you.',
  MEDIA_DECODER_BUSY: 'The server is busy checking another video. Try again in a moment.',
  MEDIA_DECODER_UNAVAILABLE: "Videos can't be checked on the server right now. Try again later, or attach photos instead.",
  MERGE_NEEDS_SAME: 'Requests can only be moved to the other account when both accounts belong to the same person.',
  MUNICIPAL_COMMAND_REQUIRED:
    'Managing response teams needs access to the whole municipality, not only some barangays. Ask the Super Admin.',
  MUNICIPAL_REVIEW_REQUIRED: 'Only staff who cover the whole municipality can do this. Ask the Super Admin.',
  NAME_TAKEN: 'That name is already in use. Choose another name.',
  NEEDS_FIELD_REQUIRED: 'Family profiling needs the View evacuee needs access. Ask the Super Admin.',
  NEVER_PUBLISHED: 'This item was never published, so there is no earlier version to go back to. Delete it instead.',
  NOT_BY_METHOD: 'Reconciliation is shown by day, not by payment method. Clear the payment method filter.',
  NOT_LIVE: 'Only an item that is live in the app can be hidden. Reload the page to see its status.',
  NOT_MULTIPART: "The file didn't come through. Choose one file and upload it again.",
  NOT_PAID: 'This payment has not been paid yet, so it has no receipt.',
  NOT_REFUNDABLE: 'Only a paid payment can be refunded. This one is not paid, or was already refunded.',
  NOT_REGISTERED: "This account hasn't finished registering as a resident. Finish registration in the Milagros app first.",
  NOT_SETTLED: 'This duplicate alert is still open, so there is nothing to reopen.',
  NOT_SUPPORTED: "This isn't available on this server yet. Ask the Super Admin.",
  NOT_YOURS: 'You can only delete your own comment.',
  NO_DRAFT: 'There are no unpublished changes to discard. Reload the page to see the latest version.',
  NO_REPLY: 'This comment has no reply any more. Reload the page.',
  NO_RESIDENT_REPORTER: "This report has no resident account to contact. The reporter's details are on the case.",
  OFFICER_DETAILS_REQUIRED: "Fill in the officer's name, e-mail and phone first.",
  OFFICE_OUT_OF_SCOPE:
    'This belongs to an office you are not assigned to. Choose one of your own offices, or ask the Super Admin to assign you.',
  ONBOARDING_UNAVAILABLE: 'Registration is not open for this account on this test server. Use one of the allowed test accounts.',
  ONLINE_PAYMENT: 'This is an online payment. It is marked paid when the payment provider confirms it, not by staff.',
  ORIGINAL_BUSY: 'Another file is being uploaded right now. Wait a moment and try again.',
  ORIGINAL_CONFLICT: 'This file or its upload changed since you started. Reload the page and try again.',
  ORIGINAL_DECLARATION_MISMATCH: "The file that arrived isn't the one you chose. Upload the original file again.",
  ORIGINAL_ENVELOPE_LIMIT: 'This file is too large. Use a smaller file and upload it again.',
  ORIGINAL_INTENT_UNKNOWN: "This upload wasn't started or has expired. Upload the original file again.",
  ORIGINAL_PARENT_REQUIRED: "This evidence item is no longer on the evacuation center's profile. Reload the profile and try again.",
  ORIGINAL_PARTS: 'Upload exactly one file, then try again.',
  ORIGINAL_QUOTA: "Too many original files are held for this record, so this can't be done now. Ask the Super Admin.",
  ORIGINAL_RESOURCE_LIMIT: 'This file took too long to check. Use a smaller or simpler file and upload it again.',
  ORIGINAL_SESSION_CHANGED:
    "You signed in again after this upload started, so it can't continue. Reload the page and upload the file again.",
  ORIGINAL_TRANSFER_TIMEOUT: 'The upload took longer than 60 seconds and was stopped. Check your connection and upload the file again.',
  ORIGINAL_UNAVAILABLE:
    "The original file for this record isn't available right now. Try again in a moment, or upload it again from the record's page.",
  OUTREACH_TARGET_MISMATCH: "This audience is not one the advisory was sent to. Choose one of the advisory's audiences.",
  OVERVIEW_CAPACITY_INCONSISTENT:
    "The evacuation center capacity and headcount don't agree, so these figures can't be shown. Try again shortly, or ask the Super Admin.",
  OVERVIEW_COUNT_OUT_OF_RANGE: 'The evacuation center totals are too large to add up exactly. Choose fewer centers.',
  PASSWORD_SAME: 'Choose a password that is different from the current one.',
  PHYSICAL_ACTION_UNAVAILABLE: "This step can't be done on this relief request now. Reload the request to see what is still needed.",
  PHYSICAL_ACTUAL_ACTOR: 'Do this as yourself, not while viewing as someone else.',
  PHYSICAL_APPROVAL_LINEAGE: "The approval history of this request can't be confirmed, so this is paused. Ask the Super Admin to check it.",
  PHYSICAL_APPROVAL_REQUIRED: 'Only an approved request can be released. This one has no approved item and quantity.',
  PHYSICAL_ASSIGNMENT_REQUIRED: 'You are not assigned to this relief program. Ask the Super Admin to assign you to it.',
  PHYSICAL_CANONICAL_OWNER: 'The account this request belongs to changed. Reload the request and check it again.',
  PHYSICAL_CHANGED: 'This record changed since you opened it. Reload the page and try again.',
  PHYSICAL_CLAIM_LINEAGE:
    "Where this claim's allocation came from can't be confirmed, so it can't be changed. Try again shortly, or ask the Super Admin.",
  PHYSICAL_COMMAND_UNRESOLVED: 'Your earlier request has no result yet. Keep the page open and check again shortly; do not send it again.',
  PHYSICAL_CURRENT_OFFICE_SCOPE: "You don't have access to the office that now runs this program. Ask the Super Admin for access to it.",
  PHYSICAL_CURSOR_CHANGED: 'The stock list changed while you were paging through it. Reload it from the first page.',
  PHYSICAL_HISTORICAL_ASSIGNMENT: 'You are not assigned to the relief program of this record. Ask the Super Admin to assign you to it.',
  PHYSICAL_HISTORICAL_SCOPE: "You don't have access to the office or warehouse of this record. Ask the Super Admin for access to them.",
  PHYSICAL_HISTORICAL_WAREHOUSE_OFFICE:
    "You don't have access to the office of this record's warehouse. Ask the Super Admin for access to it.",
  PHYSICAL_HISTORY_UNAVAILABLE: 'The full release history is needed and is not available. Try again shortly, or ask the Super Admin.',
  PHYSICAL_OCCURRENCE: "Check the time: it can't be in the future or earlier than the step before it.",
  PHYSICAL_OFFICE_SCOPE: "You don't have access to the office that runs this program. Ask the Super Admin for access to it.",
  PHYSICAL_OPERATION_UNAVAILABLE: 'This request has no approved relief yet, so nothing can be released.',
  PHYSICAL_ORIGINAL_OFFICE: "You don't have access to the office that made this allocation. Ask the Super Admin for access to it.",
  PHYSICAL_PROGRAMME_ACCESS:
    "This relief program is no longer listed in Tulong, so access to it can't be checked. Ask the Super Admin to check it.",
  PHYSICAL_QUANTITY:
    "Use the full approved quantity and unit. Part of an approved item can't be reserved, released or delivered on its own.",
  PHYSICAL_RECEIPT_CONSERVATION: 'The usable, damaged and missing quantities must add up to the full quantity issued. Check the numbers.',
  PHYSICAL_STATE_UNAVAILABLE:
    "The release history of this request is incomplete, so its quantities can't be shown. Ask the Super Admin to check it.",
  PHYSICAL_STOCK_AUTHORITY:
    "This stock lot can't be used: its opening stock is not recorded, or its unit doesn't match the approved one. Choose another lot.",
  PHYSICAL_STOCK_INSUFFICIENT: "This lot doesn't have enough stock for that quantity. Enter a smaller quantity or choose another lot.",
  PHYSICAL_STOCK_SCOPE: 'Stock can be checked only for the item and program this request was approved for. Reload the page and try again.',
  PHYSICAL_STOCK_UNAVAILABLE: "That stock lot can't be used for this release. Choose another lot that has stock.",
  PHYSICAL_WAREHOUSE_SCOPE:
    'You need access to this warehouse and its office; an administrator role alone is not enough. Ask the Super Admin for access.',
  PLANNING_ACCESS:
    "This can't be done this way. Sign in as yourself, not as the Super Admin or while viewing as someone else, and choose only this family's current members and records.",
  PLANNING_SOURCE_CHANGED: "The evacuation center's setup changed. Reload the center and check it again.",
  POLICY_PENDING: "The reporter's contact details stay hidden until the LGU decides its data privacy rules for them.",
  // Live test D5.6 (24 Dec 2026): transfers said "Canonical placement index needs reconciliation".
  POPULATION_RECONCILIATION_REQUIRED: "The family's placement records don't match yet. Ask an administrator to check them, then try again.",
  POST_NOT_PUBLISHED: "This post is not in the app, so its comments can't be answered.",
  PRIVACY_REQUEST_OPEN: 'This resident already has an open request of this kind.',
  PRIVATE_RESPONSE_EVIDENCE: "This photo or file is private to the person who sent it, so it can't be opened or attached here.",
  PROFILING_EMPTY: 'No one in your barangays is recorded as present at this evacuation center, so there is nothing to export.',
  PROFILING_SCOPE_INCOMPLETE: {
    template:
      '{withheld_families} families ({withheld_people} people) here are outside your access, so they will be left out. Confirm to export the rest.',
    else: 'Some families here are outside your access and will be left out. Confirm to export the rest.',
  },
  PROFILING_TEMPLATE_CHANGED: "The family profiling form can't be made right now because its template file changed. Tell the Super Admin.",
  PROGRAMME_CLAIM_LIMIT: "The resident's full assistance history is needed and is not available. Try again shortly.",
  PROTECTED: "The national 911 line is built in, so it can't be removed or replaced.",
  PUBLIC_CONTACT_UNAVAILABLE: 'This contact is not published right now.',
  PUBLISH_ISSUES: "This service isn't ready to publish. Fix the points listed under Before publishing, then publish again.",
  PURPOSE_NOT_ALLOWED: "You can't upload this kind of file here. Ask the Super Admin if your access should include it.",
  READINESS_ACTUAL_ACTOR: 'This is recorded under your own account. Stop viewing as someone else, then try again.',
  READINESS_ASSIGNMENT_REQUIRED:
    'You are not assigned to this evacuation center for this step. Your role alone is not enough. Ask the Super Admin to assign you.',
  // EC-3 (25 Dec 2026): a family left while the center was sent or approved ("Material/source/opening changed since submission").
  READINESS_BASIS_CHANGED:
    'The center changed since you opened this: someone was checked in or out, a need was saved or its setup changed. Nothing was sent or approved. It was read again: check it, then try once more.',
  READINESS_CENTRE_UNASSIGNED:
    'No evacuation center is assigned to you, so there is nothing to show. Ask the Super Admin to assign you one.',
  READINESS_COMMAND_NOT_FOUND: 'The result is not known yet. It may still have been recorded; check the list before you send it again.',
  READINESS_CONFIGURATION_REQUIRED: 'This evacuation center has no setup yet. Make its setup first, then try again.',
  READINESS_DEPENDENCY_UNAVAILABLE:
    "Resource, receiving center and handoff readiness can't be confirmed here yet. Confirm the other checks only.",
  READINESS_DESIGNATION_CHANGED:
    "Your assignment to this evacuation center is no longer through the MDRRMO. Ask the Super Admin to update the center's team.",
  READINESS_EVIDENCE_REQUIRED: 'Name who is responsible and add the evidence before you mark this check complete.',
  READINESS_IDENTITY_CHANGED: "The family's owner, household or members changed. Reload the family and check it again.",
  READINESS_INDEX_INCONSISTENT:
    "The room placements at this evacuation center don't match and must be checked first. Tell the Super Admin.",
  READINESS_MANAGED_REQUIRED: 'This evacuation center has no managed profile yet. Create its profile first.',
  READINESS_MEMBER_SCOPE: "This family belongs to an office outside your access, so its members can't be shown.",
  READINESS_NOT_APPLICABLE:
    "Readiness can't be worked out for this evacuation center yet: some of its details are missing or don't agree. Complete its profile and try again.",
  // Live test D3.0 (24 Dec 2026): "reconcile a new generation" was office wording.
  READINESS_OPENING_EXISTS:
    "An opening count is already on record, so the first one can't be set again. In the center's readiness, choose another opening plan, then save and send it again.",
  READINESS_ROOM_UNAVAILABLE:
    "The center's current opening uses a room that was removed or is no longer in use. Check the opening's rooms, then try again.",
  READINESS_SELF_ASSIGNMENT: "You can't choose yourself. Ask another administrator to do it.",
  // Data review (24 Dec 2026): no one decides their own submission; the preparer can still save a new revision.
  READINESS_SELF_DECISION: 'You sent this center for approval, so another approver decides it. You can still save a new revision.',
  READINESS_SOURCE_CHANGED:
    "The evacuation center's profile changed after its setup was made. Open the setup and choose Link to the new profile, then try again.",
  RECEIVER_OUT_OF_SCOPE: "Choose a receiver who is assigned to the receiving office and to the incident's barangay.",
  RECEIVING_ACKNOWLEDGEMENT_REQUIRED:
    'The receiving office has not acknowledged this handoff yet. A destination that was only typed in or proposed does not count. Wait for their acknowledgement, then try again.',
  // Live test D5.6 (24 Dec 2026): "Current explicit receiving-center assignment required".
  RECEIVING_ASSIGNMENT_REQUIRED:
    'Only staff who have this center among their receiving centers can record arrivals there. The Super Admin gives receiving centers on your page: Access control › Admin users › your name › Offices › Evacuees.',
  RECEIVING_HANDOFF_APPLICABLE:
    "Receiving coordination was asked for on this incident, so it can't be skipped. Keep the handoff and wait until it is acknowledged before you propose closure.",
  REGISTRATION_CONFLICT: 'An earlier registration with different details is not finished yet. Try again with the same details as before.',
  REGISTRY_SCOPE_LIMIT: 'There are too many records to load at once. Try again later.',
  RELIEF_ACCESS_PARENT: 'To give access to a warehouse, also give access to the office it belongs to.',
  RELIEF_ACTUAL_ACTOR_REQUIRED:
    "Return to your own account to do this. Relief reviews, batches and stock changes can't be done while viewing as someone else.",
  // Matrix S S7.11, S7.13 (25 Dec 2026): a move or a close while an allowance change is saved and not published.
  RELIEF_ALLOWANCE_DRAFT_PENDING:
    "A change to what families get is saved but not published. Open the program's allowance, publish the change or put it back, then try again.",
  RELIEF_CYCLE_WINDOW: 'The relief operation must close after it opens. Check the dates.',
  RELIEF_EXECUTION_NOT_AVAILABLE:
    'This relief action is paused on this server right now. Any draft you saved is kept. Ask the Super Admin.',
  RELIEF_EXPIRY_ALREADY_RECORDED: "This batch's expiry was already recorded, so it can't be changed. Refresh the batch to see it.",
  RELIEF_EXPIRY_REQUIRED: 'Enter the expiry date when it is known. Leave it empty when the expiry is unknown or does not apply.',
  RELIEF_IDENTITY_CHANGED: 'The family changed. Edit the draft to refresh the family before you review it.',
  RELIEF_NEGATIVE_BUFFER: "The buffer can't be less than 0. Enter 0 or more.",
  RELIEF_NOTE_PERMISSION:
    'Your access does not include private relief notes. Leave the note empty, or ask the Super Admin for View relief notes.',
  RELIEF_NOT_DRAFT: 'Only a draft request can be changed or submitted. Reload the page to see its current status.',
  RELIEF_OFFICE_OUT_OF_SCOPE: 'You are not assigned to this relief office. Ask the Super Admin to assign you to it.',
  RELIEF_OFFICE_UNASSIGNED: 'No relief office is assigned to you. Ask the Super Admin to assign you one.',
  RELIEF_OPENING_ALREADY_DECLARED: "This lot already has stock or stock movements, so its opening stock can't be set again.",
  RELIEF_OPENING_UNKNOWN: "Record this item's opening stock in the warehouse first, then receive or correct stock.",
  RELIEF_POLICY_UNAVAILABLE: "The relief rules this needs are not set up on this server, so it can't be done yet. Ask the Super Admin.",
  RELIEF_QR_INVALID: 'That QR code or reference is not complete. Scan the QR code again, or type the whole reference.',
  RELIEF_QR_NOT_AVAILABLE:
    "This QR code isn't available for this request. Check it is the family's current code, or reload and try again in a moment.",
  RELIEF_QR_RECIPIENT_UNRESOLVED:
    "The recipient can't be confirmed for this request, or the request is no longer eligible. Reload the request and check the recipient.",
  RELIEF_QR_REVOKED: 'This QR code was replaced by a newer one. Use the current QR code of this request.',
  RELIEF_QR_SCOPE: 'You need a current assignment to this program and its office. Ask the Super Admin.',
  RELIEF_QR_STALE: 'This request or its family changed. Reload the record and check it again.',
  RELIEF_QR_VERSION_CONFLICT: 'This request or its QR code changed since you opened it. Reload the page and try again.',
  RELIEF_QUANTITY:
    "Check the quantity. It must be more than zero, in the item's unit, and can't bring stock below zero or below what is held.",
  RELIEF_RECIPIENT_IMMUTABLE: "The family on a request can't be changed. Make a new request for the other family.",
  RELIEF_REFERENCE_EXISTS:
    'This warehouse was already saved with different details, or it changed since. Reload the page and check it before you save again.',
  RELIEF_REFERENCE_IMMUTABLE: "The warehouse, item, relief operation and source of a request can't be changed. Make a new request instead.",
  RELIEF_REFERENCE_OFFICE: 'The warehouse, item and relief operation must all belong to the same office. Choose ones from that office.',
  RELIEF_REFERENCE_SCOPE: "Choose a warehouse in the family's own barangay, with an item and relief operation from the same office.",
  RELIEF_REVIEW_COMMAND_NOT_FOUND:
    'Your earlier review has no result yet. It may still have been recorded; reload the request before you try again.',
  RELIEF_REVIEW_REFERENCE_UNAVAILABLE:
    'The warehouse, item or relief operation on this request is no longer in use. Edit the request and choose current ones.',
  RELIEF_REVIEW_VERSION_CONFLICT: 'Someone else changed this review. Reload it and check it before you try again.',
  // N3 (25 Dec 2026): "choose it again" never helped; the item has to be checked again first.
  RELIEF_SOURCE_NOT_CURRENT:
    'The item or the relief operation is past its “Check again by” day, so nothing was saved. Ask whoever manages the relief catalogue to check it again, then reload the page.',
  RELIEF_STOCK_ADJUST_UNSUPPORTED:
    "This stock can't be adjusted. Check that the item and warehouse are active and the date isn't in the future.",
  RELIEF_STOCK_RECEIVE_UNSUPPORTED:
    "This stock can't be received. Check that the item and warehouse are active, the date isn't in the future, and the stock is usable and not expired.",
  RELIEF_STOCK_UNIT_CHANGED: "The item's unit or stock lot changed. Reload the page and try again.",
  RELIEF_THRESHOLD_UNAVAILABLE:
    "The low-stock level set for this relief item doesn't fit its unit. Fix the item's low-stock level in Relief & logistics.",
  RELIEF_UNIT_PRECISION: "This item's unit doesn't allow that many decimal places. Round the quantity and enter it again.",
  RELIEF_WAREHOUSE_OUT_OF_SCOPE: 'You are not assigned to this warehouse. Ask the Super Admin to assign you to its office and warehouse.',
  REPORTED_RELATION_SOURCE:
    'If the report names a family or household, give its reference and where that came from. If it names none, leave both empty.',
  REPORT_IMPROVEMENT_LIMIT: 'This report covers too many improvement records. Choose fewer offices, barangays or days.',
  REPORT_OFFICE_OUT_OF_SCOPE: 'This report includes an office you are not assigned to. Choose only your offices, or ask the Super Admin.',
  RESOURCE_IDENTITY_IMMUTABLE: "A team or vehicle's office and type can't be changed. Add a new one instead.",
  RESOURCE_VERSION_REQUIRED: 'The teams on this dispatch changed. Reload the incident and try again.',
  RESPONDER_AREA_UNAVAILABLE:
    "The responder's access doesn't cover every barangay this team or vehicle serves. Choose another responder or fewer barangays.",
  RESPONDER_OFFICE_UNAVAILABLE:
    'The responder is not assigned to this response office. Choose another responder, or ask the Super Admin to assign them.',
  RESPONSE_NOT_DISPATCHED: 'A team must be sent to this incident before you record a response. Dispatch a team first.',
  REVALIDATION_REQUIRED: 'Save your changes first, then reload the page and validate.',
  REVERIFY_REQUIRED: 'Save your changes first, then reload the page and confirm the details again.',
  REVIEW_AUTHORITY:
    "You can't act on this center review. The person who prepared it and each reviewer must be different staff members, each signed in as themselves.",
  REVIEW_CONFLICT: 'This center review changed since you opened it. Reload the page and check it before you try again.',
  REVIEW_UNAVAILABLE:
    "This center review can't go ahead right now because its review rules or files are not available. Ask the Super Admin to check it.",
  RULE_ASSIGNMENT_REQUIRED: 'You are not assigned to this relief program. Ask the Super Admin to assign you to it.',
  RULE_CONFIGURATION_INCOMPLETE: 'Some rule settings are not filled in. Complete every setting before you publish.',
  RULE_HISTORY_INCOMPLETE: "The history of these program rules can't be confirmed, so this is paused. Ask the Super Admin to check it.",
  RULE_NOT_ACTIVE: "These program rules are not published now, so they can't be withdrawn.",
  RULE_OFFICE_OUT_OF_SCOPE:
    "You don't have access to this program's office; an administrator role alone is not enough. Ask the Super Admin for access to it.",
  RULE_OFFICE_SOURCE_UNAVAILABLE: {
    template:
      "This program's office, {office}, is not in the office list. Ask the Super Admin to correct the program's office or add the office to the list.",
    else: "This program's office is not in the office list. Ask the Super Admin to correct the program's office or add the office to the list.",
  },
  RULE_PROGRAM_UNAVAILABLE: 'This relief program is not published, or it was archived. Choose a current program.',
  RULE_SOURCE_UNAVAILABLE: "This relief program's published details can't be loaded right now. Try again shortly.",
  RULE_VERSION_CONFLICT: 'Someone else changed these program rules. Reload them, check the changes, and try again.',
  SCHEDULE_TOO_FAR: 'Schedule it at most 90 days ahead.',
  SCHEDULE_TOO_SOON: 'Schedule it at least 10 minutes from now.',
  SCOPED_EVIDENCE_ROUTE_REQUIRED: 'Open this file from the record it belongs to: its assessment, incident or barangay update.',
  SELF_EDIT: "You can't change your own access or offices. Ask another person who manages Access control.",
  SIGNATURE_INVALID: 'Draw the signature again, or upload it as a file.',
  SOURCE_OFFICE_OUT_OF_SCOPE:
    'This report uses records from an office you are not assigned to. Choose only your offices, or ask the Super Admin.',
  SOURCE_REQUIRED: 'Say where this information comes from, such as the document or the page where it is published.',
  SUBMISSION_EVIDENCE_REQUIRED:
    'Before you submit, fill in when it was observed, the source and the method, and attach at least one original photo or file.',
  TEAM_DUPLICATE: 'The same officer is listed twice. Remove one and save again.',
  TEAM_EMPTY: 'Add at least the team leader to this team.',
  TEAM_LEADER: 'A team needs exactly one team leader. Mark one officer as the leader.',
  TEAM_UNKNOWN_STAFF: 'Choose officers from the list of staff accounts.',
  TOKEN_REVOKED: 'Your session has ended. Sign in again.',
  TRANSFER_HISTORY_SCOPE:
    "This transfer history does not match this family's records, so it can't be shown. Ask the Super Admin to check it.",
  TRANSFER_HISTORY_UNAVAILABLE: "The transfer history can't be shown in full right now. Try again later.",
  TRANSPORT_PEOPLE_REQUIRED: 'Enter how many evacuees were transported, 1 or more.',
  TULONG_ACTIVE_APPLICATION: {
    template: 'This resident already has an active application for this assistance: {reference}. Open that one instead.',
    else: 'This resident already has an active application for this assistance. Open that one instead.',
  },
  TULONG_NO_FEE: 'Residents never pay for Tulong. Set the fee to Free and make payment not required.',
  TULONG_RECEIVED: {
    template: "This resident already received this assistance ({reference}) and can't apply for it again yet.",
    else: "This resident already received this assistance and can't apply for it again yet.",
  },
  UNAUTHENTICATED: 'Your session has ended. Sign in again.',
  UNKNOWN_FIELD: 'Some of these fields are not on the Resident ID card. Reload the page and try again.',
  UNKNOWN_ID_TYPE: 'That ID type is not on the list. Choose an ID type from the list.',
  UNKNOWN_PURPOSE: "This kind of upload isn't accepted here. Reload the page and try again.",
  UNKNOWN_REQUIREMENT: "That requirement isn't on this service's list. Reload the page and choose one from the list.",
  UNRESOLVED_NEEDS: 'Verify the location and settle the support needs before you confirm.',
  UNSUPPORTED_LEGACY_STATE: "Only an older report that is New, Acknowledged or Closed can be adopted. Check this report's status.",
  URL_EXPIRED: 'This file link has expired. Open the file again from its page.',
  USE_TRANSFER: 'To move a resident to another barangay, use Move to another barangay instead of editing the barangay.',
  VALIDATION_ERROR: 'A draft needs a name of at least 3 characters and a group. Fill them in and save again.',
  VERIFIED_ONLY: 'Only the verified account can answer this duplicate alert.',
  VIDEO_CONTAINER_POLICY: "Use an MP4 video. MOV, HEVC and other video formats aren't accepted.",
  VIDEO_POLICY: "This video can't be used. Save it as a standard MP4 of 30 seconds or less, at 1080p or lower, and upload it again.",
};

/** A tab's name as the sidebar shows it. */
const tabName = (key: string) => TABS.find((t) => t.key === key)?.label ?? key;
/** `coordination-directory` → `coordination directory`. */
const words = (slug: string) => slug.replace(/[-_]+/g, ' ');
const field = (d: Record<string, unknown>, k: string) => (typeof d[k] === 'string' && d[k] ? (d[k] as string) : null);

/**
 * `INVALID_GRANT` (Milagros-Backend access/grants.ts): the access being saved names a tab, page, item or action the
 * portal no longer has, usually a leftover of a removed program. Says which one: `"Food AICS" on Tulong`.
 */
export function grantLeftover(code: string, details: unknown): string | null {
  if (code !== 'INVALID_GRANT' || !details || typeof details !== 'object') return null;
  const d = details as Record<string, unknown>;
  const tab = field(d, 'tab'),
    sub = field(d, 'sub'),
    item = field(d, 'item'),
    action = field(d, 'action');
  if (!tab) return null;
  if (action && item) return `the "${action}" action on "${item}" in ${tabName(tab)}`;
  if (item) return `"${item}" on ${tabName(tab)}`;
  if (sub) return `the page "${words(sub)}" on ${tabName(tab)}`;
  return `a tab called "${words(tab)}"`;
}

/**
 * Live test 24 Dec 2026 (I31): `EVENT_ENDED` with `details.event_id` is a disaster marked completed, which takes no more
 * damage reports. The damage pages say the same (damage-api.ts `damageError`). Without it, the code is a community event
 * that has ended (Balita), and the general line stays.
 */
export const DISASTER_ENDED =
  'This disaster has ended, so its damage reports can no longer be added or changed. Choose a disaster that is still going on, or ask the MDRRMO to mark this one active again.';
const disasterEnded = (details: unknown) =>
  !!details && typeof details === 'object' && !Array.isArray(details) && !!field(details as Record<string, unknown>, 'event_id');

function filled(copy: ServerCopy, details: unknown): string {
  if (typeof copy === 'string') return copy;
  const d = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>) : {};
  let missing = false;
  const out = copy.template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = d[k];
    if ((typeof v === 'string' && v.trim()) || (typeof v === 'number' && Number.isFinite(v))) return String(v);
    missing = true;
    return '';
  });
  return missing ? copy.else : out;
}

/** The portal's plain wording for a server error code, or null when the server's own message is plain enough. */
export function serverCopy(code: string, details: unknown): string | null {
  const leftover = grantLeftover(code, details);
  if (leftover)
    return `This access still includes ${leftover}, which is no longer in the portal, so it can't be saved. Take it off, then try again.`;
  if (code === 'INVALID_GRANT')
    return "This access includes something that is no longer in the portal, so it can't be saved. Take it off, then try again.";
  if (code === 'EVENT_ENDED' && disasterEnded(details)) return DISASTER_ENDED;
  const copy = Object.prototype.hasOwnProperty.call(SERVER_COPY, code) ? SERVER_COPY[code] : undefined;
  return copy === undefined ? null : filled(copy, details);
}
