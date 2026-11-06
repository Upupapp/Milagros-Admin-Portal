import { Component, input } from '@angular/core';
import type { CheckoutOutcome } from '../../core/synthetic-checkout-api';
@Component({
  selector: 'app-checkout-receipt',
  template: ` <section class="receipt" aria-label="Own immutable checkout original">
    <p class="eyebrow">OWN IMMUTABLE ORIGINAL</p>
    <h3>{{ outcome().original.kind }} · {{ outcome().original.state }}</h3>
    <code>{{ outcome().original.client_uuid }}</code>
    <p>
      Recorded {{ outcome().original.recorded_at }}. This is the original result; current
      applicability is shown separately.
    </p>
    @if (outcome().original.result; as result) {
      @if (result.kind === 'checkout_draft') {
        @let d = result.draft;
        <p>
          Original draft v{{ d.version }} / selection{{ d.selection_revision }} / policy trust{{
            d.policy_trust_revision
          }}. {{ d.consumed_at ? 'Consumed in this original' : 'Unconsumed in this original' }}.
        </p>
        <p>Original selected people: {{ labels(d.member_ids) }}.</p>
        <p>
          Recorded room {{ d.source_placement.room_id }} / centre
          {{ d.source_placement.centre_id }}.
        </p>
        <p>Private destination ({{ d.destination.status }}): {{ d.destination.detail }}</p>
        <p>Private follow-up ({{ d.follow_up.status }}): {{ d.follow_up.detail }}</p>
        @if (d.observation; as o) {
          <p>
            Original departure observation issued for this saved selection; expires
            {{ o.expires_at }}. Private observation source: {{ o.manual_source }}.
          </p>
          <p>
            Original issuance does not prove that this observation remains current or unconsumed.
          </p>
        }
      }
      @if (result.kind === 'checkout') {
        <p>Selected people recorded departed: {{ labels(result.member_ids) }}.</p>
        <p>
          Former recorded room {{ result.source_placement.room_id }} / centre
          {{ result.source_placement.centre_id }}.
        </p>
        <p>
          At this commit: {{ result.counter.present }} people /
          {{ result.counter.present_families }} distinct families /
          {{ result.counter.reserved }} reserved; counter v{{ result.counter.version }}, aggregate
          v{{ result.aggregate_version }}.
        </p>
        <p>
          Current family readback separately shows selected departed and unselected present people.
          This does not verify arrival elsewhere.
        </p>
      }
      @if (result.kind === 'checkout_fence') {
        <p>
          Named target {{ result.target_kind }}: <code>{{ result.target_uuid }}</code
          >.
        </p>
        <p>
          Target settlement: {{ result.settlement }}. This original fence settles its named target
          only; other root/fence references remain independent.
        </p>
      }
    } @else {
      <p>
        This exact UUID was closed without execution. Other referenced operations require their own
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
  labels(ids: string[]) {
    return ids.map((id) => this.members().find((m) => m.member_id === id)?.label ?? id).join(', ');
  }
}
