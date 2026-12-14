/**
 * What BinEye asks once, in the order asked (docs/en/architecture/UPDATES.md, "The question"). A
 * question is asked while its setting holds no answer, so a new user and one who updated are asked
 * alike; another one is another entry here.
 */
import { updates } from '@features/updates';
import type { UpdateChoice } from '@features/updates/update-state';

export interface StartQuestion {
  key: string;
  /** Whether this copy is to ask it now: it applies here, and isn't answered */
  isOpen: () => boolean;
  /** Tells when `isOpen` may have changed (answered in Settings, or in another window) */
  watch: (changed: () => void) => () => void;
  titleKey: string;
  textKey: string;
  /** Equal answers: none is the dialog's main one */
  answers: readonly { labelKey: string; answer: () => void }[];
}

function updateQuestion(): StartQuestion[] {
  if (!updates) return [];
  const { choice } = updates;
  const answer = (check: UpdateChoice) => () => updates?.choose(check);
  return [
    {
      key: 'updates',
      isOpen: () => choice.getState().updates.check === 'ask',
      watch: changed => choice.subscribe(changed),
      titleKey: 'ui.updates.question',
      textKey: 'ui.updates.questionText',
      answers: [
        { labelKey: 'ui.updates.no', answer: answer('no') },
        { labelKey: 'ui.updates.yes', answer: answer('yes') },
      ],
    },
  ];
}

export const START_QUESTIONS: readonly StartQuestion[] = [...updateQuestion()];
