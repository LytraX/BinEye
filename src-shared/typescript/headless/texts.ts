/** The app's texts for the program: i18next with the app's own options, without React */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import { i18nOptions } from '@i18n/options';

// The program has no timer, so nothing may wait for one
void i18n.init({ ...i18nOptions, initAsync: false });

/** A text with a form for one and another for more, by its name without them */
type PluralKey = TranslationKey extends infer Key
  ? Key extends `${infer Name}_other`
    ? Name
    : never
  : never;

/**
 * Whom the program speaks to: a person at a command line, or an agent through the MCP server. One
 * program is one or the other, so the server switches it at start
 */
let toAgents = false;

export function speakToAgents(): void {
  toAgents = true;
}

export const speaksToAgents = (): boolean => toAgents;

/** The command line's sentences that name its options have their own for an agent, under `mcp.cli` */
const FOR_AGENTS = /^cli\./;

/** A sentence of the app's or the program's own */
export function say(key: TranslationKey | PluralKey, values?: Record<string, unknown>): string {
  const options = { program: i18n.t('cli.program'), ...values };
  const own = toAgents && FOR_AGENTS.test(key) ? `mcp.${key}` : null;
  const used = own !== null && i18n.exists(own, options) ? own : key;
  return i18n.t(used as TranslationKey, options);
}

/** Whether the texts have a sentence for a key that comes from elsewhere */
export function hasText(key: string): key is TranslationKey {
  return i18n.exists(key);
}
