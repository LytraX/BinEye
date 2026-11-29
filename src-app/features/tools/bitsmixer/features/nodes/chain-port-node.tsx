/**
 * The Chain input and Chain output nodes (bitsmixer-chains.md 1.1, 5.3): one port of the chain
 * each, inside its definition. The Input node's frame in the chains' colour:
 * - **the title** is the port's name, renamed in place (a double-click on it);
 * - **the type chip** says what the port carries, and changes it (no `any`). The first wire made
 *   to the node sets it (sheet-store.ts `connect`);
 * - **Default and test value** (a Chain input's, folded): the value used when an instance's port
 *   has no wire, and the one used when the definition is opened on its own. Each in the editor its
 *   type has elsewhere: the Input node's field for bytes and text, Words' number input, a segmented
 *   control for a bool, the List input's lines for a list. A record has neither: it's wired.
 *
 * A value that doesn't fit the type is said on its field, in words, and isn't committed.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuX } from 'react-icons/lu';
import cc from 'classcat';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { useEditPopper } from '@ui/edit-popper';
import Button from '@mui/joy/Button';
import IconButton from '@mui/joy/IconButton';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { BitIntResolution } from '@shared/domain/blocks';
import { listConstantFits } from '@shared/format/bitsmixer/chain-constants';
import { Segmented } from '@ui/controls/segmented/segmented';
import { constantFits, type ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';
import type { ChainBoundaryNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  floatPattern,
  floatText,
  integerPattern,
  integerText,
  INPUT_BITS,
  isFloatText,
  type InputBits,
} from '@shared/tools/bitsmixer/projection/number-input';
import { bytesToHex, hexToBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { canConnect } from '@/bitsmixer/stores/ports';
import { dropScratch, scratchSource, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useRenameRequest } from '@/bitsmixer/stores/rename-request';
import { ListLinesField } from '@/bitsmixer/features/lists/list-lines-field';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { lookOf } from '@/bitsmixer/features/input-editor/input-value';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';
import { hoverType } from './port-hover';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { chainColor } from './node-look';
import { portGlyph } from './node-ports';
import { ChainMark } from './chain-node';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

const WIDTH = 280;
/** The value editors' width inside the body's padding */
const FIELD_WIDTH = WIDTH - 32;
const FIELD_HEIGHT = 120;

/** What a port may carry (bitsmixer-chains.md 1.1): no `any` */
export const PORT_TYPES = [
  'bytes',
  'text',
  'number',
  'bool',
  'record',
  'list<bytes>',
  'list<text>',
  'list<number>',
  'list<bool>',
] as const;
type PortType = (typeof PORT_TYPES)[number];
type Constant = NonNullable<ChainInputNodeDoc['default']>;
type Field = 'default' | 'test';

/** An empty value of a type, to start a field from */
function emptyConstant(type: string): Constant {
  switch (type) {
    case 'bytes':
      return { form: 'hex', value: '' };
    case 'number':
      return { form: 'number', value: '0' };
    case 'bool':
      return { form: 'bool', value: false };
    case 'text':
      return { form: 'text', value: '' };
    default:
      return { form: 'list', value: '' };
  }
}

/** A Chain input's or output's new type: the wires and values that don't fit it go */
function setType(nodeId: string, type: PortType): void {
  const store = useSheetStore.getState();
  const node = store.nodes.find(n => n.id === nodeId);
  if (!node || (node.kind !== 'chainInput' && node.kind !== 'chainOutput')) return;
  const patch: Record<string, unknown> = { valueType: type };
  if (node.kind === 'chainInput') {
    for (const field of ['default', 'test'] as const) {
      const value = node.raw[field];
      if (value && (type === 'record' || !constantFits(type, value))) patch[field] = undefined;
    }
  }
  store.setBoundary(nodeId, patch);
  const now = useSheetStore.getState();
  for (const e of now.edges) {
    if (e.from.node !== nodeId && e.to.node !== nodeId) continue;
    const others = { ...now, edges: now.edges.filter(x => x !== e) };
    if (!canConnect(others, e.from, e.to)) useSheetStore.getState().disconnect(e.to);
  }
}

/** The text a field's bytes are as UTF-8, or null when they aren't */
function utf8(hex: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(hexToBytes(hex));
  } catch {
    return null;
  }
}

/**
 * Bytes or text in the Input node's field: a source of its own while the node is drawn, read back
 * as the constant when the field is left. After a refusal or a revert the field shows what the
 * definition holds again
 */
