import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import {
  ContentImages,
  aspectProblem,
  cropBox,
  imageOf,
  photoOf,
  pictureChanged,
  readImage,
  withImage,
  IMAGE_FIELD,
} from './content-image';
import { AREAS } from '../pages/live/content-areas';

describe('content image adapter', () => {
  it('reads an id, a URL or an object, from the draft or the live copy', () => {
    expect(readImage('f1')).toBe('f1');
    expect(readImage({ file_id: 'f2' })).toBe('f2');
    expect(readImage({ url: 'https://cdn.example/x.jpg', id: 'f3' })).toBe('https://cdn.example/x.jpg');
    expect(readImage(null)).toBeNull();
    const x = { id: 'b', live: { [IMAGE_FIELD]: 'old' }, draft: { [IMAGE_FIELD]: 'new' } };
    expect(imageOf(x, 'live')).toBe('old');
    expect(imageOf(x)).toBe('new');
    expect(pictureChanged(x)).toBe(true);
    expect(imageOf({ id: 'c', live: {} })).toBeNull(); // no field yet: the placeholder shows
    expect(withImage({ a: 1 }, 'f9')).toEqual({ a: 1, [IMAGE_FIELD]: 'f9' });
    expect(withImage({ a: 1 }, undefined)).toEqual({ a: 1 });
  });

  it('reads v1.1.3 photo urls first, and uploads welcome screens as welcome_screen', () => {
    const x = {
      id: 'w',
      status: 'Live',
      live: { photo_file_id: 'a' },
      draft: { photo_file_id: 'b' },
      photo: {
        live: { file_id: 'a', url: '/api/v1/public-files/a', expires_at: null },
        draft: { file_id: 'b', url: 'https://x/s/b', expires_at: '2026-10-04T13:00:00Z' },
      },
    };
    expect(imageOf(x, 'live')).toBe('/api/v1/public-files/a');
    expect(photoOf(x)).toEqual({ fileId: 'b', url: 'https://x/s/b', expiresAt: '2026-10-04T13:00:00Z' });
    expect(pictureChanged(x)).toBe(true);
    expect(photoOf({ id: 'n', live: {}, photo: { live: null, draft: null } })).toBeNull();
    expect(AREAS['welcome'].image!.purpose).toBe('welcome_screen');
    expect(AREAS['banners'].image!.purpose).toBe('banner');
    expect(AREAS['posters'].image!.purpose).toBe('poster');
  });

  it('uses signed links as the server built them when the API is on another site (v1.1.5)', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.milagros.test/api/v1' } }],
    });
    const images = TestBed.inject(ContentImages);
    expect(images.resolve('/api/v1/public-files/a')).toBe('https://api.milagros.test/api/v1/public-files/a');
    expect(images.resolve('https://api.milagros.test/api/v1/files/b/raw?exp=1&sig=x')).toBe(
      'https://api.milagros.test/api/v1/files/b/raw?exp=1&sig=x',
    );
    expect(images.resolve('https://cdn.example/c.jpg')).toBe('https://cdn.example/c.jpg');
  });

  it('keeps signed links on the portal origin when the API is proxied through it', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: location.origin + '/api/v1' } }],
    });
    const images = TestBed.inject(ContentImages);
    expect(images.resolve('http://127.0.0.1:3100/api/v1/files/b/raw?exp=1&sig=x')).toBe(
      location.origin + '/api/v1/files/b/raw?exp=1&sig=x',
    );
  });

  it('signs a new link once the cached one is past expires_at, or after forget()', async () => {
    let n = 0;
    const exp = [
      new Date(Date.now() + 10_000).toISOString(),
      new Date(Date.now() + 600_000).toISOString(),
      new Date(Date.now() + 600_000).toISOString(),
    ];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const i = n++;
      return new Response(JSON.stringify({ url: 'https://api.milagros.test/api/v1/files/f/raw?sig=' + i, expires_at: exp[i] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    TestBed.configureTestingModule({
      providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.milagros.test/api/v1' } }],
    });
    const images = TestBed.inject(ContentImages);
    expect(await images.url('f')).toContain('sig=0'); // expires within 30 s: not reused
    expect(await images.url('f')).toContain('sig=1');
    expect(await images.url('f')).toContain('sig=1'); // cached
    images.forget('f');
    expect(await images.url('f')).toContain('sig=2');
    for (const c of fetchSpy.mock.calls) expect((c[1] as RequestInit | undefined)?.credentials).not.toBe('include');
    fetchSpy.mockRestore();
  });

  it('works out the centered crop for each app shape (v1.1.4), leaving pictures that fit alone', () => {
    expect(cropBox(1200, 675, 16 / 9)).toBeNull();
    expect(cropBox(1200, 900, 16 / 9)).toEqual({ x: 0, y: 112, w: 1200, h: 675 });
    expect(cropBox(1200, 1200, 3 / 4)).toEqual({ x: 150, y: 0, w: 900, h: 1200 });
    expect(cropBox(900, 1200, 3 / 4)).toBeNull();
    expect(cropBox(1080, 1920, 9 / 19.5)).toEqual({ x: 97, y: 0, w: 886, h: 1920 });
    expect(cropBox(554, 1200, 9 / 19.5)).toBeNull(); // within 1%
    expect(cropBox(0, 10, 1)).toBeNull();
  });

  it('reads and writes an event picture on its flat image_file_id (Kim, 19 Nov 2026)', () => {
    const ev = AREAS['events'].image!;
    expect(ev).toEqual(expect.objectContaining({ purpose: 'post_media', field: 'image_file_id', shape: 16 / 9 }));
    const x = { id: 'e1', title: 'Fiesta', image_file_id: 'f7' };
    expect(imageOf(x, 'draft', ev.field)).toBe('f7');
    expect(imageOf(x, 'live', ev.field)).toBe('f7');
    expect(imageOf({ id: 'e2', image_file_id: null }, 'draft', ev.field)).toBeNull();
    expect(withImage({ title: 'Fiesta' }, 'f8', ev.field)).toEqual({ title: 'Fiesta', image_file_id: 'f8' });
    expect(withImage({ title: 'Fiesta' }, undefined, ev.field)).toEqual({ title: 'Fiesta' });
  });

  it('words a 422 IMAGE_ASPECT_RATIO from its details', () => {
    const spec = {
      ratio: '3 / 4',
      purpose: 'poster' as const,
      guidance: '',
      shape: 3 / 4,
      shapeName: 'an upright 3:4 poster',
      ratioLabel: '3:4',
    };
    expect(aspectProblem({ expected: '3:4', actual_ratio: 0.5, width: 600, height: 1200 }, spec)).toBe(
      'The server did not take this picture: it must be 3:4 (an upright 3:4 poster), and this one is 1:2.00 (600 × 1200 px). Crop it to 3:4 and upload it again.',
    );
    expect(aspectProblem(undefined, spec)).toContain('must be 3:4');
  });
});
