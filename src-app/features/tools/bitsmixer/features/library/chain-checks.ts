/**
 * A chain version's checks (bitsmixer-chains.md 5.4): its definition's Check monitors, run on its
 * test values by the engine, without drawing the definition. Never stored: computed each time.
 *
 * - **The graph** is the definition on its own, as *Open on its own* computes it (`projectAlone`:
 *   each Chain input gives its test value, else its default), its ids behind a prefix of the probe's
 *   own, so it's computed beside the sheet's graph (`runtime.setProbe`) and never meets a sheet's
 *   node.
 * - **Each row** of each Check monitor is a check: passed when its result is true. A row that can't
 *   be checked, or whose result fails, doesn't pass. A disabled row isn't counted.
 * - *Add to library* runs them before it writes, the update dialog runs the source version's as it
 *   opens, and the library's *Run checks* will.
 */
import i18n from 'i18next';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import type { BmGraph } from '@shared/tools/bitsmixer/client/types';
import type { ValueOf } from '@shared/tools/bitsmixer/projection/graph';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { bytesToHex } from '@shared/utils/hex';
import {
  inlineBytes,
  loadChainTexts,
  unreadText,
} from '@shared/tools/bitsmixer/projection/inline-data';
import { probePrefix } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { checkGraphsOf, projectAlone } from '@/bitsmixer/engine/graph-glue';
import { prefixProbe, type ReportProbe } from '@/bitsmixer/engine/probes';
import { runtime } from '@/bitsmixer/engine/runtime';
import { catalogueOf } from '@/bitsmixer/stores/chains';
import { definitionSheet } from '@shared/tools/bitsmixer/edit/chain-sheet';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { rowLine } from '@shared/tools/bitsmixer/check/check-words';
import { asTr, type Tr } from '@shared/tools/bitsmixer/tr';

/** One check that didn't pass: its monitor's title and its row's words */
export interface FailedCheck {
  check: string;
  line: string;
  /** It couldn't be checked (an input without a value, a test its type hasn't) */
  notChecked: boolean;
}

export interface ChecksResult {
  /** The rows counted (0: the version has no checks) */
  total: number;
  passed: number;
  failing: FailedCheck[];
}

/** What a row of the probe reads: its result's engine end, or why it can't be checked */
export interface ProbeRow {
  check: string;
  line: string;
  final: { node: string; port: string } | null;
}

export interface ChecksProbe {
  graph: BmGraph;
  rows: ProbeRow[];
  report: ReportProbe;
}

/**
 * The probe of a version's checks: its graph on its own under `prefix`, and each row. `versions`:
 * every version its nested instances name (the document's, and a source's `uses`)
 */
export function checksProbe(
  version: ChainDoc,
  versions: readonly ChainDoc[],
  prefix: string,
  t: Tr = asTr(i18n.t.bind(i18n))
): ChecksProbe {
  const all = versions.some(v => v.id === version.id && v.hash === version.hash)
    ? versions
    : [...versions, version];
  const loaded = definitionSheet(version, chainReadOf(all));
  const sheet = { nodes: loaded.nodes, edges: loaded.edges, chains: catalogueOf(all) };
  // The definition's own constants, as the engine takes them
  const inline = new Map<string | null, ReturnType<ValueOf>>(
    version.sources.map(s => {
      const bytes = inlineBytes(s);
      return [s.id, bytes ? { hex: bytesToHex(bytes) } : unreadText(s)];
    })
  );
  const valueOf: ValueOf = id => inline.get(id) ?? null;
  const graph = projectAlone(sheet, valueOf);
  const checks = checkGraphsOf(sheet, valueOf);
  const rows: ProbeRow[] = [];
  for (const node of sheet.nodes) {
    if (node.kind !== 'monitor.check') continue;
    const check = node;
    const typing = {
      type: (letter: string) => {
        const e = sheet.edges.find(x => x.to.node === check.id && x.to.port === letter);
        return e ? (outputTypeOf(sheet, e.from) ?? undefined) : undefined;
      },
    };
    const found = checks.get(check.id);
    for (const row of check.rows) {
      if (row.disabled) continue;
      const ends = found?.rows.get(row.id);
      rows.push({
        check: nodeTitle(check),
        line: row.name || rowLine(t, row, typing),
        final: ends ? { node: prefix + ends.final, port: ends.finalPort } : null,
      });
    }
  }
  return {
    graph: prefixProbe(graph, prefix),
    rows,
    report: {
      graph,
      sheet,
      prefix,
      sources: Object.fromEntries(version.sources.map(s => [s.id, s])),
    },
  };
}

