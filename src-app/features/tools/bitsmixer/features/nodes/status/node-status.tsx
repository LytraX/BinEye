/**
 * The status icon in a node's header (bitsmixer-nodes.md 4.4) and the progress bar along the
 * header's bottom edge (4.5). Each reads only its own node's entries in the engine store, so a
 * status event re-renders the icons of the nodes it names, never the node bodies.
 *
 * - Nothing when all is well. Otherwise the most important state's glyph, 12 px, in the header's
 *   text colour at 60 % (errors and warnings in their own colours); a click opens the popover with
 *   every state, one line each, with its actions.
 * - Running shows after 300 ms: the ring with the progress, × on hover to cancel, and the run's
 *   line (with the time left after 1 s) as its hover text.
 * - A repeating node has a quiet badge before the icon, "×3" (its passes, the one under
 *   way while it runs), which opens the same popover: the passes, why they stopped, a pass to
 *   give, *Last*; at the pass limit, *Run with 10×*.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { themeColor } from '@shared/theme/theme';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { TranslationKey } from '@i18n';
import { errorText, opText, opTitle, specOf } from '@/bitsmixer/engine/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { engineHost, webMultiThreaded } from '@/bitsmixer/engine/engine-client';
import { runtime } from '@/bitsmixer/engine/runtime';
import { inRun, useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { chainErrorTarget, chainErrorText, chainPath } from '@/bitsmixer/engine/chain-path';
import { openPath } from '@/bitsmixer/stores/open-chain';
import { setStep } from '@/bitsmixer/stores/chain-step';
import { flowOf, liftedPorts, missingInput } from '@/bitsmixer/stores/ports';
import { useCheckResults } from '@/bitsmixer/stores/check-results';
import { useRowSelection } from '@/bitsmixer/stores/row-selection';
import { isBypassed, passingPair } from '@/bitsmixer/stores/bypass';
import {
  REPEAT_MAX_LIMIT,
  REPEAT_SIZE_LIMIT,
} from '@shared/tools/bitsmixer/projection/repeat-form';
import { repeating } from '@/bitsmixer/stores/repeat';
import type { BmRepeatFacts } from '@shared/tools/bitsmixer/client/types';
import { alphabetName } from '@shared/tools/bitsmixer/alphabet';
import { formatSize } from '@/bitsmixer/utils/format';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useLineage, useLibraryStore } from '@/bitsmixer/stores/library-store';
import {
  addToLibrary,
  allowedActions,
  copyInstance,
  keepHere,
  openUpdateDialog,
  pushToLibrary,
} from '@/bitsmixer/features/library/library-actions';
import { ProgressRing, StatusGlyph } from './status-glyphs';
import { RepeatPasses } from './repeat-passes';
import {
  hasGlyph,
  iconState,
  offersRaise,
  offersRepeatOff,
  offersTurnOn,
  secondsLeft,
  SPEED_NOTES,
  statusStates,
  type ParamDraft,
  type StatusState,
} from './status-model';
import { caseText } from '@/bitsmixer/features/library/chain-row';
import { asTr } from '@/bitsmixer/utils/tr';
import styles from './status.module.scss';

/** A run shows its bar and ring only after this long, so a fast one never flickers (4.5) */
export const RUNNING_DELAY_MS = 300;

const COLORS = {
  error: themeColor('tools.bitsmixer.status.error'),
  warning: themeColor('tools.bitsmixer.status.warning'),
};

/** Re-renders when a run passes 300 ms, then every second (the time left) while it runs */
function useRunClock(since: number | undefined): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (since === undefined) return;
    const elapsed = performance.now() - since;
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(
      () => {
        setNow(performance.now());
        interval = setInterval(() => setNow(performance.now()), 500);
      },
      Math.max(0, RUNNING_DELAY_MS - elapsed)
    );
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [since]);
  return now;
}

/**
 * An op with an internal `truncated` output (Strings, past Most matches): whether it's
 * true for the value shown, and the op's Count then, read again when the value changes
 */
