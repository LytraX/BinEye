/**
 * The result strip (bitsmixer-nodes.md 4.1): the size and the first 16 bytes of the node's value,
 * from one 64 KB window. It is what tells the user a step worked; the hex monitor is for looking
 * closer. It also says, quietly, why there's no value: no input, waiting for another node (its
 * strip dimmed, 4.5), cancelled (with Run), an error here or upstream. A repeating node's strip
 * says which pass it shows when it isn't the last ("pass 2 of 3").
 */
import { chainErrorText } from '@shared/tools/bitsmixer/chain-path';
import { converterReceiver } from '@shared/tools/bitsmixer/projection/converters';
import { hiddenOwner } from '@shared/tools/bitsmixer/projection/hidden-ids';
import React, { memo, useState } from 'react';
import cc from 'classcat';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { errorKind, errorText, opText, specOf, type ErrorKind } from '@shared/tools/bitsmixer/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { STRIP_BYTES } from '@/bitsmixer/engine/strip-sizes';
import { isWorking } from '@/bitsmixer/engine/cancellations';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput } from '@/bitsmixer/stores/ports';
import { converterOpAt, outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { isList } from '@shared/tools/bitsmixer/list-types';
import { listValue, useListFacts, type ListState } from '@/bitsmixer/features/lists/use-list';
import { ListStripContent } from '@/bitsmixer/features/lists/list-strip';
import { passNote } from '@shared/tools/bitsmixer/edit/repeat';
import { formatSize } from '@shared/utils/format-size';
import { firstLine } from '@shared/tools/bitsmixer/byte-text';
import { hexPairs } from '@shared/utils/hex';
import { isScalar } from '@shared/tools/bitsmixer/value-text';
import { hintProps } from '@ui/controls/hint-tooltip';
import { coveredText, coversOf } from '@/bitsmixer/features/secrets/covers';
import { nodeTitle } from './node-look';
import { waitedPortName } from './port-hover';
import { ScalarSummary } from './scalar-value';
import { useIsLate, useIsOld } from './use-is-late';
import { ownOutputsAsked, useFirstResult, useIsAged, usePortHeadResult } from './use-wired-source';
import { useErrorNodeTitle } from './error-node-title';
import { framesLine, searchLine } from './status/state-line';
import { RUNNING_DELAY_MS, useRunClock } from './status/use-run-clock';
import { asTr } from '@shared/tools/bitsmixer/tr';
import type { BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { useRecordFacts } from './record-facts';
import type { RecordFacts } from '@shared/tools/bitsmixer/record/record-facts';
import { RecordChip, recordChipText } from './record-in-view';
import { useRecordJson } from './record-json';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { PreviewSummary } from '@shared/tools/bitsmixer/op-spec';
import { useTextGrid } from './text-art';
import { imageText } from '@shared/tools/bitsmixer/image-text';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { HtmlErrorsNote } from './html-errors-note';
import { OutputFormatBadge } from './output-format-badge';
import styles from './bm-node.module.scss';
import { NodeActionButton } from './node-action-button';
import { StripWorking } from './strip-working';

interface ResultStripProps {
  ref?: React.Ref<HTMLDivElement>;
  nodeId: string;
  opId?: string;
  firstPortId?: string;
  label?: string;
  /** The output's name before its value, on a node with two or more outputs */
  name?: string;
  /** The name's hover where it has no row hover (a chain's, which may be cut) */
  nameTitle?: string;
  /** The output it shows: the first when absent (a list's, Query's Values: any) */
  port?: string;
  /** The node has nothing to give yet (a file node without its file) */
  idleText?: string;
  /**
   * What the strip shows of a value in place of its size and first bytes (a Query's matches:
   * their count); its states (no input, an error, waiting) stay the strip's
   */
  summary?: React.ReactNode;
  /** The output's type, for a node that isn't an op (the Number and List inputs) */
  type?: string;
  /**
   * A note after the size, or a record's count (Decode text's detected encoding; List archive's
   * and Extract file's format found on Detect), or after a number (Decode image's Orientation)
   */
  note?: React.ReactNode;
  valueSource?: string;
  /** A record's words from its whole JSON, in place of the JSON and its size (null: as any record) */
  recordText?: (json: string) => string | null;
  /** Words in the preview's place for a value whose start says nothing there (op.json's) */
  previewSummary?: PreviewSummary;
  /**
   * An error too long for the row takes two lines in it, for an op whose errors say where, and a
   * chain, whose errors name the node in it
   */
  errorOnTwoLines?: boolean;
  /** The errors that only say that there is no such output here: quiet words */
  absentErrors?: ReadonlySet<string>;
}

/**
 * Whether the pointer is over a part of the row with its own hover (a hint, marked
 * `data-bm-own-hint`, or an anchor): the row's own hover gives way to it
 */
function ownHintAt(row: HTMLElement, target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const own = target.closest('[data-bm-own-hint], [data-hint-anchor]');
  return own !== null && own !== row && row.contains(own);
}

/**
 * An op output's row's hover: its name, then what it gives (its port's texts), as an input's row
 * shows its name; null for an output with no texts (a node that isn't an op)
 */
export function outputHint(opId: string | undefined, port: string | undefined): string | null {
  if (!opId || !port) return null;
  const key = `tools.bitsmixer.ops.${opId}.ports.${port}`;
  if (!i18n.exists(`${key}.label`)) return null;
  const label = opText(opId, `ports.${port}.label`);
  return i18n.exists(`${key}.tooltip`)
    ? `${label}
${opText(opId, `ports.${port}.tooltip`)}`
    : label;
}

/**
 * The strip's line. A record's (with its facts) is its source's first line: the bytes before its
 * items, read as UTF-16 when its input was
 */
function textLine(head: Uint8Array, size: number | null, facts: RecordFacts | null): string {
  const line = facts
    ? firstLine(head.subarray(0, Math.min(head.length, facts.text)), facts.text, facts.utf16)
    : firstLine(head, size);
  return line.more ? `${line.text} …` : line.text;
}

/**
 * The status of a run that says how far it is on the strips (a search, an animation's frames), once
 * it has lasted as long as the status icon's ring waits; null for any other run
 */
function useLastingRun(nodeId: string): BmNodeStatus | null {
  const run = useEngineStore(s => {
    const status = s.status[nodeId];
    return status?.state === 'running' && (status.search || status.frames) ? status : null;
  });
  const since = useEngineStore(s => (run ? s.runningSince[nodeId] : undefined));
  const now = useRunClock(since);
  return since !== undefined && now - since >= RUNNING_DELAY_MS ? run : null;
}

/** Errors that are no fault: the strip says them in quiet words, and an instance names no node in it */
const QUIET_ERRORS: ReadonlySet<ErrorKind> = new Set(['noInput', 'covered', 'noSecret']);

function CoveredWord({ nodeId, port }: { nodeId: string; port: string }) {
  const { t } = useTranslation();
  const coveredBy = useEngineStore(s => coversOf(s.covered, nodeId, port));
  return (
    <span
      className={styles.stripQuiet}
      {...hintProps({ state: coveredText(coveredBy) })}
      data-bm-strip-covered
    >
      {t('tools.bitsmixer.covered.word')}
    </span>
  );
}

export const ResultStrip = memo(function ResultStrip({
  nodeId,
  opId,
  firstPortId,
  label,
  name,
  nameTitle,
  port,
  idleText,
  summary,
  type,
  note,
  valueSource,
  recordText,
  previewSummary,
  errorOnTwoLines,
  absentErrors,
  ref,
}: ResultStripProps) {
  const { t } = useTranslation();
  // The row's name shows from its own area only: a part with its own hint or anchor says its own
  const [overOwnHint, setOverOwnHint] = useState(false);
  const result = useFirstResult(nodeId);
  // A list: its count and first item, from its trailer. The output's type is the
  // sheet's (a list where the node runs per item)
  const firstPort = firstPortId ?? (opId ? specOf(opId)?.outputs[0]?.id : undefined);
  const shownPort = port ?? firstPort;
  const listType = useSheetStore(s =>
    shownPort ? outputTypeOf(s, { node: nodeId, port: shownPort }) : 'bytes'
  );
  const listOut = isList(type ?? listType);
  const otherPort = port !== undefined && port !== firstPort;
  const status = useEngineStore(s => s.status[nodeId]);
  const lasting = useLastingRun(nodeId);
  const searching = lasting?.search ? lasting : null;
  const cancelled = useEngineStore(s => s.cancelled[nodeId] === true);
  // Not while it works for a node behind it
  const saysCancelled = cancelled && !isWorking(status);
  const missing = useSheetStore(s => missingInput(s, nodeId, shownPort));
  const noInput = missing !== null;
  const waitsOn = useSheetStore(s =>
    missing === null
      ? null
      : waitedPortName(
          s.nodes.find(n => n.id === nodeId),
          missing
        )
  );
  // An input node's own source: without a value its body says why, and the strip
  // says where to look (or that the value isn't in the document), never "no input"
  const ownSource = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return n && (n.kind === 'input' || n.kind === 'file' || n.kind === 'input.list')
      ? n.source
      : null;
  });
  // A Number linked to Words has none where its link gives none
  const ownNumber = useSheetStore(s =>
    s.nodes.some(n => n.id === nodeId && n.kind === 'input.number')
  );
  const ownAbsent = useSourceStore(s => !!ownSource && !s.sources[ownSource]);
  const waitingOn = status?.state === 'waiting' ? status.waitingOn : undefined;
  // Null for a node deleted while the engine still says that this one waits for it, and for a step
  // of this node's own work (Read QR's facts), which would name the node on itself
  const waitingTitle = useSheetStore(s => {
    const owner = waitingOn && (hiddenOwner(waitingOn) || waitingOn);
    const on = owner && owner !== nodeId && s.nodes.find(n => n.id === owner);
    return on ? nodeTitle(on) : null;
  });
  // A `text` value shows its first line, not hex (bitsmixer-nodes.md 4.1); so does a `record`,
  // whose bytes start with the text it was parsed from (ENGINE.md, "Records")
  // The sheet's type: an output that follows its input (Item at, Join) is text when
  // that's text
  // Another output's own type (Find all's Count, Find bytes' Matches), not the first's
  const outType = type ?? (opId ? listType : undefined);
  const isBytes = (outType ?? 'bytes') === 'bytes' && !listOut;
  const isImage = outType === 'image';
  const isText = outType === 'text' || outType === 'record';
  const chainOutput = useSheetStore(s => {
    const node = s.nodes.find(n => n.id === nodeId);
    if (node?.kind !== 'chain') return null;
    const output = s.chains?.graph[node.definition.hash]?.outputs.find(p => p.port === shownPort);
    return output && !output.from ? 'unwired' : 'wired';
  });
  const independent = otherPort && chainOutput === 'wired';
  const unwired = chainOutput === 'unwired';
  const ownAsked = useEngineStore(s => ownOutputsAsked(nodeId, s.results[nodeId]));
  const synced = useEngineStore(s => s.keys[nodeId] !== undefined);
  const firstReady = !!result && !result.error && result.state !== 'error';
  const portResult = usePortHeadResult(
    otherPort && !listOut && !cancelled && (independent ? synced && !noInput : !unwired && ownAsked)
      ? nodeId
      : null,
    otherPort && !listOut ? (port ?? null) : null,
    isBytes
  );
  const portHead = portResult?.value;
  const valueReady = independent ? !!portHead : firstReady;
  const isRecordOut = outType === 'record' && !listOut;
  const facts = useRecordFacts(
    nodeId,
    !unwired && isRecordOut && summary === undefined,
    false,
    otherPort ? port : undefined
  );
  const json = useRecordJson(
    isRecordOut && (valueReady || !!portHead) ? nodeId : null,
    shownPort ?? null,
    false,
    true
  );
  const grid = useTextGrid(
    previewSummary === 'textArt' && valueReady ? nodeId : null,
    otherPort ? port : undefined
  );
  const image = useImageFacts(nodeId, otherPort ? port : undefined, isImage && valueReady);
  const readList = useListFacts(
    nodeId,
    otherPort ? port : undefined,
    !unwired && listOut && (otherPort ? !noInput && (!independent || synced) : valueReady)
  );
  const listOf = listValue(nodeId, otherPort ? port : undefined, useValueKey(nodeId));
  const isListCurrent = readList.state !== 'value' || readList.facts.of === listOf;
  const list: ListState = useIsLate(isListCurrent) ? { state: 'running' } : readList;
  const isListOld = useIsOld(isListCurrent);
  const isAged = useIsAged(nodeId);
  const isOld = (otherPort && !listOut ? portResult?.isOld : isAged) || json.isOld || isListOld;
  // What a Cancel left is no value: "≥ 0 B, empty" would stand there while the node works again
  const given = result?.state === 'cancelled' ? undefined : result;
  const shown =
    !otherPort || listOut
      ? given
      : portHead && independent
        ? { ...portHead, repeat: undefined }
        : result && portHead
          ? { ...result, ...portHead, formats: portHead.formats }
          : undefined;

  const portError = listOut && list.state === 'error' ? list.error : portResult?.error;
  // The first output can fail alone, and the node's error is then only that one's
  const hasOwnValue = otherPort && (listOut ? list.state === 'value' : portHead !== undefined);
  // An instance's state is an error when any output of it fails: its first one's is its result's
  const nodeError =
    status?.state === 'error' && chainOutput === null ? status.error : result?.error;
  const error = unwired
    ? undefined
    : independent
      ? portError
      : hasOwnValue
        ? undefined
        : otherPort
          ? (portError ?? nodeError)
          : nodeError;
  const chainError = useSheetStore(s => {
    const node = s.nodes.find(n => n.id === nodeId);
    if (node?.kind !== 'chain' || unwired) return null;
    if (!error || QUIET_ERRORS.has(errorKind(error.key))) return null;
    if (error.node && error.node !== nodeId && !error.node.startsWith(nodeId + '/')) return null;
    return chainErrorText(s, nodeId, error, status?.innerOp);
  });
  const errorNodeTitle = useErrorNodeTitle(error, nodeId);

  const recordWords =
    recordText && json.state === 'value' && json.size === json.head.length
      ? recordText(textLine(json.head, json.size, null))
      : null;

  let content: React.ReactNode;
  let tone: string | undefined;
  let working = false;
  if (idleText !== undefined) {
    content = <span className={styles.stripQuiet}>{idleText}</span>;
  } else if (chainError) {
    content = (
      <span
        className={styles.stripError}
        data-bm-two-lines={errorOnTwoLines || undefined}
        {...hintProps({ state: chainError })}
      >
        {chainError}
      </span>
    );
  } else if (noInput && (ownSource || ownNumber)) {
    content = (
      <span className={styles.stripQuiet} data-bm-strip-no-value={ownAbsent ? 'absent' : 'reason'}>
        {t(ownAbsent ? 'tools.bitsmixer.strip.absent' : 'tools.bitsmixer.strip.noValue')}
      </span>
    );
  } else if (noInput || unwired) {
    content = (
      <span className={styles.stripQuiet}>
        {waitsOn === null
          ? t('tools.bitsmixer.strip.noInput')
          : t('tools.bitsmixer.strip.noInputFor', { port: waitsOn })}
      </span>
    );
  } else if (saysCancelled) {
    content = (
      <>
        <span className={styles.stripQuiet}>{t('tools.bitsmixer.strip.cancelled')}</span>
        <NodeActionButton onClick={() => runtime.run(nodeId)}>
          {t('tools.bitsmixer.strip.run')}
        </NodeActionButton>
      </>
    );
  } else if (searching) {
    // In place of the last run's values, which would stand beside another input
    content = (
      <span className={styles.stripQuiet}>
        {otherPort ? t('tools.bitsmixer.strip.working') : searchLine(asTr(t), searching)}
      </span>
    );
  } else if (error && errorKind(error.key) === 'noInput') {
    content = <span className={styles.stripQuiet}>{t('tools.bitsmixer.strip.noInput')}</span>;
  } else if (error && errorKind(error.key) === 'covered') {
    content = <CoveredWord nodeId={nodeId} port={shownPort ?? 'out'} />;
  } else if (error && errorKind(error.key) === 'noSecret') {
    // It names the secret, which says more than the node before this one
    const text = errorText(error, opId);
    content = (
      <span
        className={cc([styles.stripError, styles.stripAbsent])}
        data-bm-two-lines
        {...hintProps({ state: text })}
        data-bm-strip-no-secret
      >
        {text}
      </span>
    );
  } else if (error && error.node && converterReceiver(error.node)?.node === nodeId) {
    // A converter's on a wire into this node: its error is this node's to show
    const text = errorText(error, converterOpAt(useSheetStore.getState(), error.node) ?? opId);
    content = (
      <span
        className={styles.stripError}
        data-bm-two-lines
        {...hintProps({ state: text })}
        data-bm-strip-converter-error
      >
        {text}
      </span>
    );
  } else if (error && error.node && error.node !== nodeId) {
    content = (
      <span className={styles.stripQuiet}>
        {t('tools.bitsmixer.strip.upstream', { node: errorNodeTitle })}
      </span>
    );
  } else if (error) {
    const text = errorText({ ...error, node: nodeId }, opId);
    content = (
      <span
        className={cc([styles.stripError, absentErrors?.has(error.key) && styles.stripAbsent])}
        data-bm-two-lines={errorOnTwoLines || undefined}
        {...hintProps({ state: text })}
      >
        {text}
      </span>
    );
  } else if (given && summary !== undefined) {
    const withJson = json.state === 'value' && json.head.length > 0;
    content = (
      <>
        {/* Beside a record's JSON, the count keeps its room, as a size does */}
        <span className={withJson ? styles.stripSize : styles.stripText}>{summary}</span>
        {note}
        {json.state === 'value' && json.head.length > 0 && (
          <span className={styles.stripText} data-bm-record-json>
            {textLine(json.head, json.size, null)}
          </span>
        )}
      </>
    );
  } else if (recordWords !== null) {
    content = (
      <span className={cc([styles.stripText, styles.stripFacts])} data-bm-record-words>
        {recordWords}
      </span>
    );
  } else if (isRecordOut && json.state === 'value') {
    const size =
      json.size !== null
        ? formatSize(json.size)
        : t('tools.bitsmixer.strip.atLeast', { size: formatSize(json.known) });
    const chip = facts ? recordChipText(facts) : null;
    const hint = chip
      ? t('tools.bitsmixer.record.jsonSizeFacts', { size, chip: chip.text, hint: chip.hint })
      : t('tools.bitsmixer.record.jsonSize', { size });
    content = (
      <>
        <span
          className={styles.stripSize}
          style={{ position: 'relative' }}
          data-bm-size
          data-bm-own-hint
        >
          {size}
          <HoverHint kind="state" hint={() => hint} />
        </span>
        {note}
        {facts?.htmlErrors !== undefined && facts.htmlErrors > 0 && (
          <HtmlErrorsNote nodeId={nodeId} facts={facts} />
        )}
        {json.head.length > 0 ? (
          <span className={styles.stripText} data-bm-record-json>
            {textLine(json.head, json.size, null)}
          </span>
        ) : (
          <span className={styles.stripQuiet}>{t('tools.bitsmixer.strip.empty')}</span>
        )}
        <PassNoteText facts={result?.repeat} />
      </>
    );
  } else if (isRecordOut && otherPort && json.state !== 'refused') {
    // Another output's record while its JSON is on its way: never its own bytes
    content = <StripWorking />;
  } else if (listOut && (result || otherPort)) {
    content = (
      <ListStripContent
        list={list}
        lift={result?.lift}
        opId={opId}
        {...(lasting?.frames ? { working: framesLine(asTr(t), lasting) } : {})}
      />
    );
  } else if (shown && isScalar(outType) && shown.head.length > 0) {
    // A number or a bool: its value, never its internal bytes
    content = (
      <>
        <ScalarSummary type={outType} bytes={shown.head} className={styles.stripText} />
        {note}
        <PassNoteText facts={shown.repeat} />
      </>
    );
  } else if (isImage && image) {
    // Its size and format: its first bytes are a pixel or two
    const facts = imageText(image, 'instead');
    content = (
      <span
        className={cc([styles.stripText, styles.stripFacts])}
        {...hintProps({ state: facts })}
        data-bm-image-facts
      >
        {facts}
      </span>
    );
  } else if (shown && !isImage) {
    const result = shown;
    const size =
      result.size !== null
        ? formatSize(result.size)
        : t('tools.bitsmixer.strip.atLeast', { size: formatSize(result.known) });
    content = (
      <>
        {facts && result.size !== null ? (
          <RecordChip facts={facts} className={styles.stripSize} />
        ) : (
          <span className={styles.stripSize}>{size}</span>
        )}
        {isBytes && !!result.formats?.matches.length && (
          <OutputFormatBadge node={nodeId} port={shownPort ?? 'out'} formats={result.formats} />
        )}
        {facts?.declared && result.size !== null && (
          <span
            className={styles.stripQuiet}
            {...hintProps({
              state: `${t('tools.bitsmixer.record.declared', { name: facts.declared })}.`,
              help: t('tools.bitsmixer.record.declaredHint'),
            })}
            data-bm-declared-note
          >
            {t('tools.bitsmixer.record.declared', { name: facts.declared })}
          </span>
        )}
        {note}
        {facts &&
          facts.htmlErrors !== undefined &&
          facts.htmlErrors > 0 &&
          result.size !== null && <HtmlErrorsNote nodeId={nodeId} facts={facts} />}
        {result.head.length > 0 && previewSummary === 'textArt' ? (
          <span className={styles.stripQuiet} data-bm-preview-summary="textArt">
            {grid
              ? t('tools.bitsmixer.strip.textArtGrid', {
                  columns: grid.columns,
                  lines: grid.lines,
                })
              : t('tools.bitsmixer.strip.textArt')}
          </span>
        ) : result.head.length > 0 && isText ? (
          <span className={styles.stripText}>{textLine(result.head, result.size, facts)}</span>
        ) : result.head.length > 0 ? (
          <span className={styles.stripHex}>
            {hexPairs(result.head.subarray(0, STRIP_BYTES))}
            {(result.size ?? Infinity) > STRIP_BYTES && ' …'}
          </span>
        ) : (
          <span className={styles.stripQuiet}>{t('tools.bitsmixer.strip.empty')}</span>
        )}
        <PassNoteText facts={result.repeat} />
      </>
    );
  } else {
    content = <StripWorking />;
    working = true;
  }
  if (waitingOn) tone = styles.stripWaiting;

  return (
    <div
      ref={ref}
      className={cc([styles.strip, tone, isOld && !cancelled && styles.stripOld])}
      data-node-canvas-port-row
      data-bm-result-node={nodeId}
      data-bm-result-port={shownPort}
      data-bm-old={isOld || undefined}
      onMouseOver={e => setOverOwnHint(ownHintAt(e.currentTarget, e.target))}
      onMouseLeave={() => setOverOwnHint(false)}
    >
      {opId && shownPort && (
        <HoverHint
          kind="both"
          stateHint={row => {
            const name = row?.querySelector<HTMLElement>('[data-bm-output-name]');
            return name && name.scrollWidth > name.clientWidth ? name.textContent : null;
          }}
          hint={() => outputHint(opId, shownPort)}
          placement="left"
          disabled={overOwnHint}
        />
      )}
      {name && (
        <span
          className={styles.stripName}
          {...(nameTitle ? hintProps({ state: nameTitle }) : {})}
          data-bm-output-name
        >
          {name}
        </span>
      )}
      {valueSource && shown && !noInput && !unwired && !error && !cancelled && (
        <span className={styles.stripSource} data-bm-value-source>
          {valueSource} ·
        </span>
      )}
      {content}
      {label && <span className={styles.chainOutputLabel}>{label}</span>}
      {waitingOn && (waitingTitle !== null || !working) && (
        <span className={styles.stripWaitingText}>
          {waitingTitle !== null
            ? t('tools.bitsmixer.strip.waiting', { node: waitingTitle })
            : t('tools.bitsmixer.strip.working')}
        </span>
      )}
    </div>
  );
});

/** "pass 2 of 3" after a repeating node's value, when it isn't the last pass */
function PassNoteText({ facts }: { facts: Parameters<typeof passNote>[0] }) {
  const { t } = useTranslation();
  const note = passNote(facts);
  if (!note) return null;
  return (
    <span className={styles.stripPass} data-bm-pass-note>
      {note.past
        ? t('tools.bitsmixer.repeat.pastNote', { of: note.of })
        : t('tools.bitsmixer.repeat.passNote', { pass: note.pass, of: note.of })}
    </span>
  );
}
