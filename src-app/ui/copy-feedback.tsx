import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { enqueueSnackbar } from 'notistack';
import { LuCheck } from 'react-icons/lu';
import { writeTextClipboard, type ClipboardStatus } from './clipboard';
import styles from './copy-feedback.module.scss';

const checks = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function useCopyFeedback() {
  const { t } = useTranslation();
  return useCallback(
    (control: HTMLElement | null | undefined, status: ClipboardStatus) => {
      if (control) {
        clearTimeout(checks.get(control));
        checks.delete(control);
        control.removeAttribute('data-copy-complete');
      }
      if (status === 'retry' || status === 'failed') enqueueSnackbar(t(`ui.clipboard.${status}`));
      if (status !== 'copied' || !control?.isConnected) return;
      control.setAttribute('data-copy-complete', '');
      checks.set(
        control,
        setTimeout(() => {
          control.removeAttribute('data-copy-complete');
          checks.delete(control);
        }, 1200)
      );
    },
    [t]
  );
}

export function useCopyText() {
  const feedback = useCopyFeedback();
  return useCallback(
    (control: HTMLElement | null, text: string) => {
      void writeTextClipboard(text).then(status => feedback(control, status));
    },
    [feedback]
  );
}

/** Leave the original content in flow so showing the check keeps the control the same size. */
export function CopyIndicator({ children }: { children: ReactNode }) {
  return (
    <span className={styles.indicator}>
      <span className={styles.content}>{children}</span>
      <span className={styles.check} aria-hidden="true">
        <LuCheck />
      </span>
    </span>
  );
}