function useTruncated(
  nodeId: string,
  spec: OpSpec | undefined,
  result: StripResult | undefined
): { count: number } | null {
  const has = !!spec?.outputs.some(o => o.id === 'truncated' && o.internal && o.type === 'bool');
  const done = has && !!result && result.size !== null && !result.error;
  const key = done ? (result?.key ?? '') : null;
  const [value, setValue] = useState<{ count: number } | null>(null);
  useEffect(() => {
    setValue(null);
    if (key === null) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const t = await client.request(nodeId, 'truncated', 0, 8, { priority: 8 }).result;
        if (gone || t.bytes[0] !== 1) return;
        const c = await client.request(nodeId, 'count', 0, 64, { priority: 8 }).result;
        const n = readNumber(c.bytes);
        if (!gone) setValue({ count: n?.kind === 'integer' ? Number(n.value) : 0 });
      } catch {
        // No value: no note
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, key]);
  return value;
}

/**
 * An op with an internal `weakKey` number output (DES encrypt and decrypt): why its key
 * is weak (1 weak, 2 semi-weak, 3 a 3DES key whose parts cancel), 0 for none, read again when the
 * value changes. A note: the standard accepts these keys, and so does the op
 */
function useWeakKey(
  nodeId: string,
  spec: OpSpec | undefined,
  result: StripResult | undefined
): number | null {
  const has = !!spec?.outputs.some(o => o.id === 'weakKey' && o.internal && o.type === 'number');
  const done = has && !!result && result.size !== null && !result.error;
  const key = done ? (result?.key ?? '') : null;
  const [value, setValue] = useState<number | null>(null);
  useEffect(() => {
    setValue(null);
    if (key === null) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const w = await client.request(nodeId, 'weakKey', 0, 64, { priority: 8 }).result;
        const n = readNumber(w.bytes);
        if (!gone && n?.kind === 'integer' && Number(n.value) > 0) setValue(Number(n.value));
      } catch {
        // No value: no note
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, key]);
  return value;
}

function useNodeStates(nodeId: string, spec: OpSpec | undefined) {
  const status = useEngineStore(s => s.status[nodeId]);
  const result = useEngineStore(s => s.results[nodeId]);
  const since = useEngineStore(s => s.runningSince[nodeId]);
  const spilledBytes = useEngineStore(s => s.spilledBytes);
  const hideSpeedNotes = useSheetStore(s => s.hideSpeedNotes);
  const missing = useSheetStore(s => missingInput(s, nodeId));
  const chain = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return n?.kind === 'chain' || (n?.kind === 'opaque' && n.raw.type === 'chain') ? n : null;
  });
  const bypassed = useSheetStore(s => passingPair(s.nodes.find(n => n.id === nodeId)) !== null);
  const repeats = useSheetStore(s => repeating(s.nodes.find(n => n.id === nodeId)));
  // A readable instance against its source: the library, or this BinEye
  const lineage = useLineage(chain?.kind === 'chain' ? chain.definition : undefined);
  const mark = useMemo(
    () => (lineage ? { case: lineage.case, origin: lineage.origin } : null),
    [lineage]
  );
  const drafts = useParamDraftsOf(nodeId, spec);
  // A Check monitor's checks that didn't pass
  const failingChecks = useCheckResults(s => s.failing[nodeId]);
  // An op that stopped at its own most (Strings)
  const truncated = useTruncated(nodeId, spec, result);
  // A DES key that's weak
  const weakKey = useWeakKey(nodeId, spec, result);
  const now = useRunClock(since);
  // A fused run's nodes take turns at "running": the node stays in its run between its turns
  const running = since !== undefined && inRun(useEngineStore.getState(), nodeId, now);
  const shownStatus = useMemo(
    () =>
      running && status && status.state !== 'running'
        ? { ...status, state: 'running' as const }
        : status,
    [running, status]
  );
  const states = useMemo(
    () =>
      statusStates({
        nodeId,
        isChain: !!chain,
        chainNotice: chain?.chainNotice,
        lineage: mark,
        status: shownStatus,
        result,
        spec,
        host: engineHost(),
        multiThreaded: webMultiThreaded(),
        spilledBytes,
        hideSpeedNotes,
        missingInput: missing,
        drafts,
        bypassed,
        repeats,
        failingChecks,
        truncated,
        weakKey,
      }),
    [
      nodeId,
      chain,
      mark,
      shownStatus,
      result,
      spec,
      spilledBytes,
      hideSpeedNotes,
      missing,
      drafts,
      bypassed,
      repeats,
      failingChecks,
      truncated,
      weakKey,
    ]
  );
  const runningShown = since !== undefined && now - since >= RUNNING_DELAY_MS;
  const shown = runningShown ? states : states.filter(s => s.kind !== 'running');
  return { states: shown, elapsed: since === undefined ? 0 : now - since };
}

