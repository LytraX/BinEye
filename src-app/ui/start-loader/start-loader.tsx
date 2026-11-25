/**
 * The start's loader (UI.md, "The start's loader"): one line that says what's happening, over a
 * slim bar. The bar fills only where there's a real measure (`progress`); without one a short
 * segment travels (still, with reduced motion). A failure says what failed, with Retry.
 *
 * The same markup and classes as index.html's first stage (start-loader.css), so React takes it
 * over in the same place and size. `delayMs`: how long until it shows, from its mount (negative:
 * it's shown already, as the HTML's was).
 */
import './start-loader.css';

export interface StartLoaderProps {
  text: string;
  /** 0 to 1, or null: nothing measurable */
  progress: number | null;
  delayMs: number;
  failure?: { text: string; retry: string; onRetry: () => void } | null;
}

export function StartLoader({ text, progress, delayMs, failure }: StartLoaderProps) {
  return (
    <div
      className="bineye-loader"
      role={failure ? 'alert' : 'status'}
      aria-live="polite"
      aria-busy={failure ? undefined : true}
      data-failed={failure ? '' : undefined}
      // A failure shows at once; otherwise the HTML's own delay, carried over
      style={{ animationDelay: `${failure ? 0 : Math.round(delayMs)}ms` }}
    >
      {!failure && (
        <div
          className="bineye-loader__track"
          data-indeterminate={progress === null ? '' : undefined}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
        >
          <div
            className="bineye-loader__fill"
            style={progress === null ? undefined : { width: `${(progress * 100).toFixed(1)}%` }}
          />
        </div>
      )}
      <div className="bineye-loader__text">{failure ? failure.text : text}</div>
      {failure && (
        <button type="button" className="bineye-loader__retry" onClick={failure.onRetry}>
          {failure.retry}
        </button>
      )}
    </div>
  );
}
