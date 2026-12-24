import { completePoint, destinationUrl, mapPoint, nearMilagros, projectPoint, relativePoint, viewportTiles } from './centre-map';
describe('S05 geographic map semantics', () => {
  it('keeps zero coordinates valid and missing/invalid pairs unavailable', () => {
    expect(completePoint(0, 0)).toBe(true);
    expect(completePoint(null, 0)).toBe(false);
    expect(completePoint(0, null)).toBe(false);
    expect(completePoint(NaN, 0)).toBe(false);
    expect(completePoint(91, 0)).toBe(false);
    expect(completePoint(0, 181)).toBe(false);
    expect(destinationUrl(null, 0)).toBeNull();
  });
  it('projects origin correctly and wraps short dateline distances without clamping polar points', () => {
    expect(projectPoint(0, 0, 2)).toEqual({ x: 512, y: 512 });
    expect(relativePoint(0, 0, { lat: 0, lng: 0 }, 13)).toEqual({ x: 384, y: 256 });
    expect(relativePoint(0, -179.99, { lat: 0, lng: 179.99 }, 4).x).toBeLessThan(400);
    expect(mapPoint(90, 0)).toBe(false);
    expect(mapPoint(85, 0)).toBe(true);
  });
  it('requests only bounded intersecting viewport tiles using HTTPS and valid wrapped indices', () => {
    for (const centre of [
      { lat: 0, lng: 0 },
      { lat: 80, lng: 179.99 },
    ]) {
      const tiles = viewportTiles(centre, 13);
      expect(tiles.length).toBeLessThanOrEqual(12);
      expect(tiles.length).toBeGreaterThan(0);
      for (const tile of tiles) {
        expect(tile.x).toBeLessThan(768);
        expect(tile.x + 256).toBeGreaterThan(0);
        expect(tile.y).toBeLessThan(512);
        expect(tile.y + 256).toBeGreaterThan(0);
        expect(tile.url).toMatch(/^https:\/\/tile.openstreetmap.org\/13\/\d+\/\d+\.png$/);
      }
    }
  });
  it('constructs exact destination parameters without geocoding or route/safety assumptions', () => {
    const map = new URL(destinationUrl(0, 0)!),
      directions = new URL(destinationUrl(-1.25, 123.5, true)!);
    expect(map.searchParams.get('query')).toBe('0,0');
    expect(directions.searchParams.get('destination')).toBe('-1.25,123.5');
    expect(directions.searchParams.has('origin')).toBe(false);
  });
  it('J5 (edge check, 25 Dec 2026): tells a point in or around Milagros from one in another place', () => {
    expect(nearMilagros(12.2191, 123.5089)).toBe(true);
    // Masbate City, next door: still on the map.
    expect(nearMilagros(12.3686, 123.6417)).toBe(true);
    // Manila, Cebu City, latitude and longitude the wrong way round, and no position at all (0, 0).
    expect(nearMilagros(14.5995, 120.9842)).toBe(false);
    expect(nearMilagros(10.3157, 123.8854)).toBe(false);
    expect(nearMilagros(123.4875, 12.1967)).toBe(false);
    expect(nearMilagros(0, 0)).toBe(false);
  });
});