/**
 * The node's parameters whose field holds a refused text (param-drafts.ts), each with the value
 * the engine still has: the stored one, or the spec's default when a sheet has none
 */
function useParamDraftsOf(nodeId: string, spec: OpSpec | undefined): ParamDraft[] | undefined {
  const forNode = useParamDrafts(s => s.drafts[nodeId]);
  const params = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return n?.kind === 'op' ? n.params : undefined;
  });
  return useMemo(() => {
    if (!forNode || !spec) return undefined;
    return Object.entries(forNode).map(([param, problem]) => {
      const stored = params?.[param];
      const fallback = spec.params.find(p => p.id === param)?.default;
      return {
        param,
        problem,
        kept: typeof stored === 'string' ? stored : typeof fallback === 'string' ? fallback : '',
      };
    });
  }, [forNode, params, spec]);
}

/** A draft's line: the parameter, its problem, and what the output uses (an alphabet by name) */
function draftLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  opId: string,
  draft: ParamDraft
): string {
  const p = specOf(opId)?.params.find(x => x.id === draft.param);
  const values = {
    param: opText(opId, `params.${draft.param}.label`),
    problem: draft.problem,
    value: draft.kept,
  };
  if (!p?.alphabet) return t('tools.bitsmixer.status.draft', values);
  const name = alphabetName(p.alphabet.size, draft.kept);
  if (name && p.visibleWhen) {
    const full = opText(opId, `params.${p.visibleWhen.param}.values.${name}`);
    const cut = full.indexOf(' (');
    return t('tools.bitsmixer.status.draftNamed', {
      ...values,
      name: cut > 0 ? full.slice(0, cut) : full,
    });
  }
  return t('tools.bitsmixer.status.draftAlphabet', values);
}

/** A cut's limit in words: the engine names it (outputBudget, time, maxInput) */
function cutLimitKey(limit: string | undefined): TranslationKey {
  return (
    limit === 'outputBudget' || limit === 'time' || limit === 'maxInput'
      ? `tools.bitsmixer.status.limits.${limit}`
      : 'tools.bitsmixer.status.limits.other'
  ) as TranslationKey;
}

/** Where a cut stopped: a size for a budget (the engine gives bytes), as it is otherwise */
function cutValue(cut: { limit: string; value: string } | undefined): string {
  if (!cut) return '';
  const n = Number(cut.value);
  return cut.limit !== 'time' && Number.isFinite(n) ? formatSize(n) : cut.value;
}

function timeText(t: (key: TranslationKey, v?: Record<string, unknown>) => string, s: number) {
  return s < 90
    ? t('tools.bitsmixer.status.seconds', { n: s })
    : t('tools.bitsmixer.status.minutes', { n: Math.round(s / 60) });
}

/** An instance's error inside it: the path to open and the node to select there */
function errorTarget(nodeId: string, state: StatusState) {
  const error = (state as { error?: { node?: string } }).error;
  return error?.node ? chainErrorTarget(nodeId, error.node) : null;
}

