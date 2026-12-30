/**
 * The converter's chip on a wire (bitsmixer-nodes.md 1.2; edit/converters.ts): small, at
 * the wire's middle, its encoding's short name ("UTF-8", "1252", "UTF-16LE +BOM"). It shows the
 * converter's state: red with its error (Decode text's first byte that isn't in the encoding), the
 * node it feeds saying it stopped there. A click opens its popover: the op's own parameter rows
 * (Decode text's or Encode text's), its error, and *Turn into a node*. It belongs to the wire: it
 * can't be deleted, moved or bypassed alone.
 *
 * A text wire into a bytes port has this chip too, as Encode text at UTF-8, which passes the
 * text's own bytes on. An image into a bytes port has Pixels to bytes, which gives the rows as
 * they lie until a format is chosen; bytes into an image port have Decode image.
 */
import cc from 'classcat';
import i18n from 'i18next';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { errorText, opText, opTitle, specOf } from '@shared/tools/bitsmixer/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { hasFrames, useDecodeFacts } from '@/bitsmixer/features/image/decode-facts';
import { DecodeNotes } from '@/bitsmixer/features/image/decode-view';
import { rowsShown } from '@shared/tools/bitsmixer/param-rows';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { converterOf } from '@shared/tools/bitsmixer/edit/wires';
import {
  converterId,
  DECODE_IMAGE,
  DECODE_TEXT,
  DRAW_SVG,
  ENCODE_TEXT,
  FORMAT_JSON,
  passesThrough,
  PIXELS_TO_BYTES,
  type ActiveConverter,
} from '@shared/tools/bitsmixer/projection/converters';
import type { BmEdge } from '@shared/tools/bitsmixer/projection/sheet';
import { ParamRow } from '@/bitsmixer/features/nodes/param-row';
import { NodeFold } from '@/bitsmixer/features/nodes/node-fold';
import { turnIntoNode } from './insert-parse';
import styles from './bitsmixer-sheet.module.scss';

/** The chip's words: the encoding's short name, and a BOM when Encode text writes one */
export function chipLabel(c: Pick<ActiveConverter, 'op' | 'params'>): string {
  if (c.op === FORMAT_JSON)
    return c.params.style === 'pretty'
      ? 'JSON · ' + (c.params.indent === 'four' ? '4' : c.params.indent === 'tab' ? 'Tab' : '2')
      : 'JSON';
  if (c.op === PIXELS_TO_BYTES) {
    const pixels = i18n.t('tools.bitsmixer.sheet.converter.pixels');
    const { format } = c.params;
    return typeof format === 'string' && format !== 'asIs'
      ? `${pixels} · ${opText(c.op, `params.format.values.${format}`)}`
      : pixels;
  }
  if (c.op === DECODE_IMAGE) return i18n.t('tools.bitsmixer.sheet.converter.image');
  const id = typeof c.params.encoding === 'string' ? c.params.encoding : 'utf-8';
  const name = encodingOf(id)?.short ?? id;
  return c.op !== DECODE_TEXT && c.params.bom === true ? `${name} +BOM` : name;
}

/** Each converter's name in the page, and what its chip says it does */
const CHIP: Readonly<Record<ActiveConverter['op'], { name: string; hint: string }>> = {
  [DECODE_TEXT]: { name: 'decode', hint: 'decodeHint' },
  [ENCODE_TEXT]: { name: 'encode', hint: 'encodeHint' },
  [FORMAT_JSON]: { name: 'json', hint: 'jsonHint' },
  [PIXELS_TO_BYTES]: { name: 'pixels', hint: 'pixelsHint' },
  [DECODE_IMAGE]: { name: 'image', hint: 'imageHint' },
};

/** The chip's look: on a wire, and in the canvas's legend */
export function wireChipClass(state: { error?: boolean; open?: boolean } = {}): string {
  return cc([
    styles.wireChip,
    state.error && styles.wireChipError,
    state.open && styles.wireChipOpen,
  ]);
}

/**
 * The chip of a converter kept as the document has it, at an end a newer BinEye has to tell: it
 * says what it is, and there's nothing to set here. None for an op that can't be a converter here
 */
export function KeptChip({ raw }: { raw: Record<string, unknown> }) {
  const { t } = useTranslation();
  const op = raw.op as ActiveConverter['op'];
  if (!CHIP[op]) return null;
  const label = chipLabel({ op, params: (raw.params ?? {}) as ActiveConverter['params'] });
  return (
    <span className={cc([wireChipClass(), styles.wireChipKept])} data-bm-wire-chip="kept">
      {label}
      <HoverHint
        kind="state"
        hint={() => t('tools.bitsmixer.sheet.converter.keptHint', { op: opTitle(op), label })}
      />
    </span>
  );
}

const NO_WIRES = new Set<string>();

