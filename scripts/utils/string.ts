import { createHash } from 'crypto';
import path from 'path';

const root = path.resolve(__dirname, '../..');

/**
 * The id prefix of an inlined SVG (SVGO prefixIds): unique per file, and the same in every build,
 * so an unchanged app builds to the same bundle (a random prefix made every deploy a new version)
 */
export const svgIdPrefix = (_node: unknown, info?: { path?: string }) =>
  createHash('sha1')
    .update(info?.path ? path.relative(root, info.path).split(path.sep).join('/') : '')
    .digest('hex')
    .slice(0, 6);