/** One state's line in the popover (and the running ring's hover text) */
export function stateLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  state: StatusState,
  nodeId: string,
  opId: string | undefined,
  title: string,
  elapsedMs: number
): string {
  const tr = asTr(t);
  switch (state.kind) {
    case 'chainOpaque':
    case 'chainChanged':
      return state.notice ? t(state.notice.key, state.notice.values) : '';
    case 'running': {
      const done = state.done ?? 0;
      const total = state.total ?? 0;
      // A chain run per item or repeating: its own name, with the item ("item 312 of 10,000")
      // or the pass; inlined, the inner node that runs
      const sheet = currentSheet();
      const shown = sheet.nodes.find(n => n.id === nodeId);
      const typing = shown?.kind === 'chain' ? flowOf(sheet, nodeId).typing : undefined;
      const group =
        shown?.kind === 'chain' &&
        !isBypassed(shown) &&
        (repeating(shown) || (typing?.ok && typing.lifted));
      const inner = group ? null : chainPath(sheet, nodeId, state.inner, state.innerOp);
      if (inner) title = inner.titles.join(' › ');
      if (group) {
        const item =
          state.items && total > 0
            ? t('tools.bitsmixer.list.chainProgress' as TranslationKey, {
                item: Math.min(done + 1, Math.max(total, 1)).toLocaleString('en-US'),
                items: total.toLocaleString('en-US'),
              })
            : '';
        if (state.repeat) {
          const pass = t('tools.bitsmixer.repeat.running', {
            node: title,
            pass: state.repeat.passes || 1,
          });
          return item ? `${pass}, ${item}` : pass;
        }
        return item
          ? `${title}: ${item}`
          : t('tools.bitsmixer.status.runningUnknown', { node: title });
      }
      // A repeat: the pass under way, with that pass's progress
      if (state.repeat) {
        const pass = state.repeat.passes || 1;
        return total > 0
          ? t('tools.bitsmixer.repeat.runningOf', {
              node: title,
              pass,
              done: formatSize(done),
              total: formatSize(total),
            })
          : t('tools.bitsmixer.repeat.running', { node: title, pass });
      }
      if (!(total > 0)) return t('tools.bitsmixer.status.runningUnknown', { node: title });
      // Run per item: "3,412 of 10,000 items"
      if (state.items) {
        return `${title}: ${t('tools.bitsmixer.list.progress' as TranslationKey, {
          done: done.toLocaleString('en-US'),
          items: total.toLocaleString('en-US'),
        })}`;
      }
      const left = secondsLeft(done, total, elapsedMs);
      const values = { node: title, done: formatSize(done), total: formatSize(total) };
      return left === null
        ? t('tools.bitsmixer.status.running', values)
        : t('tools.bitsmixer.status.runningLeft', { ...values, time: timeText(t, left) });
    }
    case 'inputError':
    case 'limitError': {
      if (state.cut?.limit === 'passes') {
        return t('tools.bitsmixer.repeat.limit', { max: Number(state.cut.value).toLocaleString() });
      }
      if (state.cut?.limit === 'passSize') {
        // The size limit: the pass that would pass it, and the last kept
        const r = state.repeat;
        return t('tools.bitsmixer.repeat.sizeLimit', {
          size: formatSize(Number(state.cut.value)),
          pass: r?.passes ?? '',
          last: r?.last ?? '',
        });
      }
      if (!state.error) return '';
      const sheet = currentSheet();
      return sheet.nodes.some(n => n.id === nodeId && n.kind === 'chain')
        ? chainErrorText(sheet, nodeId, state.error, state.innerOp)
        : errorText({ ...state.error, node: nodeId }, opId);
    }
    case 'checksFailed':
      // A plural (checksFailed_one, _other): its base key isn't one of the typed keys
      return t('tools.bitsmixer.status.checksFailed' as never, {
        count: state.checks?.length ?? 0,
      });
    case 'repeat':
      return state.repeat ? stopLine(t, state.repeat, nodeId, opId) : '';
    case 'noInput':
      if (state.port) {
        return t('tools.bitsmixer.status.noInput', {
          port: opId ? opText(opId, `ports.${state.port}.label`) : state.port,
        });
      }
      return state.error ? errorText({ ...state.error, node: nodeId }, opId) : '';
    case 'cut':
      return t('tools.bitsmixer.status.cut', {
        size: cutValue(state.cut),
        limit: t(cutLimitKey(state.cut?.limit)),
      });
    case 'truncated':
      return t('tools.bitsmixer.status.truncatedRuns', {
        count: (state.count ?? 0).toLocaleString('en-US'),
      });
    case 'weakKey':
      return t(
        state.weak === 1
          ? 'tools.bitsmixer.status.weakKey'
          : state.weak === 2
            ? 'tools.bitsmixer.status.semiWeakKey'
            : 'tools.bitsmixer.status.singleDesKey'
      );
    case 'desktopOnly':
      return t('tools.bitsmixer.status.desktopOnly');
    case 'spilling':
      return t('tools.bitsmixer.status.spilling', { size: formatSize(state.spilled ?? 0) });
    case 'slower':
      return t('tools.bitsmixer.status.slower', { factor: state.factor ?? '' });
    case 'singleThreaded':
      return t('tools.bitsmixer.status.singleThreaded');
    case 'draft':
      return state.draft && opId ? draftLine(t, opId, state.draft) : '';
    case 'bypassed':
      return t('tools.bitsmixer.status.bypassed');
    case 'chainNewer':
    case 'chainChangedHere':
    case 'chainBothChanged':
    case 'chainNotInLibrary':
    case 'chainMadeByNewer':
    case 'chainNotShipped':
      return caseText(tr, MARK_CASES[state.kind], sourceName(state)) ?? '';
    case 'chainSourceUnreadable': {
      const node = currentSheet().nodes.find(n => n.id === nodeId);
      const entry =
        node?.kind === 'chain'
          ? useLibraryStore.getState().entries?.find(e => e.id === node.definition.id)
          : undefined;
      const reason =
        entry && !entry.ok ? t(entry.reason.key as TranslationKey, entry.reason.values) : '';
      return caseText(tr, 'sourceUnreadable', 'library', reason) ?? '';
    }
    default:
      return '';
  }
}

