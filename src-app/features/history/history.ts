/**
 * A document's undo and redo: the two lists and their limit, when a step opens and closes, the
 * saved mark and the steps' numbers. It knows no store and no node. A tool gives it what its
 * document is (`HistoryTool`): how to take it, when two are the same, how to put one back, and what
 * a step is called and where it happened.
 *
 * A step comes from what the tool has before and after, not from the actions, so no action can
 * forget the history: the tool calls `watch` whenever its stores change, and the step closes once
 * the change is done.
 */
import { create } from 'zustand';

export type HistoryDirection = 'undo' | 'redo';

/** What a step request ended in: `skipped` is a step that changed nothing */
export type HistoryOutcome = 'applied' | 'skipped' | 'missing' | 'mismatch';

/** `Where` is the tool's own part of a step: the place it happened in, and what it shows there */
export type HistoryStep<Content, Name, Where> = {
  id: number;
  name: Name;
  before: Content;
  after: Content;
} & Where;

/** What a tool has at a moment: its document, and what else it needs to describe a step */
export interface Seen<Content> {
  content: Content;
}

type Described<Name, Where> = { name: Name } & Where;

export interface HistoryTool<Now extends Seen<Content>, Content, Name, Where> {
  capture: () => Now;
  /** No step leads from one to the other */
  same: (a: Content, b: Content) => boolean;
  /** Whether the file has the content already, when that's stricter than `same` */
  sameAsSaved?: (saved: Content, now: Content) => boolean;
  /** The steps kept; none at 0, when the host keeps a list of its own */
  limit: number;
  /** Writes that wait in the tool's fields are made, before a step closes */
  settle?: () => void;
  /** A finished change's name (`hint` is the one an action gave) and place */
  describe: (before: Now, after: Now, hint: Name | undefined) => Described<Name, Where>;
  /** The same for a field's typing, whose step opens before anything else is known */
  describeTyping: (
    target: EventTarget,
    before: Now,
    hint: Name | undefined
  ) => Described<Name, Where>;
  /** The name typing in this field gives its step */
  typingHint?: (target: EventTarget) => Name | undefined;
  /** Puts the step's content back; gives the ids of what to show of it */
  restore: (
    step: HistoryStep<Content, Name, Where>,
    direction: HistoryDirection
  ) => readonly string[];
  /** How many of the oldest steps to drop, for a limit of the tool's own */
  excess?: (
    past: readonly HistoryStep<Content, Name, Where>[],
    future: readonly HistoryStep<Content, Name, Where>[]
  ) => number;
  /** What was open closed: a step with a change in it, or nothing */
  closed?: (changed: boolean) => void;
}

