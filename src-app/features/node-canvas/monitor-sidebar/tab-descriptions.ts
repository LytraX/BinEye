/**
 * The quiet words that tell apart the sidebar's tabs of one title (two Text monitors): the title
 * of the node each monitor's input comes from, and when that is the same too, the output's name
 * after it. A tab whose title no other tab has gets none.
 */
export interface TabSource {
  /** The source node's title */
  node: string;
  /** The output's name; '' for one that has none */
  output: string;
}

export function tabDescriptions(
  tabs: readonly { id: string; title: string }[],
  sourceOf: (id: string) => TabSource | null
): Map<string, string> {
  const byTitle = new Map<string, string[]>();
  for (const t of tabs) {
    const ids = byTitle.get(t.title);
    if (ids) ids.push(t.id);
    else byTitle.set(t.title, [t.id]);
  }
  const out = new Map<string, string>();
  for (const ids of byTitle.values()) {
    if (ids.length < 2) continue;
    const sources = ids.map(id => [id, sourceOf(id)] as const);
    const count = new Map<string, number>();
    for (const [, s] of sources) if (s) count.set(s.node, (count.get(s.node) ?? 0) + 1);
    for (const [id, s] of sources) {
      if (!s) continue;
      const named = s.output !== '' && (count.get(s.node) ?? 0) > 1;
      out.set(id, named ? `${s.node} · ${s.output}` : s.node);
    }
  }
  return out;
}