export function WireChip({ edge }: { edge: BmEdge }) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const conv = useSheetStore(s => converterOf(s, edge));
  const id = converterId(edge.to);
  const runs = !!conv && !passesThrough(conv);
  const error = useEngineStore(s => {
    if (!runs) return undefined;
    const st = s.status[id];
    const e = st?.state === 'error' ? st.error : s.results[id]?.error;
    // Its own error, not one upstream that stopped it
    return e && (!e.node || e.node === id) ? e : undefined;
  });
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const open = anchor !== null;
  const decoded = useDecodeFacts(open && conv?.op === DECODE_IMAGE ? id : null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAnchor(null);
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (box.current?.contains(target) || anchor?.contains(target)) return;
      // A pick in a control's own panel (the encoding picker, a select's list) is a portal of its own
      if (target instanceof Element && target.closest('[role="listbox"],[role="dialog"]')) return;
      setAnchor(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, anchor]);
  if (!conv) return null;
  const spec = specOf(conv.op);
  const json = conv.op === FORMAT_JSON;
  const shown = new Set(spec && rowsShown(spec, conv.params, NO_WIRES, hasFrames(decoded.pick)));
  const params = spec?.params.filter(p => shown.has(p.id)) ?? [];
  const errorWords = error ? errorText({ ...error, node: id }, conv.op) : null;
  const hint = () =>
    errorWords ??
    t(`tools.bitsmixer.sheet.converter.${runs ? CHIP[conv.op].hint : 'utf8Hint'}`, {
      encoding: chipLabel(conv),
    });
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const set = (param: string) => (value: BmParam) =>
    useSheetStore.getState().setConverterParam(edge.to, param, value);
  const title = t('tools.bitsmixer.sheet.converter.title', { op: opTitle(conv.op) });
  return (
    <>
      <button
        type="button"
        className={wireChipClass({ error: !!error, open })}
        data-bm-wire-chip={CHIP[conv.op].name}
        data-bm-wire-chip-error={error ? error.key : undefined}
        aria-label={title}
        aria-expanded={open}
        onMouseDown={stop}
        onPointerDown={stop}
        onClick={e => {
          e.stopPropagation();
          setAnchor(open ? null : e.currentTarget);
        }}
      >
        {chipLabel(conv)}
        {!open && <HoverHint kind="state" hint={hint} />}
      </button>
      {open && spec && (
        <ContextMenu open anchorEl={anchor} placement="bottom" onClose={() => setAnchor(null)}>
          <ContextMenu.Surface flush>
            <div
              ref={box}
              className={styles.converterPopover}
              role="dialog"
              aria-label={title}
              data-bm-converter-popover={id}
              onMouseDown={stop}
            >
              <div className={styles.converterTitle}>{title}</div>
              {errorWords && (
                <div className={styles.converterError} data-bm-converter-error>
                  {errorWords}
                </div>
              )}
              {params
                .filter(p => !json || !p.advanced || advanced)
                .map(p => (
                  <ParamRow
                    key={p.id}
                    nodeId={id}
                    opId={conv.op}
                    param={p}
                    value={conv.params[p.id]}
                    wiredFrom={null}
                    onSet={set(p.id)}
                    pick={decoded.pick ?? undefined}
                  />
                ))}
              <DecodeNotes
                opId={conv.op}
                facts={decoded.facts}
                file={decoded.file}
                nothingKept={decoded.damaged && conv.params.keepRows === true}
              />
              {json && params.some(p => p.advanced) && (
                <NodeFold
                  open={advanced}
                  label={t(
                    advanced
                      ? 'tools.bitsmixer.nodes.fewerOptions'
                      : 'tools.bitsmixer.nodes.moreOptions'
                  )}
                  onToggle={() => setAdvanced(open => !open)}
                />
              )}
              {decoded.facts?.svg && (
                <button
                  type="button"
                  className={styles.converterAction}
                  data-bm-converter-draw-svg
                  onClick={() => {
                    setAnchor(null);
                    turnIntoNode(engine, edge, true);
                  }}
                >
                  {t('tools.bitsmixer.nodes.svg.turnInto', { op: opTitle(DRAW_SVG) })}
                  <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.svg.turnHint')} />
                </button>
              )}
              <button
                type="button"
                className={styles.converterAction}
                data-bm-converter-turn
                onClick={() => {
                  setAnchor(null);
                  turnIntoNode(engine, edge);
                }}
              >
                {t('tools.bitsmixer.sheet.converter.turnIntoNode')}
                <HoverHint
                  kind="state"
                  hint={() =>
                    t('tools.bitsmixer.sheet.converter.turnHint', { op: opTitle(conv.op) })
                  }
                />
              </button>
            </div>
          </ContextMenu.Surface>
        </ContextMenu>
      )}
    </>
  );
}
