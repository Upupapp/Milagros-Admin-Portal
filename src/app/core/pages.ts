import { BARANGAYS } from './barangays';
import { GENERATED_PAGES } from './generated-pages';
import { SPEC_TAB, subSlug } from './nav';
import { PageConfig } from './page-config';

/**
 * Every sub function's page content. All counts, references and "Sample Resident" names are samples:
 * the portal has no backend yet. Barangays, office heads, office hours, service and program names are real.
 */
const MAIN_PAGES: PageConfig[] = [
  {
    tab: 'residents', sub: 'Verification queue',
    desc: 'New residents wait here until someone checks their ID and address. Approving unlocks Dokyu, Tulong and the Digital ID in the app.',
    stats: [['Awaiting verification', '256', 'clock', 'gold'], ['Verified this week', '84', 'check', 'green'], ['Duplicates flagged', '3', 'copy', 'rose'], ['Rejected this week', '6', 'x', 'slate']],
    title: 'Waiting for a check', hint: 'Oldest first',
    cols: [{ head: 'Resident', key: 'name', type: 'name' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'ID shown', key: 'idType', type: 'text' }, { head: 'Waiting', key: 'wait', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Nicanor Sarmiento', 'Tawad', "Voter's", '2 days', 'Pending Review'], ['Sample Resident 06', 'Bangad', 'PhilSys', '2 days', 'Pending Review'], ['Sample Resident 15', 'Bacolod', "Driver's License", '1 day', 'Pending Review'], ['Sample Resident 16', 'Poblacion East', 'PhilHealth', '1 day', 'Pending Review'], ['Sample Resident 17', 'Jamorawon', 'Postal', '5 hours', 'Pending Review'], ['Sample Resident 18', 'Matanglad', 'PhilSys', '2 hours', 'Pending Review']],
    note: 'The resident is told the result in the app, with the reason if rejected.', action: 'Export list', queue: { id: 'name' },
  },
  {
    tab: 'residents', sub: 'Duplicate accounts',
    desc: 'When a new sign-up looks like an existing resident, both appear here. Decide whether they are the same person.',
    stats: [['Flagged pairs', '2', 'copy', 'rose'], ['Resolved this week', '5', 'check', 'green'], ['Same person', '4', 'users', 'blue'], ['Different people', '1', 'x', 'slate']],
    title: 'Flagged pairs',
    cols: [{ head: 'Resident', key: 'name', type: 'name' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'What matches', key: 'match', type: 'text' }, { head: 'What differs', key: 'diff', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Perlita Quiambao', 'Matanglad', 'Name, birthday, address', 'Mobile number, ID shown', 'Possible duplicate'], ['Sample Resident 08', 'Tawad', 'Name, birthday', 'Purok, mobile number', 'Possible duplicate']],
    rowAction: 'Compare',
  },
  {
    tab: 'digital-id', sub: 'Resident IDs',
    desc: 'Every verified resident carries a Milagros Resident ID in the app. Suspend one if it is misused, or reissue it after a correction.',
    stats: [['Active resident IDs', '10,359', 'id', 'blue'], ['Suspended', '12', 'x', 'rose'], ['Government IDs added', '4,120', 'card', 'gold'], ['QR checks today', '38', 'qr', 'green']],
    title: 'Resident IDs',
    cols: [{ head: 'Resident', key: 'name', type: 'name' }, { head: 'ID number', key: 'no', type: 'text' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'Valid until', key: 'until', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Perlita Quiambao', 'MM-RES-2024-9002', 'Matanglad', 'Dec 2027', 'Active'], ['Sample Resident 07', 'MM-RES-2025-0388', 'Jamorawon', 'Dec 2028', 'Active'], ['Sample Resident 08', 'MM-RES-2025-0412', 'Tawad', 'Dec 2028', 'Suspended'], ['Sample Resident 04', 'MM-RES-2025-0117', 'Poblacion East', 'Dec 2028', 'Active'], ['Sample Resident 05', 'MM-RES-2025-0241', 'Jamorawon', 'Dec 2028', 'Active'], ['Sample Resident 09', 'MM-RES-2026-0032', 'Bacolod', 'Dec 2029', 'Active'], ['Sample Resident 14', 'MM-RES-2023-0041', 'Poblacion West', 'Dec 2025', 'Expired']],
    rowAction: 'Open', action: 'Issue an ID',
  },
  {
    tab: 'digital-id', sub: 'ID card templates',
    desc: 'Which details the Milagros Resident ID shows in the app. Changes apply the next time a resident opens their ID.',
    stats: [['Templates', '1', 'id', 'blue'], ['Fields shown', '6', 'layout', 'green'], ['Valid for', '3 years', 'calendar', 'gold'], ['ID prefix', 'MM-RES', 'tag', 'slate']],
    title: 'Details on the card',
    cols: [{ head: 'Detail', key: 'field', type: 'bold' }, { head: 'Rule', key: 'rule', type: 'muted' }, { head: 'Shown', key: 'status', type: 'pill' }],
    rows: [['Full name', 'Always shown', 'Yes'], ['Photo', 'Always shown', 'Yes'], ['Resident ID number', 'Always shown', 'Yes'], ['Barangay', 'Optional', 'Yes'], ['Valid until', 'Optional', 'Yes'], ['QR code', 'On the back', 'Yes'], ['Birthday', 'Optional', 'No'], ['Blood type', 'Resident chooses', 'No'], ['Emergency contact', 'Resident chooses', 'No']],
    rowAction: 'Change',
  },
  {
    tab: 'dokyu', sub: 'Request queue',
    desc: 'Every document request from the app and the counter: the Certificate of Live Birth and the Death Certificate, plus requests already filed under switched-off services. Open one to move it along; the resident sees each status change.',
    stats: [['Open requests', '373', 'doc', 'blue'], ['Pending Review', '75', 'clock', 'gold'], ['Under Review', '45', 'alert', 'gold'], ['Mark to Release', '52', 'box', 'green']],
    title: 'Document requests', hint: 'Oldest first',
    cols: [{ head: 'Service', key: 'item', type: 'bold' }, { head: 'Reference', key: 'ref', type: 'muted' }, { head: 'Resident', key: 'resident', type: 'text' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'Age', key: 'age', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Barangay Clearance', 'DOK-1188', 'Sample Resident 09', 'Bacolod', '1 day', 'Under Review'], ['Business Permit (New)', 'DOK-1190', 'Sample Resident 05', 'Jamorawon', '5 days', 'Under Verification'], ['Live Birth copy', 'DOK-1171', 'Perlita Quiambao', 'Matanglad', '3 days', 'Mark to Release'], ['Indigency', 'DOK-1192', 'Sample Resident 08', 'Tawad', '6 hours', 'Pending Review'], ['Residency', 'DOK-1193', 'Sample Resident 07', 'Jamorawon', '4 hours', 'Pending Review'], ['Cedula', 'DOK-1185', 'Sample Resident 09', 'Bacolod', '2 days', 'Under Verification'], ['Senior Citizen ID', 'DOK-1169', 'Sample Resident 07', 'Jamorawon', '4 days', 'Mark to Release'], ['Indigency', 'DOK-1194', 'Sample Resident 09', 'Bacolod', '3 hours', 'Pending Review']],
    action: 'Export queue', queue: { id: 'ref' },
  },
  {
    tab: 'tulong', sub: 'Applications',
    desc: 'Assistance applications across the Tulong programs. Check eligibility, approve, and record the release so the resident knows when to claim.',
    stats: [['Open applications', '171', 'heart', 'blue'], ['Under Review', '34', 'clock', 'gold'], ['Approved this week', '21', 'check', 'green'], ['Released this week', '18', 'box', 'green']],
    title: 'Applications', hint: 'Oldest first',
    cols: [{ head: 'Program', key: 'item', type: 'bold' }, { head: 'Reference', key: 'ref', type: 'muted' }, { head: 'Resident', key: 'resident', type: 'text' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'Age', key: 'age', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Medical AICS', 'TUL-0231', 'Sample Resident 04', 'Poblacion East', '3 days', 'Under Review'], ['Burial AICS', 'TUL-0236', 'Sample Resident 08', 'Tawad', '1 day', 'Pending Review'], ['Educational AICS', 'TUL-0229', 'Sample Resident 05', 'Jamorawon', '4 days', 'Approved'], ['Social Pension', 'TUL-0238', 'Sample Resident 09', 'Bacolod', '5 hours', 'Pending Review'], ['Medical AICS', 'TUL-0225', 'Sample Resident 08', 'Tawad', '6 days', 'Mark to Release'], ['Solo Parent', 'TUL-0240', 'Sample Resident 07', 'Jamorawon', '2 hours', 'Pending Review'], ['Medical AICS', 'TUL-0241', 'Sample Resident 09', 'Bacolod', '1 hour', 'Pending Review'], ['Burial AICS', 'TUL-0198', 'Sample Resident 09', 'Bacolod', '41 days', 'Released']],
    note: 'Sample windows and eligibility, not an official call for applications.', action: 'Export applications', queue: { id: 'ref' },
  },
  {
    tab: 'sakuna', sub: 'Incident reports',
    desc: 'Reports residents file from the Emergency screen. Nothing here replaces a call to 911.',
    stats: [['Open reports', '5', 'alert', 'rose'], ['Acknowledged today', '3', 'check', 'green'], ['Centres open', '2 of 5', 'home', 'blue'], ['Active advisories', '0', 'megaphone', 'slate']],
    title: 'Incident reports',
    cols: [{ head: 'Report', key: 'title', type: 'bold' }, { head: 'Reference', key: 'ref', type: 'muted' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'Where', key: 'place', type: 'text' }, { head: 'When', key: 'when', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Flooding', 'SAMPLE-INC-0007', 'Tawad', 'Near the covered court, Purok 3', 'Today, 3:58 AM', 'New'], ['Medical emergency', 'SAMPLE-INC-0005', 'Calumpang', 'Purok 2', 'Mon 21 Sep', 'Acknowledged'], ['Road accident', 'SAMPLE-INC-0002', 'Poblacion East', 'Milagros Boulevard', '10 Sep 2026', 'Closed']],
    side: { title: 'Hotlines in the app', items: [['National emergency', '911'], ['MDRRMO Milagros', 'From the LGU page'], ['LGU main line', 'From the LGU page']], note: 'Only numbers the LGU publishes are shown to residents.' },
    action: 'Send advisory', queue: { id: 'ref' },
  },
  {
    tab: 'payments', sub: 'Transactions',
    desc: 'What residents paid for their requests, by GCash, Maya or at the counter.',
    stats: [['Collected this month', '₱18,450', 'peso', 'green'], ['Paid', '312', 'check', 'blue'], ['Pending', '14', 'clock', 'gold'], ['Refunded', '2', 'x', 'slate']],
    title: 'Transactions',
    cols: [{ head: 'Payment', key: 'ref', type: 'bold' }, { head: 'For', key: 'item', type: 'text' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'Method', key: 'method', type: 'muted' }, { head: 'Amount', key: 'amount', type: 'text' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['PAY-3120', 'Barangay Clearance', 'Bacolod', 'GCash', '₱50', 'Paid'], ['PAY-3119', 'Residency', 'Jamorawon', 'Maya', '₱50', 'Paid'], ['PAY-3118', 'Cedula', 'Bacolod', 'Onsite', 'Sample fee', 'Pending'], ['PAY-3115', 'Barangay Clearance', 'Tawad', 'GCash', '₱50', 'Paid'], ['PAY-3111', 'Residency', 'Jamorawon', 'GCash', '₱50', 'Refunded']],
    side: { title: 'By method', items: [['GCash', '58%', 58], ['Maya', '24%', 24], ['Onsite', '18%', 18]], note: "Fees are samples until the LGU confirms its Citizen's Charter." },
    action: 'Export CSV',
  },
  {
    tab: 'balita', sub: 'Balita posts',
    desc: 'News, notices and reminders residents read from the Balita disc in the middle of the app.',
    stats: [['Published posts', '12', 'news', 'blue'], ['Drafts', '2', 'doc', 'slate'], ['Upcoming events', '4', 'calendar', 'gold'], ['Categories', '6', 'tag', 'green']],
    cards: [
      { img: 'img/pagdangan.jpg', alt: 'Aerial view of the Pagdangan Festival concert at night', tag: 'Festival', title: 'Pagdangan Festival 2026: free concert on Milagros Boulevard', status: 'Published' },
      { img: 'img/banner3.jpg', alt: 'The Fiesta Bazaar on Milagros Boulevard at night', tag: 'Community', title: 'Milagros Fiesta Bazaar is now officially open', status: 'Published' },
      { img: 'img/parish.jpg', alt: 'The nave of St. Joseph Parish', tag: 'Faith', title: 'Concelebrated Mass for the Feast of St. Joseph', status: 'Published' },
      { img: 'img/coast.jpg', alt: 'The Magsalangi coast at sunset', tag: 'Environment', title: 'International Coastal Cleanup: join your barangay', status: 'Published' },
      { img: 'img/hero.jpg', alt: 'Aerial view of the Municipal Government Center', tag: 'Notice', title: 'Abiso Publiko: the 4-day work week at the Municipal Hall', status: 'Published' },
      { img: 'img/park.jpg', alt: 'Aerial view of Park Naton', tag: 'Health', title: 'Nutrition Month celebration at Park Naton', status: 'Draft' },
    ],
    note: "Titles are adapted from the LGU's 2026 news and shown as samples. Photos: Municipality of Milagros, Masbate.", action: 'Write a post', rowAction: 'Edit',
    form: [{ key: 'body', label: 'Body text', type: 'textarea' }, { key: 'date', label: 'Publish date', type: 'date' }],
  },
  {
    tab: 'balita', sub: 'Events',
    desc: 'What is happening in Milagros. Residents tap Interested in the app and get a reminder before the event.',
    stats: [['Upcoming events', '4', 'calendar', 'blue'], ['Past events', '9', 'clock', 'slate'], ['Interested taps', '1,204', 'heart', 'gold'], ['Reminders sent', '860', 'bell', 'green']],
    cards: [
      { img: 'img/pagdangan.jpg', alt: 'The Pagdangan Festival concert at night', tag: 'Festival', title: 'Pagdangan Festival', sub: 'Milagros Boulevard' },
      { img: 'img/banner3.jpg', alt: 'The Fiesta Bazaar at night', tag: 'Community', title: 'Fiesta Bazaar', sub: 'Milagros Boulevard' },
      { img: 'img/parish.jpg', alt: 'The nave of St. Joseph Parish', tag: 'Faith', title: 'Feast of St. Joseph', sub: 'St. Joseph Parish' },
      { img: 'img/coast.jpg', alt: 'The Magsalangi coast at sunset', tag: 'Environment', title: 'International Coastal Cleanup', sub: 'Coastal barangays' },
      { img: 'img/park.jpg', alt: 'Aerial view of Park Naton', tag: 'Youth', title: 'Youth Leadership Summit', sub: 'Park Naton' },
      { img: 'img/hero.jpg', alt: 'The Municipal Government Center', tag: 'Health', title: 'Eye and Hearing Screening', sub: 'Municipal Government Center' },
    ],
    note: 'No source confirms the event dates, so none are shown until you set one.', action: 'New event', rowAction: 'Edit',
    form: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'time', label: 'Starts at', type: 'time' }, { key: 'body', label: 'Details', type: 'textarea' }],
  },
  {
    tab: 'app-content', sub: 'Home banners',
    desc: 'The three pictures in the Home carousel of the app, in the order residents see them.',
    stats: [['Home banners', '3 live', 'image', 'blue'], ['Tab pop-up posters', '5 live', 'layout', 'gold'], ['Welcome screens', '3 live', 'home', 'green'], ['Last change', 'Today 09:15', 'clock', 'slate']],
    cards: [
      { img: 'img/banner1.jpg', alt: 'The MILAGROS letters landmark', title: 'Home banner 1', sub: 'The MILAGROS letters landmark', status: 'Live' },
      { img: 'img/banner2.jpg', alt: 'Hamos sa Milagros, with the Mayor and the Government Center', title: 'Home banner 2', sub: 'Hamos sa Milagros! with the Mayor', status: 'Live' },
      { img: 'img/park.jpg', alt: 'Aerial view of Park Naton and the Municipal Government Center', title: 'Home banner 3', sub: 'Park Naton and the Municipal Government Center', status: 'Live' },
    ],
    action: 'Publish changes', rowAction: 'Replace image',
  },
  {
    tab: 'notifications', sub: 'Broadcasts',
    desc: 'Send a message to every resident, or only to chosen barangays. It lands in the Alerts inbox of the app.',
    stats: [['Sent this month', '9', 'send', 'blue'], ['Residents reachable', '10,359', 'users', 'green'], ['Scheduled', '1', 'clock', 'gold'], ['Templates', '12', 'doc', 'slate']],
    title: 'Recent broadcasts',
    cols: [{ head: 'Message', key: 'title', type: 'bold' }, { head: 'Audience', key: 'aud', type: 'text' }, { head: 'When', key: 'when', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Fiesta Bazaar is now open', 'Whole LGU', 'Today 08:00', 'Sent'], ['Coastal Cleanup this Saturday', 'Magsalangi, Tawad', 'Yesterday', 'Sent'], ['Palit Basura schedule', 'Whole LGU', '1 Oct', 'Sent'], ['Eye and Hearing Screening', 'Whole LGU', 'Tomorrow 07:00', 'Scheduled']],
    note: 'Emergency advisories are sent from Sakuna and cannot be muted by residents.', action: 'New broadcast', rowAction: 'Open',
  },
  {
    tab: 'directory', sub: 'Offices & heads',
    desc: 'The offices residents can look up in the app. Names come from the LGU website; office logos and portraits appear once the LGU sends its official files.',
    stats: [['Offices listed', '8', 'building', 'blue'], ['Barangay halls', '27', 'pin', 'green'], ['Office hours', 'Mon to Thu', 'clock', 'gold'], ['Open', '7 AM to 6 PM', 'calendar', 'slate']],
    cards: [
      { placeholder: 'office', tag: 'Executive', title: "Mayor's Office", lines: ['Hon. Natividad Isabel R. Magbalon', 'Municipal Mayor'] },
      { placeholder: 'office', tag: 'Legislative', title: 'Vice Mayor & Sangguniang Bayan', lines: ['Hon. Oscar P. Alba, Jr.', 'Municipal Vice Mayor'] },
      { placeholder: 'office', tag: 'Civil registry', title: 'Municipal Civil Registrar', lines: ['Head not yet listed', 'Births, marriages, deaths'] },
      { placeholder: 'office', tag: 'Social welfare', title: 'MSWDO', lines: ['Ruth R. Sia', 'Office head'] },
      { placeholder: 'office', tag: 'Disaster risk reduction', title: 'MDRRMO', lines: ['Engr. Rommel R. Magbalon', 'Office head'] },
      { placeholder: 'office', tag: 'Health', title: 'Municipal Health Office', lines: ['Irene Grace G. Calucin', 'Office head'] },
      { placeholder: 'office', tag: 'Finance', title: "Treasurer's Office", lines: ['Head not yet listed', 'Cedula, business taxes'] },
      { placeholder: 'office', tag: '27 barangays', title: 'Barangay halls', lines: ['One hall per barangay', 'Clearances and certificates'] },
    ],
    note: 'Source: milagrosmasbate.gov.ph. Every office is open Monday to Thursday, 7:00 AM to 6:00 PM.', action: 'Add an office', rowAction: 'Edit office',
  },
  {
    tab: 'directory', sub: 'Elected officials',
    desc: 'The officials shown in the app directory. Names are taken from the LGU website; portraits appear once the LGU sends its official files.',
    stats: [['Executive', 'Mayor', 'building', 'blue'], ['Legislative', 'Vice Mayor and SB', 'users', 'gold'], ['Portraits', 'Awaiting LGU files', 'image', 'green'], ['Source', 'LGU website', 'check', 'slate']],
    cards: [
      { placeholder: 'person', tag: 'Executive', title: 'Hon. Natividad Isabel R. Magbalon', lines: ['Municipal Mayor', "Mayor's Office"] },
      { placeholder: 'person', tag: 'Legislative', title: 'Hon. Oscar P. Alba, Jr.', lines: ['Municipal Vice Mayor', 'Presiding officer, Sangguniang Bayan'] },
      { placeholder: 'people', tag: 'Legislative', title: 'Sangguniang Bayan members', lines: ["Listed in the app under the Vice Mayor's office", 'Names come from the LGU elected-officials page'] },
    ],
    note: 'Source: milagrosmasbate.gov.ph/elected-officials.', action: 'Add an official', rowAction: 'Edit profile',
  },
  {
    tab: 'support', sub: 'Problem reports',
    desc: 'Problems residents report from Help and Support in the app. A reply appears in their Alerts inbox.',
    stats: [['Open reports', '7', 'mail', 'rose'], ['Replied', '12', 'send', 'blue'], ['Closed this week', '9', 'check', 'green'], ['Privacy requests', '1', 'shield', 'gold']],
    title: 'Inbox',
    cols: [{ head: 'From', key: 'name', type: 'name' }, { head: 'Barangay', key: 'barangay', type: 'text' }, { head: 'About', key: 'about', type: 'text' }, { head: 'Message', key: 'text', type: 'muted' }, { head: 'Status', key: 'status', type: 'pill' }],
    rows: [['Perlita Quiambao', 'Matanglad', 'App issue · Digital ID', 'Hindi bumubukas ang Digital ID pagkatapos kong palitan ang profile photo.', 'New'], ['Sample Resident 04', 'Poblacion East', 'Dokyu · Requests', 'Sample report: the request still says Pending after pickup.', 'New'], ['Sample Resident 05', 'Jamorawon', 'Account · Profile', 'Sample report: cannot change my mobile number.', 'Replied'], ['Sample Resident 08', 'Tawad', 'Tulong · Requests', 'Sample report: which documents are needed for Burial AICS?', 'Replied'], ['Sample Resident 06', 'Bangad', 'Emergency', 'Sample report: evacuation centre list is not loading.', 'Closed']],
    rowAction: 'Reply',
  },
  {
    tab: 'settings', sub: 'Barangays',
    desc: 'The 27 barangays every screen in the app and this portal share. Population is from the PSA 2020 census.',
    stats: [['Barangays', '27', 'pin', 'blue'], ['People, 2020 census', '57,538', 'users', 'green'], ['Status labels', '18', 'tag', 'gold'], ['Land area', '565.30 km²', 'layout', 'slate']],
    title: 'The 27 barangays', hint: 'Source: PhilAtlas and the LGU website',
    cols: [{ head: 'Barangay', key: 'barangay', type: 'bold' }, { head: 'Population 2020', key: 'pop', type: 'bar' }, { head: 'Status', key: 'status', type: 'pill' }],
    hasPct: true,
    rows: BARANGAYS.map((b) => [b.name, b.population.toLocaleString('en-PH'), 'Active', Math.round(b.population / 50.33)]),
    rowAction: 'Edit',
  },
  {
    tab: 'settings', sub: 'Branding',
    desc: 'The name and colours used across the app and this portal. The seal is government insignia and must not imply endorsement.',
    stats: [['App name', 'Milagros', 'tag', 'blue'], ['Product name', 'Milagros, Masbate Mobile', 'layout', 'gold'], ['Colours', '4', 'image', 'green'], ['Typeface', 'Inter', 'doc', 'slate']],
    title: 'Names and colours',
    cols: [{ head: 'Setting', key: 'k', type: 'bold' }, { head: 'Value', key: 'v', type: 'text' }, { head: 'Used for', key: 'use', type: 'muted' }],
    rows: [['Launcher name', 'Milagros', 'Under the app icon'], ['Product name', 'Milagros, Masbate Mobile', 'Store listing and About'], ['Brand line', 'Munisipalidad ng Milagros, Masbate', 'Welcome screens'], ['Greeting', 'Hamos sa Milagros!', 'Home banner and posters'], ['Seal green', '#347800', 'Buttons, links, the current tab'], ['Deep green', '#245500', 'Banners and the ID card'], ['Gold', '#FF9F16', 'Highlights and accents'], ['Page', '#F4F6FA', 'Page background']],
    note: 'The seal comes from the LGU website. Confirm with the LGU before any public release.', rowAction: 'Edit',
  },
];

const key = (tab: string, sub: string) => tab + '/' + subSlug(sub);

const PAGES = new Map<string, PageConfig>();
for (const p of GENERATED_PAGES) PAGES.set(key(SPEC_TAB[p.tab] ?? p.tab, p.sub), { ...p, tab: SPEC_TAB[p.tab] ?? p.tab });
for (const p of MAIN_PAGES) PAGES.set(key(p.tab, p.sub), p);

/** Extra form fields for generated pages, where the columns alone are not enough to describe the record. */
const FORMS: Record<string, PageConfig['form']> = {
  'sakuna/advisories-and-alerts': [{ key: 'body', label: 'Advisory text residents will read', type: 'textarea' }],
  'support/help-and-faq': [{ key: 'body', label: 'Answer', type: 'textarea' }],
  'dokyu/services-catalogue': [{ key: 'body', label: 'Description shown in the app', type: 'textarea' }],
  'dokyu/requirements-and-forms': [{ key: 'body', label: 'Requirements, one per line', type: 'textarea' }],
  'tulong/programs': [{ key: 'body', label: 'Requirements, one per line', type: 'textarea' }],
  'tulong/windows-and-eligibility': [{ key: 'date', label: 'Window opens', type: 'date' }, { key: 'until', label: 'Window closes', type: 'date' }],
  'notifications/templates': [{ key: 'body', label: 'Full message', type: 'textarea' }],
  'directory/offices-and-heads': [{ key: 'body', label: 'What this office does', type: 'textarea' }],
};
for (const [k, form] of Object.entries(FORMS)) {
  const p = PAGES.get(k);
  if (p) PAGES.set(k, { ...p, form });
}

export function pageFor(tab: string, slug: string): PageConfig | undefined {
  return PAGES.get(tab + '/' + slug);
}

