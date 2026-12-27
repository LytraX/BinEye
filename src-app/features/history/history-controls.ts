/**
 * Undo's and redo's keys, the typing that makes steps, and the desktop's Edit menu, for a tool with
 * a history (`createHistory`). They act on the tool the page shows; a tool that draws into another
 * window has them there too.
 */
import { useEffect } from 'react';
import { SHORTCUTS } from '@shared/shortcuts/shortcuts';
import { ShortcutManager, shortcutManager } from '@services/shortcut-manager';
import { isMacOS, isVSCode } from '@utils/system';
import {
  everyWindow,
  isHTMLElement,
  isInputElement,
  isNode,
  isTextAreaElement,
} from '@ui/owner-window';
import { DOCUMENT_UNDO } from '@ui/controls/document-undo';
import type { HistoryDirection } from './history';
import { followGestures, type GestureHistory } from './history-gestures';
import { keepHistoryMenu, type MenuHistory } from './history-menu';
import { letterOf } from '@shared/shortcuts/shortcuts';

const TEXT_EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'y', 'z']);

const mac = isMacOS || (typeof navigator !== 'undefined' && /Mac/.test(navigator.platform));

export function historyKeys(direction: HistoryDirection): string {
  const [way] = SHORTCUTS[`history.${direction}`].keys;
  return mac ? way.replace('Ctrl', 'Cmd') : way;
}

/** Whether a key is undo's or redo's, on any system */
export function isHistoryKey(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  key: string;
  code: string;
}): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(letterOf(event));
}

/** Fields whose typing makes one history step */
function typingField(target: EventTarget | null): target is HTMLElement {
  return (
    isHTMLElement(target) &&
    (target.isContentEditable ||
      isTextAreaElement(target) ||
      (isInputElement(target) && /^(text|search|number|password|url|email|tel)$/.test(target.type)))
  );
}

export interface HistoryControlsOptions {
  history: {
    useStore: MenuHistory['useStore'];
    startTyping: (target: EventTarget, commit?: () => void, opensOnChange?: boolean) => void;
    finishTyping: (target: EventTarget) => void;
    typingTarget: () => EventTarget | undefined;
    flush: () => void;
  };
  /** Undoes or redoes, when the tool can */
  run: (direction: HistoryDirection) => void;
  /** The tool's own attribute of the fields whose undo keys are the document's, besides `DOCUMENT_UNDO` */
  documentKeys?: string;
  /** A press that goes on with the field's typing instead of ending it */
  continuesTyping?: (pressed: EventTarget | null, field: EventTarget) => boolean;
  /**
   * The history's `hold` and `changes`, for a tool whose controls write as they move: every press,
   * held key and run of wheel ticks in the tool's windows is then one step, and nothing is undone
   * under a press. With `heldKeys`, only those keys
   */
  gestures?: Pick<GestureHistory, 'hold' | 'changes' | 'heldKeys'>;
}

