/**
 * A static page's own script, inside its HTML (scripts/docs/static-pages.mjs): what the app draws
 * by the reader's system, window and place, done before the page is first painted, so that nothing
 * moves when the app draws the same page over it.
 */
import { detectPlatform } from '@utils/system';
import { helpTarget } from '@shared/docs/address';
import { MAC_KEYS_ATTRIBUTE } from '@shared/docs/static-page';
import { drawingScale } from '../drawing-scale';
import { presentPlaceKey, readPlace } from '../page-place';
import { ownInstallAddress } from '../readers-system';

declare global {
  interface Window {
    /** How the mark beside the reader's own system reads, on a page that lists them all */
    bineyeOwnSystem?: { className: string; text: string };
  }
}

/** The shortcuts with a Mac's keys (`Keys` in doc-components.tsx) */
function writeMacKeys() {
  if (detectPlatform().os !== 'macos') return;
  for (const keys of document.querySelectorAll(`[${MAC_KEYS_ATTRIBUTE}]`)) {
    const like = keys.querySelector('kbd');
    if (!like) continue;
    const ways = JSON.parse(keys.getAttribute(MAC_KEYS_ATTRIBUTE) ?? '[]') as string[];
    keys.replaceChildren(
      ...ways.flatMap((way, i) => {
        const key = like.cloneNode() as Element;
        key.textContent = way;
        return i ? [' ', key] : [key];
      })
    );
  }
}

/** The reader's own system before the others, with its mark (`readersSystemFirst` in doc-page.tsx) */
function putOwnSystemFirst(page: Element) {
  const mark = window.bineyeOwnSystem;
  const target = helpTarget(location.pathname);
  const own = target.kind === 'page' ? ownInstallAddress(target.language) : null;
  const link = mark && own && page.querySelector(`li > a[href="${own}"]`);
  if (!link) return;
  const note = document.createElement('span');
  note.className = mark.className;
  note.textContent = mark.text;
  link.firstElementChild?.append(note);
  const item = link.parentElement as Element;
  item.parentElement?.prepend(item);
}

/** A wide graph a little smaller, to show whole (`useScale` in drawing.tsx) */
function fitDrawings(page: Element) {
  for (const frame of page.querySelectorAll('[data-doc-drawing]')) {
    const graph = frame.firstElementChild as HTMLElement;
    graph.style.zoom = String(drawingScale(frame.clientWidth, parseFloat(graph.style.width)));
  }
}

const page = document.querySelector('[data-docs-page]');
if (page) {
  writeMacKeys();
  putOwnSystemFirst(page);
  fitDrawings(page);
  document.querySelector('aside [aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  const target = helpTarget(location.pathname);
  const kept = target.kind === 'page' ? readPlace(presentPlaceKey(target.address)) : null;
  if (kept !== null) page.scrollTop = kept;
}
