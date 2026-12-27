/**
 * An agent's changes of the documents open here (docs/en/architecture/MCP.md, "An open document"):
 * the content its server made takes the place of the revision it was made from, as one step of the
 * user's undo. One that comes while the user drags, types or has a menu open waits for them
 */
import type { ApplyAnswer, NotChanged, UndoAnswer } from '@shared/mcp/app/messages';
import { revisionOf } from './document-copy';
import { documentCalled, type LiveDocument } from './open-documents';
import { pictureUnderWay } from './picture-state';
import { userIsBusy } from './user-busy';

/** How often a change that waits looks whether the user is done */
const LOOK_EVERY = 80;
/** The longest a server may ask to wait */
const WAIT_MOST = 10_000;

/** The steps each agent's session made, by the document: the only ones it may undo */
const made = new Map<string, Set<number>>();
const madeBy = (session: string, id: string) => `${id} ${session}`;

/**
 * Runs `change` on an open document once nothing is in the way, and answers; at once where it can.
 * Gives what calls it off: nothing is changed after that
 */
export function whenFree<Answer>(
  id: string,
  wait: number,
  change: (live: LiveDocument) => Answer,
  answer: (given: Answer | NotChanged) => void
): () => void {
  return untilFree<Answer | NotChanged>(
    wait,
    () => {
      const live = documentCalled(id)?.source.live;
      if (!live) return { over: { gone: true } };
      const refused = live.refuses();
      if (refused !== null) return { over: { refused } };
      return live.busy() ? null : { go: () => change(live) };
    },
    answer
  );
}

/**
 * The same for what is in no document yet. `look` says each time what there is to do, or that
 * it's over; null while it has to wait
 */
export function untilFree<Answer>(
  wait: number,
  look: () => { go: () => Answer } | { over: Answer } | null,
  answer: (given: Answer | { busy: true }) => void
): () => void {
  const until = Date.now() + Math.min(Math.max(wait, 0), WAIT_MOST);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = () => {
    const found = look();
    if (found && 'over' in found) return answer(found.over);
    if (found && !pictureUnderWay.now && !userIsBusy()) return answer(found.go());
    if (Date.now() >= until) return answer({ busy: true });
    timer = setTimeout(again, LOOK_EVERY);
  };
  again();
  return () => clearTimeout(timer);
}

export function applyEdit(
  by: { session: string; name: string },
  { id, revision, content, wait }: { id: string; revision: string; content: string; wait: number },
  answer: (given: ApplyAnswer) => void
): () => void {
  const put = () =>
    whenFree<ApplyAnswer>(
      id,
      wait,
      live => {
        if (revisionOf(id, live) !== revision) return { changed: true };
        const step = live.apply(content, by.name);
        if (typeof step === 'string') return { refused: step };
        if (step !== null) {
          for (const key of made.keys()) if (!documentCalled(key.split(' ')[0])) made.delete(key);
          const key = madeBy(by.session, id);
          made.set(key, (made.get(key) ?? new Set()).add(step));
        }
        return { revision: revisionOf(id, live) };
      },
      answer
    );
  const loading = documentCalled(id)?.source.live?.loads?.(content);
  if (!loading) return put();
  let isOver = false;
  let stop = () => {
    isOver = true;
  };
  void loading.then(() => {
    if (!isOver) stop = put();
  });
  return () => stop();
}

/** Undoes the last step, where this session made it */
export function undoEdit(
  session: string,
  { id, wait }: { id: string; wait: number },
  answer: (given: UndoAnswer) => void
): () => void {
  return whenFree<UndoAnswer>(
    id,
    wait,
    live => {
      const last = live.lastStep();
      if (!last || !made.get(madeBy(session, id))?.has(last.id)) return { not: true };
      live.undo(last.id);
      return { revision: revisionOf(id, live), undone: last.name };
    },
    answer
  );
}
