/**
 * The answers of the views that work out their own: Check, Diff and Entropy, read from their hidden
 * ops by the same readers as the app's views, and put in words as they show them
 */
import { BmError } from '../../tools/bitsmixer/client/errors';
import {
  failureWords,
  rowLine,
  rowTypes,
  type RowFacts,
  type Typing,
} from '../../tools/bitsmixer/check/check-words';
import type { BmRequestOptions } from '../../tools/bitsmixer/client/types';
import { readRowFacts } from '../../tools/bitsmixer/check/row-facts';
import { rowResult, type RowFinal } from '../../tools/bitsmixer/check/row-result';
import {
  clientReads,
  readAnswer,
  readDetection,
  type SideLines,
  sideReaders,
  type SideText,
  valuePieces,
} from '../../tools/bitsmixer/diff/diff-read';
import {
  parseHunks,
  parseRanges,
  RANGES_SHOWN,
  type Hunk,
} from '../../tools/bitsmixer/diff/diff-answer';
import { pairsDifference, type Ignored } from '../../tools/bitsmixer/diff/diff-exact';
import { bomLength, sideReading, type SideReading } from '../../tools/bitsmixer/diff/diff-sides';
import { joinPieces, offsetText } from '../../tools/bitsmixer/diff/diff-text';
import {
  bitsText,
  BLOCKS_CHUNK,
  byteName,
  ENTROPY_ITEM,
  itemsOfSize,
  readByteCounts,
  readEntropies,
  shareText,
} from '../../tools/bitsmixer/entropy/entropy-model';
import { countText, readCounts } from '../../tools/bitsmixer/entropy/counts';
import { LIST_TRAILER } from '../../tools/bitsmixer/list-value';
import { readNumber } from '../../tools/bitsmixer/number-value';
import type { CheckGraph } from '../../tools/bitsmixer/projection/check';
import {
  DIFF_BUDGET,
  DIFF_SIDES,
  diffBytesId,
  diffPatchId,
  diffPlan,
  diffValueKind,
  type DiffSide,
} from '../../tools/bitsmixer/projection/diff';
import { entropyId, frequencyId, recordJsonId } from '../../tools/bitsmixer/projection/hidden-ids';
import { edgeTo } from '../../tools/bitsmixer/projection/lookup';
import type { ReadSheet } from '../../tools/bitsmixer/projection/read-manifest';
import type {
  CheckMonitorNode,
  DiffMonitorNode,
  EntropyMonitorNode,
} from '../../tools/bitsmixer/projection/sheet';
import type { Tr } from '../../tools/bitsmixer/tr';
import { hexPairs } from '../../utils/hex';
import { nodeFields } from '../host';
import { localeNumber } from '../intl';
import { jsonInteger, type CheckRowOutcome, type RunError, type RunOutput } from '../output';
import { checkRowText } from '../output-text';
import { listWords, say } from '../texts';
import { headlessClient } from './client';
import { VALUE_MAX } from './engine-value';
import { CoveredValue, isCoveredKey } from './engine-window';
import { engineEndOf, outputTypeOf } from './specs';

const t = say as unknown as Tr;
const DIFF = 'tools.bitsmixer.nodes.diff';
const ENTROPY = 'tools.bitsmixer.nodes.entropy';
/** The most lines of differing bytes, and of blocks, a result has: a value of gigabytes has millions */
export const LINES_MAX = 65536;
/** Bytes a line of differing bytes shows */
const ROW = 16;

export type ViewAnswer = Partial<RunOutput>;

/** What the engine said went wrong, on the node of the document it came from */
function errorOf(e: BmError): RunError {
  return {
    key: e.key ?? `engine.errors.${e.code}`,
    ...(e.values && Object.keys(e.values).length ? { values: e.values } : {}),
    ...nodeFields(e.node),
  };
}

/** An answer, or the error that stopped it; a covered value and the program's own stops go on up */
async function orError(answer: () => Promise<ViewAnswer>): Promise<ViewAnswer> {
  try {
    return await answer();
  } catch (e) {
    if (e instanceof BmError && isCoveredKey(e.key)) throw new CoveredValue(e.covered ?? []);
    if (e instanceof BmError) return { error: errorOf(e) };
    throw e;
  }
}

