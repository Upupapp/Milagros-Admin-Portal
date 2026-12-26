import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AccessService } from '../../core/access';
import { OfficeAccessApi, domainSpec, type OwnScope } from '../../core/office-access-api';

/**
 * "Why is this queue empty?" under a list that shows only the records of one's offices. Shows only when the person can open
 * the section but has no office there (or, for stock work, no warehouse).
 *
 * 26 Dec 2026: nobody can change their own offices, the Super Admin's excepted, who needs none. So it says whom to ask and for
 * what, and has no link: the one it had opened a list where nothing could be done about it.
 *
 * On a page: `<app-office-assignment-hint domain="command" />`. Where something else than a queue is empty, `ask` and `what`
 * name it: `ask="Why is this list empty?" what="This list"`.
 */
@Component({
  selector: 'app-office-assignment-hint',
  template: `
    @if (text(); as t) {
      <aside class="assignment-hint" role="note"><b>{{ ask() }}</b> {{ t }}</aside>
    }
  `,
  styles: `
    :host { display: contents; }
    .assignment-hint { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    b { font-weight: 500; }
  `,
})
export class OfficeAssignmentHint {
  readonly domain = input.required<string>();
  readonly ask = input('Why is this queue empty?');
  readonly what = input('');
  private readonly api = inject(OfficeAccessApi);
  private readonly access = inject(AccessService);
  private readonly scope = signal<OwnScope | null>(null);
  protected readonly text = computed(() => {
    const d = domainSpec(this.domain()),
      s = this.scope();
    if (!d || !s || s.offices === null) return '';
    if (s.offices === 0)
      return (
        (this.what() || 'Your ' + d.queue + ' (' + d.label + ')') +
        ' shows only records from the offices assigned to you, and you have none yet. Ask the Super Admin to set your office for ' +
        d.label +
        ', in Admin users under Offices.'
      );
    // Receiving centers don't decide what the list of evacuees shows: the Receiving inbox says that itself.
    if (d.key === 'relief' && s.extra === 0)
      return 'Stock work shows only warehouses assigned to you, and you have none yet. Ask the Super Admin to set your warehouse, in Admin users under Offices.';
    return '';
  });

  constructor() {
    effect((onCleanup) => {
      const d = domainSpec(this.domain());
      this.access.current();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      untracked(() => {
        this.scope.set(null);
        if (!d || this.access.mode !== 'api' || this.access.current().superAdmin) return;
        this.api.ownScope(d, controller.signal).then(
          (s) => !controller.signal.aborted && this.scope.set(s),
          () => !controller.signal.aborted && this.scope.set(null),
        );
      });
    });
  }
}
