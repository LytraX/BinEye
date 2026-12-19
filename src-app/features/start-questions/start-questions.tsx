/**
 * Asks the open start questions (questions.ts), one after another, over what the app opened with.
 * A question waits until nothing else asks (nothing-asks.ts). Escape, the close button and a press outside are no
 * answer: the question is asked at the next start.
 */
import { useEffect } from 'react';
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { PRIVACY_POLICY_URL } from '@features/settings/links';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { untilNothingAsks } from './nothing-asks';
import { START_QUESTIONS, type StartQuestion } from './questions';

async function askQuestion(question: StartQuestion, signal: AbortSignal): Promise<void> {
  while (question.isOpen()) {
    await untilNothingAsks(() => signal.aborted);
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
