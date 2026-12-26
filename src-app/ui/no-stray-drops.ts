/**
 * A file dropped where nothing takes one does nothing. A browser would open it, in the place of the
 * app or in a window of its own, and so would each host's webview. Text dragged into a field stays
 * the field's
 */
import { everyWindow } from '@ui/owner-window';
import { isTyping } from '@utils/typing-target';

export function noStrayDrops(): () => void {
  return everyWindow(win => {
    const refuse = (e: DragEvent) => {
      const { dataTransfer: data, target } = e;
      if (e.defaultPrevented || !data) return;
      const types = Array.from(data.types);
      // WebKitGTK says files only as addresses, and an address let go of is opened too
      if (!types.includes('Files') && !(types.includes('text/uri-list') && !isTyping(target)))
        return;
      e.preventDefault();
      if (e.type !== 'dragenter') data.dropEffect = 'none';
    };
    // `dragenter` is all WebKitGTK sends before the release when the hand stops on what it came over:
    // left alone, the file is opened; answered with `none`, no `drop` follows, where one is taken too
    const events = ['dragenter', 'dragover', 'drop'] as const;
    for (const type of events) win.addEventListener(type, refuse);
    return () => {
      for (const type of events) win.removeEventListener(type, refuse);
    };
  });
}