/** Text cut to the most a result holds, at a line's end */
export function cutText(text: string): { text: string; cut?: true } {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= VALUE_MAX) return { text };
  const head = new TextDecoder().decode(bytes.subarray(0, VALUE_MAX));
  const line = head.lastIndexOf('\n');
  return { text: line < 0 ? head : head.slice(0, line + 1), cut: true };
}

/**
 * Why a view gives nothing when a port of its own isn't wired, in its own words; null: they're
 * wired (a Check's rows say for themselves which input isn't)
 */
export function notWired(
  sheet: ReadSheet,
  view: CheckMonitorNode | DiffMonitorNode | EntropyMonitorNode
): RunError | null {
  const wired = (port: string) => edgeTo(sheet.edges, { node: view.id, port }) !== undefined;
  if (view.kind === 'monitor.diff')
    return DIFF_SIDES.every(wired) ? null : noDiff(sheet, view, 'missing');
  if (view.kind === 'monitor.entropy')
    return wired('in') ? null : { key: `${ENTROPY}.noInput`, node: view.id };
  return null;
}

// ---- Check -------------------------------------------------------------------------------------

const COVERED_FACTS: RowFacts = { covered: true };

/**
 * The last op's value of a row, or the error that stopped it. A covered row says whether it passed
 * and no more: its error comes without values, as the secrets are shown for a pass or a fail alone
 */
async function rowFinal(node: string, port: string, secrets: readonly string[]): Promise<RowFinal> {
  const read = async (options: BmRequestOptions) => {
    const { bytes } = await headlessClient().request(node, port, 0, 1, options).result;
    return { head: bytes };
  };
  try {
    return await read({ runCovered: true });
  } catch (e) {
    if (!(e instanceof BmError) || !e.key) throw e;
    if (isCoveredKey(e.key)) return read({ shown: secrets });
    return {
      head: new Uint8Array(),
      error: { key: e.key, values: e.values ?? {}, node: e.node },
    };
  }
}

export function checkAnswer(
  sheet: ReadSheet,
  view: CheckMonitorNode,
  graph: CheckGraph | undefined,
  secrets: readonly string[]
): Promise<ViewAnswer> {
  return orError(() => checkRows(sheet, view, graph, secrets));
}

async function checkRows(
  sheet: ReadSheet,
  view: CheckMonitorNode,
  graph: CheckGraph | undefined,
  secrets: readonly string[]
): Promise<ViewAnswer> {
  const types = new Map(
    view.inputs.map(letter => {
      const edge = edgeTo(sheet.edges, { node: view.id, port: letter });
      return [letter, edge ? outputTypeOf(sheet, edge.from) : undefined];
    })
  );
  const typing: Typing = { type: letter => types.get(letter) ?? undefined };
  const rows: CheckRowOutcome[] = [];
  for (const row of view.rows) {
    if (row.disabled) continue;
    const ends = graph?.rows.get(row.id);
    const why = graph?.notChecked.get(row.id);
    const info = { ...(ends ? { ends } : {}), ...(why ? { why } : {}) };
    const final = ends && !why ? await rowFinal(ends.final, ends.finalPort, secrets) : undefined;
    const result = rowResult(t, view.id, row, info, final, false);
    let reason = result.line ?? undefined;
    if (result.state === 'failed' && !result.error && ends) {
      const subject = rowTypes(row, typing).subject ?? 'bytes';
      // Facts the engine refuses leave the row with its result line, as the view shows it
      const facts = await readRowFacts(headlessClient(), view.id, row, ends, subject).catch(
        (e: unknown) => {
          if (e instanceof BmError) return isCoveredKey(e.key) ? COVERED_FACTS : null;
          throw e;
        }
      );
      if (facts) reason = failureWords(t, row, subject, facts);
    }
    rows.push({
      ...(row.name ? { name: row.name } : {}),
      text: rowLine(t, row, typing),
      passed: result.state === 'passed',
      ...(result.state !== 'passed' && reason ? { reason } : {}),
    });
  }
  const passed = rows.every(row => row.passed);
  const failed = rows.filter(row => !row.passed).map(checkRowText);
  return {
    check: { passed, rows },
    shown: [say(passed ? 'cli.check.passed' : 'cli.check.failed'), ...failed].join('\n') + '\n',
  };
}

// ---- Diff --------------------------------------------------------------------------------------

