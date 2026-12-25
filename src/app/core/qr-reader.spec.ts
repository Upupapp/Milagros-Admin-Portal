import { QRCodeDecoderErrorCorrectionLevel, QRCodeEncoder } from '@zxing/library';
import { QrReader, sizesToTry } from './qr-reader';

interface Picture {
  w: number;
  h: number;
  light: Uint8ClampedArray;
}
/** Made-up family codes, 6 points a square. On a phone's screen the library misses each of them at the picture's own size. */
const READ_AT_HALF = 'MLG-EVAC-FAMILY1:d0360fe8-6094-47c5-8bcc-aae0a234f016';
const READ_AT_A_QUARTER = 'MLG-EVAC-FAMILY1:41a1e14e-9df8-4d66-86d1-9b0e732cb00c';
const WIDTH = 270;

/** A sharp picture: the code alone, or a phone's screen with a line of words above the code. No text: a screen without a code. */
function pictureOf(text: string, screen: boolean): Picture {
  const code = QRCodeEncoder.encode(text || READ_AT_HALF, QRCodeDecoderErrorCorrectionLevel.Q).getMatrix(),
    side = code.getWidth() * 6,
    w = side + 48,
    h = screen ? Math.round(1.6 * w) : w,
    light = new Uint8ClampedArray(w * h).fill(255);
  if (text)
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) if (code.get(Math.floor(x / 6), Math.floor(y / 6))) light[(h - w + 24 + y) * w + 24 + x] = 0;
  if (screen) for (let y = 40; y < 52; y++) for (let x = 20; x < w - 20; x++) if (x % 9 < 5) light[y * w + x] = 40;
  return { w, h, light };
}
/** The picture at another size, as a browser draws it: every point between its four neighbours. */
function copyOf(p: Picture, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const px = Math.min(p.w - 1.001, Math.max(0, ((x + 0.5) * p.w) / w - 0.5)),
        py = Math.min(p.h - 1.001, Math.max(0, ((y + 0.5) * p.h) / h - 0.5)),
        i = Math.floor(py) * p.w + Math.floor(px),
        a = px % 1,
        b = py % 1;
      out[y * w + x] = (p.light[i] * (1 - a) + p.light[i + 1] * a) * (1 - b) + (p.light[i + p.w] * (1 - a) + p.light[i + p.w + 1] * a) * b;
    }
  return out;
}

/** The library itself reads here; only the browser's picture and canvas, which the test page doesn't have, are stood in for. */
function open(picture: Picture | null, widest = Infinity) {
  const widths: number[] = [];
  let light: Uint8ClampedArray = new Uint8ClampedArray();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: '',
      fillRect: () => {},
      drawImage: (_picture: unknown, _x: number, _y: number, w: number, h: number) => {
        widths.push(w);
        light = copyOf(picture!, w, h);
      },
      getImageData: (_x: number, _y: number, w: number) => {
        if (w > widest) throw new RangeError('Out of memory');
        const data = new Uint8ClampedArray(light.length * 4).fill(255);
        light.forEach((v, i) => data.fill(v, i * 4, i * 4 + 3));
        return { data };
      },
    }),
  };
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = picture?.w ?? 0;
      naturalHeight = picture?.h ?? 0;
      set src(_url: string) {
        queueMicrotask(() => (picture ? this.onload : this.onerror)?.());
      }
    },
  );
  vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
  return { widths, canvas, read: () => new QrReader().image(new File(['x'], 'qr.png', { type: 'image/png' })) };
}

describe('Reading a QR from a picture', () => {
  const real = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
  beforeEach(() => {
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:http://localhost/synthetic'), revokeObjectURL: vi.fn() });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.assign(URL, real);
  });

  it('a sharp screenshot that gives nothing at its own size is read at half of it, and no further copy is drawn', async () => {
    const x = open(pictureOf(READ_AT_HALF, true));
    expect(await x.read()).toBe(READ_AT_HALF);
    expect(x.widths).toEqual([WIDTH, WIDTH / 2]);
  });

  it('or at a quarter', async () => {
    const x = open(pictureOf(READ_AT_A_QUARTER, true));
    expect(await x.read()).toBe(READ_AT_A_QUARTER);
    expect(x.widths).toEqual([WIDTH, WIDTH / 2, 68]);
  });

  it('a picture of the code and nothing else is read at its own size', async () => {
    const x = open(pictureOf(READ_AT_HALF, false));
    expect(await x.read()).toBe(READ_AT_HALF);
    expect(x.widths).toEqual([WIDTH]);
  });

  it('a picture without a code is tried at every size, then it says so and gives the memory back', async () => {
    const x = open(pictureOf('', true));
    await expect(x.read()).rejects.toBeTruthy();
    expect(x.widths).toEqual([WIDTH, WIDTH / 2, 68, 203, 351]);
    expect([x.canvas.width, x.canvas.height]).toEqual([0, 0]);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:http://localhost/synthetic');
  });

  it('a picture too large for this device at its own size is still read smaller', async () => {
    const x = open(pictureOf(READ_AT_HALF, true), 200);
    expect(await x.read()).toBe(READ_AT_HALF);
    expect(x.widths).toEqual([WIDTH, WIDTH / 2]);
  });

  it('a file that is not a picture is said at once, not after ten seconds', async () => {
    const x = open(null);
    await expect(x.read()).rejects.toBeTruthy();
    expect(x.widths).toEqual([]);
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  });

  it('no copy of a phone’s 12-megapixel photo is larger than 3000 points, and none is drawn twice', () => {
    expect(sizesToTry(1600)).toEqual([1, 0.5, 0.25, 0.75, 1.3]);
    expect(sizesToTry(4000)).toEqual([1, 0.5, 0.25, 0.75]);
    expect(sizesToTry(8000)).toEqual([1, 0.375, 0.25]);
  });
});
