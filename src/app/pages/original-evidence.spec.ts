import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { OriginalEvidencePage } from './original-evidence';
describe('original evidence private state and recovery storage', () => {
  afterEach(() => vi.restoreAllMocks());
  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [OriginalEvidencePage],
      providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ view: 'originals' })) } }],
    });
  });
  for (const [label, raw] of [
    ['invalid JSON', '{broken'],
    ['invalid shape', '{"kind":"upload","uuid":"untrusted"}'],
    ['null shape', 'null'],
  ])
    it('fails closed and preserves ' + label, () => {
      const key = 'milagros:synthetic-originals:v1:ordinary-recorder:local:centre-01';
      sessionStorage.setItem(key, raw);
      const f = TestBed.createComponent(OriginalEvidencePage);
      const c = f.componentInstance;
      c.choose();
      c.start();
      c.attach();
      f.detectChanges();
      expect(c.model.referenceUnavailable).toBe(true);
      expect(c.model.blocked).toBe(true);
      expect(c.model.pending).toBeNull();
      expect(sessionStorage.getItem(key)).toBe(raw);
      expect(f.nativeElement.textContent).toContain('Recovery reference unavailable or corrupt');
    });
  it('fails closed on getItem failure without deleting storage', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Unavailable');
    });
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const f = TestBed.createComponent(OriginalEvidencePage);
    f.detectChanges();
    expect(f.componentInstance.model.referenceUnavailable).toBe(true);
    expect(f.componentInstance.model.blocked).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    get.mockRestore();
  });
  it('write failure blocks new intents and can retain only the same in-memory UUID', () => {
    const f = TestBed.createComponent(OriginalEvidencePage);
    const c = f.componentInstance;
    c.choose();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Full');
    });
    c.start();
    const ref = structuredClone(c.model.pending);
    expect(ref).not.toBeNull();
    expect(c.model.referenceUnavailable).toBe(true);
    expect(c.model.stage).toBe('unknown');
    c.choose();
    c.start();
    c.attach();
    expect(c.model.pending).toEqual(ref);
    c.model.claim();
    expect(c.model.stage).toBe('unknown');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Recovery reference unavailable or corrupt');
    write.mockRestore();
    c.retryReference();
    expect(c.model.referenceUnavailable).toBe(false);
    expect(c.model.stage).toBe('unknown');
    expect(JSON.parse(sessionStorage.getItem(c.key)!)).toEqual(ref);
  });
  it('renders immutable unlink reason actor time and result versions then clears private event on revocation', () => {
    TestBed.overrideProvider(ActivatedRoute, { useValue: { paramMap: of(convertToParamMap({ view: 'history' })) } });
    const f = TestBed.createComponent(OriginalEvidencePage);
    const c = f.componentInstance;
    c.choose();
    c.start();
    c.model.claim();
    c.advance();
    c.validate();
    c.attach();
    c.model.confirmAttach();
    const original = structuredClone(c.model.historical);
    c.reason = 'SYNTHETIC exact private unlink reason';
    c.unlink();
    const event = c.model.unlinkEvents[0];
    expect(event.reason).toBe('SYNTHETIC exact private unlink reason');
    expect(event.actor).toBe('Sample evidence recorder');
    expect(event.at).toMatch(/^\d{4}-/);
    expect(event.configurationVersion).toBe(14);
    expect(event.evidenceVersion).toBe(4);
    expect(c.model.historical).toEqual(original);
    expect(c.model.receipt?.configurationVersion).toBe(13);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('SYNTHETIC exact private unlink reason');
    expect(f.nativeElement.textContent).toContain('Configuration v14 / evidence v4');
    c.context('revoked');
    f.detectChanges();
    expect(c.model.unlinkEvents).toEqual([]);
    expect(f.nativeElement.textContent).not.toContain('SYNTHETIC exact private unlink reason');
  });
  it('compiles coded screens and marks the prototype as synthetic', async () => {
    const f = TestBed.createComponent(OriginalEvidencePage);
    f.detectChanges();
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('Sample screen exercise');
    expect(f.nativeElement.querySelectorAll('nav a')).toHaveLength(6);
  });
  it('stores only UUID kind centre then restores no private metadata on reload', () => {
    const f = TestBed.createComponent(OriginalEvidencePage);
    const c = f.componentInstance;
    c.choose();
    c.start();
    const raw = sessionStorage.getItem(c.key)!;
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['centre', 'kind', 'uuid']);
    expect(raw).not.toContain('pdf');
    const other = TestBed.createComponent(OriginalEvidencePage).componentInstance;
    expect(other.model.stage).toBe('unknown');
    expect(other.model.original).toBeNull();
    expect(other.model.selected).toBeNull();
  });
  it('authority loss clears private forms and DOM while retaining minimal pending recovery', () => {
    const f = TestBed.createComponent(OriginalEvidencePage);
    const c = f.componentInstance;
    c.choose();
    c.start();
    c.model.claim();
    c.advance();
    c.validate();
    c.attach();
    c.model.confirmAttach();
    c.reason = 'Synthetic private reason';
    c.notice = 'Synthetic private filename';
    c.context('revoked');
    f.detectChanges();
    expect(c.reason).toBe('');
    expect(c.notice).toBe('');
    expect(c.expectedConfig).toBe(0);
    expect(c.model.original).toBeNull();
    expect(c.model.historical).toBeNull();
    expect(f.nativeElement.textContent).not.toContain('Synthetic-capacity-note.pdf');
    expect(f.nativeElement.textContent).toContain('Private details withheld');
  });
  it('destroy clears private original and history without deleting recovery reference', () => {
    const f = TestBed.createComponent(OriginalEvidencePage);
    const c = f.componentInstance;
    c.choose();
    c.start();
    const pending = sessionStorage.getItem(c.key);
    c.ngOnDestroy();
    expect(c.model.original).toBeNull();
    expect(sessionStorage.getItem(c.key)).toBe(pending);
  });
});
