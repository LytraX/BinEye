/**
 * The documentation's panel in VS Code (docs/en/architecture/HOST.md, "The documentation's panel"):
 * what its webview is told in its HTML, and the messages between the extension, the panel and the
 * editors, which ask for a page. A message neither side knows is left alone, as the editors do.
 */
import { isPlainObject } from '../utils/object';
import { isTool, type Tool } from '../domain/tools';
import { HELP_ROOT } from './address';

/** The panel's page, where an editor's webview names its tool (`<meta name="bineye-tool">`) */
export const DOCS_PAGE = 'documentation';

/** What a BinEye webview shows: a tool's editor, or the documentation */
export type WebviewPage = Tool | typeof DOCS_PAGE;

/** The meta tag with the address the panel opens at; without one it opens where it was */
export const DOCS_ADDRESS_META = 'bineye-docs-address';

/** webview → extension */
export type DocsRequest =
  /** An editor: the documentation at a page */
  | { type: 'bineye.docs.open'; address: string }
  /**
   * The panel shows a page: at its start, from when it takes messages, and after each move.
   * Whether it has pages to go back and forward to
   */
  | { type: 'bineye.docs.place'; back: boolean; forward: boolean }
  /** The panel: an example in an untitled document of its tool, whose text is `text` */
  | { type: 'bineye.docs.example'; tool: Tool; text: string }
  /** The panel: BinEye's settings */
  | { type: 'bineye.docs.settings' }
  /** The panel: a part of it didn't load, so all of it again */
  | { type: 'bineye.docs.reload' };

/** extension → panel */
export type DocsCommand =
  | { type: 'bineye.docs.show'; address: string }
  /** Back (-1) or forward (1) in the pages the panel showed */
  | { type: 'bineye.docs.go'; delta: -1 | 1 };

/** An address the panel can show: the documentation's, and the app's own pages beside it */
export const isHelpAddress = (value: unknown): value is string =>
  typeof value === 'string' && (value === HELP_ROOT || value.startsWith(`${HELP_ROOT}/`));

export function parseDocsRequest(message: unknown): DocsRequest | null {
  if (!isPlainObject(message)) return null;
  switch (message.type) {
    case 'bineye.docs.open': {
      const { type, address } = message;
      return isHelpAddress(address) ? { type, address } : null;
    }
    case 'bineye.docs.place': {
      const { type, back, forward } = message;
      return { type, back: back === true, forward: forward === true };
    }
    case 'bineye.docs.example': {
      const { type, tool, text } = message;
      return isTool(tool) && typeof text === 'string' ? { type, tool, text } : null;
    }
    case 'bineye.docs.settings':
    case 'bineye.docs.reload':
      return { type: message.type };
    default:
      return null;
  }
}

export function parseDocsCommand(message: unknown): DocsCommand | null {
  if (!isPlainObject(message)) return null;
  const { type, address, delta } = message;
  if (type === 'bineye.docs.show') return isHelpAddress(address) ? { type, address } : null;
  if (type === 'bineye.docs.go') return delta === -1 || delta === 1 ? { type, delta } : null;
  return null;
}
