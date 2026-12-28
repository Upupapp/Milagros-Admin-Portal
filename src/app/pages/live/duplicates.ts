import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, Person, can, canOpenSub } from '../../core/access';
import { keepSearch } from '../../core/list-search';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { ResidentsApi, DuplicatePair as StaffDuplicate, fieldLabel, humanDates } from '../../core/residents-api';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { ConfirmDialog, CursorPager, FIELD_STYLES } from './live-bits';
import { SPLIT_STYLES } from './split-styles';
import { Toasts } from '../../core/toast';
import { fmtDate, manilaDay } from '../../core/dates';
import { WhoCanRound } from '../../core/who-can';
import { WhoCanNote } from './who-can';

type Decision = 'same' | 'different' | 'reopen';
interface Pending {
  schema: 1;
  id: string;
  version: number;
  action: Decision;
}
/** The matcher's rules and details (Milagros-Backend duplicates/matcher.ts) in plain words. */
const MATCH_RULES: Readonly<Record<string, string>> = {
  name_birthdate_barangay: 'Same name, date of birth and barangay',
  mobile: 'Same mobile number',
  email: 'Same email',
  name_birthdate: 'Same name and date of birth',
};
const MATCH_FIELDS: Readonly<Record<string, string>> = {
  name: 'name',
  birthdate: 'date of birth',
  barangay: 'barangay',
  mobile: 'mobile number',
  email: 'email',
};
/** "a", "a and b", "a, b and c". */
function andList(words: string[]) {
  return words.length > 1 ? words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1] : (words[0] ?? '');
}
/**
 * Where the matcher found the pair (Milagros-Backend duplicates/matcher.ts `detected_by`: when an account registers, or
 * the nightly scan over every account), in plain words. E2E round 9 (11 Dec 2026): the panel read "found by Register".
 */
const FOUND_BY: Readonly<Record<string, string>> = {
  register: 'Found at sign-up',
  scan: 'Found in the nightly check',
};
/** How a pair was found, in plain words; a source this portal does not know yet reads as the duplicate check. */
export function foundWords(source: string | null | undefined): string {
  return FOUND_BY[(source ?? '').trim().toLowerCase()] ?? 'Found by the duplicate check';
}
/** A masked value ("09XX XXX 1234") shows only part of the detail, so two equal masks do not prove the details match. */
const MASKED = /XX|\*\*|••/;
/** The server's match field for a detail it sends masked. */
const MASKED_FIELD: Readonly<Record<string, string>> = { Mobile: 'mobile', Email: 'email' };
/**
 * A detail of an account as the two accounts are compared now: spaces and case ignored, a date or date and time as its
 * Manila calendar day; '' when it is not recorded.
 */
export function detailKey(value: string | null | undefined): string {
  const v = (value ?? '').trim().replace(/\s+/g, ' ');
  if (!v || v.toLowerCase() === 'not recorded') return '';
  return manilaDay(v) || v.toLowerCase();
}

export function validDuplicatePending(v: unknown): v is Pending {
  if (!v || typeof v !== 'object') return false;
  const p = v as Pending;
  return (
    p.schema === 1 &&
    typeof p.id === 'string' &&
    !!p.id &&
    p.id.length <= 200 &&
    Number.isInteger(p.version) &&
    p.version > 0 &&
    ['same', 'different', 'reopen'].includes(p.action) &&
    Object.keys(p).sort().join(',') === 'action,id,schema,version'
  );
}

