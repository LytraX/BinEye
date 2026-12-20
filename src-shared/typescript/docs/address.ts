/**
 * The documentation's addresses, below `/help/<language>/`. A part never holds a dot: the desktop
 * app's server takes a path with one for a file, and answers "not found" when the page reloads.
 */
import type { Tool } from '../domain/tools';

/** The languages the documentation is in, the first one the language of who asks for none */
export const DOC_LANGUAGES = ['en'] as const;
export type DocLanguage = (typeof DOC_LANGUAGES)[number];

export const HELP_ROOT = '/help';

/** The install notes, by the last part of their address; each is docs/en/setup/<name>-install.md */
export const INSTALL_PAGES = ['windows', 'macos', 'linux', 'pwa', 'vscode', 'cli'] as const;
export type InstallPage = (typeof INSTALL_PAGES)[number];

/** The pages that aren't the documentation's and stay at `/help/<name>` */
export const APP_PAGES = ['whats-new', 'license', 'third-party'] as const;
export type AppPage = (typeof APP_PAGES)[number];

const isOneOf = <T extends string>(list: readonly T[], name: string): name is T =>
  (list as readonly string[]).includes(name);

export function docAddress(language: DocLanguage, ...parts: string[]): string {
  return [HELP_ROOT, language, ...parts].join('/') + (parts.length ? '' : '/');
}

export const appPageAddress = (page: AppPage) => `${HELP_ROOT}/${page}`;

export const installAddress = (language: DocLanguage, page?: InstallPage) =>
  docAddress(language, 'install', ...(page ? [page] : []));

export const guideAddress = (language: DocLanguage, section: string, guide?: string) =>
  docAddress(language, 'guides', section, ...(guide ? [guide] : []));

export const referenceAddress = (language: DocLanguage, tool: Tool, ...parts: string[]) =>
  docAddress(language, 'reference', tool, ...parts);

/** An op's page, by its folder: its id has dots */
export const opAddress = (language: DocLanguage, folder: string) =>
  referenceAddress(language, 'bitsmixer', 'ops', ...folder.split('/'));

export type HelpTarget =
  | { kind: 'app'; page: AppPage }
  /** An address the documentation is asked for by another name: the page's own */
  | { kind: 'moved'; address: string }
  | { kind: 'page'; language: DocLanguage; address: string };

/**
 * What an address under `/help` asks for. Its first part is a language, when BinEye has it; else it's
 * the name of a page from before the documentation had addresses of its own, which installed
 * versions and the stores still link (`/help/windows-install`)
 */
export function helpTarget(pathname: string): HelpTarget {
  const [, , first = '', ...rest] = pathname.replace(/\/+$/, '').split('/');
  const [language] = DOC_LANGUAGES;
  if (isOneOf(DOC_LANGUAGES, first))
    return { kind: 'page', language: first, address: docAddress(first, ...rest) };
  if (!first) return { kind: 'moved', address: docAddress(language) };
  const name = first.toLowerCase().replace(/-install$/, '');
  if (!rest.length) {
    if (isOneOf(APP_PAGES, name)) return { kind: 'app', page: name };
    if (isOneOf(INSTALL_PAGES, name))
      return { kind: 'moved', address: installAddress(language, name) };
  }
  return { kind: 'page', language, address: pathname };
}
