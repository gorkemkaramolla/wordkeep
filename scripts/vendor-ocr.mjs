// Copies the OCR engine (Tesseract.js, its WASM core and the English model) into
// extension/vendor/tesseract/. MV3 forbids remotely hosted code, so the engine ships inside
// the extension. Runs on `pnpm install`; the copied files are not committed.
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const OUT = new URL('../extension/vendor/tesseract/', import.meta.url).pathname;
const tess = dirname(require.resolve('tesseract.js/package.json'));
// the core version tesseract.js itself depends on, not whatever is hoisted
const core = dirname(createRequire(join(tess, 'package.json')).resolve('tesseract.js-core/package.json'));
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'));

mkdirSync(OUT, { recursive: true });
for (const [from, name] of [
  [join(tess, 'dist/tesseract.min.js'), 'tesseract.min.js'],
  [join(tess, 'dist/worker.min.js'), 'worker.min.js'],
  // full core with SIMD (every MV3 Chrome has WASM SIMD): LSTM reads, legacy detects the script
  [join(core, 'tesseract-core-simd.wasm.js'), 'tesseract-core-simd.wasm.js'],
  [join(eng, '4.0.0_best_int/eng.traineddata.gz'), 'eng.traineddata.gz'],
  // Apache-2.0 asks for the licence text to travel with the engine
  [join(tess, 'LICENSE.md'), 'LICENSE-tesseract.md'],
]) copyFileSync(from, join(OUT, name));
console.log('[vendor-ocr] copied Tesseract into', OUT);
