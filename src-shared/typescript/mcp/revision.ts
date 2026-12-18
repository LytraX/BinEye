/**
 * A document's revision: the SHA-256 of its file's bytes, by the engine's own digest. A tool that
 * writes a document is given the revision the agent read, and writes nothing when the file is no
 * longer that one: someone else changed it since
 */
import { engineCommand, refusedFile, type HostFile } from '../headless/host';
import { say } from '../headless/texts';
import { probePrefix } from '../tools/bitsmixer/projection/hidden-ids';
import { specOf } from '../tools/bitsmixer/ops';
import { bytesToHex } from '../utils/hex';
import { ToolRefusal } from './tool';

const DIGEST_OP = 'hash.sha2.digest';
let digests = 0;

/** The SHA-256 of a file the engine has (`{ file }` of `openFile` or `scratchFile`), as hex */
export function fileDigest(file: string): string {
  const prefix = probePrefix(`revision-${++digests}`);
  const input = prefix + 'file';
  const digest = prefix + 'sha256';
  const added: string[] = [];
  const add = (id: string, node: object) => {
    engineCommand({ cmd: 'edit', edit: { addNode: { id, ...node } } });
    added.push(id);
  };
  try {
    add(input, { type: 'input', value: { file }, wires: [] });
    add(digest, {
      type: 'op',
      op: DIGEST_OP,
      opVersion: specOf(DIGEST_OP)?.version,
      params: { variant: 'sha256' },
      wires: [{ from: `${input}.out`, to: `${digest}.in` }],
    });
    const { reply, bytes } = bineyeHost.window(digest, 'out', 0, 64);
    const read = JSON.parse(reply) as { ok?: boolean; outcome?: string };
    if (!read.ok || read.outcome !== 'value' || bytes.byteLength !== 32)
      throw new Error(`the engine gave no digest: ${reply}`);
    return bytesToHex(new Uint8Array(bytes));
  } finally {
    for (const id of added.reverse()) engineCommand({ cmd: 'edit', edit: { removeNode: id } });
  }
}

/** A file opened to read, or the refusal of it as a tool's error */
export function openedFile(path: string): { file: string; size: number } {
  const opened: HostFile = bineyeHost.openFile(path);
  if ('file' in opened) return opened;
  const { key, values } = refusedFile(path, opened);
  throw new ToolRefusal({ key, text: say(key as 'cli.file.missing', values), values });
}

/** The revision of the file at a full path, as it is now */
export function revisionOf(path: string): string {
  const { file } = openedFile(path);
  try {
    return fileDigest(file);
  } finally {
    bineyeHost.releaseFile(file);
  }
}

/** Refuses the call when the file isn't the revision the agent read: nothing is written */
export function sameRevision(path: string, given: string, now = revisionOf(path)): void {
  if (now.toLowerCase() !== given.trim().toLowerCase())
    throw new ToolRefusal({
      key: 'mcp.revision.changed',
      text: say('mcp.revision.changed', { path }),
    });
}
