/**
 * A window an agent's server started closes: what is unsaved in it and wouldn't come back with
 * the next start is asked about first (docs/en/architecture/HOST.md, "Closing"). The
 * user's own windows ask nothing: their session brings everything back
 */
import i18n from 'i18next';
import { TOOLS } from '@shared/domain/tools';
import { ask } from '@shared/ui/dialog-system/ask';
import { askBeforeClose } from '@utils/before-close';
import { flushHostStorage } from '@utils/store/host-storage';
import { isAlone, sessionPlace } from '@utils/store/session-place';
import { freshWindow } from '@utils/system';
import { unsavedIn, type UnsavedDocument } from './open-documents';

const askAbout = (name: string) =>
  ask<'save' | 'no'>({
    title: i18n.t('ui.agents.leave.title', { name }),
    content: i18n.t('ui.agents.leave.text'),
    icon: 'warning',
    buttons: [
      { label: i18n.t('ui.agents.leave.save'), value: 'save' },
      { label: i18n.t('ui.agents.leave.no'), value: 'no', color: 'danger' },
    ],
    cancel: i18n.t('ui.cancel'),
  });

async function askAll(left: readonly UnsavedDocument[]): Promise<boolean> {
  // Every answer before anything is done: a Cancel at the second leaves the first as it was
  const answers: ('save' | 'no')[] = [];
  for (const { name } of left) {
    const answer = await askAbout(name);
    if (answer === null) return false;
    answers.push(answer);
  }
  for (const [i, { live }] of left.entries())
    if (answers[i] === 'save' && !(await live.saveAsUser())) return false;
  for (const [i, { live }] of left.entries())
    if (answers[i] === 'no' && (await live.close()) !== null) return false;
  return true;
}

function leftBehind(): UnsavedDocument[] {
  const unsaved = TOOLS.flatMap(tool => unsavedIn(tool) ?? []);
  if (!unsaved.length) return [];
  // Another BinEye that runs writes its own session there later
  const alone = isAlone();
  return unsaved.filter(({ tool }) => !alone || !sessionPlace(tool)?.isFree());
}

/** Gives what ends it, for a page that can't show the question any more */
export function askBeforeLeaving(): (() => void) | undefined {
  if (freshWindow === null) return;
  return askBeforeClose({
    question() {
      const left = leftBehind();
      return left.length ? () => askAll(left) : null;
    },
    last() {
      for (const tool of TOOLS) {
        sessionPlace(tool)?.share();
        sessionPlace(tool)?.forget();
      }
      return flushHostStorage();
    },
  });
}
