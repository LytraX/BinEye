/** The app's texts for the program: i18next with the app's own options, without React */
import i18n from 'i18next';
import type { PluralKey, TranslationKey } from '@i18n';
import { i18nOptions } from '@i18n/options';

// The program has no timer, so nothing may wait for one
void i18n.init({ ...i18nOptions, initAsync: false });

/** `app`: BinEye's own server (`BinEye --mcp`); `files`: `bineye-cli mcp` */
export type McpServerKind = 'app' | 'files';

/**
 * Whom the program speaks to: a person at a command line, or an agent through one of the MCP
 * servers. One program is one of them, so a server switches it at start
 */
let server: McpServerKind | null = null;

export function speakToAgents(kind: McpServerKind | null): void {
  server = kind;
}

export const speaksToAgents = (): boolean => server !== null;
/** Whether it is the app's own server, where an open document is called by its id too */
export const isAppServer = (): boolean => server === 'app';

/**
 * The command line's sentences that name its options have their own for an agent, under `mcp.cli`,
 * and those that the app's server says otherwise are under `mcp.app.cli`
 */
const FOR_AGENTS = /^cli\./;
const OWN: Record<McpServerKind, readonly string[]> = {
  files: ['mcp.'],
  app: ['mcp.app.', 'mcp.'],
};

/** A sentence of the app's or the program's own */
export function say(key: TranslationKey | PluralKey, values?: Record<string, unknown>): string {
  const options = { program: i18n.t('cli.program'), ...values };
  const own =
    server && FOR_AGENTS.test(key)
      ? OWN[server].map(prefix => prefix + key).find(one => i18n.exists(one, options))
      : undefined;
  return i18n.t((own ?? key) as TranslationKey, options);
}

/** `API_KEY`, `API_KEY and SALT`, `API_KEY, SALT and PEPPER` */
export function listWords(words: readonly string[]): string {
  const [last = '', ...before] = [...words].reverse();
  const list = before.reverse().join(say('ui.ports.comma'));
  return list ? say('ui.ports.and', { list, last }) : last;
}

/** Whether the texts have a sentence for a key that comes from elsewhere */
export function hasText(key: string): key is TranslationKey {
  return i18n.exists(key);
}