function BytesConstant({
  nodeId,
  type,
  value,
  onCommit,
}: {
  nodeId: string;
  type: 'bytes' | 'text';
  value: Constant;
  onCommit: (value: Constant | null, problem: string | null) => void;
}) {
  const { t } = useTranslation();
  const [id] = useState(scratchSource);
  const ref = useSourceStore(s => s.sources[id]?.ref);
  const refused = useOpenChain(s => s.flash);
  // The field starts from the constant, and again whenever the constant changes elsewhere or an
  // edit is refused
  const shown = JSON.stringify(value);
  useEffect(() => {
    const hex =
      value.form === 'hex'
        ? String(value.value)
        : bytesToHex(new TextEncoder().encode(String(value.value)));
    const form = value.form === 'hex' ? 'hex' : 'text';
    useSourceStore.getState().put(id, {
      ref: { id, kind: 'data', kindVersion: 1, mode: 'inline', form, value: String(value.value) },
      state: 'ready',
      value: { hex },
      size: hex.length / 2,
    });
    // `shown` stands for the value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, shown, refused]);
  useEffect(() => () => dropScratch(id), [id]);
  const leave = () => {
    const s = useSourceStore.getState().sources[id];
    if (!s?.value || !('hex' in s.value)) return;
    const hex = s.value.hex;
    const look = lookOf(ref);
    if (type === 'text') {
      const text = utf8(hex);
      if (text === null) return onCommit(null, t('tools.bitsmixer.chainEdit.port.notText'));
      return onCommit({ form: 'text', value: text }, null);
    }
    const text = look.mode === 'text' ? utf8(hex) : null;
    onCommit(text !== null ? { form: 'text', value: text } : { form: 'hex', value: hex }, null);
  };
  return (
    <div
      className={styles.portField}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave();
      }}
    >
      {ref && (
        <InputField
          key={refused}
          nodeId={nodeId}
          sourceId={id}
          width={FIELD_WIDTH}
          maxHeight={FIELD_HEIGHT}
        />
      )}
    </div>
  );
}

/** The first line of a list's text that doesn't fit its item type, from 1; null when all do */
function badLineOf(type: string, text: string): number | null {
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    if (i === lines.length - 1 && lines[i] === '') break;
    if (!listConstantFits(type, lines[i])) return i + 1;
  }
  return null;
}

/**
 * A list's lines in the List input's field, the refused line marked; committed when the field is
 * left
 */
function ListConstant({
  type,
  value,
  label,
  onCommit,
}: {
  type: string;
  value: Constant;
  label: string;
  onCommit: (value: Constant | null) => void;
}) {
  const stored = String(value.value);
  const refused = useOpenChain(s => s.flash);
  const [text, setText] = useState(stored);
  const [badLine, setBadLine] = useState<number | null>(null);
  useEffect(() => {
    setText(stored);
    setBadLine(null);
  }, [stored, refused]);
  return (
    <ListLinesField
      value={text}
      badLine={badLine}
      label={label}
      maxRows={8}
      onChange={setText}
      onBlur={() => {
        if (text === stored) return;
        const bad = badLineOf(type, text);
        setBadLine(bad);
        onCommit({ form: 'list', value: text });
      }}
    />
  );
}

/** The narrowest width the Number input offers that holds an integer, signed or not */
function bitsFor(value: bigint, signed: boolean): InputBits {
  for (const bits of INPUT_BITS) {
    const b = BigInt(bits);
    const fits = signed
      ? value >= -(1n << (b - 1n)) && value < 1n << (b - 1n)
      : value >= 0n && value < 1n << b;
    if (fits) return bits;
  }
  return INPUT_BITS[INPUT_BITS.length - 1];
}

/**
 * A number in Words' number input, as the Number input node has it: an integer of any width up to
 * 1024 bits, signed or not (its chips), or a float once it has a fraction
 */
