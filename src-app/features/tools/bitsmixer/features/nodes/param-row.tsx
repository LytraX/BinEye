import { againHistoryStep, flushHistory, historyTyping } from '@/bitsmixer/stores/history';
/**
 * One parameter's row of an op node (bitsmixer-nodes.md 4.1, 4.2): its label left, with the
 * parameter's description as its hover text, and its control right, the one its spec names. A
 * parameter that can be wired has its type's port at the row's left edge (the op node anchors it
 * to the row), faded until wired; wired, the control shows the wired value, disabled.
 */
import cc from 'classcat';
import React, { memo, useCallback, useState } from 'react';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import Select from '@mui/joy/Select';
import Option from '@mui/joy/Option';
import Checkbox from '@mui/joy/Checkbox';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { nodePortHover } from './port-hover';
import { hintProps } from '@ui/controls/hint-tooltip';
import { AmountStepper } from '@ui/controls/amount-stepper/amount-stepper';
import { BytesField } from '@ui/controls/bytes-field/bytes-field';
import { TextField } from '@ui/controls/text-field/text-field';
import { bytesToHex } from '@shared/utils/hex';
import { RegexField } from './regex-field';
import { DatePatternField } from './date-pattern-field';
import { FakeFields } from '../fake-fields/fake-fields';
import { ParamAction } from './param-action';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';
import { alphabetProblem } from '@shared/tools/bitsmixer/alphabet';
import { ChannelSwitches } from '@ui/controls/channel-switches/channel-switches';
import { Segmented } from '@ui/controls/segmented/segmented';
import { ALL_CHANNELS, isChannelSet } from '@shared/domain/channels';
import { HoverHint, CutHint } from '@ui/controls/hint-tooltip';
import selectStyles from '@ui/controls/borderless-select/borderless-select.module.scss';
import { errorKind, opText, valueTexts } from '@shared/tools/bitsmixer/ops';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { STRIP_BYTES } from '@/bitsmixer/engine/strip-sizes';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { wireIsEmpty } from '@/bitsmixer/stores/ports';
import type { OpNode, ParamForm } from '@shared/tools/bitsmixer/projection/sheet';
import { PromoteMenu, PromotedMark } from './promote-menu';
import { EncodingPicker } from '@/bitsmixer/features/encoding-picker/encoding-picker';
import { pinStatus } from '@/bitsmixer/features/tree/pin-model';
import { NumberParamField } from './number-param-field';
import {
  OP_CHOICES,
  OP_COUNTS,
  choiceParts,
  useOpChoice,
  useOpCount,
  useWorkedOut,
} from './op-choice';
import { useWiredSource } from './use-wired-source';
import { isList } from '@shared/tools/bitsmixer/list-types';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemsWord } from '@/bitsmixer/features/lists/list-strip';
import { DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { isScalar } from '@shared/tools/bitsmixer/value-text';
import { ScalarSummary } from './scalar-value';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { sizeHint } from '@shared/utils/size-units';
import styles from './bm-node.module.scss';

/** A setting that the wire on one of the node's inputs decides (Turn's, by its Orientation) */
export interface Given {
  /** Null when what came gives none, undefined while it isn't known */
  value: BmParam | null | undefined;
  /** The input's label */
  by: string;
}

interface ParamRowProps {
  ref?: React.Ref<HTMLSpanElement>;
  nodeId: string;
  opId: string;
  param: OpParam;
  paramId?: string;
  label?: string;
  value: BmParam;
  form?: ParamForm;
  /** The node wired into the parameter's port, when it is */
  wiredFrom: string | null;
  /**
   * The labels of the wired parameters this one's other values would hide: its
   * control is disabled, and its hover says to remove the wire first
   */
  lockedBy?: string | null;
  /**
   * Where a change goes, when not to the node's parameters: a wire's converter (its
   * chip's popover; `nodeId` is then its engine id)
   */
  onSet?: (value: BmParam) => void;
  /**
   * The op node whose row this is, inside a chain's definition: a right-click on the label opens
   * its promotion menu (promote-menu.tsx)
   */
  promotable?: OpNode;
  /** The chain's parameter this row is shown on the chain as (its mark after the label) */
  promotedAs?: string;
  /**
   * Opened from an instance, a shown row's value is set on the chain: `value` is the instance's,
   * read-only here; `wired`, the instance's port is wired and its wire gives the value
   */
  onChain?: 'value' | 'wired';
  /** Shown in the place of `value`, which can't be changed here then */
  given?: Given;
  /**
   * A stepper that picks one of what the value has (Decode image's Frame), drawn "‹ 7 / 48 ›"; its
   * `last` is null while it isn't known, and below `first` when the value has none
   */
  pick?: { first: number; last: number | null };
}

/** A wired parameter whose wire brings nothing, or whose source failed */
function NoValue() {
  const { t } = useTranslation();
  return (
    <span className={styles.wiredState} data-bm-wired-state="empty">
      {t('tools.bitsmixer.nodes.wired.noValue')}
    </span>
  );
}

/**
 * What's wired into a parameter: the one value its row shows as its type reads, or what the row says
 * `instead`: a pin's state, that nothing came, or a list's summary (the node runs per item, or takes
 * the list whole).
 */
function useWiredParam(nodeId: string, port: string) {
  const { t } = useTranslation();
  const { source, result, value } = useWiredSource(nodeId, port);
  const wiredList = !!source && isList(source.type) && !!result && !result.error;
  const list = useListFacts(
    source?.resultId ?? '',
    source && !source.first ? source.port : undefined,
    wiredList
  );
  let instead: React.ReactNode;
  const pin = source?.pin ? pinStatus(result, true, source.resultId) : null;
  if (pin && pin.state !== 'value') {
    instead = (
      <span className={styles.wiredState} data-bm-wired-state={pin.state}>
        {t(`tools.bitsmixer.nodes.wired.pin.${pin.state}`)}
        <HoverHint kind="state" hint={() => t('tools.bitsmixer.nodes.wired.pinHint')} />
      </span>
    );
  } else if (result?.error) {
    instead =
      errorKind(result.error.key) === 'covered' ? (
        <span className={styles.wiredState} data-bm-wired-state="covered">
          {t('tools.bitsmixer.covered.word')}
        </span>
      ) : (
        <NoValue />
      );
  } else if (wiredList) {
    instead =
      list.state === 'value' ? (
        <span className={styles.wiredState} data-bm-wired-list={list.facts.info.count}>
          {t('tools.bitsmixer.list.summary', {
            items: itemsWord(t, list.facts.info.item, list.facts.info.count),
          })}
        </span>
      ) : null;
  }
  return { source, value, instead, isOld: result?.isOld === true };
}

/** What a wired row shows: as old, while the source works on the next value for long */
function Wired({ isOld, children }: { isOld: boolean; children: React.ReactNode }) {
  return <span className={cc([styles.wiredValue, isOld && styles.old])}>{children}</span>;
}

/**
 * A bytes parameter wired from another node: the wired value's first bytes and size, read from the
 * wire's source result (`useWiredSource`: a pin's is its hidden op's). Text goes
 * in as its UTF-8 bytes, so a text source shows those bytes and their size, as any other. A pin
 * with no value shows its state instead of a stale or empty value.
 */
function WiredBytes({
  nodeId,
  port,
  label,
  constraint,
}: {
  nodeId: string;
  port: string;
  label: string;
  constraint?: OpParam['constraint'];
}) {
  const { value, instead, isOld } = useWiredParam(nodeId, port);
  if (instead !== undefined) return <Wired isOld={isOld}>{instead}</Wired>;
  // The wired output's own bytes (another output than the source's first too)
  return (
    <Wired isOld={isOld}>
      <BytesField
        hex={value ? bytesToHex(value.head.subarray(0, STRIP_BYTES)) : ''}
        form="hex"
        constraint={constraint?.len}
        wired={{ size: value ? (value.size ?? value.known) : null }}
        label={label}
        onChange={() => undefined}
        onFormChange={() => undefined}
      />
    </Wired>
  );
}

/**
 * A number parameter wired from another node (Item at's index): the wired value,
 * read as a number ("8", its kind quiet), or a list's summary when a list of numbers is wired (the
 * node runs per item), never the parameter's own stored number, which the wire replaces. A pin
 * with no value shows its state, as a wired bytes parameter does. A count of bytes (`"unit":
 * "bytes"`) has the value's largest exact IEC unit beside it ("1 GiB"), never editable.
 */
function WiredNumber({
  nodeId,
  port,
  bytes = false,
}: {
  nodeId: string;
  port: string;
  bytes?: boolean;
}) {
  const { source, value, instead, isOld } = useWiredParam(nodeId, port);
  if (instead !== undefined) return <Wired isOld={isOld}>{instead}</Wired>;
  return (
    <span className={cc([styles.wiredState, isOld && styles.old])} data-bm-wired-number>
      {value && source && isScalar(source.type) ? (
        <ScalarSummary type={source.type} bytes={value.head} className={styles.inputScalar} />
      ) : null}
      {bytes && value && source?.type === 'number' && <WiredSize head={value.head} />}
    </span>
  );
}

/** A wired count of bytes in its largest exact IEC unit, quiet, beside the number */
function WiredSize({ head }: { head: Uint8Array }) {
  const n = readNumber(head);
  const hint = n?.kind === 'integer' ? sizeHint(n.value) : null;
  return hint ? (
    <span className={cc([styles.scalarKind, styles.wiredSize])} data-bm-wired-size={hint}>
      {hint}
    </span>
  ) : null;
}

/**
 * A wired text's first bytes (`HEAD_BYTES`) as text: a character the head cuts in two is left out,
 * and a text longer than the head ends in an ellipsis (the field's length counts what it shows)
 */
export function wiredText(value: { head: Uint8Array; size: number | null }): string {
  const whole = value.size !== null && value.size <= value.head.byteLength;
  const text = new TextDecoder().decode(value.head, { stream: !whole });
  return whole ? text : `${text}…`;
}

/**
 * A text parameter wired from another node (Extract file's Entry from a pinned
 * name, Query's expression): the wired text in the parameter's own field, disabled, never the
 * parameter's stored text, which the wire replaces. A list of texts shows the list's summary (the
 * node runs per item), and a pin with no value its state, as a wired number does.
 */
function WiredText({
  nodeId,
  port,
  label,
  lines,
}: {
  nodeId: string;
  port: string;
  label: string;
  /** The parameter holds line breaks: the field's LINES chip, as when typed */
  lines: boolean;
}) {
  const { value, instead, isOld } = useWiredParam(nodeId, port);
  if (instead !== undefined) return <Wired isOld={isOld}>{instead}</Wired>;
  return (
    <Wired isOld={isOld}>
      <TextField
        value={value ? wiredText(value) : ''}
        label={label}
        lines={lines}
        disabled
        onChange={() => undefined}
      />
    </Wired>
  );
}

/** Decode image's Frame while the file's frames aren't known */
const ANY_FRAME = { first: 0, last: null };

export const ParamRow = memo(function ParamRow({
  nodeId,
  opId,
  param,
  paramId = param.id,
  label: labelOverride,
  value: ownValue,
  form: storedForm,
  wiredFrom,
  lockedBy = null,
  onSet,
  promotable,
  promotedAs,
  onChain,
  given,
  pick: picked,
  ref,
}: ParamRowProps) {
  const value = given?.value ?? ownValue;
  const [promoteAt, setPromoteAt] = useState<{ x: number; y: number } | null>(null);
  const label = labelOverride ?? opText(opId, `params.${param.id}.label`);
  const setParam = useCallback(
    (v: BmParam) => (onSet ? onSet(v) : useSheetStore.getState().setParam(nodeId, paramId, v)),
    [nodeId, paramId, onSet]
  );
  const workedOut = useWorkedOut(onSet ? null : nodeId, opId, param.id, value);
  const choose = (v: string) => {
    const kept = workedOut(v);
    if (kept) useSheetStore.getState().fillParams(nodeId, paramId, kept);
    else setParam(v);
  };

  const { t } = useTranslation();
  // The sheet this row is drawn for: once another is shown (a tab, an Open), the field's last
  // words (its unmount) are about a sheet that keeps its drafts elsewhere (sheets-store.ts)
  const loads = useSheetStore(s => s.loads);
  const onDraft = useCallback(
    (problem: string | null, text: string | null) => {
      if (useSheetStore.getState().loads !== loads) return;
      useParamDrafts.getState().setDraft(nodeId, paramId, problem, text);
    },
    [loads, nodeId, paramId]
  );
  const whyLocked = () => {
    if (given) return t('tools.bitsmixer.nodes.setByWired', { input: given.by });
    if (lockedBy !== null) return t('tools.bitsmixer.nodes.hidesWired', { params: lockedBy });
    if (onChain === 'wired') return t('tools.bitsmixer.promote.wiredOnChain');
    if (wiredFrom !== null) return nodePortHover(useSheetStore.getState(), nodeId, param.id, true);
    return null;
  };
  const wired = wiredFrom !== null;
  const pick = picked ?? (opId === DECODE_IMAGE && param.id === 'frame' ? ANY_FRAME : undefined);
  // A wire that brings nothing: the row says so, and a pin's says what is wrong with the pin
  const nothing = useSheetStore(
    s =>
      wired &&
      s.nodes.find(n => n.id === wiredFrom)?.kind !== 'monitor.tree' &&
      wireIsEmpty(s, { node: nodeId, port: paramId })
  );
  // A setting that would hide a wired parameter's row can't be chosen
  const off = wired || lockedBy !== null || onChain !== undefined || given !== undefined;
  const action = (bytes?: { stored: string; typed: string | null }) => (
    <ParamAction
      param={param}
      id={paramId}
      bytes={bytes}
      disabled={off}
      onFill={values =>
        onSet
          ? onSet(values[paramId])
          : useSheetStore.getState().fillParams(nodeId, paramId, values)
      }
    />
  );
  const enumValue = typeof value === 'string' ? value : '';
  // A value that lets the op choose (Detect): the field names what it chose
  const choice = OP_CHOICES[opId];
  const choosing = choice?.param === param.id && enumValue === choice.value && !wired;
  const chosen = useOpChoice(nodeId, choosing ? choice.port : null);
  const chosenText = choosing && chosen ? choiceText(chosen) : null;
  // A pick among what the op found (PEM decode's Block): its stepper's range ends at N
  const counted = OP_COUNTS[opId];
  const count = useOpCount(nodeId, counted?.param === param.id ? counted : null);
  function choiceText(raw: string): string {
    const { value: picked, how } = choiceParts(raw);
    const named =
      picked === choice.none
        ? t('tools.bitsmixer.nodes.choice.none')
        : valueTexts(opId, param.id, picked).short;
    return t('tools.bitsmixer.nodes.choice.chosen', {
      value: valueTexts(opId, param.id, choice.value).short,
      choice: how ? t(`tools.bitsmixer.nodes.choice.how.${how}`, { choice: named }) : named,
    });
  }

  let control: React.ReactNode = null;
  switch (param.control) {
    case 'choice':
      control = (
        <Select<string>
          size="sm"
          className={selectStyles.select}
          value={enumValue}
          disabled={off}
          aria-label={label}
          onChange={(_e, v) => v !== null && choose(v)}
          renderValue={o =>
            chosenText && o?.value === enumValue ? (
              <span
                {...hintProps({
                  state: t('tools.bitsmixer.nodes.choice.hint', { choice: chosenText }),
                })}
                data-bm-chosen={chosen}
              >
                {chosenText}
              </span>
            ) : (
              <span className={selectStyles.chosen}>
                {o?.label}
                <CutHint />
              </span>
            )
          }
        >
          {(param.values ?? []).map(v => (
            <Option key={v} value={v}>
              {valueTexts(opId, param.id, v).full}
            </Option>
          ))}
        </Select>
      );
      break;
    case 'segmented':
      control = (
        <Segmented
          options={(param.values ?? []).map(v => {
            const texts = valueTexts(opId, param.id, v);
            return {
              value: v,
              label: texts.short,
              hint: texts.short !== texts.full ? texts.full : undefined,
            };
          })}
          value={enumValue}
          label={label}
          disabled={off}
          onChange={choose}
        />
      );
      break;
    case 'channels':
      control = (
        <ChannelSwitches
          value={isChannelSet(value) ? value : ALL_CHANNELS}
          label={label}
          disabled={off}
          onChange={v => {
            if (useSheetStore.getState().loads !== loads) return;
            setParam(v);
            flushHistory();
          }}
          onReplace={v =>
            useSheetStore.getState().loads === loads &&
            againHistoryStep(nodeId, 'setParam', () => setParam(v))
          }
        />
      );
      break;
    case 'toggle':
      control = (
        <Checkbox
          size="sm"
          checked={value === true}
          disabled={off}
          slotProps={{ input: { 'aria-label': label } }}
          onChange={e => setParam(e.target.checked)}
        />
      );
      break;
    case 'stepper': {
      const min = pick?.first ?? Number(param.min ?? 0);
      const none = !!pick && pick.last !== null && pick.last < pick.first;
      const last = none ? null : pick?.last;
      const top = last ?? Number(param.max ?? 64);
      // A pick among what the op found: its range ends at the count, while one is known
      const max = count !== null && count >= min && count < top ? count : top;
      // Wired, the wire's number, not the stepper's own
      control = wired ? (
        <span className={styles.stepper}>
          <WiredNumber nodeId={nodeId} port={paramId} />
          {typeof last === 'number' && <span className={styles.range}>/ {last}</span>}
        </span>
      ) : (
        <span className={styles.stepper}>
          {!pick && (
            <span className={styles.range}>
              {min} .. {max}
            </span>
          )}
          {/* Typeable: a range to 16,777,216 is no row of clicks; the stepper writes only an
              amount in its range, never the one it shows */}
          <AmountStepper
            control={{ max, disabled: off, shown: Number(value), clampedFrom: null }}
            min={min}
            typeable
            label={label}
            of={last}
            still={none}
            onAmount={n => setParam(n)}
          />
        </span>
      );
      break;
    }
    case 'bytes': {
      const hex = typeof value === 'object' && value && 'hex' in value ? value.hex : '';
      // Its own words while empty (the PQ ops' seeds and randomness)
      const emptyKey = `tools.bitsmixer.ops.${opId}.params.${param.id}.empty`;
      const empty = i18n.exists(emptyKey) ? opText(opId, `params.${param.id}.empty`) : undefined;
      control = wired ? (
        <WiredBytes nodeId={nodeId} port={paramId} label={label} constraint={param.constraint} />
      ) : (
        <BytesField
          hex={hex}
          form={storedForm === 'text' ? 'text' : 'hex'}
          constraint={param.constraint?.len}
          disabled={off}
          label={label}
          {...(empty ? { placeholder: empty } : {})}
          edgeAction={typed => action({ stored: hex, typed })}
          onTyping={historyTyping}
          onChange={h => setParam({ hex: h })}
          onFormChange={f => useSheetStore.getState().setBytesForm(nodeId, paramId, f)}
        />
      );
      break;
    }
    case 'text': {
      const rule = param.alphabet;
      // Wired, the wire's value: a number port's as a number (Range's From, Step
      // and To), a text port's as text (Extract file's Entry, Query's expression)
      control = wired ? (
        param.port?.type === 'number' ? (
          <WiredNumber nodeId={nodeId} port={paramId} />
        ) : (
          <WiredText
            nodeId={nodeId}
            port={paramId}
            label={label}
            lines={!param.alphabet && param.lines !== false}
          />
        )
      ) : (
        <TextField
          // A sheet from before the parameter has none: the engine takes the spec's default, so
          // the field shows it
          value={
            typeof value === 'string'
              ? value
              : typeof param.default === 'string'
                ? param.default
                : ''
          }
          label={label}
          disabled={off}
          // An alphabet is one line, and needs its size; a name, a number or a path is one line
          lines={!rule && param.lines !== false}
          edgeAction={(fill, text) =>
            param.offsetPresets ? (
              <ChoiceChip
                inPill
                verbatim
                label={t('tools.bitsmixer.dateOffset.presets')}
                choices={param.offsetPresets.map(value => ({
                  value,
                  label: t(`tools.bitsmixer.dateOffset.${value}`),
                }))}
                current={text}
                onPick={fill}
                disabled={off}
                data="date-offset-presets"
              />
            ) : (
              action()
            )
          }
          need={rule?.size}
          placeholder={rule ? t('controls.textField.characters', { count: rule.size }) : undefined}
          onDraft={onDraft}
          initialDraft={useParamDrafts.getState().texts[nodeId]?.[paramId] ?? null}
          check={
            rule
              ? text => {
                  const problem = alphabetProblem(text, rule);
                  return problem ? opText(opId, `errors.${problem.error}`, problem.values) : null;
                }
              : undefined
          }
          onTyping={historyTyping}
          onChange={setParam}
        />
      );
      break;
    }
    case 'datePattern':
      control = (
        <DatePatternField
          value={
            typeof value === 'string'
              ? value
              : typeof param.default === 'string'
                ? param.default
                : ''
          }
          allowAuto={param.default === 'Auto'}
          label={label}
          disabled={off}
          onChange={setParam}
        />
      );
      break;
    case 'fakeFields':
      control = (
        <FakeFields
          nodeId={nodeId}
          value={typeof value === 'string' ? value : ''}
          label={label}
          disabled={off}
          onChange={setParam}
        />
      );
      break;
    case 'regex':
      control = (
        <RegexField
          nodeId={nodeId}
          opId={opId}
          param={paramId}
          value={typeof value === 'string' ? value : ''}
          label={label}
          disabled={off}
        />
      );
      break;
    case 'encoding':
      control = (
        <EncodingPicker
          value={typeof value === 'string' ? value : 'utf-8'}
          label={label}
          disabled={off}
          onPick={setParam}
          // Its own choices besides the encodings (Auto, Detect)
          extras={(param.values ?? []).map(v => ({
            id: v,
            label: valueTexts(opId, param.id, v).full,
          }))}
        />
      );
      break;
    case 'number':
      control = wired ? (
        <WiredNumber nodeId={nodeId} port={paramId} bytes={param.unit === 'bytes'} />
      ) : (
        <NumberParamField
          nodeId={nodeId}
          param={paramId === param.id ? param : { ...param, id: paramId }}
          value={value}
          form={storedForm}
          locked={off}
          edgeAction={param.action && action()}
        />
      );
      break;
    default:
      // A control this build doesn't draw yet (bitsmixer-nodes.md 4.2 lists them): the value as text
      control = <span className={styles.paramValue}>{JSON.stringify(value)}</span>;
  }

  return (
    <div
      data-bm-param={paramId}
      data-node-canvas-port-row={param.port ? '' : undefined}
      data-bm-locked={lockedBy !== null || given !== undefined || undefined}
      className={
        param.control === 'bytes' ||
        param.control === 'number' ||
        param.control === 'text' ||
        param.control === 'datePattern' ||
        param.control === 'regex'
          ? styles.rowTall
          : param.control === 'fakeFields'
            ? styles.rowBlock
            : styles.row
      }
    >
      {/* The port's anchor: the label's line, whatever the control beside it */}
      <span
        ref={ref}
        className={styles.paramLabel}
        data-bm-param-label
        onContextMenu={
          promotable
            ? e => {
                e.preventDefault();
                e.stopPropagation();
                setPromoteAt({ x: e.clientX, y: e.clientY });
              }
            : undefined
        }
      >
        {label}
        {promotedAs !== undefined && <PromotedMark name={promotedAs} set={onChain !== undefined} />}
        <HoverHint
          kind="both"
          stateHint={whyLocked}
          hint={() =>
            [opText(opId, `params.${param.id}.tooltip`), whyLocked()].filter(Boolean).join('\n') ||
            null
          }
          placement="left"
        />
      </span>
      {promotable && promoteAt && (
        <PromoteMenu
          node={promotable}
          param={paramId}
          label={label}
          wired={wiredFrom !== null}
          at={promoteAt}
          onClose={() => setPromoteAt(null)}
        />
      )}
      {given ? (
        <span className={cc([styles.control, styles.controlLocked])}>
          {given.value === null ? <NoValue /> : given.value === undefined ? null : control}
          <HoverHint
            kind="state"
            hint={() => t('tools.bitsmixer.nodes.setByWired', { input: given.by })}
          />
        </span>
      ) : onChain === 'wired' ? (
        <span className={styles.control}>
          <span className={styles.wiredState} data-bm-on-chain="wired">
            {t('tools.bitsmixer.promote.wiredOnChain')}
          </span>
        </span>
      ) : lockedBy !== null ? (
        <span className={cc([styles.control, styles.controlLocked])}>
          {control}
          <HoverHint
            kind="state"
            hint={() => t('tools.bitsmixer.nodes.hidesWired', { params: lockedBy })}
          />
        </span>
      ) : (
        <span className={styles.control}>{nothing ? <NoValue /> : control}</span>
      )}
    </div>
  );
});
