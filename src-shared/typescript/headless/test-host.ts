/** The tests' stand-in for the program's C++ functions: files and node values are given as bytes */
import { TextDecoder, TextEncoder } from 'node:util';
import type { HeadlessHost } from './host';

const encoder = new TextEncoder();
const bufferOf = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer;

export type StandInValue = Uint8Array | { key: string; node?: string };

export interface StandIn {
  files?: Record<string, Uint8Array | string>;
  /** The manifest the engine finds in any document, or the container's error */
  manifest?: object | { reason: string };
  entries?: readonly string[];
  /** A node's output, by `node:port` */
  values?: Record<string, StandInValue>;
  /** A value's size is known only once a window asks past its start */
  sizeLater?: boolean;
}

export interface StandInLog {
  opened: string[];
  commands: Record<string, unknown>[];
  windows: { port: string; offset: number; length: number }[];
}

/** Puts the stand-in where the program puts its own; gives what the script asked of it */
export function installHost(given: StandIn): StandInLog {
  const log: StandInLog = { opened: [], commands: [], windows: [] };
  const files = new Map(
    Object.entries(given.files ?? {}).map(([path, content]) => [
      path,
      typeof content === 'string' ? encoder.encode(content) : content,
    ])
  );
  const host: HeadlessHost = {
    platform: 'posix',
    absolutePath: path => (path.startsWith('/') ? path : `/work/${path}`),
    openFile(path) {
      log.opened.push(path);
      const bytes = files.get(path);
      return bytes ? { file: path, size: bytes.length } : { error: 'missing' };
    },
    readFile: (file, offset, length) =>
      bufferOf((files.get(file) ?? new Uint8Array()).subarray(offset, offset + length)),
    command(json) {
      const command = JSON.parse(json) as Record<string, unknown>;
      log.commands.push(command);
      if (command.cmd !== 'docOpen') return JSON.stringify({ ok: true });
      const manifest = given.manifest ?? {};
      return JSON.stringify(
        'reason' in manifest
          ? { ok: false, error: { code: 'document', reason: manifest.reason } }
          : {
              ok: true,
              manifest: JSON.stringify(manifest),
              entries: (given.entries ?? []).map(name => ({ name })),
            }
      );
    },
    window(node, port, offset, length) {
      const id = `${node}:${port}`;
      log.windows.push({ port: id, offset, length });
      const value = given.values?.[id];
      if (!value) throw new Error(`the test gives ${id} no value`);
      if (!(value instanceof Uint8Array))
        return {
          reply: JSON.stringify({ ok: true, outcome: 'error', state: 'error', error: value }),
          bytes: new ArrayBuffer(0),
        };
      const size = given.sizeLater && offset < value.length ? -1 : value.length;
      return {
        reply: JSON.stringify({ ok: true, outcome: 'value', state: 'ready', size }),
        bytes: bufferOf(value.subarray(offset, offset + length)),
      };
    },
    encodeUtf8: text => bufferOf(encoder.encode(text)),
    decodeText(encoding, bytes, offset, length, fatal, keepBom) {
      const decoder = new TextDecoder(encoding, { fatal, ignoreBOM: keepBom });
      try {
        return decoder.decode(new Uint8Array(bytes as ArrayBuffer, offset, length));
      } catch {
        return null;
      }
    },
  };
  globalThis.bineyeHost = host;
  return log;
}
