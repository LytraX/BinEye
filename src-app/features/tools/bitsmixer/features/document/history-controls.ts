import { useEffect } from 'react';
import { shortcutManager } from '@services/shortcut-manager';
import { isMacOS, isVSCode } from '@utils/system';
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
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        /^(text|search|number|password|url|email|tel)$/.test(target.type)))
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
 * a step already, so the action never joins it.
 */
export function installHistoryGestureGuards(): () => void {
  const press = (event: PointerEvent) => {
    const target = historyTypingTarget();
    if (
      target &&
      event.target !== target &&
      !(target as Node).contains?.(event.target as Node) &&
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
  document.addEventListener('pointerdown', press, true);
  document.addEventListener('keydown', chord, true);
  return () => {
    document.removeEventListener('pointerdown', press, true);
    document.removeEventListener('keydown', chord, true);
  };
}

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
        .__bmHistoryMenu(textField(document.activeElement), Boolean(undo), Boolean(redo))
        .catch(console.error);
    };
    const menuCommand = (event: Event) => {
      runHistory((event as CustomEvent<HistoryDirection>).detail);
    };
    document.addEventListener('input', input, true);
    document.addEventListener('blur', blur, true);
    document.addEventListener('focusin', updateMenu);
    document.addEventListener('focusout', updateMenu);
    document.addEventListener('keydown', key, true);
    document.addEventListener('keydown', fieldKey);
    window.addEventListener('bineye-history', menuCommand);
    off.push(useHistoryStore.subscribe(updateMenu));
    updateMenu();
    return () => {
      for (const stop of off) stop();
      document.removeEventListener('input', input, true);
      document.removeEventListener('blur', blur, true);
      document.removeEventListener('focusin', updateMenu);
      document.removeEventListener('focusout', updateMenu);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('keydown', fieldKey);
      window.removeEventListener('bineye-history', menuCommand);
      void bindings.__bmHistoryMenu?.(true, false, false).catch(console.error);
    };
  }, []);
}
