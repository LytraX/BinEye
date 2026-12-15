/**
 * A graph drawn as the app's nodes look: an op alone, or an example with its values. Its places and
 * sizes are computed (src-shared/typescript/docs/drawing-layout.ts), so nothing is measured and
 * nothing runs; a value that folds lays the graph out again.
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import cc from 'classcat';
import { themeColor } from '@shared/theme/theme';
import type { Drawing, DrawnNode, DrawnPort } from '@shared/docs/drawing';
import { layoutGraph } from '@shared/docs/drawing-layout';
import { DRAWING_GAP, drawnSize, ERROR_COLUMNS, shownLines } from '@shared/docs/drawing-size';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { wrapWords } from '@shared/docs/text-format';
import { getCurvedPath } from '@features/node-canvas/geometry/ports';
import { PortShape } from '@features/node-canvas/ui/connection-dot';
import { INPUT_ICONS } from '@/bitsmixer/features/nodes/input-icons';
import { MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { portGlyph } from '@/bitsmixer/features/nodes/port-glyph';
import { categoryStyle } from './category-style';
import styles from './drawing.module.scss';

const GROUND = themeColor('tools.bitsmixer.nodes.background');
const FRAME_STYLE = {
  '--sheet-ground': themeColor('tools.bitsmixer.sheet.background'),
  '--node-ground': GROUND,
  // The outline of a list's port is drawn on this one (connection-dot.tsx)
  '--node-background-color': GROUND,
} as CSSProperties;
const headerText = (kind: DrawnNode['kind']) =>
  themeColor(`tools.bitsmixer.nodes.${kind === 'result' ? 'monitorText' : 'text'}`);
const PORT_RADIUS = 6;
/** The graph's own padding on both sides, as in drawing.module.scss */
const SIDE_PADDING = 44;
/** How much smaller a graph is drawn to show all of it; one that needs less scrolls at full size */
const LEAST_SCALE = 0.85;

/** The scale that shows a graph of this width whole in its frame */
function useScale(frame: RefObject<HTMLDivElement | null>, width: number): number {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [frame]);
  const scale = room ? Math.min(1, room / (width + SIDE_PADDING)) : 1;
  return scale < LEAST_SCALE ? 1 : scale;
}

const errorLines = (node: DrawnNode) =>
  node.error === undefined ? [] : wrapWords(node.error, ERROR_COLUMNS);

