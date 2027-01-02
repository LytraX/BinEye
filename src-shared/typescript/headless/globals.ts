/** What our code takes from a browser and the program's engine lacks; imported before any of it */
import { setHostSha256 } from '../format/bitsmixer/sha256';
import { installIntl } from './intl';
import { HostTextDecoder, HostTextEncoder } from './text-codec';
import { HostURL } from './url';

Object.assign(globalThis, { TextDecoder: HostTextDecoder, TextEncoder: HostTextEncoder });
globalThis.URL ??= HostURL as unknown as typeof URL;
installIntl();
setHostSha256(bytes => bineyeHost.sha256(bytes.buffer, bytes.byteOffset, bytes.byteLength));

// The seed of a node that makes passwords comes from here, so it's the system's chance: the
// script engine's Math.random starts from the clock
globalThis.crypto ??= {
  getRandomValues<T extends ArrayBufferView | null>(array: T): T {
    if (array?.byteLength) {
      const { buffer, byteOffset, byteLength } = array;
      bineyeHost.fillRandom(buffer, byteOffset, byteLength);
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
