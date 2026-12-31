/**
 * The status icon's model (bitsmixer-nodes.md 4.4): which states hold for a node, and which one
 * the icon shows. Pure: the view gives it the engine's status, the node's result, its op's spec
 * and the host, and draws what it returns.
 *
 * The states the page reaches are marked; the others are here so their features slot in (a
 * glyph, a priority, a line), and nothing gives them yet.
 */
import { converterReceiver } from '@shared/tools/bitsmixer/projection/converters';
import type {
  BmErrorInfo,
  BmNodeStatus,
  BmRepeatFacts,
} from '@shared/tools/bitsmixer/client/types';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import type { StripResult } from '@/bitsmixer/stores/engine-store';

import type { ChainNotice } from '@shared/format/bitsmixer/chains';
import type { ChainOrigin, LineageCase } from '@shared/tools/bitsmixer/chain-lineage';
import { chainErrorTarget } from '@shared/tools/bitsmixer/chain-path';

export type StatusKind =
  | 'chainOpaque'
  | 'chainChanged'
  /** Reached: the node is working (the ring, with its progress) */
  | 'running'
  /** Reached: the node's own error, about its input or a parameter */
  | 'inputError'
  /** Reached: a memory, output, input-size or time limit stopped it */
  | 'limitError'
  /**
   * Reached: a Check monitor ran fine, and some of its checks didn't pass (failed, or
   * not checked). Red, apart from an error; its line lists the rows, a click selects one
   */
  | 'checksFailed'
  /** Reached: the value the node keeps in the document isn't what was stored there */
  | 'damagedValue'
  /**
   * Reached: a parameter's field holds a text its check refuses, so the output
   * still comes from the parameter's last good value (a custom alphabet being fixed)
   */
  | 'draft'
  /** Not reached yet: a source's own error (its file's), for the sources' states */
  | 'sourceError'
  /** Reached: its output stops at a limit, as a prefix */
  | 'cut'
  /**
   * Reached: the op stopped at its own most (Strings' Most matches) and gives what it
   * found first, its internal Truncated output says; a note, in the cut's tone
   */
  | 'truncated'
  /**
   * Reached: a DES op's key is weak, semi-weak, or a 3DES key whose parts cancel to
   * single DES, its internal Weak key output says; accepted as the standard does, so a note
   */
  | 'weakKey'
  /** Reached where an op has no WebAssembly build: none of the first ops */
  | 'desktopOnly'
  /** Reached: the engine's data spills to disk while it works */
  | 'spilling'
  /** Reached: the op's spec notes it runs slower in WebAssembly (AES) */
  | 'slower'
  /** Reached: the web's engine runs on one thread */
  | 'singleThreaded'
  /** Reached: bypass (2.10), its input passed through; *Turn on* in its line */
  | 'bypassed'
  /**
   * Reached: a repeating node's passes, with why they stopped; a pass clicked is the
   * one the node gives. No glyph: the header's ×3 badge opens the popover
   */
  | 'repeat'
  /**
   * Reached: a chain instance against its source (bitsmixer-chains.md 5.2), the library or this
   * BinEye: a newer version there (a small up arrow, *Review update…*); changed here (a small dot,
   * *Push to library*, *Keep it here*, *Revert*); both (the two together, *Review…*)
   */
  | 'chainNewer'
  | 'chainChangedHere'
  | 'chainBothChanged'
  /**
   * Reached: lines without a glyph (the normal cases, said when the popover is open): a user chain
   * the library doesn't hold (*Add to library*), a built-in chain a newer BinEye made or this one
   * doesn't ship (the document's copy is used), the library's copy that can't be read
   */
  | 'chainNotInLibrary'
  | 'chainMadeByNewer'
  | 'chainNotShipped'
  | 'chainSourceUnreadable'
  /** Later: raised limits in a foreign document (2.7) */
  | 'approval'
  /** Later: lazy evaluation of off-screen nodes */
  | 'stale'
  /** Reached: nothing is wired into an input. No glyph: the strip says so */
  | 'noInput';

