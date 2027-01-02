/** The tests' stand-in for the program's C++ functions: files and node values are given as bytes */
import { createHash } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';
import type { BmLiftFacts } from '../tools/bitsmixer/client/types';
import type { LinkPlatform, OpenFailure } from '../tools/bitsmixer/links/rules';
import type { HeadlessHost, OutputFailure, WindowAnswer } from './host';
import { BITSMIXER_MIMETYPE } from '../format/bitsmixer/schema';
import { DETECT_BYTES } from '../format/common/detect';
import { crc32 } from '../utils/crc32';
import { bytesToHex } from '../utils/hex';

const encoder = new TextEncoder();

/** How a BitsMixer document's file starts: the engine reads the rest */
export const CONTAINER = new Uint8Array(DETECT_BYTES);
CONTAINER.set([0x50, 0x4b, 3, 4]);
CONTAINER[26] = 'mimetype'.length;
CONTAINER.set(encoder.encode(`mimetype${BITSMIXER_MIMETYPE}`), 30);

/** A stand-in container: its start, then its manifest's text */
const containerOf = (manifest: string) => {
  const text = encoder.encode(manifest);
  const all = new Uint8Array(CONTAINER.length + text.length);
  all.set(CONTAINER);
  all.set(text, CONTAINER.length);
  return all;
};
const bufferOf = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer;

/** A BinEye's store of secrets; `said` is what reading it answers instead of the values */
export interface StandInStore {
  place?: string;
  state?: string;
  password?: string;
  secrets?: readonly { name: string; value: string; isAllowed?: boolean }[];
  said?: object;
}

/** A store's answers as src-bin/secrets/ReadStores.cpp gives them; a secret's id is `id-<name>` */
function storesAnswer(stores: readonly StandInStore[], request: string): object {
  const asked: { op: string; at: number; ids: string[]; password?: string } = JSON.parse(request);
  if (asked.op === 'list')
    return {
      stores: stores.map(({ place = 'app', state = 'ready', password, secrets = [] }, at) => ({
        ...{ at, place, state, by: password === undefined ? 'system' : 'password' },
        secrets: secrets.map(({ name, isAllowed = false }) => ({
          id: `id-${name}`,
          name,
          isAllowed,
        })),
      })),
    };
  const { password, secrets = [], said } = stores[asked.at];
  if (said) return said;
  if (password !== undefined && asked.password !== password)
    return asked.password === undefined
      ? { state: 'locked', by: 'password' }
      : { error: 'wrongPassword' };
  const values = secrets.filter(({ name }) => asked.ids.includes(`id-${name}`));
  return {
    state: 'ready',
    values: Object.fromEntries(values.map(({ name, value }) => [name, value])),
  };
}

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
  /** Without it, as Windows has them; by folder, a volume of each kind */
  caselessFiles?: boolean | ((folder: string) => boolean);
  /** Links on disk, by their path: where each leads */
  leadsTo?: Record<string, string>;
  /** Windows' mapped network drives */
  remoteDrives?: string;
  /** The engine refuses each sheet that has this node */
  refuses?: { node: string; error: object };
  /** The engine fails each command this says so of */
  failsCommand?: (command: Record<string, unknown>) => boolean;
  /** The manifest the engine finds in any document, or the container's error */
  manifest?: object | { reason: string };
  entries?: readonly string[];
  /** The bytes of the entries that can be read, by their names, in every container */
  entryBytes?: Record<string, Uint8Array>;
  /** What the containers say of an entry's bytes: their size and checksum */
  marks?: Record<string, [size: number, crc: number]>;
  /** A node's output, by `node:port` */
  values?: Record<string, StandInValue>;
  /** What every other output gives; without it, asking for one fails the test */
  otherValues?: StandInValue;
  /** The secrets' nodes that an output is made with, by `node:port` */
  covered?: Record<string, readonly string[]>;
  /** What the engine answers to the password of the document's own secrets; else it's wrong */
  passwords?: Record<string, { values: Record<string, string> } | { refused: string }>;
  /** The environment's variables; null for one that isn't text */
  environment?: Record<string, string | null>;
  /** The stores of secrets on this computer */
  stores?: readonly StandInStore[];
  /** What the engine's format detection finds in a node's output, by `node:port` */
  formats?: Record<string, object>;
  /** The nodes that stopped at a limit */
  limits?: Record<string, { limit: string; value: string }>;
  /** What nodes run per item say of their items */
  lifts?: Record<string, BmLiftFacts>;
  /** A value's size is known only once a window asks for all of it, however long */
  sizeLater?: boolean;
  /** What is piped in */
  stdin?: string | Uint8Array;
  /** The reply to writing a whole value */
  writes?: object;
  /** The stream is a terminal */
  terminal?: boolean;
  /** The folders there are; without it, /work and those of the files */
  folders?: readonly string[];
  /** Every file written fails so */
  writeFails?: OutputFailure;
  /** Every file's naming at its end fails so: something changed there while the run went on */
  finishFails?: OutputFailure;
  /** Folders reached through a link or junction */
  linkFolders?: readonly string[];
  /** The program's embedded files, by name */
  resources?: Record<string, string>;
  /** stdin's lines, as a server reads them */
  messages?: string[];
  /** Lines that come while the engine works on a window, by `node:port` */
  arrive?: Record<string, string[]>;
  /** Each file's stamp; without it, its size */
  stamps?: Record<string, string>;
  /** The library's chain files */
  library?: string[];
  /**
   * The folders a server may use, once it guards them: a path outside every one is refused, as
   * is a write in one that is only read
   */
  allowed?: { read?: string[]; write?: string[] };
  /** Told of each line the server reads, as it reads it */
  onMessage?: (message: string) => void;
  /**
   * A document's file is `CONTAINER` and its manifest's text, as the engine's container would hold
   * it: docOpen reads it, docCompact and docSave write one
   */
  containers?: boolean;
  /** The files open in a running BinEye */
  inApp?: readonly string[];
  /** What Settings, Agents says; read at each call, so a test may change it */
  agents?: { on: boolean; allowed: string[] };
  /** The running BinEyes, by their ids: what each answers. A test may change it */
  windows?: Record<string, StandInWindow>;
  /** Told when the script starts BinEye: puts its window there, or says it can't be started */
  startsApp?: (fresh: boolean) => boolean;
  /** Runs before the engine's command, as another program could do meanwhile */
  beforeCommand?: (command: Record<string, unknown>, log: StandInLog) => void;
}

