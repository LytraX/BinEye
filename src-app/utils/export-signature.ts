/**
 * What a file BinEye exports says about where it comes from. Only exported files carry it: a value
 * another node reads, a copy, and bytes saved as they are stay without it, so a release never
 * changes them.
 */
import i18n from 'i18next';
import pkg from '@root/package.json';
import type { Tool } from '@shared/domain/tools';

export const BINEYE_URL = 'https://bineye.lytrax.io';

export interface ExportSignature {
  /** For the file's metadata: the app, its version and the tool, `BinEye 4.2.0 (BitsMixer)` */
  generator: string;
  /** For the line the reader sees, `Made with BinEye BitsMixer`: the words, then the linked name */
  madeWith: string;
  name: string;
  url: string;
}

export function exportSignature(tool: Tool): ExportSignature {
  const toolName = i18n.t(`tools.${tool}.name`);
  return {
    generator: `${pkg.displayName} ${pkg.version} (${toolName})`,
    madeWith: i18n.t('ui.madeWith'),
    name: `${pkg.displayName} ${toolName}`,
    url: BINEYE_URL,
  };
}
