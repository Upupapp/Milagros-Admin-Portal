import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { DistributionPhase, distributionPhaseLabel } from '../../core/relief-distribution-view';
import { APP_STATUS_TONE, PHASE_LABELS, PHASE_TONE, RESIDENT_PHASE, statusText, toneOf } from '../../core/status';
import { reliefAppWord, reliefStageTone } from '../relief-steps';
import { STATUS_KINDS, findStatuses } from './status-guide';

/** The server's own list (`lib/status-labels.ts`): each status, and whether a resident can still cancel a request that has it. */
const SERVER: Record<string, boolean> = {
  Draft: true,
  Submitted: true,
  'Pending Review': true,
  'Under Verification': true,
  Assigned: true,
  Processing: true,
  Approved: false,
  Rejected: false,
  'Mark to Release': false,
  Released: false,
  Completed: false,
  Cancelled: false,
  Archived: false,
  'Under Review': true,
  Resubmitted: true,
  Verified: false,
  Unverified: false,
};
/** On no record staff can see: a draft stays on the resident's phone, and the other word is from an earlier app. */
const NOWHERE = ['Draft', 'Waiting Requirements'];
const rowsOf = (key: string) => STATUS_KINDS.find((k) => k.key === key)!.rows;

describe('What each status means', () => {
  it('explains every status of the app and of the server, so a new one can’t be forgotten (S15)', () => {
    const told = new Set(STATUS_KINDS.flatMap((k) => k.rows.flatMap((r) => [r.word, r.app])));
    const words = new Set([...Object.keys(APP_STATUS_TONE), ...Object.keys(SERVER)]);
    expect([...words].filter((w) => !told.has(statusText(w))).sort()).toEqual(NOWHERE);
    expect(told.has('Mark to Release')).toBe(false);
  });

  it('says who can still cancel as the server decides it, and only where a resident can', () => {
    for (const key of ['dokyu', 'tulong']) for (const r of rowsOf(key)) expect(r.cancel, key + ' ' + r.word).toBe(SERVER[r.was ?? r.word]);
    expect(STATUS_KINDS.filter((k) => k.rows.some((r) => r.cancel !== undefined)).map((k) => k.key)).toEqual(['dokyu', 'tulong']);
  });

  it('has each word in the colour and with the app’s word that the pages of that kind show', () => {
    for (const [phase, word] of Object.entries(PHASE_LABELS)) {
      const r = rowsOf('incidents').find((x) => x.word === word);
      expect(r?.tone, phase).toBe('tone-' + PHASE_TONE[phase]);
      expect(r?.app, phase).toBe(RESIDENT_PHASE[phase].status);
    }
    const stages: DistributionPhase[] = [
      'requested',
      'under_review',
      'waiting',
      'make_up_pending',
      'approved',
      'reserved',
      'released',
      'delivery_recorded',
      'received',
      'declined',
      'appeal_under_review',
      'cancelled',
    ];
    for (const stage of stages) {
      const r = rowsOf('relief').find((x) => x.word === distributionPhaseLabel(stage));
      expect(r?.tone, stage).toBe(reliefStageTone(stage));
      expect(r?.app ?? r?.word, stage).toContain(reliefAppWord(stage));
    }
    for (const r of rowsOf('dokyu')) expect(r.tone, r.word).toBe('tone-' + toneOf(r.was ?? r.word));
  });

  it('puts each status on the usual way or on another way it can go', () => {
    for (const k of STATUS_KINDS) {
      const drawn = new Set([...k.way, ...k.turns.flatMap((t) => t.words)]);
      expect(
        [...drawn].filter((w) => !k.rows.some((r) => r.word === w)),
        k.key,
      ).toEqual([]);
      expect(
        k.rows.map((r) => r.word).filter((w) => !drawn.has(w)),
        k.key,
      ).toEqual([]);
    }
  });

  it('finds a status by the word staff read, by the app’s word, by its old name and by what it is about', () => {
    const found = (q: string) => findStatuses(q).map((x) => x.kind.key + ' ' + x.row.word);
    expect(found('Mark to Release')).toEqual(['dokyu Ready for pickup', 'tulong Ready for pickup']);
    expect(found(' collected ')).toEqual(['relief Handed out']);
    expect(found('appeal')).toEqual(['dokyu Under Review', 'tulong Under Review', 'relief Appeal']);
    expect(found('claim code')).toEqual(['dokyu Ready for pickup', 'tulong Ready for pickup']);
    expect([...new Set(findStatuses('under review').map((x) => x.kind.key))]).toEqual(['dokyu', 'tulong', 'relief', 'incidents']);
    expect(found('no such status')).toEqual([]);
    // What a resident reads out on the phone (26 Dec 2026): an app that isn't updated yet says Unverified also while an ID waits for its check.
    expect(found('unverified')).toEqual(['id Unverified', 'id Pending Review', 'id Resubmitted']);
    expect(found('more info needed')).toEqual(['id Info requested']);
    expect(found('handa nang kunin')).toEqual(['dokyu Ready for pickup', 'tulong Ready for pickup']);
    expect(found('not paid yet')).toEqual(['payments Pending']);
    // The app says it in two ways: on the request itself, and in the list My requests.
    expect(found('payment pending')).toEqual(['payments Pending']);
    expect(found('to be refunded')).toEqual(['payments Refund due']);
  });
});

