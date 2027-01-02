/**
 * A press of Send: sends the Request, and those that were set to follow it once their turn comes. What
 * goes and after what is `request-press.ts`, what sends one is `send.ts`. Nothing of it is saved.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import {
  pressOrder,
  turnOf,
  waitsNow,
  type PressKind,
  type PressNow,
  type StepState,
} from '@shared/tools/bitsmixer/projection/request-press';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { isInPress, usePresses, type InPress } from '@/bitsmixer/stores/presses';
import { factsOf, setFacts, type NotSent } from '@/bitsmixer/stores/replies';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { lackOf } from './request-wires';
import { send, Stopped, type Sent } from './send';
import { tabSheet } from './tab-sheet';

interface Step {
  state: StepState;
  waitsFor: readonly string[];
  /** As it was at the press: its node can be gone by now */
  name: string;
  /** What those after it say, once it's `stopped` */
  because?: NotSent;
}

/** The first answer that stops what comes after it */
const FIRST_BAD = 400;

/** What one says that isn't sent because of it */
function becauseOf(sent: Sent, name: string): NotSent | null {
  switch (sent.is) {
    case 'answered':
      return sent.status < FIRST_BAD ? null : { why: 'status', name, status: sent.status };
    case 'failed':
      return { why: 'noReply', name };
    case 'cancelled':
      return { why: 'cancelled', name };
    case 'declined':
      return { why: 'notSent', name };
    case 'stopped':
      return sent.why?.why === 'sheet' ? sent.why : { why: 'notSent', name };
  }
}

const isLeft = ({ state }: Step): boolean => state === 'waiting' || state === 'going';

const isSame = (one: InPress | undefined, other: InPress): boolean =>
  one?.of === other.of && one.left === other.left && one.waitsFor.join() === other.waitsFor.join();

const placeNow = () => {
  const { activeId, documentLoad } = useSheetsStore.getState();
  return { activeId, documentLoad };
};

class Press implements PressNow {
  readonly steps = new Map<string, Step>();
  private readonly place = placeNow();
  private isOver = false;
  private readonly stopListening: (() => void)[];
  private finish: () => void = () => undefined;
  readonly over = new Promise<void>(done => (this.finish = done));

  constructor(
    readonly pressed: string,
    readonly kind: PressKind,
    private readonly from: Window
  ) {
    const sheet = currentSheet();
    for (const { id, waitsFor } of pressOrder(sheet, pressed, kind, isInPress)) {
      const node = sheet.nodes.find(one => one.id === id);
      this.steps.set(id, { state: 'waiting', waitsFor, name: node ? nodeTitle(node) : '' });
      const { notSent, ...facts } = factsOf(id);
      if (notSent) setFacts(id, facts);
    }
    const soon = () => queueMicrotask(() => this.look());
    // Another sheet is shown in more than one step: looked at once they are over
    this.stopListening = [useSheetStore, useSheetsStore, useOpenChain].map(store =>
      store.subscribe(soon)
    );
    this.look();
  }

  /** Sends those whose turn it is, and takes out those that have none any more */
  private look(): void {
    if (this.isOver) return;
    // Another document: its Requests have nothing of this one's
    if (placeNow().documentLoad !== this.place.documentLoad) {
      this.end();
      return;
    }
    for (let isSettled = false; !isSettled; ) {
      isSettled = true;
      for (const [id, step] of this.steps) {
        if (step.state !== 'waiting') continue;
        const turn = this.turn(id);
        if (turn === 'wait') continue;
        isSettled = false;
        if (turn === 'go') this.send(id, step);
        else this.leave(id, step, turn);
      }
    }
    if ([...this.steps.values()].some(isLeft)) this.tell();
    else this.end();
  }

