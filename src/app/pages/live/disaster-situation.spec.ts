import { ADVISORY_DRAFTS, draftTitle, signalsNamed } from '../../core/advisory-drafts';
import { outdatedSignal } from './disaster-situation';

describe('an advisory naming another signal than the disaster is at (matrix S S2.69, 25 Dec 2026)', () => {
  const dante = { name: 'Sample typhoon', hazard: 'typhoon' as const, level: 'signal_3' as const };

  it('reads the signal a title names, in the ways advisories write it', () => {
    expect(signalsNamed('Sample typhoon, Signal no. 2: get ready to move')).toEqual([2]);
    expect(signalsNamed('SIGNAL NO 4 raised over the town')).toEqual([4]);
    expect(signalsNamed('Signal #1 in effect')).toEqual([1]);
    expect(signalsNamed('Wind signal 3 for the coast')).toEqual([3]);
    expect(signalsNamed('Signal number 5')).toEqual([5]);
    expect(signalsNamed('Sample flood advisory')).toEqual([]);
    expect(signalsNamed('Signal no. 12')).toEqual([]);
  });

  it('WA2 (25 Dec 2026): the ready-made "Signal No. 4 or 5" names both, and only another signal is out of date', () => {
    const ready = ADVISORY_DRAFTS.find((x) => x.key === 'typhoon-4')!;
    expect(signalsNamed(ready.title)).toEqual([4, 5]);
    expect(signalsNamed('Signal no. 3 to 5')).toEqual([3, 4, 5]);
    // Its title starts with the disaster's name, so the mark works while advisories aren't linked to a disaster.
    const title = draftTitle(ready, dante.name);
    expect(outdatedSignal({ title }, { ...dante, level: 'signal_4' }, false)).toBe('');
    expect(outdatedSignal({ title }, { ...dante, level: 'signal_5' }, false)).toBe('');
    expect(outdatedSignal({ title }, dante, false)).toBe('Names Signal no. 4 or 5; Sample typhoon is at Signal no. 3 now');
    const second = draftTitle(
      ADVISORY_DRAFTS.find((x) => x.key === 'typhoon-2')!,
      dante.name,
    );
    expect(outdatedSignal({ title: second }, dante, false)).toBe('Names Signal no. 2; Sample typhoon is at Signal no. 3 now');
  });

  it('marks one naming another signal, or a signal after it was lifted; never one naming none or the same one', () => {
    expect(outdatedSignal({ title: 'Sample typhoon, Signal no. 2: get ready' }, dante, true)).toBe(
      'Names Signal no. 2; Sample typhoon is at Signal no. 3 now',
    );
    expect(outdatedSignal({ title: 'Sample typhoon, Signal no. 3: move now' }, dante, true)).toBe('');
    expect(outdatedSignal({ title: 'Sample flood advisory' }, dante, true)).toBe('');
    expect(outdatedSignal({ title: 'Sample typhoon, Signal no. 2' }, { ...dante, level: 'none' }, true)).toBe(
      'Names Signal no. 2; Sample typhoon has no signal now',
    );
    // A hazard without signals (a drought) has no signal level to compare.
    expect(outdatedSignal({ title: 'Signal no. 2' }, { name: 'Sample dry spell', hazard: 'drought', level: 'none' }, true)).toBe('');
  });

  it('counts an advisory not linked to a disaster only when its title names this disaster', () => {
    expect(outdatedSignal({ title: 'Signal no. 2 for Another typhoon' }, dante, false)).toBe('');
    expect(outdatedSignal({ title: 'SAMPLE TYPHOON: Signal no. 2' }, dante, false)).toBe(
      'Names Signal no. 2; Sample typhoon is at Signal no. 3 now',
    );
    // Linked to this disaster, the title need not name it.
    expect(outdatedSignal({ title: 'Signal no. 2: get ready' }, dante, true)).toBe(
      'Names Signal no. 2; Sample typhoon is at Signal no. 3 now',
    );
  });
});