describe('Settings › Status labels (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;

  async function open(who = 'sa', url = '/settings/status-labels') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const words = (el: Element | null | undefined) => {
      const out: string[] = [];
      const walk = el ? document.createTreeWalker(el, NodeFilter.SHOW_TEXT) : null;
      while (walk?.nextNode()) out.push(walk.currentNode.textContent ?? '');
      return out.join(' ').replace(/\s+/g, ' ').trim();
    };
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const page = () => words(body.querySelector('main'));
    const rows = () => [...body.querySelectorAll<HTMLElement>('main tbody tr')];
    const heads = () => [...body.querySelectorAll('main thead th')].map(words);
    const press = (label: string, within: Element = body.querySelector('main')!) => {
      const b = [...within.querySelectorAll<HTMLButtonElement>('button')].find((x) => words(x) === label);
      if (!b) throw new Error('No button ' + label + ' in: ' + [...within.querySelectorAll('button')].map(words).join(' | '));
      b.click();
      harness.detectChanges();
    };
    const link = () => body.querySelector<HTMLAnchorElement>('main .duo a');
    const find = (v: string) => {
      const box = body.querySelector<HTMLInputElement>('main [role="search"] input')!;
      box.value = v;
      box.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    await settle(() => rows().length > 0 || page().includes('No status matches this.'));
    return { harness, body, settle, words, page, rows, heads, press, link, find };
  }
  const url = () => TestBed.inject(Router).url;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('says what each status means, who acts next and whether the resident can still cancel (S15, S16, S17)', async () => {
    const { page, rows, heads, words, link } = await open();
    expect(heads()).toEqual(['Status', 'What it means', 'Who acts next', 'Can still cancel']);
    expect(rows()).toHaveLength(rowsOf('dokyu').length);
    expect(words(rows()[0])).toBe('Submitted The office has it. Nobody has started on it yet. The office starts checking it. Yes');
    const ready = rows().find((tr) => words(tr).startsWith('Ready for pickup'))!;
    expect(ready.querySelector('.pill')!.classList).toContain('tone-' + toneOf('Mark to Release'));
    expect(words(ready)).toContain('The resident comes with the claim code or a valid ID. No');
    expect(page()).toContain('The usual way Submitted Under Verification Approved Ready for pickup Released');
    expect(page()).toContain('If a requirement is missing or can’t be used Under Review Resubmitted');
    expect(page()).not.toMatch(/Mark to Release|Live data|Sample data|Key\b/);
    expect(link()!.getAttribute('href')).toBe('/dokyu/request-queue');
    // As a card on a phone each fact has its name.
    expect([...rows()[0].querySelectorAll('td')].map((td) => td.getAttribute('data-label'))).toEqual(heads());
  });

  it('opens another kind, keeps it in the address, and has no column that says No to the end', async () => {
    const { press, page, heads, rows, words, settle, link } = await open();
    press('Relief requests');
    await settle(() => url() === '/settings/status-labels?kind=relief');
    expect(heads()).toEqual(['Status', 'What it means', 'Who acts next']);
    expect(words(rows()[0])).toContain('To review In the app: Sent, then Under review');
    expect(page()).toContain('A family can’t cancel a request in the app');
    expect(link()!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/needs');
    press('Privacy requests');
    await settle(() => url().endsWith('?kind=privacy'));
    expect(words(rows()[3])).toContain('Rejected In the app: Cancelled');
    press('ID checks');
    await settle(() => url().endsWith('?kind=id'));
    expect(words(rows()[1])).toContain(
      'Pending Review In the app: Pending Review. An app that isn’t updated yet says Unverified in the Menu',
    );
    expect(page()).toContain('Look in the verification queue before you ask for an ID again.');
  });

  it('shows each thing a word can mean, with where, and leads there', async () => {
    const { find, heads, rows, words, press, settle, page } = await open('sa', '/settings/status-labels?kind=payments');
    expect(page()).toContain('Money that arrives late is still counted.');
    expect(page()).toContain('The app doesn’t list an online payment that failed or expired.');
    expect(words(rows()[0])).toContain('Pending In the app: Not paid yet, but Payment pending in My requests The fee is not paid yet.');
    find('under review');
    expect(heads()).toEqual(['Status', 'Where', 'What it means', 'Who acts next', 'Can still cancel']);
    const where = rows().map((tr) => words(tr.querySelector('[data-label="Where"]')));
    expect(where).toEqual(findStatuses('under review').map((x) => x.kind.label));
    expect(page()).not.toContain('Good to know');
    await settle(() => url().includes('q=under%20review'));
    press(
      'Incident reports',
      rows().find((tr) => words(tr).includes('Incident reports'))!,
    );
    await settle(() => url() === '/settings/status-labels?kind=incidents');
    expect(words(rows()[1])).toContain('Validated In the app: Under Review');
    expect(page()).toContain('Good to know');
  });

  it('says so when no status matches, with a way back', async () => {
    const { page, press, rows } = await open('sa', '/settings/status-labels?q=zzz');
    expect(page()).toContain('No status matches this.');
    expect(rows()).toHaveLength(0);
    press('Show Dokyu requests');
    expect(rows()).toHaveLength(rowsOf('dokyu').length);
  });

  it('starts with what the person works with, and links only to what they may open', async () => {
    const only = { ...STAFF_ME.viewer, sidebar: STAFF_ME.viewer.sidebar.filter((t) => ['settings', 'tulong'].includes(t.key)) };
    api.on((c) => (c.method === 'GET' && c.path === '/staff/me' ? { status: 200, body: only } : undefined));
    const { page, press, link } = await open('viewer');
    expect(page()).toContain('Assistance that a resident applies for.');
    expect(link()!.getAttribute('href')).toBe('/tulong/applications');
    press('Dokyu requests');
    expect(page()).toContain('A document or a permit that a resident asks for.');
    expect(link()).toBeNull();
  });

  it('reads nothing from the server, so it also opens when that can’t be reached', async () => {
    await open();
    expect(api.calls.filter((c) => c.path.includes('status-labels'))).toEqual([]);
  });
});
