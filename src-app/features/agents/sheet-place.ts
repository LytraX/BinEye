/**
 * What the page's elements hold of the user's place in a sheet: the focus with its caret, and how
 * far the nodes' texts and lists are scrolled. Another sheet shown in its place for a moment takes
 * the elements away, and the sheet comes back with new ones
 */
const LOOK_EVERY = 50;
/** How long the control that had the focus may take to be there again */
const FOCUS_MS = 500;
/** A list is as long as it was once its value has come again */
const SCROLL_MS = 5000;

const pause = () => new Promise<void>(resolve => setTimeout(resolve, LOOK_EVERY));

type Found = () => Element | null;

/** The same element of the same node, also when the node was drawn anew */
function finder(container: HTMLElement, one: Element): Found {
  const nodes = () => [...container.querySelectorAll<HTMLElement>('[data-node-canvas-node]')];
  const id = one.closest<HTMLElement>('[data-node-canvas-node]')?.dataset.nodeCanvasNode;
  // The later classes say how it is now, such as focused
  const [made] = one.classList;
  const alike = () => {
    const root = nodes().find(node => node.dataset.nodeCanvasNode === id);
    const all = root ? [...root.querySelectorAll(one.localName)] : [];
    return all.filter(each => !made || each.classList.contains(made));
  };
  const at = alike().indexOf(one);
  return () => (one.isConnected ? one : (alike()[at] ?? null));
}

type Text = HTMLInputElement | HTMLTextAreaElement;
const isText = (one: Element): one is Text =>
  one instanceof HTMLTextAreaElement || one instanceof HTMLInputElement;

/**
 * Gives what puts the focus and its caret back, and says whether it could. A user who went to
 * another field meanwhile stays there
 */
export function keepFocus(container: HTMLElement): () => boolean {
  const { activeElement: had } = document;
  if (!(had instanceof HTMLElement) || had === document.body) return () => true;
  const find = finder(container, had);
  const { selectionStart, selectionEnd, selectionDirection } = isText(had)
    ? had
    : { selectionStart: null, selectionEnd: null, selectionDirection: null };
  return () => {
    const one = find();
    if (!(one instanceof HTMLElement)) return false;
    const { activeElement: now } = document;
    if (now && now !== document.body && now !== one) return true;
    one.focus({ preventScroll: true });
    if (isText(one) && selectionStart !== null)
      one.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
    return true;
  };
}

function keepScrolls(container: HTMLElement): () => boolean {
  const kept = [...container.querySelectorAll('[data-node-canvas-node] *')]
    .filter(({ scrollTop, scrollLeft }) => scrollTop || scrollLeft)
    .map(one => ({
      find: finder(container, one),
      ...{ top: one.scrollTop, left: one.scrollLeft },
    }));
  const isBack = (one: Element, top: number, left: number) =>
    Math.abs(one.scrollTop - top) < 1 && Math.abs(one.scrollLeft - left) < 1;
  return () =>
    kept
      .map(({ find, top, left }) => {
        const one = find();
        if (!one) return false;
        if (!isBack(one, top, left)) Object.assign(one, { scrollTop: top, scrollLeft: left });
        return isBack(one, top, left);
      })
      .every(Boolean);
}

/** Tries again until it's done; `ended` says when there is no point any more */
async function untilDone(put: () => boolean, ms: number, ended = () => false): Promise<void> {
  // What a store's change draws is there a microtask later
  await Promise.resolve();
  for (const last = Date.now() + ms; !ended() && !put() && Date.now() < last; ) await pause();
}

/**
 * Notes the user's place. Gives what brings it back, whose promise is kept once the focus is there:
 * what they type until then would go to the page
 */
export function keepPlace(container: HTMLElement): () => Promise<void> {
  const focus = keepFocus(container);
  const scrolls = keepScrolls(container);
  return async () => {
    await untilDone(focus, FOCUS_MS);
    const gone = new AbortController();
    const heard = { signal: gone.signal, capture: true, passive: true };
    for (const type of ['pointerdown', 'keydown', 'wheel'])
      window.addEventListener(type, () => gone.abort(), heard);
    void untilDone(scrolls, SCROLL_MS, () => gone.signal.aborted).finally(() => gone.abort());
  };
}

/**
 * Whether the user is in a text that loses something with the focus: a field that is there only
 * while they edit it, or with `another` sheet shown a caret the page doesn't know of. A window they
 * went away from has closed the first itself
 */
export const holdsText = (another: boolean): boolean =>
  document.hasFocus() &&
  !!document.activeElement?.matches(
    another ? '[data-while-editing], [data-own-caret]' : '[data-while-editing]'
  );
