import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { enqueueSnackbar } from 'notistack';
import { LuCheck } from 'react-icons/lu';
import { writeTextClipboard, type ClipboardStatus } from './clipboard';
import styles from './copy-feedback.module.scss';

const checks = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function endCheck(control: HTMLElement): void {
  clearTimeout(checks.get(control));
  checks.delete(control);
  control.removeAttribute('data-copy-complete');
}

/** The check on a control with a `CopyIndicator` */
export function showCopied(control: HTMLElement | null | undefined): void {
  if (!control?.isConnected) return;
  endCheck(control);
  control.setAttribute('data-copy-complete', '');
  checks.set(
    control,
    setTimeout(() => endCheck(control), 1200)
  );
}

export function useCopyFeedback() {
  const { t } = useTranslation();
  return useCallback(
    (control: HTMLElement | null | undefined, status: ClipboardStatus) => {
      if (control) endCheck(control);
      if (status === 'retry' || status === 'failed') enqueueSnackbar(t(`ui.clipboard.${status}`));
      if (status === 'copied') showCopied(control);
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