/** A side as the Diff reads it: its kind, and its value in the engine (a record's is its JSON) */
function diffSide(sheet: ReadSheet, view: DiffMonitorNode, side: DiffSide) {
  const edge = edgeTo(sheet.edges, { node: view.id, port: side });
  const kind = diffValueKind(edge ? outputTypeOf(sheet, edge.from) : undefined);
  const end = edge ? engineEndOf(sheet, edge.from) : null;
  if (!end) return { kind, end: null };
  return {
    kind,
    end: kind === 'record' ? `${recordJsonId(end.node, end.port)}.out` : `${end.node}.${end.port}`,
  };
}

/** Why a Diff compares nothing, as its view says it */
function noDiff(sheet: ReadSheet, view: DiffMonitorNode, waiting: 'other' | 'missing'): RunError {
  const name = (side: DiffSide) => t(`${DIFF}.inputs.${side}`);
  const wired = DIFF_SIDES.filter(side => edgeTo(sheet.edges, { node: view.id, port: side }));
  if (waiting === 'other') {
    const side = wired.find(s => diffSide(sheet, view, s).kind === 'other') ?? 'a';
    const edge = edgeTo(sheet.edges, { node: view.id, port: side });
    const type = edge ? outputTypeOf(sheet, edge.from) : '';
    return { key: `${DIFF}.notCompared`, values: { side: name(side), type }, node: view.id };
  }
  if (wired.length === 1)
    return {
      key: `${DIFF}.oneInput`,
      values: { side: name(wired[0] === 'a' ? 'b' : 'a') },
      node: view.id,
    };
  return { key: `${DIFF}.noInput`, node: view.id };
}

/**
 * Sides larger than this together aren't read whole to tell whether a patch gives B byte for byte:
 * the pairs of lines are compared one at a time in the script, at 2.5 to 5 MB a second, so this
 * costs up to about 13 seconds
 */
const EXACT_MAX = 32 * 1024 * 1024;

/** What `exactness` reads: the patch's hunks and lines, and each side as the Diff read it */
interface PatchFacts {
  same: boolean;
  stopped: boolean;
  hunks: readonly Hunk[];
  lines: { a: number; b: number };
  boms: Record<DiffSide, boolean>;
  readings: Record<DiffSide, SideReading>;
  sides: Record<DiffSide, SideLines>;
}

const OPTION: Record<Ignored, { key: string; on: boolean }> = {
  lineEndings: { key: 'compareLineEndings', on: true },
  whitespace: { key: 'ignoreWhitespace', on: false },
  case: { key: 'ignoreCase', on: false },
};

/** Whether applying the patch to A gives B byte for byte, and if not, why, in words */
async function exactness(
  view: DiffMonitorNode,
  f: PatchFacts
): Promise<{ exact: boolean; note?: string }> {
  if (f.stopped) return { exact: false };
  const side = (s: DiffSide) => t(`${DIFF}.inputs.${s}`);
  for (const s of DIFF_SIDES)
    if (f.readings[s].enc.kind !== 'utf-8')
      return {
        exact: false,
        note: say('cli.diff.text', { side: side(s), encoding: f.readings[s].enc.name }),
      };
  if (f.same && f.boms.a !== f.boms.b)
    return { exact: false, note: say('cli.diff.sameBom', { side: side(f.boms.a ? 'a' : 'b') }) };
  const ignored: Ignored[] = [
    ...(view.compareLineEndings ? [] : (['lineEndings'] as const)),
    ...(view.ignoreWhitespace ? (['whitespace'] as const) : []),
    ...(view.ignoreCase ? (['case'] as const) : []),
  ];
  if (!ignored.length) return { exact: true };
  const what = (kinds: readonly Ignored[]) =>
    listWords(kinds.map(kind => say(`cli.diff.ignored.${kind}`)));
  const advice = (kinds: readonly Ignored[]) => {
    const options = (on: boolean) =>
      listWords(
        kinds.filter(kind => OPTION[kind].on === on).map(kind => t(`${DIFF}.${OPTION[kind].key}`))
      );
    const [on, off] = [options(true), options(false)];
    const key = on && off ? 'cli.diff.turnOnOff' : on ? 'cli.diff.turnOn' : 'cli.diff.turnOff';
    return say(key, { on, off });
  };
  const all = { what: what(ignored), advice: advice(ignored) };
  const [sizeA, sizeB] = [await f.sides.a.size(), await f.sides.b.size()];
  if (sizeA === null || sizeB === null || sizeA + sizeB > EXACT_MAX)
    return { exact: false, note: say(f.same ? 'cli.diff.sameTooLarge' : 'cli.diff.tooLarge', all) };
  const cursors = { a: f.sides.a.cursor(), b: f.sides.b.cursor() };
  const found = await pairsDifference(f.hunks, f.lines, (s, n) => cursors[s](n), ignored);
  if (found === null) return { exact: false, note: say('cli.diff.notExactAny', all) };
  if (!found.length) return { exact: true };
  const ends = [await f.sides.a.firstEnding(), await f.sides.b.firstEnding()];
  const endName = (end: string | null) => (end === '\r\n' ? 'CRLF' : 'LF');
  const foundText = (kind: Ignored) =>
    kind !== 'lineEndings'
      ? say(`cli.diff.found.${kind}`)
      : ends[0] && ends[1] && ends[0] !== ends[1]
        ? say('cli.diff.found.endings', { a: endName(ends[0]), b: endName(ends[1]) })
        : say('cli.diff.found.someEndings');
  const note = say(f.same ? 'cli.diff.sameNotExact' : 'cli.diff.notExact', {
    what: what(found),
    found: listWords(found.map(foundText)),
    advice: advice(found),
  });
  return { exact: false, note };
}

