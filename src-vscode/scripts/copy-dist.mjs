import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pathExistsSync, removeSync, copySync } from 'fs-extra/esm';

const __dirname = dirname(fileURLToPath(import.meta.url));

const distSrc = join(__dirname, '..', '..', 'dist');
const distDest = join(__dirname, '..', 'dist');

if (pathExistsSync(distDest)) {
  removeSync(distDest);
}

copySync(distSrc, distDest);

console.log('✅ Copied dist folder to extension');
