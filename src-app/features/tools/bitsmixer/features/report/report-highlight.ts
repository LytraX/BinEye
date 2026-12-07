import { useSyncExternalStore } from 'react';
import type { ReportPart } from './report-render';

/**
 * The languages a Report colours: each grammar with the other names that pick it. The table is
 * known before the grammars are loaded, so only a block that will be coloured loads them.
 */
export const REPORT_LANGUAGES: Record<string, readonly string[]> = {
  bash: ['sh', 'zsh', 'shell'],
  c: ['h'],
  cpp: ['cc', 'c++', 'h++', 'hpp', 'hh', 'hxx', 'cxx'],
  csharp: ['cs', 'c#'],
  css: [],
  diff: ['patch'],
  go: ['golang'],
  ini: ['toml'],
  java: ['jsp'],
  javascript: ['js', 'jsx', 'mjs', 'cjs'],
  json: ['jsonc', 'json5'],
  markdown: ['md', 'mkdown', 'mkd'],
  powershell: ['pwsh', 'ps', 'ps1'],
  python: ['py', 'gyp', 'ipython'],
  rust: ['rs'],
  sql: [],
  typescript: ['ts', 'tsx', 'mts', 'cts'],
  xml: ['html', 'xhtml', 'rss', 'atom', 'xjb', 'xsd', 'xsl', 'plist', 'wsf', 'svg'],
  yaml: ['yml'],
};

const grammars = new Map(
  Object.entries(REPORT_LANGUAGES).flatMap(([grammar, aliases]) =>
    [grammar, ...aliases].map(name => [name, grammar] as const)
  )
);

/** The grammar a block's language names, or undefined: the block stays plain */
export function reportGrammar(language: string | undefined): string | undefined {
  return language ? grammars.get(language.toLowerCase()) : undefined;
}

type Highlight = (grammar: string, text: string) => ReportPart[];

let highlight: Highlight | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Loads the grammars' chunk once. A failed load leaves the blocks plain and can be tried again */
export function loadReportHighlighter(): Promise<void> {
  loading ??= import('./report-grammars').then(
    module => {
      highlight = module.highlightReportCode;
      for (const listener of listeners) listener();
    },
    () => {
      loading = null;
    }
  );
  return loading;
}

export const reportHighlighterReady = () => highlight !== null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useReportHighlighter(): boolean {
  return useSyncExternalStore(subscribe, reportHighlighterReady);
}

// A block drawn again outside the preview's block cache (the saved page, the `html` output), or in
// a block that changed around it, takes its colours from here
const MEMO_CHARS = 1024 * 1024;
const memo = new Map<string, ReportPart[]>();
let held = 0;

/** The code's text as coloured parts, or null while the grammars aren't loaded */
export function highlightedCode(grammar: string, text: string): ReportPart[] | null {
  if (!highlight) return null;
  const key = grammar + '\0' + text;
  const known = memo.get(key);
  if (known) {
    memo.delete(key);
    memo.set(key, known);
    return known;
  }
  let parts: ReportPart[];
  try {
    parts = highlight(grammar, text);
  } catch {
    parts = [text];
  }
  memo.set(key, parts);
  held += key.length;
  for (const old of memo.keys()) {
    if (held <= MEMO_CHARS || memo.size === 1) break;
    memo.delete(old);
    held -= old.length;
  }
  return parts;
}