export function diffAnswer(sheet: ReadSheet, view: DiffMonitorNode): Promise<ViewAnswer> {
  const plan = diffPlan(view, side => diffSide(sheet, view, side));
  if (!plan.run) return Promise.resolve({ error: noDiff(sheet, view, plan.waiting ?? 'missing') });
  return orError(async () => {
    const read = clientReads(headlessClient());
    const detection: Partial<Record<DiffSide, SideText>> = {};
    for (const side of DIFF_SIDES)
      if (plan.sides[side]?.detect) detection[side] = await readDetection(read, view.id, side);
    // Auto compares lines when every side read as bytes is text
    const mode =
      plan.run === 'auto'
        ? DIFF_SIDES.every(side => !plan.sides[side]?.detect || detection[side]?.found)
          ? 'lines'
          : 'bytes'
        : (plan.run ?? 'lines');
    const answer = await readAnswer(read, view.id, mode);
    const ends = { a: plan.sides.a?.end ?? null, b: plan.sides.b?.end ?? null };
    if (answer.mode === 'bytes') {
      const sides = sideReaders(read, view.id, ends);
      if (!sides) return { error: noDiff(sheet, view, 'missing') };
      const { summary, ranges, cut } = answer;
      const same = summary.ranges === 0 && summary.sizeA === summary.sizeB;
      const digits = Math.max(8, Math.max(summary.sizeA, summary.sizeB).toString(16).length);
      // The rows of the ranges read, or of every range there is, each row once, up to `most`
      async function* allRanges() {
        yield* ranges;
        for (let from = ranges.length; from < summary.ranges; ) {
          const window = await read(diffBytesId(view.id), 'out', from * 16, RANGES_SHOWN * 16);
          const more = parseRanges(window.bytes);
          if (!more.length) return;
          yield* more;
          from += more.length;
        }
      }
      const rows = async (most: number, each: (line: string) => boolean, every = false) => {
        let count = 0;
        let last = -1;
        for await (const range of every ? allRanges() : ranges)
          for (let at = range.start - (range.start % ROW); at < range.end; at += ROW) {
            if (at <= last) continue;
            if (count === most) return true;
            last = at;
            const a = await sides.a.bytes(at, at + ROW);
            const b = await sides.b.bytes(at, at + ROW);
            const width = ROW * 3 - 1;
            count += 1;
            const row = `${offsetText(at, digits)}  ${hexPairs(a).padEnd(width)}  ${hexPairs(b)}`;
            if (!each(row.trimEnd())) return false;
          }
        return false;
      };
      const lines: string[] = [];
      const rowsCut = await rows(LINES_MAX, line => lines.push(line) > 0);
      const tail =
        summary.sizeA !== summary.sizeB
          ? [
              t(`${DIFF}.longer`, {
                side: t(`${DIFF}.inputs.${summary.sizeA > summary.sizeB ? 'a' : 'b'}`),
                count: Math.abs(summary.sizeA - summary.sizeB),
              }),
            ]
          : [];
      if (rowsCut) lines.push(say('cli.diff.rowsCut', { count: localeNumber(LINES_MAX) }));
      else if (cut)
        lines.push(
          t(`${DIFF}.cut`, {
            shown: localeNumber(ranges.length),
            all: localeNumber(summary.ranges),
          })
        );
      lines.push(...tail);
      // A file has every row of every range, a thousand rows a write
      const writeAll = async (write: (text: string) => string | null) => {
        let failure: string | null = null;
        let batch: string[] = [];
        const flush = () => {
          failure = batch.length ? write(`${batch.join('\n')}\n`) : null;
          batch = [];
          return failure === null;
        };
        await rows(
          Number.POSITIVE_INFINITY,
          line => {
            batch.push(line);
            return batch.length < 1000 || flush();
          },
          true
        );
        if (flush() && tail.length) failure = write(`${tail.join('\n')}\n`);
        return failure;
      };
      return {
        diff: {
          mode: 'bytes',
          same,
          sizeA: summary.sizeA,
          sizeB: summary.sizeB,
          differing: summary.differing,
          ranges: ranges.map(({ start, end }) => ({ start, end })),
          ...(cut ? { cut: true as const } : {}),
        },
        shown: lines.length ? `${lines.join('\n')}\n` : '',
        ...(rowsCut || cut ? { whole: writeAll } : {}),
      };
    }
    const readings = {
      a: sideReading(plan.sides.a?.detect ? detection.a : undefined),
      b: sideReading(plan.sides.b?.detect ? detection.b : undefined),
    };
    const sides = sideReaders(read, view.id, ends, {
      a: readings.a.unit,
      b: readings.b.unit,
    });
    if (!sides) return { error: noDiff(sheet, view, 'missing') };
    const { summary } = answer;
    const same = summary.hunks === 0 && !summary.stopped;
    // The line diff skips the BOM of a side read in a detected UTF-8
    const hasBom = async (side: DiffSide) =>
      readings[side].enc.kind === 'utf-8' &&
      bomLength(await sides[side].bytes(0, 4), readings[side]) > 0;
    const boms = { a: await hasBom('a'), b: await hasBom('b') };
    const wholeOf = (port: string) => joinPieces(valuePieces(read, diffPatchId(view.id), port));
    // Past its budget the Diff has no patch: `stoppedAt` says why
    const none = same || summary.stopped;
    const patch = none ? '' : new TextDecoder().decode(await wholeOf('out'));
    const { exact, note } = await exactness(view, {
      same,
      stopped: summary.stopped,
      hunks: none ? [] : parseHunks(await wholeOf('patchHunks')),
      lines: { a: summary.linesA, b: summary.linesB },
      boms,
      readings,
      sides,
    });
    const json = cutText(patch);
    const stopped = summary.stopped ? summary : null;
    return {
      diff: {
        mode: 'lines',
        same,
        linesA: summary.linesA,
        linesB: summary.linesB,
        removed: summary.removed,
        added: summary.added,
        encodingA: readings.a.enc.id,
        encodingB: readings.b.enc.id,
        patch: json.text,
        exact,
        ...(json.cut ? { cut: true as const } : {}),
      },
      shown: patch,
      ...(note ? { note } : {}),
      ...(stopped
        ? {
            stoppedAt: {
              limit: 'diffBudget',
              value: String(DIFF_BUDGET),
              text: t(`${DIFF}.stoppedText`, {
                a: localeNumber(stopped.stopA + 1),
                b: localeNumber(stopped.stopB + 1),
              }),
              node: view.id,
            },
          }
        : {}),
    };
  });
}

