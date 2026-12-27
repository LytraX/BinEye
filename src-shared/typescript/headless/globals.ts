/** What our code takes from a browser and the program's engine lacks; imported before any of it */
import { setHostSha256 } from '../format/bitsmixer/sha256';
import { installIntl } from './intl';
import { HostTextDecoder, HostTextEncoder } from './text-codec';
import { HostURL } from './url';

Object.assign(globalThis, { TextDecoder: HostTextDecoder, TextEncoder: HostTextEncoder });
globalThis.URL ??= HostURL as unknown as typeof URL;
installIntl();
setHostSha256(bytes => bineyeHost.sha256(bytes.buffer, bytes.byteOffset, bytes.byteLength));

// Only the ids of new documents, sheets and chains ask for random values: they need to differ, not
// to be secret, so the engine's clock-seeded Math.random is enough
globalThis.crypto ??= {
  getRandomValues<T extends ArrayBufferView | null>(array: T): T {
    if (array) {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return array;
  },
} as Crypto;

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
