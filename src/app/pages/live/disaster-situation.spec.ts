import { outdatedSignal, signalNamed } from './disaster-situation';

describe('an advisory naming another signal than the disaster is at (matrix S S2.69, 25 Dec 2026)', () => {
  const dante = { name: 'Sample typhoon', hazard: 'typhoon' as const, level: 'signal_3' as const };

  it('reads the signal a title names, in the ways advisories write it', () => {
    expect(signalNamed('Sample typhoon, Signal no. 2: get ready to move')).toBe(2);
    expect(signalNamed('SIGNAL NO 4 raised over the town')).toBe(4);
    expect(signalNamed('Signal #1 in effect')).toBe(1);
    expect(signalNamed('Wind signal 3 for the coast')).toBe(3);
    expect(signalNamed('Signal number 5')).toBe(5);
    expect(signalNamed('Sample flood advisory')).toBe(0);
    expect(signalNamed('Signal no. 12')).toBe(0);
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
