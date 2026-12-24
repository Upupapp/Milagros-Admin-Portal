import type { UrlMatchResult, UrlSegment } from '@angular/router';

/** The step addresses under a relief request; older links to each step keep working (redesign A, 16 Dec 2026). */
export const RELIEF_STEP_SEGMENTS = ['request', 'assessment', 'coverage', 'decision', 'physical'];

/**
 * Matches `sakuna/relief-and-logistics/needs`, `…/needs/:id` and `…/needs/:id/:step` as one route, so moving between a
 * request's steps keeps the same page (and its list of requests) instead of opening a new one. A step address the page
 * doesn't know still opens it (matrix G, 24 Dec 2026): the page says that step is not here and leads back to the request,
 * instead of the general "page doesn't exist".
 */
export function reliefNeedsMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  const p = segments.map((s) => s.path);
  if (p.length < 3 || p.length > 5 || p[0] !== 'sakuna' || p[1] !== 'relief-and-logistics' || p[2] !== 'needs') return null;
  if (p.length === 3) return { consumed: segments };
  if (p.length === 4) return { consumed: segments, posParams: { id: segments[3] } };
  return p.length === 5 ? { consumed: segments, posParams: { id: segments[3], step: segments[4] } } : null;
}
