import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { enqueueSnackbar } from 'notistack';
import { ValuePopover } from '@ui/popover/value-popover';
import styles from '@ui/popover/value-popover.module.scss';
import { useClipboardRefusal, writeTextClipboard } from '@ui/clipboard';
import { CopyIndicator, useCopyFeedback, useCopyText } from '@ui/copy-feedback';
import { NodeActionButton } from '../nodes/node-action-button';
import { formatSize } from '../nodes/repeat-size';
import { COPY_MAX } from './copy';
import { RowValueError, textPages, type ValuePage } from './row-value';

export interface ReaderTarget {
  anchor: HTMLElement;
  position?: () => DOMRectReadOnly | null;
  restoreFocus: () => void;
  copyControl?: HTMLElement;
}

interface CopyPreview extends ReaderTarget {
  text: string;
}

export function useRowCopy() {
  const { t } = useTranslation();
  const feedback = useCopyFeedback();
  const unavailable = useClipboardRefusal(s => s.text);
  const [prepared, setPrepared] = useState<CopyPreview | null>(null);
  const attempt = useRef(0);
  useEffect(
    () => () => {
      attempt.current++;
    },
    []
  );
  const copy = async (
    target: ReaderTarget,
    getText: () => Promise<string> | string,
    control = target.copyControl
  ) => {
    const current = ++attempt.current;
    let payload: ReturnType<typeof getText>;
    try {
      payload = getText();
    } catch (error) {
      enqueueSnackbar(t(valueErrorKey(error), { max: formatSize(COPY_MAX) }));
      return;
    }
    const [read, result] = await Promise.allSettled([payload, writeTextClipboard(payload)]);
    if (current !== attempt.current) return;
    if (read.status === 'rejected') {
      enqueueSnackbar(t(valueErrorKey(read.reason), { max: formatSize(COPY_MAX) }));
    } else {
      const status = result.status === 'fulfilled' ? result.value : 'failed';
      feedback(control, status);
      if (status !== 'copied' && target.anchor.isConnected)
        setPrepared({ ...target, text: read.value });
    }
  };
  return {
    copy,
    prepared,
    clear: () => {
      ++attempt.current;
      setPrepared(null);
    },
    unavailable,
  };
}

function valueErrorKey(error: unknown) {
  return `tools.bitsmixer.nodes.tree.copy.${error instanceof RowValueError ? error.problem : 'readFailed'}`;
}

export function PreparedCopy({ target, onClose }: { target: CopyPreview; onClose: () => void }) {
  const { t } = useTranslation();
  const unavailable = useClipboardRefusal(s => s.text);
  const copy = useCopyText();
  const pages = useCallback(() => textPages(target.text), [target.text]);
  return (
    <RowReader
      target={target}
      title={t('tools.bitsmixer.nodes.tree.copy.prepared')}
      pages={pages}
      onClose={onClose}
      actions={
        <div className={styles.bar}>
          <NodeActionButton
            disabledReason={unavailable ? t('ui.clipboard.refused') : null}
            onClick={event => copy(event.currentTarget, target.text)}
          >
            <CopyIndicator>{t('tools.bitsmixer.nodes.tree.reader.copy')}</CopyIndicator>
          </NodeActionButton>
        </div>
      }
    />
  );
}

export function RowReader({
  target,
  title,
  loadKey,
  pages,
  onClose,
  actions,
}: {
  target: ReaderTarget;
  title?: string;
  loadKey?: () => Promise<string | null>;
  pages: () => AsyncGenerator<ValuePage> | Generator<ValuePage>;
  onClose: () => void;
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState(false);
  const [values, setValues] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loader = useRef<((next: number) => void) | null>(null);
  useEffect(() => {
    let closed = false;
    let pending = false;
    const iterator = pages();
    if (loadKey)
      void loadKey().then(
        text => {
          if (!closed) setKey(text);
        },
        () => {
          if (!closed) setKeyError(true);
        }
      );
    loader.current = async (next: number) => {
      if (pending) return;
      pending = true;
      setLoading(true);
      try {
        const part = await iterator.next();
        if (closed) return;
        if (part.done) setFinished(true);
        else {
          const { text, last } = part.value;
          setValues(old => [...old, text]);
          setFinished(last);
          setIndex(next);
        }
      } catch (reason) {
        if (!closed) setError(reason instanceof RowValueError ? reason.problem : 'readFailed');
      } finally {
        pending = false;
        if (!closed) setLoading(false);
      }
    };
    loader.current(0);
    return () => {
      closed = true;
      loader.current = null;
      void iterator.return(undefined);
    };
  }, [loadKey, pages]);
  const page = values[index] ?? '';
  const next = index + 1;
  const noNext = next >= values.length && (finished || error !== null || loading);
  const w = (name: string) => t(`tools.bitsmixer.nodes.tree.reader.${name}`);
  return (
    <ValuePopover {...target} title={title ?? w('title')} closeLabel={w('close')} onClose={onClose}>
      {key !== null && (
        <>
          <span className={styles.label}>{w('key')}</span>
          <pre className={`${styles.text} ${styles.key}`} tabIndex={0} data-bm-reader-key>
            {key}
          </pre>
        </>
      )}
      {keyError && <p role="status">{w('keyError')}</p>}
      {!title && <span className={styles.label}>{w('value')}</span>}
      <pre key={index} className={styles.text} tabIndex={0} data-bm-reader-value>
        {page}
      </pre>
      {(!finished || values.length > 1 || error) && (
        <div className={styles.bar}>
          <NodeActionButton
            disabledReason={index === 0 ? w('first') : null}
            onClick={() => setIndex(index - 1)}
          >
            {w('previous')}
          </NodeActionButton>
          <NodeActionButton
            disabledReason={noNext ? w(loading ? 'loading' : 'end') : null}
            onClick={() => (next < values.length ? setIndex(next) : loader.current?.(next))}
          >
            {w('next')}
          </NodeActionButton>
          <span role="status">
            {loading
              ? w('loading')
              : error
                ? t(`tools.bitsmixer.nodes.tree.reader.${error}`, { max: formatSize(COPY_MAX) })
                : finished && next >= values.length
                  ? t('tools.bitsmixer.nodes.tree.reader.lastPage', { n: next })
                  : t('tools.bitsmixer.nodes.tree.reader.page', { n: next })}
          </span>
        </div>
      )}
      {actions}
    </ValuePopover>
  );
}
