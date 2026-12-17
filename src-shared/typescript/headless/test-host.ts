/** The tests' stand-in for the program's C++ functions: files and node values are given as bytes */
import { TextDecoder, TextEncoder } from 'node:util';
import type { LinkPlatform, OpenFailure } from '../tools/bitsmixer/links/rules';
import type { HeadlessHost } from './host';

const encoder = new TextEncoder();
const bufferOf = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer;

export type StandInValue =
  | Uint8Array
  | { key: string; node?: string }
  /** It needs a page */
  | 'waiting'
  /** The engine refuses the window */
  | { refused: { code: string } };

export interface StandIn {
  /** A file's bytes, or why it can't be opened though it's there */
  files?: Record<string, Uint8Array | string | { error: OpenFailure }>;
  platform?: LinkPlatform;
  /** Links on disk, by their path: where each leads */
  leadsTo?: Record<string, string>;
  /** Windows' mapped network drives */
  remoteDrives?: string;
  /** The engine refuses each sheet that has this node */
  refuses?: { node: string; error: object };
  /** The manifest the engine finds in any document, or the container's error */
  manifest?: object | { reason: string };
  entries?: readonly string[];
  /** A node's output, by `node:port` */
  values?: Record<string, StandInValue>;
  /** The nodes that stopped at a limit */
  limits?: Record<string, { limit: string; value: string }>;
  /** A value's size is known only once a window asks past its start */
  sizeLater?: boolean;
  /** What is piped in */
  stdin?: string | Uint8Array;
  /** The reply to writing a whole value */
  writes?: object;
  /** The stream is a terminal */
  terminal?: boolean;
}

export interface StandInLog {
  opened: string[];
  commands: Record<string, unknown>[];
  windows: { port: string; offset: number; length: number }[];
  stdout: string;
  stderr: string;
  /** The output whose bytes were written to stdout */
  raw?: string;
  deadline?: number;
}

/** Puts the stand-in where the program puts its own; gives what the script asked of it */
export function installHost(given: StandIn): StandInLog {
  const log: StandInLog = { opened: [], commands: [], windows: [], stdout: '', stderr: '' };
  const files = new Map<string, Uint8Array | { error: OpenFailure }>(
    Object.entries(given.files ?? {}).map(([path, content]) => [
      path,
      typeof content === 'string' ? encoder.encode(content) : content,
    ])
  );
  const host: HeadlessHost = {
    platform: given.platform ?? 'posix',
    absolutePath: path => (/^\/|^[A-Z]:/.test(path) ? path : `/work/${path}`),
    realPath: path => given.leadsTo?.[path] ?? (files.has(path) ? path : null),
    remoteDrive: letter => (given.remoteDrives ?? '').includes(letter),
    openFile(path) {
      log.opened.push(path);
      const file = files.get(path);
      if (!file) return { error: 'missing' };
      return file instanceof Uint8Array ? { file: path, size: file.length } : file;
    },
    openStdin() {
      const { stdin } = given;
      if (stdin === undefined) return { error: 'denied' };
      const bytes = typeof stdin === 'string' ? encoder.encode(stdin) : stdin;
      files.set('stdin', bytes);
      return { file: 'stdin', size: bytes.length };
    },
    write(stream, text) {
      log[stream] += text;
    },
    writeValue(node, port) {
      log.raw = `${node}:${port}`;
      return JSON.stringify(given.writes ?? { ok: true, outcome: 'value' });
    },
    isTerminal: () => given.terminal ?? false,
    setDeadline(seconds) {
      log.deadline = seconds;
    },
    readFile(path, offset, length) {
      const file = files.get(path);
      if (!(file instanceof Uint8Array)) throw new Error(`${path} isn't open`);
      return bufferOf(file.subarray(offset, offset + length));
    },
    command(json) {
      const command = JSON.parse(json) as Record<string, unknown>;
      log.commands.push(command);
      if (command.cmd === 'status') {
        const nodes = (command.nodes as string[]).map(id => [
          id,
          { state: given.limits?.[id] ? 'cut' : 'done', cut: given.limits?.[id] },
        ]);
        return JSON.stringify({ ok: true, nodes: Object.fromEntries(nodes) as object });
      }
      if (command.cmd !== 'docOpen') {
        const { nodes = {} } = (command.graph ?? {}) as { nodes?: object };
        return JSON.stringify(
          given.refuses && given.refuses.node in nodes
            ? { ok: false, error: given.refuses.error }
            : { ok: true }
        );
      }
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
      if (typeof value === 'object' && 'refused' in value)
        return {
          reply: JSON.stringify({ ok: false, error: value.refused }),
          bytes: new ArrayBuffer(0),
        };
      if (value === 'waiting' || 'key' in value) {
        const outcome =
          value === 'waiting' ? { outcome: value } : { outcome: 'error', error: value };
        return { reply: JSON.stringify({ ok: true, ...outcome }), bytes: new ArrayBuffer(0) };
      }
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
