/**
 * The canvas's legend of the ports: a small `?` button after the zoom opens a panel that says what
 * their shapes, strength and colour mean. The panel and the rows every tool has are here; a tool
 * gives the rows of its own types around them, and the panel ends with a link to its documentation. Every shape is drawn by the canvas's own port
 * component (`PortShape`), so the legend can't drift from the canvas. It closes on Escape, on a
 * press anywhere else and on its button.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuCircleHelp } from 'react-icons/lu';
import { guideAddress } from '@shared/docs/address';
import type { Tool } from '@shared/domain/tools';
import { ContextMenu } from '@ui/menu';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { SectionHeading } from '@ui/section-heading';
import { isVSCode } from '@utils/system';
import type { PortGlyph, PortType } from '../geometry/ports';
import { portColor, PortShape } from './connection-dot';
import styles from './port-legend.module.scss';

const K = 'ui.ports.legend';

/** The legend's shapes: the node's own size */
const RADIUS = 6;

/** A node's ground: the samples stand on it as on a node, and a free port's colour is mixed with it */
const Ground = createContext('');

function useGroundStyle(): CSSProperties {
  const ground = useContext(Ground);
  return { backgroundColor: ground, '--node-background-color': ground } as CSSProperties;
}

/** A port on a tile of a node's ground */
export function LegendShape({
  side = 'receiver',
  glyph,
  stacked,
  wired = true,
  invalid = false,
  title,
  data,
}: {
  side?: PortType;
  glyph?: PortGlyph;
  stacked?: boolean;
  wired?: boolean;
  invalid?: boolean;
  title?: string;
  data?: Record<string, string>;
}) {
  const ground = useContext(Ground);
  const style = useGroundStyle();
  return (
    <span className={styles.shape} style={style} title={title} {...data}>
      <PortShape
        type={side}
        glyph={glyph}
        stacked={stacked}
        wired={wired}
        color={invalid ? portColor(side, undefined, { invalid }) : undefined}
        ground={ground}
        radius={RADIUS}
      />
    </span>
  );
}

/** Several shapes as one strip of node ground, their outlines a little apart */
export function LegendStrip({ children }: { children: ReactNode }) {
  return (
    <span className={styles.strip} style={useGroundStyle()}>
      {children}
    </span>
  );
}

/** A heading with its rows (`LegendRow`) */
export function LegendSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SectionHeading>{title}</SectionHeading>
      <ul className={styles.rows}>{children}</ul>
    </>
  );
}

/** A row: its samples, then its words; `name` is what it shows, for the checks */
export function LegendRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li className={styles.row} data-legend-row={name}>
      {children}
    </li>
  );
}

/** A row's quieter words */
export function LegendNote({ children }: { children: ReactNode }) {
  return <span className={styles.note}>{children}</span>;
}

/** What the strength says: the tool's shapes free, then wired; `children` adds rows */
export function LegendState({
  glyphs,
  children,
}: {
  glyphs: readonly PortGlyph[];
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <LegendSection title={t(`${K}.state`)}>
      <LegendRow name="free">
        {glyphs.map(glyph => (
          <LegendShape key={glyph} glyph={glyph} wired={false} />
        ))}
        <span>{t(`${K}.free`)}</span>
      </LegendRow>
      <LegendRow name="wired">
        {glyphs.map(glyph => (
          <LegendShape key={glyph} glyph={glyph} />
        ))}
        <span>{t(`${K}.wired`)}</span>
      </LegendRow>
      {children}
    </LegendSection>
  );
}

/** What the colour says: an input's and an output's; `children` adds rows */
export function LegendSides({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <LegendSection title={t(`${K}.sides`)}>
      <LegendRow name="in">
        <LegendShape side="receiver" glyph="circle" />
        <span>{t(`${K}.input`)}</span>
      </LegendRow>
      <LegendRow name="out">
        <LegendShape side="transmitter" glyph="circle" />
        <span>{t(`${K}.output`)}</span>
      </LegendRow>
      {children}
    </LegendSection>
  );
}

/** The button with its panel; `children` are the sections */
export function PortLegend({
  tool,
  ground,
  canvas,
  children,
}: {
  tool: Tool;
  /** A node's ground */
  ground: string;
  /** The sheet's ground, for what's drawn on it (a wire's chip) */
  canvas: string;
  children: ReactNode;
}) {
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
        data-port-legend-button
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
              style={{ '--node-canvas-background': canvas } as CSSProperties}
              data-port-legend
            >
              <div className={styles.title}>{title}</div>
              <Ground value={ground}>{children}</Ground>
              {/* VS Code has no documentation to open. The tool stays mounted behind the page, so
                  the panel closes as it's left */}
              {!isVSCode && (
                <div
                  className={styles.documentation}
                  data-legend-documentation
                  onClick={() => setAnchor(null)}
                >
                  {markdownLinkRenderer.link(guideAddress('en', tool), t('ui.help.open'))}
                </div>
              )}
            </div>
          </ContextMenu.Surface>
        </ContextMenu>
      )}
    </>
  );
}
