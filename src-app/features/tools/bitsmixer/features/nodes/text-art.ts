/**
 * An output's preview summary (op.json's `previewSummary`, UI.md "Result strips"): words in the
 * row's preview place for a value whose start says nothing there. `textArt`, a picture drawn in
 * characters (Generate QR's Text): its first line is the quiet zone, a bar of full blocks, so the
 * row says "Text art · 37 × 19" instead, the characters of its widest line by its lines, read
 * from the value.
 */
import { useEffect, useState } from 'react';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useValueKey } from '@/bitsmixer/stores/engine-store';

/** The most of the value read for its grid: more says "Text art" alone */
export const TEXT_ART_MAX = 1024 * 1024;

export interface TextGrid {
  columns: number;
  lines: number;
}

/**
 * A text's grid: its lines (a last line break ends a line, it doesn't start one) and its widest
 * line in characters (code points; a carriage return before a line break isn't one)
 */
export function textGrid(text: string): TextGrid {
  const rows = text.split('\n');
  if (rows.length > 1 && rows[rows.length - 1] === '') rows.pop();
  let columns = 0;
  for (const row of rows) {
    const line = row.endsWith('\r') ? row.slice(0, -1) : row;
    columns = Math.max(columns, Array.from(line).length);
  }
  return { columns, lines: text === '' ? 0 : rows.length };
}

/**
 * The grid of an output's text, read from the engine on its value key: null while it's read,
 * when the value is larger than `TEXT_ART_MAX`, or when it can't be read
 */
export function useTextGrid(node: string | null, port: string | undefined): TextGrid | null {
  const valueKey = useValueKey(node, port);
  const [grid, setGrid] = useState<TextGrid | null>(null);
  useEffect(() => {
    setGrid(null);
    if (!node || valueKey === undefined) return;
    let gone = false;
    const asked = runtime
      .ensureClient()
      .then(client => client.request(node, port, 0, TEXT_ART_MAX + 1, { priority: 2 }));
    void asked
      .then(r => r.result)
      .then(w => {
        if (gone || w.bytes.byteLength > TEXT_ART_MAX) return;
        setGrid(textGrid(new TextDecoder().decode(w.bytes)));
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      void asked.then(r => r.cancel()).catch(() => undefined);
    };
  }, [node, port, valueKey]);
  return grid;
}