function NumberConstant({
  value,
  onCommit,
}: {
  value: Constant;
  onCommit: (value: Constant) => void;
}) {
  const text = String(value.value).trim();
  const refused = useOpenChain(s => s.flash);
  const [base, setBase] = useState(value.form === 'hex' ? 16 : 10);
  const whole = /^[+-]?(0x[\da-f]+|0b[01]+|0o[0-7]+|\d+)$/i.test(text);
  const integer = whole ? BigInt(text.replace(/^\+/, '')) : 0n;
  const [signed, setSigned] = useState(integer < 0n);
  const [bits, setBits] = useState<InputBits>(() => bitsFor(integer, integer < 0n));
  // A value from elsewhere wider than the width chosen: the width follows it
  const shownBits = Math.max(bits, bitsFor(integer, signed)) as InputBits;
  if (isFloatText(text)) {
    return (
      <CompactNumberInput
        key={refused}
        type="float"
        base={10}
        intValue={floatPattern(text)}
        bits={64}
        showBits={false}
        showBase
        fixedWidth={FIELD_WIDTH}
        noWrap
        onChange={pattern => onCommit({ form: 'number', value: floatText(pattern) })}
      />
    );
  }
  return (
    <CompactNumberInput
      key={refused}
      type="integer"
      base={base}
      intValue={integerPattern({ text: integer.toString(), bits: shownBits })}
      bits={shownBits as BitIntResolution}
      signed={signed}
      showBase
      fixedWidth={FIELD_WIDTH}
      noWrap
      onBaseChange={setBase}
      onSignChange={next => {
        setSigned(next);
        onCommit({
          form: 'number',
          value: integerText(
            integerPattern({ text: integer.toString(), bits: shownBits }),
            shownBits,
            next
          ),
        });
      }}
      onChange={(pattern, meta) => {
        const width = (
          meta && INPUT_BITS.includes(meta.bits as InputBits) ? meta.bits : shownBits
        ) as InputBits;
        const sign = meta?.signed ?? signed;
        setBits(width);
        setSigned(sign);
        onCommit({ form: 'number', value: integerText(pattern, width, sign) });
      }}
    />
  );
}

function ConstantRow({
  node,
  field,
}: {
  node: Extract<ChainBoundaryNode, { kind: 'chainInput' }>;
  field: Field;
}) {
  const { t } = useTranslation();
  const type = node.raw.valueType;
  const value = node.raw[field] ?? null;
  const [problem, setProblem] = useState<string | null>(null);
  const label = t(`tools.bitsmixer.chainEdit.port.${field}` as TranslationKey);
  const clear = t('tools.bitsmixer.chainEdit.port.clear', { field: label });
  const commit = useCallback(
    (next: Constant | null, why: string | null = null) => {
      if (why) return setProblem(why);
      if (next && !constantFits(type, next)) {
        return setProblem(t('tools.bitsmixer.chainEdit.port.notFit', { type: hoverType(type) }));
      }
      setProblem(null);
      if (JSON.stringify(next) === JSON.stringify(value)) return;
      useSheetStore.getState().setBoundary(node.id, { [field]: next ?? undefined });
    },
    [node.id, field, type, value, t]
  );
  return (
    <div className={styles.portConstant} data-bm-chain-constant={field}>
      <div className={styles.row}>
        <span className={styles.paramLabel}>{label}</span>
        <span className={styles.control}>
          {value === null ? (
            <Button
              size="sm"
              variant="plain"
              color="neutral"
              className={styles.portSet}
              data-bm-chain-constant-set={field}
              onClick={() => commit(emptyConstant(type))}
            >
              {t('tools.bitsmixer.chainEdit.port.set')}
            </Button>
          ) : (
            <IconButton
              size="sm"
              variant="plain"
              color="neutral"
              className={styles.portClear}
              aria-label={clear}
              data-bm-chain-constant-clear={field}
              onClick={() => commit(null)}
            >
              <LuX aria-hidden />
              <HoverHint hint={() => clear} placement="left" />
            </IconButton>
          )}
        </span>
      </div>
      {value !== null && (
        <div className={styles.portValue}>
          {type === 'bytes' || type === 'text' ? (
            <BytesConstant nodeId={node.id} type={type} value={value} onCommit={commit} />
          ) : type === 'number' ? (
            <NumberConstant value={value} onCommit={commit} />
          ) : type === 'bool' ? (
            <Segmented
              options={[
                { value: 'false', label: t('tools.bitsmixer.chainEdit.port.false') },
                { value: 'true', label: t('tools.bitsmixer.chainEdit.port.true') },
              ]}
              value={value.value === true ? 'true' : 'false'}
              label={label}
              onChange={v => commit({ form: 'bool', value: v === 'true' })}
            />
          ) : (
            <ListConstant type={type} value={value} label={label} onCommit={commit} />
          )}
        </div>
      )}
      {problem && (
        <div className={styles.fileFailure} data-bm-chain-constant-problem={field}>
          {problem}
        </div>
      )}
    </div>
  );
}

