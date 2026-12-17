/** What our code takes from a browser and the program's engine lacks; imported before any of it */
import { installIntl } from './intl';
import { HostTextDecoder, HostTextEncoder } from './text-codec';

Object.assign(globalThis, { TextDecoder: HostTextDecoder, TextEncoder: HostTextEncoder });
installIntl();

// A diagnostic of a library or of the app's code, beside the program's own messages
const note = (...parts: unknown[]) =>
  bineyeHost.write('stderr', `${parts.map(part => String(part)).join(' ')}\n`);
const silent = () => undefined;
globalThis.console ??= {
  log: silent,
  info: silent,
  debug: silent,
  warn: note,
  error: note,
} as unknown as Console;
