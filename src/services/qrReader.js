import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasm from 'zxing-wasm/reader/zxing_reader.wasm?url';

// Serve the reader from this deployment. Camera frames never leave the device.
prepareZXingModule({ overrides: { locateFile: () => wasm } });

export async function readQr(frame) {
  const results = await readBarcodes(frame, {
    formats: ['QRCode'], tryHarder: true, tryInvert: true, tryRotate: true,
    tryDownscale: true, tryDenoise: true, maxNumberOfSymbols: 4
  });
  return results.map(result => result.text);
}
