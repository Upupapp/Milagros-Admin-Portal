import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { IncidentProgress, StepProgress, statusStepStates } from '../step-progress';

/** A fact in the panel's two-column grid; with `link`, its value opens that page. */
export interface IncidentPanelFact {
  label: string;
  value: string;
  link?: unknown[] | string | null;
  query?: Record<string, unknown> | null;
}
export interface IncidentPanelLink {
  label: string;
  link: unknown[] | string;
  query?: Record<string, unknown> | null;
  /** Read to screen readers after the label ("Open report IR-2026-0001"). */
  sr?: string;
}

/**
 * What the shared incident panel shows. Every page that lists incidents (Incident reports, the Command & response queue,
 * the sample Command page) builds one of these and hands it to `<app-incident-panel>`, so the panel looks the same
 * everywhere (owner, 16 Dec 2026: "centralize the UIs").
 */
export interface IncidentPanelView {
  ref: string;
  status: { label: string; tone: string };
  /** Severity and other small tags after the status ("High", "New since you looked"). */
  tags: { label: string; tone: string }[];
  title: string;
  /** One line under the title: barangay, when it came in, how long ago. */
  line: string;
  phase: string | null;
  decision?: string | null;
  /** The status the resident's app shows, for a report sent from the app. */
  app?: string | null;
  /** An older-app report moves through its own statuses instead of the six steps. */
  legacy?: { statuses: readonly string[]; status: string | null } | null;
  /** What the report says, in the reporter's own lines; left out when the list the panel reads doesn't carry it. */
  said?: string | null;
  facts: IncidentPanelFact[];
  location: { text: string; unverified: boolean } | null;
  primary: IncidentPanelLink | null;
  open: IncidentPanelLink;
}

/** An incident's severity tag: the staff rating, else what the reporter said; none while it is unknown. */
export function incidentSeverity(reviewed?: string | null, reported?: string | null): { label: string; tone: string } | null {
  const s = reviewed || reported;
  if (!s || s === 'unknown') return null;
  const k = s.toLowerCase();
  return {
    label: s.charAt(0).toUpperCase() + s.slice(1),
    tone: k === 'critical' || k === 'high' ? 'rose' : k === 'moderate' || k === 'medium' ? 'gold' : 'slate',
  };
}

@Component({
  selector: 'app-incident-panel',
  imports: [RouterLink, Icon, IncidentProgress, StepProgress],
  template: `
    @let v = view();
    <div class="head"><div class="top"><span class="ref">{{ v.ref }}</span><span [class]="'tag dot tone-' + v.status.tone">{{ v.status.label }}</span>
      @for (t of v.tags; track t.label) { <span [class]="'tag tone-' + t.tone">{{ t.label }}</span> }</div>
    <h2>{{ v.title }}</h2>
    <p class="line">{{ v.line }}</p></div>
    @if (v.legacy; as l) {
      <app-step-progress label="Status of this older-app report" [steps]="l.statuses" [states]="legacyStates(l)" [app]="v.app" doneLabel="Closed" />
    } @else {
      <app-incident-progress [phase]="v.phase" [decision]="v.decision" [app]="v.app" />
    }
    <!-- Edge check K3 (25 Dec 2026): the report's own words, the first lines of a long one; Open report has them all. -->
    @if (v.said; as said) {
      <div class="said"><span class="lt">What was reported</span><p>{{ said }}</p></div>
    }
    <dl class="kvs">
      @for (f of v.facts; track f.label) {
        <div><dt>{{ f.label }}</dt><dd>@if (f.link) {<a [routerLink]="f.link" [queryParams]="f.query ?? null">{{ f.value }}</a>} @else {{{ f.value }}}</dd></div>
      }
    </dl>
    @if (v.location; as loc) {
      <div class="loc"><app-icon name="pin" [size]="16" /><div><span class="lt">Location</span>@if (loc.unverified) { <span class="tag tone-gold">Location unverified</span> }
        <p>{{ loc.text }}</p></div></div>
    }
    <div class="foot">
      @if (v.primary; as p) {
        <a class="btn primary" [routerLink]="p.link" [queryParams]="p.query ?? null">{{ p.label }}@if (p.sr) {<span class="sr-only"> {{ p.sr }}</span>} <app-icon name="arrow" [size]="16" /></a>
      }
      <a class="btn" [class.primary]="!v.primary" [routerLink]="v.open.link" [queryParams]="v.open.query ?? null">{{ v.open.label }}@if (v.open.sr) {<span class="sr-only"> {{ v.open.sr }}</span>}@if (!v.primary) { <app-icon name="arrow" [size]="16" />}</a>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; container: panel / inline-size; }
    .head { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    /* As wide as the page (under a short list), the reference and the tags stand at the end of the title's line. */
    @container panel (min-width: 640px) {
      .head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--s-1) var(--s-4); }
      .head h2 { grid-area: 1 / 1; } .head .top { grid-area: 1 / 2; } .head .line { grid-column: 1 / -1; }
    }
    .top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .ref { font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; }
    .tag { display: inline-flex; align-items: center; gap: var(--s-1); padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 500; white-space: nowrap; }
    .tag.dot::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; letter-spacing: -.3px; color: var(--ink); overflow-wrap: anywhere; }
    .line { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    /* Two beside each other in a side panel; all in a row when the panel has a page's width. */
    .kvs { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: var(--s-2); margin: 0; }
    .kvs > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .kvs dt { font-size: var(--fs-xs); color: var(--muted); }
    .kvs dd { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .loc { display: flex; gap: var(--s-2); align-items: flex-start; padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); color: var(--muted); }
    .said { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); }
    .said p { margin: 0; font-size: var(--fs-sm); color: var(--text); white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
    /* What a resident wrote is for the screen only: the browser's own Print leaves it out, as every export does. */
    @media print { .said { display: none; } }
    .loc > div { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); min-width: 0; }
    .lt { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .loc p { flex: 1 1 100%; margin: 0; font-size: var(--fs-sm); color: var(--text); overflow-wrap: anywhere; }
    /* Owner (16 Dec 2026): the panel's buttons sit in one row; a long label wraps inside its button. */
    .foot { display: flex; gap: var(--s-2); align-items: stretch; margin-top: auto; padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .foot > .btn { flex: 1 1 auto; min-width: 0; min-height: var(--ctl); justify-content: center; text-align: center; white-space: normal; }
    .foot > .btn:not(.primary) { flex: 0 1 auto; }
  `,
})
export class IncidentPanel {
  readonly view = input.required<IncidentPanelView>();
  protected legacyStates(l: { statuses: readonly string[]; status: string | null }) {
    return statusStepStates(l.statuses, l.status, l.status === l.statuses[l.statuses.length - 1]);
  }
}
