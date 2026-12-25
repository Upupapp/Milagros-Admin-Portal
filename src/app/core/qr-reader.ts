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
  async image(file: File): Promise<string> {
    const reader = await this.reader();
    const url = URL.createObjectURL(file);
    try {
      return (await reader.decodeFromImageUrl(url)).getText();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  /**
   * Owner, 14 Dec 2026: a QR must still scan from a screenshot, a photo of the screen or a printed copy. TRY_HARDER makes the
   * decoder search each image more thoroughly, which finds a small, blurred, tilted or low-contrast code that the quick pass
   * misses. @zxing/library is the decoder @zxing/browser is built on (its peer dependency), so this adds no package.
   */
  private async reader() {
    const [{ BrowserQRCodeReader }, { DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
    return new BrowserQRCodeReader(new Map([[DecodeHintType.TRY_HARDER, true]]));
  }
}
