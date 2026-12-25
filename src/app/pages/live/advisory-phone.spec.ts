import { TestBed } from '@angular/core/testing';
import { AdvisoryPhone, AdvisoryPhoneView, smsTexts, smsWideMarks } from './advisory-phone';

/**
 * Section 4 of "Phone previews in the portal vs the app" (Kim approved, 19 Dec 2026). The words are copied from the app
 * at mobile 7d3d868 (remote_citizen_advisories_screen.dart `_state` and `_detailParts`, app_en.arb) and from what the
 * server sends a resident (be alerts/service.ts publicDto, alerts/push.ts advisoryNotice). When the app's words change,
 * this test and the preview change with them.
 */
const view = (over: Partial<AdvisoryPhoneView> = {}): AdvisoryPhoneView => ({
  title: 'Sample flood watch',
  body: 'Sample message.',
  level: 'warning',
  action: 'Sample action.',
  help: 'Sample assistance.',
  authority: 'Sample office',
  area: 'Sample Bacolod community',
  issued: '19 Dec 2026, 8:00 AM',
  expires: '20 Dec 2026, 8:00 AM',
  sms: 'Sample SMS.',
  phase: 'current',
  ...over,
});
function render(v: AdvisoryPhoneView) {
  const fixture = TestBed.createComponent(AdvisoryPhone);
  fixture.componentRef.setInput('view', v);
  fixture.detectChanges();
  const el: HTMLElement = fixture.nativeElement;
  const tab = (name: string) => {
    Array.from(el.querySelectorAll<HTMLButtonElement>('.pvtabs button'))
      .find((b) => b.textContent!.trim() === name)!
      .click();
    fixture.detectChanges();
  };
  return { el, fixture, tab, phone: () => el.querySelector('.phone')!.textContent! };
}
const PROTECTIVE = 'Protective actions from this message are not presented as current. Check the latest verified guidance.';

describe('advisory phone: the app advisory page and notification (section 4, 19 Dec 2026)', () => {
  it('S9 (25 Dec 2026): is no live region, so a screen reader does not read the message again while it is typed', () => {
    expect(render(view()).el.querySelector('[aria-live], [role=status], [role=alert]')).toBeNull();
  });
  it('words a withdrawn advisory as the app does and shows only its title and the note', () => {
    const { el, phone } = render(view({ phase: 'ended', ended: 'withdrawn' }));
    expect(el.querySelector('.pstate')!.textContent).toBe('Withdrawn · do not act on this message');
    expect(el.querySelector('.pst')!.textContent).toBe('Sample flood watch');
    expect(phone()).toContain(PROTECTIVE);
    for (const gone of [
      'Sample message.',
      'Sample Bacolod community',
      'Warning',
      'Issued',
      'Expires',
      'Source and authority',
      'Sample action.',
    ])
      expect(phone()).not.toContain(gone);
    expect(el.querySelector('.plv')).toBeNull();
    // The feed note and the call button stay, as on the app's page.
    expect(phone()).toContain('An unavailable or empty feed does not mean there is no danger.');
    expect(el.querySelector('.p911')!.textContent).toContain('Emergency · Call 911');
  });
  it('words a superseded advisory as the app does, with no title either', () => {
    const { el, phone } = render(view({ phase: 'ended', ended: 'superseded' }));
    expect(el.querySelector('.pstate')!.textContent).toBe('Replaced · see the newest advisory');
    expect(el.querySelector('.pst')).toBeNull();
    expect(phone()).not.toContain('Superseded');
    expect(phone()).not.toContain('Sample message.');
    expect(phone()).toContain(PROTECTIVE);
  });
  it('keeps the level, message, area, times and source of an expired advisory, with the note for its actions', () => {
    const { el, phone } = render(view({ phase: 'ended', ended: 'expired', level: 'danger' }));
    expect(el.querySelector('.pstate')!.textContent).toBe('Expired · historical message');
    expect(el.querySelector('.plv')!.textContent).toBe('Danger');
    for (const kept of ['Sample message.', 'Sample Bacolod community', 'Issued', 'Expires', 'Source and authority'])
      expect(phone()).toContain(kept);
    expect(el.querySelector('.ppanel')).toBeNull();
    expect(phone()).toContain(PROTECTIVE);
  });
  it('shows the note about each resident’s own community only in the app tab', () => {
    const note = 'Shown for a resident of Sample Bacolod community. Each resident sees only their own community.';
    const { el, tab } = render(view({ areaNote: note }));
    expect(el.querySelector('.pcap')!.textContent).toBe(note);
    tab('Lock screen');
    expect(el.querySelector('.pcap')).toBeNull();
  });
  it('puts the title and the message on the lock screen, or says there is no lock-screen notice', () => {
    const shown = render(view());
    shown.tab('Lock screen');
    expect(shown.el.querySelector('.pnote b')!.textContent).toBe('Sample flood watch');
    expect(shown.el.querySelector('.pnote .pclip')!.textContent).toBe('Sample message.');
    const paused = render(view({ noLockNotice: true }));
    paused.tab('Lock screen');
    expect(paused.el.querySelector('.pnote')).toBeNull();
    expect(paused.el.querySelector('.pnone')!.textContent).toBe(
      'Phone notifications for advisories are paused, so residents get no lock-screen notice. They see it only in Alerts.',
    );
  });
});

describe('edge matrix J17 (24 Dec 2026): how many texts an SMS takes', () => {
  it('counts plain text in 160 and 153, and any emoji or curly quote as Unicode in 70 and 67', () => {
    expect(smsTexts('a'.repeat(160))).toBe(1);
    expect(smsTexts('a'.repeat(161))).toBe(2);
    expect(smsTexts('Sto. Niño, Purok 2: ' + 'a'.repeat(140))).toBe(1);
    expect(smsTexts('[' + 'a'.repeat(159))).toBe(2);
    expect(smsTexts('⚠️ ' + 'a'.repeat(60))).toBe(1);
    expect(smsTexts('⚠️ ' + 'a'.repeat(97))).toBe(2);
    expect(smsTexts('’'.repeat(135))).toBe(3);
  });
  it('names the characters that make it longer, once each, and none that can’t be seen (25 Dec 2026)', () => {
    expect(smsWideMarks('Don’t cross — it’s “deep” ⚠️ at\u00a0Purok 2')).toEqual(['’', '—', '“', '”', '⚠']);
    expect(smsWideMarks('Sto. Niño, Purok 2 [school] ~ 5 m')).toEqual([]);
  });
});
