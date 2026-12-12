/**
 * An error at a byte ( UI.md, "Highlighting"): Parse JSON, Parse YAML, Parse TOML and Parse XML
 * give the line, the column and the byte offset where the text went wrong, and the charcode and
 * escape ops the byte offset of a refused code or escape. While such an op's own error has one,
 * the hex and text monitors on its input mark that byte and scroll to it, as they do a Tree view's
 * selected row (the highlight store's range, by this node's id). The mark goes when the error does.
 */
import { useEffect } from 'react';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export const PARSER_OPS = new Set([
  'parse.json.parse',
  'parse.yaml.parse',
  'parse.toml.parse',
  'parse.xml.parse',
  'parse.html.parse',
  'parse.plist.parse',
  // Their errors' offsets are bytes of their input too
  'encode.charcode.encode',
  'encode.charcode.decode',
  'encode.string.escape',
  'encode.string.unescape',
  'encode.unicode.escape',
  'encode.unicode.unescape',
  // Their refusals (bytes that aren't UTF-8) too
  'text.unicode.normalize',
  'text.unicode.remove-diacritics',
  // An address line's refusal, and a MIME encoded word's
  'text.ip.convert',
  'encode.mime.decode',
]);

/**
 * The byte an error is at: its `offset` value, when `op` is a parser, a charcode or escape op, a
 * normalising op, Change IP format or MIME header decode, and the error is the node's own (not one
 * upstream that stopped it); null otherwise
 */
export function errorByteOf(
  op: string,
  nodeId: string,
  error: BmErrorInfo | undefined | null
): number | null {
  if (!PARSER_OPS.has(op) || !error) return null;
  if (error.node && error.node !== nodeId) return null;
  const at = error.values.offset;
  if (at === undefined || !/^\d+$/.test(at)) return null;
  const n = Number(at);
  return Number.isSafeInteger(n) ? n : null;
}

export function useParseErrorHighlight(nodeId: string, op: string): void {
  const parser = PARSER_OPS.has(op);
  const offset = useEngineStore(s => errorByteOf(op, nodeId, s.results[nodeId]?.error));
  // The value the offset is in: the parser's input's
  const source = useSheetStore(s => {
    if (!parser) return null;
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    return e ? (engineEndOf(s, { node: e.from.node, port: e.from.port })?.node ?? null) : null;
  });
  useEffect(() => {
    const h = useHighlight.getState();
    if (offset !== null && source) {
      h.setRange({ values: [source], offset, length: 1, tree: nodeId });
    } else if (h.range?.tree === nodeId) {
      h.setRange(null);
    }
  }, [offset, source, nodeId]);
  useEffect(
    () => () => {
      const h = useHighlight.getState();
      if (h.range?.tree === nodeId) h.setRange(null);
    },
    [nodeId]
  );
}
