import type { AlertContent } from './alerts-api';

/**
 * DR-57 (Sakuna data review, 24 Dec 2026): ready-made starting texts for an advisory, one for each hazard and level, so
 * the duty officer at 2 AM edits a draft instead of writing four texts from scratch. Chosen at New advisory; every word
 * stays editable, and nothing is sent until the advisory is reviewed, approved and published as before.
 *
 * - Plain words, no names of people, no phone numbers (the office adds its own hotline).
 * - The wind signal lines follow PAGASA's Tropical Cyclone Wind Signals (wind speed, lead time and threat):
 *   https://pagasa.dost.gov.ph/learning-tools/tropical-cyclone-wind-signal (the review's [TCWS]).
 * - The rainfall lines follow PAGASA's rainfall warning colours (Yellow, Orange, Red), as PAGASA's legend names them:
 *   https://pagasa.dost.gov.ph/learnings/legend (the review's [LEG]).
 * - The earthquake lines follow PHIVOLCS's advice after shaking (https://www.phivolcs.dost.gov.ph, the review's [PEIS]).
 * - These are starting texts for the MDRRMO to adopt; the review asks the MDRRMO to approve them, which is not recorded
 *   in the portal.
 */
export interface AdvisoryDraft {
  key: string;
  /** The hazard, as the picker groups them. */
  hazard: string;
  /** The level within the hazard, as the picker names it ("Signal no. 2", "Orange rainfall"). */
  name: string;
  level: AlertContent['level'];
  title: string;
  body: string;
  protective_action: string;
  assistance: string;
}

const GO_BAG = 'Prepare a go-bag: water, food for three days, medicines, a flashlight, a charged phone and copies of IDs.';
const CENTER = 'If you are told to evacuate, go to your evacuation center with your family and bring your go-bag.';

