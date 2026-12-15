import { PlainRecord } from '../plain-record';
import { plainKey } from '../../core/plain-words';
import { CentreSummary } from './centre-summary';
import { BarangayChips, BarangayFilter, BarangayFilterState, BarangayOption } from '../board/barangay-filter';
import { LocationPicker, PickedLocation } from './location-picker';
import { Component, DestroyRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import {
  CentreProfilesApi,
  CentreProfile,
  ManagedCentre,
  CentreContext,
  CentreReceipt,
  CentreHistory,
  PublicCentre,
  blankCentreProfile,
  centreLeaseRemaining,
  reportedServiceFields,
  normalizedReportedServices,
  ReportedServiceKey,
  ReportedServiceStatus,
} from '../../core/centre-profiles-api';
import { SavedCentreLocationView } from './saved-centre-location';

import { dateTime, fromManilaInput, manilaInput } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { Pager, pageOf } from '../pager';
import { toneOf } from '../../core/status';
import { barangayShort } from '../../core/barangays';
import { roleByKey } from '../../core/roles';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { NgTemplateOutlet } from '@angular/common';
import { can, canOpenSub } from '../../core/access';
import { CentreReadinessApi, RHistory, RTotals, RView } from '../../core/centre-readiness-api';
import { CentreConfigurationApi, OHistory, OView, setupParts } from '../../core/centre-configuration-api';
import { readinessActionLabel } from '../../core/centre-readiness-copy';
import { destinationUrl, mapPoint, viewportTiles } from '../../core/centre-map';
import { load as loadPref, save as savePref } from '../../core/persist';
import { fmtDate } from '../../core/dates';

/** What a profile history entry did, in words. */
const PROFILE_ACTIONS: Record<string, string> = {
  create: 'Center added',
  edit: 'Profile updated',
  share: 'Shared with residents',
  withdraw: 'Sharing stopped',
  adopt: 'Profile taken over',
};
type Dialog = '' | 'share' | 'stop' | 'profile' | 'setup' | 'preview';
/** The five setup parts, as Center configuration names its tabs. */
const SETUP = [
  ['rooms', 'Rooms and zones'],
  ['capacity', 'Capacity evidence'],
  ['assessment', 'Assessments'],
  ['service', 'Service gaps'],
  ['policy', 'Draft policy'],
] as const;

/**
 * Who shares a center with residents: Share centre profiles is a deciding action, held by the MDRRMO head and not its
 * staff (docs/ROLES.md, "MDRRMO: incident response and advisories"); Access control can give it to someone else.
 */
export function centreSharerText(again = false): string {
  const head = roleByKey('mdrrmo')?.title ?? 'MDRRMO head';
  return (
    'Only the ' +
    head +
    ', or someone given Share centre profiles in Access control, can share it ' +
    (again ? 'again.' : 'with residents.')
  );
}
/**
 * What a recorded command did to public sharing (E2E 10 Dec 2026: saving ended sharing silently, and sharing still
 * read "Center profile saved."). `wasShared` is the record before the command, for a receipt without
 * `public_share_ended` (an edit replayed from before BE-14).
 */
export function centreCommandCopy(
  action: 'save' | 'share' | 'withdraw',
  r: Pick<CentreReceipt, 'public_share_ended'>,
  after: Pick<ManagedCentre, 'sharing_current' | 'state'> | null,
  wasShared: boolean,
  canShare: boolean,
): { toast: string; notice: string } {
  const until = after?.state.sharing?.expires_at ? dateTime(after.state.sharing.expires_at) : '';
  if (action === 'share')
    return {
      toast: 'Center profile shared' + (until ? ' until ' + until : '') + '.',
      notice: 'Shared with residents' + (until ? ' until ' + until : '') + '. Saving any change ends sharing.',
    };
  if (action === 'withdraw')
    return { toast: 'Public sharing withdrawn.', notice: 'Public sharing withdrawn. Residents no longer see this center in the app.' };
  const again = canShare ? 'Share it again below.' : centreSharerText(true);
  if (r.public_share_ended ?? wasShared)
    return {
      toast: 'Center profile saved. Public sharing ended.',
      notice: 'Saved privately. Saving ended public sharing: residents no longer see this center in the app. ' + again,
    };
  return {
    toast: 'Center profile saved.',
    notice: 'Saved privately; residents don’t see it until it is shared.' + (canShare ? '' : ' ' + centreSharerText()),
  };
}
@Component({
  selector: 'app-live-centre-profiles',
  imports: [
    BackLink,
    PlainRecord,
    FormsModule,
    RouterLink,
    SavedCentreLocationView,
    CentreSummary,
    Pager,
    Icon,
    BarangayFilter,
    BarangayChips,
    LocationPicker,
    NgTemplateOutlet,
  ],
  templateUrl: './centre-profiles.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    '.twocol{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:var(--s-3)} .twocol>:not(label){grid-column:1/-1} pre{white-space:pre-wrap;overflow-wrap:anywhere} input,textarea,select{max-width:100%} .stack{min-width:0}',
    `.maphead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); }
    .maphead h2 { margin: 0; }
    .phead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); }
    .phead h1 { margin: 0; }
    .hact { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .ptable { padding: 0; overflow: hidden; }
    .plist { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    .plist th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); }
    .plist td { padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); vertical-align: middle; color: var(--text); }
    .plist td b { display: block; font-weight: 500; color: var(--ink); }
    .plist .s { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .plist .r { text-align: right; white-space: nowrap; }
    .plist td:nth-child(n + 3) { white-space: nowrap; overflow-wrap: normal; }
    .plist td:first-child { min-width: 12rem; }
    .plist a { color: var(--brand-700); font-weight: 500; text-decoration: none; }
    .plist a:hover { text-decoration: underline; }
    .pfoot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--s-2); padding: var(--s-2) var(--s-4) var(--s-3); }
    .pfoot:empty { display: none; }
    .pfoot .fine { margin-right: auto; font-size: var(--fs-xs); color: var(--muted); }
    .ptitle { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .trow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .ptitle .sub { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .ptitle .sub:empty { display: none; }
    .cform { display: block; min-width: 0; }
    .cset { border: 0; margin: 0; padding: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(18rem, 26rem); gap: var(--s-3); align-items: start; }
    .cfields, .cfac { margin: 0; }
    .frow { display: grid; gap: var(--s-3); }
    .f2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .f3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .f3a { grid-template-columns: minmax(0, 1fr) minmax(6rem, 8rem) minmax(7rem, 9rem); }
    .hint { font-size: var(--fs-xs); color: var(--muted); }
    .cfields .hint { margin-top: calc(-1 * var(--s-2)); }
    .priv { border: 1px solid var(--gold-50); background: var(--gold-50); border-radius: var(--r-md); padding: var(--s-3); }
    .priv summary { cursor: pointer; display: flex; align-items: center; gap: var(--s-2); font-weight: 500; color: var(--gold-800); }
    .priv .frow { margin-top: var(--s-3); }
    .cfac h3 { margin: 0; font-size: var(--fs-lg); }
    .fmatrix { width: 100%; min-width: 0; border-collapse: collapse; font-size: var(--fs-md); }
    .fmatrix th, .fmatrix td { text-align: left; padding: var(--s-2) var(--s-1); border-top: 1px solid var(--line); vertical-align: middle; }
    .fmatrix thead th { border-top: 0; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
    .fmatrix tbody th { font-weight: 400; color: var(--ink); }
    .fmatrix input { width: 1.1rem; height: 1.1rem; accent-color: var(--brand); margin: 0; }
    .cfoot { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .cfoot .note { flex: 1 1 20rem; margin: 0; }
    .pview { display: block; min-width: 0; }
    .pgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem); gap: var(--s-3); align-items: stretch; }
    .pgrid h3 { margin: 0; font-size: var(--fs-lg); }
    .phone { width: 100%; max-width: 16rem; margin: 0 auto; border: var(--s-2) solid var(--ink); border-radius: var(--r-xl); background: var(--paper); overflow: hidden; display: flex; flex-direction: column; }
    .pnotch { display: flex; justify-content: center; padding: var(--s-1) 0; background: var(--white); }
    .pnotch span { width: 3.5rem; height: var(--s-1); border-radius: var(--r-pill); background: var(--ink); }
    .ptop { background: var(--white); padding: var(--s-2) var(--s-3); font-size: var(--fs-sm); font-weight: 600; border-bottom: 1px solid var(--line); }
    .pbody { padding: var(--s-2); display: flex; flex-direction: column; gap: var(--s-2); min-height: 16rem; }
    .pbody > .btn { align-self: center; }
    .pcard { background: var(--white); border-radius: var(--r-md); padding: var(--s-3); display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); }
    .pcard b { font-weight: 500; color: var(--ink); }
    .pcard .row { gap: var(--s-2); align-items: center; }
    .pfac { list-style: none; margin: var(--s-1) 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .pfac li { display: flex; justify-content: space-between; gap: var(--s-2); }
    .pempty { display: flex; flex-direction: column; align-items: center; gap: var(--s-2); text-align: center; padding: var(--s-5) var(--s-2); }
    .pempty b { font-weight: 500; }
    .pempty small { font-size: var(--fs-xs); color: var(--muted); }
    .ring { width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand); display: grid; place-items: center; }
    .fine { font-size: var(--fs-xs); color: var(--muted); }
    .receipt { display: flex; align-items: center; gap: var(--s-2); margin: 0; }
    @media (max-width: 900px) { .cset, .pgrid { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 600px) { .f2, .f3, .f3a { grid-template-columns: minmax(0, 1fr); } }`,
    `/* One center (owner-approved design, 15 Dec 2026): Summary and History; the sharing switch, Profile, Readiness, Setup
       and Services cards on Summary, each changed through its Update button. */
    .phead .seg.parts { align-self: flex-end; }
    .seg { display: inline-flex; gap: var(--s-0); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
    .seg button { min-height: var(--ctl-sm); padding: 0 var(--s-4); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--ink); font-size: var(--fs-md); cursor: pointer; }
    .seg button.on { background: var(--brand); color: var(--white); font-weight: 500; }
    .cgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: var(--s-4); align-items: stretch; }
    .cgrid > .card { margin: 0; min-width: 0; }
    .sharebar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-4); padding: var(--s-3) var(--s-4); }
    .switch { flex: none; position: relative; width: calc(var(--ctl-sm) * 1.6); height: var(--ctl-sm); border-radius: var(--r-pill); border: 0; background: var(--slate); cursor: pointer; padding: 0; }
    .switch span { position: absolute; top: var(--s-1); left: var(--s-1); width: calc(var(--ctl-sm) - var(--s-2)); height: calc(var(--ctl-sm) - var(--s-2)); border-radius: 50%; background: var(--white); transition: left .15s ease; }
    .switch[aria-checked='true'] { background: var(--brand); }
    .switch[aria-checked='true'] span { left: calc(100% - var(--ctl-sm) + var(--s-1)); }
    .switch:disabled { opacity: .55; cursor: default; }
    .switch:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .stext { flex: 1 1 20rem; display: flex; flex-direction: column; gap: var(--s-0); }
    .stext b { font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .stext span { font-size: var(--fs-sm); color: var(--muted); }
    .pcardx { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
    .smap { position: relative; flex: 1 1 11rem; min-height: 11rem; background: var(--brand-wash); overflow: hidden; }
    .smap svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .mbg { fill: var(--brand-50); } .mgrid { stroke: var(--white); stroke-width: 2; }
    .spin { position: absolute; left: 50%; top: 50%; width: 22px; height: 22px; margin: -26px 0 0 -11px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); background: var(--rose); border: 2px solid var(--white); box-shadow: var(--shadow-sm); }
    .stool { position: absolute; right: var(--s-2); top: var(--s-2); background: var(--white); }
    .sattr { position: absolute; right: 0; bottom: 0; padding: var(--s-0) var(--s-2); background: var(--white); font-size: var(--fs-2xs); color: var(--slate); }
    .snone { position: absolute; inset: 0; margin: auto; width: fit-content; height: fit-content; padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--white); font-size: var(--fs-sm); color: var(--muted); }
    .cbody { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); }
    .cgrid > .cbody { padding: var(--s-4) var(--s-5); }
    .wide { grid-column: 1 / -1; }
    .chd { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); }
    .chd h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .chd > .btn, .chd > button { flex-shrink: 0; white-space: nowrap; }
    .ct { display: flex; flex-direction: column; gap: var(--s-0); }
    .cbody h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .kv2 { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3) var(--s-4); font-size: var(--fs-md); }
    .kv2 div { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; }
    .kv2 dt { font-size: var(--fs-xs); color: var(--muted); } .kv2 dd { margin: 0; }
    .cgo { margin-top: auto; justify-content: center; }
    .cempty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-2); text-align: center; padding: var(--s-4); border-radius: var(--r-md); background: var(--brand-wash); }
    .cempty p { margin: 0; max-width: 22rem; font-size: var(--fs-sm); color: var(--muted); }
    .rbig { display: flex; align-items: stretch; gap: var(--s-4); }
    .rnum { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: var(--s-0); }
    .rnum b { font-size: var(--fs-4xl); line-height: 1; font-weight: 600; font-variant-numeric: tabular-nums; }
    .rnum span { font-size: var(--fs-md); color: var(--muted); }
    .rside { flex: none; margin: 0; display: flex; flex-direction: column; justify-content: center; gap: var(--s-1); padding-left: var(--s-4); border-left: 1px solid var(--line); font-size: var(--fs-sm); }
    .rside div { display: flex; justify-content: space-between; gap: var(--s-4); } .rside dt { color: var(--muted); } .rside dd { margin: 0; font-weight: 500; } .rside .ok { color: var(--green); }
    .rbar { display: flex; height: var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .rbar.thin { height: 6px; } .rbar .u { background: var(--brand); } .rbar .h { background: var(--brand-300); }
    .rrooms, .rneeds { display: flex; flex-direction: column; gap: var(--s-2); }
    .rgrid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2) var(--s-4); }
    .rroom { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); }
    .rrt { display: flex; justify-content: space-between; gap: var(--s-2); } .rrt b { font-weight: 500; color: var(--ink); } .rrt .fine { white-space: nowrap; }
    .rneeds { padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .rn3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
    .rn3 div { display: flex; align-items: baseline; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); }
    .rn3 b { font-size: var(--fs-lg); font-weight: 600; } .rn3 span { font-size: var(--fs-xs); color: var(--muted); }
    .rfoot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .linkish { flex: none; background: none; border: 0; padding: 0 var(--s-1); min-height: var(--ctl-sm); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .sdone { font-size: var(--fs-sm); font-weight: 500; color: var(--sky-700); }
    .slist { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-3); font-size: var(--fs-md); }
    .slist li { display: flex; align-items: flex-start; gap: var(--s-3); }
    .slist.big li { align-items: center; padding: var(--s-2) 0; border-bottom: 1px solid var(--line); }
    .sdot { flex: none; width: var(--s-6); height: var(--s-6); border-radius: 50%; display: grid; place-items: center; background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 500; }
    .sdot.on { background: var(--green-50); color: var(--green); }
    .sl { flex: 1; display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .slt { display: flex; justify-content: space-between; gap: var(--s-2); } .slt b { font-weight: 500; } .slt .fine { white-space: nowrap; }
    .snote { margin: auto 0 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--sky-50); color: var(--sky-700); font-size: var(--fs-sm); }
    .svgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); gap: var(--s-2); }
    .svc { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); font-size: var(--fs-md); }
    .htable { padding: var(--s-2) var(--s-4); }
    .htable tbody th { font-weight: 400; white-space: nowrap; }
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .dlg { position: fixed; z-index: 41; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(40rem, calc(100vw - var(--s-6))); max-height: calc(100vh - var(--s-7)); overflow: auto; display: flex; flex-direction: column; gap: var(--s-4); padding: var(--s-6); border-radius: var(--r-xl); background: var(--white); box-shadow: var(--shadow); }
    .dlg.wide { width: min(64rem, calc(100vw - var(--s-6))); }
    .dlg .cset { grid-template-columns: minmax(0, 1fr) minmax(20rem, 24rem); }
    .dlg .fmatrix thead th { white-space: nowrap; }
    .dlg .cfields, .dlg .cfac { box-shadow: none; }
    .dhd { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-3); }
    .dhd > div { display: flex; flex-direction: column; gap: var(--s-0); }
    .dhd h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; }
    .x { flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); display: grid; place-items: center; cursor: pointer; color: var(--ink); }
    .dfoot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); }
    .dlg .phone { max-width: 18rem; }
    @media (max-width: 900px) { .dlg .cset { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 600px) { .kv2, .rgrid2 { grid-template-columns: minmax(0, 1fr); } .rbig { flex-direction: column; } .rside { padding: var(--s-3) 0 0; border-left: 0; border-top: 1px solid var(--line); } }`,
  ],
})
export class LiveCentreProfiles {
  readonly w = plainKey;
  readonly when = dateTime;
  /** A date for a datetime-local input, to the minute (Manila time). */
  local(iso: string) {
    return manilaInput(iso).slice(0, 16);
  }
  /** What is picked is read as Manila time and sent as an ISO instant. */
  fromLocal(v: string) {
    return v ? (fromManilaInput(v) ?? '') : '';
  }
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private api = inject(CentreProfilesApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private readonly injector = inject(Injector);
  private destroy = inject(DestroyRef);
  readonly view = this.route.snapshot.data['view'] as 'registry' | 'profile' | 'map' | 'unavailable';
  private routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))), { initialValue: this.route.snapshot.paramMap.get('id') });
  get id() {
    return this.routeId() ?? (this.view === 'profile' ? 'new' : null);
  }
  private readonly readinessApi = inject(CentreReadinessApi);
  private readonly configApi = inject(CentreConfigurationApi);
  /** Back to the list this page was opened from (the Centers board or Center profiles). */
  readonly backTo = this.router.url.startsWith('/sakuna/evacuation-centres') ? '/sakuna/evacuation-centres' : '/sakuna/centre-profiles';
  readonly part = signal<'summary' | 'history'>('summary');
  readonly dialog = signal<Dialog>('');
  readonly readiness = signal<RView | null>(null);
  readonly readinessError = signal('');
  readonly setupView = signal<OView | null>(null);
  /** The setup was read (a center with no configuration yet has none of its parts). */
  readonly setupKnown = signal(false);
  readonly setupError = signal('');
  readonly rHistory = signal<RHistory[]>([]);
  readonly oHistory = signal<OHistory[]>([]);
  readonly historyBusy = signal(false);
  private readonly streetKey = computed(() => 'centres-map.street.' + this.access.current().id);
  readonly street = signal(true);
  readonly context = signal<CentreContext | null>(null);
  readonly barangays = signal<{ id: string; name: string }[]>([]);
  readonly rows = signal<ManagedCentre[]>([]);
  /** Saved centers for the location picker on the add and edit form. */
  readonly nearby = signal<ManagedCentre[]>([]);
  readonly next = signal<string | null>(null);
  readonly record = signal<ManagedCentre | null>(null);
  readonly draft = signal<CentreProfile>(blankCentreProfile());
  readonly latest = signal<ManagedCentre | null>(null);
  readonly receipt = signal<CentreReceipt | null>(null);
  readonly readRequired = signal(false);
  readonly conflict = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly shareEvidence = signal('');
  readonly checked = signal('');
  readonly expires = signal('');
  readonly attested = signal(false);
  readonly history = signal<CentreHistory[]>([]);
  readonly historyNext = signal<string | null>(null);
  readonly publicRecord = signal<PublicCentre | null>(null);
  readonly publicNotice = signal('Refresh to see the current public profile.');
  readonly statuses = ['Standby', 'Open', 'Full', 'Closed'] as const;
  /** Profiles B (owner, 8 Dec 2026): the centers as a table, 10 a page. */
  readonly tablePage = signal(0);
  readonly page = computed(() => pageOf(this.rows(), this.tablePage()));
  readonly tone = toneOf;
  /** Map: the barangay filter shared with the Centers board (owner, 15 Dec 2026). */
  private readonly brgyState = inject(BarangayFilterState);
  readonly brgyOptions = computed<BarangayOption[]>(() => {
    const scope = this.access.scopeFilter();
    return this.barangays()
      .filter((b) => scope === 'ALL' || b.name === scope)
      .map((b) => ({ id: b.id, name: b.name, count: this.rows().filter((r) => r.state.profile.barangay_id === b.id).length }));
  });
  readonly mapRows = computed(() => this.rows().filter((r) => this.brgyState.has(r.state.profile.barangay_id)));
  brgy(id: string) {
    const name = this.barangays().find((b) => b.id === id)?.name;
    return name ? barangayShort(name) : 'Barangay not recorded';
  }
  readonly serviceFields = reportedServiceFields;
  readonly services = normalizedReportedServices;
  /** Add a center B (owner, 10 Dec 2026): each facility is one row of three choices. */
  readonly serviceOptions: { value: ReportedServiceStatus; label: string }[] = [
    { value: 'available', label: 'Available' },
    { value: 'unavailable', label: 'Unavailable' },
    { value: 'unknown', label: 'Not confirmed' },
  ];
  serviceLabel(status: ReportedServiceStatus) {
    return status === 'available' ? 'Reported available' : status === 'unavailable' ? 'Reported unavailable' : 'Not confirmed';
  }
  setService(key: ReportedServiceKey, status: ReportedServiceStatus) {
    if (!['unknown', 'available', 'unavailable'].includes(status)) return;
    this.draft.update((p) => ({ ...p, reported_services: { ...normalizedReportedServices(p.reported_services), [key]: status } }));
    this.attested.set(false);
  }
  publicServices(p: PublicCentre) {
    const checked = Date.parse(p.services_checked_at ?? '');
    return Number.isFinite(checked) && checked <= Date.parse(p.server_time)
      ? normalizedReportedServices(p.reported_services)
      : normalizedReportedServices(undefined);
  }
  readonly savedLocation = computed(() => {
    const c = this.record();
    return c ? { ...c.state.profile, id: c.id, version: c.version } : null;
  });
  private generation = 0;
  private controller?: AbortController;
  private pending: { fingerprint: string; uuid: string } | null = null;
  private leaseTimer?: ReturnType<typeof setTimeout>;
  constructor() {
    effect(() => {
      const key = this.streetKey();
      untracked(() => this.street.set(loadPref<boolean>(key, true) !== false));
    });
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      this.id;
      untracked(() => {
        this.reset();
        void this.initial();
      });
    });
    const hide = () => {
      this.clearPublic();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('offline', hide);
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller?.abort();
      this.clearPublic();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('offline', hide);
    });
  }
  private clearPublic() {
    clearTimeout(this.leaseTimer);
    this.publicRecord.set(null);
    this.publicNotice.set('Refresh to see the current public profile.');
  }
  readonly recheckDestination = async () => {
    const prior = this.publicRecord(),
      g = this.generation;
    if (!prior || this.busy() || document.hidden) return false;
    const start = performance.now();
    try {
      const fresh = await this.api.publicDetail(prior.id, this.controller?.signal);
      if (g !== this.generation || this.publicRecord() !== prior || document.hidden) return false;
      const remaining = centreLeaseRemaining(fresh, start, performance.now());
      const same =
        fresh.id === prior.id &&
        fresh.version === prior.version &&
        fresh.content_revision === prior.content_revision &&
        fresh.latitude === prior.latitude &&
        fresh.longitude === prior.longitude &&
        fresh.reported_status === prior.reported_status &&
        fresh.name === prior.name &&
        fresh.address === prior.address;
      this.clearPublic();
      if (!remaining) return false;
      this.publicRecord.set(same ? prior : fresh);
      this.leaseTimer = setTimeout(() => this.clearPublic(), remaining);
      this.publicNotice.set(
        same
          ? 'Current shared destination rechecked. Route safety and admission remain unconfirmed.'
          : 'Public profile changed. Review it and give consent again.',
      );
      return same && fresh.reported_status !== 'Closed';
    } catch {
      if (g === this.generation) this.clearPublic();
      return false;
    }
  };
  private clearActions() {
    this.shareEvidence.set('');
    // "Source checked at" starts at now, to the minute.
    this.checked.set(this.fromLocal(this.local(new Date().toISOString())));
    this.expires.set('');
    this.attested.set(false);
  }
  private clearProtected() {
    this.context.set(null);
    this.rows.set([]);
    this.next.set(null);
    this.record.set(null);
    this.latest.set(null);
    this.draft.set(blankCentreProfile());
    this.history.set([]);
    this.historyNext.set(null);
    this.readiness.set(null);
    this.setupView.set(null);
    this.setupKnown.set(false);
    this.rHistory.set([]);
    this.oHistory.set([]);
    this.dialog.set('');
    this.clearActions();
    this.clearPublic();
  }
  private reset() {
    this.generation++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.clearProtected();
    this.barangays.set([]);
    this.receipt.set(null);
    this.pending = null;
    this.conflict.set(false);
    this.readRequired.set(false);
    this.busy.set(false);
    this.error.set('');
    this.notice.set('');
  }
  private async run(task: (g: number) => Promise<void>) {
    if (this.busy()) return;
    const g = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await task(g);
    } catch (e) {
      if (g === this.generation) {
        this.error.set(describeError(e));
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.clearProtected();
      }
    } finally {
      if (g === this.generation) this.busy.set(false);
    }
  }
  private async initial() {
    if (this.view === 'unavailable') return;
    await this.run(async (g) => {
      const [context, refs] = await Promise.all([this.api.context(this.controller?.signal), this.api.barangays(this.controller?.signal)]);
      if (g !== this.generation) return;
      this.context.set(context);
      this.barangays.set(refs.items);
      if (this.view === 'registry' || this.view === 'map') {
        const p = await this.api.list(undefined, this.controller?.signal);
        if (g === this.generation) {
          this.rows.set(p.items);
          this.next.set(p.next_cursor);
        }
      } else if (this.id) {
        // The location picker shows the other saved centers and starts its map over them.
        // Optional: without it the picker simply has no grey dots, so a failed list never blocks the form.
        const signal = this.controller?.signal;
        Promise.resolve()
          .then(() => this.api.list(undefined, signal))
          .then(
            (p) => g === this.generation && this.nearby.set(p?.items ?? []),
            () => undefined,
          );
      }
      if (this.id && this.id !== 'new' && this.view !== 'registry' && this.view !== 'map') {
        const c = await this.api.get(this.id, this.controller?.signal);
        if (g === this.generation) {
          this.apply(c);
          void this.loadOperations(g, c.id);
        }
      }
    });
  }
  /** The readiness record and the setup, for the Readiness and Setup cards. Each is optional: a card says why it is empty. */
  private async loadOperations(g: number, id: string) {
    const signal = this.controller?.signal;
    let configId: string | null = null;
    if (this.canOpenReadiness()) {
      try {
        const r = await this.readinessApi.get(id, signal);
        if (g !== this.generation) return;
        this.readiness.set(r);
        configId = r.centre.configuration_id;
      } catch (e) {
        if (g === this.generation)
          this.readinessError.set(
            e instanceof ApiError && [403, 404].includes(e.status) ? 'This center has no readiness record you can see.' : describeError(e),
          );
      }
    }
    if (!this.canOpenSetup()) return;
    try {
      if (!configId) {
        let cursor: string | undefined;
        for (let page = 0; page < 5 && !configId; page++) {
          const p = await this.configApi.centres(cursor, signal);
          configId = p.items.find((c) => c.id === id)?.configuration_id ?? null;
          if (!p.next_cursor) break;
          cursor = p.next_cursor;
        }
      }
      const v = configId ? await this.configApi.get(configId, signal) : null;
      if (g !== this.generation) return;
      this.setupView.set(v);
      this.setupKnown.set(true);
    } catch (e) {
      if (g === this.generation) this.setupError.set(describeError(e));
    }
  }
  can(action: string) {
    return !!this.context()?.actions.includes(action);
  }
  private actorKey() {
    return JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs()]);
  }
  private actual() {
    return !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs();
  }
  canEdit() {
    return this.actual() && this.can('Edit centre profiles') && this.can('View centre private');
  }
  /** QA (1 Dec 2026): the upload page's rule, so its link shows only to people who can use it. */
  canUpload() {
    return this.actual() && ['View', 'Import centre profiles', 'Edit centre profiles', 'View centre private'].every((a) => this.can(a));
  }
  canShare() {
    return this.actual() && this.can('Share centre profiles') && this.can('View centre private');
  }
  /** Shown in the sharing step to someone who can't share (MDRRMO staff): who can. */
  readonly sharerText = centreSharerText;
  /** "Shared with residents until 12 Dec 2026, 5:00 PM", or not shared. */
  sharingLine(c: ManagedCentre) {
    const until = c.state.sharing?.expires_at;
    return c.sharing_current ? 'Shared with residents' + (until ? ' until ' + dateTime(until) : '') : 'Not shared with residents';
  }
  /** Before saving a shared center: saving ends sharing, and who shares it again. */
  shareEndsNote() {
    return (
      'This center is shared with residents now. Saving any change ends sharing. ' +
      (this.canShare() ? 'Share it again after saving.' : centreSharerText(true))
    );
  }
  private apply(c: ManagedCentre) {
    this.record.set(c);
    this.draft.set(structuredClone(c.state.profile));
    this.latest.set(null);
    this.conflict.set(false);
    this.readRequired.set(false);
    this.history.set([]);
    this.historyNext.set(null);
    this.pending = null;
    this.clearActions();
    this.clearPublic();
  }
  setText(key: 'name' | 'address' | 'manager' | 'contact' | 'location_source' | 'source_evidence' | 'barangay_id', value: string) {
    this.draft.update((p) => ({ ...p, [key]: value }));
    this.attested.set(false);
  }
  setNumber(key: 'reported_capacity' | 'latitude' | 'longitude', value: string | number | null) {
    const raw = value === null ? '' : String(value);
    this.draft.update((p) => ({ ...p, [key]: raw.trim() === '' ? null : Number(raw) }));
    this.attested.set(false);
  }
  /** The location picker sets both coordinates and their source together. */
  setLocation(l: PickedLocation) {
    this.draft.update((p) => ({ ...p, ...l }));
    this.attested.set(false);
  }
  /** Saved centers with coordinates, other than this one: grey dots on the picker and where its map starts. */
  readonly aroundPoints = computed(() =>
    this.nearby()
      .filter((r) => r.id !== this.id && r.state.profile.latitude !== null && r.state.profile.longitude !== null)
      .map((r) => ({ lat: r.state.profile.latitude!, lng: r.state.profile.longitude! })),
  );
  setStatus(value: CentreProfile['reported_status']) {
    this.draft.update((p) => ({ ...p, reported_status: value }));
    this.attested.set(false);
  }
  dirty() {
    return !!this.record() && JSON.stringify(this.record()!.state.profile) !== JSON.stringify(this.draft());
  }
  private key(action: string, body: unknown) {
    const fingerprint = JSON.stringify([action, this.record()?.id, this.record()?.version, body]);
    if (this.pending?.fingerprint !== fingerprint) this.pending = { fingerprint, uuid: crypto.randomUUID() };
    return { client_uuid: this.pending.uuid, expected_version: this.record()?.version ?? 1 };
  }
  private write(
    action: string,
    body: unknown,
    command: (key: { client_uuid: string; expected_version: number }, guard: () => boolean) => Promise<CentreReceipt>,
  ) {
    if (this.conflict() || this.readRequired()) return;
    const key = this.key(action, body),
      actor = this.actorKey(),
      wasShared = !!this.record()?.sharing_current,
      reviewed = JSON.stringify([this.record(), this.draft(), this.shareEvidence(), this.checked(), this.expires(), this.attested()]);
    this.clearPublic();
    void this.run(async (g) => {
      const guard = () =>
        g === this.generation &&
        actor === this.actorKey() &&
        this.actual() &&
        (action === 'save' ? this.canEdit() : this.canShare()) &&
        !this.conflict() &&
        !this.readRequired() &&
        this.pending?.uuid === key.client_uuid &&
        reviewed === JSON.stringify([this.record(), this.draft(), this.shareEvidence(), this.checked(), this.expires(), this.attested()]);
      const receipt = await command(key, guard);
      if (g !== this.generation || actor !== this.actorKey()) return;
      this.receipt.set(receipt);
      this.readRequired.set(true);
      this.notice.set('Command recorded. Reading the current saved profile.');
      const kind = action === 'share' || action === 'withdraw' ? action : 'save';
      try {
        const c = await this.api.get(receipt.entity_id, this.controller?.signal);
        if (g !== this.generation) return;
        this.apply(c);
        this.dialog.set('');
        const said = centreCommandCopy(kind, receipt, c, wasShared, this.canShare());
        this.toasts.success(said.toast);
        this.notice.set(said.notice);
        if (this.id !== c.id) await this.router.navigate(['/sakuna/centre-profiles/profile', c.id], { replaceUrl: true });
      } catch (e) {
        if (g === this.generation) {
          this.toasts.success(centreCommandCopy(kind, receipt, null, wasShared, this.canShare()).toast);
          this.record.set(null);
          this.notice.set('Command recorded; current profile could not be loaded. Read the saved result before another action.');
        }
        throw e;
      }
    });
  }
  save() {
    if (!this.canEdit()) return;
    const c = this.record(),
      profile = structuredClone(this.draft());
    if (!c && this.id !== 'new') return;
    this.write('save', profile, (key, guard) =>
      c ? this.api.edit(c.id, profile, key, guard) : this.api.create(profile, key.client_uuid, guard),
    );
  }
  share() {
    const c = this.record();
    if (!c || !this.canShare() || this.dirty() || !this.attested()) return;
    const a = { attested: true as const, evidence: this.shareEvidence(), checked_at: this.checked(), expires_at: this.expires() };
    this.write('share', a, (key, guard) => this.api.share(c.id, key, a, guard));
  }
  withdraw() {
    const c = this.record();
    if (!c || !this.canShare() || this.dirty()) return;
    this.write('withdraw', {}, (key, guard) => this.api.withdraw(c.id, key, guard));
  }
  compare() {
    const id = this.record()?.id ?? this.receipt()?.entity_id ?? this.id;
    if (!id || id === 'new') return;
    void this.run(async (g) => {
      const c = await this.api.get(id, this.controller?.signal);
      if (g === this.generation) this.latest.set(c);
    });
  }
  adoptLatest() {
    const c = this.latest();
    if (c) {
      this.apply(c);
      this.notice.set('Latest saved profile loaded; your input was discarded and nothing was saved.');
      if (this.id !== c.id) void this.router.navigate(['/sakuna/centre-profiles/profile', c.id], { replaceUrl: true });
    }
  }
  selectMap(id: string) {
    if (this.busy()) return;
    this.record.set(null);
    this.clearPublic();
    void this.run(async (g) => {
      const c = await this.api.get(id, this.controller?.signal);
      if (g !== this.generation) return;
      this.apply(c);
      // QA (10 Dec 2026): the location opens below the list; take the reader to it, or the click seems to do nothing.
      afterNextRender(() => document.getElementById('saved-location')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), {
        injector: this.injector,
      });
    });
  }
  refresh(more = false) {
    if (this.busy()) return;
    if (this.view === 'map') {
      this.record.set(null);
      this.clearPublic();
    }
    void this.run(async (g) => {
      const p = await this.api.list(more ? (this.next() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation) {
        this.rows.set(more ? [...this.rows(), ...p.items] : p.items);
        this.next.set(p.next_cursor);
      }
    });
  }
  loadHistory(more = false) {
    const id = this.record()?.id;
    if (!id || !this.can('View centre history')) return;
    void this.run(async (g) => {
      const p = await this.api.history(id, more ? (this.historyNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === this.record()?.id) {
        this.history.set(more ? [...this.history(), ...p.items] : p.items);
        this.historyNext.set(p.next_cursor);
      }
    });
  }
  previewPublic() {
    const id = this.record()?.id;
    if (!id) return;
    this.clearPublic();
    void this.run(async (g) => {
      try {
        const start = performance.now(),
          p = await this.api.publicDetail(id, this.controller?.signal);
        if (g !== this.generation) return;
        const remaining = centreLeaseRemaining(p, start, performance.now());
        if (!remaining) {
          this.publicNotice.set('Public profile expired or unavailable. Refresh to recheck.');
          return;
        }
        this.publicRecord.set(p);
        this.publicNotice.set('Fresh public profile.');
        this.leaseTimer = setTimeout(() => this.clearPublic(), remaining);
      } catch (e) {
        if (g === this.generation) {
          this.clearPublic();
          this.publicNotice.set('Public profile not available. No older or sample copy is shown instead.');
        }
        throw e;
      }
    });
  }
  barangayName(id: string) {
    return this.barangays().find((b) => b.id === id)?.name ?? 'Barangay unavailable';
  }
  json(value: unknown) {
    return JSON.stringify(value, null, 2);
  }

  // ── One center: Summary and History (owner-approved design, 15 Dec 2026) ──
  readonly dateOnly = (v: string | null | undefined) => (v ? fmtDate(v) : 'not recorded');
  brgyLong(id: string) {
    return this.barangays().find((b) => b.id === id)?.name ?? 'Barangay not recorded';
  }
  canOpenReadiness() {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'centre-readiness') && can(p, 'sakuna', 'Centre readiness', 'View');
  }
  canOpenSetup() {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'centre-configuration') && can(p, 'sakuna', 'Centre configuration', 'View');
  }
  closeDialog() {
    if (this.dialog() === 'profile' && this.record()) this.draft.set(structuredClone(this.record()!.state.profile));
    this.dialog.set('');
    this.error.set('');
  }
  dialogTitle() {
    const d = this.dialog();
    return d === 'share'
      ? 'Share with residents'
      : d === 'stop'
        ? 'Stop sharing?'
        : d === 'profile'
          ? 'Update profile'
          : d === 'setup'
            ? 'Update setup'
            : 'What residents see';
  }
  // Profile card
  readonly hasPoint = computed(() => {
    const p = this.record()?.state.profile;
    return !!p && mapPoint(p.latitude, p.longitude);
  });
  readonly mapTiles = computed(() => {
    const p = this.record()?.state.profile;
    return p && this.street() && this.hasPoint() ? viewportTiles({ lat: p.latitude!, lng: p.longitude! }, 15, { w: 640, h: 260 }) : [];
  });
  readonly mapsUrl = computed(() => {
    const p = this.record()?.state.profile;
    return p ? destinationUrl(p.latitude, p.longitude) : null;
  });
  setStreet(on: boolean) {
    this.street.set(on);
    savePref(this.streetKey(), on);
  }
  // Readiness card
  readonly readyCounts = computed<RTotals | null>(() => {
    const r = this.readiness();
    return r?.basis?.counts ?? r?.counter?.counts ?? null;
  });
  readonly readyCap = computed(() => {
    const m = this.readiness()?.declaration?.material;
    return m?.centre_limit ?? this.record()?.state.profile.reported_capacity ?? null;
  });
  readyOf() {
    const cap = this.readyCap(),
      k = this.readyCounts();
    if (!k) return '';
    return cap ? 'of ' + cap + ' places · ' + Math.round((k.present / cap) * 100) + '% used' : 'inside · capacity unknown';
  }
  freeOf(cap: number, k: RTotals) {
    return Math.max(0, cap - k.present - k.reserved);
  }
  pctOf(n: number) {
    const cap = this.readyCap();
    return cap ? Math.min(100, (n / cap) * 100) : 0;
  }
  readyUpdated() {
    const at = this.readiness()?.counter?.updated_at;
    return at ? 'Updated ' + this.when(at) + ', from check-ins and check-outs' : 'Counts follow check-ins and check-outs';
  }
  readonly readyRooms = computed(() => {
    const r = this.readiness();
    if (!r?.basis) return [];
    const counts = new Map((r.basis.counts.rooms ?? []).map((x) => [x.room_id, x])),
      limits = new Map((r.declaration?.material?.rooms ?? []).map((x) => [x.room_id, x.limit]));
    return r.basis.rooms.map((room) => {
      const k = counts.get(room.room_id),
        limit = limits.get(room.room_id) ?? null,
        present = k?.present ?? 0,
        held = k?.reserved ?? 0;
      return {
        id: room.room_id,
        name: room.name,
        present,
        limit,
        pct: limit ? Math.min(100, (present / limit) * 100) : 0,
        held: limit ? Math.min(100, (held / limit) * 100) : 0,
      };
    });
  });
  accessibleRooms() {
    const m = this.readiness()?.declaration?.material;
    const names = (m?.rooms ?? [])
      .filter((x) => x.accessible === 'yes')
      .map((x) => this.readyRooms().find((r) => r.id === x.room_id)?.name ?? '');
    const list = names.filter(Boolean);
    if (!list.length) return '';
    return (list.length === 1 ? list[0] : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]) + ' accessible';
  }
  readonly needs = computed(() => {
    const people = this.readiness()?.basis?.present;
    if (!people?.length) return null;
    const n = (k: 'mobility' | 'medical' | 'assisted') => people.filter((p) => p[k] === 'required').length;
    return { mobility: n('mobility'), medical: n('medical'), assisted: n('assisted') };
  });
  readyMissing() {
    if (!this.canOpenReadiness()) return 'People inside are counted under Center readiness, which your access does not include.';
    if (this.readinessError()) return this.readinessError();
    return this.readiness() ? 'No one is counted here yet: counts start once readiness is approved and families check in.' : 'Loading…';
  }
  decisionText() {
    const d = this.readiness()?.declaration;
    if (!this.readiness()) return '';
    if (!d) return 'Room limits and needs not sent for approval yet';
    if (d.state === 'approved') return 'Room limits and needs approved ' + this.dateOnly(d.decision?.recorded_at);
    if (d.state === 'submitted') return 'Sent for approval ' + this.dateOnly(d.submission?.recorded_at);
    if (d.state === 'changes_requested') return 'Changes asked ' + this.dateOnly(d.decision?.recorded_at);
    return 'Draft saved, not sent for approval';
  }
  // Setup card
  readonly setupDone = computed(() => setupParts(this.setupView()).filter(Boolean).length);
  setupLine() {
    if (!this.setupKnown()) return '';
    return this.setupDone() === 5 ? 'Setup saved' : 'Setup ' + this.setupDone() + ' of 5';
  }
  readonly setupRows = computed(() => {
    const v = this.setupView(),
      done = setupParts(v);
    const ev = (k: string) => (v?.evidence ?? []).filter((e) => e.kind === k && !e.withdrawn);
    const note = (k: string): string => {
      if (!v) return 'Not saved';
      if (k === 'rooms') {
        const r = v.inventory.rooms.length,
          z = v.inventory.zones.length;
        return r ? r + (r === 1 ? ' room' : ' rooms') + ' · ' + z + (z === 1 ? ' zone' : ' zones') : 'Not saved';
      }
      if (k === 'policy') return v.policy ? 'Saved' : 'Not saved';
      const list = ev(k);
      if (!list.length) return 'Not saved';
      const from = list.map((e) => e.private?.effective).find(Boolean);
      return k === 'capacity' && from ? 'From ' + this.dateOnly(from) : list.length + (list.length === 1 ? ' saved' : ' saved');
    };
    return SETUP.map(([key, label], i) => ({ key, label, n: i + 1, done: done[i], note: note(key) }));
  });
  approvalNote() {
    const reasons = this.setupView()?.approval.reasons ?? ['approver_policy_unset', 'source_authority_unverified'];
    const who = reasons.includes('approver_policy_unset') || reasons.includes('approval_policy_unset'),
      source = reasons.includes('source_authority_unverified');
    const why =
      who && source
        ? 'who may approve isn’t set and the source isn’t verified'
        : who
          ? 'who may approve isn’t set'
          : source
            ? 'the source isn’t verified'
            : 'approval isn’t set up';
    return 'No center can be approved yet: ' + why + '. The parts you save are still kept.';
  }
  setupMissing() {
    if (!this.canOpenSetup()) return 'The setup is kept under Center configuration, which your access does not include.';
    return this.setupError() || 'Loading…';
  }
  // Services card
  serviceWord(v: ReportedServiceStatus) {
    return v === 'available' ? 'Available' : v === 'unavailable' ? 'Unavailable' : 'Not confirmed';
  }
  serviceTone(v: ReportedServiceStatus) {
    return v === 'available' ? 'green' : v === 'unavailable' ? 'rose' : 'slate';
  }
  // History: the profile, readiness and setup changes in one table, newest first.
  openHistory() {
    this.part.set('history');
    const id = this.record()?.id;
    if (!id || this.historyBusy()) return;
    const g = this.generation,
      signal = this.controller?.signal;
    if (this.can('View centre history') && !this.history().length) this.loadHistory();
    this.historyBusy.set(true);
    const jobs: Promise<unknown>[] = [];
    if (this.readiness()?.capabilities.view_history)
      jobs.push(this.readinessApi.history(id, undefined, signal).then((p) => g === this.generation && this.rHistory.set(p.items)));
    const cfg = this.setupView()?.id;
    if (cfg) jobs.push(this.configApi.history(cfg, undefined, signal).then((p) => g === this.generation && this.oHistory.set(p.items)));
    void Promise.allSettled(jobs).then(() => g === this.generation && this.historyBusy.set(false));
  }
  readonly histRows = computed(() =>
    [
      ...this.history().map((h) => ({
        id: 'p' + h.id,
        at: h.created_at,
        what: PROFILE_ACTIONS[h.action] ?? this.w(h.action),
        part: 'Profile',
      })),
      ...this.rHistory().map((h) => ({ id: 'r' + h.id, at: h.recorded_at, what: readinessActionLabel(h.action), part: 'Readiness' })),
      ...this.oHistory().map((h) => ({ id: 'o' + h.id, at: h.recorded_at, what: this.w(h.action), part: 'Setup' })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  );
}