/** How long a version's checks may take before the ones not done count as not passed */
const CHECKS_TIMEOUT_MS = 30000;

let probes = 0;

/** A version's checks, run now by the engine beside the sheet */
export async function runChecks(
  version: ChainDoc,
  versions: readonly ChainDoc[],
  signal?: AbortSignal
): Promise<ChecksResult> {
  signal?.throwIfAborted();
  await loadChainTexts([version, ...versions]);
  const name = `checks-${++probes}`;
  const probe = checksProbe(version, versions, probePrefix(name));
  if (!probe.rows.length) return { total: 0, passed: 0, failing: [] };
  runtime.setProbe(name, probe.graph, probe.report);
  try {
    const asked = probe.rows.flatMap(r => (r.final ? [r.final.node] : []));
    if (!asked.length)
      return checksOf(probe.rows.map(row => ({ row, passed: false, notChecked: true })));
    await runtime.whenSent(asked, undefined, signal);
    const client = await runtime.engineClient();
    signal?.throwIfAborted();
    const results = await Promise.all(
      probe.rows.map(async row => {
        if (!row.final) return { row, passed: false, notChecked: true };
        let stop: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let cancel: (() => void) | undefined;
        const { node, port } = row.final;
        const controller = new AbortController();
        try {
          const stopped = new Promise<null>(resolve => {
            stop = () => {
              resolve(null);
              controller.abort();
              cancel?.();
              client.enforceCancels();
            };
            signal?.addEventListener('abort', stop, { once: true });
            timer = setTimeout(stop, CHECKS_TIMEOUT_MS);
          });
          const read = async () => {
            for (;;) {
              controller.signal.throwIfAborted();
              try {
                const request = client.request(node, port, 0, 8, { priority: 4 });
                cancel = () => request.cancel();
                return await request.result;
              } catch (error) {
                // Publishing Report HTML changes the key a waiting check originally read.
                if (!(error instanceof BmError) || error.code !== 'stale') throw error;
              }
            }
          };
          const w = await Promise.race([read(), stopped]);
          return { row, passed: w?.bytes[0] === 1, notChecked: !w };
        } catch {
          return { row, passed: false, notChecked: true };
        } finally {
          if (stop) signal?.removeEventListener('abort', stop);
          clearTimeout(timer);
        }
      })
    );
    signal?.throwIfAborted();
    return checksOf(results);
  } finally {
    runtime.setProbe(name, null);
  }
}

/** The rows' results counted */
export function checksOf(
  results: readonly { row: ProbeRow; passed: boolean; notChecked: boolean }[]
): ChecksResult {
  return {
    total: results.length,
    passed: results.filter(r => r.passed).length,
    failing: results
      .filter(r => !r.passed)
      .map(r => ({ check: r.row.check, line: r.row.line, notChecked: r.notChecked })),
  };
}

/** "4 of 4 checks passed", or "No checks" */
export function checksWords(r: ChecksResult): string {
  if (!r.total) return i18n.t('tools.bitsmixer.library.checks.none');
  return i18n.t('tools.bitsmixer.library.checks.passed', { passed: r.passed, total: r.total });
}

/** A failing check's line: "Check: A's size > 16" */
export function failedWords(f: FailedCheck): string {
  return i18n.t(
    f.notChecked
      ? 'tools.bitsmixer.library.checks.notChecked'
      : 'tools.bitsmixer.library.checks.failed',
    { check: f.check, line: f.line }
  );
}
