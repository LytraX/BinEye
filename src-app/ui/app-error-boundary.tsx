/**
 * The app's top-level error boundary. A render error anywhere shows a plain page instead of a blank
 * one: the error, **Reload**, and (outside VS Code) **Start with an empty session**, so a session
 * that crashes on every start can be put aside. Plain elements and inline styles only: nothing the
 * error could have broken (MUI, the theme, the stores) is used to show it. The texts come from the
 * app's translations, which are static and loaded synchronously.
 */
import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';
import { i18n } from '@i18n';
import { toolOfPath } from '@shared/domain/tools';
import pkg from '@root/package.json';

interface AppErrorBoundaryProps {
  children: ReactNode;
  /**
   * Put the stored session aside before the reload (the reload waits for a returned promise);
   * without it, only Reload is offered
   */
  onStartEmpty?: () => Promise<void> | void;
}

interface AppErrorBoundaryState {
  error: unknown;
}

const styles: Record<string, CSSProperties> = {
  page: {
    position: 'fixed',
    inset: 0,
    overflow: 'auto',
    padding: 32,
    background: '#121416',
    color: '#e8eaed',
    fontFamily: 'system-ui, sans-serif',
    fontSize: 14,
    lineHeight: 1.5,
  },
  title: { margin: '0 0 12px', fontSize: 20, fontWeight: 600 },
  error: {
    margin: '0 0 20px',
    padding: '8px 12px',
    maxWidth: 800,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    background: '#1e2124',
    border: '1px solid #3a3f44',
    borderRadius: 4,
    fontFamily: 'ui-monospace, Consolas, monospace',
    fontSize: 13,
  },
  buttons: { display: 'flex', gap: 12, flexWrap: 'wrap' },
  button: {
    padding: '6px 14px',
    background: '#2b3035',
    color: '#e8eaed',
    border: '1px solid #4a5056',
    borderRadius: 4,
    font: 'inherit',
    cursor: 'pointer',
  },
  hint: { margin: '12px 0 0', color: '#9aa0a6', fontSize: 13 },
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { error: error ?? new Error('Unknown error') };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('BinEye stopped on a render error', error, info.componentStack);
  }

  private handleReload = () => {
    location.reload();
  };

  private handleStartEmpty = () => {
    // The desktop writes its storage file asynchronously: reload once it is written
    void Promise.resolve(this.props.onStartEmpty?.())
      .catch((error: unknown) => console.error('Could not put the session aside', error))
      .finally(() => location.reload());
  };

  render() {
    const { error } = this.state;
    const { children, onStartEmpty } = this.props;

    if (!error) {
      return children;
    }

    const tool = pkg.displayName;
    // Words' session may be what stopped the page, so none of it comes back
    const hint =
      toolOfPath(location.pathname) === 'words' ? 'startEmptyWordsHint' : 'startEmptyHint';

    return (
      <div role="alert" style={styles.page}>
        <h1 style={styles.title}>{i18n.t('messages.crash.title')}</h1>
        <pre style={styles.error}>{errorMessage(error)}</pre>
        <div style={styles.buttons}>
          <button type="button" style={styles.button} onClick={this.handleReload}>
            {i18n.t('messages.crash.reload')}
          </button>
          {onStartEmpty && (
            <button type="button" style={styles.button} onClick={this.handleStartEmpty}>
              {i18n.t('messages.crash.startEmpty')}
            </button>
          )}
        </div>
        {onStartEmpty && <p style={styles.hint}>{i18n.t(`messages.crash.${hint}`, { tool })}</p>}
      </div>
    );
  }
}
