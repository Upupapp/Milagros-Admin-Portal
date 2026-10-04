import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ContentImages, aspectProblem, cropBox, imageOf, photoOf, pictureChanged, readImage, withImage, IMAGE_FIELD } from './content-image';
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
    const x = { id: 'w', status: 'Live', live: { photo_file_id: 'a' }, draft: { photo_file_id: 'b' }, photo: { live: { file_id: 'a', url: '/api/v1/public-files/a', expires_at: null }, draft: { file_id: 'b', url: 'https://x/s/b', expires_at: '2026-10-04T13:00:00Z' } } };
    expect(imageOf(x, 'live')).toBe('/api/v1/public-files/a');
    expect(photoOf(x)).toEqual({ fileId: 'b', url: 'https://x/s/b', expiresAt: '2026-10-04T13:00:00Z' });
    expect(pictureChanged(x)).toBe(true);
    expect(photoOf({ id: 'n', live: {}, photo: { live: null, draft: null } })).toBeNull();
    expect(AREAS['welcome'].image!.purpose).toBe('welcome_screen');
    expect(AREAS['banners'].image!.purpose).toBe('banner');
    expect(AREAS['posters'].image!.purpose).toBe('poster');
  });

  it('puts server-built picture links on the configured API origin', () => {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://portal.test/api/v1' } }] });
    const images = TestBed.inject(ContentImages);
    expect(images.resolve('/api/v1/public-files/a')).toBe('http://portal.test/api/v1/public-files/a');
    expect(images.resolve('http://127.0.0.1:3100/api/v1/files/b/raw?exp=1&sig=x')).toBe('http://portal.test/api/v1/files/b/raw?exp=1&sig=x');
    expect(images.resolve('https://cdn.example/c.jpg')).toBe('https://cdn.example/c.jpg');
  });

  it('works out the centred crop for each app shape (v1.1.4), leaving pictures that fit alone', () => {
    expect(cropBox(1200, 675, 16 / 9)).toBeNull();
    expect(cropBox(1200, 900, 16 / 9)).toEqual({ x: 0, y: 112, w: 1200, h: 675 });
    expect(cropBox(1200, 1200, 3 / 4)).toEqual({ x: 150, y: 0, w: 900, h: 1200 });
    expect(cropBox(900, 1200, 3 / 4)).toBeNull();
    expect(cropBox(1080, 1920, 9 / 19.5)).toEqual({ x: 97, y: 0, w: 886, h: 1920 });
    expect(cropBox(554, 1200, 9 / 19.5)).toBeNull(); // within 1%
    expect(cropBox(0, 10, 1)).toBeNull();
  });

  it('words a 422 IMAGE_ASPECT_RATIO from its details', () => {
    const spec = { ratio: '3 / 4', purpose: 'poster' as const, guidance: '', shape: 3 / 4, shapeName: 'an upright 3:4 poster', ratioLabel: '3:4' };
    expect(aspectProblem({ expected: '3:4', actual_ratio: 0.5, width: 600, height: 1200 }, spec)).toBe('The server did not take this picture: it must be 3:4 (an upright 3:4 poster), and this one is 1:2.00 (600 × 1200 px). Crop it to 3:4 and upload it again.');
    expect(aspectProblem(undefined, spec)).toContain('must be 3:4');
  });
});