export const ADVISORY_DRAFTS: readonly AdvisoryDraft[] = [
  {
    key: 'typhoon-1',
    hazard: 'Typhoon',
    name: 'Signal no. 1',
    level: 'info',
    title: 'Signal No. 1 over Milagros: strong winds within 36 hours',
    body: 'PAGASA has raised Tropical Cyclone Wind Signal No. 1 over Milagros. Strong winds of 39 to 61 km/h may come within 36 hours. The threat to life and property is minimal to minor. Small boats should not go out to sea.',
    protective_action: `Stay tuned to advisories. Tie down loose roofing and things outside the house. ${GO_BAG}`,
    assistance: '',
  },
  {
    key: 'typhoon-2',
    hazard: 'Typhoon',
    name: 'Signal no. 2',
    level: 'warning',
    title: 'Signal No. 2 over Milagros: prepare to evacuate',
    body: 'PAGASA has raised Tropical Cyclone Wind Signal No. 2 over Milagros. Gale-force winds of 62 to 88 km/h may come within 24 hours. The threat to life and property is minor to moderate. Sea travel is risky.',
    protective_action: `Families in coastal, low-lying and landslide-prone areas, be ready to leave when your barangay tells you. ${GO_BAG} Bring animals to higher ground.`,
    assistance: 'Evacuation centers are being opened. Ask your barangay hall which center serves your purok.',
  },
  {
    key: 'typhoon-3',
    hazard: 'Typhoon',
    name: 'Signal no. 3',
    level: 'danger',
    title: 'Signal No. 3 over Milagros: evacuate now if you are told to',
    body: 'PAGASA has raised Tropical Cyclone Wind Signal No. 3 over Milagros. Storm-force winds of 89 to 117 km/h may come within 18 hours. The threat to life and property is moderate to significant.',
    protective_action: `${CENTER} Families in coastal, low-lying and landslide-prone areas must leave now. Stay indoors away from windows if you are not evacuating. Do not go out to sea.`,
    assistance: 'Evacuation centers are open. Rescue teams are on standby; call the MDRRMO or your barangay if you need help to leave.',
  },
  {
    key: 'typhoon-4',
    hazard: 'Typhoon',
    name: 'Signal no. 4 or 5',
    level: 'danger',
    title: 'Signal No. 4 or 5 over Milagros: stay in a safe place',
    body: 'PAGASA has raised Tropical Cyclone Wind Signal No. 4 or higher over Milagros. Typhoon-force winds of 118 km/h or more may come within 12 hours. The threat to life and property is significant to extreme.',
    protective_action:
      'Stay inside the evacuation center or a strong building until the MDRRMO says it is safe. Keep away from windows, the sea, rivers and slopes. Do not go out during the calm of the eye: the winds come back.',
    assistance: 'Rescue teams will move once the winds ease. Call the MDRRMO or your barangay for emergencies.',
  },
  {
    key: 'rain-yellow',
    hazard: 'Heavy rain and flooding',
    name: 'Yellow rainfall',
    level: 'info',
    title: 'Yellow rainfall warning: flooding possible in low-lying areas',
    body: 'PAGASA has issued a Yellow rainfall warning for our area. Heavy rain may flood low-lying areas and places near rivers.',
    protective_action:
      'Watch the water level near your house. Move things you need to a higher place. Avoid crossing flooded roads and rivers.',
    assistance: '',
  },
  {
    key: 'rain-orange',
    hazard: 'Heavy rain and flooding',
    name: 'Orange rainfall',
    level: 'warning',
    title: 'Orange rainfall warning: flooding is threatening',
    body: 'PAGASA has issued an Orange rainfall warning for our area. Intense rain is likely to flood low-lying areas and places near rivers, and may cause landslides on slopes.',
    protective_action: `Families in flood-prone and landslide-prone areas, be ready to leave. ${GO_BAG} Do not cross flooded roads, rivers or bridges.`,
    assistance: 'Evacuation centers are being opened. Ask your barangay hall which center serves your purok.',
  },
  {
    key: 'rain-red',
    hazard: 'Heavy rain and flooding',
    name: 'Red rainfall',
    level: 'danger',
    title: 'Red rainfall warning: evacuate flood-prone areas now',
    body: 'PAGASA has issued a Red rainfall warning for our area. Serious flooding is expected in low-lying areas and near rivers, and landslides on slopes.',
    protective_action: `${CENTER} Families in flood-prone and landslide-prone areas must leave now. Never walk or drive through floodwater.`,
    assistance: 'Evacuation centers are open. Rescue teams are on standby; call the MDRRMO or your barangay if you are trapped by water.',
  },
  {
    key: 'surge',
    hazard: 'Storm surge',
    name: 'Storm surge warning',
    level: 'danger',
    title: 'Storm surge warning: move away from the shore',
    body: 'A storm surge may raise the sea well above normal high tide along our coast. Waves can reach houses near the shore.',
    protective_action: `${CENTER} Families living along the coast must move inland or to higher ground now. Keep boats tied and stay away from the shore.`,
    assistance: 'Evacuation centers are open for coastal families.',
  },
  {
    key: 'quake',
    hazard: 'Earthquake',
    name: 'After strong shaking',
    level: 'warning',
    title: 'Strong earthquake felt: check for damage and expect aftershocks',
    body: 'A strong earthquake was felt in Milagros. Aftershocks may follow. Damaged buildings, roads and bridges may not be safe.',
    protective_action:
      'During shaking: duck, cover and hold. After it stops, leave damaged buildings and stay in an open area. Check for fire and gas leaks. Stay away from slopes and the shore. If you are near the sea and the water pulls back suddenly, move to high ground at once.',
    assistance: 'Barangay teams are checking for damage. Report injuries, trapped people or damaged houses to your barangay or the MDRRMO.',
  },
  {
    key: 'landslide',
    hazard: 'Landslide',
    name: 'Landslide warning',
    level: 'warning',
    title: 'Landslide warning: leave slopes and the foot of hills',
    body: 'The soil on slopes is soaked and may slide. Signs to watch for: cracks in the ground, tilting trees or posts, and muddy water from springs.',
    protective_action: `Families living on or below slopes, be ready to leave, and leave at once if you see these signs. ${GO_BAG}`,
    assistance: 'Evacuation centers are being opened. Ask your barangay hall which center serves your purok.',
  },
  {
    key: 'fire',
    hazard: 'Fire',
    name: 'Fire nearby',
    level: 'danger',
    title: 'Fire in the area: keep away and keep the road clear',
    body: 'A fire is burning in the area. Firefighters are responding.',
    protective_action:
      'Keep away from the fire and the smoke. Leave the road clear for fire trucks and rescue. If you are told to leave, go at once and help children, older people and persons with disabilities.',
    assistance: 'Families who lost their homes can go to the evacuation center the barangay names.',
  },
  {
    key: 'heat',
    hazard: 'Drought and extreme heat',
    name: 'Dry spell',
    level: 'info',
    title: 'Dry spell: save water and avoid the midday heat',
    body: 'Little rain is expected in the coming weeks. Water supply may run low and the heat may be dangerous.',
    protective_action:
      'Store clean water and use it carefully. Drink water often and avoid work under the sun at midday. Watch older people and children for signs of heat illness.',
    assistance: '',
  },
  {
    key: 'all-clear',
    hazard: 'Any hazard',
    name: 'Safe to return',
    level: 'info',
    title: 'Safe to return home',
    body: 'The danger has passed. Families in evacuation centers may go home, unless your barangay says your area is not safe yet.',
    protective_action:
      'Before going inside, check your house for damage, loose wires and gas leaks. Boil drinking water if the water may be dirty. Report damage to your barangay.',
    assistance: 'Tell the evacuation center desk before you leave, so your family is checked out.',
  },
];

