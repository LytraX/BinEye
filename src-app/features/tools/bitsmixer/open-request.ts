/**
 * The app's Open, for BitsMixer (bitsmixer-sources.md 5.3): which tool a picked file is for, from
 * its first bytes, and a BitsMixer document handed to the tool. Small and outside the tool's
 * chunk: Words' Open and the host's open-file use it without loading BitsMixer.
 *
 * - The desktop reads a file's first bytes through its host (`__bmDocFile` "head", a path the user
 *   picked or handed over), never the whole file as text: a document can be gigabytes.
 * - The web slices the `File`.
 * - `requestBitsMixerOpen` keeps the request until the tool takes it (it loads on navigation).
 */
import { docFile, hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { DETECT_BYTES, detectFileKind, type FileKind } from '@shared/format/common/detect';

export type OpenRequest =
  | { path: string; atStartup?: boolean }
  | { file: File; handle: FileSystemFileHandle | null };

let pending: OpenRequest | null = null;
let handler: ((r: OpenRequest) => void) | null = null;

/** Hands a BitsMixer document to the tool (now, or when it starts) */
export function requestBitsMixerOpen(r: OpenRequest): void {
  if (handler) handler(r);
  else pending = r;
}

/** The tool takes requests from now on (and the one waiting, if any) */
export function takeOpenRequests(fn: (r: OpenRequest) => void): () => void {
  handler = fn;
  if (pending) {
    const r = pending;
    pending = null;
    fn(r);
  }
  return () => {
    if (handler === fn) handler = null;
  };
}

function fromHex(hex: string): Uint8Array {
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return b;
}

/** The desktop: the tool for a path the user picked or handed over */
export async function kindOfPath(path: string): Promise<FileKind> {
  if (!hasDesktopHost(globalThis)) return 'unknown';
  try {
    const r = await docFile(globalThis, { op: 'head', path });
    return detectFileKind(fromHex(String(r.hex)));
  } catch {
    // A host without BitsMixer: everything is Words'
    return 'unknown';
  }
}

/** The web: the tool for a File */
export async function kindOfFile(file: Blob): Promise<FileKind> {
  const head = new Uint8Array(await file.slice(0, DETECT_BYTES).arrayBuffer());
  return detectFileKind(head);
}
