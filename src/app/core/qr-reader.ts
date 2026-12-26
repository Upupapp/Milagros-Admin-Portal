import { Injectable } from '@angular/core';
import { isStaleBuildError } from './stale-build';

/**
 * What staff read when the part that reads codes, fetched with the first scan, didn't come (25 Dec 2026): neither the camera
 * nor the picture is at fault. `otherWay` is what the page offers besides scanning. '' for any other failure.
 */
export function scannerNotLoaded(error: unknown, otherWay = ''): string {
  if (!isStaleBuildError(error)) return '';
  return "The scanner couldn't load. " + (otherWay ? otherWay + ', or check' : 'Check') + ' your connection and reload the page.';
}

/** The other sizes at which a picture is read when its own size gives nothing: the quick ones first. */
const OTHER_SIZES = [0.5, 0.25, 0.75, 1.3];
/** None of those copies gets a side longer than this: a phone's photo has 12 million pixels. */
const LONGEST_COPY = 3000;

/** The sizes at which a picture is read, in this order: its own first, and no size twice. */
export function sizesToTry(longestSide: number): number[] {
  return [...new Set([1, ...OTHER_SIZES.map((size) => Math.min(size, LONGEST_COPY / longestSide))])];
}

function openPicture(url: string): Promise<HTMLImageElement> {
  return new Promise((done, failed) => {
    const picture = new Image();
    picture.onload = () => done(picture);
    picture.onerror = () => failed(new Error('The file is not a picture.'));
    picture.src = url;
  });
}

/** On white, because the edges of a see-through picture turn black in a smaller copy. */
function drawPicture(picture: HTMLImageElement, size: number, canvas: HTMLCanvasElement): HTMLCanvasElement {
  canvas.width = Math.round(picture.naturalWidth * size);
  canvas.height = Math.round(picture.naturalHeight * size);
  const paper = canvas.getContext('2d', { willReadFrequently: true });
  if (!paper) throw new Error('The picture could not be drawn.');
  paper.fillStyle = 'white';
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Local decoding only. Decoded text is untrusted input, never an identity assertion. */
@Injectable({ providedIn: 'root' })
export class QrReader {
  async camera(video: HTMLVideoElement, onText: (text: string) => void): Promise<() => void> {
    const controls = await (
      await this.reader()
    ).decodeFromVideoElement(video, (result) => {
      if (result) onText(result.getText());
    });
    return () => controls.stop();
  }
  /**
   * A picture gets more than one try before staff hear that it holds no QR (owner: a QR works from a screenshot and a print).
   * In a sharp screenshot a few squares inside the code can look like one of its three corners, and the library then looks in
   * the wrong place: 7 of 40 Resident IDs and 4 of 40 family codes gave nothing (25 Dec 2026). The same picture is read at
   * another size. The first hit ends it. The camera needs none of this: it sees a new picture many times a second.
   */
  async image(file: File): Promise<string> {
    const { BrowserQRCodeReader, DecodeHintType } = await this.library();
    const search = await this.reader(),
      codeOnly = new BrowserQRCodeReader(new Map([[DecodeHintType.PURE_BARCODE, true]]));
    const url = URL.createObjectURL(file);
    // One canvas for every try, emptied at the end: a phone's photo takes about 50 MB on it.
    const canvas = document.createElement('canvas');
    try {
      const picture = await openPicture(url);
      const read = (size: number): string => {
        const drawn = BrowserQRCodeReader.createBinaryBitmapFromCanvas(drawPicture(picture, size, canvas));
        try {
          return search.decodeBitmap(drawn).getText();
        } catch (error) {
          // A picture of the code and nothing else needs no search: once, at its own size.
          if (size !== 1) throw error;
          return codeOnly.decodeBitmap(drawn).getText();
        }
      };
      let missed: unknown;
      for (const size of sizesToTry(Math.max(picture.naturalWidth, picture.naturalHeight))) {
        try {
          return read(size);
        } catch (error) {
          missed ??= error;
        }
        // The page can answer between two tries, also on a slow phone.
        await new Promise((next) => setTimeout(next));
      }
      throw missed;
    } finally {
      canvas.width = canvas.height = 0;
      URL.revokeObjectURL(url);
    }
  }
  /**
   * Owner, 14 Dec 2026: a QR must still scan from a screenshot, a photo of the screen or a printed copy. TRY_HARDER makes the
   * decoder search each image more thoroughly, which finds a small, blurred, tilted or low-contrast code that the quick pass
   * misses. @zxing/library is the decoder @zxing/browser is built on (its peer dependency), so this adds no package.
   */
  private async reader() {
    const { BrowserQRCodeReader, DecodeHintType } = await this.library();
    return new BrowserQRCodeReader(new Map([[DecodeHintType.TRY_HARDER, true]]));
  }
  private async library() {
    const [{ BrowserQRCodeReader }, { DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
    return { BrowserQRCodeReader, DecodeHintType };
  }
}
