/**
 * A node sheet's view controls, taken out of Words' calculator toolbar so every
 * sheet has them: what a drag on the empty canvas does (the caller keeps it, in its tool's
 * settings), Reset Zoom, Center & Fit, and the zoom chip (the sheet's settled zoom, in %). They act
 * on the sheet's canvas engine (`useNodeCanvasEngine`).
 *
 * One line whatever the room: the labels never wrap; the controls that don't fit the row, from the last, go
 * into a "⋯" menu at the group's end (the shared menu: the actions, and the toggles ticked).
 *
 * `start` and `end`: a tool's own controls at the row's two ends (the panels' toggles), before
 * the group and at the row's far end, with `trail` between the group and the end (the zoom, Words'
 * Export, BitsMixer's legend), so the keys meet them in the order they're seen. They are the row's,
 * never hidden in the "⋯" menu: the group fits the room they leave. *Move* and *Select* go into the menu
 * last, when nothing but the "⋯" is left of the group and the row still has no room.
 */
import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { Button, Chip, ToggleButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuEllipsis } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { useNodeCanvasEngine } from '../engine/engine-context';
import { CanvasDragToggle, useCanvasDrags } from './canvas-drag-toggle';
import { useFit } from './use-fit';

/** A tool's own setting in the group (BitsMixer's *Insert converters on wires*) */
export interface ViewToggle {
  value: string;
  label: string;
  hint?: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

export interface ViewControlsProps {
  /** A drag on the empty canvas pans it; false: it draws a selection box */
  dragLock: boolean;
  onDragLockChange: (on: boolean) => void;
  /** The tool's own toggles, the group's last; the caller keeps them, in its tool's settings */
  toggles?: readonly ViewToggle[];
  /** The row's first controls, before the group */
  start?: ReactNode;
  /** What follows the group (the zoom, a legend), before `end` */
  trail?: ReactNode;
  /** The row's last controls, at its far end */
  end?: ReactNode;
}

/** A control of the group: its button and its menu item */
interface Control {
  value: string;
  label: string;
  hint?: string;
  /** A toggle's state; none for an action */
  on?: boolean;
}

const NO_WRAP = { whiteSpace: 'nowrap', flex: 'none' } as const;
/** The "⋯": as wide as it is tall, as the row's other icon buttons */
const MORE = { flex: 'none', minWidth: 32, paddingInline: 0 } as const;

export function ViewControls({
  dragLock,
  onDragLockChange,
  toggles = [],
  start,
  trail,
  end,
}: ViewControlsProps) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const controls: Control[] = [
    { value: 'action:reset-zoom', label: t('ui.viewControls.resetZoom') },
    { value: 'action:center-fit', label: t('ui.viewControls.centerFit') },
    ...toggles.map(tg => ({ value: tg.value, label: tg.label, hint: tg.hint, on: tg.on })),
  ];
  const drags = useCanvasDrags();
  const fit = useFit(controls.length);
  const shown = controls.slice(0, fit.count);
  const hidden = controls.slice(fit.count);
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  // With nothing hidden there is no menu: it stays closed when the row narrows again
  const nothingHidden = hidden.length === 0;
  useEffect(() => {
    if (nothingHidden) setMenuOpen(false);
  }, [nothingHidden]);

  const act = (value: string, on: boolean) => {
    if (value === 'action:center-fit') engine.fitToContent();
    else if (value === 'action:reset-zoom') engine.resetViewport();
    else toggles.find(tg => tg.value === value)?.onChange(on);
  };

  const handle = (_event: React.MouseEvent<HTMLElement>, value: string[]) => {
    if (value.includes('action:more')) {
      setMenuOpen(o => !o);
      return;
    }
    const was = new Set(controls.filter(c => c.on).map(c => c.value));
    for (const c of shown) {
      const now = value.includes(c.value);
      if (c.on === undefined ? now : now !== was.has(c.value)) {
        act(c.value, now);
        return;
      }
    }
  };

