/**
 * A node sheet's view controls, taken out of Words' calculator toolbar so every
 * sheet has them: Reset Zoom, Center & Fit, the Drag Lock toggle (the caller keeps it, in its
 * tool's settings), and the zoom chip (the sheet's settled zoom, in %). Both act on the sheet's
 * canvas engine (`useNodeCanvasEngine`). Two pieces, so a toolbar can put its own controls between
 * them (Words' Export).
 *
 * `collapsible`: the labels never wrap; the controls that don't fit the row, from the last, go
 * into a "⋯" menu at the group's end (the shared menu: the actions, and the toggles ticked).
 *
 * `start` and `end`: a tool's own controls at the row's two ends (BitsMixer's panel toggles), before
 * the group and at the row's far end, with `trail` between the group and the end (BitsMixer's zoom
 * and legend), so the keys meet them in the order they're seen. They are the row's, never hidden in
 * the "⋯" menu: the group fits the room they leave.
 */
import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Chip, ToggleButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuEllipsis } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { useNodeCanvasEngine } from '../engine/engine-context';

/** A tool's own setting beside Drag Lock (BitsMixer's *Insert converters on wires*) */
export interface ViewToggle {
  value: string;
  label: string;
  hint?: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

export interface ViewControlsProps {
  /** Drag Lock is on: dragging the sheet's empty ground pans it (off: only with Space held) */
  dragLock: boolean;
  onDragLockChange: (on: boolean) => void;
  /** The tool's own toggles, after Drag Lock; the caller keeps them, in its tool's settings */
  toggles?: readonly ViewToggle[];
  actions?: readonly { value: `action:${string}`; label: string; onAction: () => void }[];
  /**
   * One line whatever the room: what doesn't fit goes into the "⋯" menu. The room is the parent's
   * width less its other children's
   */
  collapsible?: boolean;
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
  actions = [],
  collapsible = false,
  start,
  trail,
  end,
}: ViewControlsProps) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const controls: Control[] = [
    { value: 'action:reset-zoom', label: t('ui.viewControls.resetZoom') },
    { value: 'action:center-fit', label: t('ui.viewControls.centerFit') },
    { value: 'drag-lock', label: t('ui.viewControls.dragLock'), on: dragLock },
    ...toggles.map(tg => ({ value: tg.value, label: tg.label, hint: tg.hint, on: tg.on })),
    ...actions.map(({ value, label }) => ({ value, label })),
  ];
  const fit = useFit(collapsible, controls.length);
  const shown = collapsible ? controls.slice(0, fit.count) : controls;
  const hidden = collapsible ? controls.slice(fit.count) : [];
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
    else if (value === 'drag-lock') onDragLockChange(on);
    else if (value.startsWith('action:'))
      actions.find(action => action.value === value)?.onAction();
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
            sx={
              c.hint
                ? { position: 'relative', ...(collapsible ? NO_WRAP : {}) }
                : collapsible
                  ? NO_WRAP
                  : undefined
            }
          >
            {c.label}
            {c.hint && <HoverHint hint={() => c.hint ?? ''} />}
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
      {body}
      {trail}
      {end && (
        <div style={{ ...EDGE, ...END }} data-view-controls-end>
          {end}
        </div>
      )}
    </>
  );

  if (!collapsible) return ends(group);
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
 * How many of the group's controls fit, from the first: the room is the parent's content width
 * less its other children and the gaps between them; when not all fit, the "⋯" button takes its
 * place too. Measured again on any change of the parent's or its children's sizes, and of the
 * controls' own (a font loaded late).
 */
function useFit(on: boolean, total: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const measure = useRef<HTMLDivElement | null>(null);
  const [count, setCount] = useState(total);
  useLayoutEffect(() => {
    const own = ref.current;
    const parent = own?.parentElement;
    if (!on || !own || !parent) return;
    const run = () => {
      const buttons = [...(measure.current?.querySelectorAll('button') ?? [])].map(
        b => b.getBoundingClientRect().width
      );
      if (buttons.length < total + 1) return;
      const cs = getComputedStyle(parent);
      const gap = parseFloat(cs.columnGap) || 0;
      let room = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const others = [...parent.children].filter(
        (e): e is HTMLElement => e !== own && e instanceof HTMLElement
      );
      for (const e of others) {
        if (getComputedStyle(e).position === 'absolute') continue;
        room -= e.getBoundingClientRect().width + gap;
      }
      const widths = buttons.slice(0, total);
      const more = buttons[total];
      const all = widths.reduce((a, b) => a + b, 0);
      let n = total;
      if (all > room + 0.5) {
        let used = more;
        n = 0;
        while (n < total && used + widths[n] <= room + 0.5) used += widths[n++];
      }
      setCount(n);
    };
    run();
    const observer = new ResizeObserver(run);
    observer.observe(parent);
    for (const e of parent.children) if (e !== own) observer.observe(e);
    // The controls' own widths: a font that loads late changes them
    if (measure.current) observer.observe(measure.current);
    const fonts = document.fonts as FontFaceSet | undefined;
    fonts?.addEventListener?.('loadingdone', run);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener?.('loadingdone', run);
    };
  }, [on, total]);
  return { ref, measure, count };
}

/** The sheet's zoom, in % (its settled zoom: it changes once a pan or zoom settles) */
export function ZoomChip({ zoom }: { zoom: number }) {
  return (
    <Chip size="sm" variant="outlined" color="neutral" data-view-zoom>
      {Math.round(zoom * 100)}%
    </Chip>
  );
}
