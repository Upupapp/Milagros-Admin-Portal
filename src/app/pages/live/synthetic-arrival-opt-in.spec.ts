import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { LiveSyntheticArrival } from './synthetic-arrival';

describe('explicit synthetic execution opt-in', () => {
  function page() {
    const p = Object.create(LiveSyntheticArrival.prototype) as LiveSyntheticArrival;
    Object.assign(p, {
      armed: signal(false),
      model: {
        save: vi.fn(),
        confirm: vi.fn(),
        arrive: vi.fn(),
        fence: vi.fn(),
        offline: vi.fn(),
        clear: vi.fn(),
        destroy: vi.fn(),
        notice: signal(''),
      },
    });
    return p;
  }
  it('blocks all command handlers until opt-in; opt-in alone sends no operation', () => {
    const p = page();
    for (const k of ['save', 'confirm', 'arrive', 'fence'] as const) {
      p.command(k);
      expect(p.model[k]).not.toHaveBeenCalled();
    }
    p.armed.set(true);
    expect(p.model.save).not.toHaveBeenCalled();
    p.command('save');
    expect(p.model.save).toHaveBeenCalledOnce();
  });
  it.each(['offline', 'blur', 'ngOnDestroy'] as const)('revokes opt-in on %s', (event) => {
    const p = page();
    p.armed.set(true);
    p[event]();
    expect(p.armed()).toBe(false);
    p.command('arrive');
    expect(p.model.arrive).not.toHaveBeenCalled();
  });
});