// ---- Entropy -----------------------------------------------------------------------------------

/** Each byte value there is, its count and its share, as the Entropy view lists them */
export function frequencyText(counts: readonly number[]): string {
  const all = counts.reduce((sum, n) => sum + n, 0);
  const lines = counts.flatMap((count, byte) => {
    if (!count) return [];
    const { hex, char } = byteName(byte);
    return [
      t(`${ENTROPY}.byteAt`, {
        byte: hex,
        char,
        times: localeNumber(count),
        share: shareText(count, all),
      }),
    ];
  });
  return lines.length ? `${lines.join('\n')}\n` : `${t(`${ENTROPY}.empty`)}\n`;
}

/** A line for each block, its offset and its bits a byte; then, when `cut`, that more are left */
export function blockLines(blocks: readonly number[], blockSize: number, cut: boolean): string[] {
  return [
    ...blocks.map((bits, i) => `${offsetText(i * blockSize)}  ${bitsText(bits).padStart(4)}`),
    ...(cut ? [say('cli.entropy.blocksCut', { count: localeNumber(blocks.length) })] : []),
  ];
}

/** The same of a histogram's counts, whose values are no bytes with a character */
export function countsText(counts: readonly bigint[]): string {
  const lines = counts.flatMap((count, value) => (count ? [countText(counts, value, t)] : []));
  return `${lines.join('\n')}\n`;
}

