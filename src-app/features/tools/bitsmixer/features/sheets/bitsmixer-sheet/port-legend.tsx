/**
 * The canvas's legend of the ports (UI.md "Ports"): a small `?` button at the end of the
 * view bar opens it. Each type's shape, a list's outline on any shape (bytes, text,
 * true or false and a number, each with its hover), a free port faded against a wired one at
 * full strength, an input's and an output's colour, and a wire's converter chip. Every shape is
 * drawn by the canvas's own port component (`PortShape`) and the chip with the wire chip's look,
 * so the legend can't drift from the canvas. It closes on Escape, on a press anywhere else and on
 * its button, as the wire chip's popover does.
 */
import { SectionHeading } from '@/bitsmixer/features/surface/section-heading';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuCircleHelp } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { themeColor } from '@shared/theme/theme';
import type { PortGlyph, PortType } from '@features/node-canvas/geometry/ports';
import { PortShape } from '@features/node-canvas/ui/connection-dot';
import { hoverType, hoverTypeSentence } from '@/bitsmixer/features/nodes/port-hover';
import { listOf } from '@shared/tools/bitsmixer/list-types';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { wireChipClass } from './wire-chip';
import styles from './port-legend.module.scss';

const K = 'tools.bitsmixer.ports.legend';
const CANVAS = themeColor('tools.bitsmixer.sheet.background');
/** The node's ground: the free and wired samples sit on it, as on a node */
const NODE = themeColor('tools.bitsmixer.nodes.background');

/** The shapes, one per type (number and any value share the circle) */
const TYPES: readonly { type: string; glyph?: PortGlyph; also?: string }[] = [
  { type: 'bytes', glyph: 'square' },
  { type: 'text', glyph: 'hollowSquare' },
  { type: 'record', glyph: 'framedSquare' },
  { type: 'bool', glyph: 'diamond' },
  { type: 'number', glyph: 'circle', also: 'any' },
];

/** The legend's shapes: the node's own size */
const RADIUS = 6;

/** A sample's tile: a piece of a node's ground, the ground a free port's colour is mixed with */
const groundStyle = {
  backgroundColor: NODE,
  '--node-background-color': NODE,
} as React.CSSProperties;

/** The list row's samples: each type's shape with the list's outline */
const LISTS: readonly { item: string; glyph: PortGlyph }[] = [
  { item: 'bytes', glyph: 'square' },
  { item: 'text', glyph: 'hollowSquare' },
  { item: 'bool', glyph: 'diamond' },
  { item: 'number', glyph: 'circle' },
];

function Shape(props: {
  side?: PortType;
  glyph?: PortGlyph;
  stacked?: boolean;
  wired?: boolean;
  title?: string;
  data?: Record<string, string>;
}) {
  return (
    <span className={styles.shape} style={groundStyle} title={props.title} {...props.data}>
      <PortShape
        type={props.side ?? 'receiver'}
        glyph={props.glyph}
        stacked={props.stacked}
        wired={props.wired ?? true}
        ground={NODE}
        radius={RADIUS}
      />
    </span>
  );
}

export function PortLegend() {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = anchor !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setAnchor(null);
      anchor?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (box.current?.contains(target) || anchor?.contains(target)) return;
      setAnchor(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, anchor]);
  // Its own focus once it's shown (the menu mounts it a frame later), so the keyboard is in it
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => box.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const title = t(`${K}.title`);
  return (
    <>
      <IconButton
        size="sm"
        variant="outlined"
        color="primary"
        aria-label={t(`${K}.button`)}
        title={t(`${K}.button`)}
        aria-expanded={open}
        data-bm-port-legend-button
        onClick={e => setAnchor(open ? null : e.currentTarget)}
      >
        <LuCircleHelp />
      </IconButton>
      {open && (
        <ContextMenu open anchorEl={anchor} placement="bottom-end" onClose={() => setAnchor(null)}>
          <ContextMenu.Surface>
            <div
              ref={box}
              className={styles.panel}
              role="dialog"
              aria-label={title}
              tabIndex={-1}
              // The chip's ground is the canvas's, as on a wire
              style={{ '--node-canvas-background': CANVAS } as React.CSSProperties}
              data-bm-port-legend
            >
              <div className={styles.title}>{title}</div>

              <SectionHeading>{t(`${K}.types`)}</SectionHeading>
              <ul className={styles.rows}>
                {TYPES.map(x => (
                  <li key={x.type} className={styles.row} data-bm-legend-type={x.type}>
                    <Shape glyph={x.glyph} />
                    <span>
                      {hoverType(x.type)}
                      {x.also && <span className={styles.also}>, {hoverType(x.also)}</span>}
                    </span>
                  </li>
                ))}
                <li className={styles.row} data-bm-legend-type="list">
                  {/* One strip of node ground, the outlines a little apart */}
                  <span className={styles.strip} style={groundStyle}>
                    {LISTS.map(x => (
                      <Shape
                        key={x.item}
                        glyph={x.glyph}
                        stacked
                        title={hoverTypeSentence(listOf(x.item))}
                        data={{ 'data-bm-legend-list': x.item }}
                      />
                    ))}
                  </span>
                  <span>{t(`${K}.lists`)}</span>
                </li>
              </ul>

              <SectionHeading>{t(`${K}.state`)}</SectionHeading>
              <ul className={styles.rows}>
                <li className={styles.row} data-bm-legend-state="free">
                  <Shape glyph="square" wired={false} />
                  <Shape glyph="hollowSquare" wired={false} />
                  <span>{t(`${K}.free`)}</span>
                </li>
                <li className={styles.row} data-bm-legend-state="wired">
                  <Shape glyph="square" />
                  <Shape glyph="hollowSquare" />
                  <span>{t(`${K}.wired`)}</span>
                </li>
              </ul>

              <SectionHeading>{t(`${K}.sides`)}</SectionHeading>
              <ul className={styles.rows}>
                <li className={styles.row} data-bm-legend-side="in">
                  <Shape side="receiver" glyph="circle" />
                  <span>{t(`${K}.input`)}</span>
                </li>
                <li className={styles.row} data-bm-legend-side="out">
                  <Shape side="transmitter" glyph="circle" />
                  <span>{t(`${K}.output`)}</span>
                </li>
              </ul>

              <SectionHeading>{t(`${K}.converter`)}</SectionHeading>
              <div className={styles.row} data-bm-legend-converter>
                <span className={wireChipClass()} aria-hidden>
                  {encodingOf('utf-8')?.short ?? 'UTF-8'}
                </span>
                <span className={styles.hint}>{t(`${K}.converterHint`)}</span>
              </div>
            </div>
          </ContextMenu.Surface>
        </ContextMenu>
      )}
    </>
  );
}