export function GraphDrawing({ drawing: { nodes, wires } }: { drawing: Drawing }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { sizes, layout } = useMemo(() => {
    const sizes = new Map(
      nodes.map(node => [node.id, drawnSize(node, open.has(node.id), errorLines(node).length)])
    );
    const sizeOf = (id: string) => sizes.get(id) as NonNullable<ReturnType<typeof sizes.get>>;
    const ids = nodes.map(node => node.id);
    return { sizes: sizeOf, layout: layoutGraph(ids, wires, sizeOf, DRAWING_GAP) };
  }, [nodes, wires, open]);
  const frame = useRef<HTMLDivElement>(null);
  const zoom = useScale(frame, layout.width);
  const placeOf = (id: string) => layout.places.get(id) ?? { x: 0, y: 0 };

  const end = ({ node, port }: { node: string; port: string }, side: 'in' | 'out') => {
    const { x, y } = placeOf(node);
    const size = sizes(node);
    return { x: x + (side === 'out' ? size.width : 0), y: y + size.portY(port, side) };
  };
  const isWired = (port: DrawnPort) => !wires.length || !!port.wired;
  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };

  return (
    <div ref={frame} className={styles.frame} style={FRAME_STYLE} data-doc-drawing>
      <div className={styles.graph} style={{ width: layout.width, height: layout.height, zoom }}>
        <svg className={styles.wires} width={layout.width} height={layout.height} aria-hidden>
          {wires.map(wire => (
            <path
              key={`${wire.from.node}.${wire.from.port}-${wire.to.node}.${wire.to.port}`}
              d={getCurvedPath(
                { ...end(wire.from, 'out'), relativeX: 1 },
                { ...end(wire.to, 'in'), relativeX: 0 }
              )}
              stroke={themeColor('tools.bitsmixer.nodes.line')}
              fill="none"
              strokeLinecap="round"
            />
          ))}
        </svg>
        {nodes.map(node => {
          const { x, y } = placeOf(node.id);
          const { width, height, portY } = sizes(node.id);
          return (
            <div
              key={node.id}
              className={cc([styles.node, styles[node.kind]])}
              style={{ ...categoryStyle(node.category), left: x, top: y, width, height }}
              data-doc-node={node.id}
            >
              <Header node={node} />
              <div className={styles.body}>
                {node.kind === 'op' ? (
                  <OpRows node={node} />
                ) : (
                  <Value node={node} open={open.has(node.id)} onToggle={() => toggle(node.id)} />
                )}
              </div>
              {node.inputs.map(port => (
                <Port
                  key={port.id}
                  port={port}
                  side="in"
                  y={portY(port.id, 'in')}
                  wired={isWired(port)}
                />
              ))}
              {node.params.map(
                ({ id, port }) =>
                  port && (
                    <Port
                      key={id}
                      port={{ id, label: '', type: port, words: '' }}
                      side="in"
                      y={portY(id, 'in')}
                      wired
                    />
                  )
              )}
              {node.outputs.map(port => (
                <Port
                  key={port.id}
                  port={port}
                  side="out"
                  y={portY(port.id, 'out')}
                  wired={isWired(port)}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Header({ node }: { node: DrawnNode }) {
  const title = (
    <span className={styles.title} title={node.title}>
      {node.title}
    </span>
  );
  return (
    <div className={styles.header} style={{ color: headerText(node.kind) }}>
      <KindIcon node={node} />
      {node.address ? <Link to={node.address}>{title}</Link> : title}
    </div>
  );
}

function KindIcon({ node: { kind, value, outputs } }: { node: DrawnNode }) {
  if (kind === 'op') return null;
  if (kind === 'result')
    return (
      <MonitorIcon
        kind={value?.form === 'hex' ? 'monitor.hex' : 'monitor.text'}
        className={styles.icon}
      />
    );
  const { type } = outputs[0];
  const Icon =
    INPUT_ICONS[type === 'number' ? 'input.number' : itemOf(type) ? 'input.list' : 'input'];
  return <Icon className={styles.icon} aria-hidden />;
}

function OpRows({ node }: { node: DrawnNode }) {
  return (
    <>
      <div className={styles.rows}>
        {node.inputs.map(port => (
          <div key={port.id} className={styles.row}>
            <span>{port.label}</span>
            <span className={styles.type}>{port.words}</span>
          </div>
        ))}
        {node.params.map(param => (
          <div key={param.id} className={styles.row}>
            <span>{param.label}</span>
            {param.value !== undefined && (
              <span className={styles.param} title={param.value}>
                {param.value}
              </span>
            )}
          </div>
        ))}
        {node.more && <div className={cc([styles.row, styles.type])}>{node.more}</div>}
      </div>
      {node.outputs.map(port => (
        <div key={port.id} className={styles.strip}>
          <span>{port.label}</span>
          <span className={styles.type}>{port.words}</span>
        </div>
      ))}
    </>
  );
}

function Value({ node, open, onToggle }: { node: DrawnNode; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const { lines, folds } = shownLines(node, open);
  const count = folds && !open ? shownLines(node, true).lines.length : lines.length;
  return (
    <>
      {node.error === undefined ? (
        <pre className={styles.value}>{lines.join('\n')}</pre>
      ) : (
        <div className={styles.error}>
          {errorLines(node).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
      {folds && (
        <button type="button" className={styles.fold} aria-expanded={open} onClick={onToggle}>
          {open ? t('docs.foldValue') : t('docs.showValue', { count })}
        </button>
      )}
      {node.kind === 'input' && (
        <div className={styles.strip}>
          <span className={styles.type}>{node.outputs[0].words}</span>
        </div>
      )}
    </>
  );
}

interface PortProps {
  port: DrawnPort;
  side: 'in' | 'out';
  y: number;
  /** At full strength: something is wired to it, or the op is drawn alone */
  wired: boolean;
}

function Port({ port, side, y, wired }: PortProps) {
  const { glyph, stacked } = portGlyph(port.type, !!port.whole, port.items);
  return (
    <span className={cc([styles.port, styles[side]])} style={{ top: y } as CSSProperties}>
      <PortShape
        type={side === 'in' ? 'receiver' : 'transmitter'}
        glyph={glyph}
        stacked={stacked}
        wired={wired}
        ground={GROUND}
        radius={PORT_RADIUS}
        placement="placed"
      />
    </span>
  );
}
