import { Component, input } from '@angular/core';
import type { CheckoutOutcome } from '../../core/synthetic-checkout-api';
import { plainKey } from '../../core/plain-words';
import { manilaDateTime } from '../../core/dates';
@Component({
  selector: 'app-checkout-receipt',
  template: ` <section class="receipt" aria-label="Your original checkout record">
    <p class="eyebrow">YOUR ORIGINAL RECORD</p>
    <h3>{{ w(outcome().original.kind) }} · {{ w(outcome().original.state) }}</h3>
    <p>
      Recorded {{ when(outcome().original.recorded_at) }}. This is the original result; current
      applicability is shown separately.
    </p>
    @if (outcome().original.result; as result) {
      @if (result.kind === 'checkout_draft') {
        @let d = result.draft;
        <p>
          Original draft. {{ d.consumed_at ? 'Consumed in this original' : 'Unconsumed in this original' }}.
        </p>
        <p>Original selected people: {{ labels(d.member_ids) }}.</p>
        <p>Private destination ({{ w(d.destination.status) }}): {{ d.destination.detail }}</p>
        <p>Private follow-up ({{ w(d.follow_up.status) }}): {{ d.follow_up.detail }}</p>
        @if (d.observation; as o) {
          <p>
            Original departure observation issued for this saved selection; expires
            {{ when(o.expires_at) }}. Private observation source: {{ o.manual_source }}.
          </p>
          <p>
            Original issuance does not prove that this observation remains current or unconsumed.
          </p>
        }
      }
      @if (result.kind === 'checkout') {
        <p>Selected people recorded departed: {{ labels(result.member_ids) }}.</p>
        <p>
          At this commit: {{ result.counter.present }} people /
          {{ result.counter.present_families }} distinct families /
          {{ result.counter.reserved }} reserved.
        </p>
        <p>
          Current family readback separately shows selected departed and unselected present people.
          This does not verify arrival elsewhere.
        </p>
      }
      @if (result.kind === 'checkout_fence') {
        <p>
          Named target: {{ w(result.target_kind) }}.
        </p>
        <p>
          Target settlement: {{ w(result.settlement) }}. This original fence settles its named target
          only; other root/fence references remain independent.
        </p>
      }
    } @else {
      <p>
        This exact action was closed without execution. Other referenced operations require their own
        independent outcomes.
      </p>
    }
  </section>`,
  styles: `
    .receipt {
      display: grid;
      gap: var(--s-3);
      border: 1px solid var(--line);
      border-radius: var(--r-md);
      padding: var(--s-4);
      overflow-wrap: anywhere;
      min-width: 0;
    }
    .eyebrow {
      font-size: var(--fs-xs);
      font-weight: 700;
      color: var(--brand-700);
    }
    code {
      word-break: break-word;
    }
    p {
      line-height: 1.6;
    }
  `,
})
export class CheckoutReceipt {
  readonly outcome = input.required<CheckoutOutcome>();
  readonly members = input<{ member_id: string; label: string }[]>([]);
  readonly w = plainKey;
  readonly when = manilaDateTime;
  labels(ids: string[]) {
    return ids.map((id) => this.members().find((m) => m.member_id === id)?.label ?? id).join(', ');
  }
}
