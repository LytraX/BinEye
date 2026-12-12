/**
 * A bypassed node's line from its input to its output.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { themeColor } from '@shared/theme/theme';
import styles from '../bm-node.module.scss';

const LINE = themeColor('tools.bitsmixer.nodes.line');

/**
 * A bypassed node's pass-through line: a quiet curve in the wire's colour from its main
 * input's row at the left edge to its output's row at the right edge, under the rows, so the value
 * is seen going around. Measured from the rows' boxes, again when the node's size changes
 */
export function PassLine({
  fromRef,
  toRef,
}: {
  fromRef: React.RefObject<HTMLElement | null> | undefined;
  toRef: React.RefObject<HTMLElement | null> | undefined;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [geo, setGeo] = useState<{ w: number; y1: number; y2: number } | null>(null);
  useLayoutEffect(() => {
    const box = svg.current?.parentElement;
    if (!box) return;
    const measure = () => {
      const from = fromRef?.current;
      const to = toRef?.current;
      if (!from || !to) return;
      const b = box.getBoundingClientRect();
      // The canvas's zoom scales the boxes; the line is drawn in the node's own pixels
      const scale = box.offsetWidth > 0 ? b.width / box.offsetWidth : 1;
      const mid = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return (r.top + r.height / 2 - b.top) / scale;
      };
      const next = { w: box.offsetWidth, y1: mid(from), y2: mid(to) };
      setGeo(g =>
        g && g.w === next.w && Math.abs(g.y1 - next.y1) < 0.5 && Math.abs(g.y2 - next.y2) < 0.5
          ? g
          : next
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [fromRef, toRef]);
  const d = geo
    ? `M 0 ${geo.y1} C ${geo.w * 0.42} ${geo.y1}, ${geo.w * 0.58} ${geo.y2}, ${geo.w} ${geo.y2}`
    : '';
  return (
    <svg ref={svg} className={styles.passLine} aria-hidden data-export="skip" data-bm-pass-line>
      {geo && (
        <path
          d={d}
          fill="none"
          stroke={LINE}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeOpacity={0.7}
        />
      )}
    </svg>
  );
}
