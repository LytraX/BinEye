/**
 * What the program that runs this script gives it (src-cli/script_host.cpp puts it there as
 * `bineyeHost`). A value's bytes stay in the program: the script asks for a window of one.
 */
import type { BmPieceReply } from '../tools/bitsmixer/client/types';
import type { LinkPlatform } from '../tools/bitsmixer/links/rules';

/** The encodings `TextDecoder` is used with here */
export type HostEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

/** A file open in the engine, as its input values name it (`{ file }`), or why it can't be */
export type HostFile = { file: string; size: number } | { error: 'missing' | 'denied' | 'other' };

export interface HeadlessHost {
  platform: LinkPlatform;
  /** Opens a file to read; `path` is absolute, or relative to the program's folder */
  openFile(path: string): HostFile;
  /** `path` in full */
  absolutePath(path: string): string;
  /** At most `length` bytes of an open file */
  readFile(file: string, offset: number, length: number): ArrayBuffer;
  /** An engine command and its reply, both JSON (session/session.h) */
  command(json: string): string;
  /** A window of a node's output, once it's there: the reply as JSON, and its bytes */
  window(
    node: string,
    port: string,
    offset: number,
    length: number
  ): { reply: string; bytes: ArrayBuffer };
  /** A string as UTF-8, half a surrogate pair as U+FFFD */
  encodeUtf8(text: string): ArrayBuffer;
  /**
   * Bytes as a string by the Encoding Standard, a byte order mark dropped unless `keepBom`; null
   * when `fatal` and they aren't valid
   */
  decodeText(
    encoding: HostEncoding,
    bytes: ArrayBufferLike,
    offset: number,
    length: number,
    fatal: boolean,
    keepBom: boolean
  ): string | null;
}

declare global {
  var bineyeHost: HeadlessHost;
}

/** An engine command's reply; one it refuses throws an `EngineRefusal` */
export function engineCommand(cmd: Record<string, unknown>): Record<string, unknown> {
  const reply = JSON.parse(bineyeHost.command(JSON.stringify(cmd))) as Record<string, unknown>;
  if (reply.ok === true) return reply;
  throw new EngineRefusal((reply.error ?? {}) as NonNullable<BmPieceReply['error']>);
}

export class EngineRefusal extends Error {
  readonly error: NonNullable<BmPieceReply['error']>;

  constructor(error: NonNullable<BmPieceReply['error']>) {
    super(error.message ?? error.key ?? error.code);
    this.error = error;
  }
}
