/**
 * A document's revision: the SHA-256 of its file's bytes, by the engine's own digest. A tool that
 * writes a document is given the revision the agent read, and writes nothing when the file is no
 * longer that one: someone else changed it since
 */
import { openedFile } from '../headless/commands/run-inputs';
import { engineCommand } from '../headless/host';
import { say } from '../headless/texts';
import { takeChanged, takeWritten } from '../headless/written';
import { probePrefix } from '../tools/bitsmixer/projection/hidden-ids';
import { specOf } from '../tools/bitsmixer/ops';
import { bytesToHex } from '../utils/hex';
import { CallEnded, ToolRefusal } from './tool';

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
    if (read.ok && read.outcome === 'outOfTime') throw new CallEnded('the digest was ended');
    if (!read.ok || read.outcome !== 'value' || bytes.byteLength !== 32)
      throw new Error(`the engine gave no digest: ${reply}`);
    return bytesToHex(new Uint8Array(bytes));
  } finally {
    for (const id of added.reverse()) engineCommand({ cmd: 'edit', edit: { removeNode: id } });
  }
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

/**
 * What a call that was ended wrote before that, as a sentence; null when it wrote nothing. Asked
 * once the call's deadline is gone: a document's digest then takes the time it needs
 */
export function writtenBefore(): { text: string; revision?: string } | null {
  const changed = takeChanged();
  const files = takeWritten();
  if (changed) {
    const { revision } = changed;
    return revision === null
      ? { text: say('mcp.write.beforeUnsure') }
      : { text: say('mcp.write.beforeOpen', { revision }), revision };
  }
  if (!files.length) return null;
  const [{ path, document }] = files;
  if (document) {
    try {
      const revision = revisionOf(path);
      return { text: say('mcp.write.before', { file: path, revision }), revision };
    } catch {
      // Gone again, or the engine can't: that it was written is still said
    }
  }
  return {
    text: say('mcp.write.beforeFiles', { files: files.map(file => file.path).join(', ') }),
  };
}

/** Refuses the call when the file isn't the revision the agent read: nothing is written */
export function sameRevision(path: string, given: string, now = revisionOf(path)): void {
  if (now.toLowerCase() !== given.trim().toLowerCase())
    throw new ToolRefusal({
      key: 'mcp.revision.changed',
      text: say('mcp.revision.changed', { path }),
    });
}
