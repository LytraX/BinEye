// Which files a guide's picture is made of. Without a browser: the documentation's check reads it too

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../../utils/repo.mjs';

export const GUIDES = 'docs/en/guides';
const DOCUMENTS = 'scripts/docs/pictures';

/** The device scale of a guide's picture: it stays sharp when it's opened larger */
export const PICTURE_SCALE = 2;

/** The app's modes the pictures are taken in, the guides' own first */
export const MODES = ['dark'];

/** The file of a scene's picture in a mode, from the repository's folder */
export const pictureFile = (name, mode) =>
  `${GUIDES}/${name}${mode === MODES[0] ? '' : `.${mode}`}.png`;

/** A scene's document, as BinEye saved it: its name says which tool opens it */
export function documentFile(name) {
  const files = ['words', 'bitsmixer'].map(tool => `${DOCUMENTS}/${name}.${tool}.bineye`);
  return files.find(file => existsSync(join(REPO, file)));
}
