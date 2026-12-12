import { useEffect } from 'react';
import { shortcutManager } from '@services/shortcut-manager';
import { isMacOS, isVSCode } from '@utils/system';
import {
  everyWindow,
  focusedWindow,
  isHTMLElement,
  isInputElement,
  isNode,
  isTextAreaElement,
} from '@ui/owner-window';
import type { DesktopBindings } from '@shared/host/bindings';
import {
  applyHistory,
  finishHistoryTyping,
  flushHistory,
  historyTyping,
  historyTypingTarget,
  useHistoryStore,
  type HistoryDirection,
} from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { actionReplacesField } from '@/bitsmixer/stores/param-action-edit';

const mac = isMacOS || (typeof navigator !== 'undefined' && /Mac/.test(navigator.platform));

export function historyKeys(direction: HistoryDirection): string {
  const modifier = mac ? 'Cmd' : 'Ctrl';
  return direction === 'undo' ? modifier + '+Z' : modifier + '+Shift+Z';
}

export function runHistory(direction: HistoryDirection): void {
  const { busy, reopen } = useDocStore.getState();
  if (isVSCode || busy || reopen) return;
  applyHistory(direction);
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

/**
 * Fields with an undo of their own. The Input's hex editor takes keys in a hidden textarea whose
 * own undo is empty: its edits are history steps, so its undo keys are the sheet's.
 */
function textField(target: EventTarget | null): target is HTMLElement {
  return typingField(target) && !target.hasAttribute('data-bm-input-keys');
}

const TEXT_EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'y', 'z']);

/**
 * A pointer press elsewhere or a command chord is an action of its own: the typing before it is
 * a step already, so the action never joins it. In any window drawn into: the press that ends a
 * field's typing can be in another one.
 */
export function installHistoryGestureGuards(): () => void {
  const press = (event: PointerEvent) => {
    const target = historyTypingTarget();
    if (
      target &&
      event.target !== target &&
      !(isNode(target) && isNode(event.target) && target.contains(event.target)) &&
      !actionReplacesField(event.target, target)
    )
      flushHistory();
  };
  const chord = (event: KeyboardEvent) => {
    if (!historyTypingTarget()) return;
    if (!(event.ctrlKey || event.metaKey || event.altKey)) return;
    if (!event.altKey && TEXT_EDIT_KEYS.has(event.key.toLowerCase())) return;
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
    flushHistory();
  };
  return everyWindow(({ document: doc }) => {
    doc.addEventListener('pointerdown', press, true);
    doc.addEventListener('keydown', chord, true);
    return () => {
      doc.removeEventListener('pointerdown', press, true);
      doc.removeEventListener('keydown', chord, true);
    };
  });
}

/**
 * The history's keys and the typing that makes its steps, in every window drawn into (the sidebar's
 * has fields too). The page's shortcuts listen on the page alone (use-menu-shortcuts.ts): in
 * another window only undo and redo are the app's
 */
export function useHistoryControls(): void {
  useEffect(() => {
    const off: (() => void)[] = [];
    off.push(installHistoryGestureGuards());
    const keyAllowed = (event: KeyboardEvent) =>
      !event.defaultPrevented &&
      !textField(event.target) &&
      (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
    if (!isVSCode) {
      off.push(shortcutManager.registerKey(['ctrl', 'z'], () => runHistory('undo'), keyAllowed));
      off.push(
        shortcutManager.registerKey(['ctrl', 'shift', 'z'], () => runHistory('redo'), keyAllowed)
      );
      if (!mac)
        off.push(shortcutManager.registerKey(['ctrl', 'y'], () => runHistory('redo'), keyAllowed));
    }

    const input = (event: Event) => {
      // Only typing that changes the document is a step: a search box changes nothing
      if (typingField(event.target)) historyTyping(event.target, undefined, true);
    };
    const blur = (event: FocusEvent) => {
      if (event.target) finishHistoryTyping(event.target);
      updateMenu();
    };
    const key = (event: KeyboardEvent) => {
      if (!typingField(event.target)) return;
      if (event.key === 'Enter' && !event.isComposing) finishHistoryTyping(event.target);
    };
    // VS Code forwards window keydowns to the workbench. Let the browser apply a
    // field's native undo by keeping these events inside the document.
    const fieldKey = (event: KeyboardEvent) => {
      if (!isVSCode || !textField(event.target) || event.altKey) return;
      if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyZ' || event.code === 'KeyY'))
        event.stopPropagation();
    };
    const bindings = globalThis as Partial<DesktopBindings>;
    const updateMenu = () => {
      if (!bindings.__bmHistoryMenu) return;
      const { undo, redo } = useHistoryStore.getState();
      void bindings
        .__bmHistoryMenu(
          textField(focusedWindow().document.activeElement),
          Boolean(undo),
          Boolean(redo)
        )
        .catch(console.error);
    };
    const menuCommand = (event: Event) => {
      runHistory((event as CustomEvent<HistoryDirection>).detail);
    };
    const chord = (event: KeyboardEvent) => void shortcutManager.handleRegisteredKey(event);
    off.push(
      everyWindow(win => {
        const doc = win.document;
        doc.addEventListener('input', input, true);
        doc.addEventListener('blur', blur, true);
        doc.addEventListener('focusin', updateMenu);
        doc.addEventListener('focusout', updateMenu);
        doc.addEventListener('keydown', key, true);
        doc.addEventListener('keydown', fieldKey);
        if (win !== window) win.addEventListener('keydown', chord);
        return () => {
          doc.removeEventListener('input', input, true);
          doc.removeEventListener('blur', blur, true);
          doc.removeEventListener('focusin', updateMenu);
          doc.removeEventListener('focusout', updateMenu);
          doc.removeEventListener('keydown', key, true);
          doc.removeEventListener('keydown', fieldKey);
          win.removeEventListener('keydown', chord);
        };
      })
    );
    // eslint-disable-next-line no-restricted-properties -- the desktop's menu tells the page
    window.addEventListener('bineye-history', menuCommand);
    off.push(useHistoryStore.subscribe(updateMenu));
    updateMenu();
    return () => {
      for (const stop of off) stop();
      // eslint-disable-next-line no-restricted-properties -- the desktop's menu tells the page
      window.removeEventListener('bineye-history', menuCommand);
      void bindings.__bmHistoryMenu?.(true, false, false).catch(console.error);
    };
  }, []);
}
