/**
 * The status icon's glyphs (bitsmixer-nodes.md 4.4): 12 px, drawn in the header's text colour
 * (`currentColor`), the error and warning ones in the theme's colours. Plain SVG strokes, so they
 * stay sharp at every zoom.
 */
import React from 'react';
import { themeCssColor } from '@shared/theme/theme';
import type { StatusKind } from './status-model';
import styles from './status.module.scss';

const SIZE = 12;
/** A warning's own mark, on its triangle */
const MARK = themeCssColor('tools.bitsmixer.status.glyphMark');

function Svg({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width={SIZE}
      height={SIZE}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

/** A warning: a triangle with its mark (input and limit errors, a refused text, a damaged value) */
function Warning({ color }: { color: string }) {
  return (
    <Svg>
      <path d="M6 1.4 L11 10.4 H1 Z" fill={color} stroke={color} strokeWidth={1} />
      <path d="M6 4.6 V7.1" stroke={MARK} strokeWidth={1.4} />
      <circle cx={6} cy={8.9} r={0.75} fill={MARK} stroke="none" />
    </Svg>
  );
}

export function StatusGlyph({
  kind,
  colors,
}: {
  kind: StatusKind;
  colors: { error: string; warning: string };
}) {
  switch (kind) {
    case 'chainOpaque':
    case 'inputError':
    case 'sourceError':
      return <Warning color={colors.error} />;
    // A limit; a parameter's refused text (the output isn't what the field shows)
    case 'limitError':
    case 'damagedValue':
    case 'chainSourceUnreadable':
    case 'draft':
      return <Warning color={colors.warning} />;
    // A cut; an op stopped at its own most, a cut too
    case 'cut':
    case 'truncated':
      // Scissors
      return (
        <Svg>
          <circle cx={3} cy={9} r={1.6} />
          <circle cx={9} cy={9} r={1.6} />
          <path d="M4.2 7.9 L9.2 1.5 M7.8 7.9 L2.8 1.5" />
        </Svg>
      );
    case 'weakKey':
      // A key (a weak DES key, accepted), its bow in the warning colour
      return (
        <Svg>
          <circle cx={3.6} cy={6} r={2.2} stroke={colors.warning} strokeWidth={1.4} />
          <path d="M5.8 6 H10.8 M9.2 6 V8.2 M10.8 6 V7.6" />
        </Svg>
      );
    case 'desktopOnly':
      // A monitor
      return (
        <Svg>
          <rect x={1.2} y={1.8} width={9.6} height={6.6} rx={1} />
          <path d="M4 10.6 H8 M6 8.4 V10.6" />
        </Svg>
      );
    case 'spilling':
      // A disk: a cylinder
      return (
        <Svg>
          <ellipse cx={6} cy={3} rx={4.3} ry={1.6} />
          <path d="M1.7 3 V9 C1.7 10.9 10.3 10.9 10.3 9 V3" />
          <path d="M1.7 6 C1.7 7.9 10.3 7.9 10.3 6" />
        </Svg>
      );
    case 'slower':
      // A gauge, its needle low
      return (
        <Svg>
          <path d="M1.6 8.6 A4.6 4.6 0 0 1 10.4 8.6" />
          <path d="M6 8.4 L3.6 5.6" />
          <circle cx={6} cy={8.4} r={0.8} fill="currentColor" stroke="none" />
        </Svg>
      );
    case 'singleThreaded':
      // A single bar where there could be several
      return (
        <Svg>
          <path d="M6 2 V10" strokeWidth={2} />
          <path d="M2.6 4.5 V10 M9.4 4.5 V10" strokeOpacity={0.45} strokeDasharray="1.2 1.4" />
        </Svg>
      );
    case 'checksFailed':
      // A Check monitor's checks didn't pass: a red ring with a cross, not the
      // warning's triangle, since the node itself ran fine
      return (
        <Svg>
          <circle cx={6} cy={6} r={4.6} stroke={colors.error} strokeWidth={1.4} />
          <path d="M4.3 4.3 L7.7 7.7 M7.7 4.3 L4.3 7.7" stroke={colors.error} strokeWidth={1.4} />
        </Svg>
      );
    case 'bypassed':
      // An arrow around the node
      return (
        <Svg>
          <path d="M1.5 8 H4 M8 8 H10.5 M4 8 C4 3 8 3 8 8" />
          <path d="M9 6.5 L10.5 8 L9 9.5" />
        </Svg>
      );
    case 'approval':
      // A shield
      return (
        <Svg>
          <path d="M6 1.3 L10.2 2.9 V6 C10.2 8.5 8.4 10 6 10.8 C3.6 10 1.8 8.5 1.8 6 V2.9 Z" />
        </Svg>
      );
    case 'chainChanged':
    case 'chainChangedHere':
    case 'stale':
      return (
        <Svg>
          <circle cx={6} cy={6} r={1.8} fill="currentColor" stroke="none" />
        </Svg>
      );
    case 'chainNewer':
      // A small up arrow: a newer version at the source
      return (
        <Svg>
          <path d="M6 9.4 V3.2 M3.7 5.5 L6 3.2 L8.3 5.5" />
        </Svg>
      );
    case 'chainBothChanged':
      // The two together: the arrow, then the dot
      return (
        <Svg>
          <path d="M4 9.4 V3.2 M2 5.2 L4 3.2 L6 5.2" />
          <circle cx={9} cy={6.6} r={1.6} fill="currentColor" stroke="none" />
        </Svg>
      );
    default:
      return null;
  }
}

/**
 * The running ring (4.5): an arc of the run's progress, or a turning quarter while the total
 * isn't known; on hover it turns into × (cancel)
 */
export function ProgressRing({
  fraction,
  hovered,
}: {
  /** done / total, or null (indeterminate) */
  fraction: number | null;
  hovered: boolean;
}) {
  if (hovered) {
    return (
      <Svg>
        <path d="M3 3 L9 9 M9 3 L3 9" strokeWidth={1.6} />
      </Svg>
    );
  }
  const r = 4.6;
  const c = 2 * Math.PI * r;
  const shown = fraction === null ? 0.25 : Math.max(0.02, Math.min(1, fraction));
  return (
    <svg width={SIZE} height={SIZE} viewBox="0 0 12 12" aria-hidden>
      <circle
        cx={6}
        cy={6}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.25}
        strokeWidth={1.6}
      />
      <g className={fraction === null ? styles.turning : undefined}>
        <circle
          cx={6}
          cy={6}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeDasharray={`${shown * c} ${c}`}
          transform="rotate(-90 6 6)"
        />
      </g>
    </svg>
  );
}
