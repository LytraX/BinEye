const { fileURLToPath } = require('node:url');
const path = require('node:path');
const fs = require('fs-extra');

// const dirname = path.dirname(fileURLToPath(import.meta.url))

const distSrc = path.join(__dirname, '..', '..', 'dist');
const distDest = path.join(__dirname, '..', 'dist');

// Remove old dist if exists
if (fs.existsSync(distDest)) {
    fs.removeSync(distDest);
}

// Copy dist folder
fs.copySync(distSrc, distDest);

console.log('✓ Copied dist folder to extension');
