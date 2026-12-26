/**
 * Dropped and pasted files the desktop's host knows the path of (HOST.md, "Files without a path"):
 * - Linux: WebKitGTK gives the page neither a drag's files nor the clipboard's, and the host says all;
 * - Windows: the page has their bytes, and WebView2 tells the host where they are.
 */
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { everyWindow } from '@ui/owner-window';

export interface HostFile {
  path: string;
  name: string;
}

export interface GivenFiles {
  files: HostFile[];
  /** How many folders were among them, which are left out */
  folders: number;
}

function host() {
  const win: unknown = globalThis;
  return hasDesktopHost(win) && win.__bmGivenFiles ? win : null;
}

/** The host has to be asked for what is dragged and copied: the page isn't told */
export const hostGivesFiles = (): boolean => host() !== null && !host()?.chrome?.webview;

async function ask(from: 'drag' | 'clipboard' | 'posted') {
  const reply = await host()
    ?.__bmGivenFiles?.(from)
    .catch(() => null);
  return reply?.ok ? reply.files : [];
}

export async function givenFiles(from: 'drag' | 'clipboard'): Promise<GivenFiles> {
  const all = await ask(from);
  const files = all.filter(file => !file.folder).map(({ path, name }) => ({ path, name }));
  return { files, folders: all.length - files.length };
}

/** Where a file of the page's is; null for one of no file, and where no host can tell */
export async function pathOf(file: File): Promise<HostFile | null> {
  const webview = host()?.chrome?.webview;
  if (!webview?.postMessageWithAdditionalObjects) return null;
  try {
    // Throws for one that is no file on a disk
    webview.postMessageWithAdditionalObjects({ bineyeFile: file.name }, [file]);
  } catch {
    return null;
  }
  const [found] = await ask('posted');
  return found?.path ? { path: found.path, name: file.name } : null;
}

let dragged = 0;

/** How many files are dragged over the page, as the host said when the drag came in */
export const draggedFromHost = (): number => dragged;

// From one element to the next too: WebKit doesn't tell them apart
const onEnter = () => {
  if (!hostGivesFiles()) return;
  void givenFiles('drag').then(({ files, folders }) => (dragged = files.length + folders));
};
everyWindow(win => {
  win.addEventListener('dragenter', onEnter, true);
  return () => win.removeEventListener('dragenter', onEnter, true);
});