/** The case each mark's state says, in the one vocabulary of cases */
const MARK_CASES = {
  chainNewer: 'newerAtSource',
  chainChangedHere: 'changedHere',
  chainBothChanged: 'bothChanged',
  chainNotInLibrary: 'notInLibrary',
  chainMadeByNewer: 'madeByNewer',
  chainNotShipped: 'notShipped',
} as const;

/** The source a chain's mark names: BinEye for a built-in chain, else the library */
function sourceName(state: StatusState): 'library' | 'builtIn' {
  return state.origin === 'builtIn' ? 'builtIn' : 'library';
}

/** A chain's mark's actions, by its case (bitsmixer-chains.md 5.2) */
function chainActions(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  state: StatusState,
  nodeId: string
): { key: string; label: string; run: () => void }[] {
  const builtIn = state.origin === 'builtIn';
  const review = (label: string) => ({
    key: 'review',
    label: t(label as TranslationKey),
    run: () => void openUpdateDialog(nodeId, 'update'),
  });
  switch (state.kind) {
    case 'chainNewer':
      return [review('tools.bitsmixer.library.action.reviewUpdate')];
    case 'chainBothChanged':
      return [review('tools.bitsmixer.library.action.review')];
    case 'chainChangedHere':
      return [
        ...(builtIn
          ? [
              {
                key: 'copy',
                label: t('tools.bitsmixer.library.action.useCopy'),
                run: () => copyInstance(nodeId),
              },
            ]
          : [
              {
                key: 'push',
                label: t('tools.bitsmixer.library.action.push'),
                run: () => void pushToLibrary(nodeId),
              },
              {
                key: 'keep',
                label: t('tools.bitsmixer.library.action.keep'),
                run: () => keepHere(nodeId),
              },
            ]),
        {
          key: 'revert',
          label: t(`tools.bitsmixer.library.action.revert.${sourceName(state)}` as TranslationKey),
          run: () => void openUpdateDialog(nodeId, 'revert'),
        },
      ];
    case 'chainNotInLibrary':
      return [
        {
          key: 'add',
          label: t('tools.bitsmixer.library.action.add'),
          run: () => void addToLibrary(nodeId),
        },
      ];
    default:
      return [];
  }
}

/** Why a repeat stopped, in words */
function stopLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  facts: BmRepeatFacts,
  nodeId: string,
  opId: string | undefined
): string {
  const pass = facts.passes;
  const last = facts.last ?? 0;
  const error = facts.error ? errorText({ ...facts.error, node: nodeId }, opId) : '';
  switch (facts.stop) {
    case 'fails':
      return t('tools.bitsmixer.repeat.stop.fails', { pass, last, error });
    case 'same':
      return last === pass && pass === 1
        ? t('tools.bitsmixer.repeat.stop.sameFirst')
        : t('tools.bitsmixer.repeat.stop.same', { pass, last });
    case 'text':
      return last === 1 && pass === 1
        ? t('tools.bitsmixer.repeat.stop.textFirst')
        : t('tools.bitsmixer.repeat.stop.text', { pass, last });
    case 'count':
      return t('tools.bitsmixer.repeat.stop.count', { last });
    case 'time':
      return t('tools.bitsmixer.repeat.stop.time', { last });
    case 'error':
      return t('tools.bitsmixer.repeat.stop.error', { pass, error });
    case 'max':
    case 'size':
      // The limit's own line says it (limitError)
      return '';
    default:
      return t('tools.bitsmixer.repeat.stop.other', { last });
  }
}

