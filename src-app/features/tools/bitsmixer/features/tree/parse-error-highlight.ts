/**
 * A parser's error at a byte (task 124; UI.md, "Highlighting"): Parse JSON, Parse YAML and Parse
 * TOML give the line, the column and the byte offset where the text went wrong. While a parser's
 * own error has one, the hex and text monitors on its input mark that byte and scroll to it, as
 * they do a Tree view's selected row (the highlight store's range, by this node's id). The mark
 * goes when the error does.
 */
import { useEffect } from 'react';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export const PARSER_OPS = new Set(['parse.json.parse', 'parse.yaml.parse', 'parse.toml.parse']);

export function useParseErrorHighlight(nodeId: string, op: string): void {
  const parser = PARSER_OPS.has(op);
  // The error's byte, when the error is this node's own (not one upstream that stopped it)
  const offset = useEngineStore(s => {
    if (!parser) return null;
    const e = s.results[nodeId]?.error;
    if (!e || (e.node && e.node !== nodeId) || e.values.offset === undefined) return null;
    const n = Number(e.values.offset);
    return Number.isFinite(n) ? n : null;
  });
  // The value the offset is in: the parser's input's
  const source = useSheetStore(s => {
    if (!parser) return null;
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    return e ? engineEndOf(s, { node: e.from.node, port: e.from.port }).node : null;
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
