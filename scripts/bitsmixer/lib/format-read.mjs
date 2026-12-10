// Whether Read format's op.json and texts.en.json hold what gen-format-read.mjs writes from the
// descriptions (formats.mjs's formatReadParts). Dependency-free: gen-op-table.mjs runs it in every
// engine build.

/** Why the files are stale, in words, or null when they're up to date */
export function formatReadStale(spec, texts, parts) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const param = (spec.params ?? []).find(p => p.id === 'format');
  if (!param || !same(param.values, parts.values))
    return "its Format values aren't the descriptions'";
  if (!same(spec.formats, parts.formats)) return "its formats aren't the descriptions'";
  if (!same(spec.reads, parts.reads)) return "its reads aren't the descriptions'";
  const titles = texts?.params?.format?.values ?? {};
  for (const [value, title] of Object.entries(parts.titles)) {
    if (titles[value] !== title) return `the title of ${value} isn't its description's`;
  }
  const extra = Object.keys(titles).filter(v => !parts.values.includes(v));
  if (extra.length) return `texts.en.json names ${extra.join(', ')}, which have no description`;
  return null;
}
