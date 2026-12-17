// The repository's folder, and what its packages say of themselves. Dependency-free: CMake runs
// scripts that import it with plain Node, before any npm install.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The package.json of a folder of the repository (`src-vscode`, `node_modules/x`); the root's without one */
export function readPackage(folder = '') {
  const text = fs.readFileSync(path.join(REPO, folder, 'package.json'), 'utf8');
  // Some published packages start theirs with a byte order mark, which JSON.parse refuses
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}