/** `list`: where the counts are that the view has in place of bytes */
export function entropyAnswer(
  view: EntropyMonitorNode,
  list: { node: string; port: string } | null
): Promise<ViewAnswer> {
  return orError(async () => {
    const client = headlessClient();
    if (list) {
      const read = await readCounts(client, list.node, list.port);
      if (!read) return { error: { key: 'engine.errors.listInvalid', node: view.id } };
      const { counts, problem } = read;
      if (problem) return { error: { ...problem, node: view.id } };
      return {
        entropy: { mode: 'frequency', counts: counts.map(jsonInteger) },
        shown: countsText(counts),
      };
    }
    if (view.mode === 'frequency') {
      const window = await client.request(
        frequencyId(view.id),
        'counts',
        0,
        256 * (ENTROPY_ITEM + 16) + LIST_TRAILER
      ).result;
      const counts = readByteCounts(window) ?? [];
      return { entropy: { mode: 'frequency', counts }, shown: frequencyText(counts) };
    }
    const id = entropyId(view.id);
    /** Blocks from `from`, up to `most`, and how many there are */
    const blocksFrom = async (from: number, most: number) => {
      const blocks: number[] = [];
      let total = Number.POSITIVE_INFINITY;
      while (blocks.length < Math.min(total - from, most)) {
        const want = Math.min(BLOCKS_CHUNK, most - blocks.length);
        const window = await client.request(
          id,
          'blocks',
          (from + blocks.length) * ENTROPY_ITEM,
          want * ENTROPY_ITEM
        ).result;
        if (window.size !== null) total = itemsOfSize(window.size);
        const got = readEntropies(window.bytes, Math.max(0, total - from - blocks.length));
        if (!got.length) break;
        blocks.push(...got);
      }
      return { blocks, total };
    };
    const { blocks, total } = await blocksFrom(0, LINES_MAX);
    const whole = readNumber((await client.request(id, 'entropy', 0, ENTROPY_ITEM).result).bytes);
    const bitsPerByte = whole?.kind === 'float' ? whole.value : 0;
    const cut = total > blocks.length;
    const head = t(`${ENTROPY}.whole`, { entropy: bitsText(bitsPerByte) });
    const lines = blocks.length
      ? [head, ...blockLines(blocks, view.blockSize, cut)]
      : [t(`${ENTROPY}.empty`)];
    const line = (bits: number, i: number) =>
      `${offsetText(i * view.blockSize)}  ${bitsText(bits).padStart(4)}\n`;
    // A block at a time would be millions of writes: a chunk of lines each
    const writeAll = async (write: (text: string) => string | null) => {
      if (!blocks.length) return write(`${t(`${ENTROPY}.empty`)}\n`);
      let failure = write(`${head}\n`);
      for (let from = 0; failure === null; ) {
        const some =
          from < blocks.length ? blocks.slice(from) : (await blocksFrom(from, BLOCKS_CHUNK)).blocks;
        if (!some.length) break;
        failure = write(some.map((bits, i) => line(bits, from + i)).join(''));
        from += some.length;
      }
      return failure;
    };
    return {
      entropy: {
        mode: 'entropy',
        bitsPerByte,
        blockSize: view.blockSize,
        blocks,
        ...(cut ? { cut: true as const } : {}),
      },
      shown: `${lines.join('\n')}\n`,
      ...(cut ? { whole: writeAll } : {}),
    };
  });
}
