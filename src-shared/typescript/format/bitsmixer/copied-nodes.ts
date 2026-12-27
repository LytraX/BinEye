/**
 * Copied nodes as a text for the clipboard (docs/en/architecture/formats/CLIPBOARD.md): a document
 * of one sheet with nothing but them, and the bytes of its entries. It's read by the document's own
 * reader, so what a file can't have, a paste can't bring.
 */
import {
  boolean,
  int,
  looseObject,
  minimum,
  number,
  optional,
  record,
  string,
  unknown,
} from 'zod/mini';
import { base64ToBytes, bytesToBase64 } from '@shared/utils/base64';
import type { ChainReadOptions } from './chains';
import { jsonDepth, MANIFEST_MAX_DEPTH, parseManifest, type ManifestReadError } from './parse';
import {
  ChainInputNodeSchema,
  ChainOutputNodeSchema,
  isEmbedded,
  isNewerChainPart,
  type ManifestDoc,
} from './schema';

/** One more when an older BinEye would paste something else than what was copied */
export const COPIED_NODES_VERSION = 1;

const Envelope = looseObject({ version: int().check(minimum(1)) });
const Content = looseObject({
  id: string(),
  size: number(),
  unreadable: optional(boolean()),
  document: unknown(),
  entries: record(string(), string()),
});

export interface CopiedNodes {
  /** This copy's own: the window it was made in still has what the text leaves out */
  id: string;
  /** Null when the text can't have the values: only that window can paste them */
  document: ManifestDoc | null;
  /** That is because a value can't be read, and it won't come later */
  isUnreadable?: boolean;
  /** The bytes of the document's entries, by their names */
  entries: ReadonlyMap<string, Uint8Array>;
  /** The bytes of all its values */
  size: number;
}

/** ASCII alone: no program on its way can read it in another encoding */
export function writeCopiedNodes(copied: CopiedNodes): string {
  const { id, document, entries, size, isUnreadable } = copied;
  const bytes = Object.fromEntries([...entries].map(([name, b]) => [name, bytesToBase64(b)]));
  const text = JSON.stringify({
    version: COPIED_NODES_VERSION,
    id,
    size,
    ...(isUnreadable && { unreadable: true }),
    document,
    entries: bytes,
  });
  return text.replace(
    /[\u007f-\uffff]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
  );
}

export function readCopiedNodes(
  text: string,
  options?: ChainReadOptions
): CopiedNodes | { error: ManifestReadError } {
  const damaged: { error: ManifestReadError } = { error: { code: 'invalidStructure' } };
  // The document's own depth is counted again as it's read
  if (jsonDepth(text) > MANIFEST_MAX_DEPTH + 1) return { error: { code: 'tooDeep' } };
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return { error: { code: 'invalidJson' } };
  }
  const envelope = Envelope.safeParse(read);
  if (!envelope.success) return damaged;
  const { version } = envelope.data;
  if (version > COPIED_NODES_VERSION) return { error: { code: 'newerVersion', version } };
  const content = Content.safeParse(read);
  if (!content.success) return damaged;
  const { id, size, document, unreadable: isUnreadable = false } = content.data;
  if (document === null) return { id, document, entries: new Map(), size, isUnreadable };

  const parsed = parseManifest(document, options);
  if (!parsed.success) return parsed;
  const { manifest } = parsed;
  const [sheet] = manifest.sheets;
  if (manifest.sheets.length !== 1 || !sheet.nodes.length) return damaged;
  for (const node of sheet.nodes) {
    // A sheet has no chain's ports, so the reader leaves them as they are
    if (node.type !== 'chainInput' && node.type !== 'chainOutput') continue;
    const where = `sheet ${sheet.id}, node ${node.id}`;
    const { kindVersion }: Record<string, unknown> = node;
    if (isNewerChainPart(node))
      return { error: { code: 'newerVersion', version: Number(kindVersion) } };
    const schema = node.type === 'chainInput' ? ChainInputNodeSchema : ChainOutputNodeSchema;
    if (!schema.safeParse(node).success)
      return { error: { code: 'invalidValue', where, message: node.type } };
  }
  const bytes = new Map<string, Uint8Array>();
  const given = new Map(Object.entries(content.data.entries));
  for (const source of manifest.sources) {
    if (!isEmbedded(source)) continue;
    const value = given.get(source.entry);
    const own = value === undefined ? null : base64ToBytes(value);
    if (own?.length !== source.size)
      return {
        error: { code: 'invalidValue', where: `source ${source.id}`, message: 'its bytes' },
      };
    bytes.set(source.entry, own);
  }
  return { id, document: manifest, entries: bytes, size };
}
