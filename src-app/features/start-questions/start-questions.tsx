/**
 * Asks the open start questions (questions.ts), one after another, over what the app opened with.
 * A question waits until the start is drawn and nothing else asks or tells something: no dialog, no
 * other modal, no file that couldn't be opened. Escape, the close button and a press outside are no
 * answer: the question is asked at the next start.
 */
import { useEffect } from 'react';
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { PRIVACY_POLICY_URL } from '@features/settings/links';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { startDone, useStartStore } from '@ui/start-loader/start-status';
import { START_QUESTIONS, type StartQuestion } from './questions';

/** How often a waiting question looks whether the way is free */
const LOOK_EVERY = 400;

const IN_THE_WAY = '.MuiModal-root, [aria-modal="true"], [data-start-error]';

function wayIsFree(): boolean {
  const { marks, tool, failure } = useStartStore.getState();
  return (
    startDone(marks, tool) &&
    !failure &&
    !useDialogStore.getState().open &&
    !document.querySelector(IN_THE_WAY)
  );
}

/** Free twice in a row: a dialog the start is about to open comes first */
async function untilFree(signal: AbortSignal): Promise<void> {
  for (let free = 0; free < 2 && !signal.aborted; ) {
    await new Promise(resolve => setTimeout(resolve, LOOK_EVERY));
    free = wayIsFree() ? free + 1 : 0;
  }
}

async function askQuestion(question: StartQuestion, signal: AbortSignal): Promise<void> {
  while (question.isOpen()) {
    await untilFree(signal);
    if (signal.aborted || !question.isOpen()) return;
    const answer = ask({
      title: i18n.t(question.titleKey),
      content: i18n.t(question.textKey),
      buttons: question.answers.map(a => ({ label: i18n.t(a.labelKey), value: a })),
      equal: true,
      aside: markdownLinkRenderer.link(PRIVACY_POLICY_URL, i18n.t('ui.settings.privacy')),
    });
    const { onClose, closeDialog } = useDialogStore.getState();
    const isShown = () => useDialogStore.getState().onClose === onClose;
    const unwatch = question.watch(() => {
      if (!question.isOpen() && isShown()) closeDialog();
    });
    const chosen = await answer;
    unwatch();
    if (chosen) chosen.answer();
    // Another dialog took its place: the question waits for it. Closed by the user, it's over
    if (!useDialogStore.getState().open) return;
  }
}

export function StartQuestions() {
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      for (const question of START_QUESTIONS) {
        if (controller.signal.aborted) return;
        await askQuestion(question, controller.signal);
      }
    })();
    return () => controller.abort();
  }, []);
  return null;
}