/** The icon shows the first that holds; the popover lists all of them in this order */
export const STATUS_PRIORITY: readonly StatusKind[] = [
  'running',
  'chainOpaque',
  'inputError',
  'checksFailed',
  'damagedValue',
  'limitError',
  'draft',
  'sourceError',
  'cut',
  'truncated',
  'weakKey',
  'desktopOnly',
  'approval',
  'bypassed',
  'repeat',
  'chainChanged',
  'chainBothChanged',
  'chainNewer',
  'chainChangedHere',
  'chainNotInLibrary',
  'chainMadeByNewer',
  'chainNotShipped',
  'chainSourceUnreadable',
  'spilling',
  'slower',
  'singleThreaded',
  'stale',
  'noInput',
];

/** The expected degradations: a sheet can hide them ("Don't show speed notes", 4.4) */
export const SPEED_NOTES: ReadonlySet<StatusKind> = new Set(['slower', 'singleThreaded']);

export interface StatusFacts {
  nodeId: string;
  chainNotice?: ChainNotice;
  /** A chain instance's version against its source */
  lineage?: { case: LineageCase; origin: ChainOrigin } | null;
  isChain?: boolean;
  status?: BmNodeStatus;
  result?: StripResult;
  spec?: OpSpec;
  /** Where the engine runs */
  host: 'desktop' | 'web';
  /** The web's engine runs several threads (never yet: WEB.md) */
  multiThreaded: boolean;
  /** The engine's bytes on disk now */
  spilledBytes: number;
  /** The sheet hides the speed notes */
  hideSpeedNotes?: boolean;
  /** The input with no value (the sheet tells it: `waitedInput`) */
  missingInput?: string | null;
  /** The parameters whose field holds a refused text, and the value the output still uses */
  drafts?: readonly ParamDraft[];
  /**
   * The sheet bypasses the node, and it can be: the sheet's flag, which the engine
   * follows; the engine's own `bypassed` status says the same
   */
  bypassed?: boolean;
  /** The sheet repeats the node, and it can */
  repeats?: boolean;
  /** A Check monitor's rows that didn't pass */
  failingChecks?: readonly { id: string; label: string; notChecked: boolean }[];
  /** The op's Truncated output is true: how many it gave */
  truncated?: { count: number } | null;
  /** What the node keeps in the document that is damaged there: its value, or a picture */
  damaged?: 'value' | 'picture' | null;
  /** The op's Weak key output: 1 weak, 2 semi-weak, 3 3DES parts that cancel; 0 none */
  weakKey?: number | null;
}

/** A parameter's refused text: its problem, and the value the engine still has */
export interface ParamDraft {
  param: string;
  problem: string;
  kept: string;
}

/** One state that holds, with what its line needs */
export interface StatusState {
  kind: StatusKind;
  /** The input that has no value, for noInput */
  port?: string;
  /** The engine's error, for the error states and noInput */
  error?: BmErrorInfo;
  inner?: string;
  innerOp?: string;
  notice?: ChainNotice;
  /** For the chain's marks: where its source is (the library, or this BinEye) */
  origin?: ChainOrigin;
  /** The limit and the value a cut output stopped at */
  cut?: { limit: string; value: string };
  /** Progress, for running: bytes done of the total (0: unknown) */
  done?: number;
  total?: number;
  /** For running an op that searches: the progress is a share, with what it tries now */
  search?: { at: number; of: number };
  /** For running: `done` and `total` are an animation's frames */
  frames?: boolean;
  /** For slower: the speed factor in the spec's note */
  factor?: number;
  spilled?: number;
  /** For draft: the parameter, its problem and the value the output still uses */
  draft?: ParamDraft;
  /** For repeat, and for running and the pass limit on a repeating node: its passes */
  repeat?: BmRepeatFacts;
  /** For running on a node run per item: `done` and `total` are items */
  items?: boolean;
  /** For truncated: how many the op gave */
  count?: number;
  /** For damagedValue */
  damaged?: 'value' | 'picture';
  /** For weakKey: why the key is weak (1 weak, 2 semi-weak, 3 3DES parts that cancel) */
  weak?: number;
  /** For checksFailed: the rows that didn't pass */
  checks?: readonly { id: string; label: string; expression?: string; notChecked: boolean }[];
}

