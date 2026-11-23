const MERCATOR_LIMIT = 85.05112878;
export const MAP_WIDTH = 768,
  MAP_HEIGHT = 512;
export function completePoint(lat: number | null, lng: number | null): lat is number {
  return lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
export function projectPoint(lat: number, lng: number, zoom: number) {
  const n = 256 * 2 ** zoom,
    r = (lat * Math.PI) / 180;
  return { x: ((lng + 180) / 360) * n, y: ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n };
}
export function mapPoint(lat: number | null, lng: number | null) {
  return completePoint(lat, lng) && Math.abs(lat!) <= MERCATOR_LIMIT;
}
export function relativePoint(lat: number, lng: number, centre: { lat: number; lng: number }, zoom: number) {
  const p = projectPoint(lat, lng, zoom),
    c = projectPoint(centre.lat, centre.lng, zoom),
    world = 256 * 2 ** zoom;
  let dx = p.x - c.x;
  if (dx > world / 2) dx -= world;
  else if (dx < -world / 2) dx += world;
  return { x: MAP_WIDTH / 2 + dx, y: MAP_HEIGHT / 2 + p.y - c.y };
}
export function viewportTiles(centre: { lat: number; lng: number }, zoom: number) {
  const c = projectPoint(centre.lat, centre.lng, zoom),
    left = c.x - MAP_WIDTH / 2,
    top = c.y - MAP_HEIGHT / 2,
    n = 2 ** zoom,
    tiles: { key: string; url: string; x: number; y: number }[] = [];
  for (let x = Math.floor(left / 256); x <= Math.floor((left + MAP_WIDTH - 1) / 256); x++)
    for (let y = Math.floor(top / 256); y <= Math.floor((top + MAP_HEIGHT - 1) / 256); y++) {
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
export function destinationUrl(lat: number | null, lng: number | null, directions = false) {
  if (!completePoint(lat, lng)) return null;
  return (
    'https://www.google.com/maps/' +
    (directions ? 'dir' : 'search') +
    '/?' +
    new URLSearchParams({ api: '1', [directions ? 'destination' : 'query']: lat + ',' + lng }).toString()
  );
}