export function createHistoryControls({
  history,
  run: runStep,
  documentKeys,
  continuesTyping,
  gestures,
}: HistoryControlsOptions) {
  /** The windows whose gestures make steps (`gestures`); nothing is undone while a press is down in one */
  const followed = new Set<ReturnType<typeof followGestures>>();
  const run = (direction: HistoryDirection) => {
    if (![...followed].some(gesture => gesture.pressing())) runStep(direction);
  };
  function stepGestures(doc: Document): () => void {
    if (!gestures) return () => undefined;
    const one = followGestures(doc, { ...history, ...gestures });
    followed.add(one);
    return () => {
      followed.delete(one);
      one.stop();
    };
  }

  /** Fields with an undo of their own: one that takes no typing has nothing to undo */
  function textField(target: EventTarget | null): target is HTMLElement {
    return (
      typingField(target) &&
      !(isTextAreaElement(target) && target.readOnly) &&
      !target.hasAttribute(DOCUMENT_UNDO) &&
      !(documentKeys && target.hasAttribute(documentKeys))
    );
  }

  const menu: MenuHistory = { useStore: history.useStore, run, textField };

  /**
   * A pointer press elsewhere or a command chord is an action of its own: the typing before it is
   * a step already, so the action never joins it. In one window; the press that ends a field's
   * typing can be in another one than the field's.
   */
  function guardGestures(doc: Document): () => void {
    const press = (event: PointerEvent) => {
      const target = history.typingTarget();
      if (
        target &&
        event.target !== target &&
        !(isNode(target) && isNode(event.target) && target.contains(event.target)) &&
        !continuesTyping?.(event.target, target)
      )
        history.flush();
    };
    const chord = (event: KeyboardEvent) => {
      if (!history.typingTarget()) return;
      if (!(event.ctrlKey || event.metaKey || event.altKey)) return;
      if (!event.altKey && TEXT_EDIT_KEYS.has(letterOf(event))) return;
      if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
      history.flush();
    };
    doc.addEventListener('pointerdown', press, true);
    doc.addEventListener('keydown', chord, true);
    return () => {
      doc.removeEventListener('pointerdown', press, true);
      doc.removeEventListener('keydown', chord, true);
    };
  }

  /** The guards in every window drawn into */
  function installGestureGuards(): () => void {
    return everyWindow(({ document: doc }) => guardGestures(doc));
  }

  /** The typing in one window that makes the history's steps */
  function followTyping(doc: Document): () => void {
    const input = (event: Event) => {
      // Only typing that changes the document is a step: a search box changes nothing
      if (typingField(event.target)) history.startTyping(event.target, undefined, true);
    };
    const blur = (event: FocusEvent) => {
      if (event.target) history.finishTyping(event.target);
    };
    const key = (event: KeyboardEvent) => {
      if (!typingField(event.target)) return;
      if (event.key === 'Enter' && !event.isComposing) history.finishTyping(event.target);
    };
    const unguard = guardGestures(doc);
    doc.addEventListener('input', input, true);
    doc.addEventListener('blur', blur, true);
    doc.addEventListener('keydown', key, true);
    return () => {
      unguard();
      doc.removeEventListener('input', input, true);
      doc.removeEventListener('blur', blur, true);
      doc.removeEventListener('keydown', key, true);
    };
  }

  /** Undo's and redo's keys: a field with an undo of its own keeps them */
  function registerKeys(manager: ShortcutManager): () => void {
    const keyAllowed = (event: KeyboardEvent) =>
      !event.defaultPrevented &&
      !textField(event.target) &&
      (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
    const off = [
      manager.registerListed('history.undo', () => run('undo'), keyAllowed, mac),
      manager.registerListed('history.redo', () => run('redo'), keyAllowed, mac),
    ];
    return () => {
      for (const stop of off) stop();
    };
  }

  /**
   * Undo, redo and the typing's steps in `own`, a window the tool draws into besides the page's,
   * whatever the page shows: a hidden tool's effects are stopped, so the window's own content keeps
   * these. The page's are `useControls`, the window's here: no window has the listeners twice, and
   * none has those of another tool. Undo and redo are the only shortcuts of the app's in another
   * window
   */
  function installWindow(own: Window): () => void {
    const keys = new ShortcutManager();
    if (!isVSCode) registerKeys(keys);
    const chord = (event: KeyboardEvent) => void keys.handleKeyDown(event);
    const offMenu = keepHistoryMenu(menu, own);
    const offWindows = everyWindow(win => {
      if (win !== own) return;
      const stopTyping = followTyping(win.document);
      const stopGestures = stepGestures(win.document);
      win.addEventListener('keydown', chord);
      return () => {
        stopTyping();
        stopGestures();
        win.removeEventListener('keydown', chord);
      };
    });
    return () => {
      offWindows();
      offMenu();
    };
  }

  /**
   * The history's keys and the typing that makes its steps in the page itself, while the tool is
   * shown, and the desktop's Edit menu. Another window has its own (`installWindow`)
   */
  function useControls(): void {
    useEffect(() => {
      const off: (() => void)[] = [followTyping(document), stepGestures(document)];
      if (!isVSCode) off.push(registerKeys(shortcutManager));

      // VS Code forwards window keydowns to the workbench. Let the browser apply a
      // field's native undo by keeping these events inside the document.
      const fieldKey = (event: KeyboardEvent) => {
        if (isVSCode && textField(event.target) && isHistoryKey(event)) event.stopPropagation();
      };
      off.push(
        everyWindow(({ document: doc }) => {
          doc.addEventListener('keydown', fieldKey);
          return () => doc.removeEventListener('keydown', fieldKey);
        })
      );
      off.push(keepHistoryMenu(menu, window));
      return () => {
        for (const stop of off) stop();
      };
    }, []);
  }

  return { installGestureGuards, installWindow, useControls };
}