/** Every state that holds for the node, in priority order */
export function statusStates(f: StatusFacts): StatusState[] {
  const states: StatusState[] = [];
  const s = f.status;
  if (f.chainNotice) {
    if (f.chainNotice.key !== 'tools.bitsmixer.document.chain.outside')
      return [{ kind: 'chainOpaque', notice: f.chainNotice }];
    states.push({ kind: 'chainChanged', notice: f.chainNotice });
  }
  if (f.damaged) states.push({ kind: 'damagedValue', damaged: f.damaged });
  const mark = f.lineage ? LINEAGE_KINDS[f.lineage.case] : undefined;
  if (mark && f.lineage) states.push({ kind: mark, origin: f.lineage.origin });
  // Bypassed: it doesn't run, so nothing about running holds (speed, desktop only)
  if (f.bypassed || s?.state === 'bypassed') {
    states.push({ kind: 'bypassed' });
    if (f.missingInput) states.push({ kind: 'noInput', port: f.missingInput });
    return byPriority(states);
  }
  const running = s?.state === 'running';
  // A repeat's facts: while it runs, the status's (the pass under way); once it ended,
  // the value's, which came with its strip (a fast run sends no status at all)
  const repeat = f.repeats
    ? running
      ? (s.repeat ?? f.result?.repeat)
      : (f.result?.repeat ?? s?.repeat)
    : undefined;
  if (running) {
    // Run per item: its progress is items ("3,412 of 10,000 items")
    const lift = s.lift;
    states.push({
      kind: 'running',
      inner: s.inner,
      innerOp: s.innerOp,
      done: lift ? lift.done : (s.done ?? 0),
      total: lift ? lift.items : (s.total ?? 0),
      ...(lift
        ? { items: true }
        : s.search
          ? { search: s.search }
          : s.frames
            ? { frames: true }
            : {}),
      ...(repeat ? { repeat } : {}),
    });
  }

  // The node's own error: the engine's status, or the strip's request (the same error); an
  // error that came from upstream is that node's to show; a converter's on a wire into this node
  // is this node's too: the chip belongs to its wire
  const error = s?.state === 'error' ? s.error : f.result?.error;
  if (
    error &&
    (error.node === undefined ||
      error.node === f.nodeId ||
      (f.isChain && chainErrorTarget(f.nodeId, error.node) !== null) ||
      converterReceiver(error.node)?.node === f.nodeId)
  ) {
    const kind = errorKind(error.key);
    if (kind === 'noInput') {
      // Below, with the port it waits on
      if (!f.missingInput) states.push({ kind: 'noInput', error });
    } else if (kind === 'limit') states.push({ kind: 'limitError', error, innerOp: s?.innerOp });
    // Covered, or a secret without a value: the strip says so, and it's no fault
    else if (kind === 'input') states.push({ kind: 'inputError', error, innerOp: s?.innerOp });
    // Bypassed by a document without a pair: it doesn't run either, so no run's notes
    if (error.key === 'engine.errors.bypassNoPair') return states;
    // Repeated by a document without a pair: the same
    if (error.key === 'engine.errors.repeatNoPair') return states;
    if (error.key === 'engine.errors.repeatNeverFails') return states;
  }

  for (const draft of f.drafts ?? []) states.push({ kind: 'draft', draft });

  if (f.failingChecks?.length) states.push({ kind: 'checksFailed', checks: f.failingChecks });

  if (f.missingInput) states.push({ kind: 'noInput', port: f.missingInput });

  const cut = s?.cut ?? f.result?.cut;
  // A repeat stopped at its pass limit (2.7's limit error): the last pass kept, Run with 10×
  if (cut?.limit === 'passes' || cut?.limit === 'passSize')
    states.push({ kind: 'limitError', cut, ...(repeat ? { repeat } : {}) });
  else if (cut) states.push({ kind: 'cut', cut });
  if (f.truncated && !running) states.push({ kind: 'truncated', count: f.truncated.count });
  if (f.weakKey && !running) states.push({ kind: 'weakKey', weak: f.weakKey });

  if (repeat && !running) states.push({ kind: 'repeat', repeat });

  if (f.spec && f.host === 'web' && f.spec.engines.wasm === false) {
    states.push({ kind: 'desktopOnly' });
  }
  if (running && f.spilledBytes > 0) states.push({ kind: 'spilling', spilled: f.spilledBytes });
  if (f.spec && f.host === 'web' && !f.hideSpeedNotes) {
    const note = (f.spec.notes ?? []).find(n => n.engine === 'wasm' && n.kind === 'slower');
    if (note) states.push({ kind: 'slower', factor: note.factor });
    if (!f.multiThreaded) states.push({ kind: 'singleThreaded' });
  }

  return byPriority(states);
}

