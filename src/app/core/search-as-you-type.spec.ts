import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { until } from '../../testing/until';
import { SEARCH_PAUSE_MS, searchWhenIdle } from './search-as-you-type';

@Component({ template: '' })
class List {
  readonly busy = signal(false);
  readonly words = signal('');
  readonly asked: string[] = [];
  readonly box = searchWhenIdle(
    () => this.busy(),
    () => this.asked.push(this.words()),
  );
  type(words: string) {
    this.words.set(words);
    this.box.typed(words);
  }
}

describe('A list that follows its search box (live run X6, 25 Dec 2026)', () => {
  it('asks once when typing pauses, not on every letter', async () => {
    const f = TestBed.createComponent(List),
      list = f.componentInstance;
    for (const words of ['s', 'sa', 'sam', 'samp', 'sample']) list.type(words);
    f.detectChanges();
    expect(list.asked).toEqual([]);
    await until(
      () => list.asked.length > 0,
      () => f.detectChanges(),
    );
    expect(list.asked).toEqual(['sample']);
  });

  it('what is typed while the list is still reading is asked when that read ends', async () => {
    const f = TestBed.createComponent(List),
      list = f.componentInstance;
    list.busy.set(true);
    list.type('sample');
    list.box.now('sample');
    f.detectChanges();
    expect(list.asked).toEqual([]);
    list.busy.set(false);
    f.detectChanges();
    expect(list.asked).toEqual(['sample']);
  });

  it('asks nothing when the person went on to something else before the pause was over', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const f = TestBed.createComponent(List),
        list = f.componentInstance;
      list.type('sam');
      list.box.cancel();
      vi.advanceTimersByTime(SEARCH_PAUSE_MS);
      f.detectChanges();
      expect(list.asked).toEqual([]);
      // Also while the list was still reading, once the pause was over.
      list.busy.set(true);
      list.type('samp');
      vi.advanceTimersByTime(SEARCH_PAUSE_MS);
      list.box.cancel();
      list.busy.set(false);
      f.detectChanges();
      expect(list.asked).toEqual([]);
      list.type('sample');
      vi.advanceTimersByTime(SEARCH_PAUSE_MS);
      f.detectChanges();
      expect(list.asked).toEqual(['sample']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks nothing more once the page is left', () => {
    const f = TestBed.createComponent(List),
      list = f.componentInstance;
    f.detectChanges();
    f.destroy();
    list.box.now('sample');
    TestBed.tick();
    expect(list.asked).toEqual([]);
  });
});
