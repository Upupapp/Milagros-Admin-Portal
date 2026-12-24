const MERCATOR_LIMIT = 85.05112878;
export const MAP_WIDTH = 768,
  MAP_HEIGHT = 512;
export function completePoint(lat: number | null, lng: number | null): lat is number {
  return lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
/** Milagros on the map: the view of the Google Maps link for "Milagros, Masbate" (15 Dec 2026). */
export const MILAGROS = { lat: 12.1967816, lng: 123.4875206 };
/** Every barangay of Milagros is well inside this, so a point past it is a slip or a report from another place. */
const MILAGROS_KM = 40;
/** Edge check J5 (25 Dec 2026): whether a point is in or around Milagros. One pin in Manila shrank everyone's shared map. */
export function nearMilagros(lat: number, lng: number): boolean {
  const km = 111.2,
    dy = (lat - MILAGROS.lat) * km,
    dx = (lng - MILAGROS.lng) * km * Math.cos((MILAGROS.lat * Math.PI) / 180);
  return Math.hypot(dx, dy) <= MILAGROS_KM;
}
export function projectPoint(lat: number, lng: number, zoom: number) {
  const n = 256 * 2 ** zoom,
    r = (lat * Math.PI) / 180;
  return { x: ((lng + 180) / 360) * n, y: ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n };
}
export function mapPoint(lat: number | null, lng: number | null) {
  return completePoint(lat, lng) && Math.abs(lat!) <= MERCATOR_LIMIT;
}
/** The point at web-map pixel (x, y) at this zoom: the inverse of `projectPoint`. */
export function unprojectPoint(x: number, y: number, zoom: number) {
  const n = 256 * 2 ** zoom;
  return { lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI, lng: (x / n) * 360 - 180 };
}
/** A viewport's size in pixels; the centre map's is MAP_WIDTH × MAP_HEIGHT. */
export interface MapSize {
  w: number;
  h: number;
}
const CENTRE_MAP: MapSize = { w: MAP_WIDTH, h: MAP_HEIGHT };
export function relativePoint(lat: number, lng: number, centre: { lat: number; lng: number }, zoom: number, size: MapSize = CENTRE_MAP) {
  const p = projectPoint(lat, lng, zoom),
    c = projectPoint(centre.lat, centre.lng, zoom),
    world = 256 * 2 ** zoom;
  let dx = p.x - c.x;
  if (dx > world / 2) dx -= world;
  else if (dx < -world / 2) dx += world;
  return { x: size.w / 2 + dx, y: size.h / 2 + p.y - c.y };
}
export function viewportTiles(centre: { lat: number; lng: number }, zoom: number, size: MapSize = CENTRE_MAP) {
  const c = projectPoint(centre.lat, centre.lng, zoom),
    left = c.x - size.w / 2,
    top = c.y - size.h / 2,
    n = 2 ** zoom,
    tiles: { key: string; url: string; x: number; y: number }[] = [];
  for (let x = Math.floor(left / 256); x <= Math.floor((left + size.w - 1) / 256); x++)
    for (let y = Math.floor(top / 256); y <= Math.floor((top + size.h - 1) / 256); y++) {
      if (y < 0 || y >= n) continue;
      const wrapped = ((x % n) + n) % n;
      tiles.push({
        key: `${zoom}/${x}/${y}`,
        url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${y}.png`,
        x: x * 256 - left,
        y: y * 256 - top,
      });
    }
  return tiles;
}
/**
 * The closest zoom (at most `maxZoom`) at which every point fits inside the viewport with `pad` pixels to spare, and the
 * centre of their bounds: the incident map frames its pins with it. Null when no point can be drawn.
 */
export function fitPoints(points: { lat: number; lng: number }[], size: MapSize, pad: number, maxZoom = 16) {
  const ok = points.filter((p) => mapPoint(p.lat, p.lng));
  if (!ok.length) return null;
  for (let zoom = maxZoom; zoom >= 2; zoom--) {
    const px = ok.map((p) => projectPoint(p.lat, p.lng, zoom));
    const xs = px.map((p) => p.x),
      ys = px.map((p) => p.y);
    const minX = Math.min(...xs),
      maxX = Math.max(...xs),
      minY = Math.min(...ys),
      maxY = Math.max(...ys);
    if ((maxX - minX <= size.w - 2 * pad && maxY - minY <= size.h - 2 * pad) || zoom === 2)
      return { zoom, centre: unprojectPoint((minX + maxX) / 2, (minY + maxY) / 2, zoom) };
  }
  return null;
}
export function destinationUrl(lat: number | null, lng: number | null, directions = false) {
  if (!completePoint(lat, lng)) return null;
  return (
    'https://www.google.com/maps/' +
    (directions ? 'dir' : 'search') +
    '/?' +
    new URLSearchParams({ api: '1', [directions ? 'destination' : 'query']: lat + ',' + lng }).toString()
  );
}
