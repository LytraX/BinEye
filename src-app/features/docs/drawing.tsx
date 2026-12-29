/**
 * A graph drawn as the app's nodes look: a node alone, or an example with its values. Its places and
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
import type { Point } from '@shared/domain/geometry';
import type { Drawing, DrawnNode, DrawnPort, DrawnValue } from '@shared/docs/drawing';
import { layoutGraph, type Lane } from '@shared/docs/drawing-layout';
import {
  DRAWING_GAP,
  drawnSize,
  ERROR_COLUMNS,
  shownLines,
  stripsOf,
} from '@shared/docs/drawing-size';
import { wrapWords } from '@shared/docs/text-format';
import { getCurvedPath } from '@shared/domain/wire-curve';
import { PortShape } from '@features/node-canvas/ui/connection-dot';
import { hintProps } from '@ui/controls/hint-tooltip';
import { categoryStyle } from './category-style';
import { drawingScale } from './drawing-scale';
import { TOOL_LOOKS, type ToolLook } from './tool-look';
import styles from './drawing.module.scss';

const frameStyle = ({ sheet, ground }: ToolLook) =>
  ({
    '--sheet-ground': sheet,
    '--node-ground': ground,
    // The outline of a list's port is drawn on this one (connection-dot.tsx)
    '--node-background-color': ground,
  }) as CSSProperties;
const PORT_RADIUS = 6;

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
  return drawingScale(room, width);
}

const errorLines = (node: DrawnNode) =>
  node.error === undefined ? [] : wrapWords(node.error, ERROR_COLUMNS);

function wirePath(from: Point, to: Point, lanes: readonly Lane[] = []): string {
  const curve = (a: Point, b: Point) =>
    getCurvedPath({ ...a, relativeX: 1 }, { ...b, relativeX: 0 });
  const parts: string[] = [];
  let at = from;
  for (const { left, right, y } of lanes) {
    // The node may be drawn wider than it was placed
    if (right <= at.x) continue;
    if (left > at.x) parts.push(curve(at, { x: left, y }));
    parts.push(`M ${Math.max(left, at.x)} ${y} H ${right}`);
    at = { x: right, y };
  }
  return [...parts, curve(at, to)].join(' ');
}

export function GraphDrawing({ drawing: { tool, nodes, wires } }: { drawing: Drawing }) {
  const look = TOOL_LOOKS[tool];
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { sizes, layout } = useMemo(() => {
    const sizes = new Map(
      nodes.map(node => [node.id, drawnSize(node, open.has(node.id), errorLines(node).length)])
    );
    const sizeOf = (id: string) => sizes.get(id) as NonNullable<ReturnType<typeof sizes.get>>;
    const ids = nodes.map(node => node.id);
    const layout = layoutGraph(ids, wires, sizeOf, DRAWING_GAP);
    // The ops of a column are as wide as its widest, or a wire would pass behind one of them
    const widest = new Map<number, number>();
    const ops = nodes.filter(node => node.kind === 'op');
    for (const { id } of ops) {
      const x = layout.places.get(id)?.x ?? 0;
      widest.set(x, Math.max(widest.get(x) ?? 0, sizeOf(id).width));
    }
    for (const { id } of ops)
      sizes.set(id, { ...sizeOf(id), width: widest.get(layout.places.get(id)?.x ?? 0) ?? 0 });
    return { sizes: sizeOf, layout };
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
    <div ref={frame} className={styles.frame} style={frameStyle(look)} data-doc-drawing>
      <div className={styles.graph} style={{ width: layout.width, height: layout.height, zoom }}>
        <svg className={styles.wires} width={layout.width} height={layout.height} aria-hidden>
          {wires.map((wire, i) => (
            <path
              key={`${wire.from.node}.${wire.from.port}-${wire.to.node}.${wire.to.port}`}
              d={wirePath(end(wire.from, 'out'), end(wire.to, 'in'), layout.lanes.get(i))}
              stroke={look.wire}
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
              {node.kind !== 'dot' && (
                <>
                  <Header node={node} look={look} />
                  <div className={styles.body}>
                    {node.kind === 'op' && <Rows node={node} look={look} />}
                    {(node.kind !== 'op' || node.value) && (
                      <Value
                        node={node}
                        open={open.has(node.id)}
                        onToggle={() => toggle(node.id)}
                      />
                    )}
                    <Strips ports={stripsOf(node)} />
                  </div>
                </>
              )}
              {node.inputs.map(port => (
                <Port
                  look={look}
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
                      look={look}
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
                  look={look}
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

function Header({ node, look }: { node: DrawnNode; look: ToolLook }) {
  const title = (
    <span className={styles.title} {...hintProps({ state: node.title })}>
      {node.title}
    </span>
  );
  return (
    <div className={styles.header} style={{ color: look.headerText(node) }}>
      {look.icon(node, styles.icon)}
      {node.address ? <Link to={node.address}>{title}</Link> : title}
    </div>
  );
}

function Rows({ node, look }: { node: DrawnNode; look: ToolLook }) {
  return (
    <div className={styles.rows}>
      {node.mark && <span className={styles.mark}>{look.mark(node.mark)}</span>}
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
            <span className={styles.param} {...hintProps({ state: param.value })}>
              {param.value}
            </span>
          )}
        </div>
      ))}
      {node.more && <div className={cc([styles.row, styles.type])}>{node.more}</div>}
    </div>
  );
}

/** The outputs, each on a strip of its own under the rest */
function Strips({ ports }: { ports: readonly DrawnPort[] }) {
  return ports.map(({ id, label, words }) => (
    <div key={id} className={cc([styles.strip, !words && styles.bare])}>
      {label && <span>{label}</span>}
      {words && <span className={styles.type}>{words}</span>}
    </div>
  ));
}