  const group = (
    <ToggleButtonGroup
      size="sm"
      variant="outlined"
      color="primary"
      value={controls.filter(c => c.on).map(c => c.value)}
      onChange={handle}
      data-view-controls
    >
      {/* Only the buttons shown, no empty slot: the group rounds its first and last child's corners,
          counting every child it's given */}
      {[
        ...shown.map(c => (
          <Button
            key={c.value}
            value={c.value}
            data-keep-value-popover={c.value.startsWith('action:') ? '' : undefined}
            sx={c.hint ? { position: 'relative', ...NO_WRAP } : NO_WRAP}
          >
            {c.label}
            {c.hint && <HoverHint kind="help" hint={() => c.hint ?? ''} />}
          </Button>
        )),
        ...(hidden.length > 0
          ? [
              <Button
                key="action:more"
                ref={moreRef}
                value="action:more"
                aria-label={t('ui.viewControls.more')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                sx={{ position: 'relative', ...MORE }}
                data-view-controls-more
              >
                <LuEllipsis />
              </Button>,
            ]
          : []),
      ]}
    </ToggleButtonGroup>
  );

  const ends = (body: ReactNode) => (
    <>
      {start && (
        <div style={EDGE} data-view-controls-start>
          {start}
        </div>
      )}
      <CanvasDragToggle
        ref={fit.first}
        hidden={!fit.firstFits}
        pans={dragLock}
        onPansChange={onDragLockChange}
      />
      {body}
      {trail}
      {end && (
        <div style={{ ...EDGE, ...END }} data-view-controls-end>
          {end}
        </div>
      )}
    </>
  );

  return ends(
    <div ref={fit.ref} style={{ display: 'flex', minWidth: 0, flex: '0 1 auto' }}>
      {group}
      {/* Every control at its own width, out of sight: what the row's room is measured against */}
      <div ref={fit.measure} aria-hidden style={MEASURE}>
        <ToggleButtonGroup size="sm" variant="outlined" color="primary" tabIndex={-1}>
          {controls.map(c => (
            <Button key={c.value} tabIndex={-1} sx={NO_WRAP}>
              {c.label}
            </Button>
          ))}
          <Button tabIndex={-1} sx={MORE}>
            <LuEllipsis />
          </Button>
        </ToggleButtonGroup>
      </div>
      <ContextMenu
        open={menuOpen && hidden.length > 0}
        anchorEl={moreRef.current}
        onClose={() => setMenuOpen(false)}
        placement="bottom-end"
      >
        {!fit.firstFits &&
          drags.map(({ pans, label, hint }) => (
            <ContextMenu.Item
              key={label}
              label={label}
              hint={hint}
              checked={pans === dragLock}
              onAction={() => onDragLockChange(pans)}
            />
          ))}
        {hidden.map(c => (
          <ContextMenu.Item
            key={c.value}
            label={c.label}
            hint={c.hint}
            checked={c.on}
            onAction={() => act(c.value, !c.on)}
          />
        ))}
      </ContextMenu>
    </div>
  );
}

/** A tool's controls at an end of the row: never shrunk */
const EDGE: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, flex: 'none' };
/** The row's far end */
const END: React.CSSProperties = { marginLeft: 'auto' };

const MEASURE: React.CSSProperties = {
  position: 'absolute',
  visibility: 'hidden',
  pointerEvents: 'none',
  left: 0,
  top: 0,
  whiteSpace: 'nowrap',
};

/**
 * The sheet's zoom, in %, as it changes. The engine's live viewport, not the stored one: the store
 * takes the viewport only once a pan or zoom settles
 */
export function ZoomChip() {
  const engine = useNodeCanvasEngine();
  const subscribe = useCallback(
    (changed: () => void) => engine.subscribeViewport(changed),
    [engine]
  );
  // A number: a pan, which changes the viewport but not the zoom, renders nothing
  const zoom = useSnapshot(subscribe, () => engine.getViewport().zoom);
  return (
    <Chip size="sm" variant="outlined" color="neutral" data-view-zoom>
      {Math.round(zoom * 100)}%
    </Chip>
  );
}
