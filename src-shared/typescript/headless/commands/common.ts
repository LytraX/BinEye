/** What the commands that open a document share */
import { baseName } from '../../utils/path';
import type { OpenDocument } from '../document';
import { withDocumentText } from '../document-error';
import { DocumentError, printJson } from '../output';
import { print, tell } from '../print';
import { say } from '../texts';
import type { ArgumentSpec, OptionSpec } from './command';
import { openInEnvironments } from './environments';
import { EXIT } from './exit-codes';

export const DOCUMENT: ArgumentSpec = {
  name: 'document',
  value: 'cli.commands.arguments.document.value',
  help: 'cli.commands.arguments.document.help',
};

/** The choices are each command's own */
export const FORMAT: OptionSpec = {
  name: 'format',
  value: 'cli.options.format.value',
  help: 'cli.options.format.help',
};

/**
 * The document, with these environments in use; or the exit code, once it's said why it can't be
 * read, as JSON where that's asked for
 */
export function openedOr(
  path: string,
  json: boolean,
  environments: readonly string[] = []
): OpenDocument | number {
  try {
    return openInEnvironments(path, environments);
  } catch (thrown) {
    if (!(thrown instanceof DocumentError)) throw thrown;
    const document = baseName(path);
    const error = withDocumentText(thrown.error);
    if (json) print(`${printJson({ version: 1, document, ok: false, error })}\n`);
    else {
      // A file's own errors have its path in them
      const text = error.key.startsWith('cli.file.') ? error.text : `“${document}”: ${error.text}`;
      tell(say('cli.usage.error', { text }));
    }
    return EXIT.unreadable;
  }
}