function ChainPortNodeComponent(props: BmNodeProps<ChainBoundaryNode>) {
  const { node } = props;
  const { t } = useTranslation();
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const input = node.kind === 'chainInput';
  const type = node.raw.valueType;
  const portRef = useRef<HTMLDivElement>(null);
  const port = input ? 'out' : 'in';
  const [open, setOpen] = useState(false);
  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[port, portRef]]),
    [port]
  );
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: port,
        type: input ? 'transmitter' : 'receiver',
        x: input ? 1 : 0,
        y: 0.8,
        dataType: type,
        ...portGlyph(type),
        description: {
          key: (input
            ? 'tools.bitsmixer.chainEdit.port.inputHover'
            : 'tools.bitsmixer.chainEdit.port.outputHover') as TranslationKey,
          values: { type: hoverType(type) },
        },
        positionMode: 'anchor',
        anchorId: port,
        anchorVerticalAlign: 'center',
      },
    ],
    [port, input, type]
  );
  const rename = useCallback(() => {
    const title = document.querySelector(
      `[data-bm-node-header="${node.id}"] [data-node-canvas-title]`
    );
    if (!(title instanceof HTMLElement)) return;
    openEditPopper({
      anchorEl: title,
      defaultValue: node.raw.name,
      onConfirm: value => {
        const name = value.trim();
        if (name && name !== node.raw.name) useSheetStore.getState().setBoundary(node.id, { name });
        closeEditPopper();
      },
      onClose: () => closeEditPopper(),
    });
  }, [node.id, node.raw.name, openEditPopper, closeEditPopper]);
  // Its menu's Rename, F2 on the sheet
  const asked = useRenameRequest(s => (s.node === node.id ? s.count : 0));
  useEffect(() => {
    if (asked) rename();
    // Only a new request opens it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const kind = t(
    input ? 'tools.bitsmixer.chainEdit.port.input' : 'tools.bitsmixer.chainEdit.port.output'
  );
  return (
    <BmNodeFrame
      {...props}
      title={node.raw.name}
      icon={<ChainMark />}
      accent={chainColor({})}
      textColor="rgba(0, 0, 0, 0.82)"
      width={WIDTH}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
      onHeaderDoubleClick={e => {
        e.stopPropagation();
        rename();
      }}
      menu
    >
      <div className={styles.inputWrap} data-bm-chain-port={node.raw.port}>
        <div
          className={cc([styles.inputBody, styles.portBody])}
          onMouseDown={e => e.stopPropagation()}
        >
          <div className={styles.row}>
            <span className={styles.paramLabel}>{kind}</span>
            <span className={styles.control}>
              <ChoiceChip<PortType>
                label={hoverType(type)}
                choices={PORT_TYPES.map(v => ({ value: v, label: hoverType(v) }))}
                current={type}
                hint={t('tools.bitsmixer.chainEdit.port.typeHint')}
                data={`type-${node.id}`}
                onPick={v => {
                  if (v !== type) setType(node.id, v);
                }}
              />
            </span>
          </div>
          {input && type !== 'record' && (
            <>
              <Button
                size="sm"
                variant="plain"
                color="neutral"
                className={styles.portFold}
                aria-expanded={open}
                data-bm-chain-fold={node.id}
                onClick={() => setOpen(o => !o)}
              >
                <span>{t('tools.bitsmixer.chainEdit.port.values')}</span>
                {!open && (node.raw.default || node.raw.test) && (
                  <span className={styles.portFoldSet}>
                    {[
                      node.raw.default && t('tools.bitsmixer.chainEdit.port.default'),
                      node.raw.test && t('tools.bitsmixer.chainEdit.port.test'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                <LuChevronDown
                  className={cc([styles.portChevron, !open && styles.portChevronFolded])}
                  aria-hidden
                />
              </Button>
              {open && (
                <>
                  <ConstantRow node={node} field="default" />
                  <ConstantRow node={node} field="test" />
                </>
              )}
            </>
          )}
        </div>
        {input ? (
          <ResultStrip ref={portRef} nodeId={node.id} type={type} />
        ) : (
          <div ref={portRef} className={styles.portEnd} data-node-canvas-port-row>
            {t('tools.bitsmixer.chainEdit.port.gives', { type: hoverType(type) })}
          </div>
        )}
      </div>
    </BmNodeFrame>
  );
}

export const ChainPortNode = memo(ChainPortNodeComponent);