/** A window's answer to a request, the paths of the files it names; null for none in time */
export type StandInWindow = (
  request: { type: string },
  log: StandInLog
) => Omit<WindowAnswer, 'window'> | null;

export interface StandInLog {
  /** What the script asked of the windows, in order */
  asked: { window: string; type: string; seconds: number; front: boolean }[];
  /** The name the windows know the agent by, and whether they show it */
  agent: { name?: string; shown: boolean };
  /** The user pressed *Stop*: every wait of the call under way ends */
  agentStopped: boolean;
  /** The call's time is over: the same */
  outOfTime: boolean;
  opened: string[];
  commands: Record<string, unknown>[];
  windows: { port: string; offset: number; length: number }[];
  stdout: string;
  stderr: string;
  /** The output whose bytes were written to stdout */
  raw?: string;
  /** The environment variables asked for */
  environment: string[];
  /** The requests about this computer's secrets */
  device: { op: string; ids?: string[]; doc?: string; docPath?: string }[];
  deadline?: number;
  /** Every deadline that was set, in order */
  limits: number[];
  /** The files written, whole, by their paths */
  written: Record<string, Uint8Array>;
  /** The files written and dropped before they had a name */
  dropped: string[];
  /** The most of a batch's files open at once, and those open now */
  mostOpen: number;
  open: Set<string>;
  /** Every file open now, releasable or not, by how many times */
  held: Map<string, number>;
  /** How often a path was followed through its links: each a call to the file system */
  realPaths: number;
  /** What a listener said of each line that came during a window */
  heard: string[];
  /** The outputs the engine's digest was asked of, by `node:port` */
  digests: string[];
  /** Puts other bytes in a file, as another program would */
  change(path: string, content: string | Uint8Array): void;
  /** Takes a file away, as another program would */
  remove(path: string): void;
  /** The scratch files made */
  scratch: string[];
}

interface ReadsInput {
  value: { file?: string; entry?: { name: string } };
  at: number;
  length: number;
}

