/**
 * *Settings…* and *Close* of the Mac app's menu (docs/en/architecture/HOST.md, "The macOS menu").
 * The host has the items and their keys; here is what each does now, and the host is told which can
 * act. Elsewhere there is no such menu, and nothing happens.
 */
import { useEffect, useRef, type RefObject } from 'react';
import type { DesktopBindings } from '@shared/host/bindings';
import { useDrawnTool } from '@ui/drawn-tool';
import { modalOpen } from '@ui/modal-open';

type MenuCommand = 'settings' | 'close';

/** By the command, whoever it is now: a tool that isn't shown has its effects off, and none here */
const commands = new Map<MenuCommand, () => void>();

function tellHost(): void {
  const { __appMenu } = globalThis as Partial<DesktopBindings>;
  void __appMenu?.(commands.has('settings'), commands.has('close')).catch(console.error);
}

function listen(event: Event): void {
  // Behind a dialog nothing can be pressed
  if (!modalOpen()) commands.get((event as CustomEvent<MenuCommand>).detail)?.();
}

export function useMenuCommand(
  command: MenuCommand,
  run: () => void,
  { disabled = false, where }: { disabled?: boolean; where?: RefObject<HTMLElement | null> } = {}
): void {
  // A tool drawn for an agent's picture is unseen, with its effects on
  const drawn = useDrawnTool(state => state.tool);
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    if (disabled || where?.current?.closest('[aria-hidden="true"]')) return;
    const own = () => latest.current();
    commands.set(command, own);
    window.addEventListener('bineye-menu', listen);
    tellHost();
    return () => {
      if (commands.get(command) !== own) return;
      commands.delete(command);
      tellHost();
    };
  }, [command, disabled, where, drawn]);
}
