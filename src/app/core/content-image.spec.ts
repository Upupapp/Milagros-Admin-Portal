import { imageOf, pictureChanged, readImage, withImage, IMAGE_FIELD } from './content-image';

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
});