/** Puts the stand-in where the program puts its own; gives what the script asked of it */
export function installHost(given: StandIn): StandInLog {
  const log: StandInLog = {
    ...{ opened: [], commands: [], windows: [], stdout: '', stderr: '' },
    ...{ written: {}, dropped: [], mostOpen: 0, open: new Set<string>(), realPaths: 0 },
    held: new Map<string, number>(),
    heard: [],
    digests: [],
    environment: [],
    device: [],
    change: (path, content) =>
      files.set(path, typeof content === 'string' ? encoder.encode(content) : content),
    remove: path => files.delete(path),
    scratch: [],
    asked: [],
    agent: { shown: false },
    agentStopped: false,
    outOfTime: false,
    limits: [],
  };
  /** An engine input node's file, by the node's id */
  const fileInputs = new Map<string, string>();
  /** Each document's file, as the containers have them */
  const docFiles = new Map<string, string>();
  const messages = [...(given.messages ?? [])];
  /** A digest node's output: the output it hashes */
  const digestOf = new Map<string, string>();
  let listener: ((message: string) => string) | undefined;
  let guard: { read: string[]; write: string[] } | undefined;
  // A Windows path may have either separator
  const inside = (path: string, folders: readonly string[]) =>
    folders.some(folder => {
      const [one, other] = [path, folder].map(at => at.replace(/\\/g, '/'));
      return one === other || one.startsWith(`${other}/`);
    });
  const guarded = (path: string, writing: boolean) => {
    if (!guard) return null;
    const real = given.leadsTo?.[path] ?? path;
    if (inside(real, guard.write)) return null;
    if (inside(real, guard.read)) return writing ? { error: 'readOnly' as const } : null;
    return { error: 'outside' as const };
  };
  const entryBytes = given.entryBytes ?? {};
  const names = new Set([...(given.entries ?? []), ...Object.keys(entryBytes)]);
  const entries = [...names].map(name => {
    const bytes = entryBytes[name];
    const [size, crc] = given.marks?.[name] ?? (bytes ? [bytes.length, crc32(bytes)] : []);
    return { name, size, crc };
  });
  let stopped = false;
  const files = new Map<string, Uint8Array | { error: OpenFailure }>(
    Object.entries(given.files ?? {}).map(([path, content]) => [
      path,
      typeof content === 'string' ? encoder.encode(content) : content,
    ])
  );
  const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
  const folders = new Set(given.folders ?? ['/work', ...[...files.keys()].map(folderOf)]);
  const outputs = new Map<string, { path: string; replace: boolean; parts: Uint8Array[] }>();
  const bytesOf = (parts: readonly Uint8Array[]) => {
    const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    return all;
  };
  /** The engine's refusal of a value made with a secret that isn't shown; null for any other */
  const coveredReply = (
    node: string,
    port: string,
    shown: readonly string[] = [],
    runCovered: boolean
  ): string | null => {
    const covered = given.covered?.[`${node}:${port}`] ?? [];
    if (covered.every(secret => !guard && shown.includes(secret))) return null;
    const value = given.values?.[`${node}:${port}`];
    const own = runCovered && typeof value === 'object' && 'key' in value ? value : undefined;
    const error = own ?? { key: 'engine.errors.covered', values: {}, node };
    return JSON.stringify({ ok: true, outcome: 'error', state: 'error', error, covered });
  };
  const host: HeadlessHost = {
    platform: given.platform ?? 'posix',
    caselessAt: folder =>
      typeof given.caselessFiles === 'function'
        ? given.caselessFiles(folder)
        : (given.caselessFiles ?? given.platform === 'windows'),
    absolutePath: path => (/^\/|^[A-Z]:/.test(path) ? path : `/work/${path}`),
    realPath: path => {
      log.realPaths++;
      return given.leadsTo?.[path] ?? (files.has(path) ? path : null);
    },
    remoteDrive: letter => (given.remoteDrives ?? '').includes(letter),
    openFile(path, releasable) {
      const refused = guarded(path, false);
      if (refused) return refused;
      log.opened.push(path);
      const file = files.get(path);
      if (!file) return { error: 'missing' };
      if (!(file instanceof Uint8Array)) return file;
      if (releasable) log.open.add(path);
      log.held.set(path, (log.held.get(path) ?? 0) + 1);
      log.mostOpen = Math.max(log.mostOpen, log.open.size);
      return { file: path, size: file.length };
    },
    openShared(name, releasable) {
      const path = /^shared:(.*)$/.exec(name)?.[1];
      const file = path === undefined ? undefined : files.get(path);
      if (path === undefined || !(file instanceof Uint8Array)) return { error: 'missing' };
      if (releasable) log.open.add(path);
      log.held.set(path, (log.held.get(path) ?? 0) + 1);
      return { file: path, size: file.length };
    },
    resource(name) {
      return given.resources?.[name] ?? null;
    },
    libraryChains: () => given.library ?? [],
    guardFolders(read, write) {
      if (guard) throw new Error('the folders are guarded already');
      guard = {
        read: [...read, ...(given.allowed?.read ?? [])],
        write: [...write, ...(given.allowed?.write ?? [])],
      };
    },
    releaseFile(path) {
      log.open.delete(path);
      const count = (log.held.get(path) ?? 0) - 1;
      if (count > 0) log.held.set(path, count);
      else log.held.delete(path);
    },
    listFolder(path) {
      // A drive's current folder, which the stand-in has none of
      if (/^[A-Za-z]:$/.test(path)) return null;
      const folder = path.endsWith('/') ? path : `${path}/`;
      const names = new Map<string, 'file' | 'folder'>();
      for (const entry of [...files.keys(), ...folders].filter(e => e.startsWith(folder))) {
        const [name, ...deeper] = entry.slice(folder.length).split('/');
        names.set(name, deeper.length || folders.has(entry) ? 'folder' : 'file');
      }
      if (!folders.has(path) && !names.size) return null;
      const links = new Set(given.linkFolders ?? []);
      return [...names].map(([name, kind]) => ({
        name,
        kind,
        ...(links.has(`${folder}${name}`) ? { link: true as const } : {}),
      }));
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
    writeValue(node, port, shown) {
      log.raw = `${node}:${port}`;
      const refused = coveredReply(node, port, shown, false);
      if (refused) return refused;
      return JSON.stringify(given.writes ?? { ok: true, outcome: 'value' });
    },
    isTerminal: () => given.terminal ?? false,
    fileKind: path => (files.has(path) ? 'file' : folders.has(path) ? 'folder' : null),
    createOutput(path, replace) {
      const refused = guarded(path, true);
      if (refused) return { error: refused.error };
      if (folders.has(path)) return { error: 'isFolder' };
      if (given.inApp?.includes(path)) return { error: 'openInApp' };
      if (files.has(path) && !replace) return { error: 'exists' };
      if (!folders.has(folderOf(path))) return { error: 'noFolder' };
      const output = `output-${outputs.size + 1}-${path}`;
      outputs.set(output, { path, replace, parts: [] });
      return { output };
    },
    writeOutput(output, text) {
      if (given.writeFails) return given.writeFails;
      outputs.get(output)?.parts.push(encoder.encode(text));
      return null;
    },
    writeOutputBase64(output, base64) {
      if (given.writeFails) return given.writeFails;
      outputs.get(output)?.parts.push(new Uint8Array(Buffer.from(base64, 'base64')));
      return null;
    },
    writeOutputValue(output, node, port, shown) {
      const { reply, bytes } = host.window(node, port, 0, Number.MAX_SAFE_INTEGER, shown);
      if (given.writeFails)
        return JSON.stringify({ ...JSON.parse(reply), failure: given.writeFails });
      outputs.get(output)?.parts.push(new Uint8Array(bytes));
      return reply;
    },
    finishOutput(output) {
      const file = outputs.get(output);
      if (!file) throw new Error(`${output} isn't open`);
      outputs.delete(output);
      if (given.finishFails) {
        log.dropped.push(file.path);
        return { error: given.finishFails };
      }
      const bytes = bytesOf(file.parts);
      log.written[file.path] = bytes;
      files.set(file.path, bytes);
      return { size: bytes.length };
    },
    dropOutput(output) {
      const file = outputs.get(output);
      if (file) log.dropped.push(file.path);
      outputs.delete(output);
    },
    scratchFile() {
      const file = `scratch-${log.scratch.length + 1}`;
      log.scratch.push(file);
      files.set(file, new Uint8Array(0));
      return { file, size: 0 };
    },
    writeOutputFile(output, file) {
      if (given.writeFails) return given.writeFails;
      const bytes = files.get(file);
      if (!(bytes instanceof Uint8Array)) throw new Error(`${file} isn't a scratch file`);
      outputs.get(output)?.parts.push(bytes);
      return null;
    },
    setDeadline(seconds) {
      log.deadline = seconds ?? undefined;
      if (seconds !== null) log.limits.push(seconds);
      stopped = false;
    },
    nextMessage: () => {
      const message = messages.shift() ?? null;
      if (message !== null) given.onMessage?.(message);
      return message;
    },
    listen(heard) {
      listener = heard;
    },
    environment(name) {
      if (guard) throw new Error('a server reads no environment variable');
      log.environment.push(name);
      const value = given.environment?.[name];
      if (value === undefined) return null;
      return value === null ? { error: 'notText' } : { value };
    },
    deviceSecrets(request) {
      if (guard) throw new Error("a server has no way to this computer's secrets");
      const asked: StandInLog['device'][number] = JSON.parse(request);
      log.device.push(asked);
      return JSON.stringify(storesAnswer(given.stores ?? [], request));
    },
    fileStamp: path => {
      const file = files.get(path);
      return given.stamps?.[path] ?? (file instanceof Uint8Array ? String(file.length) : null);
    },
    readFile(path, offset, length) {
      const file = files.get(path);
      if (!(file instanceof Uint8Array)) throw new Error(`${path} isn't open`);
      return bufferOf(file.subarray(offset, offset + length));
    },
    command(json) {
      const command = JSON.parse(json) as Record<string, unknown>;
      given.beforeCommand?.(command, log);
      log.commands.push(command);
      if (command.cmd === 'status') {
        const nodes = (command.nodes as string[]).map(id => [
          id,
          {
            state: given.limits?.[id] ? 'cut' : 'done',
            cut: given.limits?.[id],
            lift: given.lifts?.[id],
          },
        ]);
        return JSON.stringify({ ok: true, nodes: Object.fromEntries(nodes) as object });
      }
      const added = (
        command.edit as
          | { addNode?: { id: string; op?: string; wires?: { from: string }[] } }
          | undefined
      )?.addNode;
      const value = (added as { value?: { file?: string } } | undefined)?.value;
      if (added && typeof value?.file === 'string') fileInputs.set(added.id, value.file);
      if (added?.op === 'hash.sha2.digest') {
        const from = added.wires?.[0]?.from ?? '';
        const at = from.lastIndexOf('.');
        digestOf.set(`${added.id}:out`, `${from.slice(0, at)}:${from.slice(at + 1)}`);
      }
      if (given.failsCommand?.(command))
        return JSON.stringify({ ok: false, error: { code: 'internal', message: 'failed' } });
      if (command.cmd === 'secretsOpen') {
        const refused = { refused: 'wrongPassword' };
        return JSON.stringify({
          ok: true,
          ...(given.passwords?.[String(command.password)] ?? refused),
        });
      }
      if (command.cmd === 'readInputBytes') {
        const { value: read, at, length } = command as unknown as ReadsInput;
        const bytes = read.entry ? entryBytes[read.entry.name] : files.get(String(read.file));
        if (!(bytes instanceof Uint8Array) || length > 64 * 1024)
          return JSON.stringify({ ok: false, error: { code: 'bad-command', message: 'no bytes' } });
        return JSON.stringify({ ok: true, hex: bytesToHex(bytes.subarray(at, at + length)) });
      }
      if (command.cmd === 'docCheck') {
        const { name, crc } = entries.find(({ name }) => name === command.entry) ?? {};
        const bytes = entryBytes[name ?? ''];
        if (!bytes)
          return JSON.stringify({
            ok: false,
            error: { code: 'document', reason: 'entryUnreadable', message: '' },
          });
        // Always in two steps, however few bytes there are
        const isDone = command.at !== undefined;
        const at = isDone ? { at: bytes.length, crc: crc32(bytes) } : { at: 0, crc: 0 };
        return JSON.stringify({
          ...{ ok: true, ...at, more: !isDone },
          ...(isDone && { damaged: crc32(bytes) !== crc }),
        });
      }
      if (command.cmd === 'docOpen' && log.open.has(String(command.file)))
        return JSON.stringify({
          ok: false,
          error: { code: 'bad-command', message: "this file can't hold a document" },
        });
      if (given.containers && typeof command.cmd === 'string' && command.cmd.startsWith('doc')) {
        const doc = String(command.doc);
        if (command.cmd === 'docOpen' || command.cmd === 'docCreate')
          docFiles.set(doc, String(command.file));
        if (command.cmd === 'docCompact') docFiles.set(String(command.into), String(command.file));
        const write = command.cmd === 'docCompact' ? String(command.file) : docFiles.get(doc);
        if ((command.cmd === 'docCompact' || command.cmd === 'docSave') && write)
          files.set(write, containerOf(String(command.manifest)));
        if (command.cmd !== 'docOpen') return JSON.stringify({ ok: true });
        const bytes = files.get(String(command.file));
        return JSON.stringify({
          ok: true,
          manifest:
            bytes instanceof Uint8Array
              ? new TextDecoder().decode(bytes.subarray(CONTAINER.length))
              : '',
          entries,
        });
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
              entries,
            }
      );
    },
    window(node, port, offset, length, shown, runCovered = false) {
      const id = `${node}:${port}`;
      log.windows.push({ port: id, offset, length });
      const kept: string[] = [];
      for (const line of given.arrive?.[id]?.splice(0) ?? []) {
        const said = listener?.(line) ?? 'later';
        log.heard.push(said);
        if (said === 'stop') stopped = true;
        if (said === 'later') kept.push(line);
      }
      messages.unshift(...kept);
      // Only a call has a deadline, and only a call is stopped
      if (stopped || (log.deadline !== undefined && (log.agentStopped || log.outOfTime)))
        return {
          reply: JSON.stringify({ ok: true, outcome: 'outOfTime' }),
          bytes: new ArrayBuffer(0),
        };
      const digested = digestOf.get(id);
      if (digested !== undefined) {
        log.digests.push(digested);
        const read = fileInputs.get(digested.slice(0, digested.lastIndexOf(':')));
        const whole = read !== undefined ? files.get(read) : given.values?.[digested];
        if (!(whole instanceof Uint8Array)) throw new Error(`the test gives ${digested} no bytes`);
        const sum = createHash('sha256').update(whole).digest();
        return {
          reply: JSON.stringify({ ok: true, outcome: 'value', state: 'ready', size: 32 }),
          bytes: bufferOf(sum.subarray(offset, offset + length)),
        };
      }
      const refused = coveredReply(node, port, shown, runCovered);
      if (refused) return { reply: refused, bytes: new ArrayBuffer(0) };
      const value = given.values?.[id] ?? given.otherValues;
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
      const size = given.sizeLater && length < Number.MAX_SAFE_INTEGER - 1 ? -1 : value.length;
      return {
        reply: JSON.stringify({
          ok: true,
          outcome: 'value',
          state: 'ready',
          size,
          ...(given.formats?.[id] ? { formats: given.formats[id] } : {}),
        }),
        bytes: bufferOf(value.subarray(offset, offset + length)),
      };
    },
    openInApp: path => given.inApp?.includes(path) ?? false,
    agentSettings: () => given.agents ?? { on: false, allowed: [] },
    linkWindows: () => undefined,
    windows: () => Object.keys(given.windows ?? {}),
    askWindows(text, windows, seconds, front) {
      const request = JSON.parse(text) as { type: string };
      return windows.map(window => {
        log.asked.push({ window, type: request.type, seconds, front });
        const answer = given.windows?.[window];
        if (!answer) return { window, outcome: 'gone' };
        const given_ = answer(request, log) ?? { outcome: 'late' as const };
        const shared = Object.entries(given_.files ?? {}).map(([id, path]) => [
          id,
          `shared:${path}`,
        ]);
        return {
          window,
          ...given_,
          ...(given_.files ? { files: Object.fromEntries(shared) as Record<string, string> } : {}),
        };
      });
    },
    nameAgent(name) {
      log.agent.name = name;
    },
    showAgent() {
      log.agent.shown = true;
    },
    agentStopped: () => log.agentStopped,
    startApp: (fresh = false) => given.startsApp?.(fresh) ?? false,
    encodeUtf8: text => bufferOf(encoder.encode(text)),
    decodeText(encoding, bytes, offset, length, fatal, keepBom) {
      const decoder = new TextDecoder(encoding, { fatal, ignoreBOM: keepBom });
      try {
        return decoder.decode(new Uint8Array(bytes as ArrayBuffer, offset, length));
      } catch {
        return null;
      }
    },
    sha256: (bytes, offset, length) =>
      createHash('sha256')
        .update(new Uint8Array(bytes, offset, length))
        .digest('hex'),
    fillRandom: (bytes, offset, length) =>
      void crypto.getRandomValues(new Uint8Array(bytes, offset, length)),
  };
  globalThis.bineyeHost = host;
  return log;
}
