/**
 * The glyph of a source that needs the user.
 */
import { themeCssColor } from '@shared/theme/theme';
import type { SourceGlyph } from './source-model';

const ERROR = themeCssColor('app.status.error');
const MARK = themeCssColor('tools.bitsmixer.status.sourceMark');

export function Glyph({ kind }: { kind: SourceGlyph }) {
  const c = 'currentColor';
  switch (kind) {
    case 'dot':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <circle cx="6" cy="6" r="3" fill={c} />
        </svg>
      );
    case 'brokenLink':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path
            d="M5 3.2 6.2 2a2.3 2.3 0 0 1 3.3 3.3L8.3 6.5M3.7 5.5 2.5 6.7a2.3 2.3 0 0 0 3.3 3.3L7 8.8"
            fill="none"
            stroke={ERROR}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <path
            d="M1.5 1.5 3 3M10.5 10.5 9 9"
            stroke={ERROR}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'lock':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <rect x="2.5" y="5.5" width="7" height="5" rx="1" fill={c} />
          <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke={c} strokeWidth="1.2" />
        </svg>
      );
    case 'shield':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path
            d="M6 1.2 10 2.7v3c0 2.4-1.7 4.3-4 5.1-2.3-.8-4-2.7-4-5.1v-3z"
            fill="none"
            stroke={c}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path d="M6 3.6v3M6 8.2v.1" stroke={c} strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    case 'dimLink':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden opacity="0.55">
          <path
            d="M5 3.2 6.2 2a2.3 2.3 0 0 1 3.3 3.3L8.3 6.5M3.7 5.5 2.5 6.7a2.3 2.3 0 0 0 3.3 3.3L7 8.8M4.5 7.5l3-3"
            fill="none"
            stroke={c}
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'warning':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M6 1.3 11 10.3H1z" fill={ERROR} />
          <path d="M6 4.6v2.9M6 8.6v.1" stroke={MARK} strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
  }
}