/** The most letters an advisory's title holds (the app and the server's own limit). */
const TITLE_MAX = 140;
/**
 * WA2 (25 Dec 2026): a ready-made title with the disaster's name in front ("Typhoon Ben, Signal No. 2 over Milagros:
 * prepare to evacuate"), so residents and the disaster's own page can tell which typhoon it is about: without the name the
 * page could never say that an advisory names an old signal. A comma, so the text message stays plain; a name too long for
 * the box gives way to the words that say what to do.
 */
export function draftTitle(s: Pick<AdvisoryDraft, 'title'>, disaster = ''): string {
  const name = disaster.trim();
  if (!name) return s.title;
  const rest = s.title.startsWith('Signal') ? s.title : s.title.charAt(0).toLowerCase() + s.title.slice(1);
  return name.slice(0, TITLE_MAX - 2 - rest.length).trim() + ', ' + rest;
}
/** The disaster a signal advisory's title starts with ("Typhoon Ben, Signal No. 2 over …": "Typhoon Ben"), or ''. */
export const disasterInTitle = (title: string) => /^\s*(\S.*?)\s*[,:]\s*signal\b/i.exec(title)?.[1] ?? '';
/**
 * The signals an advisory's title names: "Signal no. 2", "Signal #2" and "signal 2" one, "Signal No. 4 or 5" (a ready-made
 * draft) both, so at Signal no. 5 it was no longer read as Signal no. 4; none when it names none.
 */
export function signalsNamed(title: string): number[] {
  const m = /\bsignal\s*(?:no\.?|number|#)?\s*([1-5])\b(?:\s*(?:or|and|to|&|\/)\s*([1-5])\b)?/i.exec(title);
  if (!m) return [];
  const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])].sort();
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** The picker's groups, in the order above. */
export function advisoryDraftGroups(): { hazard: string; drafts: AdvisoryDraft[] }[] {
  const out: { hazard: string; drafts: AdvisoryDraft[] }[] = [];
  for (const d of ADVISORY_DRAFTS) {
    const g = out.find((x) => x.hazard === d.hazard);
    if (g) g.drafts.push(d);
    else out.push({ hazard: d.hazard, drafts: [d] });
  }
  return out;
}