/** The badge's count: the last pass that counts, or the pass under way; null before a run */
function badgeCount(facts: BmRepeatFacts | undefined): number | null {
  if (!facts) return null;
  if (facts.last !== undefined) return facts.last;
  return facts.passes > 0 ? facts.passes : null;
}

interface NodeStatusProps {
  nodeId: string;
  /** The node's op, when it is one */
  opId?: string;
  /** The node's title, for the running line */
  title: string;
  rows?: readonly { id: string; label: string }[];
}

function NodeStatusComponent({ nodeId, opId, title, rows }: NodeStatusProps) {
  const readOnly = useOpenChain(shownReadOnly);
  const { t } = useTranslation();
  const tt = t as unknown as (key: TranslationKey, v?: Record<string, unknown>) => string;
  const spec = opId ? specOf(opId) : undefined;
  const { states, elapsed } = useNodeStates(nodeId, spec);
  const icon = iconState(states);
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const badgeRef = useRef<HTMLSpanElement>(null);
  const [openedAt, setOpenedAt] = useState<'icon' | 'badge'>('icon');
  const mode = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return repeating(n) ? n.repeat : null;
  });
  const status = useEngineStore(s => s.status[nodeId]);
  const result = useEngineStore(s => s.results[nodeId]);
  // Run per item: the ports that get a list, for the each badge
  const lifted = useSheetStore(s => liftedPorts(s, nodeId).join(','));
  // While it runs the status's facts (the pass under way), else the value's (statusStates' rule)
  const facts = mode
    ? status?.state === 'running'
      ? (status.repeat ?? result?.repeat)
      : (result?.repeat ?? status?.repeat)
    : undefined;

  if (!icon && !mode && !lifted) return null;
  const label = t('tools.bitsmixer.status.label');

  // Keep the header's drag from starting on the icon
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  // Enter or Space on the icon or the badge opens the popover, as a click does
  const byKeys = (at: 'icon' | 'badge') => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    setOpenedAt(at);
    setOpen(o => !o || openedAt !== at);
  };

  // A repeating node's badge, before the icon: "×3"; it opens the popover
  const count = badgeCount(facts);
  const badge = mode ? (
    <span
      ref={badgeRef}
      className={cc([styles.badge, open && openedAt === 'badge' && styles.open])}
      role="button"
      aria-label={t('tools.bitsmixer.repeat.badgeHint')}
      aria-haspopup="dialog"
      aria-expanded={open && openedAt === 'badge'}
      data-bm-repeat-badge={nodeId}
      data-export="skip"
      tabIndex={0}
      onKeyDown={byKeys('badge')}
      onMouseDown={stop}
      onClick={e => {
        e.stopPropagation();
        setOpenedAt('badge');
        setOpen(o => !o || openedAt !== 'badge');
      }}
    >
      {count === null
        ? t('tools.bitsmixer.repeat.badgeIdle')
        : t('tools.bitsmixer.repeat.badge', { count })}
      <HoverHint hint={() => t('tools.bitsmixer.repeat.badgeHint')} />
    </span>
  ) : null;

  // The each badge (bitsmixer-lists.md 2.4): "each · 12", the rule on hover
  const lift =
    status?.state === 'running' ? (status.lift ?? result?.lift) : (result?.lift ?? status?.lift);
  const eachBadge = lifted ? (
    <span
      className={cc([styles.badge, styles.eachBadge])}
      data-bm-each-badge={nodeId}
      data-export="skip"
      onMouseDown={stop}
    >
      {lift && lift.items > 0
        ? t('tools.bitsmixer.list.eachCount', { n: lift.items.toLocaleString('en-US') })
        : t('tools.bitsmixer.list.each')}
      <HoverHint
        hint={() =>
          t('tools.bitsmixer.list.eachHint', {
            ports: lifted
              .split(',')
              .map(p =>
                opId
                  ? opText(
                      opId,
                      specOf(opId)?.params.some(q => q.id === p)
                        ? `params.${p}.label`
                        : `ports.${p}.label`
                    )
                  : p
              )
              .join(', '),
          })
        }
      />
    </span>
  ) : null;

  if (icon?.kind === 'running') {
    const fraction = icon.total && icon.total > 0 ? (icon.done ?? 0) / icon.total : null;
    const ring = (
      <span
        className={cc([styles.icon, styles.ring])}
        role="button"
        aria-label={t('tools.bitsmixer.status.cancel')}
        data-export="skip"
        onMouseDown={stop}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={e => {
          e.stopPropagation();
          runtime.cancel(nodeId);
        }}
      >
        <ProgressRing fraction={fraction} hovered={hovered} />
        <HoverHint
          hint={() =>
            // Every state's line (the popover can't open while the ring cancels), then the action
            [
              ...states.map(s => stateLine(tt, s, nodeId, opId, title, elapsed)),
              t('tools.bitsmixer.status.cancelHint'),
            ]
              .filter(Boolean)
              .join('\n')
          }
        />
      </span>
    );
    return (
      <>
        {eachBadge}
        {badge}
        {ring}
      </>
    );
  }

  const tone =
    icon?.kind === 'inputError' || icon?.kind === 'limitError' || icon?.kind === 'checksFailed'
      ? styles.alert
      : styles.quiet;
  const shownStates = states.filter(s => s.kind !== 'repeat' || s.repeat);
  const actionsOf = new Map(
    shownStates.map(s => [s, allowedActions(chainActions(tt, s, nodeId), readOnly)])
  );

  return (
    <>
      {eachBadge}
      {badge}
      {icon && (
        <span
          ref={anchor}
          className={cc([styles.icon, tone, open && openedAt === 'icon' && styles.open])}
          role="button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open && openedAt === 'icon'}
          data-bm-status-kind={icon.kind}
          data-export="skip"
          tabIndex={0}
          onKeyDown={byKeys('icon')}
          onMouseDown={stop}
          onClick={e => {
            e.stopPropagation();
            setOpenedAt('icon');
            setOpen(o => !o || openedAt !== 'icon');
          }}
        >
          <StatusGlyph kind={icon.kind} colors={COLORS} />
        </span>
      )}
      <ContextMenu
        open={open && shownStates.length > 0}
        anchorEl={openedAt === 'badge' || !icon ? badgeRef.current : anchor.current}
        placement="bottom-start"
        onClose={() => {
          setOpen(false);
          setWhy(null);
        }}
      >
        <ContextMenu.Surface>
          <div className={styles.popover} role="dialog" aria-label={label} onMouseDown={stop}>
            {shownStates.map((state, i) => (
              <div
                key={`${state.kind}:${i}`}
                className={cc([styles.line, state.kind === 'repeat' && styles.repeatLine])}
              >
                <span className={cc([styles.lineGlyph, state.kind === icon?.kind && styles.top])}>
                  {!hasGlyph(state.kind) ? (
                    <span className={styles.noGlyph} />
                  ) : (
                    <StatusGlyph kind={state.kind} colors={COLORS} />
                  )}
                </span>
                <span className={styles.lineText}>
                  {stateLine(tt, state, nodeId, opId, opId ? opTitle(opId) : title, elapsed)}
                  {state.kind === 'repeat' && state.repeat && mode && (
                    <RepeatPasses nodeId={nodeId} facts={state.repeat} mode={mode} />
                  )}
                  {/* A Check monitor's rows that didn't pass: a click selects one */}
                  {state.kind === 'checksFailed' && (
                    <span className={styles.checkRows} data-bm-status-checks={nodeId}>
                      {(state.checks ?? []).map(r => (
                        <button
                          key={r.id}
                          type="button"
                          className={cc([styles.checkRow, r.notChecked && styles.checkRowGrey])}
                          data-bm-status-check={r.id}
                          // A name stands for its row here: its words on hover
                          title={
                            r.expression
                              ? `${r.expression}\n${t('tools.bitsmixer.status.checksFailedHint')}`
                              : t('tools.bitsmixer.status.checksFailedHint')
                          }
                          onClick={() => {
                            useRowSelection.getState().selectRow(nodeId, r.id);
                            setOpen(false);
                          }}
                        >
                          {r.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {(state.kind === 'inputError' || state.kind === 'limitError') &&
                    !!rows?.length && (
                      <span className={styles.checkRows}>
                        {rows.map(row => (
                          <button
                            key={row.id}
                            type="button"
                            className={styles.checkRow}
                            data-bm-status-row={row.id}
                            onClick={() => {
                              useRowSelection.getState().selectRow(nodeId, row.id);
                              setOpen(false);
                            }}
                          >
                            {row.label}
                          </button>
                        ))}
                      </span>
                    )}
                  {(actionsOf.get(state) ?? []).length > 0 && (
                    <span className={styles.chainActions} data-bm-chain-mark={state.kind}>
                      {(actionsOf.get(state) ?? []).map(a => (
                        <button
                          key={a.key}
                          type="button"
                          className={styles.action}
                          data-bm-chain-action={a.key}
                          onClick={() => {
                            setOpen(false);
                            a.run();
                          }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {why === state.kind && (
                    <span className={styles.why}>
                      {state.kind === 'slower'
                        ? t('tools.bitsmixer.status.whySlower')
                        : t('tools.bitsmixer.status.whySingle')}
                    </span>
                  )}
                </span>
                {errorTarget(nodeId, state) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-open-at={nodeId}
                      onClick={() => {
                        const target = errorTarget(nodeId, state);
                        setOpen(false);
                        if (!target) return;
                        openPath(target.path, target.node);
                        // On the item (or the pass) that failed, in the breadcrumb's stepper
                        const values = (state as { error?: { values?: Record<string, string> } })
                          .error?.values;
                        if (values?.item) setStep({ item: Number(values.item) });
                        if (values?.pass) setStep({ pass: Number(values.pass) });
                      }}
                    >
                      {t('tools.bitsmixer.chainEdit.openAt')}
                    </button>
                  </span>
                )}
                {offersTurnOn(state) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-turn-on={nodeId}
                      onClick={() => {
                        useSheetStore.getState().setBypass([nodeId], false);
                        setOpen(false);
                      }}
                    >
                      {t('tools.bitsmixer.status.turnOn')}
                    </button>
                  </span>
                )}
                {offersRepeatOff(state) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-repeat-off={nodeId}
                      onClick={() => {
                        useSheetStore.getState().setRepeat([nodeId], null);
                        setOpen(false);
                      }}
                    >
                      {t('tools.bitsmixer.status.turnOff')}
                    </button>
                  </span>
                )}
                {offersRaise(state) && mode && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-repeat-raise={nodeId}
                      onClick={() => {
                        if (state.cut?.limit === 'passSize') {
                          const size = Math.min(REPEAT_SIZE_LIMIT, Number(state.cut.value) * 10);
                          useSheetStore.getState().setRepeat([nodeId], { maxSize: size });
                        } else {
                          const max = Math.min(REPEAT_MAX_LIMIT, mode.max * 10);
                          useSheetStore.getState().setRepeat([nodeId], { max });
                        }
                        setOpen(false);
                      }}
                    >
                      {t('tools.bitsmixer.repeat.raise')}
                    </button>
                  </span>
                )}
                {SPEED_NOTES.has(state.kind) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      onClick={() => setWhy(w => (w === state.kind ? null : state.kind))}
                    >
                      {t('tools.bitsmixer.status.why')}
                    </button>
                  </span>
                )}
              </div>
            ))}
            {states.some(s => SPEED_NOTES.has(s.kind)) && (
              <button
                type="button"
                className={cc([styles.action, styles.footer])}
                onClick={() => {
                  useSheetStore.getState().setHideSpeedNotes(true);
                  setOpen(false);
                }}
              >
                {t('tools.bitsmixer.status.hideSpeedNotes')}
              </button>
            )}
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}

export const NodeStatus = memo(NodeStatusComponent);

/**
 * The 2 px bar along the header's bottom edge while the node runs (4.5), after 300 ms:
 * determinate when the engine reports bytes done of a known total
 */
function ProgressBarComponent({ nodeId }: { nodeId: string }) {
  const status = useEngineStore(s => s.status[nodeId]);
  const since = useEngineStore(s => s.runningSince[nodeId]);
  const now = useRunClock(since);
  const running = since !== undefined && inRun(useEngineStore.getState(), nodeId, now);
  if (!running || !status || since === undefined || now - since < RUNNING_DELAY_MS) return null;
  const total = status.total ?? 0;
  const fraction = total > 0 ? Math.min(1, (status.done ?? 0) / total) : null;
  return (
    <span className={styles.bar} data-export="skip" aria-hidden>
      {fraction === null ? (
        <span className={styles.barIndeterminate} />
      ) : (
        <span className={styles.barFill} style={{ width: `${fraction * 100}%` }} />
      )}
    </span>
  );
}

export const ProgressBar = memo(ProgressBarComponent);