export function createHistory<Now extends Seen<Content>, Content, Name, Where extends object>(
  tool: HistoryTool<Now, Content, Name, Where>
) {
  type Step = HistoryStep<Content, Name, Where>;
  interface Pending {
    before: Now;
    name?: Name;
  }

  const useStore = create<{
    undo: Step | undefined;
    redo: Step | undefined;
    /** The oldest step kept is the top of the undo list, after older ones went for `excess` */
    limited: boolean;
  }>()(() => ({ undo: undefined, redo: undefined, limited: false }));

  const past: Step[] = [];
  const future: Step[] = [];
  const listeners = new Set<(step: Step | undefined, restored: boolean) => void>();
  const restoreListeners = new Set<(ids: readonly string[]) => void>();
  /** Steps that opened and ended with no change: a host that was told of them can ask for them */
  const skipped = new Set<number>();
  /** What keeps a step open: see `hold` */
  const holds = new Set<object>();

  let observed: Now | undefined;
  let saved: Content | undefined;
  /** The last step number issued when `saved` was taken: the steps after it are unsaved */
  let savedSeq = 0;
  let lastSnapshot: { snapshot: Content; seq: number } | undefined;
  /** The step a field's typing has open: reported when typing starts, filled in when it commits */
  let open: Step | undefined;
  /** A field's typing waits to open its step until the document changes (it may only search) */
  let waitingForChange = false;
  let dropped = false;
  let pending: Pending | undefined;
  let typing: EventTarget | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let typingFlush: (() => void) | undefined;
  let queued = false;
  let watched = 0;
  let applying = 0;
  let sequence = 0;
  /** A rewind that kept no step: what the document stands on until the next step is made */
  let rewound: { standing: number; sequence: number } | undefined;

  const seen = () => observed ?? tool.capture();

  function publish(): void {
    useStore.setState({
      undo: past.at(-1),
      redo: future.at(-1),
      limited: dropped && past.length === 1,
    });
  }

  function publishChange(step?: Step, restored = false): void {
    publish();
    for (const fn of listeners) fn(step, restored);
  }

  function clearPending(): void {
    clearTimeout(timer);
    timer = undefined;
    typing = undefined;
    typingFlush = undefined;
    pending = undefined;
    open = undefined;
    waitingForChange = false;
    queued = false;
  }

  function reset(): void {
    clearPending();
    past.length = 0;
    future.length = 0;
    skipped.clear();
    dropped = false;
    rewound = undefined;
    observed = tool.capture();
    saved = observed.content;
    savedSeq = sequence;
    publish();
  }

  /** The document was loaded again from its file: the steps up to the last save stay */
  function rewind(): void {
    clearPending();
    // The saved state can lie below the steps undone since: those are in the redo list
    const all = [...past, ...[...future].reverse()].filter(step => step.id <= savedSeq);
    past.length = 0;
    past.push(...all);
    future.length = 0;
    rewound = { standing: savedSeq, sequence };
    observed = tool.capture();
    saved = observed.content;
    publish();
  }

  function push(step: Step): void {
    past.push(step);
    if (past.length > tool.limit) past.shift();
    future.length = 0;
  }

  function dropExcess(): void {
    const excess = tool.excess?.(past, future) ?? 0;
    if (!excess) return;
    past.splice(0, excess);
    dropped = true;
  }

  /** The change is done: its step closes, or a field's typing opens its own */
  function settleChange(): void {
    if (typing && waitingForChange && pending) {
      // The document changed under a field's typing: the typing is an edit from here on
      if (!tool.same(pending.before.content, tool.capture().content)) {
        waitingForChange = false;
        openTypingStep(typing, pending);
      } else queued = false;
      return;
    }
    if (queued && !typing) flush();
  }

  /** The tool's stores changed */
  function watch(): void {
    watched++;
    if (applying || queued) return;
    queued = true;
    if (holds.size) return;
    // Subscribers can enqueue an update of their own during the original store mutation.
    queueMicrotask(() =>
      queueMicrotask(() => {
        if (!holds.size) settleChange();
      })
    );
  }

  /**
   * Keeps the step open until the function it gives is called: a press held, a run of wheel ticks,
   * something still being measured. A `flush` meanwhile closes what there is as a step, and what
   * comes after is another.
   */
  function hold(): () => void {
    const held = {};
    holds.add(held);
    return () => {
      if (holds.delete(held) && !holds.size && queued) settleChange();
    };
  }

  const held = (): boolean => holds.size > 0;

  /** The name an action gives the step it makes; the first one stays unless `replaces` says so */
  function hint(name: Name, replaces?: (named: Name) => boolean): void {
    if (applying) return;
    pending ??= { before: seen() };
    if (!pending.name || replaces?.(pending.name)) pending.name = name;
    watch();
  }

  function flush(): void {
    if (applying) return;
    if (!queued && !pending && !typing) return;
    queued = false;
    clearTimeout(timer);
    timer = undefined;
    typing = undefined;
    const opened = open;
    open = undefined;
    const commit = typingFlush;
    typingFlush = undefined;
    applying++;
    try {
      commit?.();
      tool.settle?.();
    } finally {
      applying--;
    }
    const next = tool.capture();
    const previous = pending?.before ?? observed ?? next;
    const name = pending?.name;
    pending = undefined;
    observed = next;
    if (tool.same(previous.content, next.content)) {
      if (opened) {
        const at = past.lastIndexOf(opened);
        if (at >= 0) past.splice(at, 1);
        skipped.add(opened.id);
        if (skipped.size > 4 * tool.limit) skipped.delete(skipped.values().next().value as number);
        publishChange();
      }
      tool.closed?.(false);
      return;
    }

    const described = tool.describe(previous, next, name);
    const before = previous.content;
    const after = next.content;
    if (opened && past.includes(opened)) {
      // The step keeps the name it opened with: it is also the label a host's list holds
      Object.assign(opened, described, { name: opened.name, before, after });
      dropExcess();
      publishChange();
    } else {
      const step: Step = { ...described, id: ++sequence, before, after };
      push(step);
      dropExcess();
      publishChange(step);
    }
    tool.closed?.(true);
  }

  /** Keep the current input event and its store writes together until the field commits. */
  function startTyping(
    target: EventTarget,
    commit?: () => void,
    /** The step opens when the document changes: the field may only search */
    opensOnChange = false
  ): void {
    if (applying) return;
    if (typing !== target) {
      if (typing || pending || queued) flush();
      typing = target;
      waitingForChange = opensOnChange;
      pending = { before: seen(), name: tool.typingHint?.(target) };
      if (!opensOnChange) openTypingStep(target, pending);
    }
    typingFlush = commit ?? typingFlush;
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  }

  /** The step of a field's typing exists from the first key, so a host's list has it at once */
  function openTypingStep(target: EventTarget, { before, name }: Pending): void {
    const step: Step = {
      ...tool.describeTyping(target, before, name),
      id: ++sequence,
      before: before.content,
      after: before.content,
    };
    open = step;
    push(step);
    publishChange(step);
  }

  /** Drop the draft's scheduled write while keeping the edit open for its replacement. */
  function discardTypingDraft(target: EventTarget): void {
    if (typing !== target) return;
    clearTimeout(timer);
    timer = undefined;
    typingFlush = undefined;
  }

  /** What the field typed in waits to write is written; its step stays open */
  function commitTyping(): void {
    if (!applying) typingFlush?.();
  }

  function finishTyping(target: EventTarget): void {
    if (typing === target)
      queueMicrotask(() => {
        if (typing === target) flush();
      });
  }

  /**
   * The number of the step the document stands on: the top of the undo list, or, with every step
   * undone, the one before the first of the redo list. With no steps at all it is the last one made,
   * unless a rewind dropped that one
   */
  function standingStep(): number {
    const top = past.at(-1);
    if (top) return top.id;
    const next = future.at(-1);
    if (next) return next.id - 1;
    return rewound?.sequence === sequence ? rewound.standing : sequence;
  }

  /** Grows with every change of the stores, so two reads tell whether there was one */
  function changes(): number {
    return watched;
  }

  function snapshot(): Content {
    flush();
    const { content } = seen();
    lastSnapshot = { snapshot: content, seq: standingStep() };
    return content;
  }

  /** The content the file holds (none: the file's is unknown, so the document is never clean) */
  function markSaved(content: Content | undefined): void {
    saved = content;
    savedSeq = content && lastSnapshot?.snapshot === content ? lastSnapshot.seq : standingStep();
  }

  function dirty(): boolean {
    return !saved || !observed || !(tool.sameAsSaved ?? tool.same)(saved, observed.content);
  }

  /** The lists hold one step only: from `before` to what the document is now */
  function startWith(before: Content, describe: (now: Now) => Described<Name, Where>): Step {
    clearPending();
    observed = tool.capture();
    const step: Step = {
      ...describe(observed),
      id: ++sequence,
      before,
      after: observed.content,
    };
    past.length = 0;
    future.length = 0;
    past.push(step);
    saved = before;
    savedSeq = step.id - 1;
    publishChange(step);
    return step;
  }

  /**
   * A change the page makes for the user, not an edit of theirs: `change` makes it, and
   * `rewritten` gives each content the steps hold as it's to be from now on
   */
  function rewrite(
    change: () => void,
    rewritten: (content: Content, before: Content, after: Content) => Content
  ): void {
    flush();
    const before = tool.capture().content;
    applying++;
    try {
      change();
    } finally {
      applying--;
    }
    const after = tool.capture();
    for (const step of [...past, ...future]) {
      step.before = rewritten(step.before, before, after.content);
      step.after = rewritten(step.after, before, after.content);
    }
    observed = after;
    publishChange();
  }

  /**
   * What ends a moment after its step closed (a new node's measured place) becomes part of that
   * step, the top one when `fits` says it's the one. False when it doesn't and nothing was changed.
   */
  function amend(fits: (step: Step) => boolean, change: () => void): boolean {
    if (queued || pending || typing || future.length) return false;
    const step = past.at(-1);
    if (!step || !fits(step)) return false;
    applying++;
    try {
      change();
      observed = tool.capture();
      step.after = observed.content;
    } finally {
      applying--;
    }
    publishChange();
    return true;
  }

  /** A field's typing is open, a press is held, or a change is being put in: not now */
  const busy = (): boolean => typing !== undefined || holds.size > 0 || applying > 0;

  /**
   * A change that isn't the user's: it is a step of its own at once, and joins nothing they do.
   * Null when nothing differs after it. Not while `busy`
   */
  function record(
    change: () => void,
    describe: (before: Now, after: Now) => Described<Name, Where>
  ): Step | null {
    flush();
    const before = seen();
    applying++;
    try {
      change();
      tool.settle?.();
    } finally {
      applying--;
    }
    const after = tool.capture();
    observed = after;
    if (tool.same(before.content, after.content)) return null;
    const step: Step = {
      ...describe(before, after),
      id: ++sequence,
      before: before.content,
      after: after.content,
    };
    push(step);
    dropExcess();
    publishChange(step);
    tool.closed?.(true);
    return step;
  }

  /**
   * Undoes or redoes the top step, which must be step `id` when given. `put` puts its content back
   * in the place of `restore`, and shows nothing: for one who isn't the user
   */
  function applyStep(
    direction: HistoryDirection,
    id?: number,
    put?: (step: Step) => void
  ): HistoryOutcome {
    flush();
    if (id !== undefined && skipped.has(id)) return 'skipped';
    const stack = direction === 'undo' ? past : future;
    const step = stack.at(-1);
    if (!step) return 'missing';
    if (id !== undefined && step.id !== id) return 'mismatch';
    applying++;
    try {
      if (put) put(step);
      else {
        const shown = tool.restore(step, direction);
        for (const fn of restoreListeners) fn(shown);
      }
      observed = tool.capture();
      stack.pop();
      (direction === 'undo' ? future : past).push(step);
    } finally {
      applying--;
    }
    publishChange(undefined, true);
    return 'applied';
  }

  function apply(direction: HistoryDirection, id?: number): boolean {
    const outcome = applyStep(direction, id);
    return outcome === 'applied' || outcome === 'skipped';
  }

  observed = tool.capture();

  function listen<Fn>(to: Set<Fn>, fn: Fn): () => void {
    to.add(fn);
    return () => to.delete(fn);
  }

  return {
    useStore,
    seen,
    watch,
    hold,
    /** Whether anything keeps the step open */
    held,
    hint,
    flush,
    reset,
    rewind,
    startTyping,
    discardTypingDraft,
    finishTyping,
    commitTyping,
    /** The field whose typing is open */
    typingTarget: () => typing,
    changes,
    snapshot,
    markSaved,
    dirty,
    startWith,
    rewrite,
    amend,
    record,
    busy,
    applyStep,
    apply,
    onChange: (fn: (step: Step | undefined, restored: boolean) => void) => listen(listeners, fn),
    onRestore: (fn: (ids: readonly string[]) => void) => listen(restoreListeners, fn),
    /** Both lists, as they are kept: the undo list oldest first, the redo list newest first */
    steps: (): readonly Step[] => [...past, ...future],
    /** The steps' numbers in both lists, each oldest first, and the skipped ones */
    stepIds: (): { undo: number[]; redo: number[]; skipped: ReadonlySet<number> } => ({
      undo: past.map(step => step.id),
      redo: [...future].reverse().map(step => step.id),
      skipped,
    }),
    /** Whether a field's typing still fills in this step */
    isOpen: (step: Step) => step === open,
    /** The last step number issued */
    sequence: () => sequence,
    /** Where the history stands now, and the next step a redo would make */
    standing: (): { standing: number; next: number | null; issued: number } => ({
      standing: standingStep(),
      next: future.at(-1)?.id ?? null,
      issued: sequence,
    }),
  };
}