  /** Why it isn't sent any more; null: it's gone, or the user set it so */
  private turn(id: string): 'wait' | 'go' | { why: NotSent | null } {
    const sheet = tabSheet();
    const { activeId, documentLoad } = placeNow();
    if (documentLoad !== this.place.documentLoad) return { why: null };
    if (!sheet || activeId !== this.place.activeId) return { why: { why: 'sheet' } };
    const turn = turnOf(sheet, this, id);
    if (turn === 'wait' || turn === 'go') return turn;
    return { why: turn === 'leave' ? null : (this.steps.get(turn.after)?.because ?? null) };
  }

  private leave(id: string, step: Step, { why }: { why: NotSent | null }): void {
    step.state = 'stopped';
    step.because = why ?? { why: 'notSent', name: step.name };
    if (why) setFacts(id, { ...factsOf(id), error: undefined, notSent: why });
  }

  private send(id: string, step: Step): void {
    step.state = 'going';
    const check = () => {
      const turn = this.turn(id);
      if (turn !== 'go') throw new Stopped(turn === 'wait' ? null : turn.why);
    };
    void send(id, this.from, check).then(sent => {
      // Wired to one that still waits, in the meantime
      const isBack = sent.is === 'stopped' && !sent.why && this.turn(id) === 'wait';
      if (isBack) {
        step.state = 'waiting';
        this.look();
        return;
      }
      const because = becauseOf(sent, step.name);
      step.state = because ? 'stopped' : 'good';
      if (because) step.because = because;
      this.look();
    });
  }

  private cancel(id: string): void {
    const taken = id === this.pressed ? [...this.steps] : [[id, this.steps.get(id)] as const];
    const going: string[] = [];
    for (const [one, step] of taken) {
      if (step?.state === 'going') going.push(one);
      if (step?.state !== 'waiting') continue;
      step.state = 'stopped';
      step.because = { why: 'cancelled', name: step.name };
      setFacts(one, { ...factsOf(one), error: { code: 'cancelled', wasSent: false } });
    }
    for (const one of going) factsOf(one).sending?.cancel();
    this.look();
  }

  /** For the nodes: what each waits for, and how much is left of it */
  private tell(): void {
    const byNode = this.others();
    const before = usePresses.getState().byNode;
    const left = [...this.steps.values()].filter(isLeft).length;
    for (const [id, step] of this.steps) {
      const isPressed = id === this.pressed;
      if (!isLeft(step) && !isPressed) continue;
      const waitsFor = step.state === 'waiting' ? this.namesBefore(id) : [];
      const ofNode: InPress = {
        ...{ of: this, waitsFor, left: isPressed ? left - Number(isLeft(step)) : 0 },
        cancel: () => this.cancel(id),
      };
      byNode[id] = isSame(before[id], ofNode) ? before[id] : ofNode;
    }
    usePresses.setState({ byNode });
  }

  private namesBefore(id: string): string[] {
    const sheet = tabSheet();
    return sheet ? waitsNow(sheet, this, id).map(one => this.steps.get(one)?.name ?? '') : [];
  }

  private others(): Record<string, InPress> {
    const { byNode } = usePresses.getState();
    return Object.fromEntries(Object.entries(byNode).filter(([, { of }]) => of !== this));
  }

  private end(): void {
    this.isOver = true;
    for (const stop of this.stopListening) stop();
    usePresses.setState({ byNode: this.others() });
    this.finish();
  }
}

/** Resolves once all of it is over */
export async function press(pressed: string, kind: PressKind, from: Window): Promise<void> {
  flushInputs();
  const sheet = currentSheet();
  const node = sheet.nodes.find(({ id }) => id === pressed);
  if (!isRequestNode(node) || isInPress(pressed)) return;
  if (kind === 'start' ? isHeldBefore(sheet, pressed) : lackOf(node)) return;
  await new Press(pressed, kind, from).over;
}

/** Whether one that *Send from the start* would send is still part of another press */
export const isHeldBefore = (sheet: BmSheet, pressed: string): boolean =>
  pressOrder(sheet, pressed, 'start').some(({ id }) => isInPress(id));

export const cancelSend = (node: string): void => usePresses.getState().byNode[node]?.cancel();