function byPriority(states: StatusState[]): StatusState[] {
  const order = (k: StatusKind) => STATUS_PRIORITY.indexOf(k);
  return states.sort((a, b) => order(a.kind) - order(b.kind));
}

/** The status state of each lineage case that says something (the others: nothing) */
const LINEAGE_KINDS: Partial<Record<LineageCase, StatusKind>> = {
  newerAtSource: 'chainNewer',
  changedHere: 'chainChangedHere',
  bothChanged: 'chainBothChanged',
  notInLibrary: 'chainNotInLibrary',
  madeByNewer: 'chainMadeByNewer',
  notShipped: 'chainNotShipped',
  sourceUnreadable: 'chainSourceUnreadable',
};

/** The states that are lines only: the icon never shows them (the strip, a badge, or nothing) */
const NO_GLYPH: ReadonlySet<StatusKind> = new Set<StatusKind>([
  'noInput',
  'repeat',
  'chainNotInLibrary',
  'chainMadeByNewer',
  'chainNotShipped',
]);

/** Whether a state has a glyph of its own */
export function hasGlyph(kind: StatusKind): boolean {
  return !NO_GLYPH.has(kind);
}

/**
 * The state's line offers *Turn on*: a bypassed node, or one a document bypasses that
 * can't be (the engine's bypassNoPair)
 */
export function offersTurnOn(state: StatusState): boolean {
  return (
    state.kind === 'bypassed' ||
    (state.kind === 'inputError' && state.error?.key === 'engine.errors.bypassNoPair')
  );
}

/**
 * The state's line offers *Turn off*: a node a document repeats that can't (the
 * engine's repeatNoPair)
 */
export function offersRepeatOff(state: StatusState): boolean {
  return (
    state.kind === 'inputError' &&
    (state.error?.key === 'engine.errors.repeatNoPair' ||
      state.error?.key === 'engine.errors.repeatNeverFails')
  );
}

/** The state's line offers *Run with 10×* (2.7): a repeat stopped at its pass limit */
export function offersRaise(state: StatusState): boolean {
  return (
    state.kind === 'limitError' &&
    (state.cut?.limit === 'passes' || state.cut?.limit === 'passSize')
  );
}

/**
 * The state the icon shows: the first with a glyph (noInput has none: the strip says it; nor has
 * repeat: the header's badge opens the popover; nor have the chain's normal cases)
 */
export function iconState(states: readonly StatusState[]): StatusState | null {
  return states.find(s => hasGlyph(s.kind)) ?? null;
}

/**
 * The time left of a run, in seconds, from its progress and when it started (shown after 1 s,
 * 4.5); null when it can't be told
 */
export function secondsLeft(done: number, total: number, elapsedMs: number): number | null {
  if (!(total > 0) || !(done > 0) || elapsedMs < 1000 || done >= total) return null;
  const rate = done / elapsedMs;
  return Math.max(1, Math.round((total - done) / rate / 1000));
}
