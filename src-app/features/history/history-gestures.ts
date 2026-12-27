/**
 * One gesture, one step: what a press does until it's let go (a drag, a slider, a held button), a
 * held key, or a run of wheel ticks is kept in one step, whatever changes the document meanwhile and
 * however long it rests. For a tool whose controls write as they move; it needs no word from them. A tool
 * whose store hears of a press as it ends names the held keys that are a gesture (`heldKeys`).
 */
import { takeHeldSteps } from '@ui/controls/amount-stepper/use-held-steps';
import { holdsUncommitted } from '@ui/controls/uncommitted';

export interface GestureHistory {
  flush: () => void;
  hold: () => () => void;
  typingTarget: () => EventTarget | undefined;
  /** Grows with every change of the document */
  changes: () => number;
  /** Which held keys are a gesture; with it, a press and the wheel are none */
  heldKeys?: (event: KeyboardEvent) => boolean;
}

/** A pause in the wheel this long ends its run */
export const WHEEL_REST = 500;

const MODIFIERS = new Set(['Control', 'Meta', 'Alt', 'Shift']);

export function followGestures(
  doc: Document,
  history: GestureHistory
): {
  /** Whether a press is down: nothing is undone under it */
  pressing: () => boolean;
  stop: () => void;
} {
  type Kind = 'press' | 'key' | 'wheel';
  let gesture: { kind: Kind; release: () => void } | undefined;
  let pressed: number | undefined;
  /** A press the window lost while it was down: it may go on */
  let interrupted: number | undefined;
  let heldKey: string | undefined;
  let rest: ReturnType<typeof setTimeout> | undefined;

  const end = (ended = gesture) => {
    if (!gesture || gesture !== ended) return;
    // The repeats that a control still has to write are the held key's
    if (gesture.kind === 'key') takeHeldSteps();
    const { release } = gesture;
    gesture = undefined;
    clearTimeout(rest);
    release();
  };
  const begin = (kind: Kind) => {
    end();
    // What came before is a step of its own; a field's typing ends by the typing's own rules, but for
    // an arrow held in it: the typing's pause would end the step under the key
    if (history.heldKeys || !history.typingTarget()) history.flush();
    gesture = { kind, release: history.hold() };
  };

  const down = (event: PointerEvent) => {
    // A second finger is part of the gesture the first one makes
    if (pressed !== undefined && pressed !== event.pointerId && event.pointerType === 'touch')
      return;
    begin('press');
    pressed = event.pointerId;
    interrupted = undefined;
  };
  /** The click and the double-click come after the press is let go, and belong to it */
  const up = () => {
    if (pressed === undefined) return;
    pressed = undefined;
    const ended = gesture;
    setTimeout(() => end(ended), 0);
  };
  const lift = (event: PointerEvent) => {
    if (event.pointerId === pressed) up();
  };
  const move = (event: PointerEvent) => {
    // Let go where the page doesn't hear it, such as outside the window
    if (event.pointerId === pressed && event.buttons === 0) up();
    // Another window took the focus, and a slider still follows the pointer
    if (event.pointerId === interrupted) {
      interrupted = undefined;
      if (event.buttons !== 0) down(event);
    }
  };
  /**
   * A press elsewhere takes the focus. A field that writes then has made an edit of its own, before
   * the press's. One that writes nothing doesn't end what the press does: a slider has moved by now
   */
  let beforeBlur = 0;
  const focusLeaves = () => {
    beforeBlur = history.changes();
  };
  const focusLeft = () => {
    if (gesture?.kind === 'press' && history.changes() !== beforeBlur) history.flush();
  };

  /**
   * A name typed is taken as a press elsewhere is let go (edit-popper.tsx), at the window, before
   * the page: a step of its own, between what the press did and what its release does
   */
  let beforeRelease = 0;
  const releases = () => {
    if (gesture?.kind === 'press' && holdsUncommitted()) history.flush();
    beforeRelease = history.changes();
  };
  const released = () => {
    if (gesture?.kind === 'press' && history.changes() !== beforeRelease) history.flush();
  };

  const keyDown = (event: KeyboardEvent) => {
    if (pressed !== undefined || MODIFIERS.has(event.key)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      // A command: what it acts on is done
      end();
      return;
    }
    if (gesture?.kind === 'key' && event.repeat && event.code === heldKey) return;
    if (history.heldKeys?.(event) === false) {
      end();
      return;
    }
    heldKey = event.code;
    begin('key');
  };
  const keyUp = (event: KeyboardEvent) => {
    if (gesture?.kind === 'key' && event.code === heldKey) end();
  };
  const wheel = () => {
    if (pressed !== undefined) return;
    if (gesture?.kind !== 'wheel') begin('wheel');
    clearTimeout(rest);
    rest = setTimeout(end, WHEEL_REST);
  };
  const leave = () => {
    if (pressed === undefined) end();
    else {
      interrupted = pressed;
      up();
    }
  };

  const capture = { capture: true, passive: true };
  const win = doc.defaultView;
  if (history.heldKeys) {
    const press = () => end();
    doc.addEventListener('pointerdown', press, capture);
    doc.addEventListener('keydown', keyDown, capture);
    doc.addEventListener('keyup', keyUp, capture);
    win?.addEventListener('blur', leave);
    return {
      pressing: () => false,
      stop: () => {
        end();
        doc.removeEventListener('pointerdown', press, capture);
        doc.removeEventListener('keydown', keyDown, capture);
        doc.removeEventListener('keyup', keyUp, capture);
        win?.removeEventListener('blur', leave);
      },
    };
  }
  doc.addEventListener('pointerdown', down, capture);
  doc.addEventListener('pointerup', lift, capture);
  doc.addEventListener('pointercancel', lift, capture);
  doc.addEventListener('pointermove', move, capture);
  doc.addEventListener('focusout', focusLeaves, capture);
  doc.addEventListener('focusout', focusLeft);
  win?.addEventListener('mouseup', releases, capture);
  doc.addEventListener('mouseup', released, capture);
  doc.addEventListener('keydown', keyDown, capture);
  doc.addEventListener('keyup', keyUp, capture);
  doc.addEventListener('wheel', wheel, capture);
  win?.addEventListener('blur', leave);
  return {
    pressing: () => pressed !== undefined,
    stop: () => {
      pressed = undefined;
      end();
      doc.removeEventListener('pointerdown', down, capture);
      doc.removeEventListener('pointerup', lift, capture);
      doc.removeEventListener('pointercancel', lift, capture);
      doc.removeEventListener('pointermove', move, capture);
      doc.removeEventListener('focusout', focusLeaves, capture);
      doc.removeEventListener('focusout', focusLeft);
      win?.removeEventListener('mouseup', releases, capture);
      doc.removeEventListener('mouseup', released, capture);
      doc.removeEventListener('keydown', keyDown, capture);
      doc.removeEventListener('keyup', keyUp, capture);
      doc.removeEventListener('wheel', wheel, capture);
      win?.removeEventListener('blur', leave);
    },
  };
}