function Value({ node, open, onToggle }: { node: DrawnNode; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const { lines, folds } = shownLines(node, open);
  const looks = node.value?.looks;
  const all = folds && !open ? shownLines(node, true).lines : lines;
  return (
    <>
      {node.error === undefined ? (
        <pre className={styles.value}>
          {node.value?.src && <img className={styles.picture} src={node.value.src} alt="" />}
          {looks ? <LookRows lines={lines} looks={looks} /> : lines.join('\n')}
          {/* What is folded is in the page all the same, for who reads it without a script */}
          {all.length > lines.length && (
            <span hidden data-rest>
              {['', ...all.slice(lines.length)].join('\n')}
            </span>
          )}
          {/* Without it the browser leaves out an empty line at the end */}
          {!looks && !node.value?.note && lines.at(-1) === '' && <br />}
          {node.value?.note && (
            <span className={styles.note}>{`${lines.length ? '\n' : ''}${node.value.note}`}</span>
          )}
        </pre>
      ) : (
        <div className={styles.error}>
          {errorLines(node).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
      {folds && (
        <button type="button" className={styles.fold} aria-expanded={open} onClick={onToggle}>
          {open ? t('docs.foldValue') : t('docs.showValue', { count: all.length })}
        </button>
      )}
    </>
  );
}

/** A view's rows, those that stand out in their colours */
function LookRows({
  lines,
  looks,
}: {
  lines: readonly string[];
  looks: NonNullable<DrawnValue['looks']>;
}) {
  return lines.map((line, i) => (
    <span key={i} className={cc([styles.line, looks[i] && styles[looks[i]]])}>
      {line}
    </span>
  ));
}

interface PortProps {
  look: ToolLook;
  port: DrawnPort;
  side: 'in' | 'out';
  y: number;
  /** At full strength: something is wired to it, or the op is drawn alone */
  wired: boolean;
}

function Port({ look, port, side, y, wired }: PortProps) {
  return (
    <span className={cc([styles.port, styles[side]])} style={{ top: y } as CSSProperties}>
      <PortShape
        type={side === 'in' ? 'receiver' : 'transmitter'}
        {...look.port(port)}
        wired={wired}
        ground={look.ground}
        radius={PORT_RADIUS}
        placement="placed"
      />
    </span>
  );
}
