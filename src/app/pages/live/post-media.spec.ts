import { TestBed } from '@angular/core/testing';
import { ContentImages } from '../../core/content-image';
import { PostAttachment, PostMediaView } from './post-media';

const photo = (n: number): PostAttachment => ({ file_id: 'p' + n, type: 'image' });
const video: PostAttachment = { file_id: 'v1', type: 'video', name: 'clip.mp4' };
const paper: PostAttachment = { file_id: 'd1', type: 'document', name: 'paper.pdf', size: 2048 };

async function show(media: PostAttachment[]) {
  TestBed.configureTestingModule({
    providers: [{ provide: ContentImages, useValue: { url: (id: string) => Promise.resolve('blob:' + id), forget: () => undefined } }],
  });
  const f = TestBed.createComponent(PostMediaView);
  f.componentRef.setInput('media', media);
  const draw = async () => {
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
  };
  await draw();
  return { el: f.nativeElement as HTMLElement, draw };
}

describe('the photos and videos of a post (Kim, 27 Dec 2026)', () => {
  it.each([1, 2, 3, 4, 5])('%i photos are all shown', async (n) => {
    const { el } = await show(Array.from({ length: n }, (_, i) => photo(i)));
    expect(el.querySelectorAll('.mg.n' + n + ' .mt')).toHaveLength(n);
    expect(el.querySelector('.mmore')).toBeNull();
  });

  it('seven show five, "+2" on the last, and a video is a tile after the photos; the document stays a line', async () => {
    const { el } = await show([paper, video, ...Array.from({ length: 6 }, (_, i) => photo(i))]);
    expect(el.querySelectorAll('.mg.n5 .mt')).toHaveLength(5);
    expect(el.querySelector('.mmore')!.textContent).toBe('+2');
    expect(el.querySelectorAll('button.mt')[4].getAttribute('aria-label')).toBe('Open photo 5 of 7, and 2 more');
    expect(el.querySelectorAll('.doc')).toHaveLength(1);
  });

  it('a tile opens large, with arrows to the others; Escape closes it', async () => {
    const { el, draw } = await show([photo(1), photo(2), video]);
    el.querySelectorAll<HTMLButtonElement>('button.mt')[1].click();
    await draw();
    const box = () => el.querySelector<HTMLElement>('[role=dialog]');
    expect(box()!.textContent).toContain('Photo 2 of 3');
    expect(box()!.querySelector('img')!.getAttribute('src')).toBe('blob:p2');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await draw();
    expect(box()!.textContent).toContain('Video 3 of 3');
    expect(box()!.querySelector('video')).not.toBeNull();
    box()!.querySelector<HTMLButtonElement>('.next')!.click();
    await draw();
    expect(box()!.textContent).toContain('Photo 1 of 3');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await draw();
    expect(box()).toBeNull();
  });

  it('a post with only a video plays it in place', async () => {
    const { el } = await show([video]);
    expect(el.querySelector('video.solo')!.getAttribute('src')).toBe('blob:v1');
    expect(el.querySelector('.mg')).toBeNull();
  });
});