@Component({
  selector: 'app-live-duplicates',
  imports: [DidNote, PageFrame, ConfirmDialog, CursorPager, RouterLink, Icon, WhoCanNote],
  templateUrl: './duplicates.html',
  styles: [
    FIELD_STYLES,
    SPLIT_STYLES,
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .lhead .search{flex-basis:100%}
    .sides{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:var(--s-3)}
    .side{display:flex;flex-direction:column;gap:var(--s-1);border:1px solid var(--line);border-radius:var(--r-md);padding:var(--s-3);min-width:0;background:var(--brand-50)}.side.second{background:var(--gold-50)}
    .side h3{margin:0;color:var(--muted);font-size:var(--fs-xs);font-weight:400}.side strong{font-size:var(--fs-md);font-weight:600}.side p{margin:0;font-size:var(--fs-xs)}.side .btn{align-self:flex-start;margin-top:auto}
    .side dl{display:flex;flex-direction:column;gap:var(--s-1);margin:0}.side dl div{display:flex;justify-content:space-between;gap:var(--s-2);font-size:var(--fs-xs)}.side dt{color:var(--muted)}.side dd{margin:0;text-align:right}
    .score{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-2);font-size:var(--fs-xs)}
    .changed{margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--gold-50);color:var(--gold-800);font-size:var(--fs-sm)}
    .part{display:flex;flex-direction:column;gap:var(--s-1);padding-top:var(--s-3);border-top:1px solid var(--line)}.part h3{margin:0;font-size:var(--fs-sm);font-weight:600}.part p{margin:0}
    .field{display:flex;flex-direction:column;gap:var(--s-1)}textarea{box-sizing:border-box;max-width:100%;width:100%;min-height:90px}.match{color:var(--green)}
    p,dd,dt,li,span,h2,h3,button{overflow-wrap:anywhere}p{text-wrap:pretty}.history{margin:0;padding-left:var(--s-4);font-size:var(--fs-sm)}`,
  ],
})
export class LiveDuplicates {
  /** QA9-02: the match rule key in plain words. */
  protected readonly w = plainKey;
  /** A match rule in plain words (the matcher's rules, Milagros-Backend duplicates/matcher.ts); others as plain keys. */
  ruleWords(rule: string) {
    return MATCH_RULES[rule] ?? plainKey(rule);
  }
  /** The matched details in plain words: "name, date of birth and barangay". */
  fieldWords(fields: string[]) {
    return andList(fields.map((f) => MATCH_FIELDS[f] ?? fieldLabel(plainKey(f)).toLowerCase()));
  }
  /**
   * Both accounts of a pair by name, for its card and the panel heading (E2E 11 Dec 2026: the heading named only the
   * first account): "A and B", or "A (both accounts)" when the two names are the same.
   */
  pairNames(p: StaffDuplicate) {
    const names = p.sides.map((s) => (s.name || '').trim()).filter(Boolean);
    return names.length > 1 && names.every((n) => n === names[0]) ? names[0] + ' (both accounts)' : andList(names);
  }
  /**
   * E2E 11 Dec 2026: the server compared the two accounts as they are now and no rule matches them any more
   * (`details_changed` with `match_now` null). The card and the panel then say "No longer matches" instead of the flagged
   * score and its bar; the flagged rule stays in the panel, and staff still decide.
   */
  noLongerMatches(p: StaffDuplicate) {
    return !!p.details_changed && !p.match_now;
  }
  readonly foundWords = foundWords;
  /** The first account's own answer in the app (26 Dec 2026: the page showed the bare word "confirmed"). */
  answerWords(p: StaffDuplicate): string {
    const answer = {
      confirmed: '“Yes, this is me”: the second account is theirs too.',
      reported: '“No, this is not me”: the second account is not theirs.',
    };
    if (!p.citizen_response) return 'No answer yet.';
    return answer[p.citizen_response as keyof typeof answer] ?? plainKey(p.citizen_response);
  }
  /**
   * E2E round 9 (11 Dec 2026): "(matches)" stayed beside both dates of birth of a pair that no longer matches, read from the
   * server's `same` list. A detail now reads "(matches)" only when every account has it recorded and the same now (the
   * same calendar day for a date). A masked detail also needs the server's current match to name it.
   */
  sameNow(p: StaffDuplicate, field: readonly [string, string]): boolean {
    const key = detailKey(field[1]);
    if (!key || p.sides.length < 2) return false;
    const same = p.sides.every((s) => s.fields.some((f) => f[0] === field[0] && detailKey(f[1]) === key));
    if (!same || !MASKED.test(field[1])) return same;
    const now = p.details_changed ? p.match_now : (p.match_now ?? p.match);
    return !!now && now.fields.includes(MASKED_FIELD[field[0]] ?? '');
  }
  readonly fieldLabel = fieldLabel;
  readonly human = humanDates;
  readonly date = fmtDate;
  readonly api = inject(ResidentsApi);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  /** Refresh reads the names of who can do what again too. */
  protected readonly round = inject(WhoCanRound);
  private readonly config = inject(API_CONFIG);
  private requested = inject(ActivatedRoute).snapshot.queryParamMap.get('open');
  private previousPerson: Person | null = null;
  private previousActor: Person | null = null;
  readonly tab = tabByKey('residents')!;
  readonly allowed = computed(() => !!this.access.signedIn() && canOpenSub(this.access.current(), 'residents', 'duplicate-accounts'));
  readonly canRegistry = computed(() => this.allowed() && canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  readonly canVerify = computed(() => this.allowed() && can(this.access.current(), 'residents', 'Duplicate accounts', 'Verify'));
  readonly status = signal('open');
  /** Open, Settled and All, as the segmented control on the list's top row. */
  readonly views = [
    { key: 'open', label: 'Open' },
    { key: 'settled', label: 'Settled' },
    { key: 'all', label: 'All' },
  ];
  readonly countText = computed(() => {
    const t = this.total() ?? 0,
      s = this.status();
    return t + (s === 'all' ? '' : ' ' + s) + (t === 1 ? ' pair' : ' pairs');
  });
  /** The pair shown in the panel (or being read into it): its card is marked current. */
  readonly selected = signal<string | null>(null);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  readonly typed = signal('');
  readonly query = signal('');
  readonly page = signal(0);
  private cursors: (string | null)[] = [null];
  private timer: ReturnType<typeof setTimeout> | undefined;
  readonly items = signal<StaffDuplicate[]>([]);
  readonly total = signal<number | null>(null);
  readonly next = signal<string | null>(null);
  readonly detail = signal<StaffDuplicate | null>(null);
  readonly loading = signal(false);
  readonly reading = signal(false);
  readonly writing = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly denied = signal(false);
  readonly asking = signal<Decision | null>(null);
  readonly reason = signal('');
  readonly pending = signal<Pending | null>(null);
  readonly storageError = signal(false);
  readonly changedAfterPending = computed(() => {
    const p = this.pending(),
      d = this.detail();
    return !!p && !!d && d.id === p.id && d.version !== p.version;
  });
  readonly mayAct = computed(
    () => this.canVerify() && !this.writing() && !this.reading() && !this.pending() && !this.storageError() && !this.denied(),
  );
  private epoch = 0;
  private listSeq = 0;
  private detailSeq = 0;
  private abort: AbortController | null = null;
  private storageKey = '';
  constructor() {
    keepSearch('duplicates', this.query, (words) => this.find(words));
    effect(() => {
      const actor = this.access.signedIn(),
        person = this.access.current();
      this.status();
      this.query();
      this.access.scopeFilter();
      const allowed = this.allowed();
      untracked(() => {
        if (this.previousPerson !== person || this.previousActor !== actor) {
          // The page's first person keeps the search they came back to.
          if (this.previousPerson) this.find('');
          this.previousPerson = person;
          this.previousActor = actor;
        }
        this.reset();
        this.storageKey =
          'milagros.duplicate.pending.v1:' +
          encodeURIComponent(this.config.baseUrl ?? '') +
          ':' +
          encodeURIComponent(actor?.id ?? '') +
          ':' +
          encodeURIComponent(person.id);
        if (allowed) {
          this.loadPending();
          void this.loadList();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.reset();
    });
  }
  private reset() {
    this.epoch++;
    this.listSeq++;
    this.detailSeq++;
    this.abort?.abort();
    this.abort = new AbortController();
    this.items.set([]);
    this.total.set(null);
    this.next.set(null);
    this.page.set(0);
    this.cursors = [null];
    this.detail.set(null);
    this.selected.set(null);
    this.asking.set(null);
    this.reason.set('');
    this.loading.set(false);
    this.reading.set(false);
    this.writing.set(false);
    this.error.set('');
    this.notice.set('');
    this.denied.set(false);
    this.pending.set(null);
    this.storageError.set(false);
  }
  private loadPending() {
    try {
      const raw = sessionStorage.getItem(this.storageKey);
      if (!raw) return;
      const p: unknown = JSON.parse(raw);
      if (validDuplicatePending(p)) this.pending.set(p);
      else this.storageError.set(true);
    } catch {
      this.storageError.set(true);
    }
  }
  private retain(p: Pending): boolean {
    try {
      if (sessionStorage.getItem(this.storageKey) !== null) throw new Error('An earlier operation is retained');
      sessionStorage.setItem(this.storageKey, JSON.stringify(p));
      if (sessionStorage.getItem(this.storageKey) !== JSON.stringify(p)) throw new Error('Storage verification failed');
      this.pending.set(p);
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('The action was not sent because this browser could not keep track of it.');
      return false;
    }
  }
  private clearPending(): boolean {
    try {
      sessionStorage.removeItem(this.storageKey);
      if (sessionStorage.getItem(this.storageKey) !== null) throw new Error('Storage unavailable');
      this.pending.set(null);
      return true;
    } catch {
      this.storageError.set(true);
      return false;
    }
  }
  private failure(e: unknown) {
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.epoch++;
      this.listSeq++;
      this.detailSeq++;
      this.abort?.abort();
      this.abort = new AbortController();
      this.loading.set(false);
      this.reading.set(false);
      this.writing.set(false);
      this.denied.set(true);
      this.items.set([]);
      this.total.set(null);
      this.next.set(null);
      this.detail.set(null);
      this.selected.set(null);
      this.asking.set(null);
    } else this.error.set(describeError(e));
  }
  type(value: string) {
    this.typed.set(value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(value.trim()), 300);
  }
  private find(words: string) {
    clearTimeout(this.timer);
    this.typed.set(words);
    this.query.set(words);
  }
  async loadList(more = false, previous = false) {
    if (!this.allowed() || this.writing()) return;
    const epoch = this.epoch,
      seq = ++this.listSeq,
      cursor = more ? this.next() : previous ? (this.cursors[this.page() - 1] ?? null) : null,
      owner = this.access.current(),
      actor = this.access.signedIn();
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    if ((more && !cursor) || (previous && this.page() === 0)) return;
    const index = more ? this.page() + 1 : previous ? this.page() - 1 : 0;
    this.items.set([]);
    this.total.set(null);
    this.next.set(null);
    this.detail.set(null);
    this.selected.set(null);
    this.asking.set(null);
    this.detailSeq++;
    this.loading.set(true);
    this.error.set('');
    this.denied.set(false);
    try {
      const page = await this.api.duplicates(
        {
          status: this.status() === 'all' ? undefined : this.status(),
          barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
          q: this.query() || undefined,
          cursor,
          limit: 10,
        },
        this.abort?.signal,
      );
      if (!current() || seq !== this.listSeq) return;
      this.items.set(page.items);
      this.page.set(index);
      if (index === 0) this.cursors = [null];
      this.cursors[index] = cursor;
      this.total.set(typeof page.total === 'number' ? page.total : null);
      this.next.set(page.next_cursor ?? null);
      if (index === 0 && this.requested && !this.pending()) {
        const id = this.requested;
        this.requested = null;
        await this.readDetail(id);
      } else if (page.items.length && !this.pending()) void this.readDetail(page.items[0].id, false); // the first card is selected
    } catch (e) {
      if (current() && seq === this.listSeq) {
        this.items.set([]);
        this.total.set(null);
        this.next.set(null);
        this.failure(e);
      }
    } finally {
      if (epoch === this.epoch && seq === this.listSeq) this.loading.set(false);
    }
  }
  async readDetail(id: string, clearMessages = true) {
    if (!this.allowed() || this.writing()) return;
    const epoch = this.epoch,
      seq = ++this.detailSeq,
      owner = this.access.current(),
      actor = this.access.signedIn();
    const current = () => epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    this.detail.set(null);
    this.selected.set(id);
    this.asking.set(null);
    this.reason.set('');
    this.reading.set(true);
    if (clearMessages) {
      this.error.set('');
      this.notice.set('');
    }
    try {
      const d = await this.api.duplicate(id, this.abort?.signal);
      if (current() && seq === this.detailSeq) this.detail.set(d);
    } catch (e) {
      if (current() && seq === this.detailSeq) this.failure(e);
    } finally {
      if (epoch === this.epoch && seq === this.detailSeq) this.reading.set(false);
    }
  }
  /** A card was chosen: its pair opens in the panel (scrolled into view when the panel sits above the list). */
  async select(id: string) {
    await this.readDetail(id);
    const el = this.panel()?.nativeElement;
    if (el && typeof matchMedia === 'function' && matchMedia('(max-width: 1000px)').matches) el.scrollIntoView?.({ block: 'start' });
  }
  /** The match bar's width: the server's score, kept between 0 and 100. */
  scoreWidth(score: number) {
    return Math.max(0, Math.min(100, Number(score) || 0));
  }
  /** Cancel or Escape on the question: a typed reason is not thrown away without asking. */
  closeAsk() {
    if (!this.reason().trim() || confirm('Close and discard what you typed?')) this.asking.set(null);
  }
  prepare(action: Decision) {
    const d = this.detail();
    if (!d || !this.mayAct() || (action === 'reopen' ? !d.can_reopen || d.status !== 'settled' : d.status !== 'open')) return;
    this.asking.set(action);
    this.reason.set('');
    this.notice.set('');
    this.error.set('');
  }
  async submit() {
    const d = this.detail(),
      action = this.asking(),
      reason = this.reason().trim();
    if (!d || !action || !this.mayAct() || (action === 'reopen' && (!d.can_reopen || reason.length < 10 || reason.length > 500))) return;
    const epoch = this.epoch,
      owner = this.access.current(),
      actor = this.access.signedIn();
    const currentContext = () =>
      epoch === this.epoch && owner === this.access.current() && actor === this.access.signedIn() && this.allowed();
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const current = await this.api.duplicate(d.id, this.abort?.signal);
      if (!currentContext()) return;
      if (!this.canVerify()) {
        this.detail.set(null);
        return;
      }
      if (current.version !== d.version || current.status !== d.status || (action === 'reopen' && !current.can_reopen)) {
        this.detail.set(current);
        this.asking.set(null);
        this.notice.set('The record changed. No action was sent. Review the current record before deciding.');
        return;
      }
      const marker: Pending = { schema: 1, id: d.id, version: d.version, action };
      if (!this.retain(marker)) return;
      const receipt =
        action === 'reopen'
          ? await this.api.reopen(d.id, reason, currentContext)
          : await this.api.resolve(d.id, action, d.version, false, currentContext);
      if (!currentContext()) return;
      this.asking.set(null);
      this.reason.set('');
      this.toasts.success(
        action === 'same' ? 'Marked as the same person.' : action === 'different' ? 'Marked as different people.' : 'Pair reopened.',
      );
      if (!this.clearPending()) {
        this.detail.set(null);
        this.notice.set('A saved response was received. Read current state before any further action.');
        return;
      }
      this.detail.set(null);
      try {
        const latest = await this.api.duplicate(receipt.id, this.abort?.signal);
        if (!currentContext()) return;
        this.detail.set(latest);
        try {
          const list = await this.api.duplicates(
            {
              status: this.status() === 'all' ? undefined : this.status(),
              barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
              q: this.query() || undefined,
              cursor: null,
              limit: 10,
            },
            this.abort?.signal,
          );
          if (!currentContext()) return;
          this.items.set(list.items);
          this.total.set(typeof list.total === 'number' ? list.total : null);
          this.next.set(list.next_cursor ?? null);
          this.page.set(0);
          this.cursors = [null];
        } catch (e) {
          if (currentContext()) this.failure(e);
        }
        if (!currentContext()) return;
        this.notice.set('Saved. The record and its history below are up to date.');
      } catch (e) {
        if (currentContext()) {
          this.failure(e);
          this.notice.set('Saved, but the record could not be read again. Nothing was sent twice.');
        }
      }
    } catch (e) {
      if (!currentContext()) return;
      this.asking.set(null);
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        this.clearPending();
        this.failure(e);
        this.notice.set('The action was refused. Read the current record before deciding again.');
        this.detail.set(null);
      } else {
        this.detail.set(null);
        this.error.set(describeError(e));
        this.notice.set(
          this.pending()
            ? 'The result is uncertain. Read the current record; this action will not be repeated automatically.'
            : 'The current read failed. No action was sent.',
        );
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async readPending() {
    const p = this.pending();
    if (p) await this.readDetail(p.id);
  }
  acknowledgeCurrent() {
    if (!this.changedAfterPending() || this.reading() || this.writing()) return;
    if (this.clearPending())
      this.notice.set('Current-state review completed. This does not prove who caused the change. No action was repeated.');
  }
}
