import { Injectable } from '@angular/core';

/** Local decoding only. Decoded text is untrusted input, never an identity assertion. */
@Injectable({ providedIn: 'root' })
export class QrReader {
  async camera(video: HTMLVideoElement, onText: (text: string) => void): Promise<() => void> {
    const { BrowserQRCodeReader } = await import('@zxing/browser');
    const controls = await new BrowserQRCodeReader().decodeFromVideoElement(video, (result) => {
      if (result) onText(result.getText());
    });
    return () => controls.stop();
  }
  async image(file: File): Promise<string> {
    const { BrowserQRCodeReader } = await import('@zxing/browser');
    const url = URL.createObjectURL(file);
    try {
      return (await new BrowserQRCodeReader().decodeFromImageUrl(url)).getText();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
