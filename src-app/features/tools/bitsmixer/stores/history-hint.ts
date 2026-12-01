import type { SheetAction } from './sheet-store';

type HistoryHint = (action: SheetAction | string, subject?: string) => void;

let hint: HistoryHint = () => undefined;

export function setHistoryHint(fn: HistoryHint): void {
  hint = fn;
}

export function nameHistoryEdit(action: SheetAction | string, subject?: string): void {
  hint(action, subject);
}
